import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View, type TextInputProps } from "react-native";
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
    sm: f?.sm ?? 12, base: f?.base ?? 14, lg: f?.lg ?? 16, xl: f?.xl ?? 20,
    content: f?.content ?? f?.base ?? 14,
  };
}

export function toneColor(theme: Theme, tone: Tone) {
  const c = theme.colors;
  return {
    muted: c.foregroundMuted, accent: c.accent, success: c.statusSuccess,
    warning: c.statusWarning, danger: c.statusDanger,
  }[tone];
}

type ButtonKind = "default" | "primary" | "danger" | "ghost";
export function Button({
  label, icon, onPress, kind = "default", disabled, busy, iconOnly, badge,
}: {
  label: string; icon?: string; onPress(): void; kind?: ButtonKind; disabled?: boolean;
  busy?: boolean; iconOnly?: boolean; badge?: number;
}) {
  const { theme } = useEnv();
  const c = theme.colors;
  const fs = fonts(theme);
  const fg = kind === "primary" ? c.accentForeground : kind === "danger" ? c.statusDanger : c.foreground;
  const bg = kind === "primary" ? c.accent : kind === "ghost" ? "transparent" : c.surface2;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!(disabled || busy) }}
      disabled={disabled || busy}
      onPress={onPress}
      hitSlop={4}
      style={{
        flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
        minHeight: 32, paddingHorizontal: iconOnly ? 8 : 12, borderRadius: 8,
        backgroundColor: bg, opacity: disabled ? 0.45 : 1,
      }}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={16} color={fg} /> : null}
      {!iconOnly && <Text style={{ color: fg, fontSize: fs.base, fontWeight: kind === "primary" ? "600" : "500" }}>{label}</Text>}
      {!!badge && (
        <View style={{ minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: c.statusWarning, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: c.surface0, fontSize: 11, fontWeight: "700" }}>{badge}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Badge({ label, tone = "muted" }: { label: string; tone?: Tone }) {
  const { theme } = useEnv();
  const color = toneColor(theme, tone);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ color, fontSize: fonts(theme).sm }}>{label}</Text>
    </View>
  );
}

export function Chip({ label, icon, onPress, onRemove }: { label: string; icon?: string; onPress?(): void; onRemove?(): void }) {
  const { theme } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const body = (
    <>
      {icon && <Icon name={icon} size={12} color={c.foregroundMuted} />}
      <Text numberOfLines={1} style={{ color: c.foreground, fontSize: fonts(theme).sm, maxWidth: 220 }}>{label}</Text>
    </>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 8, paddingRight: onRemove ? 4 : 8, height: 24, borderRadius: 12, backgroundColor: c.surface2 }}>
      {onPress ? (
        <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {body}
        </Pressable>
      ) : body}
      {onRemove && (
        <Pressable accessibilityRole="button" accessibilityLabel={t("common.remove", { label })} onPress={onRemove} hitSlop={6}>
          <Icon name="X" size={12} color={c.foregroundMuted} />
        </Pressable>
      )}
    </View>
  );
}

export function Label({ children, tone = "muted", size = "sm", bold, lines }: {
  children: ReactNode; tone?: Tone | "fg"; size?: "sm" | "base" | "lg" | "xl"; bold?: boolean; lines?: number;
}) {
  const { theme } = useEnv();
  return (
    <Text
      numberOfLines={lines}
      style={{
        color: tone === "fg" ? theme.colors.foreground : toneColor(theme, tone),
        fontSize: fonts(theme)[size], fontWeight: bold ? "600" : "400",
      }}
    >
      {children}
    </Text>
  );
}

export function Notice({ text, tone = "danger", action }: { text: string; tone?: Tone; action?: ReactNode }) {
  const { theme } = useEnv();
  const color = toneColor(theme, tone);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: color, backgroundColor: theme.colors.surface1 }}>
      <Icon name={tone === "danger" ? "CircleAlert" : "Info"} size={16} color={color} />
      <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: fonts(theme).sm }}>{text}</Text>
      {action}
    </View>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Label tone="fg" bold>{label}</Label>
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
        color: c.foreground, fontSize: fonts(theme).base, backgroundColor: c.surface1,
        borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 10,
        paddingVertical: 8, minHeight: multiline ? 72 : 36, textAlignVertical: multiline ? "top" : "center",
      }, style]}
    />
  );
}

export function Check({ label, detail, value, onChange }: { label: string; detail?: string; value: boolean; onChange(value: boolean): void }) {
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
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.foreground, fontSize: fonts(theme).base }}>{label}</Text>
        {detail ? <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: fonts(theme).sm }}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { id: T; label: string }[]; onChange(value: T): void; label: string;
}) {
  const { theme } = useEnv();
  const c = theme.colors;
  return (
    <View accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.id)}
            style={{ paddingHorizontal: 12, height: 32, justifyContent: "center", borderRadius: 8, borderWidth: 1, borderColor: on ? c.accent : c.border, backgroundColor: on ? c.surface2 : "transparent" }}
          >
            <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: fonts(theme).base }}>{o.label}</Text>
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

// 列表选择框：选项多于 8 个时提供筛选，空列表给出说明。
export function Picker({ title, open, items, onPick, onClose, empty, selected, footer }: {
  title: string; open: boolean; items: PickItem[]; onPick(id: string): void; onClose(): void;
  empty?: string; selected?: string[]; footer?: ReactNode;
}) {
  const env = useEnv();
  const { theme } = env;
  const { t } = useT();
  const c = theme.colors;
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => `${i.label} ${i.detail ?? ""}`.toLowerCase().includes(q)) : items;
  return (
    <Modal title={title} open={open} onOpenChange={(next) => !next && onClose()}>
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 8 }}>
        {/* 手机弹层在独立的 Portal 内，宿主只会恢复 SDK 自带的上下文。 */}
        <EnvContext.Provider value={env}>
          {items.length > 8 && <Input label={t("common.filterLabel", { title })} placeholder={t("common.filter")} value={query} onChangeText={setQuery} />}
          {shown.length === 0 && <Label>{empty ?? t("common.noOptions")}</Label>}
          {shown.map((item) => {
            const on = selected?.includes(item.id);
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                onPress={() => onPick(item.id)}
                style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, backgroundColor: on ? c.surface2 : "transparent" }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.foreground, fontSize: fonts(theme).base }}>{item.label}</Text>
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
  label: string; value?: string; items: PickItem[]; onChange(id: string): void; placeholder?: string;
  loading?: boolean; error?: string; empty?: string;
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
        style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: error ? c.statusDanger : c.border, backgroundColor: c.surface1 }}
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

export function Section({ title, count, children, initiallyOpen = true, reveal, trailing }: {
  title: string; count?: number; children: ReactNode; initiallyOpen?: boolean; reveal?: string; trailing?: ReactNode;
}) {
  const { theme } = useEnv();
  const { t } = useT();
  const c = theme.colors;
  const [open, setOpen] = useState(initiallyOpen);
  useEffect(() => {
    if (reveal) setOpen(true);
  }, [reveal]);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(open ? "common.collapse" : "common.expand", { title })}
          onPress={() => setOpen(!open)}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 }}
        >
          <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={c.foregroundMuted} />
          <Text style={{ color: c.foregroundMuted, fontSize: fonts(theme).sm, fontWeight: "600" }}>
            {title}{count !== undefined ? ` ${count}` : ""}
          </Text>
        </Pressable>
        {trailing}
      </View>
      {open && children}
    </View>
  );
}

export function Card({ children, tone }: { children: ReactNode; tone?: Tone }) {
  const { theme } = useEnv();
  const c = theme.colors;
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 10, backgroundColor: c.surface1, borderWidth: 1, borderColor: tone ? toneColor(theme, tone) : c.border }}>
      {children}
    </View>
  );
}

export function Page({ children }: { children: ReactNode }) {
  const { compact } = useEnv();
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: compact ? 16 : 32, alignItems: "center" }} keyboardShouldPersistTaps="handled">
      <View style={{ width: "100%", maxWidth: 720, gap: 20 }}>{children}</View>
    </ScrollView>
  );
}

export function Centered({ children }: { children: ReactNode }) {
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 }}>{children}</View>;
}

export function Avatar({ name, avatar, size = 32 }: { name: string; avatar: string; size?: number }) {
  const { theme } = useEnv();
  const c = theme.colors;
  const own = avatar.trim();
  const text = Array.from(own || name.trim()).slice(0, own ? 2 : 1).join("").toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: c.foreground, fontSize: size * 0.45, fontWeight: "600" }}>{text}</Text>
    </View>
  );
}
