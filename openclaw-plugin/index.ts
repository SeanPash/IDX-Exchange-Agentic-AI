import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { handleWhatsAppDispatch } from "./adapter";

export default definePluginEntry({
  id: "idx-exchange-whatsapp",
  name: "IDX Exchange WhatsApp",
  description: "Route admitted WhatsApp messages to the existing TypeScript orchestrator",
  register(api) {
    const repoRoot = (api.pluginConfig as { repoRoot?: string } | undefined)?.repoRoot || "";
    api.on("before_dispatch", (event, context) => handleWhatsAppDispatch(event, context, repoRoot),
      { priority: 100, timeoutMs: 125000 });
  },
});
