import { classifyIntent, AgentName, Request } from "./classifyIntent";
import { agentRegistry, AgentResult } from "./agents";
import { getSession } from "../skills/property-search/session";

export type OrchestrationResult = { response: string; executed: AgentName[] };

function failure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^(ER_|E[A-Z0-9_]+|PROTOCOL_)/.test(code)) return `Database unavailable (${code}).`;
  const message = (error as Error | null)?.message || "Unknown error";
  if (/429|RESOURCE_EXHAUSTED/i.test(message)) return "Gemini quota exhausted (HTTP 429).";
  if (/Document index is missing/i.test(message)) return "The knowledge index is missing. Run index-documents.ts before asking knowledge questions.";
  if (/Gemini/i.test(message)) return "Gemini is unavailable for this request.";
  if (/Python RAG process|Unable to start Python RAG/i.test(message)) return "The Python knowledge pipeline is unavailable.";
  return "The requested data could not be retrieved.";
}

function label(agent: AgentName, city?: string): string {
  return ({ propertySearchAgent: `Properties${city ? ` in ${city}` : ""}`, marketStatsAgent: `${city || "City"} Market Trends`, recommendationAgent: "Similar Properties", ragAgent: "Real Estate Knowledge", emailDraftAgent: "Email Draft" } as Record<AgentName, string>)[agent];
}

export async function orchestrate(query: string, userId: string): Promise<OrchestrationResult> {
  if (!userId.trim()) return { response: "A session identifier is required.", executed: [] };
  const classification = classifyIntent(query, getSession(userId));
  if (!query.trim()) return { response: "Please enter a question or property request.", executed: [] };
  if (!classification.requests.length) return { response: "I can help with property searches, market statistics, similar homes, real estate definitions, and email drafts. What would you like to do?", executed: [] };
  const independent = classification.requests.filter(request => request.agent !== "emailDraftAgent");
  const completed: AgentResult[] = [];
  const blocks: string[] = [];
  const executed: AgentName[] = [];
  const outcomes = await Promise.allSettled(independent.map(async (request: Request) => {
    executed.push(request.agent);
    return agentRegistry[request.agent](request, { userId, completed: [] });
  }));
  outcomes.forEach((outcome, index) => {
    const request = independent[index];
    if (outcome.status === "fulfilled") {
      completed.push(outcome.value);
      blocks.push(`${label(request.agent, request.city)}\n\n${outcome.value.content}`);
    } else blocks.push(`${label(request.agent, request.city)}\n\nUnable to complete this part: ${failure(outcome.reason)}`);
  });
  const email = classification.requests.find(request => request.agent === "emailDraftAgent");
  if (email) {
    executed.push("emailDraftAgent");
    try {
      const result = await agentRegistry.emailDraftAgent(email, { userId, completed });
      blocks.push(result.content);
    } catch (error) { blocks.push(`Email Draft\n\nUnable to complete this part: ${failure(error)}`); }
  }
  return { response: blocks.join("\n\n"), executed };
}
