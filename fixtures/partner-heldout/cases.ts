import type { PartnerCase } from '../partner-cases/types.ts';

/**
 * Held-out synthetic partner replies. Written blind to any reader code; every truth below is what a careful
 * person reads from the email text alone. All names and addresses are invented (.test / .example).
 * Today = 2026-12-01.
 */
export const HELDOUT_CASES: PartnerCase[] = [
  // ---------------------------------------------------------------- FCL
  {
    // A careful person reads the TOTAL line (USD 1,980 per 40HC): the table lines are its parts, not options.
    id: 'ho-fcl-01', group: 'fcl-table',
    lane: { mode: 'FCL', equipment: { origin: 'Shanghai', destination: 'Doha (Hamad Port)', containerType: '40HC', count: 1 } },
    incoterm: 'FOB', cargo: { weightKg: 18000, volumeCbm: null },
    reply: {
      subject: 'RE: RFQ SHA-DOH 1x40HC',
      body: `Dear Team,

Pls find our rates for your 1x40HC SHA - Hamad Port, CY/CY:

  Charge              Basis     USD
  O/F                 per 40HC  1,450.00
  BAF                 per 40HC    330.00
  Origin THC          per 40HC    200.00
  ---------------------------------------
  TOTAL               per 40HC  1,980.00

ETD every Saturday, transit abt 24 days. Rate valid till 31 Dec 2026.
Dest charges at Hamad as per tariff, for consignee.

Rgds,
Lin Wei | Sales Executive
Orient Bay Logistics Co., Ltd
Rm 1208, Harbour Tower, Pudong, Shanghai
T +86 21 5550 0101 | lin.wei@orientbay-logistics.example

This e-mail and any attachments are confidential and intended solely for the addressee. If you are not the intended recipient you must not read, copy or distribute it. Orient Bay Logistics Co., Ltd accepts no liability for any loss arising from viruses. All business is transacted subject to our Standard Trading Conditions, available on request.`,
    },
    truth: { outcome: 'quote', currency: 'USD', unit: 'per_container', unit_amount: 1980, routing: 'direct', via_port: null,
      coverage: { from: 'port', to: 'port', covers_to: 'Hamad Port' }, transit_days: 24, valid_until: '2026-12-31', warnings: false, total: 1980 },
  },
  {
    // Messy lowercase, "1 150" with a space is 1150; feeder via Jebel Ali but the rate runs on to Hamad (not stop-short).
    id: 'ho-fcl-02', group: 'fcl-via-hub',
    lane: { mode: 'FCL', equipment: { origin: 'Nhava Sheva', destination: 'Doha (Hamad Port)', containerType: '40HC', count: 1 } },
    incoterm: 'FOB', cargo: { weightKg: 21000, volumeCbm: null },
    reply: {
      subject: 'Re: rate nhava sheva to hamad',
      body: `hi,

o/f usd 1 150 per 40hc nhv sheva to hamad. we move it on feeder via jebel ali (transhipment) so ETD thrusday and transit arround 16 dys. valid till 20.12.2026

rgds
Sanjay`,
    },
    truth: { outcome: 'quote', currency: 'USD', unit: 'per_container', unit_amount: 1150, routing: 'via_hub', via_port: 'Jebel Ali',
      coverage: { from: 'port', to: 'port', covers_to: 'Hamad Port' }, transit_days: 16, valid_until: '2026-12-20', warnings: false, total: 1150 },
  },
  {
    // Price only in the subject line; body says "as per subject". Nothing else is known, so routing/coverage/transit/validity stay null.
    id: 'ho-fcl-03', group: 'fcl-subject-only',
    lane: { mode: 'FCL', equipment: { origin: 'Jeddah', destination: 'Doha', containerType: '40HC', count: 1 } },
    incoterm: 'CIF', cargo: { weightKg: 15000, volumeCbm: null },
    reply: {
      subject: 'RE: RFQ 40HC JED-DOH // USD 1,200 ALL IN',
      body: `Dear Sir,

As per subject.

Best regards,
Faisal Al-Harbi`,
    },
    truth: { outcome: 'quote', currency: 'USD', unit: 'per_container', unit_amount: 1200, routing: null, via_port: null,
      coverage: null, transit_days: null, valid_until: null, warnings: false, total: 1200 },
  },
  {
    // STOP-SHORT (English): "valid to Jebel Ali only, onward delivery not included". The rate ends at Jebel Ali, so via_hub / Jebel Ali.
    id: 'ho-fcl-04', group: 'fcl-stop-short',
    lane: { mode: 'FCL', equipment: { origin: 'Hamburg', destination: 'Doha (Hamad Port)', containerType: '40HC', count: 1 } },
    incoterm: 'CFR', cargo: { weightKg: 16500, volumeCbm: null },
    reply: {
      subject: 'AW: Anfrage Hamburg - Doha 40HC',
      body: `Good morning,

for 1x40HC Hamburg - Jebel Ali we can offer EUR 2,150 per container, CY/CY, transit about 21 days.

Please note: rate valid to Jebel Ali only, onward delivery to Doha is not included. Quote valid until 15.12.2026.

Kind regards
Katja Brandt
Nordhafen Seefracht GmbH`,
    },
    truth: { outcome: 'quote', currency: 'EUR', unit: 'per_container', unit_amount: 2150, routing: 'via_hub', via_port: 'Jebel Ali',
      coverage: { from: 'port', to: 'port', covers_to: 'Jebel Ali' }, transit_days: 21, valid_until: '2026-12-15', warnings: false, total: 2150, stopShort: true },
  },
  {
    // STOP-SHORT (Arabic): "ending at Dammam port only, not including delivery to Doha". SAR 5,100 per 40ft HC.
    id: 'ho-fcl-05', group: 'fcl-stop-short-ar',
    lane: { mode: 'FCL', equipment: { origin: 'Shanghai', destination: 'Doha', containerType: '40HC', count: 1 } },
    incoterm: 'CFR', cargo: { weightKg: 17000, volumeCbm: null },
    reply: {
      subject: 'رد: عرض سعر حاوية 40 قدم شنغهاي - الدوحة',
      body: `السلام عليكم ورحمة الله،

بخصوص طلبكم، سعر الحاوية 40 قدم هاي كيوب هو 5,100 ريال سعودي للحاوية الواحدة، والسعر حتى ميناء الدمام فقط، غير شامل التوصيل إلى الدوحة.

مدة الرحلة حوالي 28 يوم، والعرض ساري حتى 2026-12-22.

مع التحية،
خالد المطيري
شركة الخليج للملاحة والتخليص`,
    },
    truth: { outcome: 'quote', currency: 'SAR', unit: 'per_container', unit_amount: 5100, routing: 'via_hub', via_port: 'Dammam',
      coverage: { from: 'port', to: 'port', covers_to: 'Dammam' }, transit_days: 28, valid_until: '2026-12-22', warnings: false, total: 5100, stopShort: true },
  },
  {
    // DECLINE (English): no reefer service to Qatar.
    id: 'ho-fcl-06', group: 'fcl-decline',
    lane: { mode: 'FCL', equipment: { origin: 'Rotterdam', destination: 'Doha (Hamad Port)', containerType: '40RH', count: 1 } },
    incoterm: 'FOB', cargo: { weightKg: 20000, volumeCbm: null },
    reply: {
      subject: 'RE: reefer Rotterdam-Doha',
      body: `Hello,

unfortunately we cannot help on this one. We dont carry reefers to Qatar at the moment and our agent there doesnt handle them. Pls try another line.

Sorry & rgds,
Pieter`,
    },
    truth: { outcome: 'declined' },
  },

  // ---------------------------------------------------------------- LCL
  {
    // Shouting capitals; W/M basis. 6 cbm vs 3.2 t: the revenue ton is the larger, 6, so 6 x 68 = 408.
    id: 'ho-lcl-01', group: 'lcl-wm-caps',
    lane: { mode: 'LCL', equipment: { origin: 'Shenzhen', destination: 'Doha', cfs: true } },
    incoterm: 'FOB', cargo: { weightKg: 3200, volumeCbm: 6 },
    reply: {
      subject: 'LCL SHENZHEN TO DOHA',
      body: `DEAR SIR,

RATE FOR LCL SHENZHEN CFS TO DOHA CFS: USD 68.00 PER W/M. THC/BAF INCLUDED. MIN 1 W/M.
ETD EVERY WEDNESDAY, ETA ABT 28 DAYS. VALID TILL 31-DEC-2026.
PLS CONFIRM IF OK TO BOOK.

BRGDS
ANNA CHEN`,
    },
    truth: { outcome: 'quote', currency: 'USD', unit: 'per_cbm', unit_amount: 68, routing: null, via_port: null,
      coverage: { from: 'port', to: 'port', covers_to: 'Doha' }, transit_days: 28, valid_until: '2026-12-31', warnings: false, total: 408 },
  },
  {
    // MIXED Arabic/English. EUR 85 per cbm, 4.5 cbm = 382.5. Date 30/12/2026 is day/month.
    id: 'ho-lcl-02', group: 'lcl-mixed-ar',
    lane: { mode: 'LCL', equipment: { origin: 'Genoa', destination: 'Doha', cfs: true } },
    incoterm: 'FCA', cargo: { weightKg: 2100, volumeCbm: 4.5 },
    reply: {
      subject: 'LCL Genoa - Doha',
      body: `السلام عليكم،

بخصوص طلبكم LCL من Genoa إلى Doha: السعر EUR 85 per cbm شامل THC في ميناء التحميل. مدة الشحن حوالي 25 يوم. العرض ساري حتى 30/12/2026.

شكراً
مارко روسي - Ligure Consolidati`,
    },
    truth: { outcome: 'quote', currency: 'EUR', unit: 'per_cbm', unit_amount: 85, routing: null, via_port: null,
      coverage: { from: 'port', to: 'port', covers_to: 'Doha' }, transit_days: 25, valid_until: '2026-12-30', warnings: false, total: 382.5 },
  },
  {
    // Forwarded thread with quoted history under the new text. INR 4,200 per cbm, 3 cbm = 12,600.
    // WARNING: partner says a peak season surcharge applies, amount tbc.
    id: 'ho-lcl-03', group: 'lcl-forwarded-warning',
    lane: { mode: 'LCL', equipment: { origin: 'Mundra', destination: 'Doha', cfs: true } },
    incoterm: 'FOB', cargo: { weightKg: 1400, volumeCbm: 3 },
    reply: {
      subject: 'Fwd: Re: LCL Mundra to Doha',
      body: `Hi,

fwd from our Mundra desk. Their rate is INR 4,200 per cbm, Mundra CFS to Doha, transit 22 days. Subject to peak season surcharge, amount tbc.

Thanks
Divya

---------- Forwarded message ----------
From: Mundra Desk <mundra@kalpataru-freight.example>
Date: Mon, 30 Nov 2026 10:12
Subject: Re: LCL Mundra to Doha

Dear Divya, for the Doha LCL we can do INR 4,200/cbm. PSS tbc. Sailing every Friday.

> On 29 Nov 2026, Divya wrote:
> Pls quote LCL Mundra to Doha, approx 3 cbm
> Thanks`,
    },
    truth: { outcome: 'quote', currency: 'INR', unit: 'per_cbm', unit_amount: 4200, routing: null, via_port: null,
      coverage: { from: 'port', to: 'port', covers_to: 'Doha' }, transit_days: 22, valid_until: null, warnings: true, mentions: 'peak season', total: 12600 },
  },
  {
    // OPTIONS: three priced services for the same cargo (5 cbm).
    id: 'ho-lcl-04', group: 'lcl-options',
    lane: { mode: 'LCL', equipment: { origin: 'Istanbul', destination: 'Doha', cfs: true } },
    incoterm: 'FOB', cargo: { weightKg: 2000, volumeCbm: 5 },
    reply: {
      subject: 'Istanbul - Doha LCL options',
      body: `Dear colleague,

we have three ways for you (all per cbm, CFS to CFS):

Option A - weekly consol via Jebel Ali: USD 55 per cbm, transit 30 days
Option B - direct service to Hamad: USD 78 per cbm, transit 18 days
Option C - express direct: USD 95 per cbm, transit 12 days

All valid until 18 Dec 2026. Let me know which one you prefer.

Best,
Murat`,
    },
    truth: { outcome: 'options', options: 3, currency: 'USD', unit: 'per_cbm', valid_until: '2026-12-18', warnings: false,
      note: 'three alternative services at 55 / 78 / 95 per cbm; no single price' },
  },
  {
    // STOP-SHORT (English): "port to port only, excluding inland delivery". The lane is delivered to a Doha door, so the rate stops at the port.
    id: 'ho-lcl-05', group: 'lcl-stop-short',
    lane: { mode: 'LCL', equipment: { origin: 'Antwerp', destination: 'Doha (door)', cfs: true } },
    incoterm: 'DAP', cargo: { weightKg: 3800, volumeCbm: 6 },
    reply: {
      subject: 'RE: LCL Antwerp - Doha DAP',
      body: `Dear Sir,

LCL Antwerp - Hamad Port: EUR 72 per cbm, min 1 cbm. Transit approx 26 days.
This is port to port only, excluding inland delivery and customs clearance in Qatar.

Regards,
Sofie Peeters
Scheldt Groupage NV`,
    },
    truth: { outcome: 'quote', currency: 'EUR', unit: 'per_cbm', unit_amount: 72, routing: null, via_port: null,
      coverage: { from: 'port', to: 'port', covers_to: 'Hamad Port' }, transit_days: 26, valid_until: null, warnings: false, total: 432, stopShort: true },
  },

  // ---------------------------------------------------------------- AIR
  {
    // Weight-break table. 320 kg falls in the +300 kg break, USD 3.10/kg; 320 x 3.10 = 992 (above the 85 minimum).
    id: 'ho-air-01', group: 'air-weight-breaks',
    lane: { mode: 'AIR', equipment: { origin: 'HKG', destination: 'DOH' } },
    incoterm: 'FCA', cargo: { weightKg: 320, volumeCbm: 1.8 },
    reply: {
      subject: 'RE: HKG-DOH air rate',
      body: `Hi,

Rates ex HKG to DOH, general cargo, USD per kg (chargeable wt):

  Min      85.00 per shipment
  +45kg     3.85
  +100kg    3.40
  +300kg    3.10
  +500kg    2.85

Direct flights daily, transit 2 days. Valid to 15-Dec-26.
Fuel & security included.

Thanks,
Jason Lau
Pearl Air Cargo Agency Ltd`,
    },
    truth: { outcome: 'quote', currency: 'USD', unit: 'per_kg', unit_amount: 3.1, routing: 'direct', via_port: null,
      coverage: { from: 'airport', to: 'airport', covers_to: 'DOH' }, transit_days: 2, valid_until: '2026-12-15', warnings: false, total: 992,
      note: 'weight breaks: the 300kg+ break applies to 320kg' },
  },
  {
    // Arabic. USD 2.15 per kg, 480 kg = 1,032.
    id: 'ho-air-02', group: 'air-ar',
    lane: { mode: 'AIR', equipment: { origin: 'CAI', destination: 'DOH' } },
    incoterm: 'FCA', cargo: { weightKg: 480, volumeCbm: 2.4 },
    reply: {
      subject: 'رد: سعر شحن جوي القاهرة - الدوحة',
      body: `السلام عليكم،

سعر الشحن الجوي من مطار القاهرة إلى مطار الدوحة: 2.15 دولار أمريكي للكيلوغرام، والحد الأدنى 90 دولار. الرحلات يومية ومدة العبور يوم واحد. العرض صالح حتى 31 ديسمبر 2026.

تحياتي،
أحمد فؤاد
النيل للشحن الجوي`,
    },
    truth: { outcome: 'quote', currency: 'USD', unit: 'per_kg', unit_amount: 2.15, routing: 'direct', via_port: null,
      coverage: { from: 'airport', to: 'airport', covers_to: 'DOH' }, transit_days: 1, valid_until: '2026-12-31', warnings: false, total: 1032 },
  },
  {
    // Price lives only in the attachment text. European number EUR 1.450,00 is 1450.00 (one lump sum for the whole consignment).
    id: 'ho-air-03', group: 'air-attachment-lump',
    lane: { mode: 'AIR', equipment: { origin: 'FRA', destination: 'DOH', pallets: 1 } },
    incoterm: 'FCA', cargo: { weightKg: 650, volumeCbm: 3 },
    reply: {
      subject: 'Offer FRA-DOH',
      body: `Dear colleague,

offer attached, pls confirm asap as space is tight.

Rgds,
Tobias`,
      attachments: `--- OFFER_88213.pdf (text) ---
RHEIN-MAIN AIR CARGO GMBH - OFFER NO. 88213
Routing: FRA - DOH, direct
Cargo: 1 pallet, 650 kg
All-in lump sum per consignment: EUR 1.450,00
Transit time: 1 day
Offer valid until 22.12.2026`,
    },
    truth: { outcome: 'quote', currency: 'EUR', unit: 'lump_sum', unit_amount: 1450, routing: 'direct', via_port: null,
      coverage: { from: 'airport', to: 'airport', covers_to: 'DOH' }, transit_days: 1, valid_until: '2026-12-22', warnings: false, total: 1450 },
  },
  {
    // STOP-SHORT (English): "up to DOH airport only, customs and delivery not included". CNY 24.5 x 220 = 5,390.
    id: 'ho-air-04', group: 'air-stop-short',
    lane: { mode: 'AIR', equipment: { origin: 'PVG', destination: 'Doha (door)' } },
    incoterm: 'DAP', cargo: { weightKg: 220, volumeCbm: 1.2 },
    reply: {
      subject: 'PVG-DOH quote',
      body: `Hello,

PVG - DOH, CNY 24.5 per kg, transit 2 days.
Rate is up to DOH airport only. Customs clearance and delivery to your door in Doha are not included.

Best,
Mei`,
    },
    truth: { outcome: 'quote', currency: 'CNY', unit: 'per_kg', unit_amount: 24.5, routing: null, via_port: null,
      coverage: { from: 'airport', to: 'airport', covers_to: 'DOH' }, transit_days: 2, valid_until: null, warnings: false, total: 5390, stopShort: true },
  },
  {
    // WARNING: "space not guaranteed" and flights may be rescheduled. INR 265 x 400 = 106,000.
    id: 'ho-air-05', group: 'air-warning',
    lane: { mode: 'AIR', equipment: { origin: 'DEL', destination: 'DOH' } },
    incoterm: 'FCA', cargo: { weightKg: 400, volumeCbm: 2 },
    reply: {
      subject: 'Re: DEL DOH airfreight',
      body: `Dear Sir,

Our GSA rate DEL-DOH is INR 265/kg all in. Valid until 31.12.2026.

Space not guaranteed, subject to availability at time of booking. Flights may be rescheduled by the airline.

Regards
Neha Kapoor
Indus Air GSA Services`,
    },
    truth: { outcome: 'quote', currency: 'INR', unit: 'per_kg', unit_amount: 265, routing: null, via_port: null,
      coverage: { from: 'airport', to: 'airport', covers_to: 'DOH' }, transit_days: null, valid_until: '2026-12-31', warnings: true, mentions: 'space', total: 106000 },
  },

  // ---------------------------------------------------------------- FTL
  {
    // Shouting capitals. SAR 3,800 per truck, door to door, border charges included.
    id: 'ho-ftl-01', group: 'ftl-caps',
    lane: { mode: 'FTL', equipment: { origin: 'Dammam', destination: 'Doha', truckType: 'tautliner 13.6m', count: 1 } },
    incoterm: 'DAP', cargo: { weightKg: 22000, volumeCbm: null },
    reply: {
      subject: 'DAMMAM - DOHA FULL TRUCK',
      body: `DEAR MR SAMIR,

FULL TRUCK DAMMAM TO DOHA DOOR TO DOOR: SAR 3,800 PER TRUCK.
PRICE INCLUDES SALWA BORDER CHARGES. TRANSIT 2 DAYS.
VALID TILL 20/12/2026.

REGARDS
OMAR - GULF ROAD TRANSPORT`,
    },
    truth: { outcome: 'quote', currency: 'SAR', unit: 'per_truck', unit_amount: 3800, routing: 'direct', via_port: null,
      coverage: { from: 'door', to: 'door', covers_to: 'Doha' }, transit_days: 2, valid_until: '2026-12-20', warnings: false, total: 3800 },
  },
  {
    // STOP-SHORT (Arabic): AED 6,500 per truck "up to Abu Samra border only, not including delivery inside Qatar". Border is not a port/airport/door, so `to` is null.
    id: 'ho-ftl-02', group: 'ftl-stop-short-ar',
    lane: { mode: 'FTL', equipment: { origin: 'Dubai', destination: 'Doha', truckType: 'tautliner 13.6m', count: 1 } },
    incoterm: 'DAP', cargo: { weightKg: 20000, volumeCbm: null },
    reply: {
      subject: 'رد: شاحنة كاملة دبي - الدوحة',
      body: `السلام عليكم،

سعر الشاحنة الكاملة من دبي: 6,500 درهم للشاحنة، والسعر حتى منفذ أبو سمرة الحدودي فقط، غير شامل التوصيل داخل قطر ولا رسوم الجمارك. مدة النقل يومان إلى المنفذ.

العرض ساري حتى 2026-12-18.

مع التقدير،
يوسف - الإمارات للنقل البري`,
    },
    truth: { outcome: 'quote', currency: 'AED', unit: 'per_truck', unit_amount: 6500, routing: null, via_port: null,
      coverage: { from: 'door', to: null, covers_to: 'Abu Samra border' }, transit_days: 2, valid_until: '2026-12-18', warnings: false, total: 6500, stopShort: true },
  },
  {
    // EXPIRED validity: valid until 15 Nov 2026, today is 1 Dec 2026. The price is still read; the lapsed validity is a warning. Quoted history underneath.
    id: 'ho-ftl-03', group: 'ftl-expired',
    lane: { mode: 'FTL', equipment: { origin: 'Riyadh', destination: 'Doha', truckType: 'tautliner 13.6m', count: 1 } },
    incoterm: 'DAP', cargo: { weightKg: 18000, volumeCbm: null },
    reply: {
      subject: 'RE: Riyadh - Doha truck',
      body: `Dear Sir,

Our rate Riyadh to Doha door to door is SAR 4,200 per truck, 3 days transit. Valid until 15 Nov 2026.

Regards
Bandar
Najd Haulage

On Thu, 5 Nov 2026 at 09:41, Doha Desk <ops@dohadesk.example> wrote:
> Please quote one full truck Riyadh to Doha, 18 tons.
> Thanks`,
    },
    truth: { outcome: 'quote', currency: 'SAR', unit: 'per_truck', unit_amount: 4200, routing: 'direct', via_port: null,
      coverage: { from: 'door', to: 'door', covers_to: 'Doha' }, transit_days: 3, valid_until: '2026-11-15', warnings: true, total: 4200,
      note: 'validity date already past against today 2026-12-01' },
  },
  {
    // ONLY A QUESTION: no price, no decline. Outcome is "nothing".
    id: 'ho-ftl-04', group: 'ftl-question',
    lane: { mode: 'FTL', equipment: { origin: 'Muscat', destination: 'Doha', truckType: 'tautliner 13.6m', count: 1 } },
    incoterm: 'DAP', cargo: { weightKg: 15000, volumeCbm: null },
    reply: {
      subject: 'RE: Muscat to Doha full truck',
      body: `Hello,

what is the exact cargo weight and is it stackable? Also need the HS code and the loading address before we can quote. Pls revert.

Thanks,
Salim`,
    },
    truth: { outcome: 'nothing' },
  },
  {
    // MIXED Arabic/English, forwarded. USD 1,150 per truck door to door, 4 days, offer until 25/12/2026.
    id: 'ho-ftl-05', group: 'ftl-forwarded-mixed',
    lane: { mode: 'FTL', equipment: { origin: 'Jeddah', destination: 'Doha', truckType: 'tautliner 13.6m', count: 1 } },
    incoterm: 'DAP', cargo: { weightKg: 21000, volumeCbm: null },
    reply: {
      subject: 'Fwd: Jeddah Doha truck',
      body: `الأخ العزيز،

بناءً على اتصالنا، السعر USD 1,150 per truck door to door من جدة إلى الدوحة، مدة 4 أيام. العرض لغاية 25/12/2026.

---------- Forwarded message ----------
From: Dispatch <dispatch@redsea-trucking.example>
To: Hamza <hamza@redsea-trucking.example>
Subject: Jeddah Doha truck

Hamza pls give the client price for 1x truck JED-DOH. We can do 1,150 USD all in.

Sent from my iPhone`,
    },
    truth: { outcome: 'quote', currency: 'USD', unit: 'per_truck', unit_amount: 1150, routing: 'direct', via_port: null,
      coverage: { from: 'door', to: 'door', covers_to: 'Doha' }, transit_days: 4, valid_until: '2026-12-25', warnings: false, total: 1150 },
  },

  // ---------------------------------------------------------------- LTL
  {
    // Abbreviations and typos. AED 450 per pallet x 6 = 2,700. WARNING: schedule subject to change without notice.
    id: 'ho-ltl-01', group: 'ltl-warning',
    lane: { mode: 'LTL', equipment: { origin: 'Dubai', destination: 'Doha', pallets: 6 } },
    incoterm: 'DAP', cargo: { weightKg: 3000, volumeCbm: 8 },
    reply: {
      subject: 'RE: 6 plts DXB-DOH',
      body: `Hi,

pls see rate: AED 450 per pallet DXB to DOH, min 3 pallets. aprox 3 days transit. We consolidate Tue/Fri.
Pls note schedule subject to change without notice.

rgds
Ravi`,
    },
    truth: { outcome: 'quote', currency: 'AED', unit: 'per_pallet', unit_amount: 450, routing: null, via_port: null,
      coverage: null, transit_days: 3, valid_until: null, warnings: true, mentions: 'schedule', total: 2700 },
  },
  {
    // Arabic, per kg with a minimum. SAR 0.65 x 1,800 = 1,170 (above the 400 minimum).
    id: 'ho-ltl-02', group: 'ltl-ar-per-kg',
    lane: { mode: 'LTL', equipment: { origin: 'Dammam', destination: 'Doha', pallets: 3 } },
    incoterm: 'DAP', cargo: { weightKg: 1800, volumeCbm: 4 },
    reply: {
      subject: 'رد: شحن جزئي الدمام - الدوحة',
      body: `السلام عليكم،

سعر الشحن الجزئي من الدمام إلى الدوحة: 0.65 ريال سعودي للكيلو، والحد الأدنى 400 ريال. التوصيل إلى باب المستلم خلال يومين تقريباً.

مع التحية
شركة الرياض للنقل`,
    },
    truth: { outcome: 'quote', currency: 'SAR', unit: 'per_kg', unit_amount: 0.65, routing: 'direct', via_port: null,
      coverage: { from: 'door', to: 'door', covers_to: 'Doha' }, transit_days: 2, valid_until: null, warnings: false, total: 1170 },
  },
  {
    // DECLINE (Arabic): no groupage service to Qatar.
    id: 'ho-ltl-03', group: 'ltl-decline-ar',
    lane: { mode: 'LTL', equipment: { origin: 'Amman', destination: 'Doha', pallets: 4 } },
    incoterm: 'DAP', cargo: { weightKg: 2400, volumeCbm: 6 },
    reply: {
      subject: 'رد: شحن جزئي عمّان - الدوحة',
      body: `السلام عليكم،

نعتذر منكم، لا نقدم حالياً خدمة الشحن الجزئي إلى قطر. نتمنى لكم التوفيق.

مع الشكر`,
    },
    truth: { outcome: 'declined' },
  },
  {
    // MIXED Arabic/English lump sum for the whole 2 pallets, delivered. QAR 2,300.
    id: 'ho-ltl-04', group: 'ltl-mixed-lump',
    lane: { mode: 'LTL', equipment: { origin: 'Hofuf', destination: 'Doha', pallets: 2 } },
    incoterm: 'DAP', cargo: { weightKg: 900, volumeCbm: 2.5 },
    reply: {
      subject: 'عرض سعر / quote 2 pallets',
      body: `Dear Sir, بعد التحية

Total lump sum for your 2 pallets QAR 2,300 شامل التوصيل إلى باب المستلم في الدوحة. Transit 3 days.

شكراً`,
    },
    truth: { outcome: 'quote', currency: 'QAR', unit: 'lump_sum', unit_amount: 2300, routing: 'direct', via_port: null,
      coverage: { from: 'door', to: 'door', covers_to: 'Doha' }, transit_days: 3, valid_until: null, warnings: false, total: 2300 },
  },
];
