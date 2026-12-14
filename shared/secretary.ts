import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

// 0.21.1 中 pi 不支持注入工具，Copilot 不支持追加角色提示词。
export const nativeUnsupported = new Set(["pi", "copilot"]);

const id = z.string().trim().min(1).max(512);
const text = z.string().max(32000);
const time = z.int().nonnegative(); // Unix 毫秒
const locale = z.string().max(64).optional();
const empty = z.strictObject({ locale });
const owner = empty.extend({ secretaryId: id });
const option = z.object({ id, label: z.string() });
const project = z.object({ id, name: z.string(), path: z.string() });
export const codingModel = z.strictObject({
  kind: z.literal("coding"), provider: id, model: id,
  mode: id.optional(), thinking: id.optional(),
});
export const apiModel = z.strictObject({
  kind: z.literal("api"), protocol: z.enum(["openai", "anthropic", "openai-responses"]),
  baseUrl: z.url({ protocol: /^https?$/ }), model: id,
  shell: z.boolean(), write: z.boolean(),
});
export const settings = z.strictObject({
  name: z.string().trim().min(1).max(80), avatar: z.string().max(256), description: text,
  model: z.discriminatedUnion("kind", [codingModel, apiModel]),
  projects: z.array(project.extend({ description: text, preferences: text })).max(100),
  temporaryPreferences: z.array(z.strictObject({ text, expiresAt: time, projectId: id.optional() })).max(100).optional(),
  preferences: text, idleHours: z.int().min(0).max(8760),
  archiveHours: z.int().min(0).max(8760), maxRounds: z.int().min(1).max(20),
  deadlock: z.enum(["ask", "judge", "instruction"]), instruction: text,
});
const secretary = settings.extend({ id, revision: time, hasKey: z.boolean() });
const summary = secretary.pick({ id: true, name: true, avatar: true, revision: true })
  .extend({ attention: time, running: time, unread: time });
const attachment = z.strictObject({
  name: id, mime: id, base64: z.base64().min(1).max(8_000_000),
});
export const sendInput = owner.extend({
  requestId: id, text, projectIds: z.array(id), taskId: id.optional(),
  attachments: z.array(attachment).max(5),
}).refine(v => v.text.trim() || v.attachments.length, "请输入消息或添加附件");
const message = z.object({
  id, at: time, role: z.enum(["user", "assistant", "event", "error"]),
  text: z.string(), taskId: id.optional(), projectIds: z.array(id).optional(),
  attachments: z.array(attachment.omit({ base64: true })).optional(),
  state: z.enum(["queued", "running", "sent", "failed", "stopped"]).optional(),
});
const execution = z.object({
  agentId: id, provider: id, model: id, role: z.string(), at: time, version: time,
  outcome: z.string().optional(),
  phase: z.enum(["running", "waiting", "done", "failed"]).optional(),
});
export const task = z.object({
  requestId: id.optional(), rounds: time.optional(),
  stage: z.enum(["running", "reviewing", "approval", "decision", "failed", "completed", "cancelled"]).optional(),
  id, title: z.string(), request: z.string(), requirements: z.string(), version: time,
  projectIds: z.array(id), workspaceId: id.optional(), executions: z.array(execution),
  status: z.enum(["dispatching", "running", "waiting", "stopping", "failed", "completed", "cancelled"]),
  delivery: z.enum(["unsent", "sending", "received", "unknown"]),
  updatedAt: time, archivedAt: time.optional(), result: z.string().optional(),
  evidence: z.array(z.string()), attention: z.string().optional(), unread: z.boolean(),
  history: z.array(z.object({ at: time, text: z.string(), version: time })),
});
const proposal = z.object({
  id, summary: z.string(), changes: settings.partial(), revision: time,
  state: z.enum(["pending", "accepted", "rejected", "undone"]),
});
const approval = z.object({
  agentId: id, requestId: id, taskId: id.optional(), title: z.string(),
  description: z.string().optional(), canRespond: z.boolean(),
});
const readiness = z.object({
  issue: z.enum(["host", "provider", "mcp", "disabled", "unsupported", "unknown"]).optional(),
  tools: z.array(z.string()).optional(),
});
const detail = z.object({
  approvals: z.array(approval).optional(),
  secretary, messages: z.array(message), tasks: z.array(task), proposals: z.array(proposal),
  busy: z.boolean(), pendingApproval: z.boolean().optional(), agentId: id.optional(), draft: z.string().optional(), hasMore: z.boolean(),
});
export const taskAction = owner.extend({
  taskId: id, action: z.enum(["stop", "archive", "continue", "read", "reconcile"]),
  text: text.optional(),
});
const ok = z.object({ ok: z.literal(true) });
const piModel = apiModel.extend({ provider: id, label: z.string() });

export const rpc = {
  readiness: defineRpc({ name: "secretary.readiness", input: empty.extend({ provider: id }), output: readiness }),
  enableTools: defineRpc({ name: "secretary.tools.enable", input: empty.extend({ provider: id }), output: ok }),
  approve: defineRpc({ name: "secretary.approve", input: owner.extend({
    agentId: id, requestId: id, taskId: id.optional(), decision: z.enum(["allow", "deny"]),
  }), output: ok }),
  list: defineRpc({ name: "secretary.list", input: empty, output: z.array(summary) }),
  // 默认返回最近 100 条，before 是已加载的最早消息 ID。
  detail: defineRpc({ name: "secretary.detail", input: owner.extend({ before: id.optional() }), output: detail }),
  save: defineRpc({ name: "secretary.save", input: empty.extend({
    id: id.optional(), revision: time.optional(), settings, apiKey: z.string().max(8192).optional(),
    piProvider: id.optional(),
  }), output: secretary }),
  projects: defineRpc({ name: "secretary.projects", input: empty, output: z.array(project) }),
  addProject: defineRpc({ name: "secretary.project.add", input: empty.extend({ path: id }), output: project }),
  providers: defineRpc({ name: "secretary.providers", input: empty, output: z.array(option) }),
  models: defineRpc({ name: "secretary.models", input: empty.extend({ provider: id }), output: z.object({
    models: z.array(option.extend({ thinking: z.array(option) })), modes: z.array(option),
    recommendedMode: id.optional(),
  }) }),
  piModels: defineRpc({ name: "secretary.pi", input: empty, output: z.array(piModel) }),
  send: defineRpc({ name: "secretary.send", input: sendInput, output: ok }),
  stop: defineRpc({ name: "secretary.stop", input: owner, output: ok }),
  task: defineRpc({ name: "secretary.task", input: taskAction, output: ok }),
  decide: defineRpc({ name: "secretary.decide", input: owner.extend({
    proposalId: id, action: z.enum(["accept", "reject", "undo"]),
  }), output: ok }),
};
export const changes = defineSubscription({
  name: "secretary.changes", input: z.strictObject({}), event: z.object({ secretaryId: id }),
});

export type Settings = z.infer<typeof settings>;
export type Secretary = z.infer<typeof secretary>;
export type Summary = z.infer<typeof summary>;
export type Detail = z.infer<typeof detail>;
export type Message = z.infer<typeof message>;
export type Task = z.infer<typeof task>;
export type Proposal = z.infer<typeof proposal>;
export type SendInput = z.infer<typeof sendInput>;
export type TaskAction = z.infer<typeof taskAction>;
export type SaveInput = z.infer<typeof rpc.save.input>;
export type Project = z.infer<typeof project>;
export type CodingModel = z.infer<typeof codingModel>;
export type ApiModel = z.infer<typeof apiModel>;
export type PiModel = z.infer<typeof piModel>;
export type Option = z.infer<typeof option>;
export type Models = z.infer<typeof rpc.models.output>;
export type Approval = z.infer<typeof approval>;
export type ApprovalInput = z.infer<typeof rpc.approve.input>;
export type Readiness = z.infer<typeof readiness>;
