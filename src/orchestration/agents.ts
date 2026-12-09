import { AgentName, Request } from "./classifyIntent";
import { handlePropertySearch } from "../skills/property-search/conversationalSearch";
import { getSession, updateSession } from "../skills/property-search/session";
import { searchActiveListings } from "../skills/property-search/searchActiveListings";
import { formatPropertyCards } from "../skills/property-search/formatPropertyCards";
import { semanticSearch, formatSemanticResults } from "../skills/property-search/semanticSearch";
import { getMarketSummary, formatMarketSummary } from "../skills/property-search/marketStatistics";
import { getSoldComps } from "../skills/property-search/getSoldComps";
import { recommendProperties, formatRecommendations } from "../skills/property-search/recommendProperties";
import { runRag } from "../rag/bridge";

export type AgentResult = { agent: AgentName; content: string; listings?: Awaited<ReturnType<typeof searchActiveListings>>; semanticMatches?: Awaited<ReturnType<typeof semanticSearch>>["matches"]; recommendations?: Awaited<ReturnType<typeof recommendProperties>> };
export type AgentContext = { userId: string; completed: AgentResult[] };
type Agent = (request: Request, context: AgentContext) => Promise<AgentResult>;

const propertySearchAgent: Agent = async (request, { userId }) => {
  const description = /\b(?:charming|character|cozy|modern|spacious|mountain|natural light|quiet|luxury|style)\b/i.test(request.text);
  if (description && !/\bunder\s+\$?[\d,.]+[kKmM]?\b/i.test(request.text)) {
    const result = await semanticSearch(request.text);
    updateSession(userId, { lastResults: result.matches.map(({ listing }) => ({ L_ListingID: listing.L_ListingID })) as Awaited<ReturnType<typeof searchActiveListings>> });
    return { agent: "propertySearchAgent", content: formatSemanticResults(result), semanticMatches: result.matches };
  }
  const response = await handlePropertySearch(userId, request.text);
  if (response === "What property type or minimum number of bedrooms would you like?") {
    const { city, maxPrice, lastResults, conversationStep, ...preferences } = getSession(userId);
    if (city && maxPrice !== null) {
      const listings = await searchActiveListings({ city, maxPrice, ...preferences });
      updateSession(userId, { lastResults: listings });
      return { agent: "propertySearchAgent", content: formatPropertyCards(listings), listings };
    }
  }
  const listings = getSession(userId).lastResults;
  return { agent: "propertySearchAgent", content: response,
    ...(listings && response === formatPropertyCards(listings) ? { listings } : {}) };
};

const marketStatsAgent: Agent = async request => {
  const city = request.city;
  if (!city) return { agent: "marketStatsAgent", content: "Which city would you like market statistics for?" };
  if (/\b(?:in|during|for)\s+(?:20\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+20\d{2})\b|\b(?:last|past|previous)\s+\d+\s+(?:months?|years?)\b/i.test(request.text)) {
    return { agent: "marketStatsAgent", content: "Market statistics currently support only the previous 12 completed calendar months. The requested reporting period cannot be answered from this summary." };
  }
  if (/\b(?:sold comps|comparable sales|recent sales)\b/i.test(request.text)) {
    const rows = await getSoldComps(city);
    return { agent: "marketStatsAgent", content: rows.length ? `Historical residential sales in ${city} (previous 12 months):\n` + rows.map(row => `${row.UnparsedAddress || "Address unavailable"} | ${row.CloseDate} | ${row.ClosePrice == null ? "Price unavailable" : "$" + Number(row.ClosePrice).toLocaleString("en-US")}`).join("\n") : `No residential sold comps found for ${city} in the previous 12 months.` };
  }
  const summary = await getMarketSummary(city);
  const formatted = formatMarketSummary(city, summary);
  return { agent: "marketStatsAgent", content: summary ? `${formatted}\nAverage sold price: $${summary.averageClosePrice.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : formatted };
};

const recommendationAgent: Agent = async (request, { userId }) => {
  const results = getSession(userId).lastResults;
  const ordinal = request.text.match(/\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(?:listing|property|home)\b/i)?.[1]?.toLowerCase();
  const position = ordinal ? ({ first: 0, second: 1, third: 2, fourth: 3, fifth: 4, "1st": 0, "2nd": 1, "3rd": 2, "4th": 3, "5th": 4 } as Record<string, number>)[ordinal] : 0;
  const id = request.listingId || results?.[position]?.L_ListingID;
  if (!id) return { agent: "recommendationAgent", content: "Which MLS listing would you like similar properties for?" };
  const result = await recommendProperties(String(id));
  const formatted = formatRecommendations(result).replace(/^Similarity:.*\n/gm, "");
  return { agent: "recommendationAgent", content: formatted, recommendations: result };
};

const ragAgent: Agent = async request => {
  const result = await runRag({ action: "answer", question: request.text });
  const answer = String(result.answer || "").trim();
  if (!answer) throw new Error("The knowledge answer was empty.");
  const sources = Array.isArray(result.sources) ? result.sources.filter((source): source is string => typeof source === "string" && !!source.trim()) : [];
  return { agent: "ragAgent", content: sources.length && !/\bSources?:/i.test(answer) ? `${answer}\n\nSources: ${sources.join(", ")}` : answer };
};

const emailDraftAgent: Agent = async (request, { userId, completed }) => {
  const market = completed.find(result => result.agent === "marketStatsAgent");
  const search = completed.find(result => result.agent === "propertySearchAgent");
  if (/\b(?:market|prices?|trends?|statistics|sales)\b/i.test(request.text) && !market) {
    return { agent: "emailDraftAgent", content: "The requested market information was unavailable, so no market email draft was created." };
  }
  const listing = getSession(userId).lastResults?.[0];
  const city = request.city || getSession(userId).city || listing?.L_City || undefined;
  let material = market?.content || search?.content;
  if (!material && listing) material = [listing.L_Address || "Address unavailable", listing.L_City || "City unavailable", `MLS ${listing.L_ListingID}`, `Price: ${listing.price == null ? "Unavailable" : "$" + Number(listing.price).toLocaleString("en-US")}`, `${listing.beds ?? "?"} beds | ${listing.baths ?? "?"} baths | ${listing.sqft ?? "?"} sq ft`].join("\n");
  if (!material) return { agent: "emailDraftAgent", content: "Please provide a city, property search, or previously discussed listing to summarize in the email draft." };
  const recipient = request.text.match(/\bto\s+([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i)?.[1];
  const subject = market ? `${city || "Housing"} market summary` : `${city || "Property"} property summary`;
  return { agent: "emailDraftAgent", content: `Email draft (not sent)\n${recipient ? `To: ${recipient}\n` : ""}Subject: ${subject}\n\nHello,\n\n${material}\n\nBest regards` };
};

export const agentRegistry: Record<AgentName, Agent> = { propertySearchAgent, marketStatsAgent, recommendationAgent, ragAgent, emailDraftAgent };
