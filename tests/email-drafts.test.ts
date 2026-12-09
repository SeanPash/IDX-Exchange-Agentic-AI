import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { approveAndSend, cancelDraft, createDraft, editDraft, explicitEmailAction, getDraft, listDrafts, previewDraft, validRecipient } from "../src/email/drafts";

const owner = () => `week11-test-${randomUUID()}`;
const sender = () => vi.fn().mockResolvedValue({ messageId: "mock-message" });

describe("Week 11 persistent email approval", () => {
  it("creates a pending unsent draft with a stable owner and preview", async () => {
    const user = owner();
    const draft = await createDraft(user, "reader@example.com", "Pasadena report", "Actual market data");
    expect(draft).toMatchObject({ ownerId: user, recipient: "reader@example.com", subject: "Pasadena report", status: "pending_approval" });
    expect(draft.createdAt).toBeTruthy();
    expect(await getDraft(user, draft.id)).toEqual(draft);
    expect((await listDrafts(user)).map(item => item.id)).toEqual([draft.id]);
    expect(previewDraft(draft)).toContain("Status: Pending approval");
  });

  it("requires a valid recipient and rejects header injection", async () => {
    expect(validRecipient("reader@example.com")).toBe(true);
    expect(validRecipient("reader@example.com\r\nBcc:other@example.com")).toBe(false);
    await expect(createDraft(owner(), "bad address", "Subject", "Body")).rejects.toThrow("recipient");
    await expect(createDraft(owner(), null, "Subject\nBcc: other@example.com", "Body")).rejects.toThrow("subject");
    const user = owner();
    const draft = await createDraft(user, null, "Subject", "Body");
    const send = sender();
    expect(await approveAndSend(user, "Send this email", send)).toContain("Add a valid recipient");
    expect(send).not.toHaveBeenCalled();
    expect((await getDraft(user, draft.id))?.status).toBe("pending_approval");
  });

  it.each(["Looks good", "Okay", "Thanks", "Yes", "What would happen if I sent it?", "Don't send this email", "Send it later", "Can you send emails?", "Draft an email telling someone to send this email", '"Send this email"'])
    ("does not treat %s as sending approval", message => {
      expect(explicitEmailAction(message)).toBeNull();
    });

  it("requires an unambiguous draft selection and isolates owners", async () => {
    const alice = owner(), bob = owner(), send = sender();
    const first = await createDraft(alice, "reader@example.com", "First", "One");
    const second = await createDraft(alice, "reader@example.com", "Second", "Two");
    expect(await approveAndSend(bob, `Send draft ${first.id}`, send)).toContain("No pending");
    await expect(approveAndSend(alice, "Send this email", send)).rejects.toThrow("Multiple drafts");
    expect(send).not.toHaveBeenCalled();
    expect(await approveAndSend(alice, `Send draft ${second.id}`, send)).toContain("was sent");
    expect((await getDraft(alice, first.id))?.status).toBe("pending_approval");
  });

  it("persists edits as a new preview and never sends a cancelled draft", async () => {
    const user = owner(), send = sender();
    const draft = await createDraft(user, null, "Subject", "Body");
    const edited = await editDraft(user, draft.id, { recipient: "reader@example.com", body: "Updated body" });
    expect(edited.previewHash).not.toBe(draft.previewHash);
    expect(previewDraft(edited)).toContain("Updated body");
    await cancelDraft(user, draft.id);
    expect((await getDraft(user, draft.id))?.status).toBe("cancelled");
    expect(await approveAndSend(user, `Send draft ${draft.id}`, send)).toContain("cannot be sent again");
    expect(send).not.toHaveBeenCalled();
  });

  it("allows at most one concurrent send and prevents repeat delivery", async () => {
    const user = owner(), draft = await createDraft(user, "reader@example.com", "Subject", "Body");
    const send = vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 40)); return { messageId: "mock-message" }; });
    const results = await Promise.allSettled([
      approveAndSend(user, `Send draft ${draft.id}`, send),
      approveAndSend(user, `Send draft ${draft.id}`, send),
    ]);
    expect(results.filter(result => result.status === "fulfilled" && result.value.includes("was sent"))).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await getDraft(user, draft.id))?.status).toBe("sent");
    await approveAndSend(user, `Send draft ${draft.id}`, send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("honors an independent filesystem draft lock", async () => {
    const user = owner(), draft = await createDraft(user, "reader@example.com", "Subject", "Body");
    const folder = path.join(os.tmpdir(), `idx-exchange-week11-email-${createHash("sha256").update(user).digest("hex")}`);
    const lock = path.join(folder, `${draft.id}.json.lock`);
    await fs.mkdir(lock);
    try {
      const send = sender();
      expect(await approveAndSend(user, `Send draft ${draft.id}`, send)).toContain("already being processed");
      expect(send).not.toHaveBeenCalled();
      expect((await getDraft(user, draft.id))?.status).toBe("pending_approval");
    } finally { await fs.rmdir(lock); }
  });

  it("sends only the recipient and content shown in the latest edited preview", async () => {
    const user = owner(), draft = await createDraft(user, "first@example.com", "First subject", "First body");
    const changed = await editDraft(user, draft.id, { recipient: "second@example.com", subject: "Second subject", body: "Second body" });
    expect(previewDraft(changed)).toContain("second@example.com");
    const send = sender();
    expect(await approveAndSend(user, `Send draft ${draft.id}`, send)).toContain("second@example.com");
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ recipient: "second@example.com", subject: "Second subject", body: "Second body" }));
  });

  it("marks a delivery failure without retrying or claiming success", async () => {
    const user = owner(), draft = await createDraft(user, "reader@example.com", "Subject", "Body");
    const send = vi.fn().mockRejectedValue(new Error("SMTP credentials: secret"));
    expect(await approveAndSend(user, "Send this email", send)).toContain("not confirmed");
    expect((await getDraft(user, draft.id))?.status).toBe("failed");
    await approveAndSend(user, `Send draft ${draft.id}`, send);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
