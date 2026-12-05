// The footer's own HTML cleaner (step 3c part 2, decision 36): a footer a person pastes or uploads comes from their old mail program, so everything that runs, loads from the web or follows a reader is
// taken out and the person is told what went. Many payloads, and the logo checks (bytes, never the name).
import { describe, expect, it } from 'vitest';
import { cleanFooterHtml, cleanLink, FooterHtmlTooBig, inspectLogo, LogoError, LOGO_CID, reportTotal } from '../src/footer-html.ts';
import { dataUrl, jpeg, png } from './footer-fixtures.ts';

const clean = (h: string) => cleanFooterHtml(h);
const NO = (h: string) => expect(h.toLowerCase());

describe('the footer cleaner removes what runs or loads', () => {
  it('scripts, event handlers, forms, frames, meta, base, link and style blocks are gone, and counted', () => {
    const r = clean(`<meta charset="x"><base href="http://evil.test/"><link rel="stylesheet" href="http://evil.test/a.css"><style>@import url(http://evil.test/x.css); p{background:url(http://t.test/p)}</style>
      <script>alert(1)</script><p onclick="steal()" onmouseover="x()">Sara <b>Coordinator</b></p><form action="http://evil.test"><input name="a"><button>go</button></form>
      <iframe src="http://evil.test"></iframe><object data="x"></object><embed src="x">`);
    NO(r.html).not.toMatch(/<script|onclick|onmouseover|<form|<input|<iframe|<object|<embed|<meta|<base|<link|<style|@import|url\(/);
    expect(r.html).toContain('Sara');
    expect(r.report).toMatchObject({ scripts: 1, forms: 1, frames: 3, headTags: 3, styleBlocks: 1 });
    expect(r.report.eventHandlers).toBeGreaterThanOrEqual(1);
    expect(reportTotal(r.report)).toBeGreaterThan(5);
  });

  it.each([
    ['javascript:alert(1)'], ['JaVaScRiPt:alert(1)'], ['  javascript:alert(1)'], ['java\nscript:alert(1)'], ['vbscript:x'], ['data:text/html;base64,PHNjcmlwdD4='], ['file:///etc/passwd'], ['ftp://x.test/a'], ['//evil.test/x'], ['/relative/path'],
  ])('a link to %j is not kept as a link', (href) => {
    const r = clean(`<p><a href="${href}">Our site</a></p>`);
    expect(r.html).not.toMatch(/href=/i);
    expect(r.html).toContain('Our site');
    expect(r.report.unsafeLinks).toBe(1);
  });

  it('style attributes keep plain formatting only (no url(), expression, position, @import)', () => {
    const r = clean(`<p style="color:#123456;background:url(http://t.test/x);position:fixed;width:expression(alert(1));font-weight:bold">x</p><div style="@import 'a'">y</div>`);
    expect(r.html).toMatch(/color:#123456/);
    expect(r.html).toMatch(/font-weight:bold/);
    NO(r.html).not.toMatch(/url\(|position|expression|@import/);
  });

  it('html entities and comments carry nothing through (conditional comments, hidden scripts)', () => {
    const r = clean(`<!--[if mso]><script>bad()</script><![endif]--><p>a &lt;script&gt;x&lt;/script&gt; b</p><!-- <img src="http://t.test/p.gif"> -->`);
    expect(r.html).not.toMatch(/<script/);
    expect(r.html).not.toMatch(/t\.test/);
  });
});

describe('no picture comes from the web: logos travel inside the mail', () => {
  it.each([
    ['https://cdn.example.com/logo.png'], ['http://cdn.example.com/logo.png'], ['//cdn.example.com/logo.png'], ['cid:other-picture'], ['ftp://x.test/a.png'], ['logo.png'],
  ])('<img src=%j> is removed and counted as a remote picture', (src) => {
    const r = clean(`<p>Hi</p><img src="${src}" width="200" height="50" alt="logo">`);
    expect(r.html).not.toMatch(/<img/i);
    expect(r.report.remotePictures + r.report.trackingPixels + r.report.picturesRefused).toBeGreaterThanOrEqual(1);
    expect(r.logo).toBeNull();
  });

  it('a tracking pixel (1x1, or from a tracker host) is removed and counted on its own', () => {
    const r = clean(`<img src="https://t.test/p.gif" width="1" height="1"><img src="https://u12.ct.sendgrid.net/wf/open?x=1"><img src="http://x.test/a.png" width="2" height="2"><img src="https://cdn.example.com/banner.png">`);
    expect(r.html).not.toMatch(/<img/i);
    expect(r.report.trackingPixels).toBe(3);
    expect(r.report.remotePictures).toBe(1);
  });

  it('a data: PNG within the caps is lifted out as the logo and the HTML refers to it as cid:marsa-footer-logo', () => {
    const p = png(300, 80);
    const r = clean(`<table><tr><td><img src="${dataUrl('image/png', p)}" alt="Acme" width="999"></td><td>Sara</td></tr></table>`);
    expect(r.html).toContain(`src="cid:${LOGO_CID}"`);
    expect(r.html).not.toContain('data:');
    expect(r.report.logoTaken).toBe(true);
    expect(r.logo?.info).toMatchObject({ type: 'image/png', width: 300, height: 80 });
    expect(Buffer.from(r.logo!.bytes).equals(Buffer.from(p))).toBe(true);
  });

  it('a JPEG data picture too; a second picture, an SVG, a GIF, a WebP, one over the caps or one that is not a picture are refused', () => {
    const r = clean(`<img src="${dataUrl('image/jpeg', jpeg(100, 40))}"><img src="${dataUrl('image/png', png(10, 10))}">`);
    expect(r.logo?.info.type).toBe('image/jpeg');
    expect(r.report.picturesRefused).toBe(1);   // the second one
    for (const bad of [
      `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>').toString('base64')}`,
      `data:image/gif;base64,${Buffer.from('GIF89a......').toString('base64')}`,
      `data:image/webp;base64,${Buffer.from('RIFF....WEBP').toString('base64')}`,
      dataUrl('image/png', png(900, 300)),             // too many pixels
      dataUrl('image/png', png(10, 10, 160_000)),      // over 150 KB
      `data:image/png;base64,${Buffer.from('this is not a png at all').toString('base64')}`,
      dataUrl('image/png', jpeg(5, 5)).replace('image/png', 'image/png'),   // a JPEG body declared as png: the bytes decide, and it IS a jpeg: allowed (below)
    ].slice(0, 6)) {
      const x = clean(`<img src="${bad}">`);
      expect(x.logo, bad.slice(0, 40)).toBeNull();
      expect(x.html).not.toMatch(/<img/i);
      expect(x.report.picturesRefused).toBe(1);
    }
    // the bytes decide, not the declared type: a JPEG declared as png is accepted as a JPEG
    expect(clean(`<img src="${dataUrl('image/png', jpeg(5, 5))}">`).logo?.info.type).toBe('image/jpeg');
  });

  it('a tiny data picture (1x1) is a tracking pixel, not a logo', () => {
    const r = clean(`<img src="${dataUrl('image/png', png(1, 1))}" width="1" height="1">`);
    expect(r.logo).toBeNull();
    expect(r.report.trackingPixels).toBe(1);
  });

  it('the logo reference of an already cleaned footer survives a second cleaning', () => {
    const once = clean(`<img src="${dataUrl('image/png', png(50, 20))}"><p>Sara</p>`);
    const twice = clean(once.html);
    expect(twice.html).toContain(`cid:${LOGO_CID}`);
  });
});

describe('links: tracking is taken out, plain links stay', () => {
  it('cleanLink: tracking parameters are removed from the real address', () => {
    expect(cleanLink('https://www.acme.test/about?utm_source=mail&utm_medium=sig&id=7&fbclid=abc&gclid=1&mc_eid=2&_hsenc=3')).toEqual({ kind: 'cleaned', href: 'https://www.acme.test/about?id=7' });
    expect(cleanLink('https://www.acme.test/about?id=7')).toEqual({ kind: 'ok', href: 'https://www.acme.test/about?id=7' });
    expect(cleanLink('mailto:sara@acme.test')).toEqual({ kind: 'ok', href: 'mailto:sara@acme.test' });
    expect(cleanLink('tel:+97444000000')).toEqual({ kind: 'ok', href: 'tel:+97444000000' });
  });
  it('cleanLink: a redirect or tracker host becomes its real target when the target can be read, else the link is dropped', () => {
    expect(cleanLink('https://www.google.com/url?q=https%3A%2F%2Fwww.acme.test%2Fabout%3Futm_source%3Dx&sa=D')).toEqual({ kind: 'cleaned', href: 'https://www.acme.test/about' });
    expect(cleanLink('https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Facme.test%2Fx&data=05')).toEqual({ kind: 'cleaned', href: 'https://acme.test/x' });
    expect(cleanLink('https://acme.us12.list-manage.com/track/click?u=1&id=2&e=3')).toEqual({ kind: 'dropped' });
    expect(cleanLink('https://bit.ly/3abc')).toEqual({ kind: 'dropped' });
    expect(cleanLink('https://l.facebook.com/l.php?u=https%3A%2F%2Facme.test%2F')).toEqual({ kind: 'cleaned', href: 'https://acme.test/' });
    // a real company on its own host is never treated as a tracker
    expect(cleanLink('https://www.mailchimp-lookalike.test/a')).toEqual({ kind: 'ok', href: 'https://www.mailchimp-lookalike.test/a' });
  });
  it('in the HTML: cleaned links keep their words, dropped links become plain text, every kept link opens safely', () => {
    const r = clean(`<p><a href="https://acme.test/?utm_campaign=x">Website</a> | <a href="https://bit.ly/3abc">Short</a> | <a href="mailto:s@acme.test">Mail</a></p>`);
    expect(r.html).toContain('href="https://acme.test/"');
    expect(r.html).toContain('Short');
    expect(r.html).not.toContain('bit.ly');
    expect(r.html).toMatch(/rel="noreferrer noopener"/);
    expect(r.html).toMatch(/target="_blank"/);
    expect(r.report).toMatchObject({ trackingLinksCleaned: 1, trackingLinksDropped: 1 });
  });
  it('the text rendition shows "words (address)" so a text-only mail loses nothing', () => {
    const r = clean(`<p>Sara, Coordinator<br><a href="https://acme.test/">Acme</a> <a href="mailto:s@acme.test">s@acme.test</a></p>`);
    expect(r.text).toContain('Sara, Coordinator');
    expect(r.text).toContain('Acme (https://acme.test/)');
    expect(r.text).toContain('s@acme.test');
    expect(r.text).not.toMatch(/<|>/);
  });
});

describe('the size cap and the plain case', () => {
  it('a footer over 20 KB once cleaned is refused', () => {
    expect(() => clean(`<p>${'a'.repeat(21_000)}</p>`)).toThrow(FooterHtmlTooBig);
    expect(() => clean(`<p>${'a'.repeat(19_000)}</p>`)).not.toThrow();
  });
  it('a clean footer comes back as it was, with an empty report; Arabic text is kept', () => {
    const r = clean('<p dir="rtl">سارة، منسقة الشحن<br>شركة الخليج</p>');
    expect(r.html).toContain('سارة');
    expect(reportTotal(r.report)).toBe(0);
    expect(r.text).toContain('شركة الخليج');
  });
});

describe('the logo checks read the bytes, never the name', () => {
  const code = (b: Uint8Array) => { try { inspectLogo(b); return 'ok'; } catch (e) { return (e as LogoError).code; } };
  it('PNG and JPEG within 150 KB and 600 x 200 are accepted', () => {
    expect(inspectLogo(png(600, 200))).toMatchObject({ type: 'image/png', width: 600, height: 200 });
    expect(inspectLogo(jpeg(300, 100))).toMatchObject({ type: 'image/jpeg', width: 300, height: 100 });
  });
  it('everything else is refused: SVG, GIF, WebP, BMP, PDF, text, empty; too big in bytes or in pixels', () => {
    const t = (s: string | Buffer) => new Uint8Array(Buffer.from(s));
    expect(code(t('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('type');
    expect(code(t('GIF89a\x01\x00\x01\x00'))).toBe('type');
    expect(code(t('RIFF\0\0\0\0WEBPVP8 '))).toBe('type');
    expect(code(t('BM......'))).toBe('type');
    expect(code(t('%PDF-1.7 ....'))).toBe('type');
    expect(code(new Uint8Array())).toBe('empty');
    expect(code(png(601, 100))).toBe('too_large_pixels');
    expect(code(png(100, 201))).toBe('too_large_pixels');
    expect(code(png(10, 10, 160_000))).toBe('too_big');
    expect(code(png(10, 10, 140_000))).toBe('ok');
  });
});

// THE "-- " SEPARATOR SURVIVES AUTOSAVE (owner's answer 13): creation and every autosave make the plain-text part from the same `footerTextBlock`.
import { bodyParts, plainTextOf } from '../src/compose/build.ts';
import { footerTextBlock, insertFooter } from '../src/compose/footer.ts';
describe('the plain-text part of a draft with a footer', () => {
  const f = { html: '<div data-marsa-footer="1"><hr><div dir="auto">Sara Khan</div><div dir="auto">Acme Freight</div></div>', text: 'Sara Khan\nAcme Freight' };
  it('creation and autosave give the same separator and lines', () => {
    const made = insertFooter({ text: '', html: '<div><br></div>', inline: [] }, f, [], 'before_quote');
    expect(made.text).toContain(footerTextBlock('Sara Khan\nAcme Freight'));
    const saved = bodyParts({ html: `<div>Dear Omar,</div><div>Thanks.</div>${f.html}` });
    expect(saved.text).toBe('Dear Omar,\nThanks.\n\n-- \nSara Khan\nAcme Freight');
    expect(saved.text).toContain('-- \n');   // two hyphens and a SPACE
  });
  it('a quoted original below the footer stays below it, and a draft without a footer is as before', () => {
    expect(plainTextOf(`<div><br></div>${f.html}<blockquote>On Monday Omar wrote: hello</blockquote>`)).toMatch(/^\s*-- \nSara Khan\nAcme Freight\n\nOn Monday Omar wrote: hello/);
    expect(plainTextOf('<div>Just words</div>')).toBe('Just words');
  });
});
