import { randomUUID } from "node:crypto";
import { z } from "zod";
import { settings, type Secretary, type Settings } from "../shared/secretary.ts";
import { requestsReadOnly, type Modules, type State, type Tool } from "./contracts.ts";
import { catalog } from "./host.ts";
import { history, historyInput } from "./tools-history.ts";
import { create, edit, memoryRoot, ordinaryPath, projectRoot, read, removeMemory, search } from "./tools-files.ts";
import { checkLinks, shell } from "./tools-shell.ts";

function tool<T extends z.ZodObject>(name: string, description: string, input: T,
  run: (args: z.output<T>, signal: AbortSignal) => unknown): Tool {
  return { name, description, input, async run(value, signal) {
    signal.throwIfAborted();
    return run(input.parse(value), signal);
  } };
}

const projectId = z.string().trim().min(1).max(512);
const path = z.string().min(1).max(2048);
const offset = z.int().nonnegative().optional();
const content = z.string().max(1_048_576);
const replacement = { path, oldText: content.min(1), newText: content };
const query = z.string().min(1).max(512);
const fields = settings.omit({ model: true, projects: true }).partial();
const projectChange = z.strictObject({
  action: z.enum(["add", "edit", "remove"]), projectId,
  description: fields.shape.description, preferences: fields.shape.preferences,
});

function visible(secretary: Secretary) {
  const { model, projects } = secretary;
  return {
    ...fields.strip().parse(secretary),
    projects,
    model: model.kind === "coding" ? model : {
      kind: model.kind, protocol: model.protocol, model: model.model, write: model.write, shell: model.shell,
    },
    temporaryPreferences: secretary.temporaryPreferences?.filter(item => item.expiresAt > Date.now() &&
      (!item.projectId || projects.some(p => p.id === item.projectId))),
  };
}

export const createTools: Modules["createTools"] = (store, paseo, input) => {
  const { secretaryId: id, projectIds } = input;
  const initial = store.get(id);
  const task = (state: State) => {
    if (!input.taskId) return;
    const target = state.tasks.find(t => t.id === input.taskId);
    if (!target) throw new Error("任务不属于当前秘书");
    return target;
  };
  const target = task(initial);
  const current = () => store.get(id).secretary;
  const readOnly = requestsReadOnly(input.text) || target?.readOnly;
  function requireScope(projectId: string) {
    if ((target && !target.projectIds.includes(projectId)) || (projectIds.length && !projectIds.includes(projectId))) {
      throw new Error("项目不在本次授权范围内");
    }
  }
  const memory = () => memoryRoot(store, id);
  function propose(secretary: Secretary, summary: string, changes: Partial<Settings>) {
    const proposal = { id: randomUUID(), revision: secretary.revision, state: "pending" as const,
      summary, changes: settings.partial().parse(changes) };
    store.update(id, state => {
      if (state.secretary.revision !== proposal.revision) throw new Error("设置已变更，请重新查看");
      state.proposals.push(proposal);
    });
    return { id: proposal.id, summary, state: proposal.state, message: "待用户确认，尚未生效" };
  }
  const tools = [
    tool("history_search", "按 query、projectId 或 taskId 倒序查询本秘书已处理的对话。before 翻页，messageId 与 offset 读取原文。", historyInput,
      args => history(store.get(id), input, args)),
    tool("memory_list", "列出本秘书的 Markdown 记忆，prefix 可限定子目录。", z.strictObject({ prefix: path.optional() }),
      ({ prefix }) => search(memory(), true, undefined, prefix)),
    tool("memory_search", "按关键词搜索记忆正文。", z.strictObject({ query, prefix: path.optional() }),
      ({ query, prefix }) => search(memory(), true, query, prefix)),
    tool("memory_read", "读取记忆，相对 memory/，有 nextOffset 时可续读。", z.strictObject({ path, offset }),
      ({ path, offset }) => read(memory(), path, true, offset)),
    tool("memory_write", "创建 .md 记忆文件，不覆盖已有文件。", z.strictObject({ path, content }),
      ({ path, content }) => create(memory(), path, true, content)),
    tool("memory_edit", "替换记忆中唯一匹配的原文。", z.strictObject(replacement),
      ({ path, oldText, newText }) => edit(memory(), path, true, oldText, newText)),
    tool("memory_delete", "删除指定的记忆文件。", z.strictObject({ path }),
      ({ path }) => removeMemory(memory(), path)),
    tool("settings_view", "查看当前秘书的设置、关联项目与有效偏好。", z.strictObject({}), () => visible(current())),
    tool("settings_propose", "提议更改指定字段，待用户确认。模型分工写入 preferences，临时约束用完整 temporaryPreferences 数组，expiresAt 为 Unix 毫秒。单次要求不写设置。", fields,
      changes => {
        const secretary = current();
        if (!Object.keys(changes).length) throw new Error("请指定要更改的设置");
        for (const item of changes.temporaryPreferences ?? []) {
          if (!item.text.trim() || item.expiresAt <= Date.now()) throw new Error("限时偏好需要内容与未来的到期时间");
          if (item.projectId && !secretary.projects.some(p => p.id === item.projectId)) throw new Error("项目尚未关联");
        }
        return propose(secretary, "更新秘书设置", changes);
      }),
    tool("project_propose", "提议关联现有 Paseo 项目（projectId 可填唯一项目名）、修改项目说明或分工偏好、解除关联。待用户确认。新建本地项目请用户在设置页添加。", projectChange,
      async ({ action, projectId, description, preferences }, signal) => {
        const secretary = current();
        const projects = [...secretary.projects];
        if (action === "add") {
          const available = await catalog.projects(paseo);
          signal.throwIfAborted();
          const byName = available.filter(p => p.name === projectId);
          const found = available.find(p => p.id === projectId) ?? (byName.length === 1 ? byName[0] : null);
          if (!found) throw new Error("请明确指定已有 Paseo 项目，或在设置中添加本地目录");
          if (projects.some(p => p.id === found.id)) throw new Error("项目已经关联");
          projectRoot(store, id, found.path);
          projects.push({ ...found, description: description ?? "", preferences: preferences ?? "" });
          return propose(secretary, "关联项目 " + found.name, { projects });
        }
        requireScope(projectId);
        const index = projects.findIndex(p => p.id === projectId);
        if (index === -1) throw new Error("项目尚未关联");
        const project = projects[index];
        if (action === "remove") {
          projects.splice(index, 1);
          const temporaryPreferences = secretary.temporaryPreferences?.filter(item => item.projectId !== projectId);
          return propose(secretary, "解除关联 " + project.name, temporaryPreferences ? { projects, temporaryPreferences } : { projects });
        }
        if (description === undefined && preferences === undefined) throw new Error("请指定项目说明或分工偏好");
        projects[index] = { ...project, description: description ?? project.description, preferences: preferences ?? project.preferences };
        return propose(secretary, "更新项目 " + project.name, { projects });
      }),
  ];

  const { model } = initial.secretary;
  const coding = model.kind === "coding";
  function checkPath(path?: string) {
    if (!coding) return;
    if (!projectIds.length && !target) throw new Error("请先选择本次要读取的项目。");
    if (path && !ordinaryPath(path)) throw new Error("自动读取仅支持普通项目文件。");
  }


  function scope(state: State, projectId: string, permission: "read" | "write" | "shell") {
    requireScope(projectId);
    const latest = task(state);
    const { projects, model, revision } = state.secretary;
    const project = projects.find(p => p.id === projectId);
    if (!project || (latest && !latest.projectIds.includes(projectId))) throw new Error("项目不在本次授权范围内");
    if (revision !== initial.secretary.revision || latest?.version !== target?.version) throw new Error("设置或任务已变更");
    if (model.kind !== initial.secretary.model.kind || (permission !== "read" &&
        (model.kind !== "api" || !model[permission] || readOnly || latest?.readOnly))) {
      throw new Error("未授权该操作");
    }
    return { path: project.path, write: model.kind === "api" && model.write };
  }
  // 宿主查询可能挂起。执行前重新核对最新版本和授权，同步交给文件操作。
  async function withProject(projectId: string, signal: AbortSignal, permission: "read" | "write" | "shell",
    run: (root: string, write: boolean) => unknown) {
    const expected = scope(initial, projectId, permission);
    const projects = await catalog.projects(paseo);
    signal.throwIfAborted();
    const { path, write } = scope(store.get(id), projectId, permission);
    if (path !== expected.path || projects.find(p => p.id === projectId)?.path !== path) {
      throw new Error("项目路径已变化，请重新关联");
    }
    return run(projectRoot(store, id, path), write);
  }
  tools.push(
    tool("project_search", "列出项目文件；传 query 搜索正文。prefix 可限定子目录，跳过 .git 和 node_modules。", z.strictObject({
      projectId, query: query.optional(), prefix: path.optional(),
    }), ({ projectId, query, prefix }, signal) => {
      checkPath(prefix);
      return withProject(projectId, signal, "read", root => search(root, false, query, prefix, coding));
    }),
    tool("project_read", "按相对路径读取项目文本，有 nextOffset 时可续读。", z.strictObject({ projectId, path, offset }),
      ({ projectId, path, offset }, signal) => {
        checkPath(path);
        return withProject(projectId, signal, "read", root => read(root, path, false, offset));
      }),
  );
  if (coding) return tools;
  if (model.write && !readOnly) tools.push(
    tool("project_create", "创建项目文本文件，不覆盖已有文件。", z.strictObject({ projectId, path, content }),
      ({ projectId, path, content }, signal) =>
        withProject(projectId, signal, "write", root => create(root, path, false, content))),
    tool("project_edit", "替换项目文件中唯一匹配的原文。", z.strictObject({ projectId, ...replacement }),
      ({ projectId, path, oldText, newText }, signal) =>
        withProject(projectId, signal, "write", root => edit(root, path, false, oldText, newText))),
  );
  if (model.shell && !readOnly) tools.push(
    tool("project_shell", "在授权项目内用隔离的 Bash 执行命令，禁网络，30 秒超时。", z.strictObject({
      projectId, command: z.string().min(1).max(32000),
    }), async ({ projectId, command }, signal) => {
      await withProject(projectId, signal, "shell", root => checkLinks(root, signal));
      return withProject(projectId, signal, "shell", (root, write) => shell(root, command, write, signal));
    }),
  );
  return tools;
};
