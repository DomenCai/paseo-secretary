import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import type {
  ApiModel, CodingModel, Detail, Message, Models, Option, PiModel, Project, Proposal, SaveInput,
  Secretary, SendInput, Settings, Summary, Task, TaskAction,
} from "../shared/secretary.ts";

export type Paseo = PluginHandlerContext["paseo"];
export type PaseoAgentHandle = ReturnType<Paseo["agents"]["ref"]>;
export type PaseoAgent = NonNullable<ReturnType<PaseoAgentHandle["current"]>>;
export type PaseoAgentSendOptions = NonNullable<Parameters<PaseoAgentHandle["send"]>[1]>;

export interface State {
  secretary: Secretary;
  messages: Message[];
  tasks: StoredTask[];
  proposals: (Proposal & { previous?: Partial<Settings> })[];
  session?: { agentId: string; at: number; model: CodingModel; pendingApproval?: boolean };
  lastTurnAt?: number;
}
export type StoredTask = Task & {
  isolation: "local" | "worktree";
  // 调度器私有信息，不经 RPC 返回。
  // 这些内容来自用户或模型，不能把同名原话当作系统消息翻译。
  attentionRaw?: string;
  rawHistory?: number[];
  rawOutcomes?: number[];
  locale?: string;
  chatPausedVersion?: number;
  readOnly?: boolean;
  tracking?: Record<string, unknown>;
};
export interface Store {
  list(): Summary[];
  get(id: string): State;
  apiKey(id: string): string | undefined;
  update(id: string, change: (state: State) => void): void;
  dir(id: string): string;
  save(input: SaveInput): Secretary;
  decide(id: string, proposalId: string, action: "accept" | "reject" | "undo"): void;
  detail(id: string, before?: string): Detail;
}
export interface Tool {
  name: string;
  description: string;
  input: z.ZodObject;
  run(input: unknown, signal: AbortSignal): Promise<unknown>;
}
export interface Turn {
  paseo: Paseo;
  store: Store;
  secretary: Secretary;
  system: string;
  history: Message[]; // 不含本轮
  input: SendInput;
  tools: Tool[];
  signal: AbortSignal;
  onText: (fullText: string) => void;
}
export type RunApi = (turn: Turn, model: ApiModel, key?: string) => Promise<string>;
export interface Coding {
  run(turn: Turn, model: CodingModel): Promise<string>;
  dispose(): void;
}
export interface Catalog {
  projects(paseo: Paseo): Promise<Project[]>;
  addProject(paseo: Paseo, path: string): Promise<Project>;
  providers(paseo: Paseo): Promise<Option[]>;
  models(paseo: Paseo, provider: string): Promise<Models>;
}
// 任务事件写入历史后仅在需要模型判断时回调，一次事件最多触发一次。
export type FollowUp = (paseo: Paseo, secretaryId: string, taskId: string, text: string, origin?: "report" | "continue" | "update") => void;
export interface Tasks {
  tools(paseo: Paseo, secretaryId: string, input: SendInput): Tool[];
  action(paseo: Paseo, input: TaskAction): Promise<void>;
  // 在用户明确引用任务时先记录补充与版本，随后再唤醒模型。
  note(paseo: Paseo, input: SendInput): Promise<void>;
  start(paseo: Paseo): void;
  dispose(): void;
}
export interface Chat {
  send(paseo: Paseo, input: SendInput): Promise<void>;
  followUp: FollowUp;
  stop(id: string): void;
  live(id: string): { busy: boolean; draft?: string };
  dispose(): void;
}
export type Modules = {
  // server/store.ts
  createStore(root: string, changed: (id: string) => void): Store;
  // server/api.ts
  runApi: RunApi;
  piModels(): PiModel[];
  piKey(provider: string, model: ApiModel): string;
  // server/coding.ts
  createCoding(server: PluginServerContext, store: Store): Coding;
  // server/host.ts
  catalog: Catalog;
  // server/tasks.ts
  createTasks(server: PluginServerContext, store: Store, follow: FollowUp): Tasks;
  // server/tools.ts
  createTools(store: Store, paseo: Paseo, input: SendInput): Tool[];
  // server/chat.ts
  createChat(deps: {
    store: Store; coding: Coding; tasks: Tasks; runApi: RunApi;
    readMemoryIndex: (store: Store, id: string) => string;
    createTools: Modules["createTools"]; changed: (id: string) => void;
  }): Chat;
};

// 只识别直接限制。引用、示例和否定句不能单凭关键词触发原生停止。
function instructions(text: string) {
  return text.replace(/不(?:只|仅|止)/g, " ").replace(/```[\s\S]*?```|`[^`\n]*`|“[^”]*”|「[^」]*」|"[^"\n]*"|^\s*>.*$/gm, " ")
    .replace(/(?:不要|不用|无需|别|不必|禁止|不许|不能)\s*(?:再)?(?:暂停|停止|取消|叫停|停下)|\b(?:do not|don't|never)\s+(?:stop|cancel)\b/gi, " ");
}

export function requestsReadOnly(text: string): boolean {
  return /只(?:能)?(?:查|读|看|分析|检查|排查|调研|审查|定位)|仅(?:查|看|分析|检查|排查|调研|审查|定位)|(?:不准|不要|不得|禁止|别|不许|不能|不|禁)(?:再)?(?:修改|改动|改|写|编辑|动文件)|\bread[- ]only\b|\b(?:do not|don't|no) (?:edit|modify|write|changes?)\b|\bonly (?:investigate|inspect|review|analyze|read)\b/i.test(instructions(text));
}

export function narrowsScope(text: string): boolean {
  return requestsReadOnly(text) ||
    /(?:^|[，。！,;；\s])(?:请|马上|立刻|先|现在|帮我|给我)*(?:停[止下掉]|叫停|暂停|取消|别再|不要再|禁止|不许)|(?:不要|别|禁止|不许|禁)(?:推送|提交|部署|发布)|\b(?:stop|cancel)\b/i.test(instructions(text));
}
