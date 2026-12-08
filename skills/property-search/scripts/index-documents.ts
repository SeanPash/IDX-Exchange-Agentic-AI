import { query, closeDatabase } from "../../../src/tools/database";
import { getMarketSummary } from "../../../src/skills/property-search/marketStatistics";
import { runRag } from "../../../src/rag/bridge";

async function main() {
  const generatedAt = new Date().toISOString().slice(0, 10);
  const columns = await query<{ Field: string }>("SHOW COLUMNS FROM california_sold");
  const schemaGroups: string[][] = [];
  let group: string[] = [];
  let groupLength = 0;
  for (const { Field } of columns) {
    if (group.length && groupLength + Field.length + 2 > 420) { schemaGroups.push(group); group = []; groupLength = 0; }
    group.push(Field);
    groupLength += Field.length + 2;
  }
  if (group.length) schemaGroups.push(group);
  const generated: Array<{ id: string; title: string; text: string; metadata: Record<string, string> }> = schemaGroups.map((fields, i) => ({
    id: `california-sold-schema-part-${i + 1}`, title: `Verified california_sold columns (part ${i + 1} of ${schemaGroups.length})`,
    text: `Verified california_sold column names, part ${i + 1} of ${schemaGroups.length}. Source: MySQL SHOW COLUMNS FROM california_sold. Columns: ${fields.join(", ")}.`,
    metadata: { source: "MySQL SHOW COLUMNS FROM california_sold", generated_at: generatedAt, group_id: "california_sold_schema", group_part_count: String(schemaGroups.length) },
  }));
  const schemaDocumentCount = generated.length;
  const cities = await query<{ City: string }>("SELECT DISTINCT City FROM california_sold WHERE City IS NOT NULL AND City <> '' ORDER BY City LIMIT 3");
  for (const { City } of cities) {
    const summary = await getMarketSummary(City);
    if (!summary) continue;
    const text = [
      `${summary.city} market statistics`,
      `Reporting period: previous 12 completed calendar months used by the Week 5 market summary query; transaction months: ${summary.monthly.map(month => month.month).join(", ")}.`,
      `Generated: ${generatedAt}.`,
      "Data source: california_sold residential property sales; calculations use the existing Week 5 marketStatistics implementation.",
      "The list-to-close ratio is the average of ClosePrice divided by ListPrice, expressed as a percentage, for sales with valid positive ListPrice.",
      `Sold properties: ${summary.soldCount}; median ClosePrice: ${summary.medianClosePrice}; average ClosePrice: ${summary.averageClosePrice}; average DaysOnMarket: ${summary.averageDaysOnMarket ?? "unavailable"}; list-to-close ratio: ${summary.listToClosePercent === null ? "unavailable" : `${summary.listToClosePercent}%`}.`,
      ...summary.monthly.map(month => `${month.month}: ${month.soldCount} sold; median close price ${month.medianClosePrice}; average close price ${month.averageClosePrice}; average days on market ${month.averageDaysOnMarket ?? "unavailable"}; list-to-close ratio ${month.listToClosePercent === null ? "unavailable" : `${month.listToClosePercent}%`}.`),
    ].join("\n");
    generated.push({ id: `market-${City.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, title: `${City} historical market summary`, text,
      metadata: { city: City, reporting_period: "previous 12 completed calendar months", generated_at: generatedAt, source: "Week 5 marketStatistics using california_sold" } });
  }
  const result = await runRag({ action: "index", documents: generated });
  process.stdout.write(JSON.stringify({ ...result, schema_columns: columns.length, market_summaries: generated.length - schemaDocumentCount }, null, 2) + "\n");
}

main().catch(error => { process.stderr.write(`Document indexing failed: ${error.message}\n`); process.exitCode = 1; }).finally(() => closeDatabase());
