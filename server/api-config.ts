import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { ApiModel, PiModel } from "../shared/secretary.ts";

function endpoint(model: ApiModel) {
  const url = URL.parse(model.baseUrl);
  if (!url || url.password || url.username || /[?#]/.test(model.baseUrl)) {
    throw new Error("API 地址无效，请移除凭据、查询参数和片段");
  }
  const local = ["localhost", "[::1]"].includes(url.hostname) || /^127(\.[0-9]+){3}$/.test(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("远程 API 只允许使用 HTTPS");
  }
  const path = url.pathname.replace(/\/+$/, "");
  const suffix = { openai: "/chat/completions", anthropic: "/messages", "openai-responses": "/responses" }[model.protocol];
  const prefix = model.protocol === "anthropic" && !path.endsWith("/v1") ? path + "/v1" : path || "/v1";
  url.pathname = path.endsWith(suffix) ? path : prefix + suffix;
  return { url, local };
}

export function apiEndpoint(model: ApiModel, key?: string): URL {
  const { url, local } = endpoint(model);
  if (!local && !key) throw new Error("请填写 API Key");
  if (key && !/^[!-~]{1,8192}$/.test(key)) throw new Error("API Key 格式无效");
  return url;
}

export function validateApi(model: ApiModel, key?: string): void {
  apiEndpoint(model, key);
}

function readPi(name: string) {
  const dir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  try {
    return JSON.parse(readFileSync(join(dir, name), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(`无法读取 PI 的 ${name}，请检查权限和 JSON 格式`);
  }
}

const id = z.string().trim().min(1).max(512);
const headers = z.record(z.string(), z.string()).transform(values =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]))).optional();
const piProvider = z.object({
  api: z.string().optional(), baseUrl: z.string().optional(), apiKey: z.string().optional(),
  authHeader: z.boolean().optional(), oauth: z.never().optional(), headers,
  models: z.array(z.unknown()),
});
const piEntry = z.object({
  id, name: z.string().optional(), api: z.string().optional(),
  headers, baseUrl: z.string().optional(),
});

function entries() {
  const result: { model: PiModel; apiKey?: string; headerKey?: string }[] = [];
  for (const [provider, item] of Object.entries(readPi("models.json")?.providers ?? {})) {
    const { data } = piProvider.safeParse(item);
    if (!data || !id.safeParse(provider).success) continue;
    for (const raw of data.models) {
      const entry = piEntry.safeParse(raw).data;
      if (!entry) continue;
      const api = entry.api ?? data.api;
      const protocol = api === "openai-completions" ? "openai"
        : api === "openai-responses" ? api
        : api === "anthropic-messages" && !data.authHeader ? "anthropic" : null;
      const baseUrl = entry.baseUrl ?? data.baseUrl;
      if (!protocol || !baseUrl) continue;
      const model: PiModel = {
        kind: "api", provider, protocol, model: entry.id, baseUrl,
        label: entry.name || entry.id, shell: false, write: false,
      };
      try {
        endpoint(model);
      } catch {
        continue;
      }
      // 仅提取标准认证值。模型可覆盖提供方，不透传任意请求头。
      const merged = { ...data.headers, ...entry.headers };
      const header = protocol === "anthropic" ? "x-api-key" : "authorization";
      if (Object.keys(merged).some(key => key !== header)) continue;
      let headerKey = merged[header];
      if (header === "authorization" && headerKey !== undefined) {
        if (!/^Bearer +\S+$/i.test(headerKey)) continue;
        headerKey = headerKey.replace(/^Bearer +/i, "");
      }
      result.push({ model, apiKey: data.apiKey, headerKey });
    }
  }
  return result;
}

export function piModels(): PiModel[] {
  return entries().map(item => item.model);
}

export function piKey(provider: string, model: ApiModel): string {
  // 保存时重新核对原文件，不能把 PI 凭据绑定到客户端改写过的地址。
  const match = entries().find(item => item.model.provider === provider && item.model.model === model.model
    && item.model.protocol === model.protocol && item.model.baseUrl === model.baseUrl);
  if (!match) throw new Error("PI 模型或地址不匹配，请重新导入。暂不支持自定义请求头和 OAuth");
  const auth = readPi("auth.json")?.[provider];
  if (auth && (auth.type !== "api_key" || typeof auth.key !== "string")) {
    throw new Error("暂不支持此 PI 认证方式，请手动配置");
  }
  const source: string = match.headerKey ?? auth?.key ?? match.apiKey ?? "";
  if (source.trimStart().startsWith("!")) throw new Error("不执行 PI 凭据命令，请手动配置");
  // PI 仅在显式 $ 引用处插值。普通大写字符串同样是字面量。
  const key = source.replace(/\$(?:([!$])|([a-zA-Z_]\w*)|\{([a-zA-Z_]\w*)\})/g, (_, literal, name, braced) => {
    if (literal) return literal;
    const variable = name ?? braced;
    const value = (match.headerKey === undefined && auth?.env?.[variable]) || process.env[variable];
    if (typeof value !== "string" || !value) throw new Error("未找到 PI 凭据环境变量，请手动配置");
    return value;
  });
  validateApi(model, key);
  return key;
}
