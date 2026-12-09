import dotenv from "dotenv";
import nodemailer from "nodemailer";
import { createHash } from "node:crypto";
import { EmailDraft, validRecipient } from "./drafts";

dotenv.config({ quiet: true });

function smtpTransport() {
  const user = process.env.EMAIL_USER?.trim();
  const pass = process.env.EMAIL_PASSWORD?.trim();
  if (!user || !pass || !validRecipient(user)) throw new Error("Email delivery is not configured. Set EMAIL_USER and a Gmail app password in the environment.");
  return { user, transport: nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 }) };
}

export async function sendEmail(draft: Readonly<EmailDraft>): Promise<{ messageId?: string }> {
  const fingerprint = createHash("sha256").update(JSON.stringify([draft.recipient, draft.subject, draft.body])).digest("hex");
  if (draft.status !== "sending" || draft.previewHash !== fingerprint || !draft.recipient || !validRecipient(draft.recipient) || !draft.subject.trim() || /[\r\n]/.test(draft.subject) || !draft.body.trim()) {
    throw new Error("The approved draft is invalid.");
  }
  const { user, transport } = smtpTransport();
  const result = await transport.sendMail({ from: user, to: draft.recipient, subject: draft.subject, text: draft.body });
  if (!result.accepted?.includes(draft.recipient)) throw new Error("The recipient was not accepted by SMTP.");
  return { messageId: result.messageId };
}

export async function verifyEmailConnection(): Promise<boolean> {
  const { transport } = smtpTransport();
  return transport.verify();
}
