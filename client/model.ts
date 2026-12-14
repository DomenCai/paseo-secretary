import type { ApiModel, Approval, CodingModel, Detail, Message, SendInput, Settings, Task } from "../shared/secretary";
import type { T } from "./messages";

export const SCREEN = "secretary";
export const ICON = "NotebookPen";

export type Model = Settings["model"];
export type Attachment = SendInput["attachments"][number];
export type TaskStage = NonNullable<Task["stage"]>;
export type Execution = Task["executions"][number];
export type ExecutionPhase = NonNullable<Execution["phase"]>;
export type TaskFilter = "all" | "running" | "attention" | "completed";

export function newSettings(name: string, model: Model, overrides?: Partial<Settings>): Settings {
  return {
    name: name.trim(),
    avatar: "",
    description: "",
    model,
    projects: [],
    preferences: "",
    idleHours: 24,
    archiveHours: 72,
    maxRounds: 3,
    deadlock: "ask",
    instruction: "",
    ...overrides,
  };
}

export const protocols: ApiModel["protocol"][] = ["openai", "openai-responses", "anthropic"];

export const emptyCoding: CodingModel = { kind: "coding", provider: "", model: "" };
export const emptyApi: ApiModel = {
  kind: "api", protocol: "openai", baseUrl: "", model: "", shell: false, write: false,
};

export function newRequestId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function errorText(error: unknown, t: T) {
  const text = error instanceof Error ? error.message : String(error ?? "");
  return text.trim() || t("common.requestFailed");
}

export function formatTime(ms: number, locale: string, now = Date.now()) {
  locale = /^zh(?:[-_]|$)/i.test(locale) ? "zh" : "en";
  const date = new Date(ms);
  const today = new Date(now);
  const time: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(locale, time);
  return date.toLocaleString(locale, {
    ...time,
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

export type Tone = "muted" | "accent" | "success" | "warning" | "danger";

export const stageTone: Record<TaskStage, Tone> = {
  running: "accent",
  reviewing: "accent",
  approval: "warning",
  decision: "warning",
  failed: "danger",
  completed: "success",
  cancelled: "muted",
};

export const phaseTone: Record<ExecutionPhase, Tone> = {
  running: "accent",
  waiting: "warning",
  done: "success",
  failed: "danger",
};

export const taskTone: Record<Task["status"], Tone> = {
  dispatching: "accent",
  running: "accent",
  waiting: "warning",
  stopping: "warning",
  failed: "danger",
  completed: "success",
  cancelled: "muted",
};

export const messageTone: Record<NonNullable<Message["state"]>, Tone | null> = {
  queued: "muted",
  running: null,
  sent: null,
  failed: "danger",
  stopped: "muted",
};

export const deadlocks: Settings["deadlock"][] = ["ask", "judge", "instruction"];

const roles = new Set(["worker", "lead", "reviewer", "participant", "confirm", "judge"]);
export function roleLabel(role: string, t: T) {
  return roles.has(role) ? t(`role.${role as "worker"}`) : role;
}

// 统一推导任务阶段：优先使用服务端提供的 task.stage；缺失时兼容旧数据回落。
export function taskStage(task: Task): TaskStage {
  if (task.stage) return task.stage;
  if (task.status === "completed") return "completed";
  if (task.status === "cancelled") return "cancelled";
  if (task.status === "failed") return "failed";
  if (task.status === "waiting") return task.attention ? "decision" : "running";
  return "running";
}

// reviewing 仅为秘书核对，属于运行中；approval/decision/failed 才算待处理。
export function isPendingStage(stage: TaskStage) {
  return stage === "approval" || stage === "decision" || stage === "failed";
}

export function isRunningStage(stage: TaskStage) {
  return stage === "running" || stage === "reviewing";
}

const activeStatus = new Set<Task["status"]>(["dispatching", "running", "waiting", "stopping"]);
export const isActive = (task: Task) => activeStatus.has(task.status);

// 去重规范化审批列表。
export function uniqueApprovals(approvals?: Approval[]): Approval[] {
  if (!approvals?.length) return [];
  const seen = new Set<string>();
  const out: Approval[] = [];
  for (const item of approvals) {
    const key = `${item.agentId}::${item.requestId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export interface AttentionSummary {
  running: number;
  attention: number;
  completed: number;
  unreadCompleted: number;
  approvals: Approval[];
  pendingProposalsCount: number;
  fallbackSecretaryApproval: boolean;
}

// 合并去重计数：同一任务的审批请求与该任务的 approval 阶段不重复叠加。
export function summarizeAttention(detail: Detail, liveSecretaryWaiting = false): AttentionSummary {
  const approvals = uniqueApprovals(detail.approvals);
  const coveredTaskIds = new Set(approvals.map((a) => a.taskId).filter((id): id is string => !!id));
  const activeTasks = detail.tasks.filter((t) => !t.archivedAt);

  let running = 0;
  let attentionTasks = 0;
  let completed = 0;
  let unreadCompleted = 0;

  for (const t of activeTasks) {
    const stage = taskStage(t);
    if (isPendingStage(stage)) {
      if (!coveredTaskIds.has(t.id)) attentionTasks++;
    } else if (isRunningStage(stage)) {
      running++;
    } else if (stage === "completed") {
      completed++;
      if (t.unread) unreadCompleted++;
    }
  }

  const pendingProposalsCount = detail.proposals.filter((p) => p.state === "pending").length;
  const hasExplicitSecretaryApproval = !!detail.agentId && approvals.some((a) => a.agentId === detail.agentId);
  const fallbackSecretaryApproval = !hasExplicitSecretaryApproval && !!detail.agentId && (detail.pendingApproval === true || liveSecretaryWaiting);

  return {
    running,
    attention: approvals.length + attentionTasks + pendingProposalsCount + (fallbackSecretaryApproval ? 1 : 0),
    completed,
    unreadCompleted,
    approvals,
    pendingProposalsCount,
    fallbackSecretaryApproval,
  };
}

export interface AgentGroup {
  agentId: string;
  provider: string;
  model: string;
  role: string;
  phase?: ExecutionPhase;
  rounds: number;
  latestAt: number;
  latestVersion: number;
  latestOutcome?: string;
  runs: Execution[];
}

export function participantName({ provider, model }: Pick<AgentGroup, "provider" | "model">) {
  if (provider === "codex") return "Codex";
  if (provider === "claude" || provider === "claude-sub") return "Claude";
  if (/^(?:[^/]+\/)?gemini-/i.test(model)) return "Gemini";
  return provider;
}

// 一个任务可能有多个 Agent 及多轮执行，按 agentId 合并多轮记录。
export function groupExecutionsByAgent(executions: Execution[]): AgentGroup[] {
  const order: string[] = [];
  const map = new Map<string, Execution[]>();
  for (const ex of executions) {
    const list = map.get(ex.agentId);
    if (list) list.push(ex);
    else {
      order.push(ex.agentId);
      map.set(ex.agentId, [ex]);
    }
  }
  return order.map((agentId) => {
    const runs = [...map.get(agentId)!].sort((a, b) => a.at - b.at);
    const latest = runs[runs.length - 1];
    const latestOutcome = latest.outcome;
    return {
      agentId,
      provider: latest.provider,
      model: latest.model,
      role: latest.role,
      phase: latest.phase,
      rounds: runs.length,
      latestAt: latest.at,
      latestVersion: latest.version,
      latestOutcome,
      runs,
    };
  });
}

// 将项目 ID 解析为友好展示名，绝不向用户暴露原始 UUID。
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function projectNames(projectIds: string[], projects: Settings["projects"], fallback: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of projectIds) {
    const found = projects.find((p) => p.id === id)?.name;
    const label = found ?? (uuidPattern.test(id) ? fallback : id);
    if (!seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out;
}

export function singleLinePreview(text: string, maxLen = 120): string {
  const clean = text.replace(/[|#>*`\[\]]+/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).trimEnd()}…`;
}

export function describeModel(model: Model, t: T) {
  if (model.kind === "coding") {
    const extra = [model.mode, model.thinking].filter(Boolean).join(" · ");
    return t("model.summaryCoding", { provider: model.provider, model: model.model }) + (extra ? ` · ${extra}` : "");
  }
  const rights = [t(model.write ? "model.canWrite" : "model.noWrite"), t(model.shell ? "model.canShell" : "model.noShell")]
    .join(t("common.listSeparator"));
  return t("model.summaryApi", { protocol: t(`protocol.${model.protocol}`), model: model.model, rights });
}

export function describeChanges(changes: Partial<Settings>, t: T, locale: string) {
  const sep = t("common.listSeparator");
  return (Object.keys(changes) as (keyof Settings)[]).map((key) => {
    const value = changes[key];
    let text: string;
    if (key === "model") text = describeModel(value as Model, t);
    else if (key === "projects") text = (value as Settings["projects"]).map((p) => p.name).join(sep) || t("common.none");
    else if (key === "idleHours" || key === "archiveHours") {
      text = value === 0 ? t("common.off") : t("common.hours", { count: value as number });
    } else if (key === "temporaryPreferences") {
      text = (value as NonNullable<Settings["temporaryPreferences"]>)
        .map((p) => t("proposal.until", { text: p.text, time: formatTime(p.expiresAt, locale) })).join(sep) || t("common.none");
    } else if (key === "deadlock") text = t(`deadlock.${value as Settings["deadlock"]}`);
    else text = String(value ?? "") || t("common.cleared");
    return { key, label: t(`field.${key}`), text };
  });
}

export function mergeMessages(older: Message[] | undefined, latest: Message[]) {
  if (!older?.length) return latest;
  const byId = new Map<string, Message>();
  for (const message of older) byId.set(message.id, message);
  for (const message of latest) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.at - b.at);
}
