import { getMarketSummary, summarizeMarketTrend } from "../skills/property-search/marketStatistics";
import { ListingRow } from "../skills/property-search/searchActiveListings";
import { recommendProperties, listingNumber } from "../skills/property-search/recommendProperties";

export type EmailContent = { subject: string; body: string };

const money = (value: unknown) => {
  const amount = listingNumber(value);
  return amount === null ? "Unavailable" : `$${amount.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
};

export function weeklyMarketReport(city: string, summary: Awaited<ReturnType<typeof getMarketSummary>>, generated = new Date()): EmailContent {
  const period = "previous 12 completed calendar months";
  const lines = [
    `${city} Housing Market Report`,
    `Generated: ${generated.toISOString().slice(0, 10)}`,
    `Underlying data: california_sold residential transactions, ${period}.`,
    "",
  ];
  if (!summary) lines.push(`No usable residential sold data is available for ${city} in the ${period}. No price trend can be assessed.`);
  else lines.push(
    `Residential sales analyzed: ${summary.soldCount}`,
    `Median close price: ${money(summary.medianClosePrice)}`,
    `Average close price: ${money(summary.averageClosePrice)}`,
    `Average price per square foot: ${summary.averagePricePerSqFt === null ? "Unavailable" : money(summary.averagePricePerSqFt)}`,
    `Average days on market: ${summary.averageDaysOnMarket === null ? "Unavailable" : summary.averageDaysOnMarket.toFixed(1)}`,
    `List-to-close ratio: ${summary.listToClosePercent === null ? "Unavailable" : `${summary.listToClosePercent.toFixed(1)}%`}`,
    "",
    summarizeMarketTrend(summary.monthly),
    "Historical sale mixes and incomplete monthly coverage can affect comparisons. These are not real-time market conditions."
  );
  return { subject: `Weekly ${city} Housing Market Report`, body: lines.join("\n") };
}

export function listingDigest(city: string, listings: ListingRow[], filters: { maxPrice: number | null; beds: number | null; type: string | null }): EmailContent {
  const criteria = [filters.maxPrice === null ? null : `up to ${money(filters.maxPrice)}`,
    filters.beds === null ? null : `at least ${filters.beds} bedrooms`, filters.type].filter(Boolean).join("; ");
  const lines = [
    `${city} Current Listing Digest`,
    criteria ? `Saved search: ${criteria}` : "Saved search: current session preferences",
    "These are currently active matches. New-listing dates have not been verified, so this is not a newly listed alert.",
    "",
  ];
  if (!listings.length) lines.push("No matching active listings were found.");
  else lines.push(...listings.slice(0, 5).map((item, index) => [
    `${index + 1}. ${[item.L_Address, item.L_City].filter(Boolean).join(", ") || "Address unavailable"}`,
    `MLS ${item.L_ListingID} | ${money(item.price)} | ${item.beds ?? "?"} beds | ${item.baths ?? "?"} baths | ${item.sqft ?? "?"} sqft`,
    item.type ? `Type: ${item.type}` : null,
  ].filter(Boolean).join("\n")));
  return { subject: `${city} Current Listing Digest`, body: lines.join("\n\n") };
}

export type PropertyDetail = {
  L_ListingID: string; L_Address: string | null; L_City: string | null; L_SystemPrice: number | string | null;
  L_Keyword2: number | string | null; LM_Dec_3: number | string | null; LM_Int2_3: number | string | null;
  L_Type_: string | null; DaysOnMarket: number | null; AssociationFee: number | null;
  PoolPrivateYN: string | null; ViewYN: string | null; L_Photos: string | null;
};

export function photoLinks(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const values: unknown = JSON.parse(raw);
    if (!Array.isArray(values)) return [];
    return values.filter((value): value is string => {
      if (typeof value !== "string") return false;
      try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash; }
      catch { return false; }
    }).slice(0, 3);
  } catch { return []; }
}

export function propertySummary(item: PropertyDetail, comps: Awaited<ReturnType<typeof import("../skills/property-search/recommendProperties").validateWithComps>>): EmailContent {
  const address = [item.L_Address, item.L_City].filter(Boolean).join(", ") || `MLS ${item.L_ListingID}`;
  const lines = [
    `Property Summary: ${address}`,
    `MLS: ${item.L_ListingID}`,
    `Price: ${money(item.L_SystemPrice)}`,
    `Bedrooms: ${item.L_Keyword2 ?? "Unavailable"} | Bathrooms: ${item.LM_Dec_3 ?? "Unavailable"}`,
    `Square footage: ${item.LM_Int2_3 ?? "Unavailable"}`,
    item.L_Type_ ? `Property type: ${item.L_Type_}` : null,
    item.DaysOnMarket === null ? null : `Days on market: ${item.DaysOnMarket}`,
    item.AssociationFee === null ? null : `HOA: ${money(item.AssociationFee)}`,
    /^(yes|true|1)$/i.test(item.PoolPrivateYN || "") ? "Pool: Yes" : null,
    /^(yes|true|1)$/i.test(item.ViewYN || "") ? "View: Yes" : null,
    "",
    comps.compPrice === null ? comps.message || "No valid comparable sale assessment is available."
      : `Comp-supported value: ${money(comps.compPrice)} from ${comps.compCount} qualifying sold comps.${comps.deltaPct === null ? "" : ` Listing price is ${Math.abs(comps.deltaPct)}% ${comps.deltaPct < 0 ? "below" : comps.deltaPct > 0 ? "above" : "at"} that value.`}`,
  ].filter((line): line is string => line !== null);
  const photos = photoLinks(item.L_Photos);
  if (photos.length) lines.push("", "Photo links:", ...photos);
  else lines.push("", "Public photo links are unavailable for this record.");
  return { subject: `Property Summary: ${address}`, body: lines.join("\n") };
}

export function recommendationDigest(result: Awaited<ReturnType<typeof recommendProperties>>): EmailContent {
  const lines = [`Recommended Properties Similar to MLS ${result.target.L_ListingID}`, ""];
  if (!result.matches.length) lines.push("No usable comparable active listings were found.");
  else lines.push(...result.matches.slice(0, 5).map(({ listing, comps }, index) => [
    `${index + 1}. ${[listing.L_Address, listing.L_City].filter(Boolean).join(", ") || "Address unavailable"} (MLS ${listing.L_ListingID})`,
    `${money(listing.L_SystemPrice)} | ${listing.L_Keyword2 ?? "?"} beds | ${listing.LM_Dec_3 ?? "?"} baths | ${listing.LM_Int2_3 ?? "?"} sqft`,
    comps.compPrice === null ? comps.message || "No valid recent comps for price validation."
      : `Comp-supported value: ${money(comps.compPrice)} from ${comps.compCount} qualifying sold comps${comps.deltaPct === null ? "" : `; listing is ${Math.abs(comps.deltaPct)}% ${comps.deltaPct < 0 ? "below" : comps.deltaPct > 0 ? "above" : "at"} that value`}.`,
  ].join("\n")));
  return { subject: `Recommended Properties Similar to MLS ${result.target.L_ListingID}`, body: lines.join("\n\n") };
}
