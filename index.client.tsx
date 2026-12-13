import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/messages";
import { SCREEN } from "./client/model";
import { SecretaryScreen } from "./client/secretary-screen";
import { SecretarySidebar } from "./client/sidebar";

export default function contribute(client: PluginClientContext) {
  const title = messages.message("app.name");
  const removeScreen = client.addScreen({ id: SCREEN, title, Component: SecretaryScreen });
  let stopped = false;
  let removeItem: (() => void) | undefined;
  // Paseo 会合并同名侧栏入口。按 daemon 分开注册，保留各自的 RPC、订阅和页面导航。
  const register = (id: string) => {
    if (!stopped) removeItem = client.addSidebarHeaderItem({ id, title, Component: SecretarySidebar });
  };
  void client.paseo.hosts.list().then(({ self }) => {
    // 入口 ID 只允许小写字母、数字和分隔符，serverId 区分大小写。
    const key = Array.from(self.serverId, c => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    register(SCREEN + "-" + key);
  }, () => register(SCREEN));
  return () => {
    stopped = true;
    removeItem?.();
    removeScreen();
  };
}
