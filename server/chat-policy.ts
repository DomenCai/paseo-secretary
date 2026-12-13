import { active } from "./worker.ts";
import type { SendInput } from "../shared/secretary.ts";
import { narrowsScope, requestsReadOnly, type StoredTask } from "./contracts.ts";

export type Origin = "report" | "update" | "continue";
export type Intent = "clarify" | "query" | "archive" | "stop" | "narrow" | "request" | Origin;

// 进度、结果、归档等查询不构成改口。带明确后续操作的复合请求保留其操作意图。
export function intentOf(input: SendInput, origin?: Origin): Intent {
  if (origin) return origin;
  const text = input.text.trim();
  const question = /[?？吗呢么嘛]$|是否|有没有|怎么样|什么情况|到哪|如何|多少|为什|怎么了|完了没|好了没|了没有|还要多久|\b(what|when|how|why|is it|did it)\b/i.test(text);
  const action = /继续|重做|再做|补充|加上|追加|改成|换成|交给|派给|修复|重新|接着|\b(continue|resume|redo|change|add|fix)\b/i.test(text);
  const status = /进度|进展|状态|做完|结束了|完成了|做得|做到|待审批|\b(status|progress|update me|check on|show me)\b/i.test(text);
  const explicit = input.requestId.startsWith("continue:");
  if (!explicit && input.taskId && question && /(?:好了|完成|完了|完毕|做完|修复好|修好|停止了|取消了|已归档)(?:没|吗|呢|了|[?？])/.test(text)) return "query";
  if (!explicit && !action && /(?:只|仅)(?:想|需要)?(?:看|查|问)(?:看|一下|询)?(?:进度|进展|状态|结果|回报)/.test(text)) return "query";
  if (!explicit && !action && question && /停|取消|归档|\b(stopped|cancelled|archived)\b/i.test(text) &&
      !/请|马上|立即|现在就|赶紧|帮我/.test(text)) return "query";
  if (narrowsScope(text)) return requestsReadOnly(text) ? "narrow" : "stop";
  if (!explicit && !action) {
    if (input.taskId && (question || /查看|核对|看看|查一下|查查|结果|成果|回报|谢谢|收到|怎么看|总结|汇报|情况|还在跑|忙完|好了没/.test(text))) return "query";
    if (/归档|\barchive\b/i.test(text)) return question ? "query" : "archive";
    if (status && (input.taskId || question || /^(?:进度|进展|状态|status|progress)$|(?:问|查|看|汇报|报告).*(?:进度|进展|状态)/i.test(text))) return "query";
  }
  return "request";
}

// 没有 # 引用时，只对直接叫停或收窄当前工作的指令推断唯一在途任务。
export function interruptionTarget(tasks: StoredTask[], input: SendInput, intent: Intent) {
  if (input.taskId || (intent !== "stop" && intent !== "narrow")) return;
  const text = input.text.trim().replace(/^(?:请|帮我|马上|现在|这次|立刻|先|改成|这个任务|本任务|该任务|当前任务|暂时|，|,|\s)+/, "");
  const stop = /^(?:停止|停下|停掉|叫停|暂停|取消)(?:这个|当前|该|本|正在运行的)?(?:任务|操作|工作|执行|一下)?[了吧。！!]*$|^(?:stop|cancel)(?: (?:this|the) task)?[!.]*$/i;
  const narrow = /^(?:只查原因|仅查原因|只排查|仅排查|只读|不要再改|不要改|别再改|别改)(?:了|代码|文件)?(?:$|[，,。！!])|^(?:please )?(?:read[- ]only|only investigate(?: the cause)?|(?:do not|don't) (?:change|edit|modify|write)(?: (?:any )?(?:files|code))?)[!.]*$/i;
  if (!stop.test(text) && !narrow.test(text)) return;
  const candidates = tasks.filter(t => (t.status === "running" || t.status === "dispatching" || (t.status === "waiting" && t.tracking?.runs && active(t))) &&
    (!input.projectIds.length || input.projectIds.some(id => t.projectIds.includes(id))));
  if (candidates.length > 1 || input.projectIds.length > 1) return "clarify";
  return candidates[0];
}

export function readyForFollowUp(task: StoredTask, origin: Origin) {
  return task.status === "waiting" && task.delivery === (origin === "report" ? "received" : "unsent") &&
    !task.archivedAt && !task.tracking?.blocked && task.chatPausedVersion !== task.version &&
    (origin !== "report" || task.executions.some(e => e.version === task.version && e.outcome));
}

const reads = new Set([
  "task_inspect", "worker_catalog", "settings_view", "history_search",
  "project_read", "project_search", "memory_list", "memory_read", "memory_search",
]);

export function checkOperation(intent: Intent, name: string, args: unknown, target?: StoredTask) {
  if (reads.has(name)) return;
  const action = name === "task_resolve" && args && typeof args === "object" && "action" in args ? args.action : undefined;
  if (intent === "query" || intent === "clarify" || intent === "archive" || intent === "stop") {
    if ((intent === "archive" && action === "archive") || (intent === "stop" && action === "stop")) return;
    throw new Error("当前请求没有授予此操作权限");
  }
  if (intent === "report" || intent === "update" || intent === "continue") {
    if (name !== "task_delegate" && action !== "complete" && action !== "ask" && action !== "reconcile") {
      throw new Error("后台回合仅可核对并跟进当前任务");
    }
    if (!target || !args || typeof args !== "object" || !("taskId" in args) || args.taskId !== target.id ||
        !("version" in args) || args.version !== target.version) {
      throw new Error("后台回合需要匹配当前任务和版本");
    }
    if (intent !== "report" && action === "complete") throw new Error("不能用旧版回报交付新要求");
  }
  if ((intent === "narrow" || target?.readOnly) && ["project_create", "project_edit", "project_shell", "memory_write", "memory_edit", "memory_delete"].includes(name)) {
    throw new Error("用户已限制为只读，不能写入或执行 Shell");
  }
}
