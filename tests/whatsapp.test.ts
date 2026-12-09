import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatForWhatsApp, onWhatsAppMessage } from "../src/orchestration/whatsapp";
import { orchestrate } from "../src/orchestration/orchestrate";
import { clearSession, getSession, updateSession } from "../src/skills/property-search/session";
import { query } from "../src/tools/database";
import { getMarketSummary } from "../src/skills/property-search/marketStatistics";
import { recommendProperties } from "../src/skills/property-search/recommendProperties";
import { runRag } from "../src/rag/bridge";
import { semanticSearch } from "../src/skills/property-search/semanticSearch";

vi.mock("../src/tools/database", () => ({ query: vi.fn() }));
vi.mock("../src/skills/property-search/marketStatistics", async original => ({
  ...await original<typeof import("../src/skills/property-search/marketStatistics")>(), getMarketSummary: vi.fn(),
}));
vi.mock("../src/skills/property-search/recommendProperties", async original => ({
  ...await original<typeof import("../src/skills/property-search/recommendProperties")>(), recommendProperties: vi.fn(),
}));
vi.mock("../src/rag/bridge", () => ({ runRag: vi.fn() }));
vi.mock("../src/skills/property-search/semanticSearch", async original => ({
  ...await original<typeof import("../src/skills/property-search/semanticSearch")>(), semanticSearch: vi.fn(),
}));

const listing = (index: number) => ({
  L_ListingID: String(index), L_Address: `${index} Main St`, L_City: "Irvine", price: 900000 + index,
  beds: index === 1 ? 0 : 3, baths: 2, sqft: 1850, type: "SingleFamilyResidence", status: "Active",
  PhotoCount: 12, DaysOnMarket: 24, AssociationFee: null, PoolPrivateYN: null, ViewYN: null,
});

describe("Week 10 WhatsApp handling", () => {
  beforeEach(() => {
    clearSession("wa:alice"); clearSession("wa:bob");
    vi.mocked(query).mockReset().mockResolvedValue([]);
    vi.mocked(getMarketSummary).mockReset().mockResolvedValue(null);
    vi.mocked(recommendProperties).mockReset();
    vi.mocked(runRag).mockReset().mockResolvedValue({ ok: true, answer: "DOM means days on market.", sources: ["RESO DOM Terminology"] });
    vi.mocked(semanticSearch).mockReset();
  });

  it("passes a message and stable session once, and handles empty text and failures", async () => {
    const run = vi.fn().mockResolvedValue({ response: "Which city?", executed: [] });
    expect(await onWhatsAppMessage("Find homes", "wa:alice", run)).toBe("Which city?");
    expect(await onWhatsAppMessage("Under $1.2M", "wa:alice", run)).toBe("Which city?");
    expect(run).toHaveBeenNthCalledWith(2, "Under $1.2M", "wa:alice");
    expect(run).toHaveBeenCalledTimes(2);
    expect(await onWhatsAppMessage("  ", "wa:alice", run)).toContain("Please send");
    expect(await onWhatsAppMessage({ image: true }, "wa:alice", run)).toContain("text message");
    expect(run).toHaveBeenCalledTimes(2);
    run.mockRejectedValueOnce(new Error("GEMINI_API_KEY=secret and phone +15555555555"));
    expect(await onWhatsAppMessage("Find homes", "wa:alice", run)).toBe("Something went wrong while processing your request. Please try again.");
  });

  it("shows at most five actual listings in order with zero and optional fields", () => {
    const listings = Array.from({ length: 7 }, (_, index) => listing(index + 1));
    const output = formatForWhatsApp({ response: "", executed: ["propertySearchAgent"], sections: [
      { agent: "propertySearchAgent", heading: "Properties in Irvine", content: "", listings: listings as never },
    ] });
    expect(output).toContain("*1 Main St, Irvine*");
    expect(output).toContain("$900,001");
    expect(output).toContain("0bd/2ba");
    expect(output).toContain("1,850 sqft");
    expect(output).toContain("24 days on market");
    expect(output).toContain("12 photos");
    expect(output).toContain("*5 Main St, Irvine*");
    expect(output).not.toContain("6 Main St");
    expect(output.indexOf("1 Main St")).toBeLessThan(output.indexOf("2 Main St"));
    expect(output).not.toMatch(/undefined|null|NaN|```|<table>/);
  });

  it("preserves market, RAG sources, and partial failures in mixed responses", () => {
    const output = formatForWhatsApp({ response: "", executed: [], sections: [
      { agent: "propertySearchAgent", heading: "Properties", content: "", listings: Array.from({ length: 7 }, (_, i) => listing(i + 1)) as never },
      { agent: "marketStatsAgent", heading: "Pasadena Market Trends", content: "Previous 12 completed calendar months | california_sold residential sales\nMedian sold price: $900,000\nAverage sold price: $920,000\nSold transactions analyzed: 17" },
      { agent: "ragAgent", heading: "Real Estate Knowledge", content: "**DOM** means days on market.\n\nSources: RESO DOM Terminology" },
      { agent: "emailDraftAgent", heading: "Email Draft", content: "Unable to complete this part: Gemini quota exhausted (HTTP 429)." },
    ] });
    expect(output).not.toContain("6 Main St");
    expect(output).toContain("Median sold price: $900,000");
    expect(output).toContain("previous 12 completed calendar months".replace(/^p/, "P"));
    expect(output).toContain("Sources: RESO DOM Terminology");
    expect(output).toContain("*DOM* means days on market");
    expect(output).toContain("Gemini quota exhausted");
  });

  it("preserves multi-turn search context and isolates users with the real orchestrator", async () => {
    vi.mocked(query).mockResolvedValue([listing(1)]);
    expect(await onWhatsAppMessage("Find homes in Irvine.", "wa:alice")).toContain("What is your budget?");
    expect(await onWhatsAppMessage("Under $1.2M", "wa:alice")).toContain("1 Main St, Irvine");
    const output = await onWhatsAppMessage("Single family with at least 3 beds", "wa:alice");
    expect(output).toContain("1 Main St, Irvine");
    expect(getSession("wa:alice")).toMatchObject({ city: "Irvine", maxPrice: 1200000, beds: 3 });
    expect(getSession("wa:bob").lastResults).toBeUndefined();
    expect(await onWhatsAppMessage("Find properties similar to the first listing", "wa:bob")).toContain("Which MLS listing");
    expect(recommendProperties).not.toHaveBeenCalled();
  });

  it("keeps the previous visible listing after a knowledge question and resolves its recommendation", async () => {
    updateSession("wa:alice", { lastResults: [listing(1) as never], city: "Irvine", conversationStep: 1 });
    expect(await onWhatsAppMessage("What does DOM mean?", "wa:alice")).toContain("Sources: RESO DOM Terminology");
    vi.mocked(recommendProperties).mockResolvedValue({ target: { L_ListingID: "1" }, candidateCount: 0, matches: [] } as never);
    await onWhatsAppMessage("Find properties similar to the first listing", "wa:alice");
    expect(recommendProperties).toHaveBeenCalledWith("1");
  });

  it("retains comp limitations in recommendation responses", () => {
    const output = formatForWhatsApp({ response: "", executed: [], sections: [{
      agent: "recommendationAgent", heading: "Similar Properties", content: "", recommendations: {
        target: { L_ListingID: "1" }, candidateCount: 1, matches: [{ listing: { L_ListingID: "2", L_Address: "2 Main St", L_City: "Irvine", L_SystemPrice: 950000, L_Status: "Active" },
          comps: { compPrice: null, compCount: 0, deltaPct: null, message: "No recent comparable sales are available under the six-month criteria." } }],
      } as never,
    }] });
    expect(output).toContain("$950,000");
    expect(output).toContain("No recent comparable sales");
    expect(output).not.toContain("Comp-supported value:");
  });

  it("formats semantic matches without scores and keeps visible references", async () => {
    vi.mocked(semanticSearch).mockResolvedValue({ candidateCount: 50, matches: [{ listing: {
      L_ListingID: "77", L_Address: "77 Summit", L_City: "Pasadena", L_Status: "Active",
      L_SystemPrice: 950000, L_Keyword2: 3, LM_Dec_3: 2,
    }, similarity: 0.81 }] });
    const output = await onWhatsAppMessage("Find charming homes in Pasadena with mountain views and character", "wa:alice");
    expect(output).toContain("77 Summit, Pasadena");
    expect(output).not.toMatch(/candidate|similarity|0\.81/i);
    vi.mocked(recommendProperties).mockResolvedValue({ target: { L_ListingID: "77" }, candidateCount: 0, matches: [] } as never);
    await onWhatsAppMessage("Find properties similar to the first listing", "wa:alice");
    expect(recommendProperties).toHaveBeenCalledWith("77");
  });
});
