import { orchestrate, OrchestrationResult } from "./orchestrate";
import { ListingRow } from "../skills/property-search/searchActiveListings";
import { listingNumber } from "../skills/property-search/recommendProperties";

const money = (value: unknown) => {
  const amount = listingNumber(value);
  return amount === null ? null : `$${amount.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
};

const count = (value: unknown, allowZero = true) => {
  const amount = listingNumber(value, allowZero);
  return amount === null ? null : amount.toLocaleString("en-US");
};

function property(listing: ListingRow): string {
  const location = [listing.L_Address, listing.L_City].filter(value => typeof value === "string" && value.trim()).join(", ");
  const facts = [
    money(listing.price) ? `💰 ${money(listing.price)}` : null,
    count(listing.beds) !== null || count(listing.baths) !== null
      ? `🛏 ${count(listing.beds) ?? "?"}bd/${count(listing.baths) ?? "?"}ba` : null,
    count(listing.sqft, false) ? `📐 ${count(listing.sqft, false)} sqft` : null,
  ].filter(Boolean).join(" | ");
  const details = [
    listing.L_ListingID ? `MLS ${listing.L_ListingID}` : null,
    listing.type?.trim() ? listing.type.trim() : null,
    count(listing.PhotoCount) !== null ? `${count(listing.PhotoCount)} photos` : null,
  ].filter(Boolean).join(" · ");
  const extras = [
    money(listing.AssociationFee) ? `HOA ${money(listing.AssociationFee)}` : null,
    /^(yes|true|1)$/i.test(String(listing.PoolPrivateYN ?? "")) ? "Pool" : null,
    /^(yes|true|1)$/i.test(String(listing.ViewYN ?? "")) ? "View" : null,
  ].filter(Boolean).join(" · ");
  return [
    `🏠 *${location || "Address unavailable"}*`,
    facts,
    count(listing.DaysOnMarket) !== null ? `📅 ${count(listing.DaysOnMarket)} days on market` : null,
    details,
    extras,
  ].filter(Boolean).join("\n");
}

export function formatForWhatsApp(result: OrchestrationResult): string {
  if (!result.sections?.length) return result.response.trim() || "Please send a property or real estate question.";
  return result.sections.map(section => {
    if (section.listings) {
      const shown = section.listings.slice(0, 5);
      return `*${section.heading}*\n\n${shown.length ? shown.map(property).join("\n\n") : section.content}`;
    }
    if (section.semanticMatches) {
      const items = section.semanticMatches.slice(0, 5).map(({ listing }) => {
        const location = [listing.L_Address, listing.L_City].filter(Boolean).join(", ") || "Address unavailable";
        const facts = [money(listing.L_SystemPrice) ? `💰 ${money(listing.L_SystemPrice)}` : null,
          count(listing.L_Keyword2) !== null || count(listing.LM_Dec_3) !== null
            ? `🛏 ${count(listing.L_Keyword2) ?? "?"}bd/${count(listing.LM_Dec_3) ?? "?"}ba` : null,
          count(listing.LM_Int2_3, false) ? `📐 ${count(listing.LM_Int2_3, false)} sqft` : null].filter(Boolean).join(" | ");
        return [`🏠 *${location}*`, facts, listing.L_ListingID ? `MLS ${listing.L_ListingID}` : null,
          listing.L_Type_ || null].filter(Boolean).join("\n");
      });
      return `*${section.heading}*\n\n${items.length ? items.join("\n\n") : "No matching active listings found."}`;
    }
    if (section.recommendations) {
      const recommendation = section.recommendations;
      const items = recommendation.matches.slice(0, 5).map(({ listing, comps }, index) => {
        const address = [listing.L_Address, listing.L_City].filter(Boolean).join(", ") || "Address unavailable";
        const facts = [money(listing.L_SystemPrice), count(listing.L_Keyword2) !== null ? `${count(listing.L_Keyword2)}bd` : null,
          count(listing.LM_Dec_3) !== null ? `${count(listing.LM_Dec_3)}ba` : null,
          count(listing.LM_Int2_3, false) ? `${count(listing.LM_Int2_3, false)} sqft` : null,
          listing.L_Type_ || null].filter(Boolean).join(" · ");
        const assessment = comps.compPrice === null
          ? comps.message || "No valid recent sold comps available for price validation."
          : `Comp-supported value: ${money(comps.compPrice)} (${comps.compCount} qualifying sold comps)${comps.deltaPct === null ? "" : `; listing is ${Math.abs(comps.deltaPct)}% ${comps.deltaPct < 0 ? "below" : comps.deltaPct > 0 ? "above" : "at"} that value`}.`;
        return `${index + 1}. *${address}*${listing.L_ListingID ? ` (MLS ${listing.L_ListingID})` : ""}\n${facts}\n${assessment}`;
      });
      return `*${section.heading}*\n\n${items.length ? items.join("\n\n") : section.content}`;
    }
    return `*${section.heading}*\n\n${section.content}`;
  }).join("\n\n").replace(/\*\*([^*\n]+)\*\*/g, "*$1*");
}

export async function onWhatsAppMessage(message: unknown, sessionId: string,
  run: typeof orchestrate = orchestrate): Promise<string> {
  if (typeof message !== "string") return "Please send your request as a text message.";
  if (!message.trim()) return "Please send a text question or property request.";
  if (!sessionId.trim()) return "This conversation could not be identified. Please try again.";
  try {
    return formatForWhatsApp(await run(message, sessionId));
  } catch {
    return "Something went wrong while processing your request. Please try again.";
  }
}
