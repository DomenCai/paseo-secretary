import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Markdown, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View, type TextInputProps, type ViewStyle } from "react-native";
import { useCall } from "./data";
import { singleLinePreview } from "./model";
import { rpc, type Readiness } from "../shared/secretary";
import { useT } from "./messages";
import type { Tone } from "./model";

export type Theme = PluginScreenProps["theme"];
export interface Env {
  theme: Theme;
  compact: boolean;
  navigation: PluginScreenProps["navigation"];
  go(params: Record<string, string>): void;
}

export const EnvContext = createContext<Env | null>(null);
export function useEnv() {
  const env = useContext(EnvContext);
  if (!env) throw new Error("Secretary UI must render inside its screen");
  return env;
}

export function fonts(theme: Theme) {
  const f = theme.fontSize;
  return {
    xs: Math.max(11, (f?.sm ?? 12) - 1),
    sm: f?.sm ?? 12,
    base: f?.base ?? 14,
    lg: f?.lg ?? 16,
    xl: f?.xl ?? 20,
    content: f?.content ?? f?.base ?? 14,
  };
}

export function toneColor(theme: Theme, tone: Tone) {
  const c = theme.colors;
  return {
    muted: c.foregroundMuted,
    accent: c.accent,
    success: c.statusSuccess,
    warning: c.statusWarning,
    danger: c.statusDanger,
  }[tone];
}

// 为任意宿主主题色（#rgb / #rrggbb / #rrggbbaa / rgb / rgba）计算半透明色，适配深浅色主题。
export function alpha(color: string, opacity: number): string {
  const a = Math.max(0, Math.min(1, opacity));
  const c = color.trim();
  const hex = /^#([0-9a-f]+)$/i.exec(c)?.[1];
  if (hex) {
    let r = 0, g = 0, b = 0;
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    } else {
      return color;
    }
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c);
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${a})`;
  return color;
}

type ButtonKind = "default" | "primary" | "danger" | "ghost" | "soft";
export function Button({
  label, icon, onPress, kind = "default", size = "md", disabled, busy, iconOnly, badge,
}: {
  label: string;
  icon?: string;
  onPress(): void;
  kind?: ButtonKind;
  size?: "sm" | "md";
  disabled?: boolean;
  busy?: boolean;
  iconOnly?: boolean;
  badge?: number;
}) {
  const { theme } = useEnv();
  const c = theme.colors;
  const fs = fonts(theme);
  const fg = kind === "primary"
    ? c.accentForeground
    : kind === "danger"
      ? c.statusDanger
      : kind === "soft"
        ? c.accent
        : c.foreground;
  const bg = kind === "primary"
    ? c.accent
    : kind === "ghost"
      ? "transparent"
      : kind === "soft"
        ? alpha(c.accent, 0.12)
        : kind === "danger"
          ? alpha(c.statusDanger, 0.1)
          : c.surface2;
  const h = size === "sm" ? 28 : 34;
  const px = iconOnly ? (size === "sm" ? 6 : 8) : (size === "sm" ? 10 : 13);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!(disabled || busy) }}
      disabled={disabled || busy}
      onPress={onPress}
      hitSlop={4}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: h,
        paddingHorizontal: px,
        borderRadius: size === "sm" ? 8 : 10,
        backgroundColor: bg,
        opacity: disabled ? 0.42 : 1,
      }}
    >
      {busy
        ? <ActivityIndicator size="small" color={fg} />
        : icon ? <Icon name={icon} size={size === "sm" ? 14 : 15} color={fg} /> : null}
      {!iconOnly && (
        <Text numberOfLines={1} style={{ color: fg, fontSize: size === "sm" ? fs.sm : fs.base, fontWeight: kind === "primary" ? "600" : "500" }}>
          {label}
        </Text>
      )}
      {!!badge && (
        <View style={{ minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: c.statusWarning, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: c.surface0, fontSize: 10, fontWeight: "700" }}>{badge}</Text>
        </View>
      )}
    </Pressable>
  );
}

// 顶栏轻巧可点击状态胶囊：无厚重描边，依靠柔色底与小圆点表达层次。
export function StatusPill({
  label, tone, active, onPress, dotPulse,
}: {
  label: string;
  tone: Tone;
  active?: boolean;
  onPress(): void;
  dotPulse?: boolean;
}) {
  const { theme } = useEnv();
  const fs = fonts(theme);
  const color = toneColor(theme, tone);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      onPress={onPress}
      hitSlop={4}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 28,
        paddingHorizontal: 10,
        borderRadius: 14,
        backgroundColor: alpha(color, active ? 0.2 : 0.11),
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color, opacity: dotPulse ? 0.95 : 0.85 }} />
      <Text numberOfLines={1} style={{ color, fontSize: fs.sm, fontWeight: active ? "600" : "500" }}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, tone = "muted", subtle }: { label: string; tone?: Tone; subtle?: boolean }) {
  const { theme } = useEnv();
  const color = toneColor(theme, tone);
  const fs = fonts(theme);
  if (subtle) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
        <Text numberOfLines={1} style={{ color, fontSize: fs.sm, fontWeight: "500" }}>{label}</Text>
      </View>
    );
  }
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: alpha(color, 0.12) }}>
      <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: color }} />
      <Text numberOfLines={1} style={{ color, fontSize: fs.xs, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

export function Chip({ label, icon, tone, onPress, onRemove }: {
  label: string;
  icon?: string;
  tone?: Tone;
  onPress?(): void;
  onRemove?(): void;
}) {
  const { theme } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const accent = tone ? toneColor(theme, tone) : c.foregroundMuted;
  const bg = tone ? alpha(accent, 0.12) : c.surface2;
  const body = (
    <>
      {icon && <Icon name={icon} size={12} color={accent} />}
      <Text numberOfLines={1} style={{ color: tone ? accent : c.foreground, fontSize: fonts(theme).sm, fontWeight: tone ? "500" : "400", maxWidth: 220 }}>
        {label}
      </Text>
    </>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingLeft: 9, paddingRight: onRemove ? 5 : 9, height: 26, borderRadius: 13, backgroundColor: bg }}>
      {onPress ? (
        <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          {body}
        </Pressable>
      ) : body}
      {onRemove && (
        <Pressable accessibilityRole="button" accessibilityLabel={t("common.remove", { label })} onPress={onRemove} hitSlop={6}>
          <Icon name="X" size={12} color={accent} />
        </Pressable>
      )}
    </View>
  );
}

export function Label({ children, tone = "muted", size = "sm", bold, medium, lines, style }: {
  children: ReactNode;
  tone?: Tone | "fg";
  size?: "xs" | "sm" | "base" | "lg" | "xl" | "content";
  bold?: boolean;
  medium?: boolean;
  lines?: number;
  style?: { lineHeight?: number; flexShrink?: number };
}) {
  const { theme } = useEnv();
  const fontSize = fonts(theme)[size];
  return (
    <Text
      numberOfLines={lines}
      style={[{
        color: tone === "fg" ? theme.colors.foreground : toneColor(theme, tone),
        fontSize,
        lineHeight: Math.round(fontSize * 1.45),
        fontWeight: bold ? "600" : medium ? "500" : "400",
      }, style]}
    >
      {children}
    </Text>
  );
}

export function Notice({ text, title, tone = "danger", action }: {
  text: string;
  title?: string;
  tone?: Tone;
  action?: ReactNode;
}) {
  const { theme } = useEnv();
  const color = toneColor(theme, tone);
  const fs = fonts(theme);
  return (
    <View style={{
      gap: 8,
      paddingHorizontal: 13,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: alpha(color, 0.08),
      borderLeftWidth: 3,
      borderLeftColor: color,
    }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
        <View style={{ paddingTop: 2 }}>
          <Icon name={tone === "danger" ? "CircleAlert" : tone === "warning" ? "TriangleAlert" : tone === "success" ? "CircleCheck" : "Info"} size={15} color={color} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          {title ? <Text style={{ color: theme.colors.foreground, fontSize: fs.base, fontWeight: "600", lineHeight: Math.round(fs.base * 1.4) }}>{title}</Text> : null}
          <Text style={{ color: theme.colors.foreground, fontSize: fs.sm, lineHeight: Math.round(fs.sm * 1.5) }}>{text}</Text>
        </View>
      </View>
      {action ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingLeft: 24 }}>{action}</View> : null}
    </View>
  );
}

// 展示 Coding Agent 工具就绪检查结果；仅给清晰路径指引与重新检测，不自动改宿主或硬编码假深链。
function EnableProviderTools({ provider, onRecheck }: { provider: string; onRecheck(): void }) {
  const { t } = useT();
  const enable = useCall(rpc.enableTools);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function submit() {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await enable({ provider });
      onRecheck();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <View style={{ gap: 4 }}>
      <Button size="sm" kind="primary" label={t("readiness.enable", { provider })} busy={saving} onPress={submit} />
      {failed && <Label tone="danger">{t("readiness.enableFailed")}</Label>}
    </View>
  );
}

export function ReadinessBanner({
  provider, readiness, loading, onRecheck, onUseApi, showReady,
}: {
  provider: string;
  readiness?: Readiness;
  loading: boolean;
  onRecheck(): void;
  onUseApi?(): void;
  showReady?: boolean;
}) {
  const { t } = useT();
  const { theme } = useEnv();
  if (!provider) return null;
  if (loading && !readiness) {
    if (!showReady) return null;
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}>
        <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
        <Label>{t("readiness.checking")}</Label>
      </View>
    );
  }
  if (!readiness) return null;
  if (!readiness.issue) {
    if (!showReady) return null;
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}>
        <Icon name="CircleCheck" size={14} color={theme.colors.statusSuccess} />
        <Label tone="success">{t("readiness.ready", { provider })}</Label>
      </View>
    );
  }
  const keyMap = {
    host: "readiness.issueHost",
    provider: "readiness.issueProvider",
    mcp: "readiness.issueMcp",
    disabled: "readiness.issueDisabled",
    unsupported: "readiness.issueUnsupported",
    unknown: "readiness.issueUnknown",
  } as const;
  const toolsText = readiness.tools?.length
    ? `\n${t("readiness.affectedTools", { tools: readiness.tools.join(t("common.listSeparator")) })}`
    : "";
  const message = `${t(keyMap[readiness.issue], { provider })}${toolsText}`;
  return (
    <Notice
      tone={readiness.issue === "unsupported" ? "danger" : "warning"}
      title={t("readiness.title")}
      text={message}
      action={
        <>
          {readiness.issue === "provider" && !loading && (
            <EnableProviderTools key={provider} provider={provider} onRecheck={onRecheck} />
          )}
          <Button size="sm" icon="RefreshCw" label={t("readiness.recheck")} busy={loading} onPress={onRecheck} />
          {readiness.issue === "unsupported" && onUseApi && (
            <Button size="sm" kind="soft" label={t("model.useApi")} onPress={onUseApi} />
          )}
        </>
      }
    />
  );
}

// 长 Markdown 文本：全宽换行，超过阈值先展示清晰摘要，按钮独立成行绝不挤占文本。
export function ExpandableMarkdown({ text, threshold = 260 }: { text: string; threshold?: number }) {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  const clean = text.trim();
  const lines = clean.split("\n");
  const isLong = clean.length > threshold || lines.length > 6;
  const preview = singleLinePreview(lines.filter(line => !/^\s*\|/.test(line)).join(" ") || clean, threshold);

  return (
    <View style={{ width: "100%", gap: 6 }}>
      <View style={{ width: "100%" }}>
        {isLong && !expanded ? <Label tone="fg" size="base" lines={3}>{preview}</Label> : <Markdown>{clean}</Markdown>}
      </View>
      {isLong && (
        <View style={{ flexDirection: "row" }}>
          <Button
            size="sm"
            kind="ghost"
            icon={expanded ? "ChevronUp" : "ChevronDown"}
            label={t(expanded ? "common.showLess" : "common.showMore")}
            onPress={() => setExpanded(!expanded)}
          />
        </View>
      )}
    </View>
  );
}

export function Field({ label, hint, error, children }: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Label tone="fg" size="sm" bold>{label}</Label>
      {children}
      {error ? <Label tone="danger">{error}</Label> : hint ? <Label>{hint}</Label> : null}
    </View>
  );
}

export function Input(props: TextInputProps & { label: string }) {
  const { theme } = useEnv();
  const c = theme.colors;
  const { label, style, multiline, ...rest } = props;
  return (
    <TextInput
      accessibilityLabel={label}
      placeholderTextColor={c.foregroundMuted}
      multiline={multiline}
      {...rest}
      style={[{
        color: c.foreground,
        fontSize: fonts(theme).base,
        backgroundColor: c.surface1,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 9,
        minHeight: multiline ? 76 : 38,
        textAlignVertical: multiline ? "top" : "center",
      }, style]}
    />
  );
}

export function Check({ label, detail, value, onChange }: {
  label: string;
  detail?: string;
  value: boolean;
  onChange(value: boolean): void;
}) {
  const { theme } = useEnv();
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 }}
    >
      <Icon name={value ? "SquareCheck" : "Square"} size={18} color={value ? c.accent : c.foregroundMuted} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: c.foreground, fontSize: fonts(theme).base }}>{label}</Text>
        {detail ? <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: fonts(theme).sm }}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: { id: T; label: string }[];
  onChange(value: T): void;
  label: string;
}) {
  const { theme } = useEnv();
  const c = theme.colors;
  return (
    <View accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, padding: 3, borderRadius: 11, backgroundColor: c.surface1, alignSelf: "flex-start" }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.id)}
            style={{
              paddingHorizontal: 13,
              height: 30,
              justifyContent: "center",
              borderRadius: 8,
              backgroundColor: on ? c.surface2 : "transparent",
            }}
          >
            <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: fonts(theme).base, fontWeight: on ? "600" : "400" }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface PickItem {
  id: string;
  label: string;
  detail?: string;
}

export function Picker({ title, open, items, onPick, onClose, empty, selected, footer }: {
  title: string;
  open: boolean;
  items: PickItem[];
  onPick(id: string): void;
  onClose(): void;
  empty?: string;
  selected?: string[];
  footer?: ReactNode;
}) {
  const env = useEnv();
  const { theme } = env;
  const { t } = useT();
  const c = theme.colors;
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);
  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => `${i.label} ${i.detail ?? ""}`.toLowerCase().includes(q)) : items;
  return (
    <Modal title={title} open={open} onOpenChange={(next) => !next && onClose()}>
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 6 }}>
        {/* 手机弹层在独立的 Portal 内，宿主只会恢复 SDK 自带的上下文。 */}
        <EnvContext.Provider value={env}>
          {items.length > 8 && (
            <View style={{ marginBottom: 4 }}>
              <Input label={t("common.filterLabel", { title })} placeholder={t("common.filter")} value={query} onChangeText={setQuery} />
            </View>
          )}
          {shown.length === 0 && <Label>{empty ?? t("common.noOptions")}</Label>}
          {shown.map((item) => {
            const on = selected?.includes(item.id);
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                onPress={() => onPick(item.id)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingVertical: 9,
                  paddingHorizontal: 11,
                  borderRadius: 10,
                  backgroundColor: on ? c.surface2 : "transparent",
                }}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={{ color: c.foreground, fontSize: fonts(theme).base, fontWeight: on ? "600" : "400" }}>{item.label}</Text>
                  {item.detail ? <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: fonts(theme).sm }}>{item.detail}</Text> : null}
                </View>
                {on && <Icon name="Check" size={16} color={c.accent} />}
              </Pressable>
            );
          })}
          {footer}
        </EnvContext.Provider>
      </Modal.Content>
    </Modal>
  );
}

export function Select({ label, value, items, onChange, placeholder, loading, error, empty }: {
  label: string;
  value?: string;
  items: PickItem[];
  onChange(id: string): void;
  placeholder?: string;
  loading?: boolean;
  error?: string;
  empty?: string;
}) {
  const { theme } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const [open, setOpen] = useState(false);
  const current = items.find((i) => i.id === value);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => setOpen(true)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 38,
          paddingHorizontal: 12,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: error ? c.statusDanger : c.border,
          backgroundColor: c.surface1,
        }}
      >
        <Text numberOfLines={1} style={{ flex: 1, color: current || value ? c.foreground : c.foregroundMuted, fontSize: fonts(theme).base }}>
          {current?.label ?? (value || (loading ? t("common.loading") : placeholder ?? t("common.choose")))}
        </Text>
        {loading ? <ActivityIndicator size="small" color={c.foregroundMuted} /> : <Icon name="ChevronDown" size={16} color={c.foregroundMuted} />}
      </Pressable>
      <Picker
        title={label}
        open={open}
        items={items}
        selected={value ? [value] : []}
        empty={error ?? empty}
        onClose={() => setOpen(false)}
        onPick={(id) => {
          setOpen(false);
          onChange(id);
        }}
      />
    </>
  );
}

export function Collapsible({ title, subtitle, count, children, initiallyOpen = false, reveal }: {
  title: string;
  subtitle?: string;
  count?: number;
  children: ReactNode;
  initiallyOpen?: boolean;
  reveal?: string;
}) {
  const { theme } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const [open, setOpen] = useState(initiallyOpen);
  useEffect(() => {
    if (reveal) setOpen(true);
  }, [reveal]);
  return (
    <View style={{ gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(open ? "common.collapse" : "common.expand", { title })}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}
      >
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={15} color={c.foregroundMuted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: c.foreground, fontSize: fonts(theme).base, fontWeight: "500" }}>
            {title}{count !== undefined ? ` · ${count}` : ""}
          </Text>
          {subtitle && !open ? <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: fonts(theme).sm }}>{subtitle}</Text> : null}
        </View>
      </Pressable>
      {open && <View style={{ gap: 12 }}>{children}</View>}
    </View>
  );
}

export function Card({ children, tone, style }: { children: ReactNode; tone?: Tone; style?: ViewStyle }) {
  const { theme } = useEnv();
  const c = theme.colors;
  const tint = tone ? toneColor(theme, tone) : undefined;
  return (
    <View style={[{
      gap: 10,
      padding: 14,
      borderRadius: 14,
      backgroundColor: tint ? alpha(tint, 0.06) : c.surface1,
      ...(tint ? { borderLeftWidth: 3, borderLeftColor: tint } : {}),
    }, style]}>
      {children}
    </View>
  );
}

export function Page({ children }: { children: ReactNode }) {
  const { compact } = useEnv();
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: compact ? 16 : 32, alignItems: "center" }} keyboardShouldPersistTaps="handled">
      <View style={{ width: "100%", maxWidth: 680, gap: 22 }}>{children}</View>
    </ScrollView>
  );
}

export function Centered({ children }: { children: ReactNode }) {
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 }}>{children}</View>;
}

export function Avatar({ name, avatar, size = 34 }: { name: string; avatar: string; size?: number }) {
  const { theme } = useEnv();
  const c = theme.colors;
  const own = avatar.trim();
  const text = Array.from(own || name.trim()).slice(0, own ? 2 : 1).join("").toUpperCase();
  return (
    <View style={{
      width: size,
      height: size,
      borderRadius: Math.round(size * 0.34),
      backgroundColor: alpha(c.accent, 0.14),
      alignItems: "center",
      justifyContent: "center",
    }}>
      <Text style={{ color: c.accent, fontSize: Math.round(size * 0.44), fontWeight: "700" }}>{text}</Text>
    </View>
  );
}
