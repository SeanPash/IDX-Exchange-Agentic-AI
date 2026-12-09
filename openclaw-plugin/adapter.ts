import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

type InboundEvent = { channel?: string; content: string };
type InboundContext = { sessionKey?: string; senderId?: string; accountId?: string };
type DispatchResult = { handled: boolean; text?: string } | undefined;

export async function handleWhatsAppDispatch(
  event: InboundEvent, context: InboundContext, repoRoot: string,
  execute: typeof run = run,
): Promise<DispatchResult> {
  // OpenClaw's `agent --agent ... --message` dispatch omits channel; route those
  // terminal requests through the same application entry point as WhatsApp.
  if (event.channel && event.channel !== "whatsapp") return undefined;
  if (!context.sessionKey || (event.channel === "whatsapp" && !context.senderId)) {
    return { handled: true, text: "This conversation could not be identified. Please try again." };
  }
  if (!repoRoot || !path.isAbsolute(repoRoot)) {
    return { handled: true, text: "The real estate assistant is unavailable. Please try again later." };
  }
  const ownerId = createHash("sha256").update(JSON.stringify([
    event.channel || "terminal", context.accountId || "default", context.sessionKey, context.senderId || "local-terminal",
  ])).digest("hex");
  try {
    const { stdout } = await execute(path.join(repoRoot, "node_modules/.bin/tsx"), [
      path.join(repoRoot, "skills/property-search/scripts/whatsapp.ts"),
      "--session", `whatsapp-${ownerId}`, event.content,
    ], { cwd: repoRoot, timeout: 120000, maxBuffer: 1024 * 1024 });
    return { handled: true, text: stdout.trim() || "The assistant could not produce a response. Please try again." };
  } catch {
    return { handled: true, text: "Something went wrong while processing your request. Please try again." };
  }
}
