import { z } from "zod";
import type { ApiModel, SendInput } from "../shared/secretary.ts";
import type { RunApi, Turn } from "./contracts.ts";
import { apiEndpoint } from "./api-config.ts";
import { request } from "./api-response.ts";

export { piKey, piModels, validateApi } from "./api-config.ts";

function userContent({ text, attachments }: SendInput, protocol: ApiModel["protocol"]) {
  if (!attachments.length) return text;
  const textType = protocol === "openai-responses" ? "input_text" : "text";
  const parts: object[] = text ? [{ type: textType, text }] : [];
  let remaining = 96_000;
  for (const { name, mime, base64 } of attachments) {
    const type = mime.toLowerCase().split(";")[0].trim();
    const image = /^image\/(png|jpeg|gif|webp)$/.test(type);
    if (image || type === "application/pdf") {
      if (protocol === "anthropic") {
        parts.push({ type: image ? "image" : "document",
          source: { type: "base64", media_type: type, data: base64 } });
      } else {
        const url = `data:${type};base64,${base64}`;
        if (protocol === "openai-responses") {
          parts.push(image ? { type: "input_image", image_url: url, detail: "auto" }
            : { type: "input_file", filename: name, file_data: url });
        } else {
          parts.push(image ? { type: "image_url", image_url: { url } }
            : { type: "file", file: { filename: name, file_data: url } });
        }
      }
      continue;
    }
    if (!type.startsWith("text/") && !/^application\/(json|xml|javascript|yaml)$/.test(type)
      && !/\.(md|txt|csv|json|ya?ml|xml|[jt]sx?|py|log)$/i.test(name)) {
      throw new Error("此 API 支持 UTF-8 文本、PNG/JPEG/GIF/WebP 图片和 PDF 附件");
    }
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(base64, "base64"));
    } catch {
      throw new Error("文本附件必须使用 UTF-8 编码");
    }
    remaining -= content.length;
    if (remaining < 0) throw new Error("文本附件合计超过 96000 字符，请缩短后发送");
    parts.push({ type: textType, text: `附件 ${name}\n${content}` });
  }
  return parts;
}

function context(turn: Turn, protocol: ApiModel["protocol"]): object[] {
  const messages: { role: string; content: unknown }[] = [];
  let remaining = 32_000;
  for (let i = turn.history.length - 1; i >= 0; i--) {
    const { role, text, attachments } = turn.history[i];
    const content = [role === "event" ? "后台事件" : role === "error" ? "错误记录" : "",
      text, ...(attachments ?? []).map(a => `[附件 ${a.name}]`)].filter(Boolean).join("\n");
    if (!content) continue;
    remaining -= content.length;
    if (remaining < 0) break;
    messages.unshift({ role: role === "assistant" ? "assistant" : "user", content });
  }
  if (protocol === "openai") messages.unshift({ role: "system", content: turn.system });
  if (protocol === "anthropic") {
    while (messages[0]?.role === "assistant") messages.shift();
  }
  messages.push({ role: "user", content: userContent(turn.input, protocol) });
  return messages;
}

export const runApi: RunApi = async (turn, model, key) => {
  const { signal, onText } = turn;
  signal.throwIfAborted();
  const url = apiEndpoint(model, key);
  const anthropic = model.protocol === "anthropic";
  const responses = model.protocol === "openai-responses";
  const messages = context(turn, model.protocol);
  const tools = turn.tools.map(({ name, description, input }) => {
    const { $schema, ...parameters } = z.toJSONSchema(input, { io: "input" });
    if (responses) return { type: "function", name, description, parameters, strict: false };
    return anthropic ? { name, description, input_schema: parameters }
      : { type: "function", function: { name, description, parameters } };
  });
  const body = {
    model: model.model, stream: true, tools: tools.length ? tools : undefined,
    ...(responses ? { input: messages, instructions: turn.system, store: false, include: ["reasoning.encrypted_content"] }
      : anthropic ? { messages, system: turn.system, max_tokens: 8192 } : { messages }),
  };

  const seen = new Set<string>();
  for (let round = 0; ; round++) {
    signal.throwIfAborted();
    const { text, calls, replay } = await request(model, url, key, body, signal, onText);
    signal.throwIfAborted();
    if (!calls.length) return text;
    if (round >= 12 || seen.size + calls.length > 32) {
      throw new Error("已达到单次对话的工具调用上限，已停止");
    }

    // 先核对整批调用，再依次执行，避免不完整的响应触发副作用。
    const actions = calls.map(({ id, name, args }) => {
      const tool = turn.tools.find(t => t.name === name);
      if (!tool || typeof id !== "string" || !id || seen.has(id)) {
        throw new Error("收到未知或重复的工具调用，已停止");
      }
      seen.add(id);
      let input: unknown;
      try {
        input = JSON.parse(args);
      } catch {
        throw new Error(`工具 ${tool.name} 的参数不是有效的 JSON，已停止`);
      }
      if (!tool.input.safeParse(input).success) {
        throw new Error(`工具 ${tool.name} 的参数不符合要求，已停止`);
      }
      return { tool, id, input };
    });
    const results: object[] = [];
    for (const { tool, id, input } of actions) {
      signal.throwIfAborted();
      let content: string;
      try {
        const result = await tool.run(input, signal);
        content = typeof result === "string" ? result : JSON.stringify(result ?? null);
      } catch {
        signal.throwIfAborted();
        throw new Error(`工具 ${tool.name} 执行失败，已停止，请核对权限、参数及实际进展`);
      }
      if (content.length > 32_000) content = content.slice(0, 32_000) + "\n[结果已截断]";
      results.push(responses ? { type: "function_call_output", call_id: id, output: content }
        : anthropic ? { type: "tool_result", tool_use_id: id, content }
        : { role: "tool", tool_call_id: id, content });
    }
    if (responses) {
      messages.push(...replay, ...results);
    } else if (anthropic) {
      const content: object[] = text ? [{ type: "text", text }] : [];
      for (const { tool, id, input } of actions) {
        content.push({ type: "tool_use", id, name: tool.name, input });
      }
      messages.push({ role: "assistant", content }, { role: "user", content: results });
    } else {
      const tool_calls = calls.map(({ id, name, args }) =>
        ({ id, type: "function", function: { name, arguments: args } }));
      messages.push({ role: "assistant", content: text || null, tool_calls }, ...results);
    }
  }
};
