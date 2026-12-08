import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ child: undefined as any, args: [] as string[], options: {} as any }));
vi.mock("node:child_process", () => ({
  spawn: vi.fn((_command: string, args: string[], options: unknown) => {
    state.args = args;
    state.options = options;
    const child: any = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin.on("data", (buffer: Buffer) => { child.input = (child.input || "") + buffer.toString(); });
    state.child = child;
    return child;
  }),
}));

import { runRag } from "../src/rag/bridge";

afterEach(() => vi.clearAllMocks());

describe("Python RAG subprocess protocol", () => {
  it("sends structured JSON in stdin using separate executable arguments", async () => {
    const pending = runRag({ action: "answer", question: "What does DOM mean?" });
    expect(state.args).toEqual(["-m", "src.rag.pipeline"]);
    expect(state.options.shell).toBeUndefined();
    expect(JSON.parse(state.child.input)).toEqual({ action: "answer", question: "What does DOM mean?" });
    state.child.stdout.write(JSON.stringify({ ok: true, answer: "Grounded", sources: ["Docs"] }));
    state.child.emit("close", 0);
    await expect(pending).resolves.toMatchObject({ answer: "Grounded", sources: ["Docs"] });
  });

  it("surfaces structured Python errors", async () => {
    const pending = runRag({ action: "answer", question: "x" });
    state.child.stdout.write(JSON.stringify({ ok: false, error: "Index missing." }));
    state.child.emit("close", 1);
    await expect(pending).rejects.toThrow("Index missing.");
  });

  it("rejects malformed stdout and process startup errors", async () => {
    const invalid = runRag({ action: "answer" });
    state.child.stdout.write("not-json");
    state.child.emit("close", 1);
    await expect(invalid).rejects.toThrow("invalid JSON");
    const failed = runRag({ action: "answer" });
    state.child.emit("error", new Error("missing python"));
    await expect(failed).rejects.toThrow("Create the project venv");
  });
});
