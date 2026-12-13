import { z } from "zod";
import type { SendInput } from "../shared/secretary.ts";
import type { State } from "./contracts.ts";

const id = z.string().min(1).max(512);
export const historyInput = z.strictObject({
  query: z.string().min(1).max(512).optional(), before: id.optional(),
  taskId: id.optional(), projectId: id.optional(),
  messageId: id.optional(), offset: z.int().nonnegative().optional(),
});

export function history(state: State, input: SendInput, args: z.infer<typeof historyInput>) {
  const tasks = new Map(state.tasks.map(t => [t.id, t]));
  const projects = new Set(state.secretary.projects.map(p => p.id));
  const needle = args.query?.toLowerCase();
  const messages = [];
  // 从当前回合往前查，避免提前处理排队的新指令。
  let end = state.messages.findIndex(m => m.id === input.requestId);
  if (end < 0) end = state.messages.length;
  if (args.before) {
    const index = state.messages.findIndex(m => m.id === args.before);
    if (index < 0 || index >= end) throw new Error("历史分页位置无效");
    end = index;
  }
  for (let i = end - 1; i >= 0; i--) {
    const { id, at, role, text, state: status, taskId, projectIds } = state.messages[i];
    if (status === "queued" || status === "running" || (args.messageId && args.messageId !== id)) continue;
    if ((input.taskId && taskId !== input.taskId) || (args.taskId && taskId !== args.taskId)) continue;
    const task = taskId ? tasks.get(taskId) : undefined;
    if (taskId && !task) continue;
    const refs = [...new Set([...(projectIds ?? []), ...(task?.projectIds ?? [])])];
    if (refs.some(p => !projects.has(p) || (input.taskId && !task?.projectIds.includes(p)))) continue;
    if (input.projectIds.length && (!refs.length || refs.some(p => !input.projectIds.includes(p)))) continue;
    if (args.projectId && !refs.includes(args.projectId)) continue;
    const found = needle ? text.toLowerCase().indexOf(needle) : 0;
    if (found === -1) continue;
    const offset = args.offset ?? Math.max(0, found - 200);
    const content = text.slice(offset, offset + (args.messageId ? 12000 : 1000));
    const nextOffset = offset + content.length < text.length ? offset + content.length : null;
    messages.push({ id, at, role, status, taskId, projectIds: refs, offset, nextOffset, content });
    if (args.messageId) break;
    if (messages.length >= 10) return { before: id, messages };
  }
  return { before: null, messages };
}
