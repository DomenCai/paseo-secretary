import assert from "node:assert/strict";
import { linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createStore } from "../server/store.ts";

const settings = {
  name: "Work", avatar: "", description: "",
  model: { kind: "coding", provider: "test", model: "code" },
  projects: [], preferences: "", idleHours: 24, archiveHours: 72,
  maxRounds: 3, deadlock: "ask", instruction: "",
};
const api = {
  kind: "api", protocol: "openai", model: "chat", baseUrl: "https://api.example.org/v1",
  shell: false, write: false,
};
const task = {
  id: "task", title: "测试", request: "", requirements: "", version: 1,
  projectIds: [], executions: [], status: "running", delivery: "received", updatedAt: 1,
  evidence: [], unread: false, history: [], isolation: "local",
  tracking: { runs: [], calls: [], external: [], rounds: 0, internal: "private" },
};

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), ".store-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const events = [];
  const open = () => createStore(root, id => events.push(id));
  return { store: open(), open, events };
}

test("独立私有目录、读写快照、写入失败和重启", t => {
  const { store, open, events } = fixture(t);
  const a = store.save({ settings });
  const b = store.save({ settings: { ...settings, name: "Personal" } });
  assert.notEqual(store.dir(a.id), store.dir(b.id));
  assert.throws(() => store.dir("../"), /不存在/);
  const path = store.dir(a.id);
  for (const [file, mode] of [["", 0o700], ["memory", 0o700], ["state.json", 0o600]]) {
    assert.equal(statSync(join(path, file)).mode & 0o777, mode);
  }
  a.name = "mutated";
  store.get(a.id).secretary.name = "mutated";
  const message = { id: "one", text: "original", role: "user", at: 0 };
  store.update(a.id, state => {
    state.messages.push(message);
    state.session = { at: 1, model: settings.model, agentId: "agent" };
  });
  message.text = "mutated";
  assert.equal(store.detail(a.id).messages[0].text, "original");
  assert.throws(() => store.update(a.id, state => { state.lastTurnAt = 1n; }), /BigInt/);
  assert.equal(store.get(a.id).lastTurnAt, undefined);
  assert.deepEqual(readdirSync(path).sort(), ["memory", "state.json"]);
  assert.deepEqual(events, [a.id, b.id, a.id]);
  const restarted = open();
  assert.equal(restarted.get(a.id).secretary.name, "Work");
  assert.equal(restarted.detail(a.id).agentId, "agent");
  assert.equal(restarted.detail(a.id).busy, false);
  assert.equal(restarted.detail(b.id).messages.length, 0);
  const updated = restarted.save({ id: a.id, revision: 1, settings: { ...settings,
    model: { ...settings.model, model: "new-model" },
  } });
  assert.equal(updated.revision, 2);
  assert.equal(restarted.detail(a.id).agentId, undefined);
});

test("密钥只可留在相同地址与协议，失效版本不能覆盖，公开返回不含私有信息", t => {
  const { store, open, events } = fixture(t);
  const value = { ...settings, model: api };
  const created = store.save({ settings: value, apiKey: "private" });
  const { id, revision } = created;
  assert.equal(created.hasKey, true);
  assert.equal(store.save({ id, revision, settings: value }).revision, revision);
  const restarted = open();
  assert.equal(restarted.apiKey(id), "private");
  assert.equal("apiKey" in restarted.get(id), false);
  assert.throws(() => store.update(id, s => {
    s.secretary.model.baseUrl = "https://other.example.org";
  }), /设置/);
  for (const model of [
    { ...api, protocol: "anthropic" },
    { ...api, baseUrl: "https://other.example.org/v1" },
    { ...api, baseUrl: "https://api.example.org/v2" },
  ]) {
    assert.throws(() => store.save({ id, revision, settings: { ...settings, model } }));
  }
  store.update(id, s => {
    assert.equal("apiKey" in s, false);
    s.tasks.push(task);
    s.proposals.push({
      id: "p", summary: "更新偏好", revision, state: "accepted", changes: { preferences: "" },
      previous: { preferences: "private" },
    });
  });
  assert.doesNotMatch(JSON.stringify([created, store.list(), store.detail(id)]),
    /private|apiKey|previous|tracking|isolation/);
  const rotated = store.save({ id, revision, settings: value, apiKey: "other" });
  assert.equal(rotated.revision, revision + 1);
  assert.throws(() => store.save({ id, revision, settings }), /刷新/);
  assert.throws(() => store.save({ id, settings }), /刷新/);
  assert.equal(store.apiKey(id), "other");
  const local = { ...api, baseUrl: "http://127.0.0.1:8000" };
  store.save({ id, revision: rotated.revision, settings: { ...settings, model: local } });
  assert.equal(open().apiKey(id), undefined);
  assert.equal(events.length, 5);
});

test("提议确认、拒绝和跨重启撤销均校验有效版本及状态", t => {
  const { store, open } = fixture(t);
  const { id, revision } = store.save({ settings });
  const changes = { preferences: "new", temporaryPreferences: [{ text: "temp", expiresAt: 2 }] };
  store.update(id, s => {
    for (const key of ["first", "second", "unsafe"]) {
      s.proposals.push({
        id: key, summary: "调整设置", changes: key === "unsafe" ? { model: api } : changes,
        state: "pending", revision,
      });
    }
  });
  assert.throws(() => store.decide(id, "unsafe", "accept"), /权限/);
  store.decide(id, "first", "accept");
  assert.equal(store.detail(id).secretary.preferences, "new");
  assert.equal(store.detail(id).proposals[0].revision, 2);
  assert.throws(() => store.decide(id, "first", "accept"), /已处理/);
  const restarted = open();
  assert.throws(() => restarted.decide(id, "second", "accept"), /刷新/);
  restarted.decide(id, "second", "reject");
  restarted.decide(id, "first", "undo");
  assert.deepEqual(restarted.detail(id).secretary, { ...settings, id, revision: 3, hasKey: false });
  assert.deepEqual(restarted.detail(id).proposals.map(p => p.state), ["undone", "rejected", "pending"]);
  assert.throws(() => restarted.decide(id, "first", "undo"), /已处理/);
});

test("按消息 ID 向前翻页，插入新消息不漂移", t => {
  const { store } = fixture(t);
  const { id } = store.save({ settings });
  const message = i => ({ id: String(i), at: 1, text: "", role: "user" });
  store.update(id, s => { s.messages = Array.from({ length: 201 }, (_, i) => message(i)); });
  const page = before => {
    const { messages, hasMore } = store.detail(id, before);
    return [messages[0]?.id, messages.at(-1)?.id, hasMore];
  };
  assert.deepEqual(page(), ["101", "200", true]);
  store.update(id, s => s.messages.push(message(201)));
  assert.deepEqual(page("101"), ["1", "100", true]);
  assert.deepEqual(page("1"), ["0", "0", false]);
  assert.deepEqual(page("0"), [undefined, undefined, false]);
  assert.throws(() => page("missing"), /未找到/);
});

test("重启后标记不确定的操作，保留已交付结果，不会重复标记", t => {
  const { store, open } = fixture(t);
  const { id } = store.save({ settings });
  store.update(id, s => {
    s.tasks.push(task, {
      ...task, id: "sending", status: "dispatching", delivery: "sending", readOnly: true,
      executions: [{ agentId: "worker", role: "worker", provider: "test", model: "test", at: 1, version: 1 }],
      tracking: { ...task.tracking, runs: [
        { id: "r", phase: "prepared", workspace: "ws", permissions: [] },
      ] },
    }, { ...task, id: "done", status: "completed", unread: true, result: "done" });
    for (const state of ["queued", "running", "sent"]) {
      s.messages.push({ id: state, at: 1, text: "", role: "user", state });
    }
  });
  assert.equal(store.list()[0].running, 2);
  const restarted = open();
  const { tasks, messages } = restarted.detail(id);
  assert.deepEqual(messages.map(m => m.state), ["failed", "failed", "sent", undefined]);
  assert.equal(messages.at(-1).role, "error");
  assert.deepEqual(tasks.map(t => t.status), ["waiting", "waiting", "completed"]);
  assert.deepEqual(tasks.map(t => t.delivery), ["received", "unknown", "received"]);
  assert.equal(restarted.get(id).tasks[1].tracking.runs[0].phase, "prepared");
  assert.equal(restarted.get(id).tasks[1].readOnly, true);
  assert.equal("readOnly" in tasks[1], false);
  assert.equal(tasks[2].result, "done");
  assert.deepEqual(restarted.list(), [
    { id, name: "Work", avatar: "", revision: 1, running: 0, attention: 2, unread: 1 },
  ]);
  assert.deepEqual(open().detail(id), restarted.detail(id));
});

test("坏记录与硬链接仅隔离对应秘书，保留原始文件，日志不带内容或密钥", t => {
  const { store, open } = fixture(t);
  const good = store.save({ settings });
  const bad = [
    () => '{"apiKey":"private",oops',
    state => JSON.stringify({ ...state, secretary: { ...state.secretary, id: good.id } }),
    state => JSON.stringify({ ...state, messages: [null] }),
    state => JSON.stringify({ ...state, tasks: [{ ...task, tracking: { runs: 1 } }] }),
    state => JSON.stringify({ ...state, apiKey: "private" }),
  ].map(corrupt => {
    const { id } = store.save({ settings });
    const path = join(store.dir(id), "state.json");
    const contents = corrupt(store.get(id));
    writeFileSync(path, contents);
    return { id, path, contents };
  });
  const linked = store.save({ settings });
  const dir = store.dir(linked.id);
  linkSync(join(dir, "state.json"), join(dir, "memory", "copy.md"));
  const errors = t.mock.method(console, "error", () => {});
  const restarted = open();
  assert.deepEqual(restarted.list().map(s => s.id), [good.id]);
  assert.equal(errors.mock.callCount(), bad.length + 1);
  const logs = JSON.stringify(errors.mock.calls.map(call => call.arguments));
  assert.doesNotMatch(logs, /private|apiKey|Work/);
  for (const { id, path, contents } of bad) {
    assert.ok(logs.includes(id));
    assert.equal(readFileSync(path, "utf8"), contents);
    assert.throws(() => restarted.save({ id, revision: 1, settings }), /不存在/);
  }
});

test("长对话正文不截断，引用项目和附件快照互不影响", t => {
  const { store, open } = fixture(t);
  const { id } = store.save({ settings });
  const text = "a".repeat(32000);
  const references = { projectIds: ["project"], attachments: [{ name: "file", mime: "text/plain" }] };
  store.update(id, s => {
    s.messages = Array.from({ length: 150 }, (_, i) => ({
      id: String(i), at: i, role: "user", text, ...references,
    }));
  });
  references.attachments[0].name = "changed";
  const snapshot = store.get(id);
  snapshot.messages[0].projectIds.pop();
  snapshot.messages[0].attachments.pop();
  const original = store.get(id).messages[0];
  assert.deepEqual(original.projectIds, ["project"]);
  assert.equal(original.attachments[0].name, "file");
  assert.deepEqual(open().detail(id, "1").messages, [original]);
});

test("手工更新后不可撤销过期的设置建议，密钥保持原作用域", t => {
  const { store, open } = fixture(t);
  const value = { ...settings, model: api };
  const { id, revision } = store.save({ settings: value, apiKey: "test-only" });
  store.update(id, s => {
    s.proposals.push({ id: "p", state: "pending", revision, summary: "偏好", changes: { preferences: "v2" } });
  });
  store.decide(id, "p", "accept");
  const next = store.save({ id, revision: 2, settings: { ...value, preferences: "v3" } });
  assert.equal(next.revision, 3);
  const restarted = open();
  assert.throws(() => restarted.decide(id, "p", "undo"), /刷新/);
  assert.equal(restarted.get(id).secretary.preferences, "v3");
  assert.equal(restarted.apiKey(id), "test-only");
});

test("长期对话不返回调度词，等待秘书核对不计为待决定；重启后需要人工恢复", t => {
  const { store, open } = fixture(t);
  const { id } = store.save({ settings });
  store.update(id, s => {
    s.messages.push({ role: "user", at: 1, id: "u", text: "检查进度" });
    for (let i = 0; i < 110; i++) s.messages.push({ role: "event", taskId: task.id, at: i + 2, id: "e" + i, text: "task_delegate" });
    s.tasks.push({ ...task, status: "waiting", attention: "已收到回报，等待秘书核对",
      tracking: { ...task.tracking, calls: ["u"] } });
  });
  const detail = store.detail(id);
  assert.equal(detail.hasMore, false);
  assert.equal(detail.messages.length, 1);
  assert.equal(detail.tasks[0].requestId, "u");
  assert.equal(store.list()[0].attention, 0);
  assert.equal(store.list()[0].running, 1);
  assert.equal(open().detail(id).tasks[0].stage, "decision");
});

test("切换模型不丢失未完成的审批或已有对话", t => {
  const { store } = fixture(t);
  const { id, revision } = store.save({ settings });
  store.update(id, s => {
    s.session = { agentId: "hidden", at: 1, model: settings.model, pendingApproval: true };
    s.messages.push({ id: "u", at: 1, role: "user", text: "查看进度", state: "running" });
  });
  const change = () => store.save({ id, revision, settings: { ...settings, model: { ...settings.model, mode: "auto-review" } } });
  assert.throws(change, /审批/);
  assert.equal(store.list()[0].attention, 1);
  assert.equal(store.detail(id).agentId, "hidden");
  store.update(id, s => { s.session.pendingApproval = false; });
  assert.throws(change, /回复/);
  store.update(id, s => { s.messages[0].state = "sent"; });
  change();
  assert.equal(store.detail(id).messages[0].text, "查看进度");
});
