import { isAbsolute } from "node:path";
import type { Catalog } from "./contracts.ts";
import { suggestMode } from "./readiness.ts";

function project(p: {
  projectId: string; projectCustomName?: string | null;
  projectDisplayName: string; projectRootPath: string;
}) {
  return { id: p.projectId, name: p.projectCustomName || p.projectDisplayName, path: p.projectRootPath };
}

function option({ id, label }: { id: string; label: string }) {
  return { id, label };
}

export const catalog: Catalog = {
  async projects(paseo) {
    return (await paseo.projects.list()).projects.map(project);
  },
  async addProject(paseo, path) {
    if (!isAbsolute(path)) throw new Error("请输入项目绝对路径");
    const existing = (await catalog.projects(paseo)).find(p => p.path === path);
    if (existing) return existing;
    const workspace = await paseo.workspaces.open(path);
    const snapshot = workspace.current() ?? await workspace.refresh();
    if (!snapshot) throw new Error("无法获取项目，请在 Paseo 中确认目录");
    return project(snapshot);
  },
  async providers(paseo) {
    await paseo.providers.waitForReady();
    const { providers, error } = await paseo.providers.listAvailable();
    if (error) throw new Error(error);
    return providers.filter(p => p.available).map(({ provider }) => ({ id: provider, label: provider }));
  },
  async models(paseo, provider) {
    const [models, modes] = await Promise.all([
      paseo.providers.listModels(provider),
      paseo.providers.listModes(provider),
    ]);
    if (models.error || modes.error) throw new Error(models.error || modes.error!);
    const defaultMode = await suggestMode(paseo, provider, modes.modes ?? []);
    return {
      ...(defaultMode ? { recommendedMode: defaultMode } : {}),
      models: (models.models ?? []).filter(m => m.isSelectable !== false)
        .map(m => ({ ...option(m), thinking: (m.thinkingOptions ?? []).map(option) })),
      modes: (modes.modes ?? []).map(option),
    };
  },
};
