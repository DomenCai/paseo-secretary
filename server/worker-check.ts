import type { PaseoAgent, StoredTask } from "./contracts.ts";
import { track, type Worker } from "./worker.ts";

export function verifyAgent(snapshot: PaseoAgent | undefined, id: string, workspaceId: string,
  worker: Pick<Worker, "provider" | "model" | "thinking">) {
  const runtime = snapshot?.runtimeInfo;
  if (!snapshot || snapshot.id !== id || snapshot.workspaceId !== workspaceId ||
      snapshot.internal || snapshot.background || snapshot.archivedAt || snapshot.providerUnavailable ||
      snapshot.provider !== worker.provider || runtime?.provider && runtime.provider !== worker.provider ||
      (snapshot.model ?? runtime?.model) !== worker.model || runtime?.model && runtime.model !== worker.model ||
      worker.thinking && (runtime?.thinkingOptionId ?? snapshot.effectiveThinkingOptionId ??
        snapshot.thinkingOptionId) !== worker.thinking) {
    throw new Error("Worker 归属、可用性或模型配置已变化，请核对原生会话");
  }
  return snapshot;
}

export function busy(agent: PaseoAgent) {
  return !!(agent.pendingPermissions.length || agent.activeTurn || agent.status === "running" ||
    agent.status === "initializing" || agent.nextTurnPending || agent.backgroundWork?.runningCount);
}

// user_message 始终是宿主交付依据，不能只靠 idle、时间或消息文字确认执行。
export function requireDelivery(task: StoredTask) {
  const info = track(task);
  if (info.blocked || task.status !== "waiting" || task.delivery !== "received" ||
      !task.executions.some((e, i) => e.version === task.version && info.runs[i].phase === "done") ||
      info.runs.some(r => r.phase !== "done" && r.phase !== "failed")) {
    throw new Error("没有可交付的本版回报");
  }
  const current = task.executions.filter(e => e.version === task.version);
  const lastWork = current.findLastIndex(e => e.role === "worker" || e.role === "lead");
  if (lastWork >= 0 && current.slice(0, lastWork).some(e => e.role === "reviewer" &&
      !current.slice(lastWork + 1).some(r => r.role === "reviewer" && r.agentId === e.agentId))) {
    throw new Error("返工后须先交原审查者复核");
  }
  const lastDiscussion = current.findLastIndex(e => e.role === "participant" || e.role === "judge");
  const confirmations = current.slice(lastDiscussion + 1);
  if (current.some(e => e.role === "participant" && !confirmations.some(c =>
    c.role === "confirm" && c.agentId === e.agentId && c.outcome?.trim().split("\n")[0].trim() === "同意"))) {
    throw new Error("所有讨论参与者须先核对同一结论并明确同意，否则请按僵局策略处理");
  }
}
