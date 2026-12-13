import { useAgent } from "@getpaseo/plugin/client";
import { Icon, Markdown, ScrollView, StreamedText } from "@getpaseo/plugin/client/ui";
import { useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView as NativeScrollView } from "react-native";
import type { Detail, Message } from "../shared/secretary";
import { Composer } from "./composer";
import type { DetailState } from "./data";
import { useT } from "./messages";
import { formatTime, messageTone } from "./model";
import { attentionCounts, TaskPanel } from "./tasks";
import { Avatar, Badge, Button, Chip, fonts, Label, Notice, useEnv } from "./ui";

export function Chat({ state, detail }: { state: DetailState; detail: Detail }) {
  const { theme, compact, go } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const s = detail.secretary;
  const [panel, setPanel] = useState<{ focus?: string } | null>(null);
  const [taskRef, setTaskRef] = useState<string>();
  const counts = attentionCounts(detail);

  const openTask = (focus?: string) => setPanel({ focus });
  const reference = (taskId: string) => {
    setTaskRef(taskId);
    if (compact) setPanel(null);
  };

  const panelView = panel && (
    <TaskPanel detail={detail} focus={panel.focus} onReference={reference} onClose={() => setPanel(null)} />
  );

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: compact ? 12 : 20, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <Avatar name={s.name} avatar={s.avatar} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Label tone="fg" size="lg" bold lines={1}>{s.name}</Label>
          {detail.busy
            ? <Badge label={t("chat.working")} tone="accent" />
            : s.description && !compact ? <Label lines={1}>{s.description}</Label> : null}
        </View>
        <Button iconOnly={compact} icon="ListChecks" label={t("chat.tasks")} badge={counts.decide || undefined}
          onPress={() => (panel ? setPanel(null) : openTask())} />
        <Button kind="ghost" iconOnly icon="Settings" label={t("chat.settings")} onPress={() => go({ id: s.id, view: "settings" })} />
        {compact && <Button kind="ghost" iconOnly icon="Users" label={t("chat.switch")} onPress={() => go({})} />}
      </View>

      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ paddingHorizontal: compact ? 12 : 20, paddingTop: 8, gap: 8 }}>
            {(counts.decide > 0 || counts.results > 0) && (
              <Pressable accessibilityRole="button" accessibilityLabel={t("chat.viewAttention")} onPress={() => openTask()}
                style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 10, backgroundColor: c.surface1 }}>
                {counts.decide > 0 && <Badge label={t("chat.decide", { count: counts.decide })} tone="warning" />}
                {counts.results > 0 && <Badge label={t("chat.results", { count: counts.results })} tone="success" />}
                {counts.running > 0 && <Badge label={t("chat.running", { count: counts.running })} tone="muted" />}
                <View style={{ flex: 1 }} />
                <Icon name="ChevronRight" size={16} color={c.foregroundMuted} />
              </Pressable>
            )}
            {detail.agentId && <Approval agentId={detail.agentId} pending={detail.pendingApproval === true} />}
            {state.error && (
              <Notice text={t("chat.refreshFailed", { message: state.error })} action={<Button kind="ghost" label={t("common.retry")} onPress={state.refresh} />} />
            )}
            {state.live === "error" && !state.error && (
              <Notice tone="warning" text={t("chat.liveLost")} action={<Button kind="ghost" label={t("common.refresh")} onPress={state.refresh} />} />
            )}
          </View>
          <Messages state={state} detail={detail} onTask={openTask} />
          <View style={{ width: "100%", maxWidth: 860, alignSelf: "center" }}>
            <Composer detail={detail} taskId={taskRef} setTaskId={setTaskRef} onSent={state.refresh} />
          </View>
        </View>
        {panelView && !compact && (
          <View style={{ width: 380, borderLeftWidth: 1, borderLeftColor: c.border, backgroundColor: c.surface0 }}>{panelView}</View>
        )}
      </View>
      {panelView && compact && (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.surface0 }}>{panelView}</View>
      )}
    </View>
  );
}

// 秘书的底层会话默认隐藏，只在等原生审批时给出入口：服务端 pendingApproval 为准，
// 客户端状态里能查到该会话时也及时响应。
function Approval({ agentId, pending }: { agentId: string; pending: boolean }) {
  const { navigation } = useEnv();
  const { t } = useT();
  const waiting = useAgent(agentId, (a) => a.attentionReason === "permission");
  if (!(pending || waiting) || !navigation) return null;
  return (
    <Notice tone="warning" text={t("chat.approvalWaiting")}
      action={<Button label={t("chat.viewApproval")} onPress={() => navigation.openAgent({ agentId })} />} />
  );
}

type Row = { kind: "message"; message: Message } | { kind: "events"; items: Message[] };

function rows(messages: Message[]) {
  const out: Row[] = [];
  for (const message of messages) {
    const last = out.at(-1);
    if (message.role === "event" && last?.kind === "events") last.items.push(message);
    else if (message.role === "event") out.push({ kind: "events", items: [message] });
    else out.push({ kind: "message", message });
  }
  return out;
}

function Messages({ state, detail, onTask }: { state: DetailState; detail: Detail; onTask(id: string): void }) {
  const { compact, go } = useEnv();
  const { t } = useT();
  const ref = useRef<NativeScrollView>(null);
  const stick = useRef(true);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    stick.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 80;
  };
  const list = rows(state.messages);
  const empty = list.length === 0 && !detail.busy;

  return (
    <ScrollView
      ref={ref}
      style={{ flex: 1 }}
      onScroll={onScroll}
      scrollEventThrottle={100}
      onContentSizeChange={() => stick.current && ref.current?.scrollToEnd({ animated: false })}
      contentContainerStyle={{ padding: compact ? 12 : 20, alignItems: "center", flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
    >
      <View style={{ width: "100%", maxWidth: 820, gap: 14, flexGrow: 1 }}>
        {state.hasMore && (
          <View style={{ alignItems: "center", gap: 4 }}>
            <Button kind="ghost" label={t("chat.loadOlder")} busy={state.loadingOlder} onPress={state.loadOlder} />
            {state.olderError && <Label tone="danger">{state.olderError}</Label>}
          </View>
        )}
        {empty && (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 40 }}>
            <Label tone="fg" size="lg" bold>{t("chat.emptyTitle", { name: detail.secretary.name })}</Label>
            <Label>{t("chat.emptyHint")}</Label>
            {detail.secretary.projects.length === 0 && (
              <View style={{ alignItems: "center", gap: 6, marginTop: 8 }}>
                <Label>{t("chat.noProjects")}</Label>
                <Button icon="FolderPlus" label={t("chat.linkProjects")} onPress={() => go({ id: detail.secretary.id, view: "settings" })} />
              </View>
            )}
          </View>
        )}
        {list.map((row) =>
          row.kind === "events"
            ? <Events key={row.items[0].id} items={row.items} />
            : <Bubble key={row.message.id} message={row.message} detail={detail} onTask={onTask} />,
        )}
        {detail.busy && <Draft text={detail.draft} />}
      </View>
    </ScrollView>
  );
}

function Draft({ text }: { text?: string }) {
  const { theme } = useEnv();
  const { t } = useT();
  if (text) return <StreamedText text={text} phase="streaming" style={{ color: theme.colors.foreground, fontSize: fonts(theme).content }} />;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      <Label>{t("chat.thinking")}</Label>
    </View>
  );
}

// 连续的进展事件折叠成一行，避免正常运行时刷屏。
function Events({ items }: { items: Message[] }) {
  const { theme } = useEnv();
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  const last = items[items.length - 1];
  const shown = open ? items : [last];
  return (
    <View style={{ gap: 4 }}>
      {items.length > 1 && (
        <Pressable accessibilityRole="button" accessibilityLabel={open ? t("chat.hideUpdates") : t("chat.showUpdates", { count: items.length })} onPress={() => setOpen(!open)}
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Icon name={open ? "ChevronDown" : "ChevronRight"} size={12} color={theme.colors.foregroundMuted} />
          <Label>{open ? t("chat.hideUpdates") : t("chat.updates", { count: items.length })}</Label>
        </Pressable>
      )}
      {shown.map((e) => (
        <View key={e.id} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
          <Label>{formatTime(e.at, locale)}</Label>
          <View style={{ flex: 1 }}><Label>{e.text}</Label></View>
        </View>
      ))}
    </View>
  );
}

function Bubble({ message, detail, onTask }: { message: Message; detail: Detail; onTask(id: string): void }) {
  const { theme, compact } = useEnv();
  const { t, locale } = useT();
  const c = theme.colors;
  const tone = message.state ? messageTone[message.state] : null;
  const state = message.state && tone ? { label: t(`messageState.${message.state as "queued"}`), tone } : null;
  const task = message.taskId ? detail.tasks.find((t) => t.id === message.taskId) : undefined;
  const refs: ReactNode[] = [
    ...(message.projectIds ?? []).map((id) => (
      <Chip key={id} icon="Folder" label={`@${detail.secretary.projects.find((p) => p.id === id)?.name ?? id}`} />
    )),
    ...(message.taskId ? [<Chip key="task" icon="Hash" label={task?.title ?? t("chat.task")} onPress={() => onTask(message.taskId!)} />] : []),
    ...(message.attachments ?? []).map((a, i) => <Chip key={`a${i}`} icon="Paperclip" label={a.name} />),
  ];
  const meta = (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <Label>{formatTime(message.at, locale)}</Label>
      {state && <Badge label={state.label} tone={state.tone} />}
    </View>
  );

  if (message.role === "user") {
    return (
      <View style={{ alignItems: "flex-end", gap: 4 }}>
        <View style={{ maxWidth: compact ? "90%" : "75%", gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: c.surface2 }}>
          {message.text ? <Label tone="fg" size="base">{message.text}</Label> : null}
          {refs.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>{refs}</View>}
        </View>
        {meta}
      </View>
    );
  }
  if (message.role === "error") {
    return <Notice text={message.text} />;
  }
  return (
    <View style={{ gap: 4 }}>
      <Markdown>{message.text}</Markdown>
      {refs.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>{refs}</View>}
      {meta}
    </View>
  );
}
