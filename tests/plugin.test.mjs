import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { runInThisContext } from "node:vm";
import { changes, rpc } from "../shared/secretary.ts";
import { createStore } from "../server/store.ts";

const require = createRequire(import.meta.url);
const contribute = runInThisContext(readFileSync("dist/server.js", "utf8"))(require).default;

function start(t) {
  const handlers = new Map();
  const hooks = new Map();
  const dispose = contribute({
    handle(contract, handler) {
      assert.ok(!handlers.has(contract.name));
      handlers.set(contract.name, handler);
    },
    addHook(name, handler) {
      hooks.set(name, handler);
      return () => hooks.delete(name);
    },
  });
  t.after(() => dispose());
  const paseo = { projects: { list: async () => ({ projects: [] }) } };
  return {
    paseo,
    async call(method, input) {
      const contract = rpc[method];
      const output = await handlers.get(contract.name)(contract.input.parse(input), { paseo });
      return contract.output.parse(output);
    },
    subscribe(push) {
      return handlers.get(changes.name)({}, { paseo, push });
    },
    dispose,
  };
}

function testHome(t) {
  const home = mkdtempSync(join(import.meta.dirname, "plugin-"));
  const previous = process.env.PASEO_HOME;
  process.env.PASEO_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });

  return home;
}

const settings = {
  name: "Work", avatar: "", description: "", preferences: "", projects: [],
  model: { kind: "api", baseUrl: "https://test.invalid/v1", model: "test", protocol: "openai",
    write: false, shell: false },
  idleHours: 24, archiveHours: 72, maxRounds: 3, deadlock: "ask", instruction: "",
};

test("编译产物接通设置、消息、工具建议、订阅和重启恢复", { timeout: 5000 }, async t => {
  const home = testHome(t);
  const { call, subscribe, dispose } = start(t);
  const apiKey = "only-in-local-test";
  const work = await call("save", { settings, apiKey });
  const personal = await call("save", { settings: { ...settings, name: "Personal" }, apiKey });
  assert.equal(work.hasKey, true);
  assert.equal((await call("list", {})).length, 2);
  const invalid = { id: "missing", name: "Untrusted", path: home, description: "", preferences: "" };
  const untrusted = { settings: { ...settings, projects: [invalid] }, apiKey };
  const pi = { settings: { ...settings, model: { kind: "coding", provider: "pi", model: "test" } } };
  const english = error => !!error.message && !/\p{Script=Han}/u.test(error.message);
  await Promise.all([
    assert.rejects(call("save", { ...untrusted, locale: "zh-TW" }), /项目/),
    assert.rejects(call("save", untrusted), english),
    assert.rejects(call("save", { ...pi, locale: "zh" }), /pi 不能/),
    assert.rejects(call("save", { settings: { ...settings, model: { ...pi.settings.model, provider: "copilot" } } }), /copilot cannot/),
    assert.rejects(call("save", { ...pi, locale: "fr" }), english),
    assert.rejects(call("detail", { secretaryId: "unknown" }), english),
  ]);

  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.href, "https://test.invalid/v1/chat/completions");
    requests.push(JSON.parse(options.body));
    const choice = requests.length === 1
      ? { message: { tool_calls: [{ id: "change", function: {
          name: "settings_propose", arguments: '{"preferences":"使用中文"}',
        } }] }, finish_reason: "tool_calls" }
      : { message: { content: "设置待确认" }, finish_reason: "stop" };
    return Response.json({ choices: [choice] });
  });
  const next = Promise.withResolvers();
  const release = subscribe(async ({ secretaryId }) => {
    if (secretaryId !== work.id) return;
    const detail = await call("detail", { secretaryId });
    if (!detail.busy && detail.messages.length) next.resolve(detail);
  });
  const input = { secretaryId: work.id, requestId: "once", text: "以后用中文", projectIds: [], attachments: [] };
  await assert.rejects(call("send", { ...input, requestId: "continue:override", locale: "zh" }), /保留前缀/);
  await Promise.all([call("send", input), call("send", input)]);
  const detail = await next.promise;
  release();
  assert.equal(detail.messages.at(-1).text, "设置待确认");
  assert.doesNotMatch(detail.proposals[0].summary, /\p{Script=Han}/u);
  const chinese = await call("detail", { secretaryId: work.id, locale: "zh-CN" });
  assert.equal(chinese.proposals[0].summary, "更新秘书设置");
  assert.deepEqual(chinese.messages, detail.messages);
  assert.equal(requests.length, 2);
  assert.ok(!JSON.stringify([requests, detail]).includes(apiKey));
  assert.equal((await call("detail", { secretaryId: personal.id })).messages.length, 0);
  const decision = { secretaryId: work.id, proposalId: detail.proposals[0].id };
  await assert.rejects(call("decide", { ...decision, secretaryId: personal.id, action: "accept" }));
  await call("decide", { ...decision, action: "accept" });
  dispose();

  const restarted = start(t);
  const read = () => restarted.call("detail", { secretaryId: work.id });
  assert.equal((await read()).secretary.preferences, "使用中文");
  await restarted.call("decide", { ...decision, action: "undo" });
  assert.equal((await read()).secretary.preferences, "");
  await restarted.call("send", input);
  assert.equal((await read()).messages.length, 2);
  assert.equal(requests.length, 2);
});

test("继续任务按请求语言生成默认指令，已存错误按查看时语言显示", { timeout: 5000 }, async t => {
  const home = testHome(t);
  const store = createStore(join(home, "plugin-data", "paseo-secretary"), () => {});
  const project = { id: "p", name: "测试项目", path: mkdtempSync(join(home, "project-")), description: "", preferences: "" };
  const { id } = store.save({ settings: { ...settings, projects: [project] }, apiKey: "only-in-local-test" });
  store.update(id, s => s.tasks.push({
    id: "task", title: "测试", request: "用户请求停止", requirements: "任务要求", version: 1,
    projectIds: [project.id], executions: [], status: "waiting", delivery: "unsent", updatedAt: 1,
    evidence: [], unread: false, history: [], isolation: "local",
  }));
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  const { call, subscribe } = start(t);
  const read = locale => call("detail", { secretaryId: id, locale });
  for (const locale of ["zh-TW", "ko"]) {
    const done = Promise.withResolvers();
    const release = subscribe(async () => {
      const detail = await read(locale);
      if (!detail.busy && detail.messages.at(-1)?.role === "error") done.resolve(detail);
    });
    await call("task", { secretaryId: id, taskId: "task", action: "continue", locale });
    const detail = await done.promise;
    release();
    const current = detail.messages.at(-2);
    assert.equal(current.role, "user");
    assert.equal(/\p{Script=Han}/u.test(current.text), locale === "zh-TW");
    assert.equal(detail.tasks[0].request, "用户请求停止");
  }
  const [en, zh] = await Promise.all([read(), read("zh-CN")]);
  assert.deepEqual(en.messages.filter(m => m.role === "user"), zh.messages.filter(m => m.role === "user"));
  assert.doesNotMatch(en.messages.at(-1).text, /\p{Script=Han}/u);
  assert.match(zh.messages.at(-1).text, /本轮已暂停/);
  assert.match(en.messages.at(-1).text, /429/);
});

test("工具关闭时发前拦截且不保存失败消息，启用只改指定提供商并保留其他限制", async t => {
  testHome(t);
  const { call, paseo } = start(t);
  const codex = { provider: "codex" };
  const config = { providers: { codex: { paseoTools: { enabled: false, disabledTools: ["memory_search"] } } } };
  const writes = [];
  paseo.config = {
    get: async () => ({ config }),
    async patch(input) {
      writes.push(input);
      Object.assign(config.providers.codex.paseoTools, input.providers.codex.paseoTools);
      return { config };
    },
  };
  const { id } = await call("save", { settings: { ...settings, model: { kind: "coding", ...codex, model: "test" } } });
  assert.deepEqual(await call("readiness", codex), { issue: "provider" });
  const input = { secretaryId: id, requestId: "draft", text: "查看进度", projectIds: [], attachments: [] };
  await assert.rejects(call("send", input), /Paseo tools are off/);
  assert.equal((await call("detail", { secretaryId: id })).messages.length, 0);
  await assert.rejects(call("enableTools", { provider: "other" }));
  assert.deepEqual(writes, []);
  await call("enableTools", codex);
  assert.deepEqual(writes, [{ providers: { codex: { paseoTools: { enabled: true } } } }]);
  assert.deepEqual(await call("readiness", codex), { issue: "disabled", tools: ["memory_search"] });
  await assert.rejects(call("enableTools", codex));
  assert.equal(writes.length, 1);
});
