import test from "node:test";
import assert from "node:assert/strict";
import { publicTask, taskStage } from "../server/progress.ts";
import { checkingStop } from "../server/worker.ts";

function fixture() {
  const executions = ["codex", "antigravity"].map(provider => ({
    agentId: provider + "-agent", provider, model: "model", role: "participant",
    at: 1, version: 1, outcome: provider + " 的答复",
  }));
  const runs = executions.map(execution => ({
    id: execution.agentId + "-message", workspace: "ws", phase: "done", permissions: [],
  }));
  return {
    id: "task", title: "讨论方案", request: "让 Codex 和 Gemini 讨论", requirements: "先独立分析",
    projectIds: ["repo"], workspaceId: "ws", status: "waiting", version: 1, updatedAt: 1,
    delivery: "received", evidence: [], attention: "已收到回报，等待秘书核对", unread: false,
    history: [], executions, tracking: { calls: ["message"], rounds: 2, runs }, isolation: "local",
  };
}

test("已收到回报归入秘书核对，旧任务可关联原消息", () => {
  const task = fixture();
  const before = structuredClone(task);
  const view = publicTask(task);
  assert.equal(view.stage, "reviewing");
  assert.equal(view.requestId, "message");
  assert.equal(view.rounds, 2);
  assert.deepEqual(view.executions.map(e => e.phase), ["done", "done"]);
  assert.equal("tracking" in view, false);
  assert.deepEqual(task, before);
});

test("当前工作区的审批属于待处理，旧工作区或结束回合的请求不影响任务", () => {
  const task = fixture();
  task.tracking.runs[0].permissions.push("expired-approval");
  Object.assign(task.tracking.runs[1], { phase: "received", permissions: ["approval"] });
  assert.deepEqual(publicTask(task).executions.map(e => e.phase), ["done", "waiting"]);
  assert.equal(taskStage(task), "approval");
  task.tracking.runs[1].workspace = "old-workspace";
  assert.equal(taskStage(task), "reviewing");
});

test("只在需要人工决定时呈现阻塞，包括恢复后挂起的秘书核对", () => {
  const task = fixture();
  task.chatPausedVersion = 1;
  assert.equal(taskStage(task), "decision");
  delete task.chatPausedVersion;
  task.tracking.blocked = true;
  assert.equal(taskStage(task), "decision");
  task.tracking.pendingUpdate = true;
  assert.equal(taskStage(task), "running");
  task.delivery = "unknown";
  assert.equal(taskStage(task), "decision");
  task.delivery = "received";
  task.status = "stopping";
  task.attention = checkingStop;
  assert.equal(taskStage(task), "running");
  task.attention = "未确认停止";
  assert.equal(taskStage(task), "decision");
  task.status = "failed";
  assert.equal(taskStage(task), "failed");
  task.status = "cancelled";
  assert.equal(taskStage(task), "cancelled");
});
