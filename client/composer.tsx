import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, View, type NativeSyntheticEvent, type TextInput as NativeTextInput, type TextInputKeyPressEventData, type TextStyle } from "react-native";
import { rpc, type Detail } from "../shared/secretary";
import { useCall } from "./data";
import { canPickFiles, MAX_ATTACHMENTS, pastedFiles, pickFiles, readFiles } from "./files";
import { useT } from "./messages";
import { errorText, newRequestId, type Attachment } from "./model";
import { Button, Chip, fonts, Label, Picker, useEnv } from "./ui";

// Web 端 textarea 聚焦时浏览器默认画焦点框，外层容器已有边框，去掉；RN 类型不含 "none"。
const noOutline = { outlineStyle: "none", outlineWidth: 0 } as unknown as TextStyle;

export function Composer({ detail, taskId, setTaskId, onSent }: {
  detail: Detail; taskId?: string; setTaskId(id: string | undefined): void; onSent(): void;
}) {
  const { theme, compact, go } = useEnv();
  const c = theme.colors;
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
  // Web 端多行输入框不会自动长高，按内容高度调整，上限 200。
  const [height, setHeight] = useState(40);
  // 内容不变时手动重发沿用同一个 requestId，服务端据此去重；任何修改都会换新编号。
  const requestId = useRef<string>(undefined);
  const latest = useRef({ text, projectIds, taskId, files });
  latest.current = { text, projectIds, taskId, files };
  const input = useRef<NativeTextInput>(null);
  const onPaste = useRef<(event: ClipboardEvent) => void>(undefined);

  const projects = detail.secretary.projects;
  // 已归档任务排在后面，仍可引用来续做。
  const tasks = [...detail.tasks].sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || b.updatedAt - a.updatedAt);
  const task = detail.tasks.find((t) => t.id === taskId);
  const nameOf = (id: string) => projects.find((p) => p.id === id)?.name;
  // 发送前按服务端规则检查引用，避免提交后才被拒绝。
  const conflict = projectIds.some((id) => !nameOf(id))
    ? t("composer.conflictProject")
    : task && task.projectIds.some((id) => !nameOf(id))
      ? t("composer.conflictTaskUnlinked", { title: task.title })
      : task && projectIds.some((id) => !task.projectIds.includes(id))
        ? t("composer.conflictTaskProject", { title: task.title, projects: task.projectIds.map((id) => nameOf(id) ?? id).join(t("common.listSeparator")) })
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
      // 回执到达前用户可能继续输入：只清掉已提交的部分，保留新内容。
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

  // 粘贴图片等文件时作为附件加入；纯文本粘贴不拦截。
  onPaste.current = (event) => {
    const pasted = pastedFiles(event);
    if (!pasted.length) return;
    event.preventDefault();
    attach((remaining) => readFiles(pasted, remaining, t));
  };

  // Web 端 TextInput 的 ref 就是 textarea，RN 没有 onPaste 属性，直接监听 DOM 事件。
  useEffect(() => {
    const el = input.current as unknown as EventTarget | null;
    if (Platform.OS !== "web" || typeof el?.addEventListener !== "function") return;
    const handler = (event: Event) => onPaste.current?.(event as ClipboardEvent);
    el.addEventListener("paste", handler);
    return () => el.removeEventListener("paste", handler);
  }, []);

  function onKeyPress(event: NativeSyntheticEvent<TextInputKeyPressEventData>) {
    // 手机浏览器同样是 web，但没有 Shift，窄屏时回车只换行，用按钮发送。
    if (Platform.OS !== "web" || compact) return;
    const e = event.nativeEvent as TextInputKeyPressEventData & { shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
    // 输入法组字时的回车用于上屏，不能当作发送。
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    event.preventDefault();
    submit();
  }

  const hasRefs = projectIds.length > 0 || task || files.length > 0;
  return (
    <View style={{ paddingHorizontal: compact ? 10 : 16, paddingTop: 8, paddingBottom: compact ? 10 : 16, gap: 6 }}>
      {error && <Label tone="danger">{error}</Label>}
      {conflict && <Label tone="warning">{conflict}</Label>}
      <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 12, backgroundColor: c.surface1, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6, gap: 6 }}>
        {hasRefs && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {projectIds.map((id) => (
              <Chip key={id} icon="Folder" label={`@${nameOf(id) ?? t("common.unlinkedProject")}`}
                onRemove={() => { changed(); setProjectIds(projectIds.filter((p) => p !== id)); }} />
            ))}
            {task && <Chip icon="Hash" label={task.title} onRemove={() => { changed(); setTaskId(undefined); }} />}
            {files.map((file, index) => (
              <Chip key={`${file.name}-${index}`} icon="Paperclip" label={file.name}
                onRemove={() => { changed(); setFiles(files.filter((_, i) => i !== index)); }} />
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
          style={{ color: c.foreground, fontSize: fonts(theme).content, height, paddingVertical: 4, textAlignVertical: "top", ...noOutline }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          {canPickFiles() && <Button kind="ghost" iconOnly icon="Paperclip" label={t("composer.attach")} disabled={files.length >= MAX_ATTACHMENTS} onPress={() => attach((remaining) => pickFiles(remaining, t))} />}
          <Button kind="ghost" iconOnly icon="AtSign" label={t("composer.referenceProject")} onPress={() => setPicker("project")} />
          <Button kind="ghost" iconOnly icon="Hash" label={t("composer.referenceTask")} onPress={() => setPicker("task")} />
          <View style={{ flex: 1 }} />
          {detail.busy && <Button kind="ghost" iconOnly icon="Square" label={t("composer.stop")} busy={stopping} onPress={requestStop} />}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("composer.send")}
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            onPress={submit}
            style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: canSend ? c.accent : c.surface2 }}
          >
            {sending
              ? <ActivityIndicator size="small" color={c.foregroundMuted} />
              : <Icon name="ArrowUp" size={18} color={canSend ? c.accentForeground : c.foregroundMuted} />}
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
          <Button icon="Settings" label={t("composer.goLinkProjects")} onPress={() => { setPicker(undefined); go({ id: secretaryId, view: "settings" }); }} />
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
        items={tasks.map((x) => ({
          id: x.id, label: x.title,
          detail: `${x.archivedAt ? t("composer.archived") : t(`taskStatus.${x.status}`)} · ${x.projectIds.map((id) => nameOf(id) ?? t("common.unlinkedProject")).join(t("common.listSeparator"))}`,
        }))}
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
