import { query } from "../../tools/database";
import { cosineSimilarity, getEmbeddings, normalizeEmbeddingText } from "./embeddings";
import { buildListingEmbeddingText, formatSemanticError, SemanticListing } from "./semanticSearch";

const fields = "L_ListingID, L_Address, L_City, L_Status, L_SystemPrice, L_Keyword2, LM_Dec_3, LM_Int2_3, L_Type_, L_Remarks, YearBuilt";
const round = (value: number, places = 2) => Number(value.toFixed(places));

export function listingNumber(value: unknown, allowZero = false): number | null {
  if (value == null || !["string", "number"].includes(typeof value) || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && (allowZero ? number >= 0 : number > 0) ? number : null;
}

export function structuredSimilarity(target: SemanticListing, candidate: SemanticListing): number {
  let score = 0;
  const price = listingNumber(target.L_SystemPrice), otherPrice = listingNumber(candidate.L_SystemPrice);
  if (price !== null && otherPrice !== null) {
    const difference = Math.abs(price - otherPrice);
    score += difference < 50000 ? 20 : difference < 150000 ? 12 : difference < 300000 ? 5 : 0;
  }
  const beds = listingNumber(target.L_Keyword2, true), otherBeds = listingNumber(candidate.L_Keyword2, true);
  if (beds !== null && otherBeds !== null && beds === otherBeds) score += 15;
  if (target.L_City?.trim() && candidate.L_City?.trim() && target.L_City.trim().toLowerCase() === candidate.L_City.trim().toLowerCase()) score += 15;
  const sqft = listingNumber(target.LM_Int2_3), otherSqft = listingNumber(candidate.LM_Int2_3);
  if (sqft !== null && otherSqft !== null) {
    const difference = Math.abs(sqft - otherSqft);
    score += difference < 300 ? 10 : difference < 700 ? 5 : 0;
  }
  return score;
}

export function hybridSimilarity(target: SemanticListing, candidate: SemanticListing, targetEmbedding: number[], candidateEmbedding: number[]) {
  const similarity = cosineSimilarity(targetEmbedding, candidateEmbedding);
  if (similarity === null) throw new Error("Invalid recommendation embeddings.");
  const structuredScore = structuredSimilarity(target, candidate);
  const semanticScore = similarity * 40;
  return { structuredScore, semanticScore, score: round(structuredScore + semanticScore) };
}

export async function validateWithComps(listing: SemanticListing) {
  const listPrice = listingNumber(listing.L_SystemPrice), sqft = listingNumber(listing.LM_Int2_3);
  const unavailable = (message: string, compCount = 0) => ({ compPrice: null, listPrice, compCount, deltaPct: null, message });
  if (!listing.L_City?.trim() || sqft === null) return unavailable("Price validation unavailable: missing city or valid square footage.");
  const [row] = await query<{ avg_ppsf: number | string | null; comp_count: number | string }>(`
    SELECT AVG(ClosePrice / NULLIF(LivingArea, 0)) AS avg_ppsf, COUNT(*) AS comp_count
    FROM california_sold
    WHERE City = ? AND PropertyType = 'Residential'
      AND LivingArea BETWEEN ? AND ? AND LivingArea > 0 AND ClosePrice > 0
      AND CloseDate >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
      AND CloseDate <= CURDATE()
    LIMIT 1
  `, [listing.L_City.trim(), sqft * 0.8, sqft * 1.2]);
  const count = listingNumber(row?.comp_count);
  const ppsf = listingNumber(row?.avg_ppsf);
  if (count === null || ppsf === null) return unavailable("No recent comparable sales are available under the six-month criteria.");
  const value = ppsf * sqft;
  if (!Number.isFinite(value) || value <= 0) return unavailable("Price validation unavailable: invalid comp value.", count);
  return { compPrice: round(value, 0), listPrice, compCount: count,
    deltaPct: listPrice === null ? null : round((listPrice - value) / value * 100, 1),
    message: listPrice === null ? "Percentage unavailable: missing valid listing price." : null };
}

export class RecommendationInputError extends Error {}

export async function recommendProperties(listingId: string) {
  listingId = listingId.trim();
  if (!listingId) throw new RecommendationInputError("An MLS listing ID is required.");
  const [target] = await query<SemanticListing>(`SELECT ${fields} FROM rets_property WHERE L_ListingID = ? LIMIT 1`, [listingId]);
  if (!target) throw new RecommendationInputError("The requested MLS listing was not found.");
  const conditions: string[] = [], params: (string | number)[] = [listingId];
  if (target.L_City?.trim()) { conditions.push("L_City = ?"); params.push(target.L_City.trim()); }
  if (target.L_Type_?.trim()) { conditions.push("L_Type_ = ?"); params.push(target.L_Type_.trim()); }
  const price = listingNumber(target.L_SystemPrice), sqft = listingNumber(target.LM_Int2_3);
  if (price !== null) { conditions.push("L_SystemPrice BETWEEN ? AND ?"); params.push(price * 0.5, price * 1.5); }
  if (sqft !== null) { conditions.push("LM_Int2_3 BETWEEN ? AND ?"); params.push(sqft * 0.5, sqft * 1.5); }
  if (!conditions.length) throw new RecommendationInputError("Target has insufficient city, property type, price, or square footage to select comparable candidates.");
  const rows = await query<SemanticListing>(`
    SELECT ${fields} FROM rets_property
    WHERE L_Status = 'Active' AND L_ListingID <> ? AND ${conditions.join(" AND ")}
    ORDER BY ${price !== null ? "ABS(L_SystemPrice - ?), " : ""}L_ListingID, id LIMIT 50
  `, [...params, ...(price !== null ? [price] : [])]);
  const seen = new Set([String(target.L_ListingID)]);
  const candidates = rows.filter(row => {
    const id = String(row.L_ListingID ?? "").trim();
    if (!id || seen.has(id) || row.L_Status !== "Active" || !buildListingEmbeddingText(row).trim()) return false;
    seen.add(id);
    return true;
  }).slice(0, 50);
  if (!candidates.length) return { target, candidateCount: 0, matches: [] };
  const texts = [target, ...candidates].map(row => normalizeEmbeddingText(buildListingEmbeddingText(row)));
  if (!texts[0]) throw new RecommendationInputError("Target listing has insufficient information for an embedding.");
  const uniqueTexts = [...new Set(texts)];
  const vectors = await getEmbeddings(uniqueTexts);
  const embeddings = new Map(uniqueTexts.map((text, i) => [text, vectors[i] ?? []]));
  const ranked = candidates.map((listing, i) => ({ listing,
    ...hybridSimilarity(target, listing, embeddings.get(texts[0])!, embeddings.get(texts[i + 1])!)
  })).sort((a, b) => b.score - a.score || String(a.listing.L_ListingID).localeCompare(String(b.listing.L_ListingID))).slice(0, 5);
  const matches = [];
  for (const match of ranked) matches.push({ ...match, comps: await validateWithComps(match.listing) });
  return { target, candidateCount: candidates.length, matches };
}

export function formatRecommendations(result: Awaited<ReturnType<typeof recommendProperties>>): string {
  const money = (value: unknown) => { const number = listingNumber(value); return number === null ? "Unavailable" : "$" + number.toLocaleString("en-US"); };
  const header = `Top ${result.matches.length} recommended properties similar to MLS listing ${result.target.L_ListingID}:`;
  if (!result.matches.length) return header + "\nNo usable comparable active listings found.";
  return header + "\n\n" + result.matches.map(({ listing: row, score, structuredScore, semanticScore, comps }, i) => [
    `${i + 1}. ${row.L_Address || "Address unavailable"}, ${row.L_City || "City unavailable"} (MLS ${row.L_ListingID})`,
    `Price: ${money(row.L_SystemPrice)} | ${listingNumber(row.L_Keyword2, true) ?? "?"} beds | ${listingNumber(row.LM_Dec_3, true) ?? "?"} baths | ${listingNumber(row.LM_Int2_3) ?? "?"} sq ft | Type: ${row.L_Type_ || "Unavailable"}`,
    `Similarity: ${score.toFixed(2)} | Structured: ${structuredScore}/60 | Semantic contribution: ${semanticScore.toFixed(2)}`,
    `Comp-supported price: ${money(comps.compPrice)} | Qualifying sold comps: ${comps.compCount} | ${comps.deltaPct === null ? "Percentage unavailable" : `${Math.abs(comps.deltaPct).toFixed(1)}% ${comps.deltaPct < 0 ? "below" : comps.deltaPct > 0 ? "above" : "at"} comp-supported value`}`,
    ...(comps.message ? [comps.message] : []),
  ].join("\n")).join("\n\n");
}

export function formatRecommendationError(error: unknown): string {
  if (error instanceof RecommendationInputError) return `Recommendation failure: ${error.message} No results returned.`;
  return formatSemanticError(error).replace(/^Semantic search/, "Recommendation");
}
