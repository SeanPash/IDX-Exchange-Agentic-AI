import { classifyIntent, AgentName, Request } from "./classifyIntent";
import { agentRegistry, AgentResult } from "./agents";
import { getSession } from "../skills/property-search/session";
import { approveAndSend, cancelDraft, editDraft, explicitEmailAction, previewDraft, selectDraft, validRecipient } from "../email/drafts";
import { sendEmail } from "../email/transport";

export type OrchestrationSection = { agent: AgentName; heading: string; content: string; listings?: AgentResult["listings"]; semanticMatches?: AgentResult["semanticMatches"]; recommendations?: AgentResult["recommendations"] };
export type OrchestrationResult = { response: string; executed: AgentName[]; sections?: OrchestrationSection[] };

function failure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^(ER_|E[A-Z0-9_]+|PROTOCOL_)/.test(code)) return `Database unavailable (${code}).`;
  const message = (error as Error | null)?.message || "Unknown error";
  if (/429|RESOURCE_EXHAUSTED/i.test(message)) return "Gemini quota exhausted (HTTP 429).";
  if (/Document index is missing/i.test(message)) return "The knowledge index is missing. Run index-documents.ts before asking knowledge questions.";
  if (/Gemini/i.test(message)) return "Gemini is unavailable for this request.";
  if (/The recipient email address is invalid/i.test(message)) return "The recipient email address is invalid.";
  if (/Python RAG process|Unable to start Python RAG/i.test(message)) return "The Python knowledge pipeline is unavailable.";
  return "The requested data could not be retrieved.";
}

function label(agent: AgentName, city?: string): string {
  return ({ propertySearchAgent: `Properties${city ? ` in ${city}` : ""}`, marketStatsAgent: `${city || "City"} Market Trends`, recommendationAgent: "Similar Properties", ragAgent: "Real Estate Knowledge", emailDraftAgent: "Email Draft" } as Record<AgentName, string>)[agent];
}

export async function orchestrate(query: string, userId: string): Promise<OrchestrationResult> {
  if (!userId.trim()) return { response: "A session identifier is required.", executed: [] };
  if (!query.trim()) return { response: "Please enter a question or property request.", executed: [] };
  const action = explicitEmailAction(query);
  const address = query.trim().match(/^(?:my email is\s+)?([^\s]+@[^\s]+)[.!?]?$/i)?.[1];
  const edit = query.trim().match(/^(?:change|set)\s+(?:draft\s+([0-9a-f-]{36})\s+)?(recipient|subject|body)\s+to\s+(.+)$/i);
  if (action || address || edit) {
    let content: string;
    try {
      if (action?.action === "send") content = await approveAndSend(userId, query, sendEmail);
      else if (action?.action === "cancel") {
        const draft = await selectDraft(userId, action.id);
        content = draft ? `Email draft ${(await cancelDraft(userId, draft.id)).id} was cancelled. No email was sent.`
          : "No pending email draft was found for this conversation.";
      } else {
        const id = edit?.[1];
        const selected = await selectDraft(userId, id);
        if (!selected) content = "No pending email draft was found for this conversation.";
        else {
          const field = edit ? edit[2].toLowerCase() : "recipient";
          const value = edit ? edit[3].trim() : address!;
          if (field === "recipient" && !validRecipient(value)) content = "The recipient email address is invalid.";
          else content = previewDraft(await editDraft(userId, selected.id, { [field]: value }));
        }
      }
    } catch (error) {
      const message = (error as Error).message;
      content = /^(Multiple drafts|The recipient email address|This draft|No matching draft|Draft content changed|Add a valid recipient)/.test(message)
        ? message : "The email workflow is unavailable. Please try again.";
    }
    return { response: content, executed: ["emailDraftAgent"], sections: [{ agent: "emailDraftAgent", heading: "Email", content }] };
  }
  const classification = classifyIntent(query, getSession(userId));
  if (!classification.requests.length) return { response: "I can help with property searches, market statistics, similar homes, real estate definitions, and email drafts. What would you like to do?", executed: [] };
  const independent = classification.requests.filter(request => request.agent !== "emailDraftAgent");
  const completed: AgentResult[] = [];
  const blocks: string[] = [];
  const executed: AgentName[] = [];
  const sections: OrchestrationSection[] = [];
  const failed = new Set<AgentName>();
  const outcomes = await Promise.allSettled(independent.map(async (request: Request) => {
    executed.push(request.agent);
    return agentRegistry[request.agent](request, { userId, completed: [] });
  }));
  outcomes.forEach((outcome, index) => {
    const request = independent[index];
    if (outcome.status === "fulfilled") {
      completed.push(outcome.value);
      const heading = outcome.value.semanticMatches ? "Properties matching your description" : label(request.agent, request.city);
      sections.push({ ...outcome.value, heading });
      blocks.push(`${heading}\n\n${outcome.value.content}`);
    } else {
      failed.add(request.agent);
      const heading = label(request.agent, request.city);
      const content = `Unable to complete this part: ${failure(outcome.reason)}`;
      sections.push({ agent: request.agent, heading, content });
      blocks.push(`${heading}\n\n${content}`);
    }
  });
  const email = classification.requests.find(request => request.agent === "emailDraftAgent");
  if (email) {
    executed.push("emailDraftAgent");
    try {
      const requiredFailure = (failed.has("marketStatsAgent") && /\b(?:market|housing|sales|statistics|report|price trends?)\b/i.test(email.text)) ||
        (failed.has("recommendationAgent") && /\b(?:recommend|similar)\b/i.test(email.text)) ||
        (failed.has("propertySearchAgent") && /\b(?:listing alert|this search|saved search)\b/i.test(email.text));
      if (requiredFailure) throw new Error("A required data source failed, so no email draft was created.");
      const result = await agentRegistry.emailDraftAgent(email, { userId, completed });
      sections.push({ ...result, heading: "Email Draft" });
      blocks.push(result.content);
    } catch (error) {
      const content = (error as Error).message === "A required data source failed, so no email draft was created."
        ? (error as Error).message : `Unable to complete this part: ${failure(error)}`;
      sections.push({ agent: "emailDraftAgent", heading: "Email Draft", content });
      blocks.push(`Email Draft\n\n${content}`);
    }
  }
  return { response: blocks.join("\n\n"), executed, sections };
}
