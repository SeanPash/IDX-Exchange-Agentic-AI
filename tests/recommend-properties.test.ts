import { beforeEach, expect, it, vi } from "vitest";
import { query } from "../src/tools/database";
import * as embeddings from "../src/skills/property-search/embeddings";
import { buildListingEmbeddingText, SemanticListing } from "../src/skills/property-search/semanticSearch";
import { recommendProperties, structuredSimilarity, hybridSimilarity, validateWithComps, formatRecommendations, formatRecommendationError, listingNumber } from "../src/skills/property-search/recommendProperties";

vi.mock("../src/tools/database", () => ({ query: vi.fn() }));
vi.mock("../src/skills/property-search/embeddings", async importOriginal => ({ ...await importOriginal<typeof embeddings>(), getEmbeddings: vi.fn() }));
const home = (id = "target", changes: Partial<SemanticListing> = {}): SemanticListing => ({ L_ListingID: id, L_Status: "Active", L_City: "Irvine", L_Address: "1 Main St", L_SystemPrice: 1000000, L_Keyword2: 3, LM_Dec_3: 2, LM_Int2_3: 2000, L_Type_: "Residential", L_Remarks: `Home ${id}`, ...changes });
beforeEach(() => { vi.mocked(query).mockReset(); vi.mocked(embeddings.getEmbeddings).mockReset(); });

it.each([[49999,20],[50000,12],[149999,12],[150000,5],[299999,5],[300000,0]])("price threshold %s awards %s", (difference, points) => {
  expect(structuredSimilarity(home(), home("x", { L_SystemPrice: 1000000 + difference }))).toBe(40 + points);
});
it.each([[299,10],[300,5],[699,5],[700,0]])("sqft threshold %s awards %s", (difference, points) => {
  expect(structuredSimilarity(home(), home("x", { LM_Int2_3: 2000 + difference }))).toBe(50 + points);
});
it("scores bedrooms and cities with valid numeric strings and normalized names", () => {
  expect(structuredSimilarity(home(), home("x", { L_Keyword2: "3", L_City: " irvine " }))).toBe(60);
  expect(structuredSimilarity(home(), home("x", { L_Keyword2: 4, L_City: "Pasadena" }))).toBe(30);
});
it("does not award points for missing, zero or invalid numeric data", () => {
  const empty = home("x", { L_City: null, L_SystemPrice: null, L_Keyword2: null, LM_Int2_3: null });
  expect(structuredSimilarity(empty, empty)).toBe(0);
  for (const value of [undefined, null, "", " ", NaN, Infinity, -1, 0, "bad", false]) expect(listingNumber(value)).toBeNull();
  expect(structuredSimilarity(home("x", { L_Keyword2: 0 }), home("y", { L_Keyword2: "0" }))).toBe(60);
});
it("uses Week 6 cosine for exact 60/40 scoring and rounds only the final sum", () => {
  const spy = vi.spyOn(embeddings, "cosineSimilarity");
  const score = hybridSimilarity(home(), home("x"), [1, 1], [1, 0]);
  expect(spy).toHaveBeenCalledWith([1, 1], [1, 0]);
  expect(score.structuredScore).toBe(60);
  expect(score.semanticScore).toBeCloseTo(40 * Math.SQRT1_2);
  expect(score.score).toBe(88.28);
  expect(() => hybridSimilarity(home(), home(), [], [])).toThrow("Invalid");
  spy.mockRestore();
});
it("retrieves the target with parameters, filters active candidates, excludes target, ranks and limits to five", async () => {
  const candidates = Array.from({ length: 7 }, (_, i) => home(String(i)));
  vi.mocked(query).mockResolvedValueOnce([home()]).mockResolvedValueOnce([home(), home("sold", { L_Status: "Sold" }), ...candidates]).mockResolvedValue([{ avg_ppsf: 400, comp_count: 2 }]);
  vi.mocked(embeddings.getEmbeddings).mockResolvedValue([[1,0], ...candidates.map((_, i) => [i + 1, 1])]);
  const result = await recommendProperties(" target ");
  expect(result.matches.map(x => x.listing.L_ListingID)).toEqual(["6","5","4","3","2"]);
  expect(result.candidateCount).toBe(7);
  expect(result.matches.every((x, i) => i === 0 || x.score <= result.matches[i - 1].score)).toBe(true);
  expect(query).toHaveBeenNthCalledWith(1, expect.stringContaining("WHERE L_ListingID = ? LIMIT 1"), ["target"]);
  const [sql, params] = vi.mocked(query).mock.calls[1];
  for (const text of ["L_Status = 'Active'", "L_ListingID <> ?", "L_City = ?", "L_Type_ = ?", "LIMIT 50", "ABS(L_SystemPrice - ?)"]) expect(sql).toContain(text);
  expect(params).toEqual(["target", "Irvine", "Residential", 500000, 1500000, 1000, 3000, 1000000]);
  expect(embeddings.getEmbeddings).toHaveBeenCalledExactlyOnceWith([home(), ...candidates].map(buildListingEmbeddingText));
  expect(formatRecommendations(result)).toContain("Top 5 recommended properties similar to MLS listing target:");
  expect(formatRecommendations(result)).toContain("25.0% above");
});
it("deduplicates candidates and identical embedding text in one batch", async () => {
  vi.mocked(query).mockResolvedValueOnce([home()]).mockResolvedValueOnce([home("a", { L_Remarks: "Home target" }), home("a")]).mockResolvedValue([]);
  vi.mocked(embeddings.getEmbeddings).mockResolvedValue([[1,0]]);
  const result = await recommendProperties("target");
  expect(result.matches).toHaveLength(1);
  expect(embeddings.getEmbeddings).toHaveBeenCalledExactlyOnceWith([buildListingEmbeddingText(home())]);
  expect(formatRecommendations(result)).toContain("No recent comparable sales");
});
it("never interpolates an arbitrary listing ID into SQL", async () => {
  const id = "x' OR 1=1 --";
  vi.mocked(query).mockResolvedValue([]);
  await expect(recommendProperties(id)).rejects.toThrow("not found");
  expect(vi.mocked(query).mock.calls[0][0]).not.toContain(id);
  expect(vi.mocked(query).mock.calls[0][1]).toEqual([id]);
});
it("calculates actual comp value and signed percentage with six-month parameterized criteria", async () => {
  vi.mocked(query).mockResolvedValue([{ avg_ppsf: "600", comp_count: "3" }]);
  expect(await validateWithComps(home())).toEqual({ compPrice: 1200000, listPrice: 1000000, compCount: 3, deltaPct: -16.7, message: null });
  const [sql, params] = vi.mocked(query).mock.calls[0];
  for (const part of ["AVG(ClosePrice / NULLIF(LivingArea, 0))", "COUNT(*)", "City = ?", "PropertyType = 'Residential'", "LivingArea BETWEEN ? AND ?", "ClosePrice > 0", "LivingArea > 0", "DATE_SUB(CURDATE(), INTERVAL 6 MONTH)", "CloseDate <= CURDATE()", "LIMIT 1"]) expect(sql).toContain(part);
  expect(params).toEqual(["Irvine",1600,2400]);
});
it.each([{ rows: [] }, { rows: [{ avg_ppsf: null, comp_count: 0 }] }, { rows: [{ avg_ppsf: 0, comp_count: 2 }] }])("reports absent or invalid comps without fabricated values $rows", async ({ rows }) => {
  vi.mocked(query).mockResolvedValue(rows);
  expect(await validateWithComps(home())).toMatchObject({ compPrice: null, compCount: 0, deltaPct: null, message: expect.stringContaining("No recent") });
});
it("handles missing listing inputs without division by zero", async () => {
  expect(await validateWithComps(home("x", { LM_Int2_3: 0 }))).toMatchObject({ compPrice: null, deltaPct: null });
  expect(query).not.toHaveBeenCalled();
  vi.mocked(query).mockResolvedValue([{ avg_ppsf: 500, comp_count: 2 }]);
  expect(await validateWithComps(home("x", { L_SystemPrice: null }))).toMatchObject({ compPrice: 1000000, listPrice: null, deltaPct: null });
});
it("handles missing targets and insufficient information", async () => {
  await expect(recommendProperties(" ")).rejects.toThrow("required");
  expect(query).not.toHaveBeenCalled();
  vi.mocked(query).mockResolvedValueOnce([]);
  await expect(recommendProperties("missing")).rejects.toThrow("not found");
  vi.mocked(query).mockResolvedValueOnce([{ L_ListingID: "empty" }]);
  await expect(recommendProperties("empty")).rejects.toThrow("insufficient");
});
it("returns empty candidates without API calls", async () => {
  vi.mocked(query).mockResolvedValueOnce([home()]).mockResolvedValueOnce([]);
  const result = await recommendProperties("target");
  expect(result.matches).toEqual([]);
  expect(embeddings.getEmbeddings).not.toHaveBeenCalled();
  expect(formatRecommendations(result)).toContain("No usable");
});
it("propagates database, embedding, and comp failures without invented results or secrets", async () => {
  vi.mocked(query).mockRejectedValueOnce({ code: "ECONNREFUSED", message: "secret" });
  await expect(recommendProperties("target")).rejects.toMatchObject({ code: "ECONNREFUSED" });
  expect(formatRecommendationError({ code: "ECONNREFUSED", message: "secret" })).toContain("ECONNREFUSED");
  expect(formatRecommendationError(new Error("secret"))).not.toContain("secret");
  vi.mocked(query).mockResolvedValueOnce([home()]).mockResolvedValueOnce([home("a")]);
  vi.mocked(embeddings.getEmbeddings).mockRejectedValueOnce(new embeddings.GeminiEmbeddingError("api", 429));
  await expect(recommendProperties("target")).rejects.toThrow("HTTP 429");
  vi.mocked(query).mockResolvedValueOnce([home()]).mockResolvedValueOnce([home("a")]).mockRejectedValueOnce(new Error("comp database failure"));
  vi.mocked(embeddings.getEmbeddings).mockResolvedValue([[1,0],[1,0]]);
  await expect(recommendProperties("target")).rejects.toThrow("comp database failure");
});
