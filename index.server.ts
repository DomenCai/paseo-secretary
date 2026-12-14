import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginRpcContract } from "@getpaseo/plugin";
import type { ZodType } from "zod";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { changes, nativeUnsupported, rpc, type Settings } from "./shared/secretary.ts";
import { piKey, piModels, runApi } from "./server/api.ts";
import { createChat } from "./server/chat.ts";
import { createCoding } from "./server/coding.ts";
import type { Paseo } from "./server/contracts.ts";
import { localize, localizeDetail } from "./server/localize.ts";
import { catalog } from "./server/host.ts";
import { createStore } from "./server/store.ts";
import { createTasks } from "./server/tasks.ts";
import { createTools } from "./server/tools.ts";
import { readMemoryIndex } from "./server/tools-files.ts";
import { listApprovals, respond } from "./server/approvals.ts";
import { assertReady, readiness } from "./server/readiness.ts";

// 不能把客户端提交的路径当作项目授权。目录变更需要用户重新选择。
async function verifyProjects(paseo: Paseo, projects: Settings["projects"]) {
  if (!projects.length) return;
  const available = new Map((await catalog.projects(paseo)).map(p => [p.id, p]));
  for (const project of projects) {
    const current = available.get(project.id);
    if (!current || current.path !== project.path) throw new Error("项目已变更，请重新选择");
    project.name = current.name;
  }
}

export default function contribute(server: PluginServerContext) {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  const listeners = new Set<(event: { secretaryId: string }) => Promise<void>>();
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  // 流式输出合并通知。订阅只传标识，页面自行读取当前秘书的内容。
  function changed(id: string) {
    pending.add(id);
    timer ??= setTimeout(() => {
      timer = undefined;
      for (const secretaryId of pending) {
        for (const push of listeners) {
          void push({ secretaryId }).catch(() => listeners.delete(push));
        }
      }
      pending.clear();
    }, 200);
  }
  const store = createStore(join(home, "plugin-data", "paseo-secretary"), changed);
  const coding = createCoding(server, store);
  const tasks = createTasks(server, store, (...args) => chat.followUp(...args));
  const chat = createChat({ store, coding, tasks, runApi, createTools, readMemoryIndex, changed });

  let started = false;
  function start(paseo: Paseo) {
    if (started) return;
    tasks.start(paseo);
    started = true;
  }

  function handle<I extends ZodType<{ locale?: string }>, O extends ZodType>(
    contract: PluginRpcContract<I, O>, handler: Parameters<typeof server.handle<I, O>>[1],
  ) {
    server.handle(contract, async (input, context) => {
      try {
        return await handler(input, context);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        const message = localize(error.message, input.locale);
        if (message === error.message) throw error;
        throw new Error(message);
      }
    });
  }

  server.handle(changes, (_, { paseo, push }) => {
    start(paseo);
    listeners.add(push);
    return () => { listeners.delete(push); };
  });
  handle(rpc.list, (_, { paseo }) => {
    start(paseo);
    return store.list();
  });
  handle(rpc.detail, async ({ secretaryId, before, locale }, { paseo }) => {
    start(paseo);
    const detail = { ...store.detail(secretaryId, before), ...chat.live(secretaryId) };
    if (!before && (detail.pendingApproval || detail.tasks.some(t => t.stage === "approval"))) {
      detail.approvals = await listApprovals(paseo, store.get(secretaryId), store.dir(secretaryId), locale);
    }
    return localizeDetail(detail, () => store.get(secretaryId).tasks, locale);
  });
  handle(rpc.approve, async (input, { paseo }) => {
    await respond(paseo, store, input);
    changed(input.secretaryId);
    return { ok: true } as const;
  });
  handle(rpc.readiness, ({ provider }, { paseo }) => readiness(paseo, provider));
  // 只接受已单独关闭的提供商。总开关、MCP 与工具黑名单始终由宿主管理。
  handle(rpc.enableTools, async ({ provider }, { paseo }) => {
    if ((await readiness(paseo, provider)).issue !== "provider") {
      throw new Error("工具设置已变化，请重新检测。");
    }
    await paseo.config.patch({ providers: { [provider]: { paseoTools: { enabled: true } } } });
    return { ok: true } as const;
  });
  handle(rpc.projects, (_, { paseo }) => catalog.projects(paseo));
  handle(rpc.addProject, ({ path }, { paseo }) => catalog.addProject(paseo, path));
  handle(rpc.providers, (_, { paseo }) => catalog.providers(paseo));
  handle(rpc.models, ({ provider }, { paseo }) => catalog.models(paseo, provider));
  handle(rpc.piModels, () => piModels());
  handle(rpc.save, async (input, { paseo }) => {
    const { model } = input.settings;
    if (model.kind === "coding" && nativeUnsupported.has(model.provider)) {
      throw new Error(model.provider + " 不能在 Paseo 0.21.1 中作为原生秘书，请改用独立 API 或选择其他 Provider。");
    }
    await verifyProjects(paseo, input.settings.projects);
    if (input.piProvider) {
      if (model.kind !== "api" || input.apiKey) throw new Error("请选择一种 API 凭据来源");
      input.apiKey = piKey(input.piProvider, model);
    }
    return store.save(input);
  });
  handle(rpc.decide, async ({ secretaryId, proposalId, action }, { paseo }) => {
    const proposal = store.get(secretaryId).proposals.find(p => p.id === proposalId);
    const patch = action === "accept" ? proposal?.changes : action === "undo" ? proposal?.previous : null;
    if (patch?.projects) await verifyProjects(paseo, patch.projects);
    store.decide(secretaryId, proposalId, action);
    return { ok: true } as const;
  });
  handle(rpc.send, async (input, { paseo }) => {
    start(paseo);
    if (input.requestId.startsWith("continue:")) throw new Error("请求 ID 使用了保留前缀");
    const { model } = store.get(input.secretaryId).secretary;
    if (model.kind === "coding") await assertReady(paseo, model.provider);
    await chat.send(paseo, input);
    return { ok: true } as const;
  });
  handle(rpc.stop, ({ secretaryId }) => {
    chat.stop(secretaryId);
    return { ok: true } as const;
  });
  handle(rpc.task, async (input, { paseo }) => {
    start(paseo);
    if (input.action === "continue") {
      await chat.send(paseo, {
        secretaryId: input.secretaryId, taskId: input.taskId, requestId: `continue:${randomUUID()}`,
        locale: input.locale, text: input.text?.trim() || localize("核对原生现场后继续原任务", input.locale),
        projectIds: [], attachments: [],
      });
    } else {
      await tasks.action(paseo, input);
    }
    return { ok: true } as const;
  });
  return () => {
    chat.dispose();
    tasks.dispose();
    coding.dispose();
    clearTimeout(timer);
    listeners.clear();
  };
}
