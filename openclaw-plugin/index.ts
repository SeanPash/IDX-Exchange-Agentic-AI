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
    api.on("before_agent_reply", async (event, context) => {
      if (context.agentId !== "main" || context.channelId) return;
      api.logger.info(`terminal route: session=${Boolean(context.sessionKey)} trigger=${context.trigger}`);
      const result = await handleWhatsAppDispatch({ channel: "terminal", content: event.cleanedBody },
        { sessionKey: context.sessionKey }, repoRoot);
      return result?.handled ? { handled: true, reply: { text: result.text } } : undefined;
    }, { eligibleTriggers: ["user"], timeoutMs: 125000 });
  },
});
