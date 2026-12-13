import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { rpc, type Detail, type Proposal, type Task, type TaskAction } from "../shared/secretary";
import { useCall } from "./data";
import { useT } from "./messages";
import { describeChanges, errorText, formatTime, groupTasks, roleLabel, taskTone } from "./model";
import { Badge, Button, Card, Input, Label, Section, useEnv } from "./ui";

export function TaskPanel({ detail, focus, onReference, onClose }: {
  detail: Detail; focus?: string; onReference(taskId: string): void; onClose(): void;
}) {
  const { compact } = useEnv();
  const { t } = useT();
  const groups = groupTasks(detail.tasks);
  const pending = detail.proposals.filter((p) => p.state === "pending");
  // 已处理的建议（生效、拒绝、撤销）都进记录，按时间倒序。
  const decided = detail.proposals.filter((p) => p.state !== "pending").reverse();
  const [open, setOpen] = useState<string | undefined>(focus);
  useEffect(() => {
    if (focus) setOpen(focus);
  }, [focus]);
  const reveal = (tasks: Task[]) => tasks.find(t => t.id === focus)?.id;
  const card = (task: Task) => (
    <TaskCard key={task.id} task={task} detail={detail} open={open === task.id}
      onToggle={() => setOpen(open === task.id ? undefined : task.id)} onReference={onReference} />
  );
  const revision = detail.secretary.revision;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
        <View style={{ flex: 1 }}><Label tone="fg" size="lg" bold>{t("panel.title")}</Label></View>
        <Button kind="ghost" iconOnly icon={compact ? "X" : "PanelRightClose"} label={t("panel.close")} onPress={onClose} />
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingTop: 0, gap: 16 }}>
        {detail.tasks.length === 0 && <Label>{t("panel.empty")}</Label>}
        {(groups.decide.length > 0 || pending.length > 0) && (
          <Section title={t("panel.decide")} reveal={reveal(groups.decide)} count={groups.decide.length + pending.length}>
            {pending.map((p) => <ProposalCard key={p.id} proposal={p} secretaryId={detail.secretary.id} revision={revision} />)}
            {groups.decide.map(card)}
          </Section>
        )}
        {groups.results.length > 0 && <Section title={t("panel.results")} reveal={reveal(groups.results)} count={groups.results.length}>{groups.results.map(card)}</Section>}
        {groups.running.length > 0 && (
          <Section title={t("panel.running")} reveal={reveal(groups.running)} count={groups.running.length} initiallyOpen={groups.running.length <= 3}>
            {groups.running.map(card)}
          </Section>
        )}
        {groups.done.length > 0 && (
          <Section title={t("panel.done")} reveal={reveal(groups.done)} count={groups.done.length} initiallyOpen={false}>
            {groups.done.map(card)}
          </Section>
        )}
        {decided.length > 0 && (
          <Section title={t("panel.changeLog")} count={decided.length} initiallyOpen={false}>
            {decided.map((p) => <ProposalCard key={p.id} proposal={p} secretaryId={detail.secretary.id} revision={revision} />)}
          </Section>
        )}
        {groups.archived.length > 0 && (
          <Section title={t("panel.archived")} reveal={reveal(groups.archived)} count={groups.archived.length} initiallyOpen={false}>
            {groups.archived.map(card)}
          </Section>
        )}
      </ScrollView>
    </View>
  );
}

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
  // 同一卡片同时只跑一个操作；ref 锁挡住重渲染前的连点。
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

function TaskCard({ task, detail, open, onToggle, onReference }: {
  task: Task; detail: Detail; open: boolean; onToggle(): void; onReference(taskId: string): void;
}) {
  const { navigation } = useEnv();
  const { t, locale } = useT();
  const send = useCall(rpc.task);
  const { busy, error, act } = useAction((action: TaskAction["action"], text?: string) =>
    send({ secretaryId: detail.secretary.id, taskId: task.id, action, ...(text ? { text } : {}) }));
  const [note, setNote] = useState("");
  const status = { label: t(`taskStatus.${task.status}`), tone: taskTone[task.status] };
  const names = task.projectIds.map((id) => detail.secretary.projects.find((p) => p.id === id)?.name ?? id);
  const readSent = useRef(false);

  // 展开即视为已查看；失败不重试，避免反复请求。
  useEffect(() => {
    if (open && task.unread && !readSent.current) {
      readSent.current = true;
      act("read", "read");
    }
  }, [open, task.unread]);

  // 与服务端一致：派发中、执行中、停止中的任务还有回合在跑；等待、失败和已结束的任务都可由用户决定继续。
  const running = task.status === "dispatching" || task.status === "running" || task.status === "stopping";
  const ended = task.status === "completed" || task.status === "cancelled" || !!task.archivedAt;
  const canStop = task.status !== "stopping" && !ended;
  // 后台自动记录的「会话 ID · 回合」属于机器证据，收进原始记录；人写的依据直接展示。
  const machine = task.evidence.filter((e) => isMachineEvidence(task, e));
  const human = task.evidence.filter((e) => !isMachineEvidence(task, e));
  return (
    <Card tone={task.attention ? "warning" : undefined}>
      <Pressable accessibilityRole="button" accessibilityLabel={task.title} onPress={onToggle} style={{ gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}><Label tone="fg" size="base" bold lines={open ? undefined : 1}>{task.title}</Label></View>
          {task.unread && <Badge label={t("task.new")} tone="accent" />}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Badge label={status.label} tone={status.tone} />
          {task.delivery !== "received" && <Label tone={task.delivery === "unknown" ? "warning" : "muted"}>{t(`delivery.${task.delivery}`)}</Label>}
          {names.length > 0 && <Label lines={1}>{names.join("、")}</Label>}
          <Label>{formatTime(task.updatedAt, locale)}</Label>
        </View>
        {task.attention && <Label tone="warning">{task.attention}</Label>}
        {!open && task.result && <Label lines={2}>{task.result}</Label>}
      </Pressable>

      {open && (
        <View style={{ gap: 10 }}>
          <Block title={t("task.request")}>{task.request}</Block>
          {task.requirements && task.requirements !== task.request && (
            <Block title={t("task.requirements", { version: task.version })}>{task.requirements}</Block>
          )}
          {task.result && <Block title={t("task.result")}>{task.result}</Block>}
          {human.length > 0 && (
            <View style={{ gap: 2 }}>
              <Label bold>{t("task.evidence")}</Label>
              {human.map((e, i) => <Label key={i} tone="fg">{`· ${e}`}</Label>)}
            </View>
          )}
          {task.executions.length > 0 && (
            <View style={{ gap: 6 }}>
              <Label bold>{t("task.executions")}</Label>
              {task.executions.map((x) => (
                <View key={`${x.agentId}-${x.at}`} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Label tone="fg">{`${roleLabel(x.role, t)} · ${x.provider}/${x.model}`}</Label>
                    <Label>
                      {`${formatTime(x.at, locale)} · ${t(x.version < task.version ? "task.staleVersion" : "task.version", { version: x.version })}${x.outcome ? ` · ${x.outcome}` : ""}`}
                    </Label>
                  </View>
                  {navigation && (
                    <Button icon="MessageSquare" label={t("task.openAgent")} onPress={() => navigation.openAgent({ agentId: x.agentId })} />
                  )}
                </View>
              ))}
            </View>
          )}
          {(machine.length > 0 || task.executions.length > 0) && (
            <Section title={t("task.raw")} initiallyOpen={false}>
              {task.executions.map((x) => <Label key={`${x.agentId}-${x.at}`}>{t("task.rawAgent", { id: x.agentId })}</Label>)}
              {machine.map((e, i) => <Label key={i}>{t("task.rawTurn", { value: e })}</Label>)}
            </Section>
          )}
          {task.history.length > 0 && (
            <Section title={t("task.history")} count={task.history.length} initiallyOpen={false}>
              {[...task.history].reverse().map((h, i) => (
                <Label key={i} tone="fg">{`${formatTime(h.at, locale)}  ${h.text}`}</Label>
              ))}
            </Section>
          )}
          {!running && (
            <Input label={t("task.note")} value={note} onChangeText={setNote} multiline
              placeholder={t(ended ? "task.notePlaceholderEnded" : "task.notePlaceholder")} />
          )}
          {error && <Label tone="danger">{t("task.actionFailed", { message: error })}</Label>}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {navigation && task.workspaceId && (
              <Button icon="FolderOpen" label={t("task.openWorkspace")} onPress={() => navigation.openWorkspace({ workspaceId: task.workspaceId! })} />
            )}
            <Button icon="Reply" label={t("task.reference")} onPress={() => onReference(task.id)} />
            {!running && (
              <Button kind="primary" icon="Play" label={t(ended ? "task.redo" : "task.continue")} busy={busy === "continue"}
                disabled={!!busy || (ended && !note.trim())}
                onPress={async () => { if (await act("continue", "continue", note.trim() || undefined)) setNote(""); }} />
            )}
            {needsCheck(task) && (
              <Button icon="RefreshCw" label={t("task.reconcile")} busy={busy === "reconcile"} disabled={!!busy} onPress={() => act("reconcile", "reconcile")} />
            )}
            {canStop && (
              <Button kind="danger" icon="Square" label={t(running ? "task.stop" : "task.cancel")} busy={busy === "stop"} disabled={!!busy}
                onPress={() => act("stop", "stop")} />
            )}
            {!task.archivedAt && (task.status === "completed" || task.status === "cancelled") && (
              <Button icon="Archive" label={t("task.archive")} busy={busy === "archive"} disabled={!!busy} onPress={() => act("archive", "archive")} />
            )}
          </View>
        </View>
      )}
    </Card>
  );
}

function Block({ title, children }: { title: string; children: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Label bold>{title}</Label>
      <Label tone="fg" size="base">{children}</Label>
    </View>
  );
}

function isMachineEvidence(task: Task, text: string) {
  return task.executions.some((x) => text.startsWith(`${x.agentId} · `))
    || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12} · \S+$/i.test(text);
}

// 投递不明、失败、等待或停止中（尤其重启、请求停止后）都可能需要用户手动核对实际状态。
const checkable = new Set<Task["status"]>(["failed", "waiting", "stopping"]);
const needsCheck = (task: Task) => task.delivery === "unknown" || checkable.has(task.status);

export function ProposalCard({ proposal, secretaryId, revision }: { proposal: Proposal; secretaryId: string; revision: number }) {
  const decide = useCall(rpc.decide);
  const { t, locale } = useT();
  const { busy, error, act } = useAction((action: "accept" | "reject" | "undo") =>
    decide({ secretaryId, proposalId: proposal.id, action }));
  const changes = describeChanges(proposal.changes, t, locale);
  // 服务端只接受基于当前设置版本、且不改模型和权限的建议。
  const blocked = "model" in proposal.changes ? t("proposal.blockedModel")
    : proposal.revision !== revision ? t("proposal.blockedRevision") : "";
  return (
    <Card tone={proposal.state === "pending" ? "warning" : undefined}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1 }}><Label tone="fg" size="base" bold>{proposal.summary}</Label></View>
        <Label>{t(`proposal.${proposal.state}`)}</Label>
      </View>
      {changes.map((change) => (
        <Label key={change.key} tone="fg">{t("proposal.change", { label: change.label, value: change.text })}</Label>
      ))}
      {error && <Label tone="danger">{t("task.actionFailed", { message: error })}</Label>}
      {proposal.state === "pending" && blocked && <Label tone="warning">{blocked}</Label>}
      {proposal.state === "pending" && (
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Button kind="primary" icon="Check" label={t("proposal.accept")} busy={busy === "accept"} disabled={!!busy || !!blocked} onPress={() => act("accept", "accept")} />
          <Button icon="X" label={t("proposal.reject")} busy={busy === "reject"} disabled={!!busy} onPress={() => act("reject", "reject")} />
        </View>
      )}
      {proposal.state === "accepted" && (
        // 之后设置又有变更时撤销会覆盖新内容，只允许在 revision 未变时撤销。
        proposal.revision === revision
          ? (
            <View style={{ flexDirection: "row" }}>
              <Button icon="Undo2" label={t("proposal.undo")} busy={busy === "undo"} onPress={() => act("undo", "undo")} />
            </View>
          )
          : <Label>{t("proposal.undoBlocked")}</Label>
      )}
    </Card>
  );
}

export function attentionCounts(detail: Detail) {
  const groups = groupTasks(detail.tasks);
  return {
    decide: groups.decide.length + detail.proposals.filter((p) => p.state === "pending").length,
    results: groups.results.length,
    running: groups.running.length,
  };
}
