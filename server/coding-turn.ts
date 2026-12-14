import type { PaseoAgent, PaseoAgentHandle, PaseoAgentSendOptions, Turn } from "./contracts.ts";

export class StopUnconfirmed extends Error {}

const observed = new Map<string, { permissions: Set<string>; signal: AbortSignal }>();

// 只允许在插件仍能确认请求来自当前秘书回合时，直接处理审批。
export function observedApproval(agentId: string, requestId: string) {
  const turn = observed.get(agentId);
  return !!turn && !turn.signal.aborted && turn.permissions.has(requestId);
}

interface TurnControl {
  signal: AbortSignal;
  setSending(value: boolean): void;
  disposed(): boolean;
  checkModel(agent: PaseoAgent): void;
}

export async function sendTurn(
  handle: PaseoAgentHandle, turn: Turn, options: PaseoAgentSendOptions,
  { signal, setSending, disposed, checkModel }: TurnControl,
) {
  let submitted: Promise<void> | undefined;
  let sending = false;
  let ended = false;
  let turnId: string | undefined;
  let draft = "";
  const permissions = new Set<string>();
  observed.set(handle.id, { permissions, signal });
  function approvalChanged() {
    turn.store.update(turn.secretary.id, state => {
      if (state.session?.agentId === handle.id) state.session.pendingApproval = permissions.size > 0;
    });
  }

  let finish!: () => void;
  let fail!: (error: Error) => void;
  const completed = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });

  const off = handle.timeline.subscribe(({ agentId, event }) => {
    if (agentId !== handle.id || ended) return;
    if (event.type === "error") return fail(new Error(event.error));
    if (event.type === "subscription_restored" || event.type === "replacement" || event.type === "rewind") {
      return fail(new Error("原生会话连接中断或记录已发生变化，请核对现场再继续。"));
    }
    if (!sending) return;
    if ("turnId" in event && event.turnId) {
      if (turnId && turnId !== event.turnId) return fail(new Error("原生会话出现其他回合，请先核对现场。"));
      turnId = event.turnId;
    }
    switch (event.type) {
      case "timeline":
        if (event.item.type === "user_message" && event.item.clientMessageId &&
            event.item.clientMessageId !== options.messageId) {
          return fail(new Error("原生会话出现其他消息，请先核对现场。"));
        }
        if (event.item.type === "assistant_message") {
          draft += event.item.text;
          turn.onText(draft);
        }
        break;
      case "permission_requested":
        permissions.add(event.request.id);
        approvalChanged();
        break;
      case "permission_resolved":
        permissions.delete(event.requestId);
        approvalChanged();
        break;
      case "turn_failed":
        fail(new Error(event.error));
        break;
      case "turn_canceled":
        fail(new Error("原生回合已取消：" + event.reason));
        break;
      case "turn_completed":
        ended = true;
        setSending(false);
        finish();
        break;
    }
  });

  const abort = () => fail(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    await Promise.race([off.ready, completed]);
    signal.throwIfAborted();
    setSending(true);
    sending = true;
    submitted = handle.send(turn.input.text || "请查看附件。", options);
    await Promise.all([submitted, completed]);
    // projected 会合并同一条消息的增量。只取本轮最终答复，避免将工具调用前的进度当成果。
    if (turnId) {
      const page = await handle.timeline.refetch({ direction: "tail", wholeTurns: true, limit: 1, projection: "projected" });
      if (page.error) throw new Error(page.error);
      if (page.agent) checkModel(page.agent);
      const foreign = page.entries.some(({ turnId: id, item }) => id === turnId &&
        item.type === "user_message" && item.clientMessageId && item.clientMessageId !== options.messageId);
      if (foreign) throw new Error("原生会话出现其他消息，请先核对现场。");
      const answer = page.entries.findLast(row => row.turnId === turnId && row.item.type === "assistant_message");
      if (answer?.item.type !== "assistant_message") throw new Error("无法确认本轮秘书答复，请核对原生会话。");
      draft = answer.item.text;
    }
    signal.throwIfAborted();
    if (!draft.trim()) throw new Error("原生回合结束，但没有收到秘书答复，请核对原生会话。");
    return draft;
  } finally {
    setSending(false);
    observed.delete(handle.id);
    signal.removeEventListener("abort", abort);
    off();
    // SDK 的 reload 会中断当前回合并重新打开会话。卸载插件时只释放订阅。
    if (submitted && !ended && signal.aborted && !disposed()) {
      // 直发会在宿主开始执行后回执。若尚未观察到回合，先等回执，避免先重载再开始执行。
      const accepted = turnId || permissions.size || await submitted.then(() => true, () => false);
      if (disposed()) throw signal.reason;
      const result = await handle.reload().catch(() => null);
      if (!accepted || !result || result.agent.activeTurn || result.agent.status !== "idle" ||
          result.agent.nextTurnPending || result.agent.pendingPermissions.length) {
        throw new StopUnconfirmed("无法确认原生会话已停止，请打开会话核对。");
      }
      if (permissions.size) {
        permissions.clear();
        approvalChanged();
      }
    }
  }
}
