import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import nodemailer from "nodemailer";
import { EmailDraft } from "../src/email/drafts";
import { sendEmail, verifyEmailConnection } from "../src/email/transport";

vi.mock("nodemailer", () => ({ default: { createTransport: vi.fn() } }));

const draft = { id: "00000000-0000-0000-0000-000000000001", ownerId: "test", recipient: "reader@example.com",
  subject: "Market report", body: "Actual report body", status: "sending", createdAt: "2026-12-09T00:00:00.000Z",
  updatedAt: "2026-12-09T00:00:00.000Z",
  previewHash: createHash("sha256").update(JSON.stringify(["reader@example.com", "Market report", "Actual report body"])).digest("hex") } as EmailDraft;

describe("Week 11 SMTP boundary", () => {
  const oldUser = process.env.EMAIL_USER, oldPassword = process.env.EMAIL_PASSWORD;
  const sendMail = vi.fn(), verify = vi.fn();
  beforeEach(() => {
    process.env.EMAIL_USER = "sender@example.com";
    process.env.EMAIL_PASSWORD = "test-app-password";
    vi.mocked(nodemailer.createTransport).mockReset().mockReturnValue({ sendMail, verify } as never);
    sendMail.mockReset().mockResolvedValue({ accepted: ["reader@example.com"], messageId: "mock-id" });
    verify.mockReset().mockResolvedValue(true);
  });
  afterEach(() => {
    if (oldUser === undefined) delete process.env.EMAIL_USER; else process.env.EMAIL_USER = oldUser;
    if (oldPassword === undefined) delete process.env.EMAIL_PASSWORD; else process.env.EMAIL_PASSWORD = oldPassword;
  });

  it("uses only the approved draft fields and plain text", async () => {
    expect(await sendEmail(draft)).toEqual({ messageId: "mock-id" });
    expect(sendMail).toHaveBeenCalledWith({ from: "sender@example.com", to: "reader@example.com",
      subject: "Market report", text: "Actual report body" });
  });

  it("rejects unclaimed drafts and header injection before transport", async () => {
    await expect(sendEmail({ ...draft, status: "pending_approval" })).rejects.toThrow("invalid");
    await expect(sendEmail({ ...draft, subject: "Hello\r\nBcc:other@example.com" })).rejects.toThrow("invalid");
    await expect(sendEmail({ ...draft, recipient: "reader@example.com,other@example.com" })).rejects.toThrow("invalid");
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("requires configured app-password credentials but does not expose them", async () => {
    delete process.env.EMAIL_PASSWORD;
    await expect(sendEmail(draft)).rejects.toThrow("not configured");
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("verifies SMTP without sending mail", async () => {
    expect(await verifyEmailConnection()).toBe(true);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(sendMail).not.toHaveBeenCalled();
  });
});
