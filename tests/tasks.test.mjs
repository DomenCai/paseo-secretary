import test from "node:test";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createTasks } from "../server/tasks.ts";
import { catalog } from "../server/host.ts";

const worker = { provider: "p", model: "a", role: "worker", instruction: "确认部署现状" };
const plan = { title: "核对部署", requirements: "只读", projectId: "proj", workers: [worker] };
const input = { secretaryId: "s", projectIds: ["proj"], requestId: "msg", text: "查一下现状", attachments: [] };
function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "task-test-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = { projectId: "proj", projectDisplayName: "工程", projectRootPath: join(root, "proj") };
  mkdirSync(project.projectRootPath);
  mkdirSync(join(root, "private"));

  let state = { tasks: [], secretary: {
    id: "s", projects: [{ id: "proj", path: project.projectRootPath }], maxRounds: 2, archiveHours: 72, deadlock: "ask",
  }};
  const store = {
    dir: () => join(root, "private", "s"), get: () => structuredClone(state), list: () => [{ id: "s" }],
    update(_, fn) { const copy = structuredClone(state); fn(copy); state = copy; },
  };
  const agents = new Map();
  const hooks = new Map();
  const server = { addHook(name, hook) { hooks.set(name, hook); return () => hooks.delete(name); } };
  const calls = { archive: [], send: [], follow: [], create: [], createAgent: [] };
  const ws = { id: "ws", ...project, workspaceKind: "directory", workspaceDirectory: project.projectRootPath };
  const handle = {
    ...ws, current: () => ws, refresh: async () => ws,
    agents: { create: async ({ config }) => {
      calls.createAgent.push(config);
      const id = "a" + agents.size;
      const [provider, ...model] = config.provider.split("/");
      const agent = {
        id, workspaceId: ws.id, provider, model: model.join("/"), status: "idle",
        pendingPermissions: [], rows: [],
      };
      agents.set(id, agent);
      return agent;
    } },
  };
  const p = {
    projects: { list: async () => ({ projects: [project] }) },
    terminals: { list: async () => ({ entries: [] }) },
    workspaces: {
      open: async () => handle, ref: () => handle,
      create: async options => { calls.create.push(options); ws.workspaceKind = options.source.kind; return handle; },
      archive: async id => { calls.archive.push(id); return { archivedAt: "2026-01-01" }; },
    },
    providers: {
      waitForReady: async () => {},
      listAvailable: async () => ({ providers: [{ provider: "p", available: true }, { provider: "x", available: false }] }),
      listModels: async () => ({ models: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", isSelectable: false }] }),
      listModes: async () => ({ modes: [{ id: "read", label: "只读" }] }),
    },
    agents: {
      ref(id) {
        const agent = agents.get(id);
        return {
          refresh: async () => ({ agent }),
          queue: {
            list: async () => ({ items: agent.queued ?? [], held: false }),
            withdraw: async id => {
              agent.queued = agent.queued.filter(item => item.id !== id);
              return { withdrawn: true };
            },
          },
          timeline: { refetch: async () => ({ entries: agent.rows }) },
          async send(text, { messageId, activeTurnBehavior }) {
            assert.equal(activeTurnBehavior, "queue");
            calls.send.push({ id, text });
            if (calls.disconnect) throw new Error("connection lost");
            agent.turnId = "turn-" + messageId;
            agent.rows = [{ turnId: agent.turnId, seqEnd: 1, item: { type: "user_message", text, clientMessageId: messageId } }];
          },
        };
      },
      list: async () => ({ entries: [...agents.values()].map(agent => ({ agent })), pageInfo: { hasMore: false } }),
    },
  };
  let api;
  function restart() {
    api?.dispose();
    api = createTasks(server, store, (...args) => calls.follow.push(args));
    api.start(p);
  }
  restart();
  t.after(() => { api.dispose(); assert.equal(hooks.size, 0); });
  const task = () => store.get().tasks[0];
  const run = (name, args, message = input) =>
    api.tools(p, "s", message).find(tool => tool.name === name).run(args, new AbortController().signal);
  const delegate = (extra = {}, message) => run("task_delegate", { ...plan, ...extra }, message);
  const resolve = (action, extra = {}) => run("task_resolve", { action, taskId: task().id, version: task().version, ...extra });
  const hook = (name, id, extra = {}) => hooks.get(name)({ agent: agents.get(id), turnId: agents.get(id)?.turnId, ...extra }, { paseo: p });
  async function done(id = "a0", text = "查证完毕") {
    const agent = agents.get(id);
    await hook("agent.turn.before", id);
    agent.rows.push({ turnId: agent.turnId, seqEnd: 2, item: { type: "assistant_message", text } });
    await hook("agent.turn.after", id, { outcome: { kind: "completed" } });
  }
  const note = text => api.note(p, { ...input, text, taskId: task().id });
  const resume = () => api.note(p, { ...input, text: "确认继续", requestId: "continue:x", taskId: task().id });
  return { p, delegate, calls, hook, task, run, note, resolve, done, agents, restart, store, resume, ws, handle };
}

test("目录按宿主可用性过滤，不隐式切换模型", async t => {
  const { p, delegate, calls } = setup(t);
  assert.deepEqual(await catalog.providers(p), [{ id: "p", label: "p" }]);
  assert.deepEqual((await catalog.models(p, "p")).models.map(m => m.id), ["a", "b"]);
  assert.deepEqual(await catalog.addProject(p, "/repo"), (await catalog.projects(p))[0]);
  await assert.rejects(delegate({ workers: [{ ...worker, model: "c" }] }), /不可用/);
  assert.equal(calls.create.length, 0);
});

test("同任务多人并行，审批后保留跟进，全部完结只唤醒一次，核对后交付并归档", async t => {
  const { delegate, hook, task, done, calls, resolve } = setup(t);
  const result = await delegate({ workers: [worker, { ...worker, model: "b" }] });
  assert.equal(result.agents.length, 2);
  assert.equal(calls.create.length, 1);
  await hook("agent.permission.before", "a1", { request: { id: "r", name: "shell" } });
  assert.match(task().attention, /审批/);
  await hook("agent.permission.after", "a1", { requestId: "r" });
  await done("a1");
  assert.equal(calls.follow.length, 0);
  await done();
  await hook("agent.turn.after", "a0", { outcome: { kind: "completed" } });
  assert.equal(calls.follow.length, 1);
  assert.equal(task().status, "waiting");
  await resolve("complete", { text: "核验通过", evidence: ["test ok"] });
  assert.equal(task().result, "核验通过");
  assert.equal(task().evidence.length, 3);
  await resolve("archive");
  assert.deepEqual(calls.archive, ["ws"]);
});

test("同一交办的两个 Provider 在一个工作区，仅使用宿主支持的安全自动模式", async t => {
  const { p, delegate, calls, task, agents } = setup(t);
  p.providers.listModes = async provider => ({ modes: provider === "codex"
    ? [{ id: "auto-review" }, { id: "full-access" }]
    : [{ id: "bypassPermissions" }] });
  const result = await delegate({ workers: [
    { ...worker, provider: "codex", role: "participant" },
    { ...worker, provider: "claude", role: "participant" },
  ] });
  assert.equal(task().requestId, input.requestId);
  assert.equal(calls.create.length, 1);
  assert.equal(result.agents.length, 2);
  assert.deepEqual(result.agents.map(id => agents.get(id).workspaceId), ["ws", "ws"]);
  assert.deepEqual(calls.createAgent.map(config => config.modeId), ["auto-review", undefined]);
});

test("原生插话阻止旧成果交付，收窄不声称已停止", async t => {
  const { delegate, task, done, calls, resolve, note } = setup(t);
  await delegate();
  await note("只查原因，别改");
  assert.equal(task().status, "stopping");
  assert.match(task().attention, /无法确认中断/);
  await done();
  assert.equal(calls.follow.length, 0);
  assert.equal(task().result, undefined);
  await assert.rejects(resolve("complete", { text: "已完成" }));
  await resolve("reconcile");
  assert.equal(task().status, "waiting");
});

test("原生现场更改后阻止交付，保留原话与版本", async t => {
  const { delegate, task, done, agents, resolve } = setup(t);
  await delegate();
  await done();
  agents.get("a0").rows.push({ turnId: "manual", seqEnd: 3, item: { type: "user_message", text: "别发布" } });
  await assert.rejects(resolve("complete", { text: "已发布" }), /要求已更新/);
  assert.equal(task().version, 2);
  assert.match(task().attention, /别发布/);
  assert.equal(task().result, undefined);
});

test("断线与重启均不自动重发，不操作未授权项目", async t => {
  const { delegate, task, calls, restart, resolve } = setup(t);
  await assert.rejects(delegate({ projectId: "other" }), /未关联/);
  calls.disconnect = true;
  await assert.rejects(delegate(), /connection lost/);
  assert.equal(task().delivery, "unknown");
  restart();
  await resolve("reconcile");
  assert.equal(calls.send.length, 1);
  assert.equal(calls.follow.length, 0);
});

test("同一工作区复用原执行者，独立审查按模型身份校验", async t => {
  const { delegate, done, task, calls } = setup(t);
  const { taskId, version } = await delegate();
  await done();
  await delegate({ taskId, version, workers: [{ ...worker, agentId: "a0" }] }, { ...input, taskId, requestId: "event:2" });
  await done();
  assert.equal(calls.create.length, 1);
  assert.equal(task().executions[1].agentId, "a0");
  await assert.rejects(delegate({ taskId, version, workers: [{ ...worker, role: "reviewer", independent: true }] },
    { ...input, taskId, requestId: "event:3" }), /不同的底层模型/);
});

test("Worktree 只归档任务，保留工作树和分支", async t => {
  const { delegate, done, task, resolve, calls } = setup(t);
  await delegate({ isolation: "worktree" });
  await done();
  await resolve("complete", { text: "已核对" });
  await resolve("archive");
  assert.ok(task().archivedAt);
  assert.equal(calls.archive.length, 0);
});

test("只对仍属于任务的活动回合请求停止，用明确的 CLI 和 home，等待宿主核对", async t => {
  const childProcess = (await import("node:child_process")).default;
  const { delegate, agents, hook, task, note } = setup(t);
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { PASEO_CLI: "/test/paseo", PASEO_HOME: "/test/home", PASEO_HOST: "other" };
  await delegate();
  const agent = agents.get("a0");
  agent.activeTurn = { turnId: agent.turnId };
  await hook("agent.turn.before", agent.id);
  const exec = t.mock.method(childProcess, "execFile", (_cli, _args, _options, callback) => {
    agent.activeTurn = null;
    callback(null);
  });
  await note("停止操作");
  assert.equal(exec.mock.callCount(), 1);
  const [cli, args, options] = exec.mock.calls[0].arguments;
  assert.equal(cli, "/test/paseo");
  assert.deepEqual(args, ["stop", agent.id, "--home", "/test/home", "--json"]);
  assert.equal(options.env.PASEO_HOST, undefined);
  assert.equal(options.shell, false);
  assert.equal(task().status, "waiting");
  assert.match(task().requirements, /只读.*\n.*停止操作/);
});

test("现场已切换回合则不调用 CLI", async t => {
  const childProcess = (await import("node:child_process")).default;
  const exec = t.mock.method(childProcess, "execFile", () => { throw new Error("unexpected stop"); });
  const { delegate, agents, hook, note, task } = setup(t);
  await delegate();
  const agent = agents.get("a0");
  await hook("agent.turn.before", agent.id);
  agent.activeTurn = { turnId: "another" };
  await note("停止");
  assert.equal(exec.mock.callCount(), 0);
  assert.equal(task().status, "stopping");
  assert.match(task().attention, /变更/);
});

test("讨论交换原文，所有原参与者逐一核对后才能交付", async t => {
  const { delegate, done, task, resolve, calls } = setup(t);
  const group = [worker, { ...worker, model: "b" }].map(w => ({ ...w, role: "participant" }));
  const { taskId, version } = await delegate({ workers: group });
  await done("a0", "甲原文");
  await done("a1", "乙原文");
  await assert.rejects(resolve("complete", { text: "已达成共识" }), /核对同一结论/);
  const next = group.map((w, i) => ({ ...w, role: "confirm", agentId: "a" + i }));
  await delegate({ taskId, version, requirements: "核对统一结论", workers: next }, { ...input, taskId, requestId: "event:2" });
  assert.match(calls.send.at(-1).text, /甲原文/);
  assert.match(calls.send.at(-2).text, /乙原文/);
  await done("a0", "同意");
  await done("a1", "同意");
  await resolve("complete", { text: "均已同意" });
  assert.equal(task().status, "completed");
});

test("普通补充等待旧回合结束，再唤醒秘书处理新版，不直接交付或重发", async t => {
  const { delegate, task, calls, done, note, resolve } = setup(t);
  const { taskId } = await delegate();
  await note("补上日志位置");
  await done();
  assert.equal(task().version, 2);
  assert.equal(calls.follow.length, 1);
  assert.equal(calls.send.length, 1);
  assert.match(calls.follow[0][3], /补上日志位置/);
  await assert.rejects(resolve("complete", { text: "旧结果" }));
  await delegate({ taskId, version: 2, workers: [{ ...worker, agentId: "a0" }] },
    { ...input, requestId: "event:update", taskId });
  assert.equal(calls.send.length, 2);
  assert.match(calls.send[1].text, /只读\n用户补充：补上日志位置/);
});

test("工作区活动不返回其他会话原文或后台信息", async t => {
  const { delegate, run, agents } = setup(t);
  await delegate();
  agents.set("unmanaged", { id: "unmanaged", workspaceId: "ws", pendingPermissions: [{ name: "secret" }], rows: ["private"] });
  agents.set("hidden", { id: "hidden", workspaceId: "ws", background: true });
  const result = await run("worker_catalog", { projectId: "proj", workspaceId: "ws" });
  assert.equal(result.length, 2);
  assert.equal(result[1].pendingPermissions, 1);
  assert.doesNotMatch(JSON.stringify(result), /private|secret|hidden/);
  await assert.rejects(run("worker_catalog", { projectId: "other", workspaceId: "ws" }));
});

test("空闲到期仅自动归档终态 Local 工作区，重启不唤醒模型", async t => {
  const { delegate, done, resolve, store, restart, calls, task } = setup(t);
  await delegate();
  await done();
  await resolve("complete", { text: "已交付" });
  store.update("s", s => { s.tasks[0].updatedAt = Date.now() - 73 * 3600000; });
  restart();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.follow.length, 1);
  assert.equal(calls.archive.length, 1);
  assert.ok(task().archivedAt);
});

test("重启不能把旧回合的迟到结果当成续派授权", async t => {
  const { delegate, note, calls, restart, done, task } = setup(t);
  await delegate();
  await note("补上日志位置");
  restart();
  await done();
  assert.equal(calls.follow.length, 0);
  assert.equal(task().result, undefined);
});

test("同一用户请求换标题重入时只建一次工作区和 Worker", async t => {
  const { delegate, calls } = setup(t);
  const [one, two] = await Promise.all([delegate(), delegate({ title: "更名" })]);
  assert.equal(one.taskId, two.taskId);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].background, false);
  assert.equal(calls.send.length, 1);
});

test("创建过程中收窄要求，保留已建会话并阻止旧指令发送", async t => {
  const { delegate, handle, note, task, calls } = setup(t);
  const create = handle.agents.create;
  handle.agents.create = async config => {
    const agent = await create(config);
    await note("只查原因，不改代码");
    return agent;
  };
  await assert.rejects(delegate(), /要求已更新/);
  assert.equal(calls.send.length, 0);
  assert.equal(task().executions.length, 1);
  assert.match(task().executions[0].outcome, /未发送/);
  assert.equal(task().readOnly, true);
});

test("实际模型与指定不符时不发送，补充不得自动恢复失败任务", async t => {
  const { delegate, handle, note, task, calls } = setup(t);
  const create = handle.agents.create;
  handle.agents.create = async config => {
    const agent = await create(config);
    agent.runtimeInfo = { model: "b" };
    return agent;
  };
  await assert.rejects(delegate(), /模型配置/);
  await note("补上验证日志");
  await assert.rejects(delegate({ taskId: task().id, version: task().version }, {
    ...input, requestId: "event:retry", taskId: task().id,
  }), /确认继续/);
  assert.equal(calls.send.length, 0);
});

test("停止只撤回本任务尚未执行的排队消息", async t => {
  const { delegate, agents, task, note } = setup(t);
  await delegate();
  const agent = agents.get("a0");
  agent.queued = [{ id: task().tracking.runs[0].id }, { id: "manual" }];
  agent.rows = [];
  await note("停止");
  assert.deepEqual(agent.queued, [{ id: "manual" }]);
  assert.match(task().executions[0].outcome, /已撤回/);
  assert.notEqual(task().status, "cancelled");
});

test("只读约束随初始派发、原生插话及继续保留，不能转交其他项目", async t => {
  const { delegate, calls, done, task, agents, resume, run, store, resolve } = setup(t);
  const { taskId } = await delegate({}, { ...input, text: "只查不改" });
  assert.match(calls.send[0].text, /用户明确只读/);
  await done();
  assert.equal(calls.follow[0][4], "report");
  agents.get("a0").rows.push({ turnId: "manual", seqEnd: 3, item: { type: "user_message", text: "禁止写入" } });
  await assert.rejects(resolve("complete", { text: "通过" }));
  await resume();
  assert.equal(task().readOnly, true);
  store.update("s", s => s.secretary.projects.push({ ...s.secretary.projects[0], id: "other" }));
  await assert.rejects(run("worker_catalog", { projectId: "other" }, { ...input, taskId, projectIds: [] }), /指定项目/);
  await delegate({ taskId, version: task().version }, { ...input, taskId, requestId: "continue:1" });
  assert.match(calls.send.at(-1).text, /用户明确只读/);
});

test("返工复核沿用原执行者与审查者，未经复核不能交付", async t => {
  const { delegate, calls, done, resolve, agents } = setup(t);
  const { taskId, version } = await delegate();
  const reviewer = { ...worker, role: "reviewer", model: "b", independent: true };
  async function again(w, eventId) {
    await delegate({ taskId, version, workers: [w] }, { ...input, requestId: "event:" + eventId, taskId });
  }
  await done();
  await again(reviewer, 2);
  await done("a1", "需要返工");
  await again(worker, 3);
  await done("a0", "已返工");
  await assert.rejects(resolve("complete", { text: "通过" }), /复核/);
  await again(reviewer, 4);
  await done("a1");
  await resolve("complete", { text: "复核通过" });
  assert.deepEqual(calls.send.map(s => s.id), ["a0", "a1", "a0", "a1"]);
  assert.equal(agents.size, 2);
});

test("讨论达到上限，异议不得交付或无限重复最终核对", async t => {
  const { delegate, done, resolve, store } = setup(t);
  store.update("s", s => { s.secretary.maxRounds = 1; });
  const group = [worker, { ...worker, model: "b" }].map(w => ({ ...w, role: "participant" }));
  const { taskId, version } = await delegate({ workers: group });
  await done();
  await done("a1");
  const confirm = { taskId, version, workers: group.map(w => ({ ...w, role: "confirm" })) };
  await delegate(confirm, { ...input, requestId: "event:2", taskId });
  await done("a0", "同意");
  await done("a1", "异议");
  await assert.rejects(resolve("complete", { text: "均已同意" }), /明确同意/);
  const event = { ...input, requestId: "event:3", taskId };
  await assert.rejects(delegate(confirm, event), /已最终核对/);
  await assert.rejects(delegate({ taskId, version, workers: group }, event), /讨论达到上限/);
});

test("已原生恢复的 Local 工作区续办复用原 ID，不按目录打开其他工作区", async t => {
  const { delegate, done, resolve, resume, calls, p, task } = setup(t);
  p.workspaces.open = async () => assert.fail("不得按路径恢复");
  const { taskId } = await delegate();
  await done();
  await resolve("complete", { text: "完成" });
  await resolve("archive");
  await resume();
  await delegate({ taskId, version: task().version }, { ...input, requestId: "continue:2", taskId });
  assert.equal(calls.create.length, 1);
  assert.equal(calls.send.at(-1).id, "a0");
});

test("原生用户抢先发起新回合不算本任务收到，撤回旧版排队消息", async t => {
  const { delegate, task, hook, agents, calls } = setup(t);
  await delegate();
  const agent = agents.get("a0");
  agent.queued = [{ id: task().tracking.runs[0].id }];
  agent.turnId = "onsite";
  agent.rows = [{ turnId: "onsite", seqEnd: 2, item: { type: "user_message", text: "禁止改动" } }];
  await hook("agent.turn.before", "a0");
  assert.equal(task().version, 2);
  assert.equal(task().readOnly, true);
  assert.equal(task().delivery, "unsent");
  assert.equal(agent.queued.length, 0);
  assert.equal(calls.follow.length, 0);
});

test("归档不会终止现场终端", async t => {
  const { delegate, done, resolve, calls, p } = setup(t);
  await delegate();
  await done();
  await resolve("complete", { text: "核验通过" });
  p.terminals.list = async () => ({ entries: [{ id: "terminal" }] });
  await assert.rejects(resolve("archive"), /终端/);
  assert.equal(calls.archive.length, 0);
});

test("未恢复的归档工作区显式续办时保留关联并使用新的可见工作区", async t => {
  const { delegate, done, resolve, resume, calls, p, task } = setup(t);
  const { taskId } = await delegate();
  await done();
  await resolve("complete", { text: "核验通过" });
  await resolve("archive");
  const ref = p.workspaces.ref;
  p.workspaces.ref = () => ({ refresh: async () => null });
  await resume();
  const ws = { ...ref(), id: "restored" };
  ws.refresh = async () => ({ ...ref().current(), id: "restored" });
  ws.agents = { create: async config => {
    const agent = await ref().agents.create(config);
    agent.workspaceId = "restored";
    return agent;
  }};
  p.workspaces.ref = () => ws;
  p.workspaces.create = async options => { calls.create.push(options); return ws; };
  await delegate({ taskId, version: task().version }, { ...input, requestId: "continue:2", taskId });
  assert.equal(calls.create.length, 2);
  assert.equal(task().workspaceId, "restored");
  assert.equal(task().tracking.runs[0].workspace, "ws");
  assert.equal(task().tracking.runs[1].workspace, "restored");
});

test("首位参与者在后续发言人接收前回报，同轮讨论仍独立", async t => {
  const { p, delegate, calls, done } = setup(t);
  const ref = p.agents.ref;
  let early = false;
  p.agents.ref = id => {
    const agent = ref(id);
    if (id === "a1" && !early) {
      early = true;
      const refresh = agent.refresh;
      agent.refresh = async () => {
        await done("a0", "甲的首轮结论");
        return refresh();
      };
    }
    return agent;
  };
  await delegate({ workers: ["a", "b"].map(model => ({ ...worker, model, role: "participant" })) });
  assert.equal(early, true);
  assert.doesNotMatch(calls.send[1].text, /甲的首轮结论/);
});
