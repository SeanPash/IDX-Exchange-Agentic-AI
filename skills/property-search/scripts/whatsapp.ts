import { onWhatsAppMessage } from "../../../src/orchestration/whatsapp";
import { loadSession, saveSession } from "../../../src/orchestration/sessionStore";
import { closeDatabase } from "../../../src/tools/database";

async function main() {
  const args = process.argv.slice(2);
  let sessionId = "local";
  const message: string[] = [];
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--session") {
      if (!args[index + 1]) throw new Error("--session requires an identifier.");
      sessionId = args[++index];
    } else message.push(args[index]);
  }
  if (!message.length) throw new Error('Usage: whatsapp.ts [--session "<id>"] "<message>"');
  await loadSession(sessionId);
  const response = await onWhatsAppMessage(message.join(" "), sessionId);
  await saveSession(sessionId);
  process.stdout.write(response + "\n");
}

main().catch(error => {
  const message = (error as Error).message;
  process.stderr.write(`${/^(Usage:|--session)/.test(message) ? message : "Unable to complete request."}\n`);
  process.exitCode = 1;
}).finally(async () => { await closeDatabase(); });
