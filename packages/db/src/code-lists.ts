// THE code lists of the data (decision 47). Each list is written ONCE, here. The ref_* tables of migration 0055 and 0053 were generated from these lists by
// `pnpm tsx tools/scripts/gen-code-list-sql.ts`, and packages/db/test/code-lists.db.test.ts fails when a table and its list here ever differ.
// Adding a code = add it here, add a migration that inserts it, and the test passes again. Pure data: no imports.

export const CODE_LIST_VERSION = '2026-12-09';

/** Why an RFQ ended (the words the screen shows are in packages/outcome/src/reasons.ts; a unit test keeps the codes the same). `outcomes`: which endings may use it. */
export const OUTCOME_REASONS: ReadonlyArray<{ code: string; outcomes: readonly string[]; label: string }> = [
  { code: 'price', outcomes: ['lost'], label: 'Our price was too high' },
  { code: 'timing', outcomes: ['lost'], label: 'The timing did not suit' },
  { code: 'competitor', outcomes: ['lost'], label: 'They went with a competitor' },
  { code: 'no_response', outcomes: ['lost', 'expired'], label: 'They never answered' },
  { code: 'customer_cancelled', outcomes: ['lost', 'cancelled'], label: 'The customer cancelled the shipment' },
  { code: 'cannot_serve', outcomes: ['lost', 'cancelled'], label: 'We could not serve this route or cargo' },
  { code: 'duplicate', outcomes: ['lost', 'cancelled'], label: 'It was a duplicate of another RFQ' },
  { code: 'other', outcomes: ['lost', 'expired', 'cancelled'], label: 'Another reason' },
];

/** Why a partner did not take part (partner_reply.decline_reason). Set by RULES from the words of the partner's decline: `pattern` is a case-insensitive regular expression written to mean the same in JavaScript and in PostgreSQL (`~*`); a db test runs both on the same sentences. No pattern = the fall-back. */
export const DECLINE_REASONS: ReadonlyArray<{ code: string; label: string; pattern: string }> = [
  { code: 'no_capacity', label: 'No space or capacity', pattern: 'no (space|capacity|equipment|availability)|fully booked|booked out|no room|space is tight|allocation' },
  { code: 'route_not_served', label: 'Does not serve this route', pattern: '(do not|dont|don.t|cannot|can.t|not|unable to) (cover|serve|operate|service|handle|offer)[^.]{0,40}(route|lane|port|destination|origin|country|trade)|no (service|coverage) (to|from)|not our (route|lane|trade)' },
  { code: 'cargo_not_accepted', label: 'Does not take this cargo', pattern: '(dangerous|hazardous|dg|reefer|perishable|oversize|out of gauge|this cargo|these goods|commodity)[^.]{0,40}(not accept|cannot|can.t|dont|don.t|do not|unable|no )|not accept(ing)? (dg|dangerous|hazardous|this cargo)' },
  { code: 'no_reason_given', label: 'No reason given', pattern: '' },
  { code: 'other', label: 'Another reason', pattern: '' },
];

/** Why a coordinator skipped the partner protection document (booking_leg.skip_reason_code; migration 0065). */
export const PROTECTION_SKIP_REASONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'partner_known_in_practice', label: 'We know this partner well' },
  { code: 'customer_requested', label: 'The customer asked for this partner' },
  { code: 'urgent', label: 'The shipment is urgent' },
  { code: 'other', label: 'Another reason' },
];

/** Why a partner was recorded as declining the partner protection document (booking_leg.protection_decline_code; migration 0065). A partner declining the BOOKING reuses DECLINE_REASONS. */
export const PROTECTION_DECLINE_REASONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'terms_not_accepted', label: 'The partner does not accept the terms' },
  { code: 'not_authorised', label: 'The person who answered cannot sign' },
  { code: 'no_reply_given', label: 'No reply was given' },
  { code: 'other', label: 'Another reason' },
];

/** What a partner's quote became. `outcome` is the label; the code says why. Written by the services that close an RFQ or see a partner pull a quote back. */
export const PARTNER_QUOTE_REASONS: ReadonlyArray<{ code: string; outcome: string; label: string }> = [
  { code: 'selected', outcome: 'won', label: 'Its price went into the quotation the customer accepted' },
  { code: 'not_selected', outcome: 'lost', label: 'Another quote was chosen, or this one was not chosen' },
  { code: 'rfq_lost', outcome: 'lost', label: 'The RFQ was lost' },
  { code: 'rfq_cancelled', outcome: 'lost', label: 'The RFQ was cancelled' },
  { code: 'rfq_expired', outcome: 'lost', label: 'The RFQ expired' },
  { code: 'validity_passed', outcome: 'expired', label: 'The quote was no longer valid when the RFQ closed' },
  { code: 'partner_withdrew', outcome: 'withdrawn', label: 'The partner pulled the quote back or declined afterwards' },
];

/** What happened to a partner's quote when the RFQ closed (partner_quote.outcome). */
export const PARTNER_QUOTE_OUTCOMES = ['won', 'lost', 'withdrawn', 'expired'] as const;

export const MODES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'FCL', label: 'Full container load' }, { code: 'LCL', label: 'Part container (consolidated)' }, { code: 'AIR', label: 'Air freight' },
  { code: 'FTL', label: 'Full truck load' }, { code: 'LTL', label: 'Part truck load' },
];

export const INCOTERMS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'EXW', label: 'Ex Works' }, { code: 'FCA', label: 'Free Carrier' }, { code: 'FAS', label: 'Free Alongside Ship' }, { code: 'FOB', label: 'Free On Board' },
  { code: 'CFR', label: 'Cost and Freight' }, { code: 'CIF', label: 'Cost, Insurance and Freight' }, { code: 'CPT', label: 'Carriage Paid To' }, { code: 'CIP', label: 'Carriage and Insurance Paid To' },
  { code: 'DAP', label: 'Delivered At Place' }, { code: 'DPU', label: 'Delivered At Place Unloaded' }, { code: 'DDP', label: 'Delivered Duty Paid' },
];

/** One vocabulary for what a price is per. `maps_to`: the code to read it as when two codes mean the same (lump_sum and per_shipment); '' when it stands alone. `aliases`: other spellings found in the code. */
export const UNITS: ReadonlyArray<{ code: string; label: string; maps_to: string; aliases: readonly string[] }> = [
  { code: 'per_container', label: 'Per container', maps_to: '', aliases: [] },
  { code: 'per_cbm', label: 'Per cubic metre (or revenue ton)', maps_to: '', aliases: [] },
  { code: 'per_kg', label: 'Per kilogram', maps_to: '', aliases: [] },
  { code: 'per_truck', label: 'Per truck', maps_to: '', aliases: [] },
  { code: 'per_pallet', label: 'Per pallet', maps_to: '', aliases: [] },
  { code: 'per_shipment', label: 'Per shipment', maps_to: '', aliases: ['flat'] },
  { code: 'per_awb', label: 'Per air waybill', maps_to: '', aliases: [] },
  { code: 'per_bl', label: 'Per bill of lading', maps_to: '', aliases: [] },
  { code: 'percent_of_freight', label: 'Percent of the freight', maps_to: '', aliases: [] },
  { code: 'lump_sum', label: 'Lump sum (one amount for the job)', maps_to: 'per_shipment', aliases: [] },
];

/** Equipment: the product's own key (`code`), the ISO 6346 size-type code, and whether the product uses it today. */
export const EQUIPMENT: ReadonlyArray<{ code: string; iso_code: string; label: string; mode: string; in_use: boolean }> = [
  { code: '20GP', iso_code: '22G1', label: '20 ft general purpose', mode: 'FCL', in_use: true },
  { code: '40GP', iso_code: '42G1', label: '40 ft general purpose', mode: 'FCL', in_use: true },
  { code: '40HC', iso_code: '45G1', label: '40 ft high cube', mode: 'FCL', in_use: true },
  { code: '20RF', iso_code: '22R1', label: '20 ft refrigerated', mode: 'FCL', in_use: true },
  { code: '40RF', iso_code: '45R1', label: '40 ft high cube refrigerated', mode: 'FCL', in_use: true },
  { code: '20OT', iso_code: '22U1', label: '20 ft open top', mode: 'FCL', in_use: true },
  { code: '40OT', iso_code: '42U1', label: '40 ft open top', mode: 'FCL', in_use: true },
  { code: '20FR', iso_code: '22P1', label: '20 ft flat rack', mode: 'FCL', in_use: true },
  { code: '40FR', iso_code: '42P1', label: '40 ft flat rack', mode: 'FCL', in_use: true },
];

/** Charge types: what a charge line is, by RULES on the partner's own label (the label itself stays). `section` is where it usually sits. */
export const CHARGE_TYPES: ReadonlyArray<{ code: string; section: string; label: string; pattern: string }> = [
  { code: 'ocean_freight', section: 'freight', label: 'Ocean freight', pattern: '\\b(?:o\\/f|ocean freight|sea freight|basic freight)\\b' },
  { code: 'air_freight', section: 'freight', label: 'Air freight', pattern: '\\b(?:air freight|a\\/f)\\b' },
  { code: 'all_in_freight', section: 'freight', label: 'All-in freight', pattern: '\\ball-?in\\b' },
  { code: 'freight', section: 'freight', label: 'Freight (unspecified)', pattern: '^(?:freight|frt|rate)$' },
  { code: 'baf', section: 'freight', label: 'Bunker adjustment (BAF, bunker)', pattern: '\\b(?:baf|bunker|fuel surcharge|fsc)\\b' },
  { code: 'caf', section: 'freight', label: 'Currency adjustment (CAF)', pattern: '\\bcaf\\b' },
  { code: 'lss', section: 'freight', label: 'Low sulphur surcharge', pattern: '\\b(?:lss|low sulphur|low sulfur)\\b' },
  { code: 'peak_season', section: 'freight', label: 'Peak season surcharge', pattern: '\\b(?:pss|peak season)\\b' },
  { code: 'gri', section: 'freight', label: 'General rate increase', pattern: '\\bgri\\b' },
  { code: 'ebs', section: 'freight', label: 'Emergency bunker surcharge', pattern: '\\bebs\\b' },
  { code: 'thc', section: 'origin', label: 'Terminal handling (THC)', pattern: '\\b(?:thc|terminal handling)\\b' },
  { code: 'doc_fee', section: 'origin', label: 'Documentation fee (B/L fee)', pattern: '\\b(?:doc(?:umentation)?(?: fee)?|b\\/l fee|bl fee|bill of lading fee)\\b' },
  { code: 'seal', section: 'origin', label: 'Seal fee', pattern: '\\bseal\\b' },
  { code: 'vgm', section: 'origin', label: 'VGM fee', pattern: '\\bvgm\\b' },
  { code: 'cfs', section: 'origin', label: 'Container freight station (CFS)', pattern: '\\bcfs\\b' },
  { code: 'customs_clearance', section: 'origin', label: 'Customs clearance', pattern: '\\bcustoms clearance\\b' },
  { code: 'security_filing', section: 'origin', label: 'Security filing (AMS, ENS, ISPS)', pattern: '\\b(?:ams|ens|isps)\\b' },
  { code: 'delivery_order', section: 'destination', label: 'Delivery order (D/O)', pattern: '\\b(?:d\\/o|delivery order)\\b' },
  { code: 'handling', section: 'destination', label: 'Handling', pattern: '\\bhandling\\b' },
  { code: 'wharfage', section: 'destination', label: 'Wharfage', pattern: '\\bwharfage\\b' },
  { code: 'gate_fee', section: 'destination', label: 'Gate fee', pattern: '\\bgate\\b' },
  { code: 'reefer_genset', section: 'freight', label: 'Generator set (genset) for a reefer', pattern: '\\b(?:gen-?set|generator)\\b' },
  { code: 'reefer_plug_in', section: 'freight', label: 'Reefer plug-in (power)', pattern: '\\b(?:plug[- ]?in|reefer power|power supply|electricity)\\b' },
  { code: 'reefer_monitoring', section: 'freight', label: 'Reefer monitoring', pattern: '\\b(?:reefer|temperature) monitoring\\b|\\bmonitoring\\b' },
  { code: 'other', section: 'other', label: 'Another charge', pattern: '' },
];

/** The kinds of mail the ledger records as `intent`: every value the hooks write today (customer_<read intent> is built from the customer answer's intent). Open-ended on purpose: inbound_ledger.intent has NO foreign key (a new hook must never fail mail intake); a db test checks the values stored are all listed. */
export const MAIL_INTENTS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'linked', label: 'Mail on an RFQ, nothing more' },
  { code: 'partner_reply', label: 'A partner replied' },
  { code: 'partner_reply_unverified', label: 'A partner reply from an unverified sender' },
  { code: 'customer_mail_unverified', label: 'A customer mail from an unverified sender' },
  { code: 'customer_answer_confirmed', label: 'The customer answered the questions asked' },
  { code: 'customer_answer_early', label: 'The customer wrote before a quotation was sent' },
  { code: 'customer_accept', label: 'The customer accepted the quotation' },
  { code: 'customer_reject', label: 'The customer rejected the quotation' },
  { code: 'customer_question', label: 'The customer asked a question' },
  { code: 'customer_conditional', label: 'The customer accepted on a condition' },
  { code: 'customer_counter', label: 'The customer countered or complained' },
  { code: 'customer_change', label: 'The customer changed the request' },
  { code: 'customer_cancel', label: 'The customer asked to cancel' },
  { code: 'customer_other', label: 'Another customer answer' },
];

/** ISO 3166-1 alpha-2, with XK (Kosovo, user-assigned and used by freight systems). */
const C = 'AD:Andorra,AE:United Arab Emirates,AF:Afghanistan,AG:Antigua and Barbuda,AI:Anguilla,AL:Albania,AM:Armenia,AO:Angola,AQ:Antarctica,AR:Argentina,AS:American Samoa,AT:Austria,AU:Australia,AW:Aruba,AX:Aland Islands,AZ:Azerbaijan,BA:Bosnia and Herzegovina,BB:Barbados,BD:Bangladesh,BE:Belgium,BF:Burkina Faso,BG:Bulgaria,BH:Bahrain,BI:Burundi,BJ:Benin,BL:Saint Barthelemy,BM:Bermuda,BN:Brunei,BO:Bolivia,BQ:Bonaire Sint Eustatius and Saba,BR:Brazil,BS:Bahamas,BT:Bhutan,BV:Bouvet Island,BW:Botswana,BY:Belarus,BZ:Belize,CA:Canada,CC:Cocos Islands,CD:Congo (Democratic Republic),CF:Central African Republic,CG:Congo,CH:Switzerland,CI:Cote d\'Ivoire,CK:Cook Islands,CL:Chile,CM:Cameroon,CN:China,CO:Colombia,CR:Costa Rica,CU:Cuba,CV:Cabo Verde,CW:Curacao,CX:Christmas Island,CY:Cyprus,CZ:Czechia,DE:Germany,DJ:Djibouti,DK:Denmark,DM:Dominica,DO:Dominican Republic,DZ:Algeria,EC:Ecuador,EE:Estonia,EG:Egypt,EH:Western Sahara,ER:Eritrea,ES:Spain,ET:Ethiopia,FI:Finland,FJ:Fiji,FK:Falkland Islands,FM:Micronesia,FO:Faroe Islands,FR:France,GA:Gabon,GB:United Kingdom,GD:Grenada,GE:Georgia,GF:French Guiana,GG:Guernsey,GH:Ghana,GI:Gibraltar,GL:Greenland,GM:Gambia,GN:Guinea,GP:Guadeloupe,GQ:Equatorial Guinea,GR:Greece,GS:South Georgia and the South Sandwich Islands,GT:Guatemala,GU:Guam,GW:Guinea-Bissau,GY:Guyana,HK:Hong Kong,HM:Heard Island and McDonald Islands,HN:Honduras,HR:Croatia,HT:Haiti,HU:Hungary,ID:Indonesia,IE:Ireland,IL:Israel,IM:Isle of Man,IN:India,IO:British Indian Ocean Territory,IQ:Iraq,IR:Iran,IS:Iceland,IT:Italy,JE:Jersey,JM:Jamaica,JO:Jordan,JP:Japan,KE:Kenya,KG:Kyrgyzstan,KH:Cambodia,KI:Kiribati,KM:Comoros,KN:Saint Kitts and Nevis,KP:North Korea,KR:South Korea,KW:Kuwait,KY:Cayman Islands,KZ:Kazakhstan,LA:Laos,LB:Lebanon,LC:Saint Lucia,LI:Liechtenstein,LK:Sri Lanka,LR:Liberia,LS:Lesotho,LT:Lithuania,LU:Luxembourg,LV:Latvia,LY:Libya,MA:Morocco,MC:Monaco,MD:Moldova,ME:Montenegro,MF:Saint Martin (French part),MG:Madagascar,MH:Marshall Islands,MK:North Macedonia,ML:Mali,MM:Myanmar,MN:Mongolia,MO:Macao,MP:Northern Mariana Islands,MQ:Martinique,MR:Mauritania,MS:Montserrat,MT:Malta,MU:Mauritius,MV:Maldives,MW:Malawi,MX:Mexico,MY:Malaysia,MZ:Mozambique,NA:Namibia,NC:New Caledonia,NE:Niger,NF:Norfolk Island,NG:Nigeria,NI:Nicaragua,NL:Netherlands,NO:Norway,NP:Nepal,NR:Nauru,NU:Niue,NZ:New Zealand,OM:Oman,PA:Panama,PE:Peru,PF:French Polynesia,PG:Papua New Guinea,PH:Philippines,PK:Pakistan,PL:Poland,PM:Saint Pierre and Miquelon,PN:Pitcairn,PR:Puerto Rico,PS:Palestine,PT:Portugal,PW:Palau,PY:Paraguay,QA:Qatar,RE:Reunion,RO:Romania,RS:Serbia,RU:Russia,RW:Rwanda,SA:Saudi Arabia,SB:Solomon Islands,SC:Seychelles,SD:Sudan,SE:Sweden,SG:Singapore,SH:Saint Helena,SI:Slovenia,SJ:Svalbard and Jan Mayen,SK:Slovakia,SL:Sierra Leone,SM:San Marino,SN:Senegal,SO:Somalia,SR:Suriname,SS:South Sudan,ST:Sao Tome and Principe,SV:El Salvador,SX:Sint Maarten (Dutch part),SY:Syria,SZ:Eswatini,TC:Turks and Caicos Islands,TD:Chad,TF:French Southern Territories,TG:Togo,TH:Thailand,TJ:Tajikistan,TK:Tokelau,TL:Timor-Leste,TM:Turkmenistan,TN:Tunisia,TO:Tonga,TR:Turkiye,TT:Trinidad and Tobago,TV:Tuvalu,TW:Taiwan,TZ:Tanzania,UA:Ukraine,UG:Uganda,UM:United States Minor Outlying Islands,US:United States,UY:Uruguay,UZ:Uzbekistan,VA:Holy See,VC:Saint Vincent and the Grenadines,VE:Venezuela,VG:British Virgin Islands,VI:United States Virgin Islands,VN:Vietnam,VU:Vanuatu,WF:Wallis and Futuna,WS:Samoa,XK:Kosovo,YE:Yemen,YT:Mayotte,ZA:South Africa,ZM:Zambia,ZW:Zimbabwe';
export const COUNTRIES: ReadonlyArray<{ code: string; name: string }> = C.split(',').map((s) => ({ code: s.slice(0, 2), name: s.slice(3) }));

const COUNTRY_SET: ReadonlySet<string> = new Set(COUNTRIES.map((c) => c.code));
/** True for a code on the country list. 'UK' is not (it is read as 'GB' by `normaliseCountry`). */
export const isCountryCode = (c: unknown): c is string => typeof c === 'string' && COUNTRY_SET.has(c);
/** Upper-cases and trims a typed country; 'UK' (the one common slip) becomes 'GB'. Returns the input unchanged when it is not a string. */
export const normaliseCountry = (c: unknown): unknown => (typeof c === 'string' ? (c.trim().toUpperCase() === 'UK' ? 'GB' : c.trim().toUpperCase()) : c);

const CHARGE_RES = CHARGE_TYPES.filter((c) => c.pattern).map((c) => ({ code: c.code, re: new RegExp(c.pattern, 'i') }));
/** The charge-type code of a charge line, by RULES on the partner's own label (the label itself is kept next to it). null when the label is not recognised: unknown stays null. No model. */
export function chargeTypeOf(label: string | null | undefined): string | null {
  const t = (label ?? '').trim();
  if (!t) return null;
  for (const c of CHARGE_RES) if (c.re.test(t)) return c.code;
  return null;
}
/** The same charge line with `charge_type` added when the label is recognised and the line has none; the line is returned unchanged otherwise. */
export function withChargeType<T extends { label?: unknown; charge_type?: unknown }>(c: T): T {
  if (c.charge_type) return c;
  const code = typeof c.label === 'string' ? chargeTypeOf(c.label) : null;
  return code ? { ...c, charge_type: code } : c;
}

/** The currency codes of ref_currency (ISO 4217 active list). A db test keeps the table and this list equal. A currency not on it is "not stated" for a model-read value and a plain 400 for a typed one: never a failed transaction. */
export const CURRENCY_CODES: readonly string[] = 'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWL'.split(' ');
const CURRENCY_SET: ReadonlySet<string> = new Set(CURRENCY_CODES);
export const isCurrencyCode = (c: unknown): c is string => typeof c === 'string' && CURRENCY_SET.has(c);
