import type { ApiModel, CodingModel, Message, SendInput, Settings, Task } from "../shared/secretary";
import type { T } from "./messages";

export const SCREEN = "secretary";
// 侧栏与页面共用的图标，正式图标可替换为 { svg } 或组件。
export const ICON = "NotebookPen";

export type Model = Settings["model"];
export type Attachment = SendInput["attachments"][number];

// 新建秘书时只问名称和模型，其余字段使用产品约定的默认值。
export function newSettings(name: string, model: Model): Settings {
  return {
    name: name.trim(), avatar: "", description: "", model, projects: [], preferences: "",
    idleHours: 24, archiveHours: 72, maxRounds: 3, deadlock: "ask", instruction: "",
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

// 服务端错误原样展示（服务端按 locale 返回文字）；没有内容时用当前语言的通用提示。
export function errorText(error: unknown, t: T) {
  const text = error instanceof Error ? error.message : String(error ?? "");
  return text.trim() || t("common.requestFailed");
}

// 按当前 Paseo 语言格式化：当天只显示时间，其他日期带月日，跨年带年份。
export function formatTime(ms: number, locale: string, now = Date.now()) {
  locale = /^zh(?:[-_]|$)/i.test(locale) ? "zh" : "en";
  const date = new Date(ms);
  const today = new Date(now);
  const time: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(locale, time);
  return date.toLocaleString(locale, {
    ...time, month: "short", day: "numeric",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

export type Tone = "muted" | "accent" | "success" | "warning" | "danger";

export const taskTone: Record<Task["status"], Tone> = {
  dispatching: "accent", running: "accent", waiting: "warning", stopping: "warning",
  failed: "danger", completed: "success", cancelled: "muted",
};

export const messageTone: Record<NonNullable<Message["state"]>, Tone | null> = {
  queued: "muted", running: "accent", sent: null, failed: "danger", stopped: "muted",
};

export const deadlocks: Settings["deadlock"][] = ["ask", "judge", "instruction"];

const roles = new Set(["worker", "lead", "reviewer", "participant", "confirm", "judge"]);
export function roleLabel(role: string, t: T) {
  return roles.has(role) ? t(`role.${role as "worker"}`) : role;
}

const activeStatus = new Set<Task["status"]>(["dispatching", "running", "waiting", "stopping"]);
export const isActive = (task: Task) => activeStatus.has(task.status);

export interface TaskGroups {
  decide: Task[];
  results: Task[];
  running: Task[];
  done: Task[];
  archived: Task[];
}

export function groupTasks(tasks: Task[]): TaskGroups {
  const groups: TaskGroups = { decide: [], results: [], running: [], done: [], archived: [] };
  for (const task of [...tasks].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (task.archivedAt) groups.archived.push(task);
    else if (task.attention) groups.decide.push(task);
    else if (task.unread && !isActive(task)) groups.results.push(task);
    else if (isActive(task)) groups.running.push(task);
    else groups.done.push(task);
  }
  return groups;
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

// 把配置建议里的字段改成用户能读懂的一行；用户填写的值原样保留。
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
