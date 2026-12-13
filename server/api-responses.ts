type Item = { status?: string } & (
  | { type: "function_call"; call_id: string; name: string; arguments: string }
  | { type: "message"; role?: string; content: { type: string; text: string }[] }
  | { type: "reasoning"; encrypted_content?: string }
);
type Completed = { status?: string; output?: Item[]; error?: unknown };
export type ResponseEvent = Completed & {
  type?: string; delta?: string; item?: Item; response?: Completed;
};

// 只从最终完成的输出中取工具调用，参数增量和单个 item.done 都不能授权执行。
export async function readResponses(events: AsyncIterable<ResponseEvent>, onText: (text: string) => void) {
  const items: Item[] = [];
  let draft = "";
  for await (const packet of events) {
    if (packet.error || ["error", "response.failed", "response.incomplete"].includes(packet.type ?? "")) break;
    if (packet.type === "response.output_text.delta" && typeof packet.delta === "string") {
      draft += packet.delta;
      onText(draft);
    }
    if (packet.type === "response.output_item.done" && packet.item) items.push(packet.item);
    const done = packet.type === "response.completed" ? packet.response
      : !packet.type && packet.status === "completed" ? packet : undefined;
    if (!done) continue;
    if (done.error || done.status && done.status !== "completed") break;
    const output = done.output ?? items;
    const calls = [];
    const replay: object[] = [];
    let text = "";
    for (const item of output) {
      if (item.status && item.status !== "completed") return;
      if (item.type === "function_call") {
        calls.push({ id: item.call_id, name: item.name, args: item.arguments });
        replay.push(item);
      } else if (item.type === "message") {
        if (item.role && item.role !== "assistant") return;
        for (const part of item.content) {
          if (part.type !== "output_text" || typeof part.text !== "string") return;
          text += part.text;
        }
        replay.push(item);
      } else if (item.type === "reasoning" && item.encrypted_content) {
        // store:false 的推理模型要求下一次请求带回加密推理项，仅在本轮内使用。
        replay.push(item);
      }
    }
    text ||= draft;
    if (!calls.length && !text.trim()) break;
    if (text && text !== draft) onText(text);
    return { text, calls, replay };
  }
}
