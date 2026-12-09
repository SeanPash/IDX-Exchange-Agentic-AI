import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

export type DraftStatus = "pending_approval" | "sending" | "sent" | "cancelled" | "failed";
export type EmailDraft = {
  id: string;
  ownerId: string;
  recipient: string | null;
  subject: string;
  body: string;
  status: DraftStatus;
  createdAt: string;
  updatedAt: string;
  previewHash: string;
  messageId?: string;
};
export type EmailSender = (draft: Readonly<EmailDraft>) => Promise<{ messageId?: string }>;

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const recipientPattern = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?)+$/i;

function ownerDirectory(ownerId: string): string {
  if (!ownerId.trim()) throw new Error("A conversation identifier is required.");
  return path.join(os.tmpdir(), `idx-exchange-week11-email-${createHash("sha256").update(ownerId).digest("hex")}`);
}

function draftFile(ownerId: string, id: string): string {
  if (!idPattern.test(id)) throw new Error("Invalid draft identifier.");
  return path.join(ownerDirectory(ownerId), `${id}.json`);
}

function fingerprint(draft: Pick<EmailDraft, "recipient" | "subject" | "body">): string {
  return createHash("sha256").update(JSON.stringify([draft.recipient, draft.subject, draft.body])).digest("hex");
}

export function validRecipient(value: string): boolean {
  return value.length <= 254 && !/[\r\n\s,;]/.test(value) && recipientPattern.test(value);
}

function validText(value: string): boolean {
  return !!value.trim() && !/[\r\n]/.test(value);
}

async function writeDraft(draft: EmailDraft): Promise<void> {
  const file = draftFile(draft.ownerId, draft.id);
  const temp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(draft), { mode: 0o600 });
  await fs.rename(temp, file);
}

export async function getDraft(ownerId: string, id: string): Promise<EmailDraft | null> {
  try {
    const draft = JSON.parse(await fs.readFile(draftFile(ownerId, id), "utf8")) as EmailDraft;
    return draft.ownerId === ownerId && draft.id === id ? draft : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("Draft storage is unavailable.");
  }
}

export async function listDrafts(ownerId: string): Promise<EmailDraft[]> {
  let names: string[];
  try { names = await fs.readdir(ownerDirectory(ownerId)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("Draft storage is unavailable.");
  }
  const drafts = await Promise.all(names.filter(name => idPattern.test(name.slice(0, -5)) && name.endsWith(".json"))
    .map(name => getDraft(ownerId, name.slice(0, -5))));
  return drafts.filter((draft): draft is EmailDraft => draft !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createDraft(ownerId: string, recipient: string | null, subject: string, body: string): Promise<EmailDraft> {
  if (recipient !== null && !validRecipient(recipient)) throw new Error("The recipient email address is invalid.");
  if (!validText(subject) || subject.length > 200 || !body.trim()) throw new Error("The email subject or body is invalid.");
  await fs.mkdir(ownerDirectory(ownerId), { recursive: true, mode: 0o700 });
  const now = new Date().toISOString();
  const draft: EmailDraft = { id: randomUUID(), ownerId, recipient, subject, body, status: "pending_approval",
    createdAt: now, updatedAt: now, previewHash: fingerprint({ recipient, subject, body }) };
  await writeDraft(draft);
  return draft;
}

async function locked<T>(ownerId: string, id: string, operation: () => Promise<T>): Promise<T> {
  const lock = `${draftFile(ownerId, id)}.lock`;
  try { await fs.mkdir(lock); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("This draft is already being processed. Please check its status before trying again.");
    throw new Error("Draft storage is unavailable.");
  }
  try { return await operation(); }
  finally { await fs.rmdir(lock); }
}

export async function selectDraft(ownerId: string, id?: string): Promise<EmailDraft | null> {
  if (id) return getDraft(ownerId, id);
  const drafts = await listDrafts(ownerId);
  const pending = drafts.filter(draft => draft.status === "pending_approval");
  if (pending.length > 1) throw new Error(`Multiple drafts are pending. Specify a draft ID: ${pending.map(draft => draft.id).join(", ")}.`);
  return pending[0] || (drafts.length === 1 ? drafts[0] : null);
}

export async function editDraft(ownerId: string, id: string, updates: { recipient?: string; subject?: string; body?: string }): Promise<EmailDraft> {
  return locked(ownerId, id, async () => {
    const draft = await getDraft(ownerId, id);
    if (!draft || draft.status !== "pending_approval") throw new Error("This draft cannot be edited.");
    const recipient = updates.recipient === undefined ? draft.recipient : updates.recipient.trim();
    const subject = updates.subject === undefined ? draft.subject : updates.subject.trim();
    const body = updates.body === undefined ? draft.body : updates.body;
    if (recipient !== null && !validRecipient(recipient)) throw new Error("The recipient email address is invalid.");
    if (!validText(subject) || subject.length > 200 || !body.trim()) throw new Error("The email subject or body is invalid.");
    const next = { ...draft, recipient, subject, body, updatedAt: new Date().toISOString() };
    next.previewHash = fingerprint(next);
    await writeDraft(next);
    return next;
  });
}

export async function cancelDraft(ownerId: string, id: string): Promise<EmailDraft> {
  return locked(ownerId, id, async () => {
    const draft = await getDraft(ownerId, id);
    if (!draft) throw new Error("No matching draft was found for this conversation.");
    if (draft.status !== "pending_approval") throw new Error(`This draft is ${draft.status.replace(/_/g, " ")} and cannot be cancelled.`);
    const next: EmailDraft = { ...draft, status: "cancelled", updatedAt: new Date().toISOString() };
    await writeDraft(next);
    return next;
  });
}

export function explicitEmailAction(message: string): { action: "send" | "cancel"; id?: string } | null {
  const text = message.trim();
  const send = text.match(/^(?:send|approve and send) this email\.?$/i);
  if (send) return { action: "send" };
  const sendId = text.match(/^send draft ([0-9a-f-]{36})\.?$/i);
  if (sendId && idPattern.test(sendId[1])) return { action: "send", id: sendId[1] };
  if (/^cancel this email\.?$/i.test(text)) return { action: "cancel" };
  const cancelId = text.match(/^cancel draft ([0-9a-f-]{36})\.?$/i);
  if (cancelId && idPattern.test(cancelId[1])) return { action: "cancel", id: cancelId[1] };
  return null;
}

export async function approveAndSend(ownerId: string, message: string, sender: EmailSender): Promise<string> {
  const action = explicitEmailAction(message);
  if (action?.action !== "send") return "An explicit 'Send this email' or 'Send draft ID' instruction is required.";
  const selected = await selectDraft(ownerId, action.id);
  if (!selected) return "No pending email draft was found for this conversation.";
  let claimed: EmailDraft;
  try {
    claimed = await locked(ownerId, selected.id, async () => {
      const current = await getDraft(ownerId, selected.id);
      if (!current) throw new Error("No matching draft was found for this conversation.");
      if (current.status === "sending") throw new Error("Delivery status is uncertain. Do not resend this draft; reconcile it first.");
      if (current.status !== "pending_approval") throw new Error(`This draft is ${current.status} and cannot be sent again.`);
      if (!current.recipient || !validRecipient(current.recipient)) throw new Error("Add a valid recipient and review the draft before sending.");
      if (!validText(current.subject) || !current.body.trim() || current.previewHash !== fingerprint(current)) throw new Error("Draft content changed. Review the updated draft before sending.");
      const next: EmailDraft = { ...current, status: "sending", updatedAt: new Date().toISOString() };
      await writeDraft(next);
      return next;
    });
  } catch (error) { return (error as Error).message; }
  try {
    const delivered = await sender(claimed);
    try {
      await locked(ownerId, claimed.id, async () => {
        await writeDraft({ ...claimed, status: "sent", messageId: delivered.messageId, updatedAt: new Date().toISOString() });
      });
      return `Email draft ${claimed.id} was sent to ${claimed.recipient}.`;
    } catch { return "Delivery may have succeeded, but its status could not be saved. Do not resend this draft; reconcile the delivery first."; }
  } catch {
    try {
      await locked(ownerId, claimed.id, async () => {
        await writeDraft({ ...claimed, status: "failed", updatedAt: new Date().toISOString() });
      });
    } catch { return "Email delivery could not be confirmed and its status is uncertain. Do not resend this draft."; }
    return "Email delivery was not confirmed. This draft will not be retried automatically.";
  }
}

export function previewDraft(draft: EmailDraft): string {
  return ["Email Draft", `Draft ID: ${draft.id}`, `To: ${draft.recipient || "Recipient needed"}`,
    `Subject: ${draft.subject}`, "", draft.body, "", "Status: Pending approval",
    draft.recipient ? 'Reply "Send this email" to approve, or "Cancel this email" to discard it.'
      : "Provide a recipient email address to view the complete draft before approval."].join("\n");
}
