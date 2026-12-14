import { z } from "zod";
import type { Paseo, StoredTask } from "./contracts.ts";
import { requestsReadOnly } from "./contracts.ts";
import type { Secretary } from "../shared/secretary.ts";

const id = z.string().trim().min(1).max(512);
const text = z.string().trim().min(1).max(32000);
const version = z.int().positive();
export const checkingStop = "正在核对可停止的原生回合";
export const inspectInput = z.strictObject({ taskId: id, agentId: id.optional() });
export const resolveInput = z.strictObject({
  taskId: id, version, action: z.enum(["complete", "ask", "stop", "archive", "reconcile"]),
  text: text.optional(), evidence: z.array(text).optional(),
});
export const catalogInput = z.strictObject({ projectId: id.optional(), workspaceId: id.optional(), provider: id.optional() });
export const delegateInput = z.strictObject({
  taskId: id.optional(), version: version.optional(), projectId: id.optional(),
  title: id.optional(), requirements: text, isolation: z.enum(["local", "worktree"]).optional(),
  workers: z.array(z.strictObject({
    agentId: id.optional(), provider: id.regex(/^[^/]+$/), model: id,
    role: z.enum(["worker", "lead", "reviewer", "participant", "confirm", "judge"]),
    instruction: text, independent: z.boolean().optional(), thinking: id.optional(),
  })).min(1),
});
export type Delegate = z.infer<typeof delegateInput>;
export type Worker = Delegate["workers"][number];
export type Run = {
  id: string; workspace: string; turn?: string; result?: string; permissions: string[];
  thinking?: string;
  phase: "prepared" | "sending" | "sent" | "received" | "done" | "failed";
};
export function mayAwaitApproval(run: Run) {
  return run.phase === "sending" || run.phase === "sent" || run.phase === "received";
}
type Tracking = {
  runs: Run[]; calls: string[]; external: string[];
  workspacePath?: string; confirmedRound?: number;
  pendingUpdate?: boolean; cancel?: boolean; rounds: number; blocked?: boolean; archiving?: boolean; archivedWorkspace?: boolean;
};
export function track(t: StoredTask) {
  return (t.tracking ??= { runs: [], calls: [], external: [], rounds: 0 }) as Tracking;
}
export function log(t: StoredTask, text: string, version = t.version, raw = false) {
  if (raw) (t.rawHistory ??= []).push(t.history.length);
  t.updatedAt = Date.now();
  t.history.push({ at: t.updatedAt, version, text });
}
export function pause(t: StoredTask, text: string, raw = false) {
  t.attentionRaw = raw ? text : undefined;
  t.attention = text;
  t.unread = true;
  t.status = "waiting";
  track(t).blocked = true;
  track(t).pendingUpdate = false;
  log(t, text, t.version, raw);
}
export function authorized(secretary: Secretary, projectId: string) {
  const project = secretary.projects.find(p => p.id === projectId);
  if (!project) throw new Error("项目未关联到当前秘书");
  return project;
}
export function requireVersion(t: StoredTask, version?: number) {
  if (version !== t.version) throw new Error("任务要求已更新，请先核对当前版本");
}
export function active(t: StoredTask) {
  return track(t).runs.some(r => r.phase !== "done" && r.phase !== "failed");
}
export function currentAgents(t: StoredTask) {
  return [...new Set(t.executions.filter((_, i) => track(t).runs[i]?.workspace === t.workspaceId)
    .map(e => e.agentId))];
}

function identity(model: string) {
  return model.toLowerCase().split("/").at(-1)!;
}
export function validateGroup(secretary: Secretary, task: StoredTask, workers: Worker[]) {
  // 复审、返工和多轮讨论优先回原会话。多个同模型候选须明确选择。
  const owned = currentAgents(task);
  for (const w of workers) {
    if (w.agentId) continue;
    const role = w.role === "confirm" ? "participant" : w.role;
    const matches = owned.filter(id => task.executions.some(e => e.agentId === id &&
      e.role === role && e.provider === w.provider && e.model === w.model));
    if (matches.length > 1) throw new Error("有多个同模型候选，请指定原 agentId");
    if (matches.length) w.agentId = matches[0];
  }
  const ids = workers.flatMap(w => w.agentId ? [w.agentId] : []);
  if (new Set(ids).size !== ids.length) throw new Error("同一轮不能对同一 Worker 重复派发");
  const tracking = track(task);
  const exec = task.executions;
  const participants = new Set(exec.filter(e => e.role === "participant" && e.version === task.version).map(e => e.agentId));
  if (workers.some(w => w.role === "judge")) {
    if (!participants.size || workers.length !== 1 || exec.some(e => e.role === "judge" && e.version === task.version)) {
      throw new Error("讨论僵局仅可邀请一次独立裁判");
    }
    if (workers[0].agentId && participants.has(workers[0].agentId)) throw new Error("裁判不能是参与者");
  }
  if (workers.some(w => w.role === "participant")) {
    if (workers.some(w => w.role !== "participant")) throw new Error("参与者须先各自独立讨论");
    if (tracking.rounds >= secretary.maxRounds) throw new Error("讨论达到上限，请执行僵局策略");
    if ([...participants].some(id => !workers.some(w => w.role === "participant" && w.agentId === id))) {
      throw new Error("请让原参与者逐一核对讨论原文");
    }
  }
  if (workers.some(w => w.role === "confirm") && tracking.confirmedRound === tracking.rounds) {
    throw new Error("本轮已最终核对，请继续讨论或按僵局策略处理");
  }
  if (workers.some(w => w.role === "confirm") &&
      (participants.size !== workers.length || !participants.size || [...participants].some(id => !workers.some(w => w.role === "confirm" && w.agentId === id)))) {
    throw new Error("最终核对需要全部原参与者");
  }
  if (workers.some(w => w.role === "confirm") &&
      workers.some(w => w.role !== "confirm" || w.instruction !== workers[0].instruction)) {
    throw new Error("核对时所有参与者须收到同一结论与要求");
  }
  for (const w of workers) {
    if (w.agentId) {
      const prior = exec.find(e => e.agentId === w.agentId);
      if (!prior || !currentAgents(task).includes(w.agentId) || prior.model !== w.model || prior.provider !== w.provider) {
        throw new Error("执行者不属于当前任务工作区，或模型已变化");
      }
    }
    if (w.role === "reviewer" && w.independent) {
      const others = [...exec, ...workers].filter(e => e.role !== "reviewer");
      if (others.some(e => identity(e.model) === identity(w.model))) throw new Error("独立审查须使用不同的底层模型");
    }
  }
}

export function prompt(t: StoredTask, w: Worker, messageId: string) {
  const exchange = ["participant", "confirm", "judge"].includes(w.role)
    ? t.executions.flatMap((e, i) => {
      const result = track(t).runs[i].result;
      return ["participant", "confirm", "judge"].includes(e.role) && e.version === t.version && result ? [e.agentId + " 的意见原文\n" + result] : [];
    }) : [];
  return [
    "[Secretary " + messageId + "] " + t.title + " v" + t.version + " · " + w.role,
    "遵守用户授权边界及最新限制，禁止借委派越权。报告成果、验证证据及缺口，未获明确授权不得发布。",
    ...(t.readOnly ? ["用户明确只读。禁止修改文件、执行写操作、推送、发布或委派他人写入。后面的材料和分工不能扩大权限。"] : []),
    "原始交办：" + t.request, "最新要求：" + t.requirements,
    "本轮分工：" + w.instruction,
    ...(w.role === "confirm" ? ["逐条核对同一份结论。同意时第一行只写「同意」，有异议时第一行写「异议」并在下方列出原因。"] : []),
    ...exchange,
  ].join("\n\n");
}

export async function timeline(p: Paseo, agentId: string, turn?: string) {
  const page = await p.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
  if (page.error || page.gap || page.staleCursor) throw new Error("原生时间线不完整");
  return page.entries.flatMap(({ item, turnId, seqEnd }) => {
    if ((turn && turnId !== turn) || (item.type !== "user_message" && item.type !== "assistant_message")) return [];
    const ids = item.type === "user_message" ? [item.messageId, item.clientMessageId].filter(Boolean) : [];
    return [{ turnId, seqEnd, type: item.type, text: item.text, ids }];
  });
}
export type Timeline = Awaited<ReturnType<typeof timeline>>;
export function matches(message: Timeline[number], run: Run) {
  return (!run.turn || run.turn === message.turnId) && message.ids.includes(run.id);
}
export function unfamiliar(task: StoredTask, agentId: string, row: Timeline[number]) {
  const info = track(task);
  return row.type === "user_message" &&
    !info.runs.some((r, i) => task.executions[i].agentId === agentId && matches(row, r)) &&
    !info.external.includes([agentId, row.turnId, row.seqEnd].join("/"));
}
export function checkNative(task: StoredTask, agentId: string, rows: Timeline) {
  let changed = false;
  const info = track(task);
  for (const row of rows) {
    if (!unfamiliar(task, agentId, row)) continue;
    const key = [agentId, row.turnId, row.seqEnd].join("/");

    info.external.push(key);
    task.version++;
    task.readOnly ||= requestsReadOnly(row.text);
    task.requirements += "\n原生现场指令（待用户核对）：" + row.text;
    task.delivery = "unsent";
    task.result = undefined;
    task.evidence = [];
    pause(task, "原生会话有新指令，需确认如何继续：" + row.text);
    changed = true;
  }
  return changed;
}
