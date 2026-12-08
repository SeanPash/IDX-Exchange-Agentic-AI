import { orchestrate } from "../../../src/orchestration/orchestrate";
import { loadSession, saveSession } from "../../../src/orchestration/sessionStore";
import { closeDatabase } from "../../../src/tools/database";

async function main() {
  const args = process.argv.slice(2);
  let userId = "local", debug = false;
  const queryParts: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--session") {
      if (!args[i + 1]) throw new Error("--session requires an identifier.");
      userId = args[++i];
    } else if (args[i] === "--debug") debug = true;
    else queryParts.push(args[i]);
  }
  if (!queryParts.length) throw new Error('Usage: orchestrate.ts [--session "<id>"] [--debug] "<query>"');
  await loadSession(userId);
  const result = await orchestrate(queryParts.join(" "), userId);
  await saveSession(userId);
  process.stdout.write(result.response + "\n");
  if (debug) process.stderr.write(`Agents: ${result.executed.join(", ") || "none"}\n`);
}

main().catch(error => {
  const message = (error as Error).message;
  process.stderr.write(`Orchestration failed: ${/^(Usage:|--session|Unable to load session)/.test(message) ? message : "Unable to complete request."}\n`);
  process.exitCode = 1;
}).finally(async () => { await closeDatabase(); });
