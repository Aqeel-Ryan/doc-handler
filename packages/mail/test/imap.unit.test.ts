import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertImapCommandAllowed, classifyMx, detectMailHost, findSentFolder, ForbiddenMailboxWrite, ImapClient, isBlockedAddress, mailNet, openImap,
  parseAutoconfig, parseImapDate, quoteImap, resolveGuarded, systemDns, type MailDns,
} from '../src/index.ts';
import { FakeImap, makeCert, type TestCert } from './fake-imap.ts';

/**
 * The IMAP door, the network guard, autoconfig parsing and provider detection, plus the client against
 * an in-process fake server. No live DNS or network: DNS and HTTPS are replaced through mailNet.
 */

describe('IMAP command whitelist (checked before anything is sent)', () => {
  const allowed = ['CAPABILITY', 'NOOP', 'LOGOUT', 'LIST "" "*"', 'EXAMINE "INBOX"', 'STATUS "INBOX" (MESSAGES UIDNEXT UIDVALIDITY)', 'UID SEARCH UID 5:*', 'UID SEARCH SINCE 1-Oct-2026',
    'UID FETCH 1,2,3 (UID FLAGS INTERNALDATE RFC822.SIZE)', 'UID FETCH 7 (UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[])', 'UID FETCH 7 (BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])', 'LOGIN "a" "b"', 'STARTTLS'];
  it.each(allowed)('allows %s', (line) => expect(() => assertImapCommandAllowed(line)).not.toThrow());

  const refused = ['SELECT "INBOX"', 'STORE 1 +FLAGS (\\Seen)', 'UID STORE 1 +FLAGS (\\Seen)', 'EXPUNGE', 'UID EXPUNGE 1', 'COPY 1 "Trash"', 'UID COPY 1 "Trash"', 'MOVE 1 "Trash"', 'UID MOVE 1 "Trash"',
    'DELETE "INBOX"', 'CREATE "X"', 'RENAME "A" "B"', 'SUBSCRIBE "X"', 'IDLE', 'ENABLE CONDSTORE', 'ID NIL', 'COMPRESS DEFLATE', 'AUTHENTICATE PLAIN', 'CLOSE', 'UNSELECT', 'SETACL x y z',
    'UID FETCH 1 (BODY[])', 'UID FETCH 1 (RFC822)', 'UID FETCH 1 (RFC822.TEXT)', 'UID FETCH 1 (BODY[TEXT])', 'FETCH 1 (BODY.PEEK[])', 'UID FETCH 1 BODY[]', 'APPEND "Sent" (\\Seen) {10}'];
  it.each(refused)('refuses %s', (line) => expect(() => assertImapCommandAllowed(line)).toThrow(ForbiddenMailboxWrite));

  it('APPEND only to the one Sent folder the send path named', () => {
    expect(() => assertImapCommandAllowed('APPEND "Sent" (\\Seen) {10}', { appendTo: 'Sent' })).not.toThrow();
    expect(() => assertImapCommandAllowed('APPEND "INBOX" (\\Seen) {10}', { appendTo: 'Sent' })).toThrow(ForbiddenMailboxWrite);
  });

  it('no second LOGIN, no STARTTLS after TLS', () => {
    expect(() => assertImapCommandAllowed('LOGIN "a" "b"', { loggedIn: true })).toThrow(ForbiddenMailboxWrite);
    expect(() => assertImapCommandAllowed('STARTTLS', { tlsActive: true })).toThrow(ForbiddenMailboxWrite);
  });
});

describe('network guard (SSRF)', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.1', '169.254.169.254', '100.100.100.200', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00:ec2::254', 'fc00::5', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a9fe:a9fe', '::ffff:169.254.169.254'])(
    'blocks %s', (ip) => expect(isBlockedAddress(ip)).toBe(true));
  it.each(['8.8.8.8', '204.141.32.120', '2a00:1450:4001:80b::200e'])('allows the public %s', (ip) => expect(isBlockedAddress(ip)).toBe(false));

  it('refuses private, loopback and metadata hosts in production only', async () => {
    const prod = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;
    const dns = mailNet.dns;
    mailNet.dns = { ...systemDns, lookup: async (h: string) => (h === 'mail.inside.example' ? [{ address: '10.0.0.5', family: 4 }] : h === 'mixed.example' ? [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }] : [{ address: '8.8.4.4', family: 4 }]) };
    try {
      await expect(resolveGuarded('127.0.0.1', prod)).rejects.toThrow(/private or internal/);
      await expect(resolveGuarded('mail.inside.example', prod)).rejects.toThrow(/private or internal/);
      await expect(resolveGuarded('mixed.example', prod)).rejects.toThrow(/private or internal/);
      await expect(resolveGuarded('metadata.google.internal', prod)).rejects.toThrow(/not allowed/);
      await expect(resolveGuarded('imap.public.example', prod)).resolves.toBe('8.8.4.4');
      await expect(resolveGuarded('mail.inside.example', { NODE_ENV: 'development' } as NodeJS.ProcessEnv)).resolves.toBe('10.0.0.5');
      await expect(resolveGuarded('bad host!', prod)).rejects.toThrow(/not valid/);
    } finally { mailNet.dns = dns; }
  });
});

describe('autoconfig and provider detection', () => {
  const xml = `<?xml version="1.0"?><clientConfig version="1.1"><emailProvider id="example.org">
    <incomingServer type="pop3"><hostname>pop.example.org</hostname><port>995</port><socketType>SSL</socketType><username>%EMAILADDRESS%</username></incomingServer>
    <incomingServer type="imap"><hostname>imap.plain.example.org</hostname><port>143</port><socketType>plain</socketType><username>%EMAILADDRESS%</username></incomingServer>
    <incomingServer type="imap"><hostname>imap.example.org</hostname><port>993</port><socketType>SSL</socketType><username>%EMAILLOCALPART%</username></incomingServer>
    <outgoingServer type="smtp"><hostname>smtp.example.org</hostname><port>587</port><socketType>STARTTLS</socketType><username>%EMAILADDRESS%</username></outgoingServer>
  </emailProvider></clientConfig>`;
  it('takes the first IMAP and SMTP server with TLS, never a plain one, and fills the placeholders', () => {
    expect(parseAutoconfig(xml, 'fred@example.org')).toEqual({ imap_host: 'imap.example.org', imap_port: 993, imap_security: 'tls', smtp_host: 'smtp.example.org', smtp_port: 587, smtp_security: 'starttls', username: 'fred' });
    expect(parseAutoconfig('<clientConfig/>', 'a@b.c')).toBeNull();
  });

  it('MX patterns', () => {
    expect(classifyMx('example-com.mail.protection.outlook.com')).toBe('microsoft');
    expect(classifyMx('outlook-com.olc.protection.outlook.com.')).toBe('microsoft');
    expect(classifyMx('example-com.a-v1.mx.microsoft')).toBe('microsoft');
    for (const h of ['smtp.google.com', 'aspmx.l.google.com', 'alt3.aspmx.l.google.com', 'aspmx2.googlemail.com', 'gmail-smtp-in.l.google.com', 'alt1.gmail-smtp-in.l.google.com']) expect(classifyMx(h)).toBe('google');
    for (const h of ['mx.zoho.com', 'mx2.zoho.com', 'mx3.zoho.com', 'mx.zoho.eu', 'mx2.zoho.in', 'mx.zohocloud.ca']) expect(classifyMx(h)).toBe('zoho');
    expect(classifyMx('mx.google.com.evil.example')).toBe('other');
    expect(classifyMx('mail.example.org')).toBe('other');
  });

  const fakeDns = (mx: Record<string, string[]>, srv: Record<string, { name: string; port: number }> = {}): MailDns => ({
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    mx: async (d) => (mx[d] ?? []).map((exchange, i) => ({ exchange, priority: (i + 1) * 10 })),
    srv: async (n) => (srv[n] ? [{ ...srv[n]!, priority: 0, weight: 0 }] : []),
  });
  const withNet = async <T>(dns: MailDns, pages: Record<string, string>, f: () => Promise<T>): Promise<{ result: T; fetched: string[] }> => {
    const saved = { ...mailNet };
    const fetched: string[] = [];
    mailNet.dns = dns;
    mailNet.fetchText = async (u) => { fetched.push(u); return pages[u] ?? null; };
    try { return { result: await f(), fetched }; } finally { Object.assign(mailNet, saved); }
  };

  it('Microsoft 365: the password route is not offered', async () => {
    const { result } = await withNet(fakeDns({ 'contoso.example': ['contoso-example.mail.protection.outlook.com'] }), {}, () => detectMailHost('a@contoso.example', { googleSetUp: false }));
    expect(result).toMatchObject({ kind: 'microsoft', settings: null, message: 'This mailbox is on Microsoft 365. Connect it with “Connect Outlook” on your Account page instead: you sign in on Microsoft’s own page, no app password needed.' });
  });

  it('Google: points to Connect Google when it is set up, otherwise to dropping files', async () => {
    const dns = fakeDns({ 'shop.example': ['smtp.google.com'] });
    expect((await withNet(dns, {}, () => detectMailHost('a@shop.example', { googleSetUp: true }))).result.message).toMatch(/Connect Google/);
    expect((await withNet(dns, {}, () => detectMailHost('a@gmail.com', { googleSetUp: false }))).result).toMatchObject({ kind: 'google', message: expect.stringMatching(/drop the emails onto the shipment/) });
  });

  it('Zoho: personal, paid organisation (US) and another region', async () => {
    const dns = fakeDns({ 'acme.example': ['mx.zoho.com', 'mx2.zoho.com'], 'euro.example': ['mx.zoho.eu'] });
    expect((await withNet(dns, {}, () => detectMailHost('me@zoho.com', { googleSetUp: false }))).result).toMatchObject({ kind: 'zoho', preset: 'zoho_personal', settings: { imap_host: 'imap.zoho.com', smtp_host: 'smtp.zoho.com', username: 'me@zoho.com' } });
    expect((await withNet(dns, {}, () => detectMailHost('me@acme.example', { googleSetUp: false }))).result).toMatchObject({ kind: 'zoho', preset: 'zoho_org', settings: { imap_host: 'imappro.zoho.com', smtp_host: 'smtppro.zoho.com' } });
    expect((await withNet(dns, {}, () => detectMailHost('me@euro.example', { googleSetUp: false }))).result).toMatchObject({ kind: 'zoho', preset: 'zoho_other', zoho_region: 'zoho.eu', settings: null });
  });

  it('other hosts: the domain\'s own autoconfig over HTTPS, without the address in the URL', async () => {
    const { result, fetched } = await withNet(fakeDns({ 'example.org': ['mx.example.org'] }), { 'https://autoconfig.example.org/mail/config-v1.1.xml': xml }, () => detectMailHost('fred@example.org', { googleSetUp: false }));
    expect(result).toMatchObject({ kind: 'other', source: 'autoconfig', settings: { imap_host: 'imap.example.org' }, check_domains: [] });
    expect(fetched).toEqual(['https://autoconfig.example.org/mail/config-v1.1.xml']);
    expect(fetched.join()).not.toContain('fred');
  });

  it('then the well-known path, the central database, the MX host\'s domain, then SRV; names on another domain are flagged to check', async () => {
    const hosted = xml.replace(/example\.org/g, 'mailhost.example');
    const { result, fetched } = await withNet(fakeDns({ 'shop.example': ['mx1.mailhost.example'] }), { 'https://v1.ispdb.net/mailhost.example': hosted }, () => detectMailHost('a@shop.example', { googleSetUp: false }));
    expect(fetched).toEqual([
      'https://autoconfig.shop.example/mail/config-v1.1.xml', 'https://shop.example/.well-known/autoconfig/mail/config-v1.1.xml', 'https://v1.ispdb.net/shop.example',
      'https://autoconfig.mailhost.example/mail/config-v1.1.xml', 'https://mailhost.example/.well-known/autoconfig/mail/config-v1.1.xml', 'https://v1.ispdb.net/mailhost.example',
    ]);
    expect(result).toMatchObject({ source: 'ispdb', settings: { imap_host: 'imap.mailhost.example' }, check_domains: ['mailhost.example'] });
    const srv = await withNet(fakeDns({ 'srv.example': ['mx.srv.example'] }, { '_imaps._tcp.srv.example': { name: 'imap.srv.example', port: 993 }, '_submission._tcp.srv.example': { name: 'smtp.srv.example', port: 587 } }), {}, () => detectMailHost('a@srv.example', { googleSetUp: false }));
    expect(srv.result).toMatchObject({ source: 'srv', settings: { imap_host: 'imap.srv.example', imap_port: 993, imap_security: 'tls', smtp_host: 'smtp.srv.example', smtp_port: 587, smtp_security: 'starttls' } });
  });
});

describe('helpers', () => {
  it('INTERNALDATE, quoting, Sent folder by SPECIAL-USE then by name', () => {
    expect(parseImapDate('17-Jul-1996 02:44:25 -0700')!.toISOString()).toBe('1996-07-17T09:44:25.000Z');
    expect(quoteImap('pa"ss\\w')).toBe('"pa\\"ss\\\\w"');
    expect(quoteImap('pässword')).toBeNull();
    expect(findSentFolder([{ name: 'INBOX', delimiter: '/', flags: [] }, { name: 'Gesendet', delimiter: '/', flags: ['\\Sent'] }, { name: 'Sent', delimiter: '/', flags: [] }])).toBe('Gesendet');
    expect(findSentFolder([{ name: 'INBOX', delimiter: '.', flags: [] }, { name: 'INBOX.Sent', delimiter: '.', flags: [] }])).toBe('INBOX.Sent');
    expect(findSentFolder([{ name: 'INBOX', delimiter: '/', flags: [] }])).toBeNull();
  });
});

describe('the client against a fake server', () => {
  let cert: TestCert, other: TestCert, fake: FakeImap, starttls: FakeImap, noTls: FakeImap;
  const env = () => ({ ...process.env, MAIL_EXTRA_CA: cert.cert });
  beforeAll(async () => {
    cert = await makeCert();
    other = await makeCert();
    fake = await new FakeImap(cert).start();
    starttls = await new FakeImap(cert, 'starttls').start();
    noTls = await new FakeImap(cert, 'starttls', false).start();
    fake.add('Message-ID: <a@x>\r\nSubject: hi\r\n\r\nbody', { at: new Date('2026-10-20T10:00:00Z') });
  });
  afterAll(async () => { await fake.stop(); await starttls.stop(); await noTls.stop(); });
  const login = () => ({ username: fake.username, password: fake.password });

  it('reads with EXAMINE and BODY.PEEK; flags do not change', async () => {
    const before = fake.flagsSnapshot();
    const c = await openImap({ host: 'localhost', port: fake.port, security: 'tls' }, login(), { env: env() });
    const box = await c.examine('INBOX');
    expect(box.uidValidity).toBe('1000');
    const uids = await c.searchUids({ afterUid: 0 });
    const [m] = await c.fetch(uids, true);
    expect(m!.body!.toString()).toContain('Subject: hi');
    expect(m!.internalDate!.toISOString()).toBe('2026-10-20T10:00:00.000Z');
    await c.logout();
    expect(fake.flagsSnapshot()).toBe(before);
    expect(fake.verbs()).not.toContain('SELECT');
  });

  it('a forbidden command never reaches the server', async () => {
    const c = await openImap({ host: 'localhost', port: fake.port, security: 'tls' }, login(), { env: env() });
    const n = fake.commands.length;
    const run = (c as unknown as { run: (...p: string[]) => Promise<unknown> }).run.bind(c);
    for (const cmd of [['SELECT', '"INBOX"'], ['UID STORE', '1 +FLAGS (\\Seen)'], ['EXPUNGE'], ['UID FETCH', '1 (BODY[])']]) await expect(run(...cmd)).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(c.appendTo('Sent', ['\\Seen'], Buffer.from('x'))).rejects.toBeInstanceOf(ForbiddenMailboxWrite); // no send consent
    expect(fake.commands.length).toBe(n);
    await c.logout();
  });

  it('STARTTLS: upgrades before login; refuses a server that does not offer it', async () => {
    starttls.username = fake.username; starttls.password = fake.password;
    const c = await openImap({ host: 'localhost', port: starttls.port, security: 'starttls' }, login(), { env: env() });
    await c.examine('INBOX');
    await c.logout();
    expect(starttls.verbs().slice(0, 4)).toEqual(['CAPABILITY', 'STARTTLS', 'CAPABILITY', 'LOGIN']);
    await expect(openImap({ host: 'localhost', port: noTls.port, security: 'starttls' }, login(), { env: env() })).rejects.toMatchObject({ kind: 'tls_required' });
    expect(noTls.verbs()).not.toContain('LOGIN');
  });

  it('a certificate MARSA cannot verify is refused, and the password is never sent', async () => {
    await expect(openImap({ host: 'localhost', port: fake.port, security: 'tls' }, login(), { env: { ...process.env, MAIL_EXTRA_CA: other.cert } })).rejects.toMatchObject({ kind: 'certificate' });
    const untrusted = { ...process.env };
    delete untrusted.MAIL_EXTRA_CA;
    await expect(openImap({ host: 'localhost', port: fake.port, security: 'tls' }, login(), { env: untrusted })).rejects.toMatchObject({ kind: 'certificate' });
    // a trusted certificate, but for another name
    const named = await makeCert('mail.other.example');
    const wrongName = await new FakeImap(named).start();
    try {
      await expect(openImap({ host: 'localhost', port: wrongName.port, security: 'tls' }, login(), { env: { ...process.env, MAIL_EXTRA_CA: named.cert } })).rejects.toMatchObject({ kind: 'certificate' });
      expect(wrongName.commands).toEqual([]);
    } finally { await wrongName.stop(); }
    expect(fake.commands.filter((c) => c.includes(fake.password))).toEqual([]);
  });

  it('wrong password and IMAP turned off are told apart', async () => {
    await expect(openImap({ host: 'localhost', port: fake.port, security: 'tls' }, { username: fake.username, password: 'wrong' }, { env: env() })).rejects.toMatchObject({ kind: 'auth' });
    fake.imapDisabled = true;
    await expect(openImap({ host: 'localhost', port: fake.port, security: 'tls' }, login(), { env: env() })).rejects.toMatchObject({ kind: 'imap_disabled' });
    fake.imapDisabled = false;
  });

  it('a server that is not there: unreachable', async () => {
    const port = fake.port;
    const c = new ImapClient({ host: 'localhost', port: 1, security: 'tls' }, { env: env(), timeoutMs: 2000 });
    await expect(c.connect()).rejects.toMatchObject({ kind: 'unreachable' });
    expect(port).toBeGreaterThan(0);
  });

  it('a password that needs a literal (non-ASCII) still signs in', async () => {
    fake.password = 'pässwörd-✓';
    const c = await openImap({ host: 'localhost', port: fake.port, security: 'tls' }, login(), { env: env() });
    await c.logout();
    fake.password = 'app-pass-Z9x!7q';
  });
});
