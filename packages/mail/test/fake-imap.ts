import net from 'node:net';
import tls from 'node:tls';
import type { AddressInfo } from 'node:net';
import { generate } from 'selfsigned';
import { SMTPServer } from 'smtp-server';

/**
 * In-process stand-ins for an IMAP server and an SMTP server, for tests. Both speak TLS with a
 * certificate made at start-up for "localhost" (trusted by the client through MAIL_EXTRA_CA, never by
 * turning certificate checks off). Every IMAP command is recorded so a test can prove which commands
 * MARSA used, and the fake behaves like a real server where it matters: SELECT + FETCH BODY[] marks a
 * message \Seen, STORE changes flags, EXPUNGE deletes. MARSA must never trigger any of that.
 *
 * Fake SMTP: smtp-server (MIT-0, nodemailer project). Certificates: selfsigned (MIT).
 */

export interface TestCert { key: string; cert: string }

export async function makeCert(name = 'localhost'): Promise<TestCert> {
  const notAfter = new Date(Date.now() + 2 * 86_400_000);
  const p = await generate([{ name: 'commonName', value: name }], {
    keySize: 2048, algorithm: 'sha256', notAfterDate: notAfter,
    extensions: [{ name: 'basicConstraints', cA: true }, { name: 'subjectAltName', altNames: [{ type: 2, value: name }, { type: 7, ip: '127.0.0.1' }] }],
  } as Parameters<typeof generate>[1]);
  return { key: p.private, cert: p.cert };
}

export interface FakeMail { uid: number; flags: Set<string>; internalDate: Date; raw: Buffer }
interface Folder { name: string; attrs: string[]; uidValidity: number; uidNext: number; mails: FakeMail[] }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const internalDate = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`;


/** The header lines of a mail whose names are in `names` (folded lines kept as they are), followed by the blank line, as FETCH BODY[HEADER.FIELDS (...)] returns them. */
function headerFields(raw: Buffer, names: string[]): Buffer {
  const at = raw.indexOf('\r\n\r\n');
  const head = raw.subarray(0, at < 0 ? raw.length : at).toString('latin1');
  const want = new Set(names.map((n) => n.toLowerCase()));
  const out: string[] = [];
  let keep = false;
  for (const line of head.split('\r\n')) {
    if (/^[ \t]/.test(line)) { if (keep) out.push(line); continue; }
    keep = want.has(line.slice(0, line.indexOf(':')).toLowerCase());
    if (keep) out.push(line);
  }
  return Buffer.from(`${out.join('\r\n')}\r\n\r\n`, 'latin1');
}

/** A small SEARCH: ALL, UNSEEN, SEEN, FLAGGED, UNFLAGGED, SUBJECT/FROM/TO/BODY/TEXT s, HEADER name s, OR a b, NOT a, UID lo:hi, CHARSET x (ignored), parentheses. null when it cannot be read. */
function parseSearch(text: string): ((m: FakeMail) => boolean) | null {
  const toks: string[] = [];
  for (const t of text.matchAll(/"((?:[^"\\]|\\.)*)"|\(|\)|[^\s()"]+/g)) toks.push(t[1] !== undefined ? `"${t[1].replace(/\\(.)/g, '$1')}` : t[0]);
  let i = 0;
  const str = () => { const t = toks[i++]; return t === undefined ? null : t.startsWith('"') ? t.slice(1) : t; };
  const head = (m: FakeMail) => m.raw.subarray(0, Math.max(0, m.raw.indexOf('\r\n\r\n'))).toString('utf8').replace(/\r\n[ \t]+/g, ' ');
  const hdr = (m: FakeMail, name: string) => head(m).split('\r\n').find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim() ?? '';
  const body = (m: FakeMail) => { const at = m.raw.indexOf('\r\n\r\n'); return at < 0 ? '' : m.raw.subarray(at + 4).toString('utf8'); };
  const has = (hay: string, needle: string) => hay.toLowerCase().includes(needle.toLowerCase());
  let bad = false;
  const key = (): ((m: FakeMail) => boolean) => {
    const t = toks[i++];
    if (t === undefined) { bad = true; return () => false; }
    if (t === '(') { const fs: Array<(m: FakeMail) => boolean> = []; while (toks[i] !== ')' && i < toks.length) fs.push(key()); i++; return (m) => fs.every((f) => f(m)); }
    switch (t.toUpperCase()) {
      case 'ALL': return () => true;
      case 'UNSEEN': return (m) => !m.flags.has('\\Seen');
      case 'SEEN': return (m) => m.flags.has('\\Seen');
      case 'FLAGGED': return (m) => m.flags.has('\\Flagged');
      case 'UNFLAGGED': return (m) => !m.flags.has('\\Flagged');
      case 'CHARSET': i++; return key();
      case 'SUBJECT': { const s = str() ?? ''; return (m) => has(hdr(m, 'Subject'), s); }
      case 'FROM': { const s = str() ?? ''; return (m) => has(hdr(m, 'From'), s); }
      case 'TO': { const s = str() ?? ''; return (m) => has(hdr(m, 'To'), s); }
      case 'BODY': { const s = str() ?? ''; return (m) => has(body(m), s); }
      case 'TEXT': { const s = str() ?? ''; return (m) => has(m.raw.toString('utf8'), s); }
      case 'HEADER': { const n = str() ?? ''; const s = str() ?? ''; return (m) => has(hdr(m, n), s); }
      case 'OR': { const x = key(), y = key(); return (m) => x(m) || y(m); }
      case 'NOT': { const x = key(); return (m) => !x(m); }
      case 'UID': { const r = (str() ?? '').match(/^(\d+):(\d+|\*)$/); if (!r) { bad = true; return () => false; } return (m) => m.uid >= Number(r[1]) && (r[2] === '*' || m.uid <= Number(r[2])); }
      case 'SINCE': case 'BEFORE': {
        const d = (str() ?? '').match(/^(\d{1,2})-(\w{3})-(\d{4})$/);
        if (!d) { bad = true; return () => false; }
        const at = Date.UTC(Number(d[3]), MONTHS.findIndex((x) => x.toLowerCase() === d[2]!.toLowerCase()), Number(d[1]));
        return t.toUpperCase() === 'SINCE' ? (m) => m.internalDate.getTime() >= at : (m) => m.internalDate.getTime() < at;
      }
      default: bad = true; return () => false;
    }
  };
  const all: Array<(m: FakeMail) => boolean> = [];
  while (i < toks.length) all.push(key());
  return bad ? null : (m) => all.every((f) => f(m));
}

export class FakeImap {
  server!: net.Server;
  port = 0;
  username = 'person@zoho-test.example';
  password = 'app-pass-Z9x!7q';
  /** LOGIN answers like an account with IMAP turned off. */
  imapDisabled = false;
  /** Every command line received (LOGIN arguments replaced by "***"). */
  commands: string[] = [];
  /** Connections accepted (a closed server accepts none). */
  connections = 0;
  folders: Folder[] = [
    { name: 'INBOX', attrs: ['\\HasNoChildren'], uidValidity: 1000, uidNext: 1, mails: [] },
    { name: 'Sent', attrs: ['\\HasNoChildren', '\\Sent'], uidValidity: 2000, uidNext: 1, mails: [] },
    { name: 'Drafts', attrs: ['\\HasNoChildren', '\\Drafts'], uidValidity: 3000, uidNext: 1, mails: [] },
    { name: 'Trash', attrs: ['\\HasNoChildren', '\\Trash'], uidValidity: 4000, uidNext: 1, mails: [] },
  ];
  private sockets = new Set<net.Socket>();

  constructor(private readonly cert: TestCert, private readonly mode: 'tls' | 'starttls' = 'tls', private readonly offerStarttls = true) {}

  /** Offer MOVE (RFC 6851). Without it a client must COPY, mark \\Deleted and UID EXPUNGE. */
  move = false;
  /** Offer SORT (RFC 5256). Without it a client orders a page itself. */
  sort = false;
  private capText(tlsOn: boolean) { return `IMAP4rev1 SPECIAL-USE UIDPLUS${this.move ? ' MOVE' : ''}${this.sort ? ' SORT' : ''}${!tlsOn && this.offerStarttls ? ' STARTTLS LOGINDISABLED' : ''}`; }

  folder(name = 'INBOX') { return this.folders.find((f) => f.name.toUpperCase() === name.toUpperCase())!; }

  async start(port = 0) {
    const onConn = (s: net.Socket) => { this.connections++; this.sockets.add(s); s.on('close', () => this.sockets.delete(s)); this.session(s, this.mode === 'tls'); };
    this.server = this.mode === 'tls' ? tls.createServer({ key: this.cert.key, cert: this.cert.cert }, onConn) : net.createServer(onConn);
    this.server.on('tlsClientError', () => {});
    await new Promise<void>((r) => this.server.listen(port, '127.0.0.1', r));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  stop() {
    for (const s of this.sockets) s.destroy();
    return new Promise<void>((r) => this.server.close(() => r()));
  }

  /** Adds a mail to a folder (newest last). */
  add(raw: string | Buffer, o: { at?: Date; flags?: string[]; folder?: string } = {}): FakeMail {
    const f = this.folder(o.folder);
    const m = { uid: f.uidNext++, flags: new Set(o.flags ?? []), internalDate: o.at ?? new Date(), raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n')) };
    f.mails.push(m);
    return m;
  }

  /** The server renumbered its folder (a new UIDVALIDITY): same mails, new UIDs. */
  renumber(name = 'INBOX') {
    const f = this.folder(name);
    f.uidValidity++;
    f.uidNext = 1;
    for (const m of f.mails) m.uid = f.uidNext++;
  }

  flagsSnapshot(): string {
    return JSON.stringify(this.folders.map((f) => [f.name, f.mails.map((m) => [m.uid, [...m.flags].sort()])]));
  }

  /** Command verbs used (e.g. "UID FETCH"). */
  verbs(): string[] {
    return this.commands.map((c) => { const w = c.split(' '); return (w[1] ?? '').toUpperCase() === 'UID' ? `UID ${(w[2] ?? '').toUpperCase()}` : (w[1] ?? '').toUpperCase(); });
  }

  private session(sock: net.Socket, secure: boolean) {
    let buf = Buffer.alloc(0);
    let state: { authed: boolean; selected: Folder | null; readOnly: boolean; tls: boolean } = { authed: false, selected: null, readOnly: true, tls: secure };
    let pendingLiteral: { need: number; head: string; parts: Array<string | Buffer> } | null = null;
    let current = sock;
    const write = (s: string | Buffer) => { if (!current.destroyed) current.write(s); };
    const caps = () => this.capText(state.tls);
    write(`* OK [CAPABILITY ${caps()}] Fake IMAP ready\r\n`);

    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (pendingLiteral) {
          if (pendingLiteral.need >= 0) {
            if (buf.length < pendingLiteral.need) return;
            pendingLiteral.parts.push(Buffer.from(buf.subarray(0, pendingLiteral.need)));
            buf = buf.subarray(pendingLiteral.need);
            pendingLiteral.need = -1; // now the rest of the command line
          }
          const nl = buf.indexOf('\r\n');
          if (nl < 0) return;
          const rest = buf.subarray(0, nl).toString('latin1');
          buf = buf.subarray(nl + 2);
          const lit = rest.match(/\{(\d+)\}$/);
          if (lit) { pendingLiteral.parts.push(rest.slice(0, -lit[0].length)); pendingLiteral.need = Number(lit[1]); write('+ go ahead\r\n'); continue; }
          pendingLiteral.parts.push(rest);
          const { head, parts } = pendingLiteral;
          pendingLiteral = null;
          this.command(head, parts, state, write, upgrade);
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.subarray(0, nl).toString('latin1');
        buf = buf.subarray(nl + 2);
        const lit = line.match(/\{(\d+)\}$/);
        if (lit) { pendingLiteral = { need: Number(lit[1]), head: line.slice(0, -lit[0].length), parts: [] }; write('+ go ahead\r\n'); continue; }
        this.command(line, [], state, write, upgrade);
      }
    };
    const upgrade = () => {
      current.removeListener('data', onData);
      const t = new tls.TLSSocket(current, { isServer: true, key: this.cert.key, cert: this.cert.cert });
      t.on('error', () => {});
      current = t;
      state = { ...state, tls: true };
      t.on('data', onData);
    };
    sock.on('data', onData);
    sock.on('error', () => {});
  }

  private command(head: string, literalParts: Array<string | Buffer>, st: { authed: boolean; selected: Folder | null; readOnly: boolean; tls: boolean }, write: (s: string | Buffer) => void, upgrade: () => void) {
    const [tag, verbRaw, ...rest] = head.split(' ');
    const verb = (verbRaw ?? '').toUpperCase();
    const args = rest.join(' ');
    this.commands.push(verb === 'LOGIN' ? `${tag} LOGIN ***` : `${tag} ${verb} ${args}`.trim());
    const ok = (t = 'done') => write(`${tag} OK ${t}\r\n`);
    const no = (t: string) => write(`${tag} NO ${t}\r\n`);
    const unq = (s: string) => (s.startsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s);
    switch (verb) {
      case 'CAPABILITY': write(`* CAPABILITY ${this.capText(st.tls)}\r\n`); return ok();
      case 'NOOP': return ok();
      case 'LOGOUT': write('* BYE bye\r\n'); ok(); return;
      case 'STARTTLS': if (st.tls || !this.offerStarttls) return no('no'); ok('begin TLS'); upgrade(); return;
      case 'LOGIN': {
        if (!st.tls) return no('[PRIVACYREQUIRED] TLS first');
        const vals: string[] = [];
        const textArgs = literalParts.length ? null : args;
        if (textArgs) for (const m of textArgs.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)) vals.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]!);
        else {
          // LOGIN with literals: parts alternate text and Buffers.
          const pieces: string[] = [];
          for (const p of [args, ...literalParts]) pieces.push(Buffer.isBuffer(p) ? `\u0000${p.toString('utf8')}` : p);
          for (const p of pieces) {
            if (p.startsWith('\u0000')) vals.push(p.slice(1));
            else for (const m of p.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)) vals.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]!);
          }
        }
        if (this.imapDisabled) return no('[ALERT] IMAP access is disabled for this account. Enable IMAP Access in Settings.');
        if (vals[0] !== this.username || vals[1] !== this.password) return no('[AUTHENTICATIONFAILED] Invalid credentials');
        st.authed = true;
        return ok(`[CAPABILITY ${this.capText(true)}] logged in`);
      }
    }
    if (!st.authed) return write(`${tag} BAD log in first\r\n`);
    switch (verb) {
      case 'LIST':
        for (const f of this.folders) write(`* LIST (${f.attrs.join(' ')}) "/" "${f.name}"\r\n`);
        return ok();
      case 'SELECT': case 'EXAMINE': {
        const f = this.folders.find((x) => x.name.toUpperCase() === unq(args).toUpperCase());
        if (!f) return no('no such folder');
        st.selected = f;
        st.readOnly = verb === 'EXAMINE';
        write(`* ${f.mails.length} EXISTS\r\n* OK [UIDVALIDITY ${f.uidValidity}] ok\r\n* OK [UIDNEXT ${f.uidNext}] ok\r\n* FLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)\r\n`);
        return ok(`[${st.readOnly ? 'READ-ONLY' : 'READ-WRITE'}] opened`);
      }
      case 'STATUS': {
        const name = unq(args.match(/^("(?:[^"\\]|\\.)*"|\S+)/)![1]!);
        const f = this.folders.find((x) => x.name.toUpperCase() === name.toUpperCase());
        if (!f) return no('no such folder');
        write(`* STATUS "${f.name}" (MESSAGES ${f.mails.length} UNSEEN ${f.mails.filter((m) => !m.flags.has('\\Seen')).length} UIDNEXT ${f.uidNext} UIDVALIDITY ${f.uidValidity})\r\n`);
        return ok();
      }
      case 'APPEND': {
        const name = unq(args.match(/^("(?:[^"\\]|\\.)*"|\S+)/)![1]!);
        const f = this.folders.find((x) => x.name.toUpperCase() === name.toUpperCase());
        const msg = literalParts.find((p) => Buffer.isBuffer(p)) as Buffer | undefined;
        if (!f || !msg) return no('no');
        const flags = (args.match(/\(([^)]*)\)/)?.[1] ?? '').split(' ').filter(Boolean);
        const m = this.add(msg, { folder: f.name, flags });
        return ok(`[APPENDUID ${f.uidValidity} ${m.uid}] appended`);
      }
      case 'CREATE': case 'RENAME': case 'DELETE': {
        const names = [...args.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]!));
        const find = (n: string) => this.folders.find((x) => x.name.toUpperCase() === n.toUpperCase());
        if (verb === 'CREATE') {
          if (find(names[0]!)) return no('[ALREADYEXISTS] folder exists');
          this.folders.push({ name: names[0]!, attrs: ['\\HasNoChildren'], uidValidity: 9000 + this.folders.length, uidNext: 1, mails: [] });
          return ok('created');
        }
        const f = find(names[0]!);
        if (!f) return no('[NONEXISTENT] no such folder');
        if (verb === 'RENAME') {
          if (find(names[1]!)) return no('[ALREADYEXISTS] folder exists');
          const old = f.name;
          for (const x of this.folders) if (x === f || x.name.startsWith(`${old}/`)) x.name = names[1]! + x.name.slice(old.length);
          return ok('renamed');
        }
        this.folders.splice(this.folders.indexOf(f), 1);   // a real server removes the folder's mail with it
        return ok('deleted');
      }
      case 'STORE': case 'EXPUNGE': case 'COPY': case 'MOVE':
        if (verb === 'STORE') for (const m of st.selected?.mails ?? []) m.flags.add('\\Flagged');
        return ok();
      case 'UID': {
        const f = st.selected;
        if (!f) return write(`${tag} BAD select first\r\n`);
        const [sub, ...a] = args.split(' ');
        const SUB = sub!.toUpperCase();
        if (SUB === 'SEARCH') {
          // literals (non-ASCII words) come as parts: Buffer, then the rest of the line (which starts with a space)
          let crit = a.join(' ');
          if (literalParts.length) crit = [crit, ...literalParts.map((p) => (Buffer.isBuffer(p) ? ` "${p.toString('utf8').replace(/["\\]/g, '\\$&')}"` : p))].join('');
          let uids: number[];
          const range = crit.match(/^UID (\d+):\*$/i);
          const since = crit.match(/^SINCE (\d{1,2})-(\w{3})-(\d{4})$/i);
          if (range) {
            uids = f.mails.filter((m) => m.uid >= Number(range[1])).map((m) => m.uid);
            if (!uids.length && f.mails.length) uids = [f.mails.at(-1)!.uid]; // "n:*" includes the highest UID
          } else if (since) {
            const d = Date.UTC(Number(since[3]), MONTHS.findIndex((x) => x.toLowerCase() === since[2]!.toLowerCase()), Number(since[1]));
            uids = f.mails.filter((m) => m.internalDate.getTime() >= d).map((m) => m.uid);
          } else {
            const test = parseSearch(crit);
            if (!test) return write(`${tag} BAD unsupported search\r\n`);
            uids = f.mails.filter((m) => test(m)).map((m) => m.uid);
          }
          write(`* SEARCH${uids.map((u) => ` ${u}`).join('')}\r\n`);
          return ok();
        }
        if (SUB === 'SORT') {
          if (!this.sort) return write(`${tag} BAD unknown command\r\n`);
          let rest = a.join(' ');
          if (literalParts.length) rest = [rest, ...literalParts.map((p) => (Buffer.isBuffer(p) ? ` "${p.toString('utf8').replace(/["\\]/g, '\\$&')}"` : p))].join('');
          const sm = rest.match(/^\(([^)]*)\)\s+(\S+)\s*(.*)$/);
          if (!sm) return write(`${tag} BAD bad sort\r\n`);
          const keys = sm[1]!.toUpperCase().split(/\s+/);
          const test = parseSearch(sm[3]!.trim() || 'ALL');
          if (!test) return write(`${tag} BAD unsupported search\r\n`);
          const reverse = keys[0] === 'REVERSE';
          const key = reverse ? keys[1] : keys[0];
          const head = (m: FakeMail, n: string) => (m.raw.subarray(0, Math.max(0, m.raw.indexOf('\r\n\r\n'))).toString('utf8').replace(/\r\n[ \t]+/g, ' ').split('\r\n').find((l) => l.toLowerCase().startsWith(`${n}:`))?.slice(n.length + 1).trim() ?? '').toLowerCase();
          const val = (m: FakeMail): string | number => key === 'SIZE' ? m.raw.length : key === 'SUBJECT' ? head(m, 'subject').replace(/^(re|fwd?):\s*/i, '') : key === 'FROM' ? head(m, 'from') : m.internalDate.getTime();
          const list = f.mails.filter((m) => test(m)).sort((x, y) => { const p = val(x), q = val(y); const c = typeof p === 'number' && typeof q === 'number' ? p - q : String(p).localeCompare(String(q)); return (c || x.uid - y.uid) * (reverse ? -1 : 1); });
          write(`* SORT${list.map((m) => ` ${m.uid}`).join('')}\r\n`);
          return ok();
        }
        if (SUB === 'FETCH') {
          const set = new Set(a[0]!.split(',').map(Number));
          const items = a.slice(1).join(' ');
          const up = items.toUpperCase();
          f.mails.forEach((m, i) => {
            if (!set.has(m.uid)) return;
            // what a careless client would cause: a non-PEEK body fetch in a read-write session marks the message \Seen (a real server does not do it in EXAMINE)
            if (!st.readOnly && (/(^|[ (])BODY\[/.test(up) || /(^|[ (])RFC822(\.TEXT|\.HEADER)?( |\)|$)/.test(up))) m.flags.add('\\Seen');
            const parts = [`UID ${m.uid}`, `FLAGS (${[...m.flags].join(' ')})`, `INTERNALDATE "${internalDate(m.internalDate)}"`, `RFC822.SIZE ${m.raw.length}`];
            const lits: Array<[string, Buffer]> = [];
            if (/BODY(\.PEEK)?\[\]/.test(up)) lits.push(['BODY[]', m.raw]);
            const hf = items.match(/BODY(?:\.PEEK)?\[HEADER\.FIELDS \(([^)]*)\)\]/i);
            if (hf) lits.push([`BODY[HEADER.FIELDS (${hf[1]})]`, headerFields(m.raw, hf[1]!.split(/\s+/))]);
            const tx = items.match(/BODY(?:\.PEEK)?\[TEXT\](?:<(\d+)\.(\d+)>)?/i);
            if (tx) {
              const at = m.raw.indexOf('\r\n\r\n');
              const body = at < 0 ? Buffer.alloc(0) : m.raw.subarray(at + 4);
              lits.push([tx[1] !== undefined ? `BODY[TEXT]<${tx[1]}>` : 'BODY[TEXT]', tx[1] !== undefined ? body.subarray(Number(tx[1]), Number(tx[1]) + Number(tx[2])) : body]);
            }
            if (!lits.length) return void write(`* ${i + 1} FETCH (${parts.join(' ')})\r\n`);
            write(`* ${i + 1} FETCH (${parts.join(' ')}`);
            for (const [name, bytes] of lits) { write(` ${name} {${bytes.length}}\r\n`); write(bytes); }
            write(')\r\n');
          });
          return ok();
        }
        if (SUB === 'STORE' || SUB === 'MOVE' || SUB === 'COPY' || SUB === 'EXPUNGE') {
          if (st.readOnly) return no('[READ-ONLY] folder is open read-only');
          const uid = Number(a[0]);
          const m = f.mails.find((x) => x.uid === uid);
          if (SUB === 'STORE') {
            const sm = a.slice(1).join(' ').match(/^([+-])FLAGS(?:\.SILENT)? \((.*)\)$/i);
            if (!m || !sm) return no('nothing stored');
            for (const fl of sm[2]!.split(/\s+/).filter(Boolean)) { if (sm[1] === '+') m.flags.add(fl); else m.flags.delete(fl); }
            return ok('stored');
          }
          if (SUB === 'EXPUNGE') {
            if (m?.flags.has('\\Deleted')) f.mails.splice(f.mails.indexOf(m), 1);
            return ok('expunged');
          }
          if (SUB === 'MOVE' && !this.move) return write(`${tag} BAD unknown command\r\n`);
          const target = this.folders.find((x) => x.name.toUpperCase() === unq(a.slice(1).join(' ')).toUpperCase());
          if (!m || !target) return no('[TRYCREATE] no such message or folder');
          const nu = target.uidNext++;
          target.mails.push({ uid: nu, flags: new Set(m.flags), internalDate: m.internalDate, raw: m.raw });
          if (SUB === 'MOVE') { f.mails.splice(f.mails.indexOf(m), 1); write(`* OK [COPYUID ${target.uidValidity} ${uid} ${nu}] moved\r\n`); return ok('done'); }
          return ok(`[COPYUID ${target.uidValidity} ${uid} ${nu}] done`);
        }
        return ok();
      }
      default:
        return write(`${tag} BAD unknown command\r\n`);
    }
  }
}

export interface SentSmtp { from: string; to: string[]; raw: string }

/** Fake SMTP server: TLS (465 style) or STARTTLS (587 style), sign-in required, records what was sent. */
export class FakeSmtp {
  server!: SMTPServer;
  port = 0;
  username = 'person@zoho-test.example';
  password = 'app-pass-Z9x!7q';
  sent: SentSmtp[] = [];
  authAttempts = 0;
  failNextSend = false;

  constructor(private readonly cert: TestCert, private readonly mode: 'tls' | 'starttls' = 'tls') {}

  async start() {
    this.server = new SMTPServer({
      secure: this.mode === 'tls', key: this.cert.key, cert: this.cert.cert, logger: false, authMethods: ['PLAIN', 'LOGIN'], allowInsecureAuth: false,
      onAuth: (auth, _s, cb) => {
        this.authAttempts++;
        if (auth.username === this.username && auth.password === this.password) return cb(null, { user: auth.username });
        return cb(Object.assign(new Error('Invalid credentials'), { responseCode: 535 }));
      },
      onData: (stream, session, cb) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => {
          if (this.failNextSend) { this.failNextSend = false; return cb(Object.assign(new Error('try later'), { responseCode: 451 })); }
          this.sent.push({ from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '', to: session.envelope.rcptTo.map((r) => r.address), raw: Buffer.concat(chunks).toString('utf8') });
          cb();
        });
      },
    });
    this.server.on('error', () => {});
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', () => r()));
    this.port = ((this.server as unknown as { server: net.Server }).server.address() as AddressInfo).port;
    return this;
  }

  stop() { return new Promise<void>((r) => this.server.close(() => r())); }
}
