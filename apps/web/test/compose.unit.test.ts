import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canSend, editorHtml, failureOf, fileRoom, FILE_MAX, isEmail, keepLogoCid, parseRecipients, pastedText, recipientSummary, recipientText, safeLink, showLogo, TOTAL_MAX } from '../lib/compose';
import { fileSize } from '../lib/inbox';

const web = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = (f: string) => fs.readFileSync(path.join(web, f), 'utf8');
const code = (f: string) => src(f).replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');
const COMPOSE_FILES = ['lib/compose.ts', 'lib/compose-keys.ts', 'components/features/inbox/ComposeEditor.tsx', 'components/features/inbox/AddressInput.tsx', 'components/features/inbox/ComposeWindow.tsx', 'components/features/inbox/RfqMailEditor.tsx', 'components/features/inbox/InboxView.tsx', 'components/features/mailboxes/ConsentPanel.tsx'];

describe('addresses', () => {
  it('knows a plain address from a piece of text', () => {
    for (const a of ['a@b.test', 'first.last+tag@sub.example.co', 'عميل@مثال.test']) expect(isEmail(a), a).toBe(true);
    for (const a of ['', 'a', 'a@b', 'a@b.', '@b.test', 'a b@c.test', 'a@b@c.test', 'a@b,c.test', '<a@b.test>']) expect(isEmail(a), a).toBe(false);
  });
  it('reads a recipient box: commas, semicolons, spaces, line breaks and "Name <a@b>"; lower case; once each', () => {
    expect(parseRecipients('A@B.test, c@d.test; e@f.test\ng@h.test  A@b.test')).toEqual({ valid: ['a@b.test', 'c@d.test', 'e@f.test', 'g@h.test'], invalid: [] });
    expect(parseRecipients('Layla Haddad <layla@carrier.test>, "Noor" <noor@buyer.test>')).toEqual({ valid: ['layla@carrier.test', 'noor@buyer.test'], invalid: [] });
    expect(parseRecipients('mailto:x@y.test')).toEqual({ valid: ['x@y.test'], invalid: [] });
  });
  it('reports a piece that is not an address instead of dropping it', () => {
    expect(parseRecipients('a@b.test, nobody, c@d')).toEqual({ valid: ['a@b.test'], invalid: ['nobody', 'c@d'] });
    expect(parseRecipients('   ')).toEqual({ valid: [], invalid: [] });
  });
  it('counts the people once across To, Cc and Bcc, and lists what is not an address', () => {
    const s = recipientSummary({ to: 'a@b.test, c@d.test', cc: 'a@b.test', bcc: 'x' });
    expect(s).toEqual({ count: 2, invalid: ['x'], to: ['a@b.test', 'c@d.test'], cc: ['a@b.test'], bcc: [] });
    expect(recipientText(['a@b.test', 'c@d.test'])).toBe('a@b.test, c@d.test');
  });
  it('Send needs an address, no bad piece, and no send already on its way', () => {
    expect(canSend({ count: 1, invalid: [], sending: false })).toBe(true);
    expect(canSend({ count: 0, invalid: [], sending: false })).toBe(false);
    expect(canSend({ count: 1, invalid: ['x'], sending: false })).toBe(false);
    expect(canSend({ count: 1, invalid: [], sending: true })).toBe(false);
    expect(canSend({ count: 1, invalid: [], sending: false, blocked: true })).toBe(false);
  });
});

describe('files: 20 MB a file, 25 MB together, and the footer logo does not count', () => {
  it('says which cap a file would break', () => {
    expect(fileRoom([], 1)).toEqual({ ok: true });
    expect(fileRoom([], FILE_MAX)).toEqual({ ok: true });
    expect(fileRoom([], FILE_MAX + 1)).toEqual({ ok: false, why: 'file' });
    expect(fileRoom([], 0)).toEqual({ ok: false, why: 'empty' });
    expect(fileRoom([{ size: 15 * 1024 * 1024, inline: false }], 11 * 1024 * 1024)).toEqual({ ok: false, why: 'total' });
    expect(fileRoom([{ size: 15 * 1024 * 1024, inline: false }, { size: 9 * 1024 * 1024, inline: false }], 1024 * 1024)).toEqual({ ok: true });
    expect(fileRoom([{ size: TOTAL_MAX, inline: true }], FILE_MAX)).toEqual({ ok: true });
  });
  it('writes sizes in both languages', () => {
    expect(fileSize(512, 'en')).toBe('512 B');
    expect(fileSize(1536, 'en')).toBe('1.5 KB');
    expect(fileSize(5 * 1024 * 1024, 'en')).toBe('5 MB');
    expect(fileSize(2.5 * 1024 * 1024, 'ar')).toBe('2.5 MB');
  });
});

describe('the body', () => {
  it('shows the footer logo from the person\'s own footer and keeps the draft\'s cid when saving', () => {
    const data = 'data:image/png;base64,AAAA';
    const html = '<div data-marsa-footer="1"><img src="cid:marsa-footer-logo"></div>';
    expect(showLogo(html, data)).toContain(data);
    expect(keepLogoCid(showLogo(html, data), data)).toBe(html);
    expect(showLogo(html, null)).toBe(html);
  });
  it('loads no picture from the internet in the editor, but keeps the pictures inside the mail', () => {
    const out = editorHtml('<p>Hi</p><img src="https://tracker.test/p.gif" width="1" height="1"><img src="https://x.test/b.png" alt="Banner"><img src="cid:marsa-footer-logo"><img src="data:image/png;base64,AA==">', 'data:image/png;base64,ZZ');
    expect(out).not.toContain('tracker.test');
    expect(out).not.toContain('x.test');
    expect(out).toContain('<span>Banner</span>');
    expect(out).toContain('data:image/png;base64,ZZ');
    expect(out).toContain('data:image/png;base64,AA==');
  });
  it('a paste brings in plain text only, with its line breaks', () => {
    expect(pastedText('a <b>x</b> & "q"\r\nline two')).toBe('a &lt;b&gt;x&lt;/b&gt; &amp; &quot;q&quot;<br>line two');
    expect(pastedText('<script>alert(1)</script>')).not.toContain('<script');
  });
  it('a link is http, https or mailto only', () => {
    expect(safeLink('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(safeLink('example.com/x')).toBe('https://example.com/x');
    expect(safeLink('mailto:a@b.test')).toBe('mailto:a@b.test');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://x.test', 'a b', '', 'vbscript:x']) expect(safeLink(bad), bad).toBeNull();
  });
});

describe('what a refusal asks the screen to do', () => {
  it('groups the server codes', () => {
    expect(failureOf('read_only')).toBe('manage_needed');
    expect(failureOf('need_own_mailbox')).toBe('need_own_mailbox');
    expect(failureOf('rfq_mail')).toBe('rfq_mail');
    expect(failureOf('something_else')).toBe('other');
    expect(failureOf(null)).toBe('other');
  });
});

describe('nothing about a mail lands in the browser, and nothing sends by itself', () => {
  it('no compose file touches localStorage, sessionStorage, IndexedDB, cookies, the address bar or the console', () => {
    for (const f of COMPOSE_FILES) {
      const t = code(f);
      expect(/localStorage|sessionStorage|indexedDB|document\.cookie|caches\.|navigator\.storage|history\.(push|replace)State|console\./.test(t), f).toBe(false);
    }
  });
  it('nothing sends by itself: the plain editor sends from the Send button or Ctrl/Cmd+Enter (decision 59, a person pressing a key), both through the ONE send() with its checks; the RFQ editor has no shortcut', () => {
    const plain = code('components/features/inbox/ComposeEditor.tsx');
    expect(/ctrlKey|metaKey/.test(plain)).toBe(false);   // the keys are read in lib/compose-keys.ts (editorKey), never here
    expect([...plain.matchAll(/\/send`/g)]).toHaveLength(1);
    expect([...plain.matchAll(/void send\(\)/g)]).toHaveLength(2);
    expect(plain).toMatch(/editorKey\(e, false\) === 'send'\) \{ e\.preventDefault\(\); if \(mayPress\) void send\(\);/);
    expect(plain).toContain('data-testid="compose-send"');
    const rfq = code('components/features/inbox/RfqMailEditor.tsx');
    expect(/ctrlKey|metaKey/.test(rfq)).toBe(false);
    expect([...rfq.matchAll(/void send\(\)/g)]).toHaveLength(1);
    expect(rfq).toContain('/send`');
  });
  it('the compose body keeps its own direction (dir="auto") and the editors only paste plain text', () => {
    const plain = code('components/features/inbox/ComposeEditor.tsx');
    expect(plain).toMatch(/className="compose-body"[^>]*dir="auto"/);
    expect(plain).toContain("getData('text/plain')");
    expect(plain).not.toContain("getData('text/html')");
  });
  it('the compose path of the inbox answers to the server: the mode comes from the answer, never from the web', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    expect(view).toContain("a.mode === 'rfq'");
    expect(view).not.toContain("mode: 'plain'");
  });
});
