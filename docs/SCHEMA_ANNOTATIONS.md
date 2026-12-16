# MLS schema annotations

These notes describe fields referenced by application SQL or transformations. Data types are listed only where the repository verifies them from declared TypeScript result types; those declarations are not a substitute for the live database schema. Inspect the authorized database metadata before relying on physical SQL types. The repository contains no checked-in MLS schema dump.

## `rets_property` — active listings

| Column | Verified type | Meaning and actual use | Handling / limits |
|---|---|---|---|
| `L_ListingID` | string in app | Listing identifier returned in cards; recommendation target lookup and candidate deduplication; ordinal follow-up selects it from session results. | Target lookup uses `LIMIT 1`; no cross-table join. |
| `L_DisplayId` | string | Alternate display identifier selected by active search. | Not used to join or calculate. |
| `L_Address` | nullable string | Listing address shown in result cards. | Missing value displays “Address unavailable.” |
| `L_City` | nullable string | Exact city filter for active search; displayed; recommendation candidate constraint and comp validation city. | Exact equality; missing target city prevents comp validation. |
| `L_Zip` | nullable string | Postal code selected by active search. | Not currently used as a filter or displayed in formatter. |
| `LMD_MP_Latitude`, `LMD_MP_Longitude` | number or string, nullable | Latitude/longitude selected as aliases `lat`/`lng`. | Not used for radius filtering or distance calculations. |
| `L_SystemPrice` | numeric-like | Aliased as `price` in active search; semantic description and recommendation price; candidate price band/sort. | Active maximum price is `<=`; output handles null as unavailable. |
| `L_Keyword2` | numeric-like | Aliased as beds; bedroom minimum filter; semantic text and recommendation score. | Result formatter renders unknown when missing. |
| `LM_Dec_3` | numeric-like | Aliased as baths; bathroom minimum filter; semantic text and cards. | Nullable/unknown values remain unavailable. |
| `LM_Int2_3` | numeric-like | Aliased as sqft; minimum-area filter; semantic/recommendation similarity and sold-comp size band. | Comp assessment needs a positive value. |
| `L_Type_` | nullable string | Exact property type filter; semantic text and recommendations. | Recommendation candidates require the target value when present. |
| `L_Status` | string | Active search and semantic/recommendation candidates require `Active`. | Filter is in SQL; no inactive results are intentionally returned. |
| `AssociationFee` | numeric-like nullable | Maximum HOA filter and card display. | Null is not treated as zero; exact `<=` filter. |
| `DaysOnMarket` | numeric-like nullable | Displayed in active listing cards. | Not currently used to rank results. |
| `PoolPrivateYN`, `ViewYN` | nullable string/boolean-like | Exact pool and view filters; boolean-like true values are shown as badges. | Parser maps requests to string `True`; database encoding must match. |
| `FireplaceYN` | nullable string | Selected by active search. | Not filtered or displayed by current formatter. |
| `PhotoCount` | numeric-like nullable | Number of photos displayed in cards. | Missing count is omitted. |
| `YearBuilt` | nullable number/numeric-like | Selected by active search and included in semantic/recommendation embedding text. | Missing values are omitted from embedding text. |
| `L_Remarks` | nullable text | Semantic search requires nonblank remarks and includes remarks in Gemini embedding text; recommendation candidate text also includes remarks. | Semantic query samples at most 50 active remarked records; text is normalized/truncated for embedding. |
| `LA1_UserFirstName`, `LA1_UserLastName`, `LO1_OrganizationName` | nullable strings | Selected in active search result. | Not displayed by current formatter. |
| `id` | physical ordering key; type not verified | Used as a deterministic tie-breaker after price/listing ID in queries. | Physical schema and uniqueness are not documented here. |

Active query filters available in `parsePropertyQuery.ts`: city, maximum price, minimum beds/baths/square feet, property type (mapped from condo/townhouse/single family/land), pool, view, and maximum HOA. Results order by price then `id`; page defaults to 10, with a hard maximum of 50 rows and offset pagination.

## `california_sold` — closed transactions

| Column | Verified type | Meaning and actual use | Handling / limits |
|---|---|---|---|
| `ListingKey` | number in app declaration | Sold-record identifier returned by sold-comps query. | No join from `L_ListingID` is implemented. |
| `UnparsedAddress` | nullable string | Address displayed in sold-comps text. | Missing address becomes “Address unavailable.” |
| `City` | nullable string | Exact city filter for sold comps, market stats, and comp validation. | City equality, not geospatial proximity. |
| `CloseDate` | string in app declaration | Reporting-window filter and sold comps ordering. | Market summary excludes current partial month; comp validation uses prior six months through today. |
| `ClosePrice` | nullable numeric | Sale price in market aggregates, sold-comps display, and price validation. | Market/validation require positive close price; nulls excluded from calculations. |
| `ListPrice` | nullable numeric | Denominator in list-to-close calculation. | Only positive values contribute. Formula is average of each valid sale's `ClosePrice / ListPrice * 100`. |
| `OriginalListPrice` | nullable numeric | Returned in sold-comps query. | Not currently used for display or calculations. |
| `DaysOnMarket` | nullable numeric | Averaged in market summary when nonnegative; included in sold-comps rows. | Negative and missing values excluded from average; sample count is shown. |
| `BedroomsTotal`, `BathroomsTotalInteger` | nullable numeric | Returned by sold-comps query. | Not currently used to select market-summary records or calculate price estimates. |
| `LivingArea` | nullable numeric | Price-per-square-foot aggregate and comp-validation size match. | Requires positive area. Candidate comp range is 80–120% of active home's square footage. |
| `PropertyType` | string | Queries restrict summaries/comps/validation to `Residential`. | `PropertySubType` is not used for those filters. |
| `PropertySubType` | nullable string | Returned by sold-comps query. | Not used for market calculations or candidate validation. |
| `YearBuilt` | nullable numeric | Returned by sold-comps query. | Not used to select comps or calculate prices. |
| `ListAgentFullName`, `ListOfficeName`, `BuyerOfficeName` | nullable strings | Returned by sold-comps query. | Not currently displayed by the assistant formatter. |

## Actual calculations and cross-table use

Market analytics query residential sales with positive `ClosePrice` in the 12 completed calendar months before the current month. Monthly average close price is `SUM(ClosePrice) / soldCount`. The 12-month median is computed over all eligible transactions using ordered row numbers and the middle one or two values. Average DOM excludes null/negative values. Average price per square foot includes positive living areas. List-to-close is an unweighted average of each eligible `ClosePrice / ListPrice * 100` ratio where `ListPrice > 0`, over all records in the requested aggregate. The trend compares the first and last available monthly average: `(last / first - 1) * 100`; less than 1% absolute change is described as relatively stable. Monthly output is ordered ascending and limited to 12.

Sold comps by city default to 12 months (the CLI can pass another positive month count), require `PropertyType = 'Residential'`, order newest first, and limit to 50. Recommendation first looks up an active-table target by `L_ListingID`; up to 50 active candidates are constrained by matching city and type when available, and target price and square footage each use a 50–150% band when available. Hybrid similarity ranks those active candidates using structured price/bedroom/city/area similarity plus Gemini embedding similarity and keeps up to five.

For each recommended listing, comp validation then queries `california_sold` for same-city residential sales in the previous six months with positive `ClosePrice`, positive `LivingArea`, and `LivingArea` between 80% and 120% of the candidate's active-listing area. It calculates average `ClosePrice / LivingArea` over qualifying rows and multiplies by the candidate's square footage. Delta percentage is `(active list price - estimated comp value) / estimated comp value * 100`. There is no `JOIN`, listing-key match, address match, coordinate distance, or property subtype match. This is an approximate evidence-based screen, not a formal valuation.

## Schema verification note

The TypeScript code is the source for which fields the application queries. The local `index-documents.ts` command can index live `SHOW COLUMNS FROM california_sold` names into the RAG index, but that generated index is local and is not a checked-in schema definition. No private schema export or property records are included here.
