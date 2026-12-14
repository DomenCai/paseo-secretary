import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { rpc, type Approval, type Detail, type Proposal, type Task, type TaskAction } from "../shared/secretary";
import { useCall } from "./data";
import { useT } from "./messages";
import {
  describeChanges, errorText, formatTime, groupExecutionsByAgent,
  isPendingStage, isRunningStage, phaseTone, projectNames, roleLabel,
  singleLinePreview, stageTone, summarizeAttention, taskStage,
  type AgentGroup, type TaskFilter,
} from "./model";
import { alpha, Badge, Button, Card, Collapsible, ExpandableMarkdown, fonts, Input, Label, Notice, toneColor, useEnv } from "./ui";

function useAction<T extends unknown[]>(run: (...args: T) => Promise<unknown>) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const { t } = useT();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const lock = useRef(false);
  async function act(key: string, ...args: T) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(key);
    setError(undefined);
    try {
      await run(...args);
      return true;
    } catch (e) {
      if (alive.current) setError(errorText(e, t));
      return false;
    } finally {
      lock.current = false;
      if (alive.current) setBusy(undefined);
    }
  }
  return { busy, error, act };
}

// 权限审批卡片：支持在主界面与任务面板直接允许/拒绝，或 canRespond=false 时引导打开对应原生会话。
export function ApprovalCard({
  approval, secretaryId, taskTitle, onOpenTask,
}: {
  approval: Approval;
  secretaryId: string;
  taskTitle?: string;
  onOpenTask?(taskId: string): void;
}) {
  const { navigation, theme } = useEnv();
  const { t } = useT();
  const approve = useCall(rpc.approve);
  const { busy, error, act } = useAction((decision: "allow" | "deny") =>
    approve({
      secretaryId,
      agentId: approval.agentId,
      ...(approval.taskId ? { taskId: approval.taskId } : {}),
      requestId: approval.requestId,
      decision,
    }));

  const sourceLabel = taskTitle ?? t("approval.secretary");

  return (
    <Card tone="warning" style={{ gap: 8, padding: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name="ShieldAlert" size={15} color={theme.colors.statusWarning} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Label tone="fg" size="base" bold>{approval.title}</Label>
        </View>
        {approval.taskId && onOpenTask ? (
          <Pressable accessibilityRole="button" accessibilityLabel={sourceLabel} onPress={() => onOpenTask(approval.taskId!)}>
            <Label tone="accent" size="xs" medium lines={1}>{sourceLabel}</Label>
          </Pressable>
        ) : (
          <Label size="xs" lines={1}>{sourceLabel}</Label>
        )}
      </View>

      {approval.description ? (
        <View style={{ width: "100%" }}>
          <Label tone="fg" size="sm">{approval.description}</Label>
        </View>
      ) : null}

      {!approval.canRespond && <Label>{t("approval.cannotRespondHint")}</Label>}
      {error && <Label tone="danger">{t("approval.failed", { message: error })}</Label>}

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {approval.canRespond ? (
          <>
            <Button
              size="sm"
              kind="primary"
              icon="Check"
              label={t("approval.allow")}
              busy={busy === "allow"}
              disabled={!!busy}
              onPress={() => act("allow", "allow")}
            />
            <Button
              size="sm"
              kind="danger"
              icon="X"
              label={t("approval.deny")}
              busy={busy === "deny"}
              disabled={!!busy}
              onPress={() => act("deny", "deny")}
            />
          </>
        ) : navigation ? (
          <Button
            size="sm"
            kind="soft"
            icon="ExternalLink"
            label={t("approval.openSession")}
            onPress={() => navigation.openAgent({ agentId: approval.agentId })}
          />
        ) : null}
      </View>
    </Card>
  );
}

export function ProposalCard({ proposal, secretaryId, revision }: { proposal: Proposal; secretaryId: string; revision: number }) {
  const decide = useCall(rpc.decide);
  const { t, locale } = useT();
  const { busy, error, act } = useAction((action: "accept" | "reject" | "undo") =>
    decide({ secretaryId, proposalId: proposal.id, action }));
  const changes = describeChanges(proposal.changes, t, locale);
  const blocked = "model" in proposal.changes
    ? t("proposal.blockedModel")
    : proposal.revision !== revision
      ? t("proposal.blockedRevision")
      : "";

  return (
    <Card tone={proposal.state === "pending" ? "warning" : undefined} style={{ gap: 8, padding: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Label tone="fg" size="base" bold>{proposal.summary}</Label>
        </View>
        <Badge
          label={t(`proposal.${proposal.state}`)}
          tone={proposal.state === "pending" ? "warning" : proposal.state === "accepted" ? "success" : "muted"}
        />
      </View>
      <View style={{ gap: 3 }}>
        {changes.map((change) => (
          <Label key={change.key} tone="fg" size="sm">{t("proposal.change", { label: change.label, value: change.text })}</Label>
        ))}
      </View>
      {error && <Label tone="danger">{t("task.actionFailed", { message: error })}</Label>}
      {proposal.state === "pending" && blocked && <Label tone="warning">{blocked}</Label>}
      {proposal.state === "pending" && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            size="sm"
            kind="primary"
            icon="Check"
            label={t("proposal.accept")}
            busy={busy === "accept"}
            disabled={!!busy || !!blocked}
            onPress={() => act("accept", "accept")}
          />
          <Button
            size="sm"
            icon="X"
            label={t("proposal.reject")}
            busy={busy === "reject"}
            disabled={!!busy}
            onPress={() => act("reject", "reject")}
          />
        </View>
      )}
      {proposal.state === "accepted" && (
        proposal.revision === revision ? (
          <View style={{ flexDirection: "row" }}>
            <Button size="sm" icon="Undo2" label={t("proposal.undo")} busy={busy === "undo"} onPress={() => act("undo", "undo")} />
          </View>
        ) : (
          <Label>{t("proposal.undoBlocked")}</Label>
        )
      )}
    </Card>
  );
}

// 右侧任务面板：任务列表 → 详情 → 返回。移动端由外层全屏覆盖。
export function TaskPanel({
  detail, filter, onFilterChange, selectedTaskId, onSelectTask, onReference, onClose, liveSecretaryWaiting,
}: {
  detail: Detail;
  filter: TaskFilter;
  onFilterChange(filter: TaskFilter): void;
  selectedTaskId?: string;
  onSelectTask(id: string | undefined): void;
  onReference(taskId: string): void;
  onClose(): void;
  liveSecretaryWaiting?: boolean;
}) {
  const selectedTask = selectedTaskId ? detail.tasks.find((t) => t.id === selectedTaskId) : undefined;
  if (selectedTask) {
    return (
      <TaskDetailView
        task={selectedTask}
        detail={detail}
        onBack={() => onSelectTask(undefined)}
        onReference={onReference}
        onClose={onClose}
      />
    );
  }
  return (
    <TaskListView
      detail={detail}
      filter={filter}
      onFilterChange={onFilterChange}
      onSelectTask={(id) => onSelectTask(id)}
      onClose={onClose}
      liveSecretaryWaiting={liveSecretaryWaiting}
    />
  );
}

function TaskListView({
  detail, filter, onFilterChange, onSelectTask, onClose, liveSecretaryWaiting,
}: {
  detail: Detail;
  filter: TaskFilter;
  onFilterChange(filter: TaskFilter): void;
  onSelectTask(id: string): void;
  onClose(): void;
  liveSecretaryWaiting?: boolean;
}) {
  const { compact, theme, navigation } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const fs = fonts(theme);
  const summary = summarizeAttention(detail, liveSecretaryWaiting);
  const approvalTaskIds = new Set(summary.approvals.map((a) => a.taskId).filter((id): id is string => !!id));
  const pendingProposals = detail.proposals.filter((p) => p.state === "pending");
  const pastProposals = detail.proposals.filter((p) => p.state !== "pending").reverse();

  const activeTasks = detail.tasks.filter((item) => !item.archivedAt);
  const archivedTasks = detail.tasks.filter((item) => !!item.archivedAt).sort((a, b) => b.updatedAt - a.updatedAt);

  const priorityOf = (item: Task) => {
    const stage = taskStage(item);
    if (isPendingStage(stage) || approvalTaskIds.has(item.id)) return 0;
    if (isRunningStage(stage)) return 1;
    if (stage === "completed" && item.unread) return 2;
    if (stage === "completed") return 3;
    return 4;
  };

  const filteredTasks = activeTasks
    .filter((item) => {
      const stage = taskStage(item);
      if (filter === "running") return isRunningStage(stage);
      if (filter === "attention") return isPendingStage(stage) || approvalTaskIds.has(item.id);
      if (filter === "completed") return stage === "completed";
      return true;
    })
    .sort((a, b) => priorityOf(a) - priorityOf(b) || b.updatedAt - a.updatedAt);

  const showAttentionExtras = filter === "all" || filter === "attention";
  const filters: { id: TaskFilter; label: string; count?: number }[] = [
    { id: "all", label: t("panel.filterAll"), count: activeTasks.length || undefined },
    { id: "running", label: t("panel.filterRunning"), count: summary.running || undefined },
    { id: "attention", label: t("panel.filterAttention"), count: summary.attention || undefined },
    { id: "completed", label: t("panel.filterCompleted"), count: summary.completed || undefined },
  ];

  const emptyKey = {
    all: "panel.emptyAll",
    running: "panel.emptyRunning",
    attention: "panel.emptyAttention",
    completed: "panel.emptyCompleted",
  }[filter] as "panel.emptyAll";

  const hasContent =
    filteredTasks.length > 0
    || (showAttentionExtras && (summary.approvals.length > 0 || summary.fallbackSecretaryApproval || pendingProposals.length > 0));

  return (
    <View style={{ flex: 1 }}>
      <View style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 8,
        borderBottomWidth: 1,
        borderBottomColor: alpha(c.border, 0.55),
      }}>
        <View style={{ flex: 1 }}>
          <Label tone="fg" size="lg" bold>{t("panel.title")}</Label>
        </View>
        <Button kind="ghost" size="sm" iconOnly icon={compact ? "X" : "PanelRightClose"} label={t("panel.close")} onPress={onClose} />
      </View>

      {/* 轻巧筛选栏 */}
      <View style={{
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 6,
        paddingHorizontal: 16,
        paddingVertical: 10,
      }}>
        {filters.map((item) => {
          const on = filter === item.id;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: on }}
              onPress={() => onFilterChange(item.id)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 10,
                height: 28,
                borderRadius: 14,
                backgroundColor: on ? c.surface2 : "transparent",
              }}
            >
              <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: fs.sm, fontWeight: on ? "600" : "500" }}>
                {item.label}
              </Text>
              {item.count !== undefined && (
                <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: fs.xs, opacity: 0.85 }}>
                  {item.count}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}>
        {showAttentionExtras && summary.approvals.map((item) => (
          <ApprovalCard
            key={`${item.agentId}-${item.requestId}`}
            approval={item}
            secretaryId={detail.secretary.id}
            taskTitle={item.taskId ? detail.tasks.find((x) => x.id === item.taskId)?.title : undefined}
            onOpenTask={onSelectTask}
          />
        ))}

        {showAttentionExtras && summary.fallbackSecretaryApproval && detail.agentId && (
          <Notice
            tone="warning"
            text={t("chat.approvalWaiting")}
            action={navigation ? (
              <Button size="sm" kind="soft" icon="ExternalLink" label={t("chat.viewApproval")} onPress={() => navigation.openAgent({ agentId: detail.agentId! })} />
            ) : undefined}
          />
        )}

        {showAttentionExtras && pendingProposals.map((p) => (
          <ProposalCard key={p.id} proposal={p} secretaryId={detail.secretary.id} revision={detail.secretary.revision} />
        ))}

        {!hasContent && (
          <View style={{ paddingVertical: 28, alignItems: "center" }}>
            <Label>{t(emptyKey)}</Label>
          </View>
        )}

        {filteredTasks.map((item) => (
          <TaskListRow
            key={item.id}
            task={item}
            detail={detail}
            hasApproval={approvalTaskIds.has(item.id)}
            onPress={() => onSelectTask(item.id)}
          />
        ))}

        {filter === "all" && pastProposals.length > 0 && (
          <View style={{ paddingTop: 8 }}>
            <Collapsible title={t("panel.changeLog")} count={pastProposals.length} initiallyOpen={false}>
              {pastProposals.map((p) => (
                <ProposalCard key={p.id} proposal={p} secretaryId={detail.secretary.id} revision={detail.secretary.revision} />
              ))}
            </Collapsible>
          </View>
        )}

        {filter === "all" && archivedTasks.length > 0 && (
          <View style={{ paddingTop: 4 }}>
            <Collapsible title={t("panel.archived")} count={archivedTasks.length} initiallyOpen={false}>
              {archivedTasks.map((item) => (
                <TaskListRow key={item.id} task={item} detail={detail} onPress={() => onSelectTask(item.id)} />
              ))}
            </Collapsible>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function TaskListRow({
  task, detail, hasApproval, onPress,
}: {
  task: Task;
  detail: Detail;
  hasApproval?: boolean;
  onPress(): void;
}) {
  const { theme } = useEnv();
  const { t, locale } = useT();
  const c = theme.colors;
  const fs = fonts(theme);
  const stage = hasApproval ? "approval" : taskStage(task);
  const tone = stageTone[stage];
  const color = toneColor(theme, tone);
  const pNames = projectNames(task.projectIds, detail.secretary.projects, t("common.otherProject"));
  const agents = groupExecutionsByAgent(task.executions);
  const summaryText = task.attention
    || (task.result ? singleLinePreview(task.result, 110) : "")
    || (task.history.at(-1)?.text ? singleLinePreview(task.history.at(-1)!.text, 110) : "");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={task.title}
      onPress={onPress}
      style={{
        gap: 6,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 12,
        backgroundColor: c.surface1,
        ...(isPendingStage(stage) ? { borderLeftWidth: 3, borderLeftColor: color } : {}),
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
        <Text numberOfLines={1} style={{ flex: 1, color: c.foreground, fontSize: fs.base, fontWeight: "600" }}>
          {task.title}
        </Text>
        {task.unread && <Badge label={t("task.new")} tone="success" />}
        <Icon name="ChevronRight" size={14} color={c.foregroundMuted} />
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingLeft: 15 }}>
        <Label tone={tone} size="xs" medium>{t(`taskStage.${stage}`)}</Label>
        {pNames.length > 0 && <Label size="xs" lines={1}>{pNames.join(t("common.listSeparator"))}</Label>}
        {agents.length > 0 && <Label size="xs">{t("chat.participants", { count: agents.length })}</Label>}
        {!!task.rounds && task.rounds > 0 && <Label size="xs">{t("chat.rounds", { count: task.rounds })}</Label>}
        <Label size="xs">{formatTime(task.updatedAt, locale)}</Label>
      </View>

      {summaryText ? (
        <Text
          numberOfLines={2}
          style={{
            paddingLeft: 15,
            color: task.attention ? c.statusWarning : c.foregroundMuted,
            fontSize: fs.sm,
            lineHeight: Math.round(fs.sm * 1.45),
          }}
        >
          {summaryText}
        </Text>
      ) : null}
    </Pressable>
  );
}

// 任务详情视图：优先结果和当前进度，按 agentId 合并多轮，低频信息与原始记录收起。
function TaskDetailView({
  task, detail, onBack, onReference, onClose,
}: {
  task: Task;
  detail: Detail;
  onBack(): void;
  onReference(taskId: string): void;
  onClose(): void;
}) {
  const { compact, theme, navigation } = useEnv();
  const { t, locale } = useT();
  const c = theme.colors;
  const send = useCall(rpc.task);
  const { busy, error, act } = useAction((action: TaskAction["action"], text?: string) =>
    send({ secretaryId: detail.secretary.id, taskId: task.id, action, ...(text ? { text } : {}) }));

  const [note, setNote] = useState("");
  const readSent = useRef(false);

  // 打开详情即标记已读，失败不反复重试。
  useEffect(() => {
    readSent.current = false;
  }, [task.id]);

  useEffect(() => {
    if (task.unread && !readSent.current) {
      readSent.current = true;
      act("read", "read");
    }
  }, [task.id, task.unread]);

  const taskApprovals = (detail.approvals ?? []).filter((a) => a.taskId === task.id);
  const stage = taskApprovals.length > 0 ? "approval" : taskStage(task);
  const tone = stageTone[stage];
  const pNames = projectNames(task.projectIds, detail.secretary.projects, t("common.otherProject"));
  const agents = groupExecutionsByAgent(task.executions);

  const running = task.status === "dispatching" || task.status === "running" || task.status === "stopping";
  const ended = task.status === "completed" || task.status === "cancelled" || !!task.archivedAt;
  const canStop = task.status !== "stopping" && !ended;
  const canArchive = !task.archivedAt && (task.status === "completed" || task.status === "cancelled");
  const machine = task.evidence.filter((e) => isMachineEvidence(task, e));
  const human = task.evidence.filter((e) => !isMachineEvidence(task, e));

  return (
    <View style={{ flex: 1 }}>
      {/* 详情顶部导航：返回列表 + 关闭 */}
      <View style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 6,
        borderBottomWidth: 1,
        borderBottomColor: alpha(c.border, 0.55),
      }}>
        <Button kind="ghost" size="sm" icon="ArrowLeft" label={t("common.back")} onPress={onBack} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Label tone="fg" size="base" bold lines={1}>{t("panel.detailTitle")}</Label>
        </View>
        <Button kind="ghost" size="sm" iconOnly icon={compact ? "X" : "PanelRightClose"} label={t("panel.close")} onPress={onClose} />
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
        {/* 标题与核心元信息 */}
        <View style={{ gap: 8 }}>
          <Label tone="fg" size="lg" bold>{task.title}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Badge label={t(`taskStage.${stage}`)} tone={tone} />
            {task.delivery !== "received" && (
              <Label tone={task.delivery === "unknown" ? "warning" : "muted"} size="xs">{t(`delivery.${task.delivery}`)}</Label>
            )}
            {pNames.length > 0 && <Label size="xs">{pNames.join(t("common.listSeparator"))}</Label>}
            {!!task.rounds && task.rounds > 0 && <Label size="xs">{t("chat.rounds", { count: task.rounds })}</Label>}
            <Label size="xs">{formatTime(task.updatedAt, locale)}</Label>
          </View>
        </View>

        {/* 本任务待审批卡片：可直接响应 */}
        {taskApprovals.map((item) => (
          <ApprovalCard key={`${item.agentId}-${item.requestId}`} approval={item} secretaryId={detail.secretary.id} />
        ))}

        {/* 异常或待决定提醒 */}
        {task.attention && <Notice tone={stage === "failed" ? "danger" : "warning"} text={task.attention} />}

        {/* 核心操作：补充回主输入框 + 停止 / 核对 */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            size="sm"
            kind="primary"
            icon="MessageSquarePlus"
            label={t("task.reference")}
            onPress={() => onReference(task.id)}
          />
          {navigation && task.workspaceId && (
            <Button
              size="sm"
              kind="default"
              icon="FolderOpen"
              label={t("task.openWorkspace")}
              onPress={() => navigation.openWorkspace({ workspaceId: task.workspaceId! })}
            />
          )}
          {needsCheck(task) && (
            <Button
              size="sm"
              icon="RefreshCw"
              label={t("task.reconcile")}
              busy={busy === "reconcile"}
              disabled={!!busy}
              onPress={() => act("reconcile", "reconcile")}
            />
          )}
          {canArchive && (
            <Button
              size="sm"
              kind="ghost"
              icon="Archive"
              label={t("task.archive")}
              busy={busy === "archive"}
              disabled={!!busy}
              onPress={() => act("archive", "archive")}
            />
          )}
          {canStop && (
            <Button
              size="sm"
              kind="danger"
              icon="Square"
              label={t(running ? "task.stop" : "task.cancel")}
              busy={busy === "stop"}
              disabled={!!busy}
              onPress={() => act("stop", "stop")}
            />
          )}
        </View>

        {error && <Label tone="danger">{t("task.actionFailed", { message: error })}</Label>}

        {/* 1. 优先展示当前成果（全宽 Markdown + 长回复摘要可展开） */}
        {task.result && (
          <Card style={{ gap: 10 }}>
            <Label tone="fg" size="sm" bold>{t("task.result")}</Label>
            <ExpandableMarkdown text={task.result} threshold={280} />
            {human.length > 0 && (
              <View style={{ gap: 4, paddingTop: 6, borderTopWidth: 1, borderTopColor: alpha(c.border, 0.45) }}>
                <Label size="xs" bold>{t("task.evidence")}</Label>
                {human.map((e, i) => <Label key={i} tone="fg" size="sm">{`· ${e}`}</Label>)}
              </View>
            )}
          </Card>
        )}

        {!task.result && human.length > 0 && (
          <Card style={{ gap: 6 }}>
            <Label tone="fg" size="sm" bold>{t("task.evidence")}</Label>
            {human.map((e, i) => <Label key={i} tone="fg" size="sm">{`· ${e}`}</Label>)}
          </Card>
        )}

        {/* 2. 参与者与进度：同一 Workspace 下按 agentId 合并多轮，全宽展示输出，按钮独立不挤占长文 */}
        {agents.length > 0 && (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Label tone="fg" size="sm" bold>{t("task.participants")}</Label>
              {task.workspaceId && <Label size="xs">{t("task.workspace")}</Label>}
            </View>
            {agents.map((agent) => (
              <AgentGroupCard key={agent.agentId} agent={agent} taskVersion={task.version} />
            ))}
          </View>
        )}

        {/* 3. 等待/异常任务直接提供继续处理；已结束任务的低频重做默认收起 */}
        {!running && !ended && (
          <Card style={{ gap: 10 }}>
            <Input
              label={t("task.note")}
              value={note}
              onChangeText={setNote}
              multiline
              placeholder={t("task.notePlaceholder")}
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Button
                size="sm"
                kind="soft"
                icon="Play"
                label={t("task.continue")}
                busy={busy === "continue"}
                disabled={!!busy}
                onPress={async () => {
                  if (await act("continue", "continue", note.trim() || undefined)) setNote("");
                }}
              />
            </View>
          </Card>
        )}

        {/* 4. 低频操作与信息：已结束重做、需求、进展记录、原始记录全部默认收起 */}
        <View style={{ gap: 10, paddingTop: 6, borderTopWidth: 1, borderTopColor: alpha(c.border, 0.45) }}>
          {ended && (
            <Collapsible title={t("task.moreActions")} initiallyOpen={false}>
              <Card style={{ gap: 10 }}>
                <Input
                  label={t("task.note")}
                  value={note}
                  onChangeText={setNote}
                  multiline
                  placeholder={t("task.notePlaceholderEnded")}
                />
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <Button
                    size="sm"
                    kind="soft"
                    icon="Play"
                    label={t("task.redo")}
                    busy={busy === "continue"}
                    disabled={!!busy || !note.trim()}
                    onPress={async () => {
                      if (await act("continue", "continue", note.trim() || undefined)) setNote("");
                    }}
                  />
                </View>
              </Card>
            </Collapsible>
          )}
          <Collapsible title={t("task.detailsSection")} initiallyOpen={false}>
            <View style={{ gap: 10 }}>
              <View style={{ gap: 4 }}>
                <Label bold>{t("task.request")}</Label>
                <Label tone="fg" size="sm">{task.request}</Label>
              </View>
              {task.requirements && task.requirements !== task.request && (
                <View style={{ gap: 4 }}>
                  <Label bold>{t("task.requirements", { version: task.version })}</Label>
                  <Label tone="fg" size="sm">{task.requirements}</Label>
                </View>
              )}
              {task.history.length > 0 && (
                <View style={{ gap: 6 }}>
                  <Label bold>{`${t("task.history")} (${task.history.length})`}</Label>
                  {[...task.history].reverse().map((h, i) => (
                    <View key={i} style={{ gap: 2 }}>
                      <Label size="xs">{formatTime(h.at, locale)}</Label>
                      <Label tone="fg" size="sm">{h.text}</Label>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </Collapsible>

          {(machine.length > 0 || task.executions.length > 0) && (
            <Collapsible title={t("task.raw")} initiallyOpen={false}>
              <View style={{ gap: 4 }}>
                {agents.map((a) => <Label key={a.agentId} size="xs">{t("task.rawAgent", { id: a.agentId })}</Label>)}
                {machine.map((e, i) => <Label key={i} size="xs">{t("task.rawTurn", { value: e })}</Label>)}
              </View>
            </Collapsible>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function AgentGroupCard({ agent, taskVersion }: { agent: AgentGroup; taskVersion: number }) {
  const { navigation, theme } = useEnv();
  const { t, locale } = useT();
  const c = theme.colors;
  const stale = agent.latestVersion < taskVersion;

  return (
    <Card style={{ gap: 8, padding: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <View style={{ flex: 1, minWidth: 120 }}>
          <Label tone="fg" size="base" bold lines={1}>{`${roleLabel(agent.role, t)} · ${agent.provider}/${agent.model}`}</Label>
        </View>
        {agent.phase && <Badge label={t(`executionPhase.${agent.phase}`)} tone={phaseTone[agent.phase]} />}
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Label size="xs">{formatTime(agent.latestAt, locale)}</Label>
        {agent.rounds > 1 && <Label size="xs" medium>{t("task.agentTurns", { count: agent.rounds })}</Label>}
        <Label size="xs" tone={stale ? "warning" : "muted"}>
          {t(stale ? "task.staleVersion" : "task.version", { version: agent.latestVersion })}
        </Label>
      </View>

      {/* 长回复全宽排版可展开，按钮独立成行不挤占文本 */}
      {agent.latestOutcome ? (
        <View style={{ width: "100%", paddingTop: 2 }}>
          <ExpandableMarkdown text={agent.latestOutcome} threshold={180} />
        </View>
      ) : null}

      {agent.runs.length > 1 && (
        <View style={{ paddingTop: 4, borderTopWidth: 1, borderTopColor: alpha(c.border, 0.4) }}>
          <Collapsible title={t("task.turnHistory")} count={agent.runs.length} initiallyOpen={false}>
            <View style={{ gap: 8 }}>
              {[...agent.runs].reverse().map((run, idx) => (
                <View key={`${run.at}-${idx}`} style={{ gap: 3 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Label size="xs" bold>{roleLabel(run.role, t)}</Label>
                    <Label size="xs">{formatTime(run.at, locale)}</Label>
                    {run.phase && <Label size="xs" tone={phaseTone[run.phase]}>{t(`executionPhase.${run.phase}`)}</Label>}
                  </View>
                  {run.outcome ? <ExpandableMarkdown text={run.outcome} threshold={140} /> : null}
                </View>
              ))}
            </View>
          </Collapsible>
        </View>
      )}

      {navigation && (
        <View style={{ flexDirection: "row", paddingTop: 2 }}>
          <Button
            size="sm"
            kind="ghost"
            icon="ExternalLink"
            label={t("task.openAgent")}
            onPress={() => navigation.openAgent({ agentId: agent.agentId })}
          />
        </View>
      )}
    </Card>
  );
}

function isMachineEvidence(task: Task, text: string) {
  return task.executions.some((x) => text.startsWith(`${x.agentId} · `))
    || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12} · \S+$/i.test(text);
}

const checkable = new Set<Task["status"]>(["failed", "waiting", "stopping"]);
const needsCheck = (task: Task) => task.delivery === "unknown" || checkable.has(task.status);
