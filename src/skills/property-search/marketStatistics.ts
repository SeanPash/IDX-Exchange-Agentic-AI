import { query } from "../../tools/database";

type Numeric = number | string | null;
type MonthlyRow = {
  month: string; soldCount: Numeric; sumClose: Numeric; sumDom: Numeric; domCount: Numeric;
  sumRatio: Numeric; ratioCount: Numeric; sumPpsf: Numeric; ppsfCount: Numeric; medianPrice: Numeric;
};

function numeric(value: Numeric): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function average(sum: number, count: number): number | null {
  return count > 0 ? sum / count : null;
}

export async function getMarketSummary(city: string) {
  city = city.trim();
  if (!city) throw new Error("City is required.");
  const rows = await query<MonthlyRow>(`
    WITH sales AS (
      SELECT DATE_FORMAT(CloseDate, '%Y-%m') AS month, ClosePrice, ListPrice, DaysOnMarket, LivingArea
      FROM california_sold
      WHERE City = ? AND PropertyType = 'Residential' AND ClosePrice > 0
        AND CloseDate >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 12 MONTH)
        AND CloseDate < DATE_FORMAT(CURDATE(), '%Y-%m-01')
    ), ranked AS (
      SELECT ClosePrice, ROW_NUMBER() OVER (ORDER BY ClosePrice) AS position,
        COUNT(*) OVER () AS total FROM sales
    ), med AS (
      SELECT AVG(ClosePrice) AS medianPrice FROM ranked
      WHERE position IN (FLOOR((total + 1) / 2), FLOOR((total + 2) / 2))
    ), monthly AS (
      SELECT month, COUNT(*) AS soldCount, SUM(ClosePrice) AS sumClose,
        SUM(CASE WHEN DaysOnMarket >= 0 THEN DaysOnMarket ELSE 0 END) AS sumDom,
        SUM(CASE WHEN DaysOnMarket >= 0 THEN 1 ELSE 0 END) AS domCount,
        SUM(CASE WHEN ListPrice > 0 THEN ClosePrice / ListPrice * 100 ELSE 0 END) AS sumRatio,
        SUM(CASE WHEN ListPrice > 0 THEN 1 ELSE 0 END) AS ratioCount,
        SUM(CASE WHEN LivingArea > 0 THEN ClosePrice / LivingArea ELSE 0 END) AS sumPpsf,
        SUM(CASE WHEN LivingArea > 0 THEN 1 ELSE 0 END) AS ppsfCount
      FROM sales GROUP BY month
    )
    SELECT monthly.*, med.medianPrice FROM monthly CROSS JOIN med ORDER BY month LIMIT 12
  `, [city]);
  if (!rows.length) return null;
  const monthly = rows.map(row => ({
    month: row.month, soldCount: numeric(row.soldCount), medianClosePrice: numeric(row.medianPrice),
    averageClosePrice: average(numeric(row.sumClose), numeric(row.soldCount))!,
    averageDaysOnMarket: average(numeric(row.sumDom), numeric(row.domCount)),
    averagePricePerSqFt: average(numeric(row.sumPpsf), numeric(row.ppsfCount)),
    listToClosePercent: average(numeric(row.sumRatio), numeric(row.ratioCount)),
    domSampleCount: numeric(row.domCount), ratioSampleCount: numeric(row.ratioCount),
  }));
  const sum = (field: keyof MonthlyRow) => rows.reduce((total, row) => total + numeric(row[field] as Numeric), 0);
  const soldCount = sum("soldCount");
  return { city, soldCount, medianClosePrice: numeric(rows[0].medianPrice),
    averageClosePrice: average(sum("sumClose"), soldCount)!,
    averageDaysOnMarket: average(sum("sumDom"), sum("domCount")),
    averagePricePerSqFt: average(sum("sumPpsf"), sum("ppsfCount")),
    listToClosePercent: average(sum("sumRatio"), sum("ratioCount")),
    domSampleCount: sum("domCount"), ratioSampleCount: sum("ratioCount"), monthly };
}

export function summarizeMarketTrend(monthly: { month: string; averageClosePrice: number }[]) {
  if (monthly.length < 2) return "Insufficient monthly data to compare prices.";
  const first = monthly[0];
  const last = monthly[monthly.length - 1];
  const change = (last.averageClosePrice / first.averageClosePrice - 1) * 100;
  const direction = Math.abs(change) < 1 ? "relatively stable" : change > 0 ? "up" : "down";
  return `Average sold prices are ${direction} (${change >= 0 ? "+" : ""}${change.toFixed(1)}%) from ${first.month} to ${last.month}, across ${monthly.length} available months. Monthly averages reflect the mix of homes sold.`;
}

export function formatMarketSummary(city: string, summary: Awaited<ReturnType<typeof getMarketSummary>>) {
  if (!summary) return `No usable residential sold data for ${city.trim()} in the previous 12 completed calendar months.`;
  const decimal = (value: number | null) => value === null ? "Unavailable" : value.toFixed(1);
  return [
    `${summary.city} Market Summary`,
    "Previous 12 completed calendar months | california_sold residential sales",
    `Median sold price: $${summary.medianClosePrice.toLocaleString("en-US", { maximumFractionDigits: 0 })}`,
    `Average days on market: ${decimal(summary.averageDaysOnMarket)} (${summary.domSampleCount} sales)`,
    `List-to-close ratio: ${summary.listToClosePercent === null ? "Unavailable" : decimal(summary.listToClosePercent) + "%"} (${summary.ratioSampleCount} sales; average ClosePrice / ListPrice)`,
    `Sold transactions analyzed: ${summary.soldCount}`,
    "", "12-month trend:", summarizeMarketTrend(summary.monthly),
  ].join("\n");
}
