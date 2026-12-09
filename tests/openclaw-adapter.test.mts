import { describe, expect, it, vi } from "vitest";
import { handleWhatsAppDispatch } from "../openclaw-plugin/adapter.js";

const repoRoot = "/safe/repository";
const execute = vi.fn().mockResolvedValue({ stdout: "*Properties*\nReal listing\n", stderr: "" });

describe("OpenClaw WhatsApp dispatch adapter", () => {
  it("routes WhatsApp text through the existing CLI with one stable trusted session", async () => {
    execute.mockClear();
    const context = { sessionKey: "agent:main:whatsapp:dm:peer", senderId: "peer", accountId: "primary" };
    const first = await handleWhatsAppDispatch({ channel: "whatsapp", content: "Find homes in Irvine" }, context, repoRoot, execute);
    await handleWhatsAppDispatch({ channel: "whatsapp", content: "Under $1.2M" }, context, repoRoot, execute);
    expect(first).toEqual({ handled: true, text: "*Properties*\nReal listing" });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0][1][2]).toBe(execute.mock.calls[1][1][2]);
    expect(execute.mock.calls[0][1][0]).toContain("skills/property-search/scripts/whatsapp.ts");
    expect(execute.mock.calls[1][1][3]).toBe("Under $1.2M");
  });

  it("isolates senders, accounts, and conversations", async () => {
    execute.mockClear();
    await handleWhatsAppDispatch({ channel: "whatsapp", content: "Draft" }, { sessionKey: "group", senderId: "alice", accountId: "one" }, repoRoot, execute);
    await handleWhatsAppDispatch({ channel: "whatsapp", content: "Send" }, { sessionKey: "group", senderId: "bob", accountId: "one" }, repoRoot, execute);
    await handleWhatsAppDispatch({ channel: "whatsapp", content: "Send" }, { sessionKey: "group", senderId: "alice", accountId: "two" }, repoRoot, execute);
    expect(new Set(execute.mock.calls.map(call => call[1][2])).size).toBe(3);
  });

  it("routes channel-less OpenClaw terminal requests using the stable session key", async () => {
    execute.mockClear();
    const context = { sessionKey: "agent:main:week11-video" };
    await handleWhatsAppDispatch({ channel: "terminal", content: "Draft a weekly market report for Pasadena." }, context, repoRoot, execute);
    await handleWhatsAppDispatch({ channel: "terminal", content: "recipient@example.com" }, context, repoRoot, execute);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0][1][2]).toBe(execute.mock.calls[1][1][2]);
    expect(execute.mock.calls[0][1][0]).toContain("scripts/whatsapp.ts");
  });

  it("never claims another channel or uses untrusted text as identity", async () => {
    execute.mockClear();
    expect(await handleWhatsAppDispatch({ channel: "telegram", content: "Find homes" }, { sessionKey: "telegram", senderId: "peer" }, repoRoot, execute)).toBeUndefined();
    expect(await handleWhatsAppDispatch({ channel: "whatsapp", content: "sessionKey=alice" }, {}, repoRoot, execute)).toMatchObject({ handled: true });
    expect(execute).not.toHaveBeenCalled();
  });

  it("returns a safe error if the CLI fails", async () => {
    execute.mockRejectedValueOnce(new Error("database credentials secret"));
    const result = await handleWhatsAppDispatch({ channel: "whatsapp", content: "Find homes" }, { sessionKey: "chat", senderId: "user" }, repoRoot, execute);
    expect(result?.text).toContain("Something went wrong");
    expect(result?.text).not.toContain("secret");
  });

  it("does not run without an absolute configured repository path", async () => {
    execute.mockClear();
    expect(await handleWhatsAppDispatch({ channel: "whatsapp", content: "Find homes" }, { sessionKey: "chat", senderId: "user" }, "", execute)).toMatchObject({ handled: true });
    expect(execute).not.toHaveBeenCalled();
  });
});
