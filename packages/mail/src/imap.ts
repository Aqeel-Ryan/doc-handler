import net from 'node:net';
import tls from 'node:tls';
import { ForbiddenMailboxWrite } from './google.ts';
import { BlockedHost, isProduction, resolveGuarded } from './net-guard.ts';

/**
 * A minimal IMAP client (RFC 9051 / 3501 subset), written for MARSA so that every command passes one door.
 *
 * COMMAND WHITELIST, enforced in assertImapCommandAllowed() before a byte leaves this process:
 *   CAPABILITY, NOOP, LOGIN, LIST, EXAMINE, STATUS, UID SEARCH, UID FETCH (only UID, FLAGS, INTERNALDATE,
 *   RFC822.SIZE and BODY.PEEK[...]), LOGOUT, STARTTLS (TLS upgrade before login), and APPEND to the one
 *   Sent folder only when the mailbox allows sending (send consent) and the send path asked for it.
 * Folders are opened with EXAMINE (read-only), never SELECT, and bodies are fetched with BODY.PEEK, so
 * nothing is ever marked read, moved, flagged or deleted.
 *
 * UID SORT (RFC 5256) is a read like UID SEARCH: it only orders UIDs.
 * ONE EXCEPTION, a person's explicit click in the inbox (decisions 31 and 59): a client opened with `mayManage` may also SELECT a folder, UID STORE the flag \Seen or \Flagged (or \Deleted, only
 * together with a UID EXPUNGE of that one UID), UID MOVE or UID COPY one message to a folder, UID EXPUNGE one UID, and CREATE, RENAME or DELETE one folder the person names (never INBOX; the
 * manage door deletes only an EMPTY folder, so no mail is removed for good). Never a plain EXPUNGE, never a range of messages.
 * Only the inbox write routes open such a client (through '@spot/mail/manage'); reading code never passes `mayManage`.
 *
 * TLS is required: implicit TLS (993) or STARTTLS (143, refused if the server does not offer it).
 * Certificates are always checked against the server name; there is no option to turn that off.
 * Nothing here logs. Errors never contain the password or the command line that carried it.
 */

export type Security = 'tls' | 'starttls';
export interface ImapEndpoint { host: string; port: number; security: Security }
export interface ImapLogin { username: string; password: string }

export type ProblemKind = 'auth' | 'imap_disabled' | 'certificate' | 'unreachable' | 'tls_required' | 'blocked' | 'protocol';

/** A problem a person can act on, in plain words. */
export class MailProblem extends Error {
  constructor(readonly kind: ProblemKind, message: string) { super(message); }
}

export const PROBLEM_TEXT: Record<ProblemKind, string> = {
  auth: 'The mail server did not accept the sign-in. Check your app password. If it is right, ask your administrator to allow IMAP for your mailbox.',
  imap_disabled: 'IMAP is turned off for this mailbox. Turn on IMAP Access in your mail settings, or ask your administrator to allow IMAP.',
  certificate: 'The mail server\'s security certificate could not be verified, so MARSA did not connect. Check the server name.',
  unreachable: 'MARSA could not reach the mail server. Check the server name and port, or try again later.',
  tls_required: 'The mail server does not offer an encrypted connection on this port. MARSA only connects with encryption (TLS).',
  blocked: 'That server is on a private or internal network. MARSA only connects to mail servers on the internet.',
  protocol: 'The mail server answered in a way MARSA did not expect. Check the server name and port.',
};

const CERT_ERRORS = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|ALTNAME|HOSTNAME|ERR_TLS_CERT/;

const FETCH_ITEM = /^(UID|FLAGS|INTERNALDATE|RFC822\.SIZE|BODY\.PEEK\[[A-Z0-9.() -]*\](<\d+(\.\d+)?>)?)$/i;

export interface CommandContext { appendTo?: string | null; tlsActive?: boolean; loggedIn?: boolean; mayManage?: boolean }

/**
 * The door. Throws ForbiddenMailboxWrite for anything outside the whitelist. `line` is the command
 * without its tag, with literals shown as {n}.
 */
export function assertImapCommandAllowed(line: string, ctx: CommandContext = {}): void {
  const refuse = (why: string) => { throw new ForbiddenMailboxWrite(`IMAP ${why} is not allowed: MARSA only reads, and saves a sent copy after a person pressed Send`); };
  const words = line.trim().split(/\s+/);
  const verb = (words[0] ?? '').toUpperCase();
  switch (verb) {
    case 'CAPABILITY': case 'NOOP': case 'LOGOUT': case 'LIST': case 'EXAMINE': case 'STATUS':
      return;
    case 'SELECT':
      if (!ctx.mayManage) refuse('SELECT');
      return;
    case 'CREATE': case 'RENAME': case 'DELETE': {
      // a folder the person made, by name: one argument (two for RENAME), each one quoted mailbox name; never INBOX
      if (!ctx.mayManage) refuse(verb);
      const args = [...line.slice(verb.length).matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]!));
      if (args.length !== (verb === 'RENAME' ? 2 : 1) || args.some((a) => !a || /^inbox$/i.test(a) || /[*%\r\n]/.test(a))) refuse(`${verb} in this form`);
      return;
    }
    case 'LOGIN':
      if (ctx.loggedIn) refuse('LOGIN twice');
      return;
    case 'STARTTLS':
      if (ctx.tlsActive || ctx.loggedIn) refuse('STARTTLS after TLS or login');
      return;
    case 'APPEND': {
      const target = parseFirstMailbox(line.slice(6).trim());
      if (!ctx.appendTo || target !== ctx.appendTo) refuse(`APPEND to ${target ?? '?'}`);
      return;
    }
    case 'UID': {
      const sub = (words[1] ?? '').toUpperCase();
      if (sub === 'SEARCH' || sub === 'SORT') return;
      if (sub === 'STORE' || sub === 'MOVE' || sub === 'COPY' || sub === 'EXPUNGE') {
        if (!ctx.mayManage) refuse(`UID ${sub}`);
        const ok = sub === 'STORE' ? /^\s*UID\s+STORE\s+\d+\s+[+-]FLAGS(?:\.SILENT)?\s+\(\\(?:Seen|Flagged|Deleted)\)\s*$/i.test(line)
          : sub === 'EXPUNGE' ? /^\s*UID\s+EXPUNGE\s+\d+\s*$/i.test(line)
          : /^\s*UID\s+(?:MOVE|COPY)\s+\d+\s+("(?:[^"\\]|\\.)*"|\S+)\s*$/i.test(line);
        if (!ok) refuse(`UID ${sub} in this form`);
        return;
      }
      if (sub !== 'FETCH') refuse(`UID ${sub}`);
      const items = line.match(/^\s*UID\s+FETCH\s+[0-9:,*]+\s+\((.*)\)\s*$/i)?.[1];
      if (!items) refuse('UID FETCH without an item list');
      for (const item of splitFetchItems(items!)) if (!FETCH_ITEM.test(item)) refuse(`FETCH ${item}`);
      return;
    }
    default:
      refuse(verb || '(empty)');
  }
}

function splitFetchItems(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of s) {
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (ch === ' ' && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function parseFirstMailbox(s: string): string | null {
  if (s.startsWith('"')) {
    let out = '';
    for (let i = 1; i < s.length; i++) {
      if (s[i] === '\\') { out += s[++i] ?? ''; continue; }
      if (s[i] === '"') return out;
      out += s[i];
    }
    return null;
  }
  return s.split(/\s+/)[0] ?? null;
}

/** Quotes an IMAP string, or returns null when it needs a literal (non-ASCII or CR/LF). */
export function quoteImap(s: string): string | null {
  if (!/^[\x20-\x7e]*$/.test(s)) return null;
  return `"${s.replace(/[\\"]/g, '\\$&')}"`;
}

// ── response parsing ──

type Token = string | null | Buffer | Token[];
interface Response { tag: string; text: string; tokens: Token[]; literals: Buffer[] }

/** Tokenizes a response line in which literals were replaced by \u0001<index>\u0001. */
function tokenize(text: string, literals: Buffer[]): Token[] {
  let i = 0;
  const list = (): Token[] => {
    const out: Token[] = [];
    while (i < text.length) {
      const c = text[i]!;
      if (c === ' ') { i++; continue; }
      if (c === ')') { i++; return out; }
      if (c === '(') { i++; out.push(list()); continue; }
      if (c === '"') {
        let s = '';
        i++;
        while (i < text.length && text[i] !== '"') { if (text[i] === '\\') i++; s += text[i++] ?? ''; }
        i++;
        out.push(s);
        continue;
      }
      if (c === '\u0001') {
        const end = text.indexOf('\u0001', i + 1);
        out.push(literals[Number(text.slice(i + 1, end))]!);
        i = end + 1;
        continue;
      }
      let s = '';
      let depth = 0;
      while (i < text.length) {
        const ch = text[i]!;
        if (ch === '[') depth++;
        else if (ch === ']') depth--;
        else if (depth === 0 && (ch === ' ' || ch === '(' || ch === ')')) break;
        s += ch;
        i++;
      }
      out.push(s.toUpperCase() === 'NIL' ? null : s);
    }
    return out;
  };
  return list();
}

const str = (t: Token | undefined): string => (t == null ? '' : Buffer.isBuffer(t) ? t.toString('utf8') : Array.isArray(t) ? '' : t);

export interface Folder { name: string; delimiter: string | null; flags: string[] }
export interface FetchedMessage { uid: number; flags: string[]; internalDate: Date | null; size: number | null; body: Buffer | null }

export interface ImapOptions {
  /** Extra trusted certificate authorities (PEM). Development and test only; ignored in production. */
  ca?: string | null;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** Only the send path sets this, and only for a mailbox whose owner allowed sending: permits APPEND to Sent. */
  mayAppend?: boolean;
  /** Only the inbox write routes set this (through '@spot/mail/manage'), for a mailbox connected with the manage tier: permits SELECT and the one-message STORE / MOVE / COPY / EXPUNGE. */
  mayManage?: boolean;
}

/** Extra CA from MAIL_EXTRA_CA (PEM text) outside production: lets tests and local servers use their own certificate. */
export function extraCa(env: NodeJS.ProcessEnv = process.env): string | null {
  return !isProduction(env) && env.MAIL_EXTRA_CA ? env.MAIL_EXTRA_CA : null;
}

export class ImapClient {
  private socket!: net.Socket | tls.TLSSocket;
  private buf = Buffer.alloc(0);
  private waiters: Array<() => void> = [];
  private closed = false;
  private tagNo = 0;
  private tlsActive = false;
  private loggedIn = false;
  private appendTarget: string | null = null;
  capabilities = new Set<string>();
  /** Command verbs sent, for tests (never arguments). */
  readonly verbs: string[] = [];

  constructor(private readonly ep: ImapEndpoint, private readonly opts: ImapOptions = {}) {}

  private get timeout() { return this.opts.timeoutMs ?? 30_000; }
  private get ca() { return isProduction(this.opts.env) ? null : (this.opts.ca ?? extraCa(this.opts.env)); }

  async connect(): Promise<void> {
    let address: string;
    try { address = await resolveGuarded(this.ep.host, this.opts.env); } catch (e) {
      throw e instanceof BlockedHost && /private|not allowed/.test(e.message) ? new MailProblem('blocked', PROBLEM_TEXT.blocked) : new MailProblem('unreachable', e instanceof BlockedHost ? e.message : PROBLEM_TEXT.unreachable);
    }
    const servername = net.isIP(this.ep.host) ? undefined : this.ep.host.toLowerCase();
    // The certificate must match the name the person typed (we connect to the checked address, not the name).
    const identity = (_h: string, cert: tls.PeerCertificate) => tls.checkServerIdentity(this.ep.host.toLowerCase(), cert);
    if (this.ep.security === 'tls') {
      this.socket = await this.open(() => tls.connect({ host: address, port: this.ep.port, servername, ca: this.ca ?? undefined, minVersion: 'TLSv1.2', checkServerIdentity: identity }), 'secureConnect');
      this.tlsActive = true;
    } else {
      this.socket = await this.open(() => net.connect({ host: address, port: this.ep.port }), 'connect');
    }
    this.listen();
    const greeting = await this.readResponse('*');
    if (/^BYE/i.test(greeting.text)) throw new MailProblem('unreachable', PROBLEM_TEXT.unreachable);
    await this.capability();
    if (this.ep.security === 'starttls') {
      if (!this.capabilities.has('STARTTLS')) { this.destroy(); throw new MailProblem('tls_required', PROBLEM_TEXT.tls_required); }
      await this.run('STARTTLS');
      const plain = this.socket;
      plain.removeAllListeners('data');
      this.buf = Buffer.alloc(0);
      this.socket = await this.open(() => tls.connect({ socket: plain, servername, ca: this.ca ?? undefined, minVersion: 'TLSv1.2', checkServerIdentity: identity }), 'secureConnect');
      this.tlsActive = true;
      this.listen();
      await this.capability(); // capabilities before TLS are not trusted (RFC 9051 §6.2.1)
    }
  }

  private open<S extends net.Socket>(make: () => S, ready: 'connect' | 'secureConnect'): Promise<S> {
    return new Promise((resolve, reject) => {
      const s = make();
      const t = setTimeout(() => { s.destroy(); reject(new MailProblem('unreachable', PROBLEM_TEXT.unreachable)); }, this.timeout);
      s.once(ready, () => { clearTimeout(t); resolve(s); });
      s.once('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(t);
        s.destroy();
        reject(CERT_ERRORS.test(String(e.code ?? e.message)) ? new MailProblem('certificate', PROBLEM_TEXT.certificate) : new MailProblem('unreachable', PROBLEM_TEXT.unreachable));
      });
    });
  }

  private listen() {
    this.socket.setTimeout(this.timeout, () => this.socket.destroy());
    this.socket.on('data', (d: Buffer) => { this.buf = Buffer.concat([this.buf, d]); this.wake(); });
    this.socket.on('close', () => { this.closed = true; this.wake(); });
    this.socket.on('error', () => { this.closed = true; this.wake(); });
  }

  private wake() { const w = this.waiters; this.waiters = []; for (const f of w) f(); }
  private more(): Promise<void> {
    if (this.closed) return Promise.reject(new MailProblem('unreachable', PROBLEM_TEXT.unreachable));
    return new Promise((r) => this.waiters.push(r));
  }

  /** One logical response line, with its literals. */
  private async readLine(): Promise<{ text: string; literals: Buffer[] }> {
    let text = '';
    const literals: Buffer[] = [];
    for (;;) {
      let nl = this.buf.indexOf('\r\n');
      while (nl < 0) { await this.more(); nl = this.buf.indexOf('\r\n'); }
      const part = this.buf.subarray(0, nl).toString('latin1');
      this.buf = this.buf.subarray(nl + 2);
      const lit = part.match(/\{(\d+)\+?\}$/);
      if (!lit) return { text: text + part, literals };
      const n = Number(lit[1]);
      while (this.buf.length < n) await this.more();
      literals.push(Buffer.from(this.buf.subarray(0, n)));
      this.buf = this.buf.subarray(n);
      text += `${part.slice(0, -lit[0].length)}\u0001${literals.length - 1}\u0001`;
    }
  }

  private async readResponse(expectTag: string): Promise<Response> {
    const { text, literals } = await this.readLine();
    const sp = text.indexOf(' ');
    const tag = sp < 0 ? text : text.slice(0, sp);
    const rest = sp < 0 ? '' : text.slice(sp + 1);
    if (expectTag === '*' && tag !== '*') throw new MailProblem('protocol', PROBLEM_TEXT.protocol);
    return { tag, text: rest, tokens: tokenize(rest, literals), literals };
  }

  private untagged: Response[] = [];

  /**
   * Sends one command through the door and waits for its tagged reply. Buffer parts are sent as
   * synchronizing literals. Returns the tagged status text; untagged replies land in this.untagged.
   */
  private async run(...parts: Array<string | Buffer>): Promise<{ status: string; text: string; untagged: Response[] }> {
    const shown = parts.map((p) => (Buffer.isBuffer(p) ? `{${p.length}}` : p)).join(' ');
    assertImapCommandAllowed(shown, { appendTo: this.appendTarget, tlsActive: this.tlsActive, loggedIn: this.loggedIn, mayManage: !!this.opts.mayManage });
    if (this.closed) throw new MailProblem('unreachable', PROBLEM_TEXT.unreachable);
    const verb = shown.split(' ')[0]!.toUpperCase();
    this.verbs.push(verb === 'UID' ? `UID ${shown.split(' ')[1]!.toUpperCase()}` : verb);
    const tag = `M${String(++this.tagNo).padStart(4, '0')}`;
    this.untagged = [];
    let pending = tag;
    for (const p of parts) {
      if (!Buffer.isBuffer(p)) { pending += ` ${p}`; continue; }
      this.socket.write(`${pending} {${p.length}}\r\n`);
      for (;;) { // wait for the continuation
        const r = await this.readLine();
        if (r.text.startsWith('+')) break;
        const t = r.text.split(' ')[0];
        if (t === tag) return this.finish(tag, r.text);
        this.untagged.push({ tag: '*', text: r.text.slice(2), tokens: tokenize(r.text.slice(2), r.literals), literals: r.literals });
      }
      this.socket.write(p);
      pending = '';
    }
    this.socket.write(`${pending}\r\n`);
    for (;;) {
      const r = await this.readLine();
      const sp = r.text.indexOf(' ');
      const t = sp < 0 ? r.text : r.text.slice(0, sp);
      if (t === tag) return this.finish(tag, r.text);
      if (t === '*') this.untagged.push({ tag: '*', text: r.text.slice(sp + 1), tokens: tokenize(r.text.slice(sp + 1), r.literals), literals: r.literals });
    }
  }

  private finish(tag: string, text: string) {
    const rest = text.slice(tag.length + 1);
    const status = rest.split(' ')[0]!.toUpperCase();
    const cap = rest.match(/\[CAPABILITY ([^\]]+)\]/i);
    if (cap) this.capabilities = new Set(cap[1]!.toUpperCase().split(' '));
    return { status, text: rest.slice(status.length + 1), untagged: this.untagged };
  }

  private async ok(...parts: Array<string | Buffer>) {
    const r = await this.run(...parts);
    if (r.status !== 'OK') throw new MailProblem('protocol', PROBLEM_TEXT.protocol);
    return r;
  }

  async capability() {
    const r = await this.ok('CAPABILITY');
    for (const u of r.untagged) if (/^CAPABILITY /i.test(u.text)) this.capabilities = new Set(u.text.slice(11).toUpperCase().split(' '));
    return this.capabilities;
  }

  async login(l: ImapLogin): Promise<void> {
    if (!this.tlsActive) throw new MailProblem('tls_required', PROBLEM_TEXT.tls_required);
    if (this.capabilities.has('LOGINDISABLED')) throw new MailProblem('auth', PROBLEM_TEXT.auth);
    const arg = (s: string) => quoteImap(s) ?? Buffer.from(s, 'utf8');
    const r = await this.run('LOGIN', arg(l.username), arg(l.password));
    if (r.status !== 'OK') {
      // RFC 5530 codes, then wording: an account with IMAP turned off often says so in the reply.
      const t = r.text;
      if (/\bIMAP\b.*\b(disabled|not enabled|not allowed|enable|access)\b/i.test(t) || /\[(NOPERM|CONTACTADMIN)\]/i.test(t)) throw new MailProblem('imap_disabled', PROBLEM_TEXT.imap_disabled);
      throw new MailProblem('auth', PROBLEM_TEXT.auth);
    }
    this.loggedIn = true;
    if (!/\[CAPABILITY /i.test(r.text)) await this.capability().catch(() => {});
  }

  async list(): Promise<Folder[]> {
    const r = await this.ok('LIST', '""', '"*"');
    return r.untagged.filter((u) => /^LIST /i.test(u.text)).map((u) => {
      const [, flags, delim, name] = u.tokens;
      return { flags: Array.isArray(flags) ? flags.map(str) : [], delimiter: delim == null ? null : str(delim), name: str(name) };
    });
  }

  /** Read-only open. Returns UIDVALIDITY and UIDNEXT. */
  async examine(folder: string): Promise<{ uidValidity: string; uidNext: number | null; exists: number }> {
    const r = await this.ok('EXAMINE', this.mailboxArg(folder));
    let uidValidity = '';
    let uidNext: number | null = null;
    let exists = 0;
    for (const u of r.untagged) {
      const v = u.text.match(/\[UIDVALIDITY (\d+)\]/i);
      if (v) uidValidity = v[1]!;
      const n = u.text.match(/\[UIDNEXT (\d+)\]/i);
      if (n) uidNext = Number(n[1]);
      const e = u.text.match(/^(\d+) EXISTS/i);
      if (e) exists = Number(e[1]);
    }
    if (!uidValidity) throw new MailProblem('protocol', PROBLEM_TEXT.protocol);
    return { uidValidity, uidNext, exists };
  }

  async status(folder: string): Promise<Record<string, number>> {
    const r = await this.ok('STATUS', this.mailboxArg(folder), '(MESSAGES UIDNEXT UIDVALIDITY)');
    const out: Record<string, number> = {};
    for (const u of r.untagged) {
      if (!/^STATUS /i.test(u.text)) continue;
      const items = u.tokens[2];
      if (Array.isArray(items)) for (let i = 0; i + 1 < items.length; i += 2) out[str(items[i]).toUpperCase()] = Number(str(items[i + 1]));
    }
    return out;
  }

  /** UID SEARCH with criteria built here only: all UIDs above `after`, or since a date. */
  async searchUids(c: { afterUid: number } | { since: Date }): Promise<number[]> {
    const crit = 'afterUid' in c ? `UID ${c.afterUid + 1}:*` : `SINCE ${imapDate(c.since)}`;
    const r = await this.ok('UID SEARCH', crit);
    const uids = r.untagged.filter((u) => /^SEARCH\b/i.test(u.text)).flatMap((u) => u.text.slice(6).trim().split(/\s+/).filter(Boolean).map(Number));
    // "n:*" always includes the highest UID, even when it is below n (RFC 9051 §6.4.8).
    return [...new Set(uids)].filter((u) => !('afterUid' in c) || u > c.afterUid).sort((a, b) => a - b);
  }

  async fetch(uids: number[], withBody: boolean): Promise<FetchedMessage[]> {
    if (!uids.length) return [];
    const items = withBody ? '(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[])' : '(UID FLAGS INTERNALDATE RFC822.SIZE)';
    const r = await this.ok('UID FETCH', uids.join(','), items);
    const out: FetchedMessage[] = [];
    for (const u of r.untagged) {
      if (!/^\d+ FETCH /i.test(u.text)) continue;
      const attrs = u.tokens[2];
      if (!Array.isArray(attrs)) continue;
      const m: FetchedMessage = { uid: 0, flags: [], internalDate: null, size: null, body: null };
      for (let i = 0; i + 1 < attrs.length; i += 2) {
        const k = str(attrs[i]).toUpperCase();
        const v = attrs[i + 1];
        if (k === 'UID') m.uid = Number(str(v));
        else if (k === 'FLAGS') m.flags = Array.isArray(v) ? v.map(str) : [];
        else if (k === 'INTERNALDATE') m.internalDate = parseImapDate(str(v));
        else if (k === 'RFC822.SIZE') m.size = Number(str(v));
        else if (k.startsWith('BODY[')) m.body = Buffer.isBuffer(v) ? v : v == null ? null : Buffer.from(str(v), 'latin1');
      }
      if (m.uid) out.push(m);
    }
    return out;
  }

  /** Saves a copy of a sent message. Only the send path calls this, and only for the mailbox's Sent folder. */
  async appendTo(folder: string, flags: string[], message: Uint8Array): Promise<{ uidValidity: string; uid: number } | null> {
    if (!this.opts.mayAppend) throw new ForbiddenMailboxWrite('IMAP APPEND is not allowed: this mailbox has not allowed sending');
    this.appendTarget = folder;
    try {
      const r = await this.ok('APPEND', this.mailboxArg(folder), `(${flags.join(' ')})`, Buffer.from(message));
      // RFC 4315 (UIDPLUS): "[APPENDUID <uidvalidity> <uid>]" in the tagged answer, so a draft just saved can be found again without a search
      const m = `${r.text} ${r.untagged.map((u) => u.text).join(' ')}`.match(/\[APPENDUID (\d+) (\d+)\]/i);
      return m ? { uidValidity: m[1]!, uid: Number(m[2]) } : null;
    } finally {
      this.appendTarget = null;
    }
  }


  // ── the live inbox (docs/plans/INBOX.md): all of these only read (EXAMINE, BODY.PEEK, STATUS, SEARCH) ──

  /** UIDNEXT, UIDVALIDITY and UNSEEN of a folder from one STATUS: the cheapest "has anything arrived" question (no folder is opened, no flag is touched). */
  async changeStatus(folder: string): Promise<{ uidNext: number; uidValidity: string; unread: number }> {
    const r = await this.ok('STATUS', this.mailboxArg(folder), '(UIDNEXT UIDVALIDITY UNSEEN)');
    const out = { uidNext: 0, uidValidity: '', unread: 0 };
    for (const u of r.untagged) {
      if (!/^STATUS /i.test(u.text)) continue;
      const items = u.tokens[2];
      if (Array.isArray(items)) for (let i = 0; i + 1 < items.length; i += 2) {
        const k = str(items[i]).toUpperCase(), v = str(items[i + 1]);
        if (k === 'UIDNEXT') out.uidNext = Number(v); else if (k === 'UIDVALIDITY') out.uidValidity = v; else if (k === 'UNSEEN') out.unread = Number(v);
      }
    }
    return out;
  }

  /** MESSAGES and UNSEEN of a folder, as the server counts them. */
  async counts(folder: string): Promise<{ total: number; unread: number }> {
    const r = await this.ok('STATUS', this.mailboxArg(folder), '(MESSAGES UNSEEN)');
    let total = 0, unread = 0;
    for (const u of r.untagged) {
      if (!/^STATUS /i.test(u.text)) continue;
      const items = u.tokens[2];
      if (Array.isArray(items)) for (let i = 0; i + 1 < items.length; i += 2) {
        const k = str(items[i]).toUpperCase();
        if (k === 'MESSAGES') total = Number(str(items[i + 1]));
        if (k === 'UNSEEN') unread = Number(str(items[i + 1]));
      }
    }
    return { total, unread };
  }

  private async searchLines(...parts: Array<string | Buffer>): Promise<number[]> {
    const r = await this.ok('UID SEARCH', ...parts);
    const uids = r.untagged.filter((u) => /^SEARCH\b/i.test(u.text)).flatMap((u) => u.text.slice(6).trim().split(/\s+/).filter(Boolean).map(Number));
    return [...new Set(uids)].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  }

  /** UIDs from `lo` to `hi` (a number or '*'). "n:*" always includes the highest UID, so the caller filters. */
  searchRange(lo: number, hi: number | '*'): Promise<number[]> { return this.searchLines(`UID ${Math.max(1, Math.floor(lo))}:${hi}`); }

  /** UID SEARCH with criteria the inbox port built (its own keys only; non-ASCII words as UTF-8 literals). */
  search(parts: Array<string | Buffer>): Promise<number[]> {
    return parts.some((p) => Buffer.isBuffer(p)) ? this.searchLines('CHARSET UTF-8', ...parts) : this.searchLines(...parts);
  }

  /**
   * UID SORT (RFC 5256): the UIDs matching `parts`, in the server's order for `keys` (for example "REVERSE ARRIVAL"). Only when the server offers SORT; null otherwise (the caller orders a page itself).
   * A read: it opens nothing for writing and touches no flag.
   */
  async sort(keys: string, parts: Array<string | Buffer>): Promise<number[] | null> {
    if (!this.capabilities.has('SORT')) return null;
    const r = await this.ok('UID SORT', `(${keys})`, 'UTF-8', ...(parts.length ? parts : ['ALL']));
    const uids = r.untagged.filter((u) => /^SORT\b/i.test(u.text)).flatMap((u) => u.text.slice(4).trim().split(/\s+/).filter(Boolean).map(Number));
    const seen = new Set<number>();
    return uids.filter((n) => Number.isInteger(n) && n > 0 && !seen.has(n) && seen.add(n));
  }

  /** The person's words, searched in the subject, the sender and the body text (one OR of three), by the server. Non-ASCII words go as UTF-8 literals. */
  searchText(q: string): Promise<number[]> {
    const word = q.replace(/[\r\n]+/g, ' ').trim();
    if (!word) return Promise.resolve([]);
    const arg = quoteImap(word);
    if (arg) return this.searchLines(`OR OR SUBJECT ${arg} FROM ${arg} BODY ${arg}`);
    const b = Buffer.from(word, 'utf8');
    return this.searchLines('CHARSET UTF-8 OR OR SUBJECT', b, 'FROM', b, 'BODY', b);
  }

  /** Messages that carry this Message-ID, or name it in References or In-Reply-To: one conversation as the headers tie it together. */
  searchThread(messageId: string): Promise<number[]> {
    const arg = quoteImap(messageId);
    if (!arg) return Promise.resolve([]);
    return this.searchLines(`OR OR HEADER Message-ID ${arg} HEADER References ${arg} HEADER In-Reply-To ${arg}`);
  }

  /**
   * For a list: flags, arrival time, size, the few header fields a list shows, and the first bytes of the body for a preview. BODY.PEEK only: a \\Seen flag is never set.
   * `previewBytes` of 0 leaves the body out.
   */
  async fetchForList(uids: number[], previewBytes: number): Promise<Array<{ uid: number; flags: string[]; internalDate: Date | null; size: number | null; header: Buffer | null; text: Buffer | null }>> {
    if (!uids.length) return [];
    const head = 'BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES CONTENT-TYPE CONTENT-TRANSFER-ENCODING MIME-VERSION LIST-UNSUBSCRIBE LIST-ID PRECEDENCE AUTO-SUBMITTED)]';
    const items = `(UID FLAGS INTERNALDATE RFC822.SIZE ${head}${previewBytes > 0 ? ` BODY.PEEK[TEXT]<0.${Math.floor(previewBytes)}>` : ''})`;
    const r = await this.ok('UID FETCH', uids.join(','), items);
    const out: Array<{ uid: number; flags: string[]; internalDate: Date | null; size: number | null; header: Buffer | null; text: Buffer | null }> = [];
    for (const u of r.untagged) {
      if (!/^\d+ FETCH /i.test(u.text)) continue;
      const attrs = u.tokens[2];
      if (!Array.isArray(attrs)) continue;
      const m = { uid: 0, flags: [] as string[], internalDate: null as Date | null, size: null as number | null, header: null as Buffer | null, text: null as Buffer | null };
      for (let i = 0; i + 1 < attrs.length; i += 2) {
        const k = str(attrs[i]).toUpperCase();
        const v = attrs[i + 1];
        const bytes = Buffer.isBuffer(v) ? v : v == null ? null : Buffer.from(str(v), 'latin1');
        if (k === 'UID') m.uid = Number(str(v));
        else if (k === 'FLAGS') m.flags = Array.isArray(v) ? v.map(str) : [];
        else if (k === 'INTERNALDATE') m.internalDate = parseImapDate(str(v));
        else if (k === 'RFC822.SIZE') m.size = Number(str(v));
        else if (k.startsWith('BODY[HEADER')) m.header = bytes;
        else if (k.startsWith('BODY[TEXT]')) m.text = bytes;
      }
      if (m.uid) out.push(m);
    }
    return out;
  }

  // ── a person's explicit click (needs the client opened with mayManage; the door above refuses these otherwise) ──

  /** Opens a folder read-write (SELECT). Only for the manage calls below. */
  async selectForWrite(folder: string): Promise<{ uidValidity: string }> {
    if (!this.opts.mayManage) throw new ForbiddenMailboxWrite('IMAP SELECT is not allowed: this client was not opened for a change a person asked for');
    const r = await this.ok('SELECT', this.mailboxArg(folder));
    const v = r.untagged.map((u) => u.text.match(/\[UIDVALIDITY (\d+)\]/i)?.[1]).find(Boolean);
    if (!v) throw new MailProblem('protocol', PROBLEM_TEXT.protocol);
    return { uidValidity: v };
  }

  /** Sets or clears \\Seen or \\Flagged on ONE message. */
  async setFlag(uid: number, flag: '\\Seen' | '\\Flagged', on: boolean): Promise<void> {
    await this.ok('UID STORE', String(uid), `${on ? '+' : '-'}FLAGS.SILENT (${flag})`);
  }

  /** Deletes ONE message of the selected folder for good: \\Deleted, then a UID EXPUNGE of that one UID (needs UIDPLUS, else refused: a plain EXPUNGE would take other mail with it). Used only to remove a draft the person discarded or sent. */
  async deleteOne(uid: number): Promise<void> {
    if (!this.capabilities.has('UIDPLUS')) throw new MailProblem('protocol', 'This mail server cannot remove one message safely, so MARSA did not.');
    await this.ok('UID STORE', String(uid), '+FLAGS.SILENT (\\Deleted)');
    await this.ok('UID EXPUNGE', String(uid));
  }

  /**
   * Moves ONE message to another folder: UID MOVE when the server has it (RFC 6851), else UID COPY, then \\Deleted and a UID EXPUNGE of that one UID (needs UIDPLUS, else refused).
   * Answers the message's UIDVALIDITY and UID in the target folder when the server says them (UIDPLUS COPYUID, RFC 4315), else null.
   */
  async moveOne(uid: number, folder: string): Promise<{ uidValidity: string; uid: number } | null> {
    const copyUid = (r: { text: string; untagged: Response[] }) => {
      const m = `${r.text} ${r.untagged.map((u) => u.text).join(' ')}`.match(/\[COPYUID (\d+) (\d+) (\d+)\]/i);
      return m && Number(m[2]) === uid ? { uidValidity: m[1]!, uid: Number(m[3]) } : null;
    };
    if (this.capabilities.has('MOVE')) return copyUid(await this.ok('UID MOVE', String(uid), this.mailboxArg(folder)));
    if (!this.capabilities.has('UIDPLUS')) throw new MailProblem('protocol', 'This mail server cannot move one message safely, so MARSA did not.');
    const r = await this.ok('UID COPY', String(uid), this.mailboxArg(folder));
    await this.ok('UID STORE', String(uid), '+FLAGS.SILENT (\\Deleted)');
    await this.ok('UID EXPUNGE', String(uid));
    return copyUid(r);
  }

  /** Makes one folder (the name already in the server's form: modified UTF-7, the hierarchy delimiter inside). A person's click only. */
  async createFolder(name: string): Promise<void> { await this.ok('CREATE', this.mailboxArg(name)); }
  /** Renames one folder. A person's click only. */
  async renameFolder(from: string, to: string): Promise<void> { await this.ok('RENAME', this.mailboxArg(from), this.mailboxArg(to)); }
  /** Deletes one folder. A person's click only, and the manage door calls it only for a folder with no mail and no folders in it. */
  async deleteFolder(name: string): Promise<void> { await this.ok('DELETE', this.mailboxArg(name)); }

  async noop() { await this.ok('NOOP'); }

  async logout(): Promise<void> {
    try { if (!this.closed) await this.run('LOGOUT'); } catch { /* closing anyway */ }
    this.destroy();
  }

  destroy() { this.closed = true; this.socket?.destroy(); }

  private mailboxArg(name: string): string {
    const q = quoteImap(name);
    if (!q) throw new MailProblem('protocol', PROBLEM_TEXT.protocol); // LIST returns modified UTF-7 (ASCII); anything else is unexpected
    return q;
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function imapDate(d: Date): string {
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}
/** INTERNALDATE: "17-Jul-1996 02:44:25 -0700". */
export function parseImapDate(s: string): Date | null {
  const m = s.trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/);
  if (!m) return null;
  const month = MONTHS.findIndex((x) => x.toLowerCase() === m[2]!.toLowerCase());
  const utc = Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6]));
  const off = (Number(m[8]) * 60 + Number(m[9])) * (m[7] === '+' ? 1 : -1);
  return new Date(utc - off * 60_000);
}

/** Opens a signed-in, read-only session. The caller must logout(). */
export async function openImap(ep: ImapEndpoint, login: ImapLogin, opts: ImapOptions = {}): Promise<ImapClient> {
  const c = new ImapClient(ep, opts);
  try {
    await c.connect();
    await c.login(login);
    return c;
  } catch (e) {
    c.destroy();
    throw e instanceof MailProblem || e instanceof ForbiddenMailboxWrite ? e : new MailProblem('unreachable', PROBLEM_TEXT.unreachable);
  }
}

/** The Sent folder: SPECIAL-USE \Sent (RFC 6154), else a common name. */
export function findSentFolder(folders: Folder[]): string | null {
  const special = folders.find((f) => f.flags.some((x) => x.toLowerCase() === '\\sent'));
  if (special) return special.name;
  const names = ['Sent', 'Sent Items', 'Sent Mail', 'Sent Messages', 'INBOX.Sent', 'INBOX/Sent', '[Gmail]/Sent Mail'];
  for (const n of names) {
    const f = folders.find((x) => x.name.toLowerCase() === n.toLowerCase() && !x.flags.some((y) => y.toLowerCase() === '\\noselect'));
    if (f) return f.name;
  }
  return null;
}

/**
 * Folder names on the wire are "modified UTF-7" (RFC 3501 section 5.1.3): printable ASCII as itself ("&" as "&-"), everything else as "&" + modified base64 of UTF-16 + "-".
 * The inbox shows the decoded name and sends the encoded one.
 */
export function encodeMailboxName(name: string): string {
  let out = '', run = '';
  const flush = () => {
    if (!run) return;
    const u16 = Buffer.alloc(run.length * 2);
    for (let i = 0; i < run.length; i++) u16.writeUInt16BE(run.charCodeAt(i), i * 2);
    out += `&${u16.toString('base64').replace(/=+$/, '').replace(/\//g, ',')}-`;
    run = '';
  };
  for (const ch of name) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x20 && c <= 0x7e) { flush(); out += ch === '&' ? '&-' : ch; } else run += ch;
  }
  flush();
  return out;
}
export function decodeMailboxName(wire: string): string {
  return wire.replace(/&([A-Za-z0-9+,]*)-/g, (_m, b: string) => {
    if (!b) return '&';
    const bytes = Buffer.from(b.replace(/,/g, '/'), 'base64');
    let s = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(bytes.readUInt16BE(i));
    return s;
  });
}
