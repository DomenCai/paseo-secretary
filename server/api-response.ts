import { readResponses, type ResponseEvent } from "./api-responses.ts";
import type { ApiModel } from "../shared/secretary.ts";

type Delta = {
  content?: string;
  tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
  type?: string; text?: string; partial_json?: string; stop_reason?: string;
};
type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown };
type Packet = {
  choices?: { delta?: Delta; message?: Delta; finish_reason?: string }[];
  type?: string; content?: Block[]; delta?: Delta; index?: number;
  content_block?: Block; stop_reason?: string; error?: unknown;
};
type Call = { id: string; name: string; args: string };
class ApiError extends Error {}

function decode<T>(data: string): T {
  try {
    return JSON.parse(data);
  } catch {
    throw new ApiError("模型响应不是有效的 JSON");
  }
}

// SSE 的分帧、换行和 UTF-8 字符都可能跨网络分块。
async function* packets<T extends { type?: string }>(response: Response, protocol: ApiModel["protocol"]) {
  if (!response.body) throw new ApiError("模型返回空响应");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", size = 0;
  let stream = response.headers.get("content-type")?.toLowerCase().includes("text/event-stream");
  async function* chunks() {
    for await (const chunk of response.body!) {
      size += chunk.length;
      if (size > 4_000_000) throw new ApiError("模型响应过大，已停止");
      yield decoder.decode(chunk, { stream: true });
    }
    yield decoder.decode() + "\n\n";
  }
  for await (const chunk of chunks()) {
    buffer += chunk;
    stream ||= /^\s*(data:|event:|:)/.test(buffer);
    if (!stream) continue;
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop()!;
    for (const frame of frames) {
      const lines = frame.split(/\r?\n/);
      const event = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
      const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
      if (!data) continue;
      if (data.trim() === "[DONE]") {
        if (protocol === "openai") return;
        throw new ApiError("模型响应流意外中断，未执行本轮工具");
      }
      const packet = decode<T>(data);
      packet.type ??= event;
      yield packet;
      if (protocol === "anthropic" && packet.type === "message_stop") return;
    }
  }
  if (stream) throw new ApiError("模型响应流意外中断，未执行本轮工具");
  yield decode<T>(buffer);
}

async function readReply(response: Response, protocol: ApiModel["protocol"], onText: (text: string) => void) {
  const anthropic = protocol === "anthropic";
  let text = "", finish: string | undefined;
  const calls = new Map<number, Call>();
  function append(value?: string) {
    if (!value) return;
    if (typeof value !== "string") throw new ApiError("模型返回的文本格式无效");
    text += value;
    onText(text);
  }
  function block(part: Block, index: number) {
    if (part.type === "text") append(part.text);
    if (part.type === "tool_use") {
      calls.set(index, { id: part.id!, name: part.name!, args: part.input ? JSON.stringify(part.input) : "" });
    }
  }
  for await (const packet of packets<Packet>(response, protocol)) {
    if (packet.error || packet.type === "error") throw new ApiError("模型服务返回错误，请检查配置和额度");
    if (anthropic) {
      const { delta, index } = packet;
      packet.content?.forEach(block);
      if (packet.content_block) block(packet.content_block, index!);
      if (delta?.type === "text_delta") append(delta.text);
      if (delta?.type === "input_json_delta") {
        const call = calls.get(index!);
        if (!call) throw new ApiError("工具参数缺少对应的调用");
        // 流式 tool_use 开始时的 input 是空对象占位符。
        if (call.args === "{}") call.args = "";
        call.args += delta.partial_json;
      }
      finish ||= packet.stop_reason || delta?.stop_reason;
    } else {
      const choice = packet.choices?.[0];
      const delta = choice?.delta ?? choice?.message;
      append(delta?.content);
      delta?.tool_calls?.forEach(({ index, id, function: fn }, i) => {
        const call = calls.get(index ?? i) ?? { id: "", name: "", args: "" };
        call.id ||= id ?? "";
        call.name ||= fn?.name ?? "";
        call.args += fn?.arguments ?? "";
        calls.set(index ?? i, call);
      });
      finish ||= choice?.finish_reason;
      // 部分兼容服务的纯文本流只发 stop，没有 [DONE]。
      if (finish === "stop" && !calls.size) break;
    }
    if (calls.size > 32) throw new ApiError("工具调用过多，已停止");
  }
  if (finish === "length" || finish === "max_tokens") throw new ApiError("模型输出达到长度上限，已停止");
  const expected = anthropic ? (calls.size ? "tool_use" : "end_turn") : (calls.size ? "tool_calls" : "stop");
  if (finish !== expected || (!calls.size && !text.trim())) {
    throw new ApiError("模型未正常完成回复，请检查协议和模型设置");
  }
  return { text, calls: [...calls.values()], replay: [] };
}

export async function request(model: ApiModel, url: URL, key: string | undefined, body: object,
  signal: AbortSignal, onText: (text: string) => void) {
  const anthropic = model.protocol === "anthropic";
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (anthropic) headers["anthropic-version"] = "2023-06-01";
  if (key) headers[anthropic ? "x-api-key" : "authorization"] = anthropic ? key : "Bearer " + key;
  const timeout = AbortSignal.timeout(120_000);
  try {
    const response = await fetch(url, {
      method: "POST", headers, body: JSON.stringify(body), redirect: "error",
      signal: AbortSignal.any([signal, timeout]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const detail = response.status === 429 ? "额度不足或请求过于频繁"
        : [401, 403].includes(response.status) ? "请检查凭据和权限" : "请检查模型、地址及服务状态";
      throw new ApiError(`API 请求失败 (HTTP ${response.status})，${detail}`);
    }
    if (model.protocol === "openai-responses") {
      const result = await readResponses(packets<ResponseEvent>(response, model.protocol), onText);
      if (!result) throw new ApiError("Responses 未正常完成，已暂停，请检查模型、额度及请求限制");
      return result;
    }
    return await readReply(response, model.protocol, onText);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ApiError) throw error;
    if (timeout.aborted) throw new Error("API 请求超时，已停止");
    throw new Error("API 连接失败或响应异常，请检查网络及协议设置");
  }
}
