import { describe, expect, it } from 'vitest';
import { sanitizeInboxHtml } from '../src/inbox/sanitize.ts';
import { previewOf } from '../src/inbox/mime.ts';

const clean = (h: string, o: Parameters<typeof sanitizeInboxHtml>[1] = {}) => sanitizeInboxHtml(h, o);
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('the inbox HTML sanitiser: nothing active, nothing remote by default', () => {
  const payloads: Array<[string, string]> = [
    ['script tag', '<p>a</p><script>alert(1)</script>'],
    ['script in svg', '<svg><script>alert(1)</script></svg>'],
    ['onerror', '<img src="x" onerror="alert(1)">'],
    ['onclick', '<p onclick="alert(1)">x</p>'],
    ['javascript: link', '<a href="javascript:alert(1)">x</a>'],
    ['javascript: link, obfuscated', '<a href="  jAvA\nscript:alert(1)">x</a>'],
    ['data: link', '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>'],
    ['iframe', '<iframe src="https://evil.example"></iframe>'],
    ['object and embed', '<object data="x"></object><embed src="x">'],
    ['form', '<form action="https://evil.example"><input name=a></form>'],
    ['meta refresh', '<meta http-equiv="refresh" content="0;url=https://evil.example">'],
    ['base', '<base href="https://evil.example/">'],
    ['link stylesheet', '<link rel="stylesheet" href="https://evil.example/a.css">'],
    ['style block with import', '<style>@import url(https://evil.example/a.css); body{background:url(https://evil.example/t.gif)}</style><p>x</p>'],
    ['style attribute with url()', '<p style="background:url(https://evil.example/t.gif)">x</p>'],
    ['style attribute with expression', '<p style="width:expression(alert(1))">x</p>'],
    ['position fixed overlay', '<div style="position:fixed;top:0;left:0;width:100%;height:100%">pay here</div>'],
    ['svg image', '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+">'],
    ['srcset', '<img srcset="https://evil.example/a.gif 1x" src="">'],
    ['background attribute', '<table background="https://evil.example/t.gif"><tr><td>x</td></tr></table>'],
    ['vbscript', '<a href="vbscript:msgbox(1)">x</a>'],
    ['protocol-relative image', '<img src="//evil.example/t.gif">'],
    ['unclosed tag tricks', '<<script>script>alert(1)<</script>/script>'],
    ['entity-encoded javascript', '<a href="&#106;avascript:alert(1)">x</a>'],
  ];
  it.each(payloads)('%s leaves nothing that runs or calls out', (_name, html) => {
    const out = clean(html).html;
    expect(out).not.toMatch(/<script|<iframe|<object|<embed|<form|<meta|<base|<link|<style|javascript:|vbscript:|onerror|onclick|onload|expression\s*\(|url\s*\(|srcset|background=|position\s*:|evil\.example|svg\+xml|data:text/i);
  });

  it('links open in a new tab with no referrer and keep only safe schemes', () => {
    const out = clean('<a href="https://ok.example/a" target="_self" onclick="x()">a</a> <a href="mailto:a@b.test">m</a> <a href="tel:+974">t</a>').html;
    expect(out).toContain('href="https://ok.example/a"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noreferrer noopener"');
    expect(out).toContain('mailto:a@b.test');
    expect(out).not.toContain('onclick');
  });

  it('a remote picture is held back and counted; with "show images" an https picture comes through with no referrer, plain http never does', () => {
    const html = '<p>x</p><img src="https://tracker.example/p.gif" width="1" height="1"><img src="http://plain.example/p.gif">';
    const blocked = clean(html);
    expect(blocked.html).not.toContain('tracker.example');
    expect(blocked.html).not.toContain('plain.example');
    expect(blocked.remoteBlocked).toBe(2);
    const shown = clean(html, { showImages: true });
    expect(shown.html).toContain('https://tracker.example/p.gif');
    expect(shown.html).toContain('referrerpolicy="no-referrer"');
    expect(shown.html).not.toContain('plain.example');
  });

  it('a picture inside the mail (cid:) becomes the small data: image given for it; an unknown cid is dropped; a data: png stays', () => {
    const out = clean('<img src="cid:Logo1"><img src="cid:other"><img src="' + PIXEL + '">', { cid: new Map([['logo1', PIXEL]]) });
    expect(out.html.match(/<img/g)?.length).toBe(2);
    expect(out.remoteBlocked).toBe(0);
  });

  it('formatting survives: tables, lists, plain styles, right-to-left text', () => {
    const out = clean('<table><tr><td style="color:#c00;font-weight:bold">x</td></tr></table><ul><li>a</li></ul><div dir="rtl">مرحبا</div>').html;
    expect(out).toContain('<table>');
    expect(out).toContain('color:#c00');
    expect(out).toContain('dir="rtl"');
    expect(out).toContain('مرحبا');
  });
});

describe('the preview line', () => {
  it('is one short line: whitespace folded, quoted lines left out, cut at the limit', () => {
    expect(previewOf('Hello  there\n\n> quoted\n  and more')).toBe('Hello there and more');
    const long = previewOf('x'.repeat(500));
    expect(long.length).toBe(160);
    expect(long.endsWith('…')).toBe(true);
  });
});
