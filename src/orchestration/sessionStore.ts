import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getSession, updateSession, UserSession } from "../skills/property-search/session";

function fileFor(userId: string): string {
  const digest = createHash("sha256").update(userId).digest("hex");
  return path.join(os.tmpdir(), `idx-exchange-week9-session-${digest}.json`);
}

export async function loadSession(userId: string): Promise<void> {
  try {
    const saved: unknown = JSON.parse(await fs.readFile(fileFor(userId), "utf8"));
    if (!saved || typeof saved !== "object") return;
    const data = saved as Partial<UserSession>;
    if (typeof data.conversationStep !== "number" || !Number.isSafeInteger(data.conversationStep) || data.conversationStep < 0) return;
    const base = getSession(userId);
    const fields = Object.keys(base) as (keyof UserSession)[];
    const clean = Object.fromEntries(fields.filter(key => key in data).map(key => [key, data[key]])) as Partial<UserSession>;
    if (Array.isArray(data.lastResults)) clean.lastResults = data.lastResults;
    updateSession(userId, clean);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Unable to load session context.");
  }
}

export async function saveSession(userId: string): Promise<void> {
  const file = fileFor(userId);
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify(getSession(userId)), { mode: 0o600 });
  await fs.rename(temp, file);
}
