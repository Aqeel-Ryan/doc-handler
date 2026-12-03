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
    const caps = () => `IMAP4rev1 SPECIAL-USE UIDPLUS${!state.tls && this.offerStarttls ? ' STARTTLS LOGINDISABLED' : ''}`;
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
      case 'CAPABILITY': write(`* CAPABILITY ${`IMAP4rev1 SPECIAL-USE UIDPLUS${!st.tls && this.offerStarttls ? ' STARTTLS LOGINDISABLED' : ''}`}\r\n`); return ok();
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
        return ok('[CAPABILITY IMAP4rev1 SPECIAL-USE UIDPLUS] logged in');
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
        write(`* STATUS "${f.name}" (MESSAGES ${f.mails.length} UIDNEXT ${f.uidNext} UIDVALIDITY ${f.uidValidity})\r\n`);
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
      case 'STORE': case 'EXPUNGE': case 'COPY': case 'MOVE': case 'DELETE': case 'CREATE': case 'RENAME':
        if (verb === 'STORE') for (const m of st.selected?.mails ?? []) m.flags.add('\\Flagged');
        return ok();
      case 'UID': {
        const f = st.selected;
        if (!f) return write(`${tag} BAD select first\r\n`);
        const [sub, ...a] = args.split(' ');
        if (sub!.toUpperCase() === 'SEARCH') {
          const crit = a.join(' ');
          let uids: number[];
          const range = crit.match(/^UID (\d+):\*$/i);
          const since = crit.match(/^SINCE (\d{1,2})-(\w{3})-(\d{4})$/i);
          if (range) {
            uids = f.mails.filter((m) => m.uid >= Number(range[1])).map((m) => m.uid);
            if (!uids.length && f.mails.length) uids = [f.mails.at(-1)!.uid]; // "n:*" includes the highest UID
          } else if (since) {
            const d = Date.UTC(Number(since[3]), MONTHS.findIndex((x) => x.toLowerCase() === since[2]!.toLowerCase()), Number(since[1]));
            uids = f.mails.filter((m) => m.internalDate.getTime() >= d).map((m) => m.uid);
          } else return write(`${tag} BAD unsupported search\r\n`);
          write(`* SEARCH${uids.map((u) => ` ${u}`).join('')}\r\n`);
          return ok();
        }
        if (sub!.toUpperCase() === 'FETCH') {
          const set = new Set(a[0]!.split(',').map(Number));
          const items = a.slice(1).join(' ').toUpperCase();
          f.mails.forEach((m, i) => {
            if (!set.has(m.uid)) return;
            const body = /BODY\[\]|BODY\.PEEK\[\]/.test(items);
            if (/(^|[ (])BODY\[\]/.test(items) && !st.readOnly) m.flags.add('\\Seen'); // what a careless client would cause
            const parts = [`UID ${m.uid}`, `FLAGS (${[...m.flags].join(' ')})`, `INTERNALDATE "${internalDate(m.internalDate)}"`, `RFC822.SIZE ${m.raw.length}`];
            if (body) {
              write(`* ${i + 1} FETCH (${parts.join(' ')} BODY[] {${m.raw.length}}\r\n`);
              write(m.raw);
              write(')\r\n');
            } else write(`* ${i + 1} FETCH (${parts.join(' ')})\r\n`);
          });
          return ok();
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
