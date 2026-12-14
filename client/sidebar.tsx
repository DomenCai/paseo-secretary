import { useHosts, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { useSecretaries } from "./data";
import { useT } from "./messages";
import { ICON, SCREEN } from "./model";
import { fonts } from "./ui";

export function SecretarySidebar({ theme, layout, host, currentScreen, openScreen }: PluginSidebarItemProps) {
  const { items, error } = useSecretaries();
  const { t } = useT();
  const hosts = useHosts();
  const duplicate = hosts.some((h) => h.serverId !== host.id && h.label === host.label);
  const label = duplicate ? `${host.label} · ${host.id.slice(-4)}` : host.label;
  const c = theme.colors;
  const fs = fonts(theme);
  const here = currentScreen?.screenId === SCREEN ? currentScreen.params : undefined;
  const open = (params: Record<string, string>) => openScreen({ screenId: SCREEN, params: { ...params, host: host.id } });
  const height = layout.compact ? 44 : 32;
  const action = error ? t("common.retry") : items ? t("app.newSecretary") : t("common.loading");

  return (
    <View style={{ paddingVertical: 2, marginHorizontal: layout.compact ? 0 : 8, gap: 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} · ${action}`}
        onPress={() => open(items && !error ? { view: "new" } : {})}
        style={{
          minHeight: height,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 8,
          borderRadius: 8,
          backgroundColor: here?.view === "new" ? c.surface2 : "transparent",
        }}
      >
        <Icon name="Monitor" size={15} color={c.foregroundMuted} />
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foreground, fontSize: fs.base, fontWeight: "600" }}>
            {host.label}
          </Text>
          {duplicate && <Text style={{ color: c.foregroundMuted, fontSize: fs.sm }}>{host.id.slice(-4)}</Text>}
        </View>
        <Icon name={error ? "RefreshCw" : "Plus"} size={14} color={c.foregroundMuted} />
        <Text style={{ color: c.foregroundMuted, fontSize: fs.sm }}>{action}</Text>
      </Pressable>

      {items?.map((s) => {
        const active = here?.id === s.id;
        const color = s.attention ? c.statusWarning : s.unread ? c.statusSuccess : s.running ? c.accent : undefined;
        return (
          <Pressable
            key={s.id}
            accessibilityRole="button"
            accessibilityLabel={`${label} · ${s.name}`}
            accessibilityState={{ selected: active }}
            onPress={() => open({ id: s.id })}
            style={{
              minHeight: height,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingLeft: 24,
              paddingRight: 10,
              borderRadius: 8,
              backgroundColor: active ? c.surface2 : "transparent",
            }}
          >
            <Icon name={ICON} size={15} color={active ? c.accent : c.foregroundMuted} />
            <Text numberOfLines={1} style={{ flex: 1, fontSize: fs.base, fontWeight: active ? "600" : "400", color: c.foreground }}>
              {s.name}
            </Text>
            {color && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />}
          </Pressable>
        );
      })}
    </View>
  );
}
