import { randomUUID } from "node:crypto";
import type { Message, SendInput } from "../shared/secretary.ts";
import type { Modules, Paseo, State, StoredTask, Turn } from "./contracts.ts";
import { StopUnconfirmed } from "./coding-turn.ts";
import { chatContext } from "./chat-context.ts";
import { checkOperation, intentOf, interruptionTarget, readyForFollowUp, type Intent, type Origin } from "./chat-policy.ts";

type Job = {
  paseo: Paseo;
  input: SendInput;
  intent: Intent;
  origin?: Origin;
  note?: Promise<Error | undefined>;
  version?: number;
  executions?: number;
  projects: string[];
  inferred: boolean;
  handled?: boolean;
};
type Queue = {
  pending: Job[];
  current?: Job & { controller: AbortController };
  draft?: string;
};

function validate(state: State, input: SendInput) {
  const task = state.tasks.find(t => t.id === input.taskId);
  if (input.taskId && !task) throw new Error("任务不属于当前秘书");
  const linked = new Set(state.secretary.projects.map(p => p.id));
  if (!input.projectIds.every(id => linked.has(id))) throw new Error("项目未关联当前秘书");
  if (task && !task.projectIds.every(id => linked.has(id))) {
    throw new Error("任务的项目已解除关联，请先核对设置");
  }
  if (task && !input.projectIds.every(id => task.projectIds.includes(id))) {
    throw new Error("指定的项目与任务不一致，请核对引用");
  }
  return task;
}

function overlaps(a: Job, b: Job) {
  if (a.input.taskId && b.input.taskId) return a.input.taskId === b.input.taskId;
  return !a.projects.length || !b.projects.length || a.projects.some(id => b.projects.includes(id));
}

function mark(state: State, job: Job, status: Message["state"]) {
  const message = state.messages.find(m => m.id === job.input.requestId)!;
  message.state = status;
  // 已停止或仅收到文本而未完成交付时，回报仍可读，但不再显示“正在核对”。
  if (!job.origin || job.handled || (status !== "sent" && status !== "stopped")) return;
  const task = state.tasks.find(t => t.id === job.input.taskId);
  if (!task || stale(job, task)) return;
  task.chatPausedVersion = task.version;
  task.attention = "秘书尚未确认交付，请查看回复后决定是否继续。";
  task.unread = true;
}

function stale(job: Job, task?: StoredTask) {
  if (task?.version !== job.version) return true;
  if (!job.origin || job.handled || !task) return false;
  return task.executions.length !== job.executions || !readyForFollowUp(task, job.origin);
}

export const createChat: Modules["createChat"] = ({
  store, coding, tasks, runApi, createTools, changed, readMemoryIndex,
}) => {
  const queues = new Map<string, Queue>();
  let disposed = false;

  function cancel(id: string, queue: Queue, match: (job: Job) => boolean) {
    const stopped = queue.pending.filter(match);
    queue.pending = queue.pending.filter(job => !stopped.includes(job));
    const current = queue.current;
    if (current && match(current) && !current.controller.signal.aborted) {
      queue.draft = undefined;
      current.controller.abort(new Error("秘书回合已中止"));
      stopped.push(current);
    }
    if (stopped.length) store.update(id, state => stopped.forEach(job => mark(state, job, "stopped")));
  }

  async function run(id: string, queue: Queue, job: Job) {
    const { input, paseo, intent } = job;
    const controller = new AbortController();
    const { signal } = controller;
    queue.current = { ...job, controller };
    const dispatched = new Map<string, number>();
    try {
      const error = await job.note;
      if (signal.aborted) return;
      if (error) throw error;
      const state = store.get(id);
      const target = validate(state, input);
      // 查询可以查看排队期间的新状态。变更和后台回报只能处理当时的版本。
      if (intent === "query") job.version = target?.version;
      if (stale(job, target)) {
        store.update(id, draft => mark(draft, job, "stopped"));
        return;
      }
      const { secretary } = state;
      const { model } = secretary;
      const scoped = { ...input, projectIds: job.projects };
      const tools = [...createTools(store, paseo, scoped), ...tasks.tools(paseo, id, scoped)];
      const turn: Turn = {
        store, paseo, secretary, input, signal,
        ...chatContext(state, input, readMemoryIndex(store, id), intent, job.inferred),
        tools: tools.map(tool => ({
          ...tool,
          async run(args, toolSignal) {
            signal.throwIfAborted();
            if (queue.current?.controller !== controller) throw new Error("秘书回合已结束");
            if (queue.pending.some(next => !next.origin && next.intent !== "query" && next.intent !== "clarify" && overlaps(job, next))) {
              throw new Error("用户有新指令待处理，请先结束本轮，不再执行旧指令");
            }
            const latest = store.get(id);
            const task = validate(latest, input);
            if (latest.secretary.revision !== secretary.revision || stale(job, task)) {
              throw new Error("设置或任务状态已变化，暂停操作，请核对最新要求");
            }
            checkOperation(intent, tool.name, args, task);
            const mutatesTask = tool.name === "task_delegate" || (tool.name === "task_resolve" &&
              args && typeof args === "object" && "action" in args && args.action !== "reconcile");
            if (mutatesTask && job.handled) throw new Error("本次回报已处理，请等待后续事件");
            const result = await tool.run(args, AbortSignal.any([signal, toolSignal]));
            if (mutatesTask && job.origin) job.handled = true;
            if (tool.name === "task_delegate" && result && typeof result === "object" &&
                "taskId" in result && typeof result.taskId === "string" &&
                "version" in result && typeof result.version === "number") {
              dispatched.set(result.taskId, result.version);
            }
            // 本轮主动请求停止也会更新版本，允许报告该次停止的回执。
            if (target && tool.name === "task_resolve" && args && typeof args === "object" &&
                "action" in args && args.action === "stop" && "taskId" in args && args.taskId === target.id) {
              const version = store.get(id).tasks.find(t => t.id === target.id)?.version;
              if (version === target.version + 1) job.version = version;
            }
            return result;
          },
        })),
        onText(text) {
          if (signal.aborted || queue.current?.controller !== controller) return;
          queue.draft = text;
          changed(id);
        },
      };
      store.update(id, draft => mark(draft, job, "running"));
      const answer = model.kind === "api"
        ? await runApi(turn, model, store.apiKey(id))
        : await coding.run(turn, model);
      if (signal.aborted) return;
      if (!answer.trim()) throw new Error("模型未返回答复");
      store.update(id, draft => {
        if (draft.secretary.revision !== secretary.revision ||
            (target && stale(job, draft.tasks.find(t => t.id === target.id))) ||
            draft.tasks.some(t => dispatched.has(t.id) && dispatched.get(t.id) !== t.version)) {
          mark(draft, job, "stopped");
          return;
        }
        mark(draft, job, "sent");
        if (!job.origin) draft.lastTurnAt = Date.now();
        draft.messages.push({
          id: randomUUID(), at: Date.now(), text: answer, role: "assistant",
          taskId: input.taskId, projectIds: input.projectIds,
        });
      });
    } catch (error) {
      if (signal.aborted && !(error instanceof StopUnconfirmed)) return;
      const reason = error instanceof Error ? error.message : "未知错误";
      store.update(id, draft => {
        if (job.origin && stale(job, draft.tasks.find(t => t.id === input.taskId)) && !(error instanceof StopUnconfirmed)) {
          mark(draft, job, "stopped");
          return;
        }
        mark(draft, job, "failed");
        // 只冻结涉事版本的自动跟进。插话和其他任务必须继续独立处理。
        for (const t of draft.tasks) {
          if ((t.id === input.taskId && t.version === job.version && intent !== "query") ||
              dispatched.get(t.id) === t.version) {
            t.chatPausedVersion = t.version;
            if (!t.tracking?.blocked && t.status === "waiting") t.attention = undefined;
            t.attention ??= "秘书跟进失败，请核对后决定是否继续。";
            t.unread = true;
          }
        }
        draft.messages.push({
          id: randomUUID(), at: Date.now(), role: "error", taskId: input.taskId,
          text: `本轮已暂停，未自动重试。请核对执行情况后再发指令。\n${reason}`,
        });
      });
    } finally {
      queue.current = undefined;
      queue.draft = undefined;
      if (queue.pending.length) start(id, queue);
      else {
        queues.delete(id);
        changed(id);
      }
    }
  }

  function start(id: string, queue: Queue) {
    if (!queue.current) void run(id, queue, queue.pending.shift()!);
  }

  function enqueue(paseo: Paseo, input: SendInput, origin?: Origin) {
    if (disposed) throw new Error("秘书已关闭");
    const { secretaryId: id, requestId, projectIds, text } = input;
    const state = store.get(id);
    if (state.messages.some(m => m.id === requestId)) return;
    let intent = intentOf(input, origin);
    const inferred = interruptionTarget(state.tasks, input, intent);
    if (inferred === "clarify") intent = "clarify";
    else if (inferred) input = { ...input, taskId: inferred.id };
    const { taskId } = input;
    const target = validate(state, input);
    if (origin) input = { ...input, locale: target?.locale };
    const job: Job = {
      paseo, input, origin, intent, inferred: !!taskId && !!inferred, version: target?.version, executions: target?.executions.length,
      projects: projectIds.length ? projectIds : target?.projectIds ?? [],
    };
    const blocked = stale(job, target);
    store.update(id, draft => {
      draft.messages.push({
        id: requestId, at: Date.now(), role: origin ? "event" : "user", taskId, projectIds, text,
        state: blocked ? "stopped" : "queued",
        attachments: input.attachments.map(({ name, mime }) => ({ name, mime })),
      });
    });
    if (blocked) return;
    const queue = queues.get(id) ?? { pending: [] };
    queues.set(id, queue);
    if (!origin && intent !== "query" && intent !== "clarify" && intent !== "archive") {
      const narrow = intent === "stop" || intent === "narrow";
      cancel(id, queue, old => (taskId !== undefined && old.input.taskId === taskId) ||
        (narrow && overlaps(old, job)));
      if (taskId) {
        // note 同步记录版本并尽快请求停止，模型回合等回执；RPC 不等 Worker。
        job.note = tasks.note(paseo, input).then(() => undefined,
          error => error instanceof Error ? error : new Error("任务要求记录失败"));
        job.version = store.get(id).tasks.find(t => t.id === taskId)?.version;
      }
    }
    const firstEvent = queue.pending.findIndex(pending => pending.origin);
    if (!origin && firstEvent >= 0) queue.pending.splice(firstEvent, 0, job);
    else queue.pending.push(job);
    start(id, queue);
  }

  function stop(id: string) {
    const queue = queues.get(id);
    if (queue) cancel(id, queue, () => true);
  }

  return {
    async send(paseo, input) {
      if (input.requestId.startsWith("event:")) throw new Error("请求 ID 使用了保留前缀");
      enqueue(paseo, input);
    },
    followUp(paseo, secretaryId, taskId, text, origin = "report") {
      if (!disposed) enqueue(paseo, {
        secretaryId, taskId, requestId: `event:${randomUUID()}`, text, projectIds: [], attachments: [],
      }, origin);
    },
    live(id) {
      const queue = queues.get(id);
      return {
        busy: !!queue && (!!queue.pending.length || !queue.current?.controller.signal.aborted),
        draft: queue?.draft,
      };
    },
    stop,
    dispose() {
      disposed = true;
      for (const id of queues.keys()) stop(id);
    },
  };
};
