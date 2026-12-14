import type { PluginRpcContract } from "@getpaseo/plugin";
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { input as ZodInput, output as ZodOutput, ZodType } from "zod";
import { changes, nativeUnsupported, rpc, type Detail, type Message, type Readiness, type Summary } from "../shared/secretary";
import { useT } from "./messages";
import { errorText, mergeMessages } from "./model";

// 所有 RPC 统一带上当前 Paseo 界面语言，服务端据此返回错误和动态文字。
// 语言切换后函数引用随之变化，依赖它的读取会自动重新请求。
export function useCall<I extends ZodType, O extends ZodType>(contract: PluginRpcContract<I, O>) {
  const call = useRpc(contract);
  const { locale } = useT();
  return useCallback(
    (input: Omit<ZodInput<I>, "locale">): Promise<ZodOutput<O>> => call({ ...input, locale } as Parameters<typeof call>[0]),
    [call, locale],
  );
}

// 同一时刻只跑一个请求；期间来的变更只记一次，结束后再补一次，避免事件密集时并发刷新。
function useCoalesced(run: () => Promise<void>) {
  const latest = useRef(run);
  latest.current = run;
  const state = useRef({ running: false, dirty: false, alive: true });
  useEffect(() => {
    state.current.alive = true;
    return () => {
      state.current.alive = false;
    };
  }, []);
  return useCallback(async () => {
    const s = state.current;
    if (s.running) {
      s.dirty = true;
      return;
    }
    s.running = true;
    try {
      do {
        s.dirty = false;
        await latest.current();
      } while (s.dirty && s.alive);
    } finally {
      s.running = false;
    }
  }, []);
}

// 订阅恢复为 live 时补拉一次，覆盖断线期间漏掉的变更。
function useChanges(onChange: (secretaryId: string) => void, refresh: () => void) {
  const live = useSubscription(changes, {}, (event) => onChange(event.secretaryId));
  useEffect(() => {
    if (live.status === "live") refresh();
  }, [live.status, refresh]);
  return live;
}

export function useSecretaries() {
  const list = useCall(rpc.list);
  const { t } = useT();
  const alive = useRef(true);
  const [items, setItems] = useState<Summary[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const refresh = useCoalesced(async () => {
    try {
      const next = await list({});
      if (!alive.current) return;
      setItems(next);
      setError(undefined);
    } catch (e) {
      if (alive.current) setError(errorText(e, t));
    }
  });
  useEffect(() => {
    refresh();
  }, [refresh, list]);
  const live = useChanges(() => refresh(), refresh);
  return { items, error, refresh, live: live.status };
}

export interface DetailState {
  detail?: Detail;
  error?: string;
  messages: Message[];
  hasMore: boolean;
  loadingOlder: boolean;
  olderError?: string;
  live: string;
  refresh(): Promise<void>;
  loadOlder(): Promise<void>;
}

// 每个秘书一个实例，组件按 secretaryId 重建，旧身份的迟到响应因 alive 失效被丢弃。
export function useDetail(secretaryId: string): DetailState {
  const get = useCall(rpc.detail);
  const currentGet = useRef(get);
  currentGet.current = get;
  const { t } = useT();
  const alive = useRef(true);
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState<string>();
  const [older, setOlder] = useState<{ messages: Message[]; hasMore: boolean }>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string>();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCoalesced(async () => {
    try {
      const next = await get({ secretaryId });
      if (!alive.current || currentGet.current !== get) return;
      // 已展开历史时保留整个已读窗口，否则收到新消息后第 100 条会在两页之间消失。
      setOlder(current => {
        if (!current) return current;
        if (!next.hasMore) return undefined;
        if (!next.messages.length || !current.messages.some(m => m.id === next.messages[0].id)) return undefined;
        return { ...current, messages: mergeMessages(current.messages, next.messages) };
      });
      setDetail(next);
      setError(undefined);
    } catch (e) {
      if (alive.current && currentGet.current === get) setError(errorText(e, t));
    }
  });
  // 旧页中的系统提示也要按新语言读取，切换时只清分页，保留草稿。
  useEffect(() => {
    setOlder(undefined);
    setOlderError(undefined);
    setLoadingOlder(false);
    refresh();
  }, [refresh, get]);
  const live = useChanges((id) => {
    if (id === secretaryId) refresh();
  }, refresh);

  const messages = older?.messages ?? detail?.messages ?? [];
  const hasMore = older ? older.hasMore : detail?.hasMore ?? false;

  const loadOlder = useCallback(async () => {
    const first = messages[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(undefined);
    try {
      const page = await get({ secretaryId, before: first.id });
      if (!alive.current || currentGet.current !== get) return;
      setOlder((current) => ({
        messages: mergeMessages(page.messages, current?.messages ?? messages),
        hasMore: page.hasMore,
      }));
    } catch (e) {
      if (alive.current && currentGet.current === get) setOlderError(errorText(e, t));
    } finally {
      if (alive.current && currentGet.current === get) setLoadingOlder(false);
    }
  }, [get, secretaryId, messages, loadingOlder]);

  return { detail, error, messages, hasMore, loadingOlder, olderError, live: live.status, refresh, loadOlder };
}

export interface ReadinessState {
  data?: Readiness;
  loading: boolean;
  recheck(): void;
}

// 检查 Coding Agent Provider 的工具就绪状态；保留用户草稿不打断，支持重新检测。
export function useReadiness(provider?: string): ReadinessState {
  const check = useCall(rpc.readiness);
  const enabled = !!provider && !nativeUnsupported.has(provider);
  const [data, setData] = useState<Readiness>();
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || !provider) {
      setData(undefined);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setData(undefined);
    check({ provider }).then(
      (res) => {
        if (!alive) return;
        setData(res);
        setLoading(false);
      },
      () => {
        if (!alive) return;
        setData({ issue: "unknown" });
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [enabled, provider, check, attempt]);

  const recheck = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, loading, recheck };
}
