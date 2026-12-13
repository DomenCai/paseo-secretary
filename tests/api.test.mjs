import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { createTools } from "../server/tools.ts";
import { piKey, piModels, runApi, validateApi } from "../server/api.ts";

const model = {
  kind: "api", protocol: "openai", baseUrl: "https://example.invalid/v1/", model: "sample",
  shell: false, write: false,
};
const key = "fixture-key";
const input = { text: "请查一下", attachments: [] };
const attachment = (name, mime, value) => ({ name, mime, base64: Buffer.from(value).toString("base64") });
const tool = {
  name: "find", description: "查找", input: z.object({ id: z.number() }),
  async run(args) { return this.input.parse(args); },
};

function fixture(t, ...replies) {
  const requests = [], draft = [];
  const controller = new AbortController();
  const turn = {
    system: "系统提示", input, history: [], signal: controller.signal, tools: [tool],
    onText: text => draft.push(text),
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url: String(url), ...init, body: JSON.parse(init.body) });
    const next = replies.shift();
    if (!next) throw new Error("未预期的请求");
    return typeof next === "function" ? next(init) : next;
  });
  return { requests, draft, controller, turn };
}

function stream(...data) {
  const raw = data.map(v => "data: " + (typeof v === "string" ? v : JSON.stringify(v)) + "\r\n\r\n").join("");
  const bytes = Buffer.from(raw);
  return new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

const chunk = (delta, finish_reason) => ({ choices: [{ delta, finish_reason }] });
const call = (id, args = '{"id":1}') => ({ id, type: "function", function: { name: "find", arguments: args } });
const jsonCalls = (...tool_calls) => Response.json({ choices: [{
  message: { tool_calls }, finish_reason: "tool_calls",
}] });

test("OpenAI 增量参数、工具、历史、文本和图片", async t => {
  const { requests, draft, turn } = fixture(t,
    stream(chunk({ tool_calls: [{ ...call("a", '{"id":'), index: 0 }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: "2}" } }] }, "tool_calls"), "[DONE]"),
    stream(chunk({ content: "已" }), chunk({ content: "找到" }, "stop"), "[DONE]"));
  turn.history = [{ role: "user", text: "x".repeat(32000) }, { role: "assistant", text: "之前" }];
  turn.input = { ...input, attachments: [
    attachment("a.txt", "text/plain", "材料"), attachment("b.png", "image/png", "png"),
  ] };
  assert.equal(await runApi(turn, model, key), "已找到");
  assert.deepEqual(draft, ["已", "已找到"]);
  assert.equal(requests.length, 2);
  const [first, second] = requests;
  assert.equal(first.url, "https://example.invalid/v1/chat/completions");
  assert.equal(first.headers.authorization, "Bearer " + key);
  assert.equal(first.redirect, "error");
  assert.equal(first.body.tools[0].function.parameters.properties.id.type, "number");
  assert.deepEqual(first.body.messages.map(m => m.role), ["system", "assistant", "user"]);
  assert.match(first.body.messages[2].content[1].text, /材料/);
  assert.match(first.body.messages[2].content[2].image_url.url, /^data:image\/png;base64,/);
  assert.deepEqual(second.body.messages.at(-2).tool_calls, [call("a", '{"id":2}')]);
  assert.deepEqual(second.body.messages.at(-1), { role: "tool", tool_call_id: "a", content: '{"id":2}' });
});

test("Anthropic 工具分块、结果回传、PDF 和完整 JSON 回复", async t => {
  const { requests, draft, turn } = fixture(t,
    stream({ type: "content_block_start", index: 0, content_block: { type: "tool_use", input: {}, id: "x", name: "find" } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"id":3}' } },
      { type: "message_delta", delta: { stop_reason: "tool_use" } }, { type: "message_stop" }),
    Response.json({ content: [{ type: "text", text: "已找到" }], stop_reason: "end_turn" }));
  turn.input = { ...input, attachments: [attachment("a.pdf", "application/pdf", "pdf")] };
  assert.equal(await runApi(turn, { ...model, protocol: "anthropic", baseUrl: "https://example.invalid" }, key), "已找到");
  assert.deepEqual(draft, ["已找到"]);
  const [first, second] = requests;
  assert.equal(first.url, "https://example.invalid/v1/messages");
  assert.equal(first.headers["x-api-key"], key);
  assert.equal(first.body.system, turn.system);
  assert.deepEqual(first.body.tools[0].input_schema.required, ["id"]);
  assert.equal(first.body.messages[0].content[1].type, "document");
  assert.deepEqual(second.body.messages.at(-2).content[0].input, { id: 3 });
  assert.deepEqual(second.body.messages.at(-1).content, [
    { type: "tool_result", tool_use_id: "x", content: '{"id":3}' },
  ]);
});

test("流中断、参数不完整和超限时不执行工具，不重试", async t => {
  const { turn, requests } = fixture(t,
    stream(chunk({ tool_calls: [call("a")] }, "tool_calls")),
    jsonCalls(call("a"), call("b", "{")),
    jsonCalls(...Array.from({ length: 33 }, (_, i) => call(String(i)))),
    new Response("敏感内容", { status: 429 }));
  const run = t.mock.fn();
  turn.tools = [{ ...tool, run }];
  await assert.rejects(runApi(turn, model, key), /中断/);
  await assert.rejects(runApi(turn, model, key), /JSON/);
  await assert.rejects(runApi(turn, model, key), /过多/);
  await assert.rejects(runApi(turn, model, key), e => /429/.test(e.message) && !e.message.includes("敏感内容"));
  assert.equal(run.mock.callCount(), 0);
  assert.equal(requests.length, 4);
});

test("取消时停止后续工具和请求，本地回环允许无凭据", async t => {
  const { turn, controller, requests } = fixture(t, jsonCalls(call("a"), call("b")));
  const run = t.mock.fn(async () => { controller.abort(); });
  turn.tools = [{ ...tool, run }];
  await assert.rejects(runApi(turn, { ...model, baseUrl: "http://127.0.0.1:8080/v1" }), { name: "AbortError" });
  assert.equal(run.mock.callCount(), 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers.authorization, undefined);
});

test("远程凭据仅用于安全地址", () => {
  assert.throws(() => validateApi(model), /Key/);
  for (const baseUrl of ["http://127.example.invalid", "https://user:secret@example.invalid", "https://example.invalid?apiKey=x"]) {
    assert.throws(() => validateApi({ ...model, baseUrl }, key), /API/);
  }
});

test("PI 只读取样本配置，不返回凭据，保存时重新匹配模型与端点", t => {
  const dir = mkdtempSync("./api-fixture-");
  t.after(() => {
    delete process.env.PI_CODING_AGENT_DIR;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.PI_CODING_AGENT_DIR = dir;
  const provider = {
    api: "openai-completions", baseUrl: model.baseUrl, apiKey: key, models: [{ id: model.model }],
  };
  writeFileSync(dir + "/models.json", JSON.stringify({ providers: {
    main: provider, unsupported: { ...provider, api: "openai-codex-responses" },
    command: { ...provider, apiKey: "!invalid-fixture" },
    custom: { ...provider, headers: { Authorization: key } },
  } }));
  assert.deepEqual(piModels(), ["main", "command"].map(provider => ({ ...model, provider, label: model.model })));
  assert.equal(piKey("main", model), key);
  assert.throws(() => piKey("command", model), /命令/);
  for (const change of [{ model: "other" }, { protocol: "anthropic" }, { baseUrl: model.baseUrl + "other" }]) {
    assert.throws(() => piKey("main", { ...model, ...change }), /不匹配/);
  }
  writeFileSync(dir + "/auth.json", JSON.stringify({ main: { type: "api_key", key: "fixture-changed" } }));
  assert.equal(piKey("main", model), "fixture-changed");
  writeFileSync(dir + "/auth.json", JSON.stringify({ main: { type: "oauth", access: "secret" } }));
  assert.throws(() => piKey("main", model), /手动/);
});

test("请求进行中取消，传递到 fetch 且不重试", async t => {
  const { turn, controller, requests } = fixture(t, ({ signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  const result = runApi(turn, model, key);
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, true);
});

test("第 13 轮工具请求被阻止", async t => {
  const { turn, requests } = fixture(t, ...Array.from({ length: 13 }, (_, i) => jsonCalls(call(String(i)))));
  const run = t.mock.fn(tool.run);
  turn.tools = [{ ...tool, run }];
  await assert.rejects(runApi(turn, model, key), /上限/);
  assert.equal(run.mock.callCount(), 12);
  assert.equal(requests.length, 13);
});

test("服务端、网络和工具抛出的敏感信息不写入错误", async t => {
  function fail() { throw new Error(key); }
  const { turn, requests } = fixture(t,
    Response.json({ error: { message: key } }), stream(key), fail, jsonCalls(call("x")));
  turn.tools = [{ ...tool, run: fail }];
  for (const expected of [/模型服务/, /JSON/, /连接失败/, /工具 find/]) {
    await assert.rejects(runApi(turn, model, key), error =>
      expected.test(error.message) && !error.message.includes(key));
  }
  assert.equal(requests.length, 4);
});

const responses = { ...model, protocol: "openai-responses" };
const action = {
  type: "function_call", id: "fc_1", call_id: "call_1", status: "completed",
  name: "find", arguments: '{"id":4}',
};

test("Responses 使用独立输入、扁平工具、加密推理回传和附件，无需服务端存储", async t => {
  const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "opaque", summary: [] };
  const { turn, requests, draft } = fixture(t,
    stream({ type: "response.output_item.done", item: action },
      { type: "response.completed", response: { status: "completed", output: [reasoning, action] } }),
    stream({ type: "response.output_text.delta", delta: "完" },
      { type: "response.output_text.delta", delta: "成" },
      { type: "response.completed", response: { status: "completed", output: [
        { type: "message", role: "assistant", content: [{ type: "output_text", text: "完成" }] },
      ] } }));
  turn.input = { ...input, attachments: [
    attachment("a.txt", "text/plain", "文本"), attachment("b.png", "image/png", "图片"),
    attachment("c.pdf", "application/pdf", "PDF"),
  ] };
  assert.equal(await runApi(turn, responses, key), "完成");
  assert.deepEqual(draft, ["完", "完成"]);
  assert.equal(requests.length, 2);
  const [first, second] = requests;
  assert.equal(first.url, "https://example.invalid/v1/responses");
  assert.equal(first.body.instructions, turn.system);
  assert.equal(first.body.store, false);
  assert.equal(first.body.tools[0].strict, false);
  assert.equal(first.body.tools[0].name, "find");
  assert.deepEqual(first.body.input[0].content.map(p => p.type), ["input_text", "input_text", "input_image", "input_file"]);
  assert.deepEqual(second.body.input.slice(-3), [reasoning, action, {
    type: "function_call_output", call_id: "call_1", output: '{"id":4}',
  }]);
});

test("Responses 流式错误、中断和不完整 JSON 不触发工具或回显错误", async t => {
  const partial = { type: "response.output_item.done", item: action };
  const { turn, requests } = fixture(t, stream(partial),
    stream(partial, { type: "response.failed", response: { error: { message: key } } }),
    stream(partial, { type: "response.incomplete", response: { output: [action] } }),
    Response.json({ status: "incomplete", output: [action] }),
    Response.json({ status: "completed", output: [{ ...action, status: "in_progress" }] }));
  const run = t.mock.fn();
  turn.tools = [{ ...tool, run }];
  for (let i = 0; i < 5; i++) {
    await assert.rejects(runApi(turn, responses, key), error => !error.message.includes(key));
  }
  assert.equal(run.mock.callCount(), 0);
  assert.equal(requests.length, 5);
});

test("Responses 兼容 event 行、缺少尾换行和无密钥的本机服务", async t => {
  const { turn, requests } = fixture(t, new Response(
    'event: response.output_text.delta\ndata: {"delta":"就绪"}\n\nevent: response.completed\ndata: {"response":{"status":"completed"}}'));
  assert.equal(await runApi(turn, { ...responses, baseUrl: "http://[::1]:1234/v1/responses" }), "就绪");
  assert.equal(requests[0].url, "http://[::1]:1234/v1/responses");
  assert.equal(requests[0].headers.authorization, undefined);
});

test("整批工具参数须通过 schema，避免执行半批操作", async t => {
  const { turn } = fixture(t, jsonCalls(call("a"), call("b", '{"id":"wrong"}')));
  const run = t.mock.fn();
  turn.tools = [{ ...tool, run }];
  await assert.rejects(runApi(turn, model, key), /参数不符合/);
  assert.equal(run.mock.callCount(), 0);
});

test("PI 以模型级地址、协议和标准认证头为准，字面量和显式环境变量分开处理", t => {
  const dir = mkdtempSync("./api-fixture-");
  t.after(() => {
    delete process.env.PI_CODING_AGENT_DIR;
    delete process.env.SECRETARY_FIXTURE_ENV;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.PI_CODING_AGENT_DIR = dir;
  process.env.SECRETARY_FIXTURE_ENV = "test-only-value";
  const entry = { id: model.model, name: "Private", api: "openai-responses", baseUrl: model.baseUrl };
  const provider = {
    api: "openai-completions", baseUrl: "https://other.invalid", apiKey: "SECRETARY_FIXTURE_ENV",
    models: [entry],
  };
  writeFileSync(dir + "/models.json", JSON.stringify({ providers: {
    plain: provider,
    auth: { ...provider, headers: { Authorization: "Bearer old" },
      models: [{ ...entry, headers: { authorization: "Bearer $SECRETARY_FIXTURE_ENV" } }] },
    claude: { ...provider, models: [{ ...entry, api: "anthropic-messages", headers: {
      "X-API-Key": "prefix-${SECRETARY_FIXTURE_ENV}$$",
    } }] },
    unsupported: { ...provider, headers: { "x-custom": "secret" } },
    offline: { ...provider, apiKey: undefined, models: [{ ...entry, baseUrl: "http://localhost:8080/v1" }] },
  } }));
  const models = piModels();
  assert.deepEqual(models.map(m => m.provider), ["plain", "auth", "claude", "offline"]);
  assert.deepEqual(models[0], { ...responses, label: "Private", provider: "plain" });
  assert.equal(piKey("plain", responses), "SECRETARY_FIXTURE_ENV");
  assert.throws(() => piKey("plain", { ...responses, baseUrl: provider.baseUrl }), /不匹配/);
  assert.equal(piKey("auth", responses), "test-only-value");
  assert.equal(piKey("claude", models[2]), "prefix-test-only-value$");
  assert.equal(piKey("offline", models[3]), "");
  writeFileSync(dir + "/auth.json", JSON.stringify({
    plain: { type: "api_key", key: "$SECRETARY_FIXTURE_ENV", env: { SECRETARY_FIXTURE_ENV: "from-fixture" } },
  }));
  assert.equal(piKey("plain", responses), "from-fixture");
});

test("Responses 使用实际秘书工具的可选参数和权限，设置结果不含凭据", async t => {
  const { turn, requests } = fixture(t,
    Response.json({ status: "completed", output: [{ ...action, name: "settings_view", arguments: "{}" }] }),
    Response.json({ status: "completed", output: [{ type: "message", role: "assistant",
      content: [{ type: "output_text", text: "可查看设置" }] }] }));
  const state = { secretary: { name: "测试", model: responses, projects: [] }, apiKey: key };
  turn.tools = createTools({ get: () => state }, {}, { secretaryId: "s", projectIds: [], requestId: "view", text: "查看设置", attachments: [] });
  assert.equal(await runApi(turn, responses, key), "可查看设置");
  const tools = requests[0].body.tools;
  assert.ok(tools.some(t => t.name === "settings_view"));
  assert.ok(tools.every(t => t.parameters.type === "object" && !t.strict));
  assert.equal(tools.some(t => t.name === "project_shell" || t.name === "project_create"), false);
  assert.equal(JSON.stringify(requests[1].body).includes(key), false);
  assert.equal(JSON.parse(requests[1].body.input.at(-1).output).name, "测试");
});
