/**
 * The numbers a customer quotes when writing about a shipment they already have: our RFQ reference, a container number, a booking number,
 * a bill of lading number. Used as link keys, so a mail that belongs to an RFQ never makes a second one. Read in memory only.
 */

export interface MailIds { rfqRefs: string[]; containers: string[]; bookings: string[]; bls: string[] }

const LETTER = 'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z'.split(' ');
const VALUE: Record<string, number> = {};
{ let v = 10; for (const l of LETTER) { if (v % 11 === 0) v++; VALUE[l] = v++; } }

/** ISO 6346: four letters (owner code + category U, J or Z), six digits, and a check digit. Says "this looks mistyped", never refuses a number we hold. */
export function validContainerNumber(code: string): boolean {
  const c = code.toUpperCase();
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(c)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (i < 4 ? VALUE[c[i]!]! : Number(c[i])) * 2 ** i;
  return (sum % 11) % 10 === Number(c[10]);
}

/** Our reference, RFQ-YYYY-NNNN (the same pattern as rfq.reference). */
export const RFQ_REF = /\bRFQ-\d{4}-\d{4,}\b/gi;
const CONTAINER = /\b([A-Z]{4})[\s-]?(\d{6})[\s-]?(\d)\b/gi;
const AFTER_BOOKING = /\bbooking\s*(?:no\.?|number|ref(?:erence)?\.?|#|id)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{4,24})/gi;
const AFTER_BL = /\b(?:b\/l|bl|bol|bill\s+of\s+lading|hbl|mbl|awb)\s*(?:no\.?|number|ref(?:erence)?\.?|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{4,24})/gi;
const NOT_A_NUMBER = /^(CONFIRMATION|REQUEST|DETAILS|DATE|NUMBER|REFERENCE|PLEASE|ATTACHED|ABOVE|BELOW|COPY|FORM|FOR|FROM|WITH|THANKS)$/i;

const uniq = (a: string[]) => [...new Set(a)];
const looksLikeNumber = (s: string) => /\d/.test(s) && !NOT_A_NUMBER.test(s);

export function extractIds(text: string): MailIds {
  const t = text.slice(0, 20000);
  // Any four letters and seven digits: shipper-owned boxes fail the check digit, so the digit is NOT required. A container number only
  // ever links to an RFQ that already holds that exact number, so a stray match links nothing.
  const containers = [...t.matchAll(CONTAINER)].map((m) => `${m[1]}${m[2]}${m[3]}`.toUpperCase());
  return {
    rfqRefs: uniq([...t.matchAll(RFQ_REF)].map((m) => m[0].toUpperCase())),
    containers: uniq(containers),
    bookings: uniq([...t.matchAll(AFTER_BOOKING)].map((m) => m[1]!.toUpperCase().replace(/\s/g, '')).filter(looksLikeNumber)),
    bls: uniq([...t.matchAll(AFTER_BL)].map((m) => m[1]!.toUpperCase().replace(/\s/g, '')).filter(looksLikeNumber)),
  };
}

export const anyIds = (i: MailIds) => i.rfqRefs.length + i.containers.length + i.bookings.length + i.bls.length > 0;
/** Everything except our own reference: what an RFQ can be matched on beside its reference. */
export const externalIds = (i: MailIds) => uniq([...i.containers, ...i.bookings, ...i.bls]);

/** Public mailbox providers: an address at one of these says nothing about the company. */
export const FREE_MAIL_DOMAINS: ReadonlySet<string> = new Set((
  'gmail.com googlemail.com outlook.com outlook.sa hotmail.com hotmail.co.uk hotmail.fr live.com live.co.uk msn.com yahoo.com yahoo.co.uk yahoo.co.in yahoo.fr ymail.com rocketmail.com ' +
  'icloud.com me.com mac.com aol.com proton.me protonmail.com pm.me gmx.com gmx.net gmx.de web.de mail.com email.com zoho.com zohomail.com yandex.com yandex.ru mail.ru bk.ru inbox.ru list.ru ' +
  'qq.com 163.com 126.com sina.com sohu.com foxmail.com naver.com daum.net hanmail.net rediffmail.com rediff.com sify.com ' +
  'tutanota.com tuta.io fastmail.com hushmail.com seznam.cz wp.pl o2.pl orange.fr free.fr laposte.net libero.it virgilio.it t-online.de freenet.de bluewin.ch ' +
  'etisalat.ae eim.ae emirates.net.ae qatar.net.qa ooredoo.qa batelco.com.bh omantel.om stc.com.sa'
).split(/\s+/));

export const emailDomain = (addr: string | null | undefined): string | null => {
  const d = addr?.toLowerCase().trim().split('@')[1];
  return d || null;
};
export const isFreeMailDomain = (domainOrAddress: string): boolean => FREE_MAIL_DOMAINS.has((domainOrAddress.includes('@') ? emailDomain(domainOrAddress) : domainOrAddress.toLowerCase().trim()) ?? '');

/** Is the sender the customer on the RFQ? The same address, or another person at the same company (never a free-mail domain). */
export function sameParty(sender: string | null, customerEmail: string | null): boolean {
  if (!sender || !customerEmail) return false;
  const [a, b] = [sender.toLowerCase().trim(), customerEmail.toLowerCase().trim()];
  if (a === b) return true;
  const [da, db] = [a.split('@')[1], b.split('@')[1]];
  return !!da && da === db && !FREE_MAIL_DOMAINS.has(da);
}

/**
 * The "is this address inside the company" test: a registered user's own address, or any address on a company domain listed in Settings.
 * A public webmail domain in the list is ignored: it never makes a stranger an insider (a user with a gmail address is inside by address only).
 */
export function makeInsideCheck(opts: { userEmails: string[]; companyDomains: string[] }): (address: string | null | undefined) => boolean {
  const users = new Set(opts.userEmails.map((e) => e.toLowerCase().trim()));
  const domains = new Set(opts.companyDomains.map((d) => d.toLowerCase().trim().replace(/^@/, '')).filter((d) => d && !FREE_MAIL_DOMAINS.has(d)));
  return (address) => {
    const a = address?.toLowerCase().trim();
    if (!a) return false;
    if (users.has(a)) return true;
    const d = emailDomain(a);
    return !!d && domains.has(d);
  };
}
