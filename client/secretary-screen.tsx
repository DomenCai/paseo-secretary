import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, View } from "react-native";
import { Chat } from "./chat";
import { useDetail, useSecretaries } from "./data";
import { useT } from "./messages";
import { SCREEN } from "./model";
import { CreateSecretary, SettingsView } from "./settings";
import { Avatar, Badge, Button, Centered, EnvContext, Label, Notice, useEnv, type Env } from "./ui";

// 宿主标题栏和底部安全区不属于插件。按窗口坐标只补偿仍被键盘遮挡的部分。
function useKeyboardInset() {
  const frame = useRef<View>(null);
  const [bottom, setBottom] = useState(0);
  const [top, setTop] = useState<number>();
  const measure = () => frame.current?.measureInWindow((_, y, __, height) => setBottom(y + height));

  useEffect(() => {
    if (Platform.OS === "web") return;
    setTop(Keyboard.metrics()?.screenY);
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", (event) => {
      measure();
      setTop(event.endCoordinates.screenY);
    });
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setTop(undefined));
    return () => { show.remove(); hide.remove(); };
  }, []);

  return { frame, onLayout: Platform.OS === "web" ? undefined : measure, inset: top === undefined ? 0 : Math.max(0, bottom - top) };
}

export function SecretaryScreen({ theme, layout, navigation, host, params: route, openScreen }: PluginScreenProps) {
  const { frame, onLayout, inset } = useKeyboardInset();
  // 宿主的主机切换器会沿用旧 URL 参数，不能拿另一台主机的秘书 ID 查询。
  const params = route.host && route.host !== host.id ? {} : route;
  const env = useMemo<Env>(() => ({
    theme,
    compact: layout.compact,
    navigation,
    go: (next) => openScreen({ screenId: SCREEN, params: { ...next, host: host.id } }),
  }), [theme, layout.compact, navigation, openScreen, host.id]);

  return (
    <EnvContext.Provider key={host.id} value={env}>
      <View ref={frame} onLayout={onLayout} style={{ flex: 1, paddingBottom: inset, backgroundColor: theme.colors.surface0 }}>
        {params.view === "new"
          ? <CreateSecretary />
          : params.id
            // 按秘书 ID 重建整棵视图，草稿、引用、附件和请求结果都不会串到另一位秘书。
            ? <SecretaryView key={params.id} id={params.id} settings={params.view === "settings"} />
            : <Home />}
      </View>
    </EnvContext.Provider>
  );
}

function SecretaryView({ id, settings }: { id: string; settings: boolean }) {
  const { go } = useEnv();
  const { t } = useT();
  const state = useDetail(id);
  const { detail, error } = state;
  if (!detail) {
    if (!error) return <Loading />;
    return (
      <Centered>
        <Notice text={t("home.openFailed", { message: error })} />
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button label={t("common.retry")} icon="RefreshCw" onPress={state.refresh} />
          <Button kind="ghost" label={t("home.backToList")} onPress={() => go({})} />
        </View>
      </Centered>
    );
  }
  return settings ? <SettingsView key={detail.secretary.id} detail={detail} /> : <Chat state={state} detail={detail} />;
}

function Home() {
  const { theme, compact, go } = useEnv();
  const { items, error, refresh } = useSecretaries();
  const { t } = useT();
  const c = theme.colors;

  if (!items) {
    if (!error) return <Loading />;
    return (
      <Centered>
        <Notice text={t("home.loadFailed", { message: error })} />
        <Button label={t("common.retry")} icon="RefreshCw" onPress={refresh} />
      </Centered>
    );
  }
  if (items.length === 0) return <CreateSecretary intro />;

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: compact ? 16 : 36, alignItems: "center" }}>
      <View style={{ width: "100%", maxWidth: 680, gap: 18 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Label tone="fg" size="xl" bold>{t("app.name")}</Label>
            <Label size="sm">{t("home.subtitle")}</Label>
          </View>
          <Button kind="primary" size="sm" icon="Plus" label={t("app.newSecretary")} onPress={() => go({ view: "new" })} />
        </View>

        {error && <Notice text={t("home.refreshFailed", { message: error })} />}

        <View style={{ gap: 10 }}>
          {items.map((s) => {
            const hasBadges = s.attention > 0 || s.unread > 0 || s.running > 0;
            return (
              <Pressable
                key={s.id}
                accessibilityRole="button"
                accessibilityLabel={t("home.open", { name: s.name })}
                onPress={() => go({ id: s.id })}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 14,
                  paddingHorizontal: 16,
                  paddingVertical: 14,
                  borderRadius: 14,
                  backgroundColor: c.surface1,
                }}
              >
                <Avatar name={s.name} avatar={s.avatar} size={40} />
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <Label tone="fg" size="base" bold lines={1}>{s.name}</Label>
                  <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    {s.attention > 0 && <Badge label={t("home.hasDecisions")} tone="warning" />}
                    {s.running > 0 && <Badge label={t("home.hasRunning")} tone="accent" />}
                    {s.unread > 0 && <Badge label={t("home.hasResults")} tone="success" />}
                    {!hasBadges && <Label size="xs">{t("home.idle")}</Label>}
                  </View>
                </View>
                <Icon name="ChevronRight" size={16} color={c.foregroundMuted} />
              </Pressable>
            );
          })}
        </View>
      </View>
    </ScrollView>
  );
}
