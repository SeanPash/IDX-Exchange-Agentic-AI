import { beforeEach, describe, expect, it, vi } from "vitest";
import { classifyIntent } from "../src/orchestration/classifyIntent";
import { orchestrate } from "../src/orchestration/orchestrate";
import { agentRegistry } from "../src/orchestration/agents";
import { clearSession, getSession, updateSession } from "../src/skills/property-search/session";
import { handlePropertySearch } from "../src/skills/property-search/conversationalSearch";
import { getMarketSummary } from "../src/skills/property-search/marketStatistics";
import { recommendProperties } from "../src/skills/property-search/recommendProperties";
import { runRag } from "../src/rag/bridge";
import { searchActiveListings } from "../src/skills/property-search/searchActiveListings";
import { loadSession, saveSession } from "../src/orchestration/sessionStore";

vi.mock("../src/tools/database", () => ({ query: vi.fn() }));
vi.mock("../src/skills/property-search/conversationalSearch", () => ({ handlePropertySearch: vi.fn() }));
vi.mock("../src/skills/property-search/marketStatistics", async importOriginal => {
  const original = await importOriginal<typeof import("../src/skills/property-search/marketStatistics")>();
  return { ...original, getMarketSummary: vi.fn() };
});
vi.mock("../src/skills/property-search/recommendProperties", async importOriginal => {
  const original = await importOriginal<typeof import("../src/skills/property-search/recommendProperties")>();
  return { ...original, recommendProperties: vi.fn() };
});
vi.mock("../src/rag/bridge", () => ({ runRag: vi.fn() }));
vi.mock("../src/skills/property-search/searchActiveListings", () => ({ searchActiveListings: vi.fn() }));

const listing = { L_ListingID: "42", L_Address: "1 Main St", L_City: "Irvine", price: 900000, beds: 3, baths: 2, sqft: 1500 };

describe("Week 9 classification", () => {
  it.each([
    ["Find homes in Irvine under $1.2M", "search", ["propertySearchAgent"]],
    ["What is the average DOM in Irvine?", "market", ["marketStatsAgent"]],
    ["What are housing market trends in Pasadena?", "market", ["marketStatsAgent"]],
    ["How have prices changed in San Diego?", "market", ["marketStatsAgent"]],
    ["Find properties similar to the first listing", "recommend", ["recommendationAgent"]],
    ["What does DOM mean?", "knowledge", ["ragAgent"]],
    ["What is a list-to-close ratio?", "knowledge", ["ragAgent"]],
    ["What columns are in california_sold?", "knowledge", ["ragAgent"]],
    ["Draft an email summarizing the Irvine housing market", "mixed", ["marketStatsAgent", "emailDraftAgent"]],
    ["Find me affordable homes in Pasadena and tell me whether prices are rising", "mixed", ["propertySearchAgent", "marketStatsAgent"]],
    ["Find homes in Pasadena under $1.5M and tell me whether prices are rising", "mixed", ["propertySearchAgent", "marketStatsAgent"]],
    ["Find homes in Irvine under $1.2M and what does DOM mean?", "mixed", ["propertySearchAgent", "ragAgent"]],
    ["Tell me a joke", "unknown", []],
    ["", "unknown", []],
  ] as const)("routes %s", (query, intent, agents) => {
    const result = classifyIntent(query);
    expect(result.intent).toBe(intent);
    expect(result.requests.map(request => request.agent)).toEqual(agents);
  });
  it("keeps the market clause out of property parsing and shares the city", () => {
    const result = classifyIntent("Find homes in Pasadena under $1.5M and tell me whether prices are rising");
    expect(result.requests[0]).toMatchObject({ city: "Pasadena", text: "Find homes in Pasadena under $1.5M" });
    expect(result.requests[1].city).toBe("Pasadena");
  });
  it("passes only the knowledge clause to RAG in a mixed request", () => {
    const result = classifyIntent("Find homes in Irvine under $1.2M and what does DOM mean?");
    expect(result.requests[0].text).toBe("Find homes in Irvine under $1.2M");
    expect(result.requests[1].text).toBe("what does DOM mean?");
  });
  it("routes a budget follow-up to search", () => {
    const session = { ...getSession("followup"), city: "Irvine", conversationStep: 1 };
    expect(classifyIntent("Under $1.2M", session).intent).toBe("search");
    clearSession("followup");
  });
});

describe("Week 9 orchestration", () => {
  beforeEach(() => {
    clearSession("alice"); clearSession("bob");
    vi.mocked(handlePropertySearch).mockReset().mockResolvedValue("1 Main St, Irvine\nPrice: $900,000");
    vi.mocked(getMarketSummary).mockReset().mockResolvedValue(null);
    vi.mocked(recommendProperties).mockReset().mockResolvedValue({ target: { L_ListingID: "42" }, matches: [], candidateCount: 0 } as never);
    vi.mocked(runRag).mockReset().mockResolvedValue({ ok: true, answer: "DOM means days on market.", sources: ["RESO DOM Terminology"] });
    vi.mocked(searchActiveListings).mockReset().mockResolvedValue([listing as never]);
  });
  it("runs only property search for a search request", async () => {
    const result = await orchestrate("Find condos in Irvine under $1.2M", "alice");
    expect(result.executed).toEqual(["propertySearchAgent"]);
    expect(handlePropertySearch).toHaveBeenCalledWith("alice", "Find condos in Irvine under $1.2M");
    expect(getMarketSummary).not.toHaveBeenCalled();
    expect(result.response).toContain("1 Main St");
  });
  it("searches existing SQL when city and budget are present without a property type", async () => {
    vi.mocked(handlePropertySearch).mockImplementationOnce(async userId => {
      updateSession(userId, { city: "Pasadena", maxPrice: 1500000 });
      return "What property type or minimum number of bedrooms would you like?";
    });
    const result = await orchestrate("Find homes in Pasadena under $1.5M", "alice");
    expect(searchActiveListings).toHaveBeenCalledWith(expect.objectContaining({ city: "Pasadena", maxPrice: 1500000 }));
    expect(result.response).toContain("1 Main St");
    expect(getSession("alice").lastResults).toHaveLength(1);
  });
  it("uses the Week 5 summary and labels historical data", async () => {
    const result = await orchestrate("What are market trends in Pasadena?", "alice");
    expect(getMarketSummary).toHaveBeenCalledWith("Pasadena");
    expect(result.response).toContain("previous 12 completed calendar months");
    expect(handlePropertySearch).not.toHaveBeenCalled();
  });
  it("rejects unsupported reporting periods without querying another period", async () => {
    const result = await orchestrate("What were market prices in Pasadena during 2020?", "alice");
    expect(result.response).toContain("requested reporting period");
    expect(getMarketSummary).not.toHaveBeenCalled();
  });
  it("uses the correct user's prior MLS listing for a recommendation", async () => {
    updateSession("alice", { lastResults: [listing as never] });
    await orchestrate("Find similar properties to the first listing", "alice");
    expect(recommendProperties).toHaveBeenCalledWith("42");
    const other = await orchestrate("Find similar properties to the first listing", "bob");
    expect(other.response).toContain("Which MLS listing");
    expect(recommendProperties).toHaveBeenCalledTimes(1);
  });
  it("calls Python RAG through the bridge and preserves attribution", async () => {
    const result = await orchestrate("What does DOM mean?", "alice");
    expect(runRag).toHaveBeenCalledWith({ action: "answer", question: "What does DOM mean?" });
    expect(result.response).toContain("Sources: RESO DOM Terminology");
  });
  it("drafts only after market data is available", async () => {
    const result = await orchestrate("Draft an email summarizing the Pasadena housing market", "alice");
    expect(result.executed).toEqual(["marketStatsAgent", "emailDraftAgent"]);
    expect(result.response).toContain("Status: Pending approval");
    expect(result.response).toContain("Subject: Pasadena market summary");
    expect(result.response).toContain("To: Recipient needed");
  });
  it("runs independent search and market operations concurrently", async () => {
    let releaseSearch!: (value: string) => void;
    let releaseMarket!: (value: { agent: "marketStatsAgent"; content: string }) => void;
    const search = vi.spyOn(agentRegistry, "propertySearchAgent").mockImplementation(() => new Promise(resolve => { releaseSearch = value => resolve({ agent: "propertySearchAgent", content: value }); }));
    const market = vi.spyOn(agentRegistry, "marketStatsAgent").mockImplementation(() => new Promise(resolve => { releaseMarket = resolve; }));
    try {
      const pending = orchestrate("Find homes in Pasadena under $1.5M and tell me whether prices are rising", "alice");
      expect(search).toHaveBeenCalled();
      expect(market).toHaveBeenCalled();
      expect(search.mock.calls[0][0].city).toBe("Pasadena");
      expect(market.mock.calls[0][0].city).toBe("Pasadena");
      releaseSearch("Actual listings"); releaseMarket({ agent: "marketStatsAgent", content: "Actual market data" });
      const result = await pending;
      expect(result.response).toContain("Actual listings");
      expect(result.response).toContain("Actual market data");
    } finally { search.mockRestore(); market.mockRestore(); }
  });
  it("retains a successful independent result after another agent fails", async () => {
    vi.mocked(getMarketSummary).mockRejectedValueOnce(Object.assign(new Error("connection"), { code: "ECONNREFUSED" }));
    const result = await orchestrate("Find homes in Pasadena under $1.5M and tell me whether prices are rising", "alice");
    expect(result.response).toContain("1 Main St");
    expect(result.response).toContain("Database unavailable (ECONNREFUSED)");
  });
  it("keeps prior results after unrelated questions", async () => {
    updateSession("alice", { lastResults: [listing as never] });
    await orchestrate("What does DOM mean?", "alice");
    expect(getSession("alice").lastResults?.[0].L_ListingID).toBe("42");
  });
  it("restores search results at a new CLI process boundary", async () => {
    const id = `week9-test-${process.pid}-${Date.now()}`;
    updateSession(id, { city: "Irvine", maxPrice: 1200000, conversationStep: 2, lastResults: [listing as never] });
    await saveSession(id);
    clearSession(id);
    await loadSession(id);
    expect(getSession(id)).toMatchObject({ city: "Irvine", maxPrice: 1200000, conversationStep: 2 });
    expect(getSession(id).lastResults?.[0].L_ListingID).toBe("42");
    clearSession(id);
  });
  it("handles API failures and unsupported queries without invented results", async () => {
    vi.mocked(runRag).mockRejectedValueOnce(new Error("Gemini 429 RESOURCE_EXHAUSTED"));
    expect((await orchestrate("What does DOM mean?", "alice")).response).toContain("quota exhausted");
    expect((await orchestrate("Tell me a joke", "alice")).executed).toEqual([]);
    expect((await orchestrate("", "alice")).response).toContain("Please enter");
  });
});
