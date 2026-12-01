---
type: reference
status: current
summary: "Generated field catalogue: expected and optional fields per document type. Edit packages/kernel/src/catalogue.ts, then pnpm docs:fields."
aliases: [Field catalogue]
tags: [marsa/extraction, marsa/spec]
---
# Document field catalogue

**For the owner to review.** Generated from `packages/kernel/src/catalogue.ts` (`pnpm docs:fields`); do not edit by hand. Edit the catalogue, then regenerate.

This is general knowledge of what each kind of document normally carries. It is **not** a list of customs requirements. For each document type a field is:

- **Expected**: a normal copy of this document has it. If the extraction does not find it, Review shows "Not on document".
- **Optional**: it may be there. Shown when found, hidden when not.
- **Not on this document** (everything else): never asked for and never shown.

Types marked *not reviewed* keep their current field list as Optional only; nothing is called missing on them until you review them.

## Repeating groups

**Invoice lines** (`commercial.lines`, matched by `line_no`): Line no., Description, HS code, Quantity, Unit, Unit price, Amount, Net weight, Gross weight, Marks

**Packing list lines** (`packing.lines`, matched by `line_no`): Line no., Description, HS code, Quantity, Unit, Packages, Net weight, Gross weight, Marks

**Journey legs** (`routing.legs`, matched by `sequence`): Leg no., Vessel, IMO no., Voyage, Port of loading, Port of discharge, Departure, Arrival

**Containers** (`cargo.containers`, matched by `number`): Container no., Seal no., Size and type, Packages, Gross weight, Measurement, Goods, HS code

**Flights** (`routing.flights`, matched by `sequence`): Leg no., Flight no., From, To, Flight date

**Handling codes** (`cargo.handling_codes`, matched by `code`): Code, Meaning

**Dangerous goods items** (`dg.items`, matched by `un_number`): UN no., Proper shipping name, Class, Packing group, Flash point, Packages, Quantity

**Supplier invoice lines** (`invoice.lines`, matched by `line_no`): Line no., Charge, Quantity, Unit price, Amount, Tax on the line, VAT rate of the line, Charged per

## Commercial invoice

- Expected: Invoice no., Issue date, Shipper, Consignee, Currency, Invoice total, Invoice lines
- Optional: Incoterm, Country of origin, Packages, Gross weight, Net weight, HS codes, Port of loading, Place of delivery, Vessel, Voyage, Package type, Measurement

## Packing list

- Expected: Invoice no., Consignee, Packages, Gross weight, Packing list lines
- Optional: Document no., Issue date, Shipper, Net weight, Measurement, Package type, HS codes, Containers, Place of delivery

## Bill of lading (house)

- Expected: Bill of lading no., Shipper, Consignee, Vessel, Voyage, Port of loading, Port of discharge, Packages, Gross weight, Goods description, Containers, Issue date
- Optional: Notify party, IMO no., Place of receipt, Place of delivery, ETD, Journey legs, Package type, Net weight, Measurement, HS codes, Carrier SCAC code, Booking no., Port of transshipment, Pre-carriage by, Routing "via", Master bill of lading no.

## Bill of lading (master)

- Expected: Bill of lading no., Shipper, Consignee, Vessel, Voyage, Port of loading, Port of discharge, Packages, Gross weight, Goods description, Containers, Issue date
- Optional: Notify party, IMO no., Place of receipt, Place of delivery, ETD, Journey legs, Package type, Net weight, Measurement, HS codes, Carrier SCAC code, Booking no., Port of transshipment, Pre-carriage by, Routing "via", House bill of lading no.

## Arrival notice

- Expected: Bill of lading no., Consignee, Vessel, Voyage, Port of discharge, ETA at port of discharge, Containers, Packages, Gross weight
- Optional: Issue date, ETA at final destination, Last free day, Place of delivery, Journey legs, Package type, Measurement, Goods description, Charges currency, Charges total, Charge lines

## Delivery order

- Expected: Bill of lading no., Consignee, Containers
- Optional: Document no., Issue date, Last free day, Vessel, Voyage, Packages, Gross weight, Package type, Measurement, Goods description

## Certificate of origin

- Expected: Document no., Shipper, Consignee, Country of origin, Goods description
- Optional: Invoice no., Issue date, Vessel, Voyage, Packages, Package type, Gross weight, HS codes

## Booking confirmation

- Expected: Booking no., Shipper, Vessel, Voyage, Port of loading, Port of discharge, ETD, Journey legs
- Optional: Consignee, Notify party, IMO no., Carrier SCAC code, Place of receipt, Port of transshipment, Pre-carriage by, Routing "via", ETA at port of discharge, SI cut-off, VGM cut-off, Cargo cut-off, Cut-off time zone, Packages, Gross weight, Package type, Measurement, Goods description, Containers

## Shipping instruction (not reviewed)

- Expected: none set
- Optional: Booking no., Shipper, Consignee, Notify party, Vessel, Voyage, IMO no., Port of loading, Port of discharge, Place of delivery, Place of receipt, Packages, Package type, Gross weight, Measurement, Goods description, HS codes, Containers

## CFS cargo receipt (not reviewed)

- Expected: none set
- Optional: Document no., Booking no., Issue date, Shipper, Packages, Package type, Gross weight, Measurement, Containers

## VGM declaration

- Expected: Booking no., Shipper, Containers, Verified gross mass (VGM)
- Optional: Tare weight, Gross weight, VGM method, Issue date, Document no.

## Customs declaration (not reviewed)

- Expected: none set
- Optional: Document no., Bill of lading no., Invoice no., Issue date, Consignee, Consignee CR no., Port of loading, Port of discharge, Place of delivery, Country of origin, HS codes, Goods description, Packages, Package type, Gross weight, Net weight, Containers, Currency, Invoice total

## Forwarder invoice (not reviewed)

- Expected: none set
- Optional: Document no., Bill of lading no., Issue date, Consignee, Consignee CR no., Charges currency, Charges total, Charge lines, IBAN

## Proof of delivery (not reviewed)

- Expected: none set
- Optional: Document no., Issue date, Consignee, Packages, Package type, Gross weight

## Quotation (not reviewed)

- Expected: none set
- Optional: Document no., Issue date, Consignee, Place of receipt, Port of loading, Port of discharge, Place of delivery, Incoterm, Packages, Package type, Gross weight, Measurement, Goods description, HS codes, Charges currency, Charges total, Charge lines

## CMR consignment note

- Expected: Document no., Shipper, Consignee, Carrier, Place of receipt, Place of delivery, Packages, Gross weight, Goods description
- Optional: Issue date, Vehicle registration, Package type, Measurement, HS codes, Invoice no.

## Air waybill

- Expected: Master air waybill no., Shipper, Consignee, Airport of departure, Airport of destination, Pieces, Gross weight, Chargeable weight, Goods description
- Optional: House air waybill no., Carrier, Notify party, Issue date, Flights, Handling codes, Measurement, HS codes, Currency

## Sea waybill

- Expected: Bill of lading no., Shipper, Consignee, Vessel, Voyage, Port of loading, Port of discharge, Packages, Gross weight, Goods description, Containers, Issue date
- Optional: Notify party, IMO no., Place of receipt, Place of delivery, ETD, Journey legs, Package type, Net weight, Measurement, HS codes, Carrier SCAC code, Booking no.

## Dangerous goods declaration

- Expected: Document no., Shipper, Dangerous goods items, Packages, Gross weight
- Optional: Booking no., Bill of lading no., Issue date, Consignee, Vessel, Voyage, Port of loading, Port of discharge, Package type, Containers

## Phytosanitary certificate

- Expected: Document no., Issue date, Shipper, Consignee, Country of origin, Goods description, Issuing authority
- Optional: Valid until, Port of loading, Port of discharge, Vessel, Voyage, Packages, Package type, Gross weight, Net weight, Containers, Treatment

## Health certificate

- Expected: Document no., Issue date, Shipper, Consignee, Country of origin, Goods description, Issuing authority
- Optional: Valid until, Port of loading, Port of discharge, Vessel, Voyage, Packages, Package type, Gross weight, Net weight, Containers

## Supplier invoice

- Expected: Supplier, Document no., Issue date, Charges currency, Charges total, Supplier invoice lines
- Optional: Kind of supplier, Our reference, Bill of lading no., Booking no., Containers, Due date, Tax total, Supplier VAT no., QR code text, IBAN, Account holder, Bank, Account no., SWIFT code, Vessel, Voyage

## SABER shipment certificate

- Expected: Document no., Issue date, Shipper, Consignee, Goods description
- Optional: Invoice no., Packages, Gross weight, Valid until, Issuing authority

## SABER product certificate (PCoC)

- Expected: Document no., Issue date, Shipper, Consignee, Goods description
- Optional: Valid until, Issuing authority

