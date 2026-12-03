import { describe, expect, it } from 'vitest';
import { sanitizeMailHtml } from '../src/html-sanitize.ts';

/** MARSA-SEC-011: what a sender wrote is made safe on the server, before any browser sees it. */
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
describe('sanitizeMailHtml', () => {
  it('removes everything that can move or load the page', () => {
    const out = sanitizeMailHtml(`<html><head><meta http-equiv="refresh" content="0;url=https://evil.example/p.gif"><base href="https://evil.example/"><link rel="stylesheet" href="https://evil.example/c.css"><style>@import url(https://evil.example/x.css);body{position:fixed}</style></head>
      <body onload="alert(1)"><p onclick="x()" style="position:fixed;top:0;left:0;color:red;background:url(https://evil.example/t.gif)">Hi</p>
      <form action="https://evil.example"><input name=p></form><iframe src="https://evil.example"></iframe><object data="x"></object><embed src="x"><script>alert(1)</script>
      <a href="javascript:alert(1)">bad</a><a href="data:text/html;base64,AAAA">bad2</a><a href="//evil.example/x">bad3</a><a href=" javascript:alert(1)">bad4</a>
      <img src="https://evil.example/pixel.gif"><img src="cid:logo"><img src="data:image/svg+xml;base64,PHN2Zz4="><svg onload="x()"><script>1</script></svg></body></html>`);
    for (const bad of ['<meta', 'refresh', '<base', '<link', '<style', '@import', 'position', 'url(', '<form', '<input', '<iframe', '<object', '<embed', '<script', 'onload', 'onclick', 'javascript:', 'data:text', '//evil', 'evil.example/pixel', 'cid:', 'svg', '<svg']) expect(out.toLowerCase(), bad).not.toContain(bad);
    expect(out).toContain('Hi'); expect(out).toContain('color:red');
  });
  it('keeps ordinary mail: text, tables, lists, bold, colours, a data picture, and links that open safely', () => {
    const out = sanitizeMailHtml(`<div><h2>Quotation</h2><p><b>Total</b> <i>USD 2,900</i></p><table border="1"><tr><td colspan="2" style="color:#336699;text-align:right">A</td></tr></table><ul><li>one</li></ul><img src="${PNG}" alt="logo"><a href="https://carrier.example/q?id=1" onclick="x()">open</a> <a href="mailto:a@b.test">mail</a></div>`);
    expect(out).toContain('<b>Total</b>'); expect(out).toContain('<table'); expect(out).toContain('colspan="2"'); expect(out).toContain('color:#336699'); expect(out).toContain(`src="${PNG}"`);
    expect(out).toContain('href="https://carrier.example/q?id=1"'); expect(out).toContain('target="_blank"'); expect(out).toContain('rel="noreferrer noopener"'); expect(out).toContain('mailto:a@b.test'); expect(out).not.toContain('onclick');
  });
  it('is the same when run again (nothing sneaks in on a second pass)', () => { const a = sanitizeMailHtml('<p style="color:red">x</p><meta http-equiv=refresh content="0;url=//e">'); expect(sanitizeMailHtml(a)).toBe(a); });
});
