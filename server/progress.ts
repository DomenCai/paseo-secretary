import { task, type Task } from "../shared/secretary.ts";
import type { StoredTask } from "./contracts.ts";
import { checkingStop, mayAwaitApproval, track } from "./worker.ts";

export function taskStage(t: StoredTask): NonNullable<Task["stage"]> {
  const status = t.status;
  if (status === "completed" || status === "cancelled") return status;
  if (t.tracking && track(t).runs.some(r => r.workspace === t.workspaceId &&
    r.permissions.length > 0 && mayAwaitApproval(r))) return "approval";
  if (status === "failed") return "failed";
  if (t.delivery === "unknown" || t.chatPausedVersion === t.version) return "decision";
  if (status === "stopping") {
    return t.attention === checkingStop ? "running" : "decision";
  }
  if (t.tracking?.pendingUpdate) return "running";
  if (t.tracking?.blocked) return "decision";
  if (status === "waiting") return "reviewing";
  return "running";
}

// 仅向界面投影展示状态，不改变持久化记录或派发条件。
export function publicTask(t: StoredTask): Task {
  const tracking = t.tracking ? track(t) : undefined;
  const executions = t.executions.map((execution, index): Task["executions"][number] => {
    const run = tracking?.runs[index];
    if (!run) return execution;
    const phase = run.phase === "done" || run.phase === "failed"
      ? run.phase
      : run.workspace !== t.workspaceId || run.permissions.length || run.phase === "prepared"
        ? "waiting" : "running";
    return { ...execution, phase };
  });
  return task.parse({
    ...t, executions, stage: taskStage(t),
    requestId: t.requestId ?? tracking?.calls[0], rounds: tracking?.rounds,
  });
}
