import { Request } from "../orchestration/classifyIntent";
import type { AgentResult } from "../orchestration/agents";
import { getSession } from "../skills/property-search/session";
import { searchActiveListings } from "../skills/property-search/searchActiveListings";
import { getMarketSummary } from "../skills/property-search/marketStatistics";
import { recommendProperties, validateWithComps } from "../skills/property-search/recommendProperties";
import { query } from "../tools/database";
import { createDraft, previewDraft, validRecipient } from "./drafts";
import { EmailContent, listingDigest, propertySummary, PropertyDetail, recommendationDigest, weeklyMarketReport } from "./templates";

function requestedRecipient(text: string): string | null {
  const match = text.match(/\b(?:to|for)\s+([^\s,;]+@[^\s,;]+)/i);
  if (!match) return null;
  const address = match[1].replace(/[.!?]+$/, "");
  if (!validRecipient(address)) throw new Error("The recipient email address is invalid.");
  return address;
}

function listingPosition(text: string): number {
  const ordinal = text.match(/\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(?:listing|property|home)\b/i)?.[1]?.toLowerCase();
  const positions: Record<string, number> = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4,
    "1st": 0, "2nd": 1, "3rd": 2, "4th": 3, "5th": 4 };
  return ordinal ? positions[ordinal] : 0;
}

async function propertyEmail(text: string, userId: string): Promise<EmailContent | string> {
  const id = text.match(/\bMLS\s*#?\s*([A-Za-z0-9-]+)\b/i)?.[1] || getSession(userId).lastResults?.[listingPosition(text)]?.L_ListingID;
  if (!id) return "Which displayed property or MLS listing should the email summarize?";
  const [item] = await query<PropertyDetail>(`
    SELECT L_ListingID, L_Address, L_City, L_SystemPrice, L_Keyword2, LM_Dec_3, LM_Int2_3,
      L_Type_, DaysOnMarket, AssociationFee, PoolPrivateYN, ViewYN, L_Photos
    FROM rets_property WHERE L_ListingID = ? LIMIT 1
  `, [String(id)]);
  if (!item) return "That MLS listing could not be found.";
  const comps = await validateWithComps({ L_ListingID: item.L_ListingID, L_Address: item.L_Address,
    L_City: item.L_City, L_Status: "Active", L_SystemPrice: item.L_SystemPrice,
    LM_Int2_3: item.LM_Int2_3, L_Type_: item.L_Type_ });
  return propertySummary(item, comps);
}

export async function composeEmailDraft(request: Request, userId: string, completed: AgentResult[]): Promise<string> {
  const text = request.text;
  const recipient = requestedRecipient(text);
  const session = getSession(userId);
  const recommendation = /\b(?:recommend|similar|digest of recommended)\b/i.test(text);
  const listingAlert = /\b(?:listing alert|alert email|this search|saved search)\b/i.test(text);
  const property = /\b(?:first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(?:listing|property|home)\b|\bMLS\s*#?\s*[A-Za-z0-9-]+\b/i.test(text);
  const market = /\b(?:market|housing|sales|statistics|weekly report|price trends?)\b/i.test(text);
  let content: EmailContent | string;

  if (recommendation) {
    const previous = completed.find(result => result.agent === "recommendationAgent")?.recommendations;
    if (previous) content = recommendationDigest(previous);
    else {
      const id = text.match(/\bMLS\s*#?\s*([A-Za-z0-9-]+)\b/i)?.[1] || session.lastResults?.[listingPosition(text)]?.L_ListingID;
      content = id ? recommendationDigest(await recommendProperties(String(id))) : "Which displayed listing should recommendations be based on?";
    }
  } else if (listingAlert) {
    if (!session.city) content = "Start a property search first so the listing digest can use your saved preferences.";
    else {
      const { city, maxPrice, beds, baths, sqft, type, pool, hasView, maxHoa } = session;
      const listings = await searchActiveListings({ city, maxPrice, beds, baths, sqft, type, pool, hasView, maxHoa }, 1, 5);
      content = listingDigest(city, listings, { maxPrice, beds, type });
    }
  } else if (property) content = await propertyEmail(text, userId);
  else if (market) {
    const marketResult = completed.find(result => result.agent === "marketStatsAgent");
    if (marketResult && /requested reporting period cannot be answered/i.test(marketResult.content)) {
      return "The requested reporting period is unavailable, so no market email draft was created.";
    }
    const city = request.city || session.city;
    if (!city) content = "Which city should the market report cover?";
    else {
      const previous = marketResult?.marketSummary;
      const summary = previous === undefined ? await getMarketSummary(city) : previous;
      content = weeklyMarketReport(city, summary);
      if (!/\bweekly\b/i.test(text)) content.subject = `${city} market summary`;
    }
  } else content = "Please specify a market report, saved-search listing digest, property summary, or recommendation digest.";

  if (typeof content === "string") return content;
  const draft = await createDraft(userId, recipient, content.subject, content.body);
  return previewDraft(draft);
}
