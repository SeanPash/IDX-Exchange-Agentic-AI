# Trestle RESO Property field definitions

Source: Trestle Documentation, Property resource field metadata, https://trestle-documentation.corelogic.com/metadata/resources/Property/ (accessed 2026-11-17).
These are RESO-standard metadata definitions. They do not establish columns present in the local california_sold table.

- ListingKey: A unique identifier for this record from the immediate source. This is the local key of the system.
- ClosePrice: The amount of money paid by the purchaser to the seller for the property under the agreement.
- CloseDate: For for-sale listings, the date the purchase agreement was fulfilled. This is the date entered by the agent reflecting when the change occurred contractually, not a timestamp of when the change was made in the MLS.
- OriginalListPrice: The original price of the property on the initial agreement between the seller and the seller's broker.
- ListPrice: The current price of the property as determined by the seller and the seller's broker. For auctions, this is the minimum or reserve price.
- DaysOnMarket: The number of days the listing is on market, as defined by the MLS business rules.
- PropertyType: A list of types of properties (e.g., Residential, Lease, Income, Land, Mobile, Commercial Sale).
- PropertySubType: A list of types of residential and residential lease properties (e.g., Single-Family Residence, Condominium, Townhouse) or a list of subtypes for mobile (e.g., Manufactured Home, Manufactured On Land).
- LivingArea: The total livable area within the structure.
- BedroomsTotal: The total number of bedrooms in the dwelling.
- BathroomsTotalInteger: The simple sum of the number of bathrooms. For example, two full bathrooms and one half bathroom are represented as 3 in this integer field.
- YearBuilt: The year that an occupancy permit is first granted for the house or other local measure of initial habitability of the build.
- AssociationFee: A fee paid by the homeowner to the homeowner association that is used for upkeep of common areas, the neighborhood or other association-related benefits.
- PoolPrivateYN: The property has a privately owned pool that is included in the sale/lease.
- StandardStatus: The status of the listing as it reflects the state of the contract between the listing agent and seller, or an agreement with a buyer (e.g., Active, Active Under Contract, Canceled, Closed, Expired, Pending, Withdrawn). This is a single-select field.
