import { test } from "node:test";
import assert from "node:assert/strict";
import { listApprovals, respond } from "../server/approvals.ts";
import { sendTurn } from "../server/coding-turn.ts";

const read = {
  id: "permission-read", name: "Read", kind: "tool", provider: "claude",
  detail: { type: "read", filePath: "/project/README.md", content: "private file body" },
};
const memory = {
  id: "permission-memory", name: "paseo.memory_search", kind: "tool", provider: "codex",
  mcp: { server: "paseo", tool: "memory_search" },
  input: { query: "private memory keyword" },
};
const plan = {
  id: "permission-plan", name: "ExitPlanMode", kind: "plan", provider: "claude",
  title: "private plan title", description: "private plan body",
};
const shell = {
  id: "permission-shell", name: "CodexBash", kind: "tool", provider: "codex", title: "private command",
  detail: { type: "shell", command: "private command" },
};

function fixture() {
  const execution = { agentId: "worker", provider: "claude", model: "model", version: 1 };
  const run = { id: "run", workspace: "workspace", phase: "received", turn: "turn", permissions: [read.id, plan.id, shell.id] };
  const workspace = {
    id: "workspace", projectId: "project", workspaceDirectory: "/project",
    projectRootPath: "/project", metadata: { "secretary.task": "task" },
  };
  const task = {
    id: "task", version: 1, projectIds: ["project"], workspaceId: workspace.id, isolation: "local", status: "waiting",
    executions: [execution], tracking: { runs: [run] },
  };
  const state = {
    secretary: { id: "secretary", projects: [{ id: "project", path: "/project" }] },
    tasks: [task],
    session: { agentId: "secretary-session" },
  };
  const worker = {
    id: execution.agentId, provider: execution.provider, model: execution.model, cwd: "/project",
    workspaceId: workspace.id, status: "running", activeTurn: { turnId: "turn" },
    pendingPermissions: [read, plan, shell, { ...read, id: "not-tracked" }],
  };
  const secretary = {
    id: state.session.agentId, provider: "codex", cwd: "/secretary/coding", background: true,
    metadata: { "secretary.owner": "secretary" }, status: "running", activeTurn: { turnId: "secretary-turn" },
    pendingPermissions: [memory],
  };
  const store = {
    get: () => structuredClone(state), update: (_, change) => change(state), dir: () => "/secretary",
  };
  const responses = [];
  const listeners = new Map();
  const refs = [];
  const emit = (agent, event) => {
    for (const callback of listeners.get(agent.id) ?? []) callback({ agentId: agent.id, event });
  };
  const handle = agent => ({
    id: agent.id,
    async send() {
      emit(agent, { type: "permission_requested", request: memory });
    },
    async refresh() { return { agent }; },
    respondToPermission: value => {
      responses.push({ agentId: agent.id, ...value });
      return Promise.resolve();
    },
    timeline: {
      async refetch() { return { agent, entries: [] }; },
      subscribe(callback) {
        const other = listeners.get(agent.id) ?? new Set();
        other.add(callback);
        listeners.set(agent.id, other);
        return Object.assign(() => other.delete(callback), { ready: Promise.resolve() });
      },
    },
  });
  const workerHandle = handle(worker);
  const secretaryHandle = handle(secretary);
  const paseo = {
    agents: { ref(id) {
      refs.push(id);
      if (id === worker.id) return workerHandle;
      if (id === secretary.id) return secretaryHandle;
      throw new Error("unexpected ref");
    } },
    workspaces: { ref(id) {
      assert.equal(id, workspace.id);
      return { async refresh() { return workspace; } };
    } },
  };
  const input = { secretaryId: state.secretary.id, taskId: task.id, agentId: worker.id, requestId: read.id, decision: "allow" };
  return {
    paseo, store, state, workspace, worker, secretary, secretaryHandle, workerHandle, task, run, input,
    responses, emit, refs, listeners,
  };
}

test("没有待审批的对话详情无需请求宿主，核对实时工作区和请求 ID 后才展示审批", async () => {
  const f = fixture();
  assert.deepEqual(await listApprovals(f.paseo, { ...f.state, tasks: [] }), []);
  assert.deepEqual(f.refs, []);
  const listed = await listApprovals(f.paseo, f.state, "/secretary", "zh-CN");
  assert.deepEqual(listed.map(item => [item.requestId, item.canRespond]), [
    [read.id, true], [plan.id, false], [shell.id, false],
  ]);
  assert.equal(listed[0].description, "README.md");
  assert.doesNotMatch(JSON.stringify(listed), /private/);
  f.worker.workspaceId = "foreign-workspace";
  assert.deepEqual(await listApprovals(f.paseo, f.state, "/secretary", "zh-CN"), []);
});

test("审批只发给同任务的当前会话，等待对应回执并防止双击", async () => {
  const f = fixture();
  let processed = false;
  const pending = respond(f.paseo, f.store, f.input).then(() => { processed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.responses, [{ agentId: "worker", requestId: read.id, response: { behavior: "allow" } }]);
  assert.equal(processed, false);
  await assert.rejects(respond(f.paseo, f.store, { ...f.input, decision: "deny" }), /请求已变化/);
  f.emit(f.worker, { type: "permission_resolved", requestId: read.id, resolution: { behavior: "allow" } });
  await pending;
  assert.equal(f.listeners.get(f.worker.id).size, 0);
});

test("错误任务、被替换的回合、过期版本、未授权工作区及特殊审批均拒绝", async () => {
  const f = fixture();
  await assert.rejects(respond(f.paseo, f.store, { ...f.input, taskId: "other" }), /请求已变化/);
  await assert.rejects(respond(f.paseo, f.store, { ...f.input, requestId: plan.id }), /原生会话/);
  f.worker.activeTurn.turnId = "outside-turn";
  await assert.rejects(respond(f.paseo, f.store, f.input), /原生会话/);
  f.worker.activeTurn.turnId = "turn";
  f.task.version++;
  await assert.rejects(respond(f.paseo, f.store, f.input), /原生会话/);
  f.task.version--;
  f.workspace.metadata["secretary.task"] = "other";
  await assert.rejects(respond(f.paseo, f.store, f.input), /请求已变化/);
  assert.deepEqual(f.responses, []);
});

test("内联处理当前回合中由 Paseo 提供的秘书记忆工具，回执异常时提示核对", async () => {
  const f = fixture();
  f.state.session.pendingApproval = true;
  const input = { secretaryId: f.state.secretary.id, agentId: f.secretary.id, requestId: memory.id, decision: "deny" };
  assert.equal((await listApprovals(f.paseo, f.state, "/secretary", "en"))[0].canRespond, false);
  await assert.rejects(respond(f.paseo, f.store, input), /原生会话/);
  const signal = new AbortController().signal;
  const turn = sendTurn(f.secretaryHandle, {
    store: f.store, secretary: f.state.secretary, input: { text: "request" }, onText() {},
  }, {}, { signal, setSending() {}, disposed: () => false, checkModel() {} });
  await new Promise(resolve => setImmediate(resolve));
  const [listed] = await listApprovals(f.paseo, f.state, "/secretary", "en");
  assert.equal(listed.canRespond, true);
  assert.doesNotMatch(JSON.stringify(listed), /private memory/);
  const pending = respond(f.paseo, f.store, input);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.responses, [{ agentId: f.secretary.id, requestId: memory.id, response: { behavior: "deny" } }]);
  f.emit(f.secretary, { type: "permission_resolved", requestId: memory.id, resolution: { behavior: "allow" } });
  await assert.rejects(pending, /未确认审批结果/);
  f.emit(f.secretary, { type: "timeline", item: { type: "assistant_message", text: "done" } });
  f.emit(f.secretary, { type: "turn_completed" });
  assert.equal(await turn, "done");
});
