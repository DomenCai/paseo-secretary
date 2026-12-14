import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, Platform, Pressable, Text, View,
  type NativeSyntheticEvent, type TextInput as NativeTextInput,
  type TextInputKeyPressEventData, type TextStyle,
} from "react-native";
import { rpc, type Detail } from "../shared/secretary";
import { useCall } from "./data";
import { canPickFiles, MAX_ATTACHMENTS, pastedFiles, pickFiles, readFiles } from "./files";
import { useT } from "./messages";
import { errorText, newRequestId, projectNames, taskStage, type Attachment } from "./model";
import { alpha, Button, Chip, fonts, Label, Picker, useEnv } from "./ui";

// Web 端 textarea 聚焦时浏览器默认画焦点框，外层容器已有视觉边框，去掉；RN 类型不含 "none"。
const noOutline = { outlineStyle: "none", outlineWidth: 0 } as unknown as TextStyle;

export function Composer({
  detail, taskId, setTaskId, draftFill, onDraftFilled, onSent,
}: {
  detail: Detail;
  taskId?: string;
  setTaskId(id: string | undefined): void;
  draftFill?: { text: string; projectId?: string; seq: number };
  onDraftFilled?(): void;
  onSent(): void;
}) {
  const { theme, compact, go } = useEnv();
  const c = theme.colors;
  const fs = fonts(theme);
  const secretaryId = detail.secretary.id;
  const { t } = useT();
  const send = useCall(rpc.send);
  const stop = useCall(rpc.stop);

  const [text, setText] = useState("");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [picker, setPicker] = useState<"project" | "task">();
  const [height, setHeight] = useState(40);

  const requestId = useRef<string>(undefined);
  const latest = useRef({ text, projectIds, taskId, files });
  latest.current = { text, projectIds, taskId, files };
  const input = useRef<NativeTextInput>(null);
  const onPaste = useRef<(event: ClipboardEvent) => void>(undefined);

  // 空态点击示例时将文本填入输入框并聚焦。
  useEffect(() => {
    if (!draftFill) return;
    requestId.current = undefined;
    setError(undefined);
    setText(draftFill.text);
    if (draftFill.projectId && !latest.current.projectIds.includes(draftFill.projectId)) {
      setProjectIds((prev) => (prev.includes(draftFill.projectId!) ? prev : [...prev, draftFill.projectId!]));
    }
    input.current?.focus();
    onDraftFilled?.();
  }, [draftFill?.seq]);

  // 当从任务详情点“回对话补充”关联了任务时，主动聚焦输入框便于继续输入。
  const prevTaskId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (taskId && taskId !== prevTaskId.current) {
      input.current?.focus();
    }
    prevTaskId.current = taskId;
  }, [taskId]);

  const projects = detail.secretary.projects;
  const tasks = [...detail.tasks].sort(
    (a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || b.updatedAt - a.updatedAt,
  );
  const task = detail.tasks.find((item) => item.id === taskId);
  const nameOf = (id: string) => projects.find((p) => p.id === id)?.name;

  const conflict = projectIds.some((id) => !nameOf(id))
    ? t("composer.conflictProject")
    : task && task.projectIds.some((id) => !nameOf(id))
      ? t("composer.conflictTaskUnlinked", { title: task.title })
      : task && projectIds.some((id) => !task.projectIds.includes(id))
        ? t("composer.conflictTaskProject", {
            title: task.title,
            projects: projectNames(task.projectIds, projects, t("common.otherProject")).join(t("common.listSeparator")),
          })
        : "";
  const canSend = !sending && !conflict && (text.trim().length > 0 || files.length > 0);
  const inflight = useRef(false);

  function changed() {
    requestId.current = undefined;
    setError(undefined);
  }

  function onChangeText(value: string) {
    changed();
    // 末尾新输入独立的 @ 或 # 时打开选择框，选择后去掉触发字符。
    const typed = value.length === text.length + 1 && value.startsWith(text);
    const before = value.at(-2);
    const trigger = typed && (before === undefined || /\s/.test(before)) ? value.at(-1) : undefined;
    if (trigger === "@" || trigger === "#") {
      setText(value.slice(0, -1));
      setPicker(trigger === "@" ? "project" : "task");
      return;
    }
    setText(value);
  }

  async function submit() {
    if (!canSend || inflight.current) return;
    inflight.current = true;
    requestId.current ??= newRequestId();
    const sent = { text, projectIds, taskId, files };
    setSending(true);
    setError(undefined);
    try {
      await send({ secretaryId, requestId: requestId.current, text, projectIds, taskId, attachments: files });
      requestId.current = undefined;
      const now = latest.current;
      setText(now.text === sent.text ? "" : now.text.startsWith(sent.text) ? now.text.slice(sent.text.length).trimStart() : now.text);
      if (now.projectIds === sent.projectIds) setProjectIds([]);
      setFiles(now.files.filter((f) => !sent.files.includes(f)));
      if (now.taskId === sent.taskId) setTaskId(undefined);
      onSent();
    } catch (e) {
      setError(t("composer.sendFailed", { message: errorText(e, t) }));
    } finally {
      inflight.current = false;
      setSending(false);
    }
  }

  async function requestStop() {
    setStopping(true);
    try {
      await stop({ secretaryId });
    } catch (e) {
      setError(t("composer.stopFailed", { message: errorText(e, t) }));
    } finally {
      setStopping(false);
    }
  }

  async function attach(load: (remaining: number) => Promise<Attachment[]>) {
    try {
      const picked = await load(MAX_ATTACHMENTS - latest.current.files.length);
      if (!picked.length) return;
      changed();
      setFiles([...latest.current.files, ...picked].slice(0, MAX_ATTACHMENTS));
    } catch (e) {
      setError(errorText(e, t));
    }
  }

  onPaste.current = (event) => {
    const pasted = pastedFiles(event);
    if (!pasted.length) return;
    event.preventDefault();
    attach((remaining) => readFiles(pasted, remaining, t));
  };

  useEffect(() => {
    const el = input.current as unknown as EventTarget | null;
    if (Platform.OS !== "web" || typeof el?.addEventListener !== "function") return;
    const handler = (event: Event) => onPaste.current?.(event as ClipboardEvent);
    el.addEventListener("paste", handler);
    return () => el.removeEventListener("paste", handler);
  }, []);

  function onKeyPress(event: NativeSyntheticEvent<TextInputKeyPressEventData>) {
    if (Platform.OS !== "web" || compact) return;
    const e = event.nativeEvent as TextInputKeyPressEventData & { shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    event.preventDefault();
    submit();
  }

  const hasSecondaryRefs = projectIds.length > 0 || files.length > 0;

  return (
    <View style={{ paddingHorizontal: compact ? 12 : 20, paddingTop: 6, paddingBottom: compact ? 10 : 16, gap: 6 }}>
      {error && <Label tone="danger">{error}</Label>}
      {conflict && <Label tone="warning">{conflict}</Label>}

      {/* 显式关联任务条：当从任务详情点“补充”或主动选择任务时，清楚标明正在补充哪个任务。 */}
      {task && (
        <View style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 7,
          borderRadius: 10,
          backgroundColor: alpha(c.accent, 0.1),
        }}>
          <Icon name="CornerDownRight" size={14} color={c.accent} />
          <Text numberOfLines={1} style={{ flex: 1, color: c.foreground, fontSize: fs.sm, fontWeight: "500" }}>
            {t("composer.followingUpTask", { title: task.title })}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("common.remove", { label: task.title })}
            onPress={() => { changed(); setTaskId(undefined); }}
            hitSlop={6}
          >
            <Icon name="X" size={14} color={c.foregroundMuted} />
          </Pressable>
        </View>
      )}

      <View style={{
        borderWidth: 1,
        borderColor: alpha(c.border, 0.75),
        borderRadius: 16,
        backgroundColor: c.surface1,
        paddingHorizontal: 12,
        paddingTop: 10,
        paddingBottom: 8,
        gap: 8,
      }}>
        {hasSecondaryRefs && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {projectIds.map((id) => (
              <Chip
                key={id}
                icon="Folder"
                tone="accent"
                label={`@${nameOf(id) ?? t("common.unlinkedProject")}`}
                onRemove={() => { changed(); setProjectIds(projectIds.filter((p) => p !== id)); }}
              />
            ))}
            {files.map((file, index) => (
              <Chip
                key={`${file.name}-${index}`}
                icon="Paperclip"
                label={file.name}
                onRemove={() => { changed(); setFiles(files.filter((_, i) => i !== index)); }}
              />
            ))}
          </View>
        )}

        <TextInput
          ref={input}
          accessibilityLabel={t("composer.message")}
          value={text}
          onChangeText={onChangeText}
          onKeyPress={onKeyPress}
          onContentSizeChange={(e) => setHeight(Math.min(200, Math.max(40, Math.ceil(e.nativeEvent.contentSize.height))))}
          multiline
          placeholder={t("composer.placeholder", { name: detail.secretary.name })}
          placeholderTextColor={c.foregroundMuted}
          style={{
            color: c.foreground,
            fontSize: fs.content,
            lineHeight: Math.round(fs.content * 1.45),
            height,
            paddingVertical: 2,
            textAlignVertical: "top",
            ...noOutline,
          }}
        />

        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <ToolbarButton
            icon="Folder"
            label={t("composer.projectButton")}
            accessibilityLabel={t("composer.referenceProject")}
            active={projectIds.length > 0}
            onPress={() => setPicker("project")}
          />
          <ToolbarButton
            icon="Hash"
            label={t("composer.taskButton")}
            accessibilityLabel={t("composer.referenceTask")}
            active={!!task}
            onPress={() => setPicker("task")}
          />
          {canPickFiles() && (
            <ToolbarButton
              icon="Paperclip"
              label={compact ? undefined : t("composer.attach")}
              accessibilityLabel={t("composer.attach")}
              disabled={files.length >= MAX_ATTACHMENTS}
              onPress={() => attach((remaining) => pickFiles(remaining, t))}
            />
          )}
          <View style={{ flex: 1 }} />
          {detail.busy && (
            <Button
              size="sm"
              kind="ghost"
              icon="Square"
              iconOnly={compact}
              label={t("composer.stop")}
              busy={stopping}
              onPress={requestStop}
            />
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("composer.send")}
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            onPress={submit}
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: canSend ? c.accent : c.surface2,
            }}
          >
            {sending
              ? <ActivityIndicator size="small" color={c.foregroundMuted} />
              : <Icon name="ArrowUp" size={17} color={canSend ? c.accentForeground : c.foregroundMuted} />}
          </Pressable>
        </View>
      </View>

      <Picker
        title={t("composer.referenceProject")}
        open={picker === "project"}
        items={projects.map((p) => ({ id: p.id, label: p.name, detail: p.path }))}
        selected={projectIds}
        empty={t("composer.noProjects")}
        footer={projects.length === 0 && (
          <View style={{ paddingTop: 6 }}>
            <Button
              size="sm"
              icon="Settings"
              label={t("composer.goLinkProjects")}
              onPress={() => { setPicker(undefined); go({ id: secretaryId, view: "settings" }); }}
            />
          </View>
        )}
        onClose={() => setPicker(undefined)}
        onPick={(id) => {
          changed();
          setProjectIds(projectIds.includes(id) ? projectIds.filter((p) => p !== id) : [...projectIds, id]);
          setPicker(undefined);
        }}
      />
      <Picker
        title={t("composer.referenceTask")}
        open={picker === "task"}
        items={tasks.map((x) => {
          const stage = taskStage(x);
          const pNames = projectNames(x.projectIds, projects, t("common.otherProject"));
          return {
            id: x.id,
            label: x.title,
            detail: [
              x.archivedAt ? t("composer.archived") : t(`taskStage.${stage}`),
              pNames.join(t("common.listSeparator")),
            ].filter(Boolean).join(" · "),
          };
        })}
        selected={taskId ? [taskId] : []}
        empty={t("composer.noTasks")}
        onClose={() => setPicker(undefined)}
        onPick={(id) => {
          changed();
          setTaskId(id === taskId ? undefined : id);
          setPicker(undefined);
        }}
      />
    </View>
  );
}

function ToolbarButton({
  icon, label, accessibilityLabel, active, disabled, onPress,
}: {
  icon: string;
  label?: string;
  accessibilityLabel: string;
  active?: boolean;
  disabled?: boolean;
  onPress(): void;
}) {
  const { theme } = useEnv();
  const c = theme.colors;
  const fs = fonts(theme);
  const fg = active ? c.accent : c.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 28,
        paddingHorizontal: label ? 9 : 7,
        borderRadius: 8,
        backgroundColor: active ? alpha(c.accent, 0.12) : "transparent",
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Icon name={icon} size={14} color={fg} />
      {label ? <Text style={{ color: fg, fontSize: fs.sm, fontWeight: active ? "600" : "500" }}>{label}</Text> : null}
    </Pressable>
  );
}
