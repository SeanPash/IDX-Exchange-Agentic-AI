import { UserSession } from "../skills/property-search/session";

export type AgentName = "propertySearchAgent" | "marketStatsAgent" | "recommendationAgent" | "ragAgent" | "emailDraftAgent";
export type Intent = "search" | "market" | "recommend" | "knowledge" | "email" | "mixed" | "unknown";
export type Request = { agent: AgentName; text: string; city?: string; listingId?: string };
export type Classification = { intent: Intent; requests: Request[]; dependentEmail: boolean };

function cityFrom(text: string): string | undefined {
  const patterns = [
    /\bin\s+([A-Za-z][A-Za-z\s]*?)(?=\s+(?:under|below|with|for|and|housing|home|market|prices|sales|trends|during|over|this|last)\b|[?.!,]|$)/i,
    /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s+(?:housing|home|real estate)\s+market\b/,
    /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s+market report\b/,
    /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s+market\s+(?:prices|trends)\b/,
    /\b(?:market|prices|sales|trends)\s+(?:for|of)\s+([A-Za-z][A-Za-z\s]*?)(?=[?.!,]|$)/i,
    /\bmarket report\s+(?:for|of)\s+([A-Za-z][A-Za-z\s]*?)(?=\s+to\s+\S+@|[?.!,]|$)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern)?.[1]?.trim();
    if (match && !/^(the|a|an|this|last|previous|average|median|current)$/i.test(match)) return match;
  }
  return undefined;
}

export function classifyIntent(query: string, session?: UserSession): Classification {
  const text = query.trim();
  if (!text) return { intent: "unknown", requests: [], dependentEmail: false };
  const email = /\b(?:draft|compose|write|prepare|create)\b.*\b(?:email|e-mail|message|market report)\b|\bemail\s+draft\b|\bemail me\b/i.test(text);
  const recommend = /\b(?:similar|recommend(?:ation|ations)?|like\s+(?:the|this)\s+(?:first|second|third|listing|property))\b/i.test(text) && /\b(?:propert|home|listing|MLS|similar|recommend)/i.test(text);
  const definition = /^\s*(?:what|define|explain)\b.*\b(?:mean|definition|stand\s+for)\b/i.test(text) ||
    /^\s*what\s+is\s+(?:a|the)?\s*(?:list.to.close ratio|DOM|days on market)\s*[?.!]?\s*$/i.test(text);
  const market = /\b(?:market|median|average|trend|prices?\s+(?:are\s+|have\s+)?(?:rising|falling|changed|increased|decreased|going\s+up|going\s+down|gone\s+up|gone\s+down)|historical\s+sales|sold\s+(?:homes|properties|prices)|days\s+on\s+market|DOM\b.*\b(?:average|median)|list.to.close|comparable\s+sales)\b/i.test(text) &&
    !definition;
  const knowledge = /\b(?:what\s+(?:does|is|are)|define|explain|meaning|definition|columns?|fields?|terminology|stand\s+for)\b/i.test(text) &&
    (/\b(?:DOM|MLS|california_sold|column|field|ratio|term|mean|definition|stand\s+for|days\s+on\s+market)\b/i.test(text) || !market);
  const search = !recommend && !definition && (!email || /\b(?:find|show|search for|looking for)\b/i.test(text)) && /\b(?:find|show|search|looking\s+for|homes?|houses?|condos?|properties|listings?|under\s+\$?[\d,.]+[kKmM]?)\b/i.test(text) &&
    (!market || /\b(?:find|show|search|looking\s+for|listings?)\b/i.test(text));
  const followup = !email && !market && !knowledge && !recommend && !!session?.conversationStep &&
    (/\b(?:under|below|budget|beds?|bedrooms?|baths?|condo|townhouse|pool|view|sqft|single family|in\s+[A-Z])\b/i.test(text) || /^(?:reset|clear|start over)$/i.test(text));
  const city = cityFrom(text) || session?.city || undefined;
  const requests: Request[] = [];
  if (search || followup) {
    const clause = text.split(/\s+and\s+(?:tell|explain|what|how|is|are|draft|write|compose|prepare)\b/i)[0];
    requests.push({ agent: "propertySearchAgent", text: clause, city });
  }
  if (market) requests.push({ agent: "marketStatsAgent", text, city });
  if (recommend) requests.push({ agent: "recommendationAgent", text, listingId: text.match(/\bMLS\s*#?\s*([A-Za-z0-9-]+)\b/i)?.[1] });
  if (knowledge && !market) {
    const knowledgeClause = text.match(/\band\s+((?:what|define|explain)\b.+)$/i)?.[1] || text;
    requests.push({ agent: "ragAgent", text: knowledgeClause });
  }
  if (email) requests.push({ agent: "emailDraftAgent", text, city });
  const intents: Record<AgentName, Intent> = { propertySearchAgent: "search", marketStatsAgent: "market", recommendationAgent: "recommend", ragAgent: "knowledge", emailDraftAgent: "email" };
  return { intent: requests.length > 1 ? "mixed" : requests.length ? intents[requests[0].agent] : "unknown", requests,
    dependentEmail: email && requests.length > 1 };
}
