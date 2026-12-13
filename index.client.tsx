import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/messages";
import { SCREEN } from "./client/model";
import { SecretaryScreen } from "./client/secretary-screen";
import { SecretarySidebar } from "./client/sidebar";

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({ id: SCREEN, title: messages.message("app.name"), Component: SecretaryScreen });
  const removeItem = client.addSidebarHeaderItem({ id: SCREEN, title: messages.message("app.name"), Component: SecretarySidebar });
  return () => {
    removeItem();
    removeScreen();
  };
}
