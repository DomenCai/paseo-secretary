import { nativeUnsupported, type Readiness } from "../shared/secretary.ts";
import type { Paseo, Turn } from "./contracts.ts";
type ToolPolicy = NonNullable<Parameters<Paseo["agents"]["create"]>[0]["config"]["toolPolicy"]>;

const readTools = new Set([
  "history_search", "memory_list", "memory_search", "memory_read", "settings_view", "worker_catalog",
  "project_read", "project_search",
]);

// Coding Agent 的注入工具。独立 API 直连模型时不经宿主注入。
const secretaryTools = new Set([
  ...readTools, "memory_write", "memory_edit", "memory_delete", "settings_propose", "project_propose",
  "task_inspect", "task_delegate", "task_resolve",
]);

async function daemonConfig(paseo: Paseo) {
  try {
    return (await paseo.config?.get())?.config;
  } catch {
    // 离线或读不到配置时，实际注入能力由 open hook 检查。
    return undefined;
  }
}

export async function readiness(paseo: Paseo, provider: string): Promise<Readiness> {
  if (nativeUnsupported.has(provider)) return { issue: "unsupported" };
  const config = await daemonConfig(paseo);
  if (!config) return { issue: "unknown" };
  if (config.mcp?.enabled === false) return { issue: "mcp" };
  if ((config.tools?.enabled ?? config.mcp?.injectIntoAgents) === false) return { issue: "host" };
  const providerConfig = Object.hasOwn(config.providers ?? {}, provider) ? config.providers[provider] : undefined;
  if (typeof providerConfig?.extends === "string" && nativeUnsupported.has(providerConfig.extends)) {
    return { issue: "unsupported" };
  }
  const override = providerConfig?.paseoTools;
  if (override?.enabled === false) return { issue: "provider" };
  const tools = override?.disabledTools?.filter(tool => secretaryTools.has(tool));
  return tools?.length ? { issue: "disabled", tools } : {};
}

export async function assertReady(paseo: Paseo, provider: string): Promise<void> {
  const { issue, tools } = await readiness(paseo, provider);
  switch (issue) {
    case "host":
      throw new Error("请在 Paseo 设置中选择秘书所在主机，打开「工具与提示词 → 代理工具 → 启用工具」，然后重新发送。");
    case "provider":
      throw new Error("此模型提供商已单独关闭 Paseo 工具。请检查秘书所在主机的提供商配置，启用后重新发送。");
    case "mcp":
      throw new Error("秘书所在主机的 MCP 服务已关闭。请启用 MCP 服务后重新发送。");
    case "disabled":
      throw new Error("提供商配置禁用了秘书所需的工具（" + tools!.join("、") + "）。请启用后重新发送。");
    case "unsupported":
      throw new Error("此运行环境无法作为 Paseo 秘书。请选择其他模型提供商或改用独立 API。");
  }
}

export function recommendedMode(provider: string, modes: readonly { id: string }[]): string | undefined {
  const mode = provider === "codex" ? "auto-review" :
    provider === "claude" || provider === "claude-sub" ? "auto" : undefined;
  return mode && modes.some(entry => entry.id === mode) ? mode : undefined;
}

export async function suggestMode(
  paseo: Paseo, provider: string, modes: readonly { id: string }[],
): Promise<string | undefined> {
  const mode = recommendedMode(provider, modes);
  if (mode || !modes.some(entry => entry.id === "auto" || entry.id === "auto-review")) return mode;
  const config = await daemonConfig(paseo);
  const base = config && Object.hasOwn(config.providers ?? {}, provider) ? config.providers[provider]?.extends : undefined;
  return typeof base === "string" ? recommendedMode(base, modes) : undefined;
}

export async function loadRecommendedMode(paseo: Paseo, provider: string, cwd?: string): Promise<string | undefined> {
  const result = await paseo.providers?.listModes?.(provider, { cwd }).catch(() => undefined);
  return result?.modes && !result.error ? suggestMode(paseo, provider, result.modes) : undefined;
}

export function secretaryToolPolicy(tools: Turn["tools"]): ToolPolicy | undefined {
  const preapproved = tools.filter(tool => readTools.has(tool.name))
    .map(({ name }) => ({ kind: "mcp" as const, server: "paseo", tool: name }));
  return preapproved.length ? { preapproved, unmatched: "ask" } : undefined;
}
