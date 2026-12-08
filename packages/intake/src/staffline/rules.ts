import { createHash, randomInt } from 'node:crypto';

/**
 * THE RULES OF THE STAFF LINE, pure (decision 67; WHATSAPP-RECONCILE 4.4; ALERTS-QUIET; WHATSAPP-TEMPLATES section 3). Unit tested: packages/intake/test/staffline-rules.unit.test.ts.
 * Nothing here reads a database or sends anything.
 */
export const LINK_CODE_MINUTES = 10;
export const FAILED_TRIES_PER_HOUR = 5;
export const IDLE_DAYS = 90;
export const PRESS_MINUTES = 30;
export const PER_HOUR = 6;
export const PER_DAY = 30;
/** A message older than this when it is answered is not answered (the person has moved on); its text is wiped. */
export const STALE_MINUTES = 10;

// ───────────────────────── who may link (the order: "A coordinator or a Manager links their own MARSA account"; "The Admin has no staff line") ─────────────────────────

/**
 * May this person have a staff line? A coordinator, an Owner marked also a coordinator (who works under the coordinator rules), or a Manager while the Admin's Managers switch is on; active only.
 * A plain Owner and the Admin never. The API checks the permission `aqeel.whatsapp` too (packages/access); a test keeps the two in step.
 */
export function mayLink(p: { role: string; alsoCoordinator?: boolean; status?: string; managersEnabled: boolean }): boolean {
  if ((p.status ?? 'active') !== 'active') return false;
  return p.role === 'coordinator' || (p.role === 'owner' && p.alsoCoordinator === true) || (p.role === 'manager' && p.managersEnabled);
}
/** The same rule in SQL, over `u` (app_user) and `s` (company_setting). */
export const MAY_LINK_SQL = `(u.status = 'active' AND (u.role = 'coordinator' OR (u.role = 'owner' AND u.also_coordinator) OR (u.role = 'manager' AND s.managers_enabled)))`;

// ───────────────────────── the link code ─────────────────────────

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I/L: read off a screen and typed on a phone
/** A new one-time code, ABCD-EFGH (40 bits). Shown once; only its hash is kept. */
export function newLinkCode(): string {
  const c = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
/** The code as typed into WhatsApp ("link ABCD-EFGH", "abcd efgh", "ABCDEFGH"), normalised; null when the message is not a code. */
export function parseLinkCode(text: string | null | undefined, o: { strict?: boolean } = {}): string | null {
  const m = /^\s*(link\s+)?([A-Za-z0-9]{4})([\s-]?)([A-Za-z0-9]{4})\s*$/i.exec(text ?? '');
  if (!m) return null;
  // strict (an ALREADY linked number, W3 4.4 2nd pass): only "link ..." or the code written 4+4 with a dash or a space; a plain word such as TRANSFER is a question
  if (o.strict && !m[1] && !m[3]) return null;
  const c = `${m[2]}${m[4]}`.toUpperCase();
  return [...c].every((x) => ALPHABET.includes(x)) ? `${c.slice(0, 4)}-${c.slice(4)}` : null;
}
export const linkCodeHash = (code: string): string => createHash('sha256').update(`marsa:wa-link:${code.toUpperCase()}`).digest('hex');

// ───────────────────────── the person's own words to the line ─────────────────────────

const fold = (t: string): string => t.normalize('NFKC').toLowerCase().replace(/[إأآ]/g, 'ا').replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
const WORDS: Record<'stop' | 'start' | 'unlink', string[]> = { stop: ['stop', 'ايقاف'], start: ['start', 'ابدا', 'ابدأ'], unlink: ['unlink', 'الغاء الربط'] };
/** STOP (alert copies pause), START (they go again), UNLINK (the link is removed): the whole message is the word, any case. */
export function commandOf(text: string | null | undefined): 'stop' | 'start' | 'unlink' | null {
  const t = fold(text ?? '');
  for (const [k, ws] of Object.entries(WORDS) as Array<['stop' | 'start' | 'unlink', string[]]>) if (ws.map(fold).includes(t)) return k;
  return null;
}

// ───────────────────────── our buttons ─────────────────────────

export type PressVerb = 'confirm' | 'dismiss' | 'approve' | 'decline' | 'cancel';
/** press:<press id>:<verb>: a confirm button of the staff line (one use, 30 minutes, the linked number of its own person only). */
export const pressButtonId = (pressId: string, verb: PressVerb): string => `press:${pressId}:${verb}`;
/** approval:<request id>:show: the one quick reply on the two approval templates (WHATSAPP-TEMPLATES 3.3, K7). It only SHOWS the request; it decides nothing. */
export const approvalShowId = (requestId: string): string => `approval:${requestId}:show`;
/**
 * ask:<kind>:<on|off|rest>: the quick replies of an ask-once question about the WhatsApp updates (round 5.0, decision 51), asked right after the link. on/off answers that kind; rest answers "off" for every
 * kind of the person still unanswered. It only ever saves the person's OWN first answer (a given answer is changed through Aqeel, or on the account page while Aqeel is off).
 */
export type AskAnswer = 'on' | 'off' | 'rest';
export const askButtonId = (kind: string, answer: AskAnswer): string => `ask:${kind}:${answer}`;
export type StaffButton = { kind: 'press'; pressId: string; verb: PressVerb } | { kind: 'show'; requestId: string } | { kind: 'ask'; alert: string; answer: AskAnswer };
export function parseStaffButton(id: string | null | undefined): StaffButton | null {
  const p = /^press:([0-9a-f-]{36}):(confirm|dismiss|approve|decline|cancel)$/i.exec(id ?? '');
  if (p) return { kind: 'press', pressId: p[1]!.toLowerCase(), verb: p[2]!.toLowerCase() as PressVerb };
  const q = /^ask:([a-z_]{3,40}):(on|off|rest)$/.exec(id ?? '');
  if (q) return { kind: 'ask', alert: q[1]!, answer: q[2]! as AskAnswer };
  const a = /^approval:([0-9a-f-]{36}):show$/i.exec(id ?? '');
  return a ? { kind: 'show', requestId: a[1]!.toLowerCase() } : null;
}

// ───────────────────────── when an alert copy may go ─────────────────────────

/** The person's 24-hour window: open for 24 hours from their last message. Inside it the same fixed words go as a session message; outside it, the approved template. */
export const windowOpen = (lastInboundAt: Date | string | null | undefined, now: Date): boolean => !!lastInboundAt && now.getTime() - new Date(lastInboundAt).getTime() < 24 * 3_600_000;

/**
 * The limits (SPOT-PLAN answer (17), END-CHECKLIST 10.6; WHATSAPP-TEMPLATES 3.4 Q7): at most 6 alert copies an hour and 30 a working day per person. Past either, ONE `spot_more_updates` with the count
 * waiting (not more than one an hour; past 30 a day, one last one and nothing more that day). The more-updates message is not counted in the 6 and the 30.
 */
export function limitState(o: { lastHour: number; today: number; moreLastHour: number; moreAfterDayFull: number; waiting: number }): { send: number; more: boolean } {
  const room = Math.max(0, Math.min(PER_HOUR - o.lastHour, PER_DAY - o.today));
  const send = Math.min(room, o.waiting);
  if (o.waiting - send <= 0) return { send, more: false };
  const dayFull = o.today + send >= PER_DAY;
  return { send, more: dayFull ? o.moreAfterDayFull === 0 : o.moreLastHour === 0 };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "8 Dec 2026" (a date) and "8 Dec 2026 10:42" (a moment), in the company's time zone: the only date forms a staff template carries. */
export function staffDate(at: Date | string, timeZone: string, withTime = false): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  const day = `${Number(p.day)} ${MONTHS[Number(p.month) - 1]} ${p.year}`;
  return withTime ? `${day} ${p.hour}:${p.minute}` : day;
}
