import { runRag } from "../../../src/rag/bridge";

async function main() {
  const question = process.argv.slice(2).join(" ").trim();
  if (!question) throw new Error("Usage: npx tsx skills/property-search/scripts/rag-answer.ts '<question>'");
  const result = await runRag({ action: "answer", question });
  process.stdout.write(`${result.answer}\n`);
}

main().catch(error => { process.stderr.write(`RAG answer failed: ${error.message}\n`); process.exitCode = 1; });
