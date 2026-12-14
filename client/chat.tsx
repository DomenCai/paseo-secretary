import { useAgent } from "@getpaseo/plugin/client";
import { Icon, Markdown, ScrollView, StreamedText } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator, Pressable, Text, View,
  type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView as NativeScrollView,
} from "react-native";
import type { Detail, Message, Task } from "../shared/secretary";
import { Composer } from "./composer";
import { useReadiness, type DetailState } from "./data";
import { useT } from "./messages";
import {
  formatTime, groupExecutionsByAgent, isPendingStage, messageTone,
  projectNames, singleLinePreview, stageTone, summarizeAttention, taskStage,
  type TaskFilter,
} from "./model";
import { ApprovalCard, ProposalCard, TaskPanel } from "./tasks";
import { alpha, Avatar, Badge, Button, Chip, fonts, Label, Notice, ReadinessBanner, StatusPill, toneColor, useEnv } from "./ui";

interface PanelState {
  filter: TaskFilter;
  taskId?: string;
}

export function Chat({ state, detail }: { state: DetailState; detail: Detail }) {
  if (detail.agentId) {
    return <ChatWithLiveAgent state={state} detail={detail} agentId={detail.agentId} />;
  }
  return <ChatBody state={state} detail={detail} liveSecretaryWaiting={false} />;
}

function ChatWithLiveAgent({ state, detail, agentId }: { state: DetailState; detail: Detail; agentId: string }) {
  const waiting = useAgent(agentId, (a) => a.attentionReason === "permission");
  return <ChatBody state={state} detail={detail} liveSecretaryWaiting={!!waiting} />;
}

function ChatBody({ state, detail, liveSecretaryWaiting }: { state: DetailState; detail: Detail; liveSecretaryWaiting: boolean }) {
  const { theme, compact, go, navigation } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const s = detail.secretary;

  // 默认不打开右栏。
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [taskRef, setTaskRef] = useState<string>();
  const [draftFill, setDraftFill] = useState<{ text: string; projectId?: string; seq: number }>();

  // 已有秘书为 Coding Agent 时自动检测代理工具就绪度；{} 静默不打扰，有 issue 时展示诊断与重新检测。
  const readiness = useReadiness(s.model.kind === "coding" ? s.model.provider : undefined);

  const summary = useMemo(
    () => summarizeAttention(detail, liveSecretaryWaiting),
    [detail, liveSecretaryWaiting],
  );
  const pendingProposals = useMemo(
    () => detail.proposals.filter((p) => p.state === "pending"),
    [detail.proposals],
  );

  const openFilter = (filter: TaskFilter) => {
    setPanel((prev) => (prev && !prev.taskId && prev.filter === filter ? null : { filter }));
  };
  const openTaskDetail = (taskId: string) => {
    setPanel((prev) => ({ filter: prev?.filter ?? "all", taskId }));
  };
  const handleReference = (taskId: string) => {
    setTaskRef(taskId);
    if (compact) setPanel(null);
  };
  const fillExample = (text: string, projectId?: string) => {
    setDraftFill((prev) => ({ text, projectId, seq: (prev?.seq ?? 0) + 1 }));
  };

  const hasPills = summary.running > 0 || summary.attention > 0 || summary.completed > 0;
  const statusPills = hasPills ? (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
      {summary.running > 0 && (
        <StatusPill
          tone="accent"
          dotPulse
          active={!!panel && !panel.taskId && panel.filter === "running"}
          label={t("chat.pillRunning", { count: summary.running })}
          onPress={() => openFilter("running")}
        />
      )}
      {summary.attention > 0 && (
        <StatusPill
          tone="warning"
          active={!!panel && !panel.taskId && panel.filter === "attention"}
          label={t("chat.pillAttention", { count: summary.attention })}
          onPress={() => openFilter("attention")}
        />
      )}
      {summary.completed > 0 && (
        <StatusPill
          tone="success"
          active={!!panel && !panel.taskId && panel.filter === "completed"}
          label={t("chat.pillCompleted", { count: summary.completed })}
          onPress={() => openFilter("completed")}
        />
      )}
    </View>
  ) : null;

  const panelView = panel && (
    <TaskPanel
      detail={detail}
      filter={panel.filter}
      onFilterChange={(filter) => setPanel({ filter })}
      selectedTaskId={panel.taskId}
      onSelectTask={(taskId) => setPanel((prev) => ({ filter: prev?.filter ?? "all", taskId }))}
      onReference={handleReference}
      onClose={() => setPanel(null)}
      liveSecretaryWaiting={liveSecretaryWaiting}
    />
  );

  const showReadinessIssue = s.model.kind === "coding" && !!readiness.data?.issue;
  const hasTopNotices = showReadinessIssue || !!state.error || (state.live === "error" && !state.error);
  const hasInteractiveTray = summary.approvals.length > 0 || summary.fallbackSecretaryApproval || pendingProposals.length > 0;

  return (
    <View style={{ flex: 1 }}>
      {/* 顶栏：秘书名 + 轻巧状态胶囊（零项隐藏）+ 全部任务 + 设置 */}
      <View style={{
        paddingHorizontal: compact ? 12 : 20,
        paddingVertical: 10,
        gap: 8,
        borderBottomWidth: 1,
        borderBottomColor: alpha(c.border, 0.55),
        backgroundColor: c.surface0,
      }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Avatar name={s.name} avatar={s.avatar} size={32} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Label tone="fg" size="lg" bold lines={1}>{s.name}</Label>
          </View>
          {!compact && statusPills}
          <Button
            size="sm"
            kind={panel && !panel.taskId && panel.filter === "all" ? "soft" : "ghost"}
            icon="ListChecks"
            iconOnly={compact}
            label={t("chat.allTasks")}
            onPress={() => openFilter("all")}
          />
          <Button
            size="sm"
            kind="ghost"
            iconOnly
            icon="Settings"
            label={t("chat.settings")}
            onPress={() => go({ id: s.id, view: "settings" })}
          />
          {compact && (
            <Button
              size="sm"
              kind="ghost"
              iconOnly
              icon="Users"
              label={t("chat.switch")}
              onPress={() => go({})}
            />
          )}
        </View>
        {compact && statusPills}
      </View>

      <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {/* 仅在有真实异常或工具未就绪时展示诊断横幅 */}
          {hasTopNotices && (
            <View style={{ width: "100%", maxWidth: 840, alignSelf: "center", paddingHorizontal: compact ? 12 : 20, paddingTop: 10, gap: 8 }}>
              {showReadinessIssue && s.model.kind === "coding" && (
                <ReadinessBanner
                  provider={s.model.provider}
                  readiness={readiness.data}
                  loading={readiness.loading}
                  onRecheck={readiness.recheck}
                />
              )}
              {state.error && (
                <Notice
                  text={t("chat.refreshFailed", { message: state.error })}
                  action={<Button size="sm" kind="ghost" label={t("common.retry")} onPress={state.refresh} />}
                />
              )}
              {state.live === "error" && !state.error && (
                <Notice
                  tone="warning"
                  text={t("chat.liveLost")}
                  action={<Button size="sm" kind="ghost" label={t("common.refresh")} onPress={state.refresh} />}
                />
              )}
            </View>
          )}

          <Messages
            state={state}
            detail={detail}
            onOpenTask={openTaskDetail}
            onFillExample={fillExample}
          />

          {/* 主界面直接响应：真实审批请求 & 待确认配置提议，紧贴输入框上方一眼可见 */}
          {hasInteractiveTray && (
            <View style={{ width: "100%", maxWidth: 840, alignSelf: "center", maxHeight: compact ? 220 : 280 }}>
              <ScrollView
                style={{ flexGrow: 0 }}
                contentContainerStyle={{ paddingHorizontal: compact ? 12 : 20, paddingTop: 6, paddingBottom: 2, gap: 8 }}
                keyboardShouldPersistTaps="handled"
              >
                {summary.approvals.map((item) => (
                  <ApprovalCard
                    key={`${item.agentId}-${item.requestId}`}
                    approval={item}
                    secretaryId={s.id}
                    taskTitle={item.taskId ? detail.tasks.find((x) => x.id === item.taskId)?.title : undefined}
                    onOpenTask={openTaskDetail}
                  />
                ))}
                {summary.fallbackSecretaryApproval && detail.agentId && (
                  <Notice
                    tone="warning"
                    text={t("chat.approvalWaiting")}
                    action={navigation ? (
                      <Button size="sm" kind="soft" icon="ExternalLink" label={t("chat.viewApproval")} onPress={() => navigation.openAgent({ agentId: detail.agentId! })} />
                    ) : undefined}
                  />
                )}
                {pendingProposals.map((p) => (
                  <ProposalCard key={p.id} proposal={p} secretaryId={s.id} revision={s.revision} />
                ))}
              </ScrollView>
            </View>
          )}

          <View style={{ width: "100%", maxWidth: 840, alignSelf: "center" }}>
            <Composer
              detail={detail}
              taskId={taskRef}
              setTaskId={setTaskRef}
              draftFill={draftFill}
              onSent={state.refresh}
            />
          </View>
        </View>

        {panelView && !compact && (
          <View style={{
            width: 400,
            borderLeftWidth: 1,
            borderLeftColor: alpha(c.border, 0.55),
            backgroundColor: c.surface0,
          }}>
            {panelView}
          </View>
        )}
      </View>

      {/* 移动端全屏覆盖 */}
      {panelView && compact && (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.surface0 }}>
          {panelView}
        </View>
      )}
    </View>
  );
}

type TimelineItem =
  | { kind: "message"; message: Message }
  | { kind: "task"; task: Task };

// 主对话彻底隐藏 role === "event"；按 task.requestId 对应 user.id 插入每张动态任务行。
function buildTimeline(messages: Message[], tasks: Task[]): TimelineItem[] {
  const visible = messages.filter((m) => m.role !== "event");
  const byRequest = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.requestId) continue;
    const list = byRequest.get(task.requestId);
    if (list) list.push(task);
    else byRequest.set(task.requestId, [task]);
  }
  for (const list of byRequest.values()) {
    list.sort((a, b) => a.updatedAt - b.updatedAt);
  }

  const out: TimelineItem[] = [];
  let pendingTasks: Task[] = [];

  const flushTasks = () => {
    if (!pendingTasks.length) return;
    for (const task of pendingTasks) out.push({ kind: "task", task });
    pendingTasks = [];
  };

  for (const message of visible) {
    if (message.role === "user") {
      flushTasks();
      out.push({ kind: "message", message });
      const linked = byRequest.get(message.id);
      if (linked?.length) pendingTasks = [...linked];
    } else {
      out.push({ kind: "message", message });
    }
  }
  flushTasks();
  return out;
}

function Messages({
  state, detail, onOpenTask, onFillExample,
}: {
  state: DetailState;
  detail: Detail;
  onOpenTask(id: string): void;
  onFillExample(text: string, projectId?: string): void;
}) {
  const { compact } = useEnv();
  const { t } = useT();
  const ref = useRef<NativeScrollView>(null);
  const stick = useRef(true);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    stick.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 80;
  };

  const timeline = useMemo(() => buildTimeline(state.messages, detail.tasks), [state.messages, detail.tasks]);
  const renderedTaskIds = useMemo(
    () => new Set(timeline.filter((i): i is { kind: "task"; task: Task } => i.kind === "task").map((i) => i.task.id)),
    [timeline],
  );
  const empty = timeline.length === 0 && !detail.busy;

  return (
    <ScrollView
      ref={ref}
      style={{ flex: 1 }}
      onScroll={onScroll}
      scrollEventThrottle={100}
      onContentSizeChange={() => stick.current && ref.current?.scrollToEnd({ animated: false })}
      contentContainerStyle={{ paddingHorizontal: compact ? 14 : 24, paddingVertical: compact ? 14 : 22, alignItems: "center", flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
    >
      <View style={{ width: "100%", maxWidth: 800, gap: 16, flexGrow: 1 }}>
        {state.hasMore && (
          <View style={{ alignItems: "center", gap: 4 }}>
            <Button size="sm" kind="ghost" label={t("chat.loadOlder")} busy={state.loadingOlder} onPress={state.loadOlder} />
            {state.olderError && <Label tone="danger">{state.olderError}</Label>}
          </View>
        )}

        {empty && <EmptyChat detail={detail} onFillExample={onFillExample} />}

        {timeline.map((item) =>
          item.kind === "task" ? (
            <InlineTaskRow
              key={`task-${item.task.id}`}
              task={item.task}
              detail={detail}
              onPress={() => onOpenTask(item.task.id)}
            />
          ) : (
            <MessageBubble
              key={item.message.id}
              message={item.message}
              detail={detail}
              renderedTaskIds={renderedTaskIds}
              onOpenTask={onOpenTask}
            />
          ),
        )}

        {detail.busy && <Draft text={detail.draft} />}
      </View>
    </ScrollView>
  );
}

// 聊天空态：简洁欢迎语 + 可点击填入输入框的实用示例。
function EmptyChat({
  detail, onFillExample,
}: {
  detail: Detail;
  onFillExample(text: string, projectId?: string): void;
}) {
  const { theme, go } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const fs = fonts(theme);
  const s = detail.secretary;
  const firstProject = s.projects[0];

  const examples: { text: string; projectId?: string }[] = firstProject
    ? [
        { text: t("chat.exampleProject1", { project: firstProject.name }), projectId: firstProject.id },
        { text: t("chat.exampleProject2", { project: firstProject.name }), projectId: firstProject.id },
        { text: t("chat.exampleProject3", { project: firstProject.name }), projectId: firstProject.id },
      ]
    : [
        { text: t("chat.exampleGeneral1") },
        { text: t("chat.exampleGeneral2") },
        { text: t("chat.exampleGeneral3") },
      ];

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 20, paddingVertical: 32 }}>
      <View style={{ alignItems: "center", gap: 10, maxWidth: 520 }}>
        <Avatar name={s.name} avatar={s.avatar} size={46} />
        <Label tone="fg" size="xl" bold>{t("chat.emptyTitle", { name: s.name })}</Label>
        <Text style={{ color: c.foregroundMuted, fontSize: fs.base, lineHeight: Math.round(fs.base * 1.5), textAlign: "center" }}>
          {t("chat.emptyHint")}
        </Text>
      </View>

      <View style={{ width: "100%", maxWidth: 540, gap: 8 }}>
        <Label size="xs" bold>{t("chat.examplesTitle")}</Label>
        {examples.map((ex, idx) => (
          <Pressable
            key={idx}
            accessibilityRole="button"
            accessibilityLabel={ex.text}
            onPress={() => onFillExample(ex.text, ex.projectId)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 14,
              paddingVertical: 11,
              borderRadius: 12,
              backgroundColor: c.surface1,
            }}
          >
            <Icon name="Sparkles" size={14} color={c.accent} />
            <Text style={{ flex: 1, color: c.foreground, fontSize: fs.sm, lineHeight: Math.round(fs.sm * 1.45) }}>
              {ex.text}
            </Text>
            <Icon name="ArrowUpRight" size={14} color={c.foregroundMuted} />
          </Pressable>
        ))}
      </View>

      {s.projects.length === 0 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
          <Label size="sm">{t("chat.noProjects")}</Label>
          <Button size="sm" kind="soft" icon="FolderPlus" label={t("chat.linkProjects")} onPress={() => go({ id: s.id, view: "settings" })} />
        </View>
      )}
    </View>
  );
}

// 主对话中的动态任务行：每个委派任务一张可点击卡片，实时展示状态、项目、参与者、轮次与进度。
function InlineTaskRow({ task, detail, onPress }: { task: Task; detail: Detail; onPress(): void }) {
  const { theme } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const fs = fonts(theme);

  const hasApproval = (detail.approvals ?? []).some((a) => a.taskId === task.id);
  const stage = hasApproval ? "approval" : taskStage(task);
  const tone = stageTone[stage];
  const color = toneColor(theme, tone);
  const pNames = projectNames(task.projectIds, detail.secretary.projects, t("common.otherProject"));
  const agents = groupExecutionsByAgent(task.executions);
  const pending = isPendingStage(stage);

  // 提炼最值得用户读的一行动态进度或结果摘要。
  const runningAgents = agents.filter((a) => a.phase === "running");
  const uniqueProviders = [...new Set(agents.map((a) => a.provider))];
  const participantSummary = agents.length > 0
    ? agents.length <= 2 && uniqueProviders.length === agents.length
      ? uniqueProviders.join(" · ")
      : t("chat.participants", { count: agents.length })
    : "";
  const preview = task.attention
    || (task.result ? singleLinePreview(task.result, 120) : "")
    || (runningAgents.length > 0
      ? runningAgents.map((a) => `${a.provider}/${a.model}`).join(" · ")
      : task.history.at(-1)?.text ? singleLinePreview(task.history.at(-1)!.text, 120) : "");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("chat.openTaskDetail", { title: task.title })}
      onPress={onPress}
      style={{
        gap: 6,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 12,
        backgroundColor: pending ? alpha(color, 0.07) : c.surface1,
        borderLeftWidth: 3,
        borderLeftColor: color,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: c.foreground, fontSize: fs.base, fontWeight: "600" }}>
          {task.title}
        </Text>
        <Badge label={t(`taskStage.${stage}`)} tone={tone} />
        <Icon name="ChevronRight" size={14} color={c.foregroundMuted} />
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        {pNames.length > 0 && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="Folder" size={12} color={c.foregroundMuted} />
            <Label size="xs" lines={1}>{pNames.join(t("common.listSeparator"))}</Label>
          </View>
        )}
        {participantSummary ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="Bot" size={12} color={c.foregroundMuted} />
            <Label size="xs" lines={1}>{participantSummary}</Label>
          </View>
        ) : null}
        {!!task.rounds && task.rounds > 0 && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="MessagesSquare" size={12} color={c.foregroundMuted} />
            <Label size="xs">{t("chat.rounds", { count: task.rounds })}</Label>
          </View>
        )}
      </View>

      {preview ? (
        <Text
          numberOfLines={2}
          style={{
            color: task.attention ? c.statusWarning : c.foregroundMuted,
            fontSize: fs.sm,
            lineHeight: Math.round(fs.sm * 1.45),
          }}
        >
          {preview}
        </Text>
      ) : null}
    </Pressable>
  );
}

function Draft({ text }: { text?: string }) {
  const { theme } = useEnv();
  const { t } = useT();
  const fs = fonts(theme);
  if (text) {
    return (
      <StreamedText
        text={text}
        phase="streaming"
        style={{ color: theme.colors.foreground, fontSize: fs.content, lineHeight: Math.round(fs.content * 1.55) }}
      />
    );
  }
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}>
      <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      <Label size="sm">{t("chat.thinking")}</Label>
    </View>
  );
}

function MessageBubble({
  message, detail, renderedTaskIds, onOpenTask,
}: {
  message: Message;
  detail: Detail;
  renderedTaskIds: Set<string>;
  onOpenTask(id: string): void;
}) {
  const { theme, compact } = useEnv();
  const { t, locale } = useT();
  const c = theme.colors;
  const fs = fonts(theme);

  // 不展示 "sent" 或重复的 "running"，仅保留异常/排队/已停止等有效状态。
  const tone = message.state ? messageTone[message.state] : null;
  const stateBadge = message.state && tone
    ? { label: t(`messageState.${message.state as "queued"}`), tone }
    : null;

  const task = message.taskId ? detail.tasks.find((item) => item.id === message.taskId) : undefined;
  const pNames = projectNames(message.projectIds ?? [], detail.secretary.projects, t("common.otherProject"));

  const showTaskChip = !!message.taskId && (message.role === "user" || !renderedTaskIds.has(message.taskId));
  const refs: ReactNode[] = [
    ...pNames.map((name, i) => <Chip key={`p-${i}`} icon="Folder" label={`@${name}`} />),
    ...(showTaskChip ? [
      <Chip key="task" icon="Hash" label={task?.title ?? t("chat.task")} onPress={() => onOpenTask(message.taskId!)} />,
    ] : []),
    ...(message.attachments ?? []).map((a, i) => <Chip key={`a-${i}`} icon="Paperclip" label={a.name} />),
  ];

  if (message.role === "user") {
    return (
      <View style={{ alignItems: "flex-end", gap: 4 }}>
        <View style={{
          maxWidth: compact ? "88%" : "72%",
          gap: 8,
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderRadius: 16,
          borderBottomRightRadius: 4,
          backgroundColor: c.surface2,
        }}>
          {message.text ? (
            <Text style={{ color: c.foreground, fontSize: fs.content, lineHeight: Math.round(fs.content * 1.5) }}>
              {message.text}
            </Text>
          ) : null}
          {refs.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>{refs}</View>}
        </View>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", paddingHorizontal: 4 }}>
          {stateBadge && <Badge label={stateBadge.label} tone={stateBadge.tone} subtle />}
          <Label size="xs">{formatTime(message.at, locale)}</Label>
        </View>
      </View>
    );
  }

  if (message.role === "error") {
    return <Notice text={message.text} />;
  }

  return (
    <View style={{ width: "100%", gap: 6 }}>
      <View style={{ width: "100%" }}>
        <Markdown>{message.text}</Markdown>
      </View>
      {refs.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>{refs}</View>}
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Label size="xs">{formatTime(message.at, locale)}</Label>
      </View>
    </View>
  );
}
