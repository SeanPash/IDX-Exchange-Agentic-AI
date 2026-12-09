import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { orchestrate } from "../src/orchestration/orchestrate";
import { onWhatsAppMessage } from "../src/orchestration/whatsapp";
import { getDraft, listDrafts } from "../src/email/drafts";
import { photoLinks } from "../src/email/templates";
import { updateSession, clearSession } from "../src/skills/property-search/session";
import { getMarketSummary } from "../src/skills/property-search/marketStatistics";
import { searchActiveListings } from "../src/skills/property-search/searchActiveListings";
import { recommendProperties, validateWithComps } from "../src/skills/property-search/recommendProperties";
import { query } from "../src/tools/database";
import { sendEmail } from "../src/email/transport";

vi.mock("../src/tools/database", () => ({ query: vi.fn() }));
vi.mock("../src/email/transport", () => ({ sendEmail: vi.fn() }));
vi.mock("../src/skills/property-search/marketStatistics", async original => ({
  ...await original<typeof import("../src/skills/property-search/marketStatistics")>(), getMarketSummary: vi.fn(),
}));
vi.mock("../src/skills/property-search/searchActiveListings", () => ({ searchActiveListings: vi.fn() }));
vi.mock("../src/skills/property-search/recommendProperties", async original => ({
  ...await original<typeof import("../src/skills/property-search/recommendProperties")>(), recommendProperties: vi.fn(), validateWithComps: vi.fn(),
}));

const owner = () => `week11-flow-${randomUUID()}`;
const market = { city: "Pasadena", soldCount: 12, medianClosePrice: 900000, averageClosePrice: 920000,
  averagePricePerSqFt: 550, averageDaysOnMarket: 25, listToClosePercent: 101.5, domSampleCount: 12,
  ratioSampleCount: 12, monthly: [{ month: "2026-03", soldCount: 5, medianClosePrice: 850000, averageClosePrice: 880000,
    averagePricePerSqFt: 530, averageDaysOnMarket: 27, listToClosePercent: 100, domSampleCount: 5, ratioSampleCount: 5 },
    { month: "2026-04", soldCount: 7, medianClosePrice: 950000, averageClosePrice: 960000,
      averagePricePerSqFt: 570, averageDaysOnMarket: 23, listToClosePercent: 103, domSampleCount: 7, ratioSampleCount: 7 }] };
const listing = { L_ListingID: "42", L_Address: "42 Main", L_City: "Irvine", price: 950000, beds: 3,
  baths: 2, sqft: 1800, type: "SingleFamilyResidence", status: "Active", PhotoCount: 3 };

describe("Week 11 orchestration and WhatsApp email workflow", () => {
  beforeEach(() => {
    vi.mocked(getMarketSummary).mockReset().mockResolvedValue(market);
    vi.mocked(searchActiveListings).mockReset().mockResolvedValue([listing as never]);
    vi.mocked(query).mockReset().mockResolvedValue([]);
    vi.mocked(recommendProperties).mockReset();
    vi.mocked(validateWithComps).mockReset().mockResolvedValue({ compPrice: 900000, listPrice: 950000, compCount: 4, deltaPct: 5.6, message: null });
    vi.mocked(sendEmail).mockReset().mockResolvedValue({ messageId: "mock-message" });
  });

  it("drafts a data-backed weekly market report, waits for a recipient, and sends only after explicit approval", async () => {
    const user = owner();
    const first = await onWhatsAppMessage("Draft a weekly market report for Pasadena.", user);
    expect(first).toContain("Weekly Pasadena Housing Market Report");
    expect(first).toContain("Median close price: $900,000");
    expect(first).toContain("Average price per square foot: $550");
    expect(first).toContain("previous 12 completed calendar months");
    expect(first).toContain("To: Recipient needed");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await onWhatsAppMessage("reader@example.com", user)).toContain("Status: Pending approval");
    expect(await onWhatsAppMessage("Looks good", user)).not.toContain("was sent");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await onWhatsAppMessage("Send this email", user)).toContain("was sent to reader@example.com");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const saved = (await listDrafts(user))[0];
    expect(saved.status).toBe("sent");
    expect(saved.recipient).toBe("reader@example.com");
    expect(await onWhatsAppMessage(`Send draft ${saved.id}`, user)).not.toContain("was sent");
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("keeps drafts separate by session and cancels without delivery", async () => {
    const alice = owner(), bob = owner();
    await orchestrate("Draft a weekly market report for Pasadena to reader@example.com", alice);
    const draft = (await listDrafts(alice))[0];
    expect(await onWhatsAppMessage(`Send draft ${draft.id}`, bob)).toContain("No pending");
    expect(await onWhatsAppMessage("Cancel this email", alice)).toContain("was cancelled");
    expect((await getDraft(alice, draft.id))?.status).toBe("cancelled");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("reuses saved search filters for a truthful on-demand listing digest", async () => {
    const user = owner();
    clearSession(user);
    updateSession(user, { city: "Irvine", maxPrice: 1500000, beds: 3, type: "SingleFamilyResidence", conversationStep: 1, lastResults: [listing as never] });
    const result = await orchestrate("Draft a listing alert email for this search to reader@example.com", user);
    expect(searchActiveListings).toHaveBeenCalledWith(expect.objectContaining({ city: "Irvine", maxPrice: 1500000, beds: 3, type: "SingleFamilyResidence" }), 1, 5);
    expect(result.response).toContain("42 Main, Irvine");
    expect(result.response).toContain("not a newly listed alert");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("uses the correct displayed property, real MLS photo links, and existing comp validation", async () => {
    const user = owner();
    updateSession(user, { lastResults: [{ L_ListingID: "first" }, { L_ListingID: "second" }] as never, conversationStep: 1 });
    vi.mocked(query).mockResolvedValue([{ L_ListingID: "second", L_Address: "2 Hill", L_City: "Irvine", L_SystemPrice: 950000,
      L_Keyword2: 3, LM_Dec_3: 2, LM_Int2_3: 1800, L_Type_: "Condominium", DaysOnMarket: 12,
      AssociationFee: 300, PoolPrivateYN: "True", ViewYN: null,
      L_Photos: JSON.stringify(["https://example.com/photo.jpg", "javascript:bad", "https://example.com/photo2.jpg?token=secret"]) }]);
    const result = await orchestrate("Draft an email summarizing the second property to reader@example.com", user);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("L_ListingID = ? LIMIT 1"), ["second"]);
    expect(validateWithComps).toHaveBeenCalledTimes(1);
    expect(result.response).toContain("2 Hill, Irvine");
    expect(result.response).toContain("Comp-supported value: $900,000");
    expect(result.response).toContain("https://example.com/photo.jpg");
    expect(result.response).not.toContain("javascript:bad");
    expect(result.response).not.toContain("token=secret");
    expect(photoLinks("not json")).toEqual([]);
  });

  it("preserves recommendation order and comp limitations in an unsent digest", async () => {
    const user = owner();
    updateSession(user, { lastResults: [listing as never], conversationStep: 1 });
    vi.mocked(recommendProperties).mockResolvedValue({ target: { L_ListingID: "42" }, candidateCount: 2, matches: [
      { listing: { L_ListingID: "a", L_Address: "1 Oak", L_City: "Irvine", L_SystemPrice: 900000 }, score: 80, structuredScore: 45, semanticScore: 35,
        comps: { compPrice: null, compCount: 0, deltaPct: null, message: "No recent comparable sales are available." } },
      { listing: { L_ListingID: "b", L_Address: "2 Oak", L_City: "Irvine", L_SystemPrice: 950000 }, score: 70, structuredScore: 40, semanticScore: 30,
        comps: { compPrice: 940000, compCount: 3, deltaPct: 1.1, message: null } },
    ] } as never);
    const result = await orchestrate("Draft an email with properties similar to the first listing to reader@example.com", user);
    expect(result.response.indexOf("1 Oak")).toBeLessThan(result.response.indexOf("2 Oak"));
    expect(result.response).toContain("No recent comparable sales");
    expect(result.response).toContain("3 qualifying sold comps");
    expect((await listDrafts(user))[0].status).toBe("pending_approval");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does not retry a failed market source or change an unsupported reporting period", async () => {
    const first = owner();
    vi.mocked(getMarketSummary).mockRejectedValueOnce(new Error("database unavailable"));
    const failure = await orchestrate("Draft a weekly market report for Pasadena", first);
    expect(failure.response).toContain("no email draft was created");
    expect(getMarketSummary).toHaveBeenCalledTimes(1);
    expect(await listDrafts(first)).toHaveLength(0);
    const second = owner();
    const period = await orchestrate("Draft an email about Pasadena market prices during 2020", second);
    expect(period.response).toContain("requested reporting period is unavailable");
    expect(await listDrafts(second)).toHaveLength(0);
  });

  it("reports failed delivery without exposing transport details or retrying", async () => {
    const user = owner();
    await orchestrate("Draft a weekly market report for Pasadena to reader@example.com", user);
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error("SMTP password secret"));
    expect(await onWhatsAppMessage("Send this email", user)).toContain("not confirmed");
    expect((await listDrafts(user))[0].status).toBe("failed");
    expect(await onWhatsAppMessage("Send this email", user)).not.toContain("was sent");
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
