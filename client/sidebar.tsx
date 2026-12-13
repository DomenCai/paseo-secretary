import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon, SidebarRow } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import type { Summary } from "../shared/secretary";
import { useSecretaries } from "./data";
import { useT } from "./messages";
import { ICON, SCREEN } from "./model";

// 侧栏每位秘书一行，状态点优先显示待决定，其次新成果、进行中。
export function SecretarySidebar({ theme, currentScreen, openScreen }: PluginSidebarItemProps) {
  const { items, error } = useSecretaries();
  const { t } = useT();
  const here = currentScreen?.screenId === SCREEN ? currentScreen.params : undefined;
  const open = (params: Record<string, string>) => openScreen({ screenId: SCREEN, params });

  if (!items?.length) {
    return (
      <SidebarRow
        icon={ICON}
        label={t("app.name")}
        active={!!here}
        onPress={() => open(items ? { view: "new" } : {})}
        trailing={error ? <Icon name="TriangleAlert" size={14} color={theme.colors.statusWarning} /> : undefined}
      />
    );
  }
  const dot = (s: Summary) => {
    const color = s.attention > 0 ? theme.colors.statusWarning
      : s.unread > 0 ? theme.colors.statusSuccess
        : s.running > 0 ? theme.colors.foregroundMuted : undefined;
    return color ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color, marginRight: 4 }} /> : undefined;
  };
  return (
    <>
      {items.map((s) => (
        <SidebarRow key={s.id} id={s.id} icon={ICON} label={s.name} active={here?.id === s.id}
          onPress={() => open({ id: s.id })} trailing={dot(s)} />
      ))}
      <SidebarRow id="new" icon="Plus" label={t("app.newSecretary")} active={here?.view === "new"} onPress={() => open({ view: "new" })} />
    </>
  );
}
