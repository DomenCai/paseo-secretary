import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Approval, ApprovalInput, Project } from "../shared/secretary.ts";
import { observedApproval } from "./coding-turn.ts";
import type { Paseo, PaseoAgent, PaseoAgentHandle, State, Store, StoredTask } from "./contracts.ts";
import { isChinese } from "./localize.ts";
import { track, type Run } from "./worker.ts";
import { verifyAgent } from "./worker-check.ts";

type Permission = PaseoAgent["pendingPermissions"][number];
type SecretaryTarget = { agentId: string; taskId?: undefined };
type WorkerTarget = {
  agentId: string;
  taskId: string;
  task: StoredTask;
  project: Project;
  workspaceId: string;
  run: Run;
  execution: StoredTask["executions"][number];
};
type Target = SecretaryTarget | WorkerTarget;

const expired = "待审批请求已变化，请刷新后再操作。";
const nativeOnly = "此请求需要在原生会话中处理。";
const unconfirmed = "未确认审批结果，请在原生会话核对。";
const submitting = new Set<string>();

function targets(state: State): Target[] {
  const list: Target[] = [];
  if (state.session?.pendingApproval) list.push({ agentId: state.session.agentId });
  for (const task of state.tasks) {
    if (!task.workspaceId || task.archivedAt) continue;
    const project = state.secretary.projects.find(p => p.id === task.projectIds[0]);
    if (!project) continue;
    const tracking = track(task);
    const latest = new Map<string, number>();
    task.executions.forEach((execution, index) => latest.set(execution.agentId, index));
    for (const [agentId, index] of latest) {
      const run = tracking.runs[index];
      if (run?.workspace !== task.workspaceId || !run.permissions.length) continue;
      list.push({
        agentId, taskId: task.id, task, project, workspaceId: task.workspaceId,
        run, execution: task.executions[index],
      });
    }
  }
  return list;
}

function belongsTo(target: Target, state: State, agent: PaseoAgent, directory?: string) {
  if (agent.id !== target.agentId || agent.archivedAt) return false;
  if (!target.taskId) {
    return agent.background === true && agent.metadata?.["secretary.owner"] === state.secretary.id &&
      (!directory || agent.cwd === join(directory, "coding"));
  }
  const workspacePath = track(target.task).workspacePath ?? (target.task.isolation === "local" ? target.project.path : undefined);
  return agent.workspaceId === target.workspaceId && !agent.background && !agent.internal &&
    (!workspacePath || agent.cwd === workspacePath);
}

function currentTurn(target: Target, agent: PaseoAgent, request: Permission) {
  if (agent.status !== "running" || !agent.activeTurn) return false;
  if (!target.taskId) return observedApproval(target.agentId, request.id);
  const tracking = track(target.task);
  if (target.task.status === "stopping" || tracking.blocked || tracking.cancel || tracking.pendingUpdate ||
      target.execution.version !== target.task.version || target.run.phase !== "received" ||
      target.run.turn !== agent.activeTurn.turnId) return false;
  try {
    verifyAgent(agent, target.agentId, target.workspaceId, { ...target.execution, thinking: target.run.thinking });
    return true;
  } catch {
    return false;
  }
}

function scopedFile(cwd: string, path: string) {
  if (!path || path.length > 512 || /[\p{Cc}\p{Cf}]/u.test(path)) return undefined;
  const result = relative(cwd, resolve(cwd, path));
  if (!result || isAbsolute(result) || result === ".." || result.startsWith(".." + sep)) return undefined;
  // 若路径被规范化，显示相对路径可能改变或隐藏符号链接前的真实访问参数。
  if (path !== result && path !== join(cwd, result)) return undefined;
  return result;
}

function present(target: Target, agent: PaseoAgent, request: Permission, locale?: string) {
  const zh = isChinese(locale);
  if (request.kind === "tool" && !request.actions?.length) {
    if (!target.taskId && request.mcp?.server === "paseo" &&
        ["memory_list", "memory_read", "memory_search"].includes(request.mcp.tool)) {
      return {
        title: zh ? "访问秘书的记忆" : "Access the secretary’s memory",
        description: zh ? "本次只读查询限于当前秘书的记忆。" : "This read-only request is limited to this secretary’s memory.",
        canRespond: currentTurn(target, agent, request),
      };
    }
    if (target.taskId && !request.mcp && request.name === "Read" && request.detail?.type === "read") {
      const file = scopedFile(agent.cwd, request.detail.filePath);
      if (file) return {
        title: zh ? "读取工作区文件" : "Read a workspace file",
        description: file,
        canRespond: currentTurn(target, agent, request),
      };
    }
  }
  // 完整命令、写入内容、动态表单及自定义动作只在原生对话中展示。
  const title = request.kind === "question" ? (zh ? "助手有问题需要回答" : "The assistant has a question") :
    request.kind === "plan" ? (zh ? "审阅执行计划" : "Review the proposed plan") :
      (zh ? "在 Paseo 会话中查看授权请求" : "Review the approval request in the Paseo session");
  return { title, canRespond: false };
}

function requests(target: Target, agent: PaseoAgent) {
  return agent.pendingPermissions.filter(request => !target.taskId || target.run.permissions.includes(request.id));
}

export async function listApprovals(paseo: Paseo, state: State, directory?: string, locale?: string): Promise<Approval[]> {
  return (await Promise.all(targets(state).map(async target => {
    const result = await paseo.agents.ref(target.agentId).refresh().catch(() => null);
    if (!result || !belongsTo(target, state, result.agent, directory)) return [];
    return requests(target, result.agent).map(request => ({
      agentId: target.agentId, taskId: target.taskId, requestId: request.id,
      ...present(target, result.agent, request, locale),
    }));
  }))).flat();
}

function findTarget(state: State, input: ApprovalInput) {
  return targets(state).find(target =>
    target.agentId === input.agentId && target.taskId === input.taskId &&
    (!target.taskId || target.run.permissions.includes(input.requestId)));
}

async function verifyWorkspace(paseo: Paseo, target: WorkerTarget) {
  const workspace = await paseo.workspaces.ref(target.workspaceId).refresh();
  if (!workspace || workspace.id !== target.workspaceId || workspace.projectId !== target.project.id ||
      workspace.projectRootPath !== target.project.path || workspace.metadata?.["secretary.task"] !== target.taskId ||
      workspace.background || workspace.internal || workspace.archivingAt || !workspace.workspaceDirectory) {
    throw new Error(expired);
  }
  return workspace.workspaceDirectory;
}

async function submit(
  handle: PaseoAgentHandle, input: ApprovalInput, validate: () => Promise<void>,
) {
  let sent = false;
  let settled = false;
  let finish!: (confirmed: boolean) => void;
  const receipt = new Promise<boolean>(resolveReceipt => {
    finish = confirmed => {
      settled = true;
      resolveReceipt(confirmed);
    };
  });
  const stop = handle.timeline.subscribe(({ agentId, event }) => {
    if (agentId !== input.agentId) return;
    if (event.type === "permission_resolved" && event.requestId === input.requestId) {
      finish(sent && event.resolution.behavior === input.decision);
    }
    if (event.type === "error" || event.type === "subscription_restored" ||
        event.type === "replacement" || event.type === "rewind") finish(false);
  });
  const timer = setTimeout(() => finish(false), 12000);
  try {
    const interrupted = receipt.then(confirmed => {
      if (!confirmed) throw new Error(sent ? unconfirmed : expired);
    });
    await Promise.race([stop.ready, interrupted]);
    await Promise.race([validate(), interrupted]);
    if (settled) throw new Error(expired);
    sent = true;
    await Promise.race([
      Promise.all([handle.respondToPermission({ requestId: input.requestId, response: { behavior: input.decision } }), receipt]),
      interrupted,
    ]).catch(() => { throw new Error(unconfirmed); });
    if (!await receipt) throw new Error(unconfirmed);
  } finally {
    clearTimeout(timer);
    stop();
  }
}

export async function respond(paseo: Paseo, store: Store, input: ApprovalInput): Promise<void> {
  const before = store.get(input.secretaryId);
  const target = findTarget(before, input);
  const key = JSON.stringify([input.agentId, input.requestId]);
  if (!target || submitting.has(key)) throw new Error(expired);
  submitting.add(key);
  try {
    const handle = paseo.agents.ref(input.agentId);
    await submit(handle, input, async () => {
      const workspaceDirectory = target.taskId ? await verifyWorkspace(paseo, target) : undefined;
      const agent = (await handle.refresh())?.agent;
      const state = store.get(input.secretaryId);
      const current = findTarget(state, input);
      if (!agent || !current || !belongsTo(current, state, agent, store.dir(input.secretaryId)) ||
          (current.taskId && (!target.taskId || current.workspaceId !== target.workspaceId ||
            current.project.path !== target.project.path || current.project.id !== target.project.id ||
            current.run.id !== target.run.id || current.task.version !== target.task.version ||
            agent.cwd !== workspaceDirectory))) throw new Error(expired);
      const request = requests(current, agent).find(request => request.id === input.requestId);
      if (!request) throw new Error(expired);
      if (!present(current, agent, request).canRespond) throw new Error(nativeOnly);
    });
  } finally {
    submitting.delete(key);
  }
}
