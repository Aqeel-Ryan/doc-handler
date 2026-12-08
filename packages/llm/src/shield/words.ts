import { foldToken } from './fold.ts';
/**
 * The words the name shield never hides by themselves (the do-not-shield set of NAME-SHIELD.md section 3.4), and the cue words that let a short or common name be hidden.
 * All in folded form (lower case, no accents; Arabic folded by foldAr). English first (decision 52): the Arabic lists are the few the readers already use.
 *
 * A dictionary key that equals one of these (or is one token shorter than 4 letters) "needs context": it is hidden only with a cue (a business word after it, a label or a
 * salutation before it, or the signature block). Ports, places and the company's own place aliases are added from the records (the dictionary's protected names).
 * Never hidden at all: Incoterms, currencies, units, container and equipment words, modes, months, the product's own name.
 */
const words = (s: string): string[] => s.split(/\s+/).filter(Boolean);
/** The same words folded as the shield folds a token (NFKD keeps the hamza of ؤ apart): the round 4.0 lists are compared with folded tokens. */
const folded = (s: string): string[] => words(s).map(foldToken);

export const INCOTERMS = words('exw fca fas fob cfr cif cpt cip dap dpu ddp daf des deq ddu');
export const CURRENCIES = words('usd aed qar sar omr kwd bhd eur gbp cny inr pkr jpy egp jod dollar dollars dirham dirhams riyal riyals rial euro euros pound pounds yuan rupee rupees دولار درهم ريال يورو');
export const UNITS = words('kg kgs kilo kilos kilogram kilograms ton tons tonne tonnes mt cbm m3 cm mm m meter meters metre metres lb lbs pcs pc pieces piece pallet pallets plt plts carton cartons ctn ctns box boxes crate crates drum drums bag bags roll rolls bundle bundles teu feu kgm');
export const EQUIPMENT = words('20gp 40gp 40hc 45hc 20rf 40rf 40hr 20ot 40ot 20fr 40fr gp hc hq rf reefer dry container containers flat rack open top flatbed trailer truck trucks lorry lowbed tanker isotank fcl lcl ftl ltl air sea road rail ocean');
export const MONTHS = words('january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun today tomorrow week weeks month months year days day');
/** The product's own name: never hidden (NAME-SHIELD.md 3.5). */
export const PRODUCT = words('marsa spot');

/** Business words: a company name's legal and trade suffixes (the same list as intake's normaliseCompany) and the words that follow a company name. */
export const LEGAL_SUFFIX = words('llc wll co company ltd limited inc incorporated corp corporation fze fzco fzc fzllc est establishment trading trdg the pjsc psc spc ag gmbh bv sa pte pvt plc llp');
export const BUSINESS_CUE = new Set([...LEGAL_SUFFIX, ...words('group logistics shipping freight cargo lines line forwarding forwarders transport transportation holding holdings international intl industries industrial enterprises enterprise contracting contractors foods food steel medical services service solutions agency agencies express global marine maritime للتجاره للتجارة شركه شركة مؤسسه مؤسسة')]);

/** Common English words, cargo words and mail words: never a name by themselves. */
export const COMMON = words(`
a an and or of the to in on at by for from with as is are be was were this that these those it its our your their my we you they he she i me us them his her
all any some each every no not yes ok please thanks thank regards best kind dear hi hello team sir madam sirs all whom concern
mr mrs ms miss dr eng
new old big small first last next same other more less only just also very good great fine nice
gulf sea ocean air road land port ports harbour harbor airport terminal city state country region area zone free coast bay island north south east west middle central
shipping shipment shipments ship freight cargo goods logistics transport forwarding forwarder agent agents carrier carriers line lines liner vessel vessels voyage
rate rates price prices quote quotation quotations offer offers tariff charges charge cost costs fee fees invoice invoices bill billing payment payments account accounts accounting
booking bookings order orders request requests enquiry enquiries inquiry inquiries rfq rfqs reply replies mail email emails message messages info information details
delivery deliveries pickup collection door warehouse depot yard customs clearance documents document docs insurance
sales operations ops support service services desk department dept office head manager management director admin team staff customer customers client clients partner partners
general weekly daily monthly news newsletter digest update updates notice notification notifications alert alerts system automatic auto noreply reply donotreply mailer daemon postmaster
delivery status failure failed returned undeliverable
haulage trucking transportation trading contracting someone anyone everyone nobody test demo sample example
standard universal premier prime modern advanced classic special super quality best value valued colleague colleagues friends partners
فريق التسعير المبيعات العمليات الحسابات قسم اداره الاداره العملاء خدمه الشحن النقل شركه مؤسسه

machinery parts spare spares equipment materials material steel iron chemicals chemical food foods medical furniture chairs tiles ceramic textiles garments electronics paper plastic
global international express united national royal golden silver star blue green red white black crown pearl falcon eagle
`);

/** The labels after which a short name is a name: "Customer: X", "Consignee: X", "From: X", "Attn: X", "Dear X". */
/** A label needs its colon (or dash): "Customer: X", never "to X". */
export const LINE_LABELS = String.raw`customer|client|consignee(?:\s+name)?|shipper(?:\s*\/\s*exporter)?|exporter|notify(?:\s+party)?|from|to|cc|attn|attention|contact(?:\s+person)?|company|sender|name|buyer|seller|account|المرسل\s+(?:إليه|اليه)|المستلم|الشاحن|العميل`;
/** A greeting at the start of a line needs no colon: "Dear X", "السيد X". */
export const LINE_GREETINGS = String.raw`dear|hi|hello|السيد|السيده|السيدة|عزيزي|الاستاذ|الأستاذ`;
/** The word right before a person's name: a salutation or a title. */
export const SALUTATION = new Set(words('dear hi hello hey attn attention mr mrs ms miss dr eng mister madam السيد السيده الاستاذ عزيزي الاخ الاخت المهندس'));
/** A line that opens the signature block. */
export const CLOSING_LINE = /^[ \t]*(?:(?:best|kind|warm|warmest|many)\s+)?(?:regards|thanks|thank\s+you|cheers|sincerely|rgds|br|best|yours(?:\s+(?:sincerely|faithfully|truly))?|with\s+thanks)[ \t]*[,.!]?[ \t]*$|^[ \t]*(?:مع\s+(?:خالص\s+)?(?:التحية|التحيه|تحياتي|الشكر)|شكرا|شكراً|وتفضلوا)[^\n]{0,20}$|^--[ \t]*$/imu;

/**
 * Round 4.0 (the owner's order: "A company named for the first time is shielded by its legal-form words"). The legal-form words the owner named, with their spellings only:
 * LLC (L.L.C., Llc), WLL (W.L.L.), Co. (Co, CO), Company, Est. (Est, EST), Establishment, FZE (F.Z.E.), FZCO (FZC), FZ-LLC, Trading (Trdg), and the Arabic forms
 * ذ.م.م، ش.م.م، شركة، مؤسسة، للتجارة، تجارة. Not added (not named by the owner): Ltd, Limited, Inc, Group, GmbH, Pte (REVIEW-LATER "4.0 shield").
 * The Latin forms are matched on the written text (case as written: "co" or "trading" in lower case is a plain word, not a legal form).
 */
export const LEGAL_FORM_LATIN = /(?<![\p{L}\p{N}])(?:[Ll]\.[Ll]\.[Cc]\.?|[Ww]\.[Ll]\.[Ll]\.?|F\.Z\.E\.?|FZ[- ]?LLC|LLC|Llc|llc|WLL|Wll|FZCO|FZC|FZE|Co\.?|CO\.?|Company|COMPANY|Est\.?|EST\.?|Establishment|ESTABLISHMENT|Trading|TRADING|Trdg\.?|TRDG\.?)(?![\p{L}\p{N}]|-[\p{L}\p{N}])/gu;
/** A legal form that is a strong sign of a company by itself (two common words before it are still a name: "Gulf Steel LLC"); Trading and Company are not. */
export const STRONG_LEGAL = /^(?:l\.?l\.?c\.?|w\.?l\.?l\.?|f\.?z\.?e\.?|fz[- ]?llc|fzco|fzc|co\.?|est\.?)$/i;
/** The Arabic legal forms (folded): a prefix (شركة X, مؤسسة X) or a suffix (X للتجارة, X تجارة); the abbreviations ذ.م.م and ش.م.م are matched as three letters. */
export const AR_LEGAL_PREFIX: ReadonlySet<string> = new Set(folded('شركة مؤسسة'));
export const AR_LEGAL_SUFFIX: ReadonlySet<string> = new Set(folded('للتجارة تجارة'));
export const AR_LEGAL_ABBR = [['ذ', 'م', 'م'], ['ش', 'م', 'م']] as const;
/** Words that end a new company name when walking away from its legal form (function words, labels, salutations, verbs a request opens with). Folded. */
export const NAME_STOP: ReadonlySet<string> = new Set(folded(`
a an or the to in on at by for from with via per as is are be was were this that these those it its our your their my we you they i me us them his her
dear hi hello hey attn attention please kindly quote quotation rate rates request requests enquiry inquiry rfq re fw fwd subject cc bcc
mr mrs ms miss dr eng messrs consignee shipper notify party customer client buyer seller supplier vendor sender receiver contact company name
regards thanks thank best kind yours sincerely
من الي الى في علي على عن مع او ثم لدي عند هذا هذه التي الذي اليوم غدا امس الان عاجل رجاء نرجو يرجي الرجاء تسعير سعر اسعار عرض طلب شحن شحنه نقل العميل المرسل المستلم الشاحن السيد الاستاذ عزيزي مرحبا السلام عليكم شكرا تحياتي فريق قسم
`));
/**
 * Carrier and airline names (and the large forwarders and couriers) the readers must see (the `carrier` field): a new company name never takes one of these words, so
 * "Maersk Line" or "Qatar Airways" written before a legal form stays readable. A short fixed list of folded words and phrases (default, REVIEW-LATER "4.0 shield").
 */
export const CARRIERS: ReadonlySet<string> = new Set([
  ...folded('maersk msc cosco oocl evergreen zim kmtc sitc rcl esl apl pil emirates etihad saudia flydubai lufthansa dhl fedex ups aramex tnt dsv schenker panalpina expeditors bollore agility gac milaha'),
  'cma cgm', 'hapag lloyd', 'yang ming', 'wan hai', 'hamburg sud', 'ocean network express', 'qatar airways', 'emirates skycargo', 'turkish airlines', 'turkish cargo', 'cathay pacific',
  'singapore airlines', 'air france', 'gulf air', 'oman air', 'kuwait airways', 'kuehne nagel', 'db schenker',
]);
/** Phone words before a local number (no + or 00), besides those of PHONE_CUE: "call (me|us) (on|at)", "office", single-letter labels with a colon. */
export const PHONE_WORDS_EXTRA = String.raw`call(?:[ \t]+(?:me|us))?(?:[ \t]+(?:on|at))?|office|contact[ \t]+(?:no|number)|رقم[ \t]+(?:الهاتف|الجوال|الموبايل|الواتساب)|فاكس|الفاكس|اتصل(?:[ \t]+علي|[ \t]+على)?`;
/** Lower-case words that may sit inside a company name between capitalised words ("Bank of X", "X and Sons", "Al X"): never its first word. Folded. */
export const NAME_CONNECTORS: ReadonlySet<string> = new Set(folded('and of al el bin bint abu de la du van von der'));
