import { spawn } from "node:child_process";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ quiet: true });

export type RagResult = Record<string, unknown>;

export function runRag(payload: Record<string, unknown>): Promise<RagResult> {
  const root = process.cwd();
  const python = process.env.PYTHON_EXECUTABLE || path.join(root, "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return new Promise((resolve, reject) => {
    const child = spawn(python, ["-m", "src.rag.pipeline"], { cwd: root, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", data => { stdout += data; });
    child.stderr.setEncoding("utf8").on("data", data => { stderr += data; });
    child.on("error", () => reject(new Error(`Unable to start Python RAG process. Create the project venv and install requirements.txt${stderr ? `: ${stderr.trim()}` : "."}`)));
    child.on("close", code => {
      let response: RagResult;
      try { response = JSON.parse(stdout); }
      catch { return reject(new Error(`Python RAG process returned invalid JSON${code === 0 ? "." : ` (exit ${code})`}${stderr ? `: ${stderr.trim()}` : ""}`)); }
      if (code !== 0 || response.ok !== true) return reject(new Error(String(response.error || `Python RAG process failed (exit ${code}).`)));
      resolve(response);
    });
    child.stdin.end(JSON.stringify(payload));
  });
}
