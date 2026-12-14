import { randomUUID } from "node:crypto";
import {
  lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { codingModel, rpc, settings, task, type Settings } from "../shared/secretary.ts";
import { validateApi } from "./api.ts";
import { publicTask, taskStage } from "./progress.ts";
import type { Modules, State, StoredTask } from "./contracts.ts";

// 持久化格式保留调度器的私有字段，启动时校验后才参与任务恢复。
const time = z.int().nonnegative();
const tracking = z.looseObject({
  runs: z.array(z.looseObject({
    id: z.string(), workspace: z.string(), permissions: z.array(z.string()),
    phase: z.enum(["prepared", "sending", "sent", "received", "done", "failed"]),
  })),
  calls: z.array(z.string()), external: z.array(z.string()), rounds: time,
});
const stored = z.object({
  secretary: rpc.save.output, apiKey: z.string().optional(),
  messages: rpc.detail.output.shape.messages,
  tasks: z.array(task.loose().extend({
    isolation: z.enum(["local", "worktree"]), tracking: tracking.optional(),
  }).refine(t => (t.tracking?.runs.length ?? 0) === t.executions.length)),
  proposals: z.array(rpc.detail.output.shape.proposals.element.extend({
    previous: settings.partial().optional(),
  })),
  session: z.object({
    agentId: rpc.detail.output.shape.agentId.unwrap(), at: time, model: codingModel, pendingApproval: z.boolean().optional(),
  }).optional(),
  lastTurnAt: time.optional(),
});

type Entry = { state: State; apiKey?: string };

// 消息正文是不可变字符串，共享它，避免每次工具调用都复制完整的聊天文本。
function snapshot({ messages, ...rest }: State): State {
  return {
    ...structuredClone(rest),
    messages: messages.map(message => {
      const copy = { ...message };
      if (message.projectIds) copy.projectIds = [...message.projectIds];
      if (message.attachments) copy.attachments = message.attachments.map(a => ({ ...a }));
      return copy;
    }),
  };
}

const active = (task: StoredTask) =>
  task.status === "dispatching" || task.status === "running" || task.status === "stopping";

function recover(state: State) {
  const at = Date.now();
  let interrupted = false;
  for (const message of state.messages) {
    if (message.state !== "queued" && message.state !== "running") continue;
    message.state = "failed";
    interrupted = true;
  }
  if (interrupted) {
    state.messages.push({
      id: randomUUID(), at, role: "error",
      text: "服务重启时有消息未处理完。请先核对执行情况，系统不会自动重发。",
    });
  }
  for (const task of state.tasks) {
    // 重启后内存里的跟进队列已丢失，保留回报供人查看，不能仍显示正在核对。
    if (!active(task) && task.delivery !== "sending" &&
        !(task.status === "waiting" && ["running", "reviewing"].includes(taskStage(task)))) continue;
    task.chatPausedVersion = task.version;
    if (task.delivery === "sending") task.delivery = "unknown";
    task.status = "waiting";
    task.attention = "服务已重启，请核对执行现场后决定是否继续。";
    task.updatedAt = at;
    task.history.push({ at, text: task.attention, version: task.version });
    interrupted = true;
  }
  return interrupted;
}

function configuration(next: Settings, entry?: Entry, key?: string) {
  const previous = entry?.state.secretary;
  const model = previous?.model;
  if (next.model.kind === "api") {
    const sameTarget = model?.kind === "api" && model.protocol === next.model.protocol
      && model.baseUrl === next.model.baseUrl;
    key = (key ?? (sameTarget ? entry?.apiKey : undefined))?.trim() || undefined;
    validateApi(next.model, key);
  } else {
    key = undefined;
  }
  const secretary = {
    ...next, id: previous?.id ?? randomUUID(), revision: previous?.revision ?? 0, hasKey: !!key,
  };
  if (key !== entry?.apiKey || !isDeepStrictEqual(secretary, previous)) secretary.revision++;
  return { secretary, apiKey: key };
}

function checkRevision(current: number, expected?: number) {
  if (current !== expected) throw new Error("秘书设置已更新，请刷新后再操作。");
}

export const createStore: Modules["createStore"] = (root, changed) => {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!lstatSync(root).isDirectory()) throw new Error("秘书目录无效。");
  const states = new Map<string, Entry>();

  function current(id: string) {
    const state = states.get(id);
    if (!state) throw new Error("秘书不存在。");
    return state;
  }

  function directory(id: string) {
    const path = join(root, id);
    if (!lstatSync(path).isDirectory()) throw new Error("秘书目录无效。");
    return path;
  }

  function persist(state: State, apiKey?: string) {
    const id = state.secretary.id;
    const dir = directory(id);
    const temp = join(dir, `.${randomUUID()}.tmp`);
    try {
      writeFileSync(temp, JSON.stringify({ ...state, apiKey }), { flag: "wx", mode: 0o600, flush: true });
      renameSync(temp, join(dir, "state.json"));
    } finally {
      rmSync(temp, { force: true });
    }
    states.set(id, { state, apiKey });
  }

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue;
    try {
      const file = join(root, entry.name, "state.json");
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (!info) continue; // 首次保存中断，尚未提交状态
      if (!info.isFile() || info.nlink !== 1) throw new Error("秘书记录文件无效。");
      const { apiKey, ...state } = stored.parse(JSON.parse(readFileSync(file, "utf8")));
      const { id, hasKey, model } = state.secretary;
      if (id !== entry.name || hasKey !== !!apiKey || (apiKey && model.kind !== "api")) {
        throw new Error("秘书记录不匹配。");
      }
      if (model.kind === "api") validateApi(model, apiKey);
      if (recover(state)) persist(state, apiKey);
      else states.set(id, { state, apiKey });
    } catch {
      // 解析错误可能附带原始文本或密钥。保留原文件供恢复，其他秘书仍可用。
      console.error(`秘书 ${entry.name} 加载失败，请检查该目录的 state.json 和访问权限。`);
    }
  }

  function changeState(id: string, change: (state: State) => void) {
    const { state, apiKey } = current(id);
    const draft = snapshot(state);
    change(draft);
    persist(snapshot(draft), apiKey);
    changed(id);
  }

  return {
    list: () => Array.from(states.values(), ({ state: { secretary, tasks, proposals, session } }) => {
      const stages = tasks.filter(t => !t.archivedAt).map(taskStage);
      return {
        id: secretary.id, name: secretary.name, avatar: secretary.avatar, revision: secretary.revision,
        attention: stages.filter(s => s === "decision" || s === "approval" || s === "failed").length
          + proposals.filter(p => p.state === "pending").length + Number(!!session?.pendingApproval),
        running: stages.filter(s => s === "running" || s === "reviewing").length,
        unread: tasks.filter(t => t.unread && !t.archivedAt).length,
      };
    }),
    get: id => snapshot(current(id).state),
    apiKey: id => current(id).apiKey,
    dir(id) {
      current(id);
      return directory(id);
    },
    update(id, change) {
      changeState(id, draft => {
        change(draft);
        if (!isDeepStrictEqual(draft.secretary, current(id).state.secretary)) {
          throw new Error("请通过设置或提议修改秘书配置。");
        }
      });
    },
    save(input) {
      const { id, revision, settings, apiKey } = rpc.save.input.parse(input);
      const previous = id ? current(id) : undefined;
      if (previous) checkRevision(previous.state.secretary.revision, revision);
      const config = configuration(settings, previous, apiKey);
      const { secretary } = config;
      const state: State = previous ? { ...previous.state, secretary } :
        { secretary, messages: [], tasks: [], proposals: [] };
      if (!previous) {
        const dir = join(root, secretary.id);
        mkdirSync(dir, { mode: 0o700 });
        mkdirSync(join(dir, "memory"), { mode: 0o700 });
      } else if (!isDeepStrictEqual(previous.state.secretary.model, secretary.model)) {
        if (state.session?.pendingApproval || state.messages.some(m => m.state === "running" || m.state === "queued")) {
          throw new Error("请先处理待审批请求或等待当前回复结束，再切换模型或权限。");
        }
        delete state.session;
      }
      persist(state, config.apiKey);
      changed(secretary.id);
      return structuredClone(secretary);
    },
    decide(id, proposalId, action) {
      changeState(id, state => {
        const proposal = state.proposals.find(p => p.id === proposalId);
        if (!proposal || proposal.state !== (action === "undo" ? "accepted" : "pending")) {
          throw new Error("设置建议不存在或已处理。");
        }
        if (action === "reject") {
          proposal.state = "rejected";
          return;
        }
        const { id: _, revision, hasKey, ...before } = state.secretary;
        checkRevision(revision, proposal.revision);
        const changes = settings.partial().parse(proposal.changes);
        if ("model" in changes) throw new Error("请在设置页修改模型或权限。");
        const fields = Object.keys(changes) as (keyof Settings)[];
        if (action === "accept") {
          proposal.previous = Object.fromEntries(fields.map(k => [k, before[k]]));
          state.secretary = configuration(settings.parse({ ...before, ...changes }), current(id)).secretary;
          proposal.state = "accepted";
          proposal.revision = state.secretary.revision;
        } else {
          if (!proposal.previous) throw new Error("缺少可撤销的设置记录。");
          for (const key of fields) {
            if (key in proposal.previous) Object.assign(before, { [key]: proposal.previous[key] });
            else delete before[key];
          }
          state.secretary = configuration(settings.parse(before), current(id)).secretary;
          proposal.state = "undone";
          delete proposal.previous;
        }
      });
    },
    detail(id, before) {
      const { secretary, tasks, proposals, session, messages: history } = current(id).state;
      // 调度事件仅供内部跟进，不能占用对话页或将模型指令下发到界面。
      const messages = history.filter(m => m.role !== "event");
      const end = before === undefined ? messages.length : messages.findIndex(m => m.id === before);
      if (end < 0) throw new Error("未找到分页指定的消息。");
      const start = Math.max(0, end - 100);
      // RPC schema 只保留公开字段，过滤任务调度信息和建议的撤销记录。
      return rpc.detail.output.parse({
        secretary, messages: messages.slice(start, end), tasks: tasks.map(publicTask), proposals,
        busy: false, agentId: session?.agentId, pendingApproval: session?.pendingApproval, hasMore: start > 0,
      });
    },
  };
};
