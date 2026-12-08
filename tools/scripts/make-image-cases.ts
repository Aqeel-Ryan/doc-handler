// Builds the SYNTHETIC test images for the image reader into fixtures/image-cases/files/ and writes fixtures/image-cases/index.ts.
//   pnpm exec tsx tools/scripts/make-image-cases.ts
// Every page is HTML rendered by Chrome, then DEGRADED by a small pure-JS canvas pipeline (seeded: the same run gives the same pixels) that runs inside the page.
// No model is called, no network is used, no .env is read. Needs Chrome (PDF_CHROME_PATH or the usual Mac / Linux places).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { ImageCase, ImageLane, ImageTruth } from '../../fixtures/image-cases/types.ts';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = path.join(ROOT, 'fixtures/image-cases/files');
const MAX_BYTES = 560 * 1024;
const requireFrom = createRequire(path.join(ROOT, 'packages/quoting/package.json'));
// playwright-core lives under packages/quoting (not a dependency of this package): loose types are enough for a generator script
 
type Browser = any;
 
type Page = any;
 
const { chromium } = requireFrom('playwright-core') as any;

const CHROME = [process.env.PDF_CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((p): p is string => !!p && fs.existsSync(p));

// ---------------------------------------------------------------- the degrade pipeline (plain JS, runs in the page)
const PIPE = String.raw`async (src, spec) => {
  const img = new Image(); img.src = src; await img.decode();
  const mk = (w, h) => { const n = document.createElement('canvas'); n.width = w; n.height = h; return n; };
  let c = mk(img.naturalWidth, img.naturalHeight), x;
  const set = (n) => { c = n; x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; };
  set(c); x.drawImage(img, 0, 0);
  let seed = spec.seed >>> 0;
  const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.732;
  const cl = (v) => v < 0 ? 0 : v > 255 ? 255 : v;
  const each = (fn) => { const d = x.getImageData(0, 0, c.width, c.height); const p = d.data; const W = c.width; for (let i = 0, k = 0; i < p.length; i += 4, k++) fn(p, i, k % W, (k / W) | 0, W); x.putImageData(d, 0, 0); };
  for (const s of spec.steps) {
    const W = c.width, H = c.height;
    if (s.op === 'resize') { const w = s.w, h = Math.round(H * w / W); const n = mk(w, h); const nx = n.getContext('2d'); nx.imageSmoothingQuality = 'high'; nx.drawImage(c, 0, 0, w, h); set(n); }
    else if (s.op === 'lowres') { const w = Math.round(W / s.f), h = Math.round(H / s.f); const a = mk(w, h); const ax = a.getContext('2d'); ax.imageSmoothingQuality = 'high'; ax.drawImage(c, 0, 0, w, h); const n = mk(W, H); const nx = n.getContext('2d'); nx.imageSmoothingEnabled = !s.pixelated; nx.drawImage(a, 0, 0, W, H); set(n); }
    else if (s.op === 'blur') { const n = mk(W, H); const nx = n.getContext('2d'); nx.fillStyle = s.bg || '#fff'; nx.fillRect(0, 0, W, H); nx.filter = 'blur(' + s.r + 'px)'; nx.drawImage(c, 0, 0); set(n); }
    else if (s.op === 'gray') each((p, i) => { const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = p[i + 1] = p[i + 2] = g; });
    else if (s.op === 'contrast') each((p, i) => { for (let k = 0; k < 3; k++) p[i + k] = cl((p[i + k] - 128) * s.c + 128 + (s.b || 0)); });
    else if (s.op === 'tint') each((p, i) => { p[i] = cl(p[i] * s.rgb[0]); p[i + 1] = cl(p[i + 1] * s.rgb[1]); p[i + 2] = cl(p[i + 2] * s.rgb[2]); });
    else if (s.op === 'light') { const a = s.deg * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a); const L = Math.abs(W * dx) + Math.abs(H * dy);
      each((p, i, px, py) => { const t = ((px - W / 2) * dx + (py - H / 2) * dy) / L + 0.5; const f = s.f0 + (s.f1 - s.f0) * t; p[i] = cl(p[i] * f); p[i + 1] = cl(p[i + 1] * f); p[i + 2] = cl(p[i + 2] * f); }); }
    else if (s.op === 'vignette') each((p, i, px, py) => { const dx = (px - W / 2) / (W / 2), dy = (py - H / 2) / (H / 2); const f = 1 - s.k * Math.min(1, (dx * dx + dy * dy) / 2); p[i] = cl(p[i] * f); p[i + 1] = cl(p[i + 1] * f); p[i + 2] = cl(p[i + 2] * f); });
    else if (s.op === 'blob') { const a = s.rot * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), cx = s.cx * W, cy = s.cy * H, rx = s.rx * W, ry = s.ry * W;
      each((p, i, px, py) => { const u = ((px - cx) * ca + (py - cy) * sa) / rx, v = (-(px - cx) * sa + (py - cy) * ca) / ry; const d = Math.sqrt(u * u + v * v); if (d < 1) { const t = 1 - d; const f = 1 - s.k * t * t * (3 - 2 * t); p[i] = cl(p[i] * f); p[i + 1] = cl(p[i + 1] * f); p[i + 2] = cl(p[i + 2] * f); } }); }
    else if (s.op === 'edge') each((p, i, px) => { const d = s.side === 'left' ? px : W - 1 - px; if (d < s.w) { const t = 1 - d / s.w; const f = 1 - s.k * t * t; p[i] = cl(p[i] * f); p[i + 1] = cl(p[i + 1] * f); p[i + 2] = cl(p[i + 2] * f); } });
    else if (s.op === 'noise') each((p, i) => { const n = gauss() * s.amt; if (s.mono) { p[i] = cl(p[i] + n); p[i + 1] = cl(p[i + 1] + n); p[i + 2] = cl(p[i + 2] + n); } else { p[i] = cl(p[i] + n + gauss() * s.amt * 0.4); p[i + 1] = cl(p[i + 1] + n + gauss() * s.amt * 0.4); p[i + 2] = cl(p[i + 2] + n + gauss() * s.amt * 0.4); } });
    else if (s.op === 'speckle') { for (let k = 0; k < s.n; k++) { const px = rnd() * W, py = rnd() * H, r = 0.6 + rnd() * (s.rmax - 0.6), light = rnd() < (s.light || 0); x.fillStyle = light ? 'rgba(255,255,255,' + (0.5 + rnd() * 0.5) + ')' : 'rgba(' + [20, 20, 20].join(',') + ',' + (0.4 + rnd() * 0.6) + ')'; x.beginPath(); x.arc(px, py, r, 0, 6.2832); x.fill(); } }
    else if (s.op === 'jitter') { const d = x.getImageData(0, 0, W, H); const o = new Uint8ClampedArray(d.data); let sh = 0; for (let y = 0; y < H; y++) { if (rnd() < s.p) sh = Math.round(gauss() * s.max); if (rnd() < 0.2) sh = 0; if (sh) for (let px = 0; px < W; px++) { const sx = Math.min(W - 1, Math.max(0, px - sh)); for (let k = 0; k < 4; k++) d.data[(y * W + px) * 4 + k] = o[(y * W + sx) * 4 + k]; } } x.putImageData(d, 0, 0); }
    else if (s.op === 'bands') each((p, i, px, py) => { const f = 1 - s.k * (0.5 + 0.5 * Math.sin(py * s.freq)) * (py % 7 < 2 ? 1 : 0.3); p[i] = cl(p[i] * f); p[i + 1] = cl(p[i + 1] * f); p[i + 2] = cl(p[i + 2] * f); });
    else if (s.op === 'quant') each((p, i) => { const q = 255 / (s.levels - 1); for (let k = 0; k < 3; k++) p[i + k] = Math.round(p[i + k] / q) * q; });
    else if (s.op === 'perspective') {
      const out = mk(s.w, s.h), ox = out.getContext('2d', { willReadFrequently: true }); const sd = x.getImageData(0, 0, W, H).data; const od = ox.createImageData(s.w, s.h), o = od.data;
      const D = s.corners, S = [[0, 0], [W, 0], [W, H], [0, H]]; const A = [], B = [];
      for (let i = 0; i < 4; i++) { const X = D[i][0], Y = D[i][1], u = S[i][0], v = S[i][1]; A.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y, u]); A.push([0, 0, 0, X, Y, 1, -v * X, -v * Y, v]); }
      for (let i = 0; i < 8; i++) { let m = i; for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r; [A[i], A[m]] = [A[m], A[i]]; for (let r = 0; r < 8; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let k = i; k < 9; k++) A[r][k] -= f * A[i][k]; } }
      const h = A.map((r, i) => r[8] / r[i]);
      for (let py = 0; py < s.h; py++) for (let px = 0; px < s.w; px++) {
        const w = h[6] * px + h[7] * py + 1, u = (h[0] * px + h[1] * py + h[2]) / w, v = (h[3] * px + h[4] * py + h[5]) / w; const q = (py * s.w + px) * 4;
        const tx = s.tex * gauss(); let br = s.bg[0] + tx, bgc = s.bg[1] + tx, bb = s.bg[2] + tx;
        const a = Math.max(0, Math.min(1, u + 0.5, v + 0.5, W - 0.5 - u, H - 0.5 - v));
        if (a <= 0) { o[q] = br; o[q + 1] = bgc; o[q + 2] = bb; o[q + 3] = 255; continue; }
        const ix = Math.min(W - 2, Math.max(0, Math.floor(u))), iy = Math.min(H - 2, Math.max(0, Math.floor(v))), fx = Math.min(1, Math.max(0, u - ix)), fy = Math.min(1, Math.max(0, v - iy));
        for (let k = 0; k < 3; k++) { const p00 = sd[(iy * W + ix) * 4 + k], p10 = sd[(iy * W + ix + 1) * 4 + k], p01 = sd[((iy + 1) * W + ix) * 4 + k], p11 = sd[((iy + 1) * W + ix + 1) * 4 + k]; const val = p00 * (1 - fx) * (1 - fy) + p10 * fx * (1 - fy) + p01 * (1 - fx) * fy + p11 * fx * fy; const bgv = k === 0 ? br : k === 1 ? bgc : bb; o[q + k] = val * a + bgv * (1 - a); }
        o[q + 3] = 255;
      }
      ox.putImageData(od, 0, 0); set(out);
    }
  }
  let url;
  if (spec.fmt === 'jpeg') { let q = spec.q; do { url = c.toDataURL('image/jpeg', q); q -= 0.04; } while (url.length * 0.75 > spec.max && q > 0.25); }
  else { url = c.toDataURL('image/png'); let w = c.width; while (url.length * 0.75 > spec.max && w > 400) { w = Math.round(w * 0.92); const n = mk(w, Math.round(c.height * 0.92)); const nx = n.getContext('2d'); nx.imageSmoothingQuality = 'high'; nx.drawImage(c, 0, 0, n.width, n.height); set(n); url = c.toDataURL('image/png'); } }
  return url.split(',')[1];
}`;

type Step = Record<string, unknown> & { op: string };
interface Browserish { browser: Browser; pipe: Page }
let B: Browserish;

async function shot(html: string, w: number, h: number, scale: number): Promise<string> {
  const ctx = await B.browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate('document.fonts.ready.then(() => true)');
  const buf = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: w, height: h } });
  await ctx.close();
  return `data:image/png;base64,${buf.toString('base64')}`;
}
async function degrade(src: string, steps: Step[], fmt: 'jpeg' | 'png', seed: number, q = 0.78): Promise<Buffer> {
  const spec = { steps, fmt, q, seed, max: MAX_BYTES };
  const b64 = (await B.pipe.evaluate(`(${PIPE})(${JSON.stringify(src)}, ${JSON.stringify(spec)})`)) as string;
  return Buffer.from(b64, 'base64');
}

// ---------------------------------------------------------------- shared HTML
const FONT_DIR = path.join(ROOT, 'packages/quoting/assets/fonts');
const b64f = (f: string) => fs.readFileSync(path.join(FONT_DIR, f)).toString('base64');
const AR_RANGE = 'unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFF, U+060C, U+061B, U+061F, U+0640;';
const FONT_CSS = `@font-face{font-family:'ArNaskh';font-weight:400;src:url(data:font/ttf;base64,${b64f('NotoNaskhArabic-Regular.ttf')});${AR_RANGE}}
@font-face{font-family:'ArNaskh';font-weight:700;src:url(data:font/ttf;base64,${b64f('NotoNaskhArabic-Bold.ttf')});${AR_RANGE}}`;
const SANS = `'ArNaskh','Helvetica Neue',Helvetica,Arial,sans-serif`;
const BASE = `*{box-sizing:border-box;margin:0;padding:0}body{font-family:${SANS};color:#1d2330;-webkit-font-smoothing:antialiased}`;
const page = (css: string, body: string, dir: 'ltr' | 'rtl' = 'ltr') => `<!doctype html><html dir="${dir}"><head><meta charset="utf-8"><style>${FONT_CSS}${BASE}${css}</style></head><body>${body}</body></html>`;
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toAr = (s: string) => s.replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]!).replace(/,/g, '٬').replace(/\./g, '٫');
const PAPER_W = 900, PAPER_H = 1273;

interface SheetOpts { ar?: boolean; brand: string; sub: string; color: string; contact: string[]; title: string; sub2?: string; head: string[]; rows: string[][]; validity?: string; notes: string[]; signoff: string; mono?: boolean }
function emblem(color: string): string { return `<svg width="54" height="54" viewBox="0 0 54 54"><circle cx="27" cy="27" r="25" fill="${color}"/><path d="M6 31c7-8 14 8 21 0s14 8 21 0" stroke="#fff" stroke-width="4" fill="none"/><path d="M6 22c7-8 14 8 21 0s14 8 21 0" stroke="#ffffff88" stroke-width="3" fill="none"/></svg>`; }
function sheet(o: SheetOpts): string {
  const th = o.head.map((h) => `<th>${h}</th>`).join('');
  const tr = o.rows.map((r, i) => `<tr class="${i % 2 ? 'z' : ''}">${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  const css = `body{width:${PAPER_W}px;height:${PAPER_H}px;background:#fcfbf7;padding:48px 52px;position:relative;${o.mono ? "font-family:'Courier New',monospace;" : ''}}
  .hd{display:flex;align-items:center;gap:16px;border-bottom:4px solid ${o.color};padding-bottom:14px}.hd .n{font-size:30px;font-weight:700;color:${o.color};letter-spacing:.3px}.hd .s{font-size:13px;color:#667}.hd .c{margin-inline-start:auto;font-size:12px;line-height:1.55;color:#445;text-align:${o.ar ? 'left' : 'right'}}
  h1{font-size:25px;margin:26px 0 4px}.sub{font-size:14px;color:#556;margin-bottom:18px}table{width:100%;border-collapse:collapse;font-size:15px}th{background:${o.color};color:#fff;padding:10px 8px;font-weight:600;font-size:13.5px;border:1px solid ${o.color}}
  td{padding:11px 8px;border:1px solid #c9ced6;text-align:center}tr.z td{background:#f2f4f7}td:first-child,td:nth-child(2){text-align:${o.ar ? 'right' : 'left'};font-weight:600}
  .val{margin:20px 0 6px;padding:10px 14px;border:2px solid ${o.color};font-weight:700;font-size:16px;color:${o.color};display:inline-block}ul{margin:14px 0 0 ${o.ar ? '0' : '22px'};padding-inline-start:${o.ar ? '22px' : '0'};font-size:13.5px;line-height:1.7;color:#334}
  .so{position:absolute;bottom:48px;inset-inline-start:52px;font-size:13px;color:#445;line-height:1.6}`;
  return page(css, `<div class="hd">${emblem(o.color)}<div><div class="n">${o.brand}</div><div class="s">${o.sub}</div></div><div class="c">${o.contact.join('<br>')}</div></div>
  <h1>${o.title}</h1><div class="sub">${o.sub2 ?? ''}</div><table><tr>${th}</tr>${tr}</table>${o.validity ? `<div class="val">${o.validity}</div>` : ''}<ul>${o.notes.map((n) => `<li>${n}</li>`).join('')}</ul><div class="so">${o.signoff}</div>`, o.ar ? 'rtl' : 'ltr');
}
const EN_HEAD = ['Origin', 'Destination', '20GP', '40GP', '40HC', 'Dest. THC<br>(20 / 40)', 'Transit<br>(days)', 'Remarks'];
const GENERAL = ['Rates are in USD per container and exclude origin local charges unless stated.', 'Bookings are accepted on the basis of our standard trading conditions.', 'Demurrage and detention follow the carrier tariff at the time of discharge.', 'Rates are confidential and for the addressee only.'];

// ---------------------------------------------------------------- chat / mail / form pages
const STATUS = `<div class="sb"><b>9:41</b><span><svg width="18" height="12"><rect x="0" y="8" width="3" height="4" fill="#fff"/><rect x="5" y="5" width="3" height="7" fill="#fff"/><rect x="10" y="2" width="3" height="10" fill="#fff"/><rect x="15" y="0" width="3" height="12" fill="#fff"/></svg> <svg width="16" height="12"><path d="M8 11 1 4a10 10 0 0 1 14 0z" fill="#fff"/></svg> <svg width="26" height="12"><rect x=".5" y=".5" width="22" height="11" rx="3" fill="none" stroke="#fff"/><rect x="2" y="2" width="15" height="8" rx="1.5" fill="#fff"/><rect x="23.5" y="4" width="2" height="4" fill="#fff"/></svg></span></div>`;
interface Msg { me?: boolean; text?: string; time: string; voice?: string }
const wave = (n: number) => Array.from({ length: 30 }, (_, i) => `<i style="height:${4 + ((i * 7 + n * 5) % 14)}px"></i>`).join('');
function chat(o: { ar?: boolean; name: string; sub: string; day: string; msgs: Msg[]; initials: string }): string {
  const css = `body{width:390px;height:844px;background:#efe9df;position:relative;overflow:hidden}
  .top{background:#0c5f52;color:#fff;height:100px;padding-top:0}.sb{display:flex;justify-content:space-between;padding:13px 24px 0;font-size:15px}.sb span{display:flex;gap:6px;align-items:center}
  .bar{display:flex;align-items:center;gap:10px;padding:14px 12px 0}.av{width:38px;height:38px;border-radius:50%;background:#9fb8b3;display:flex;align-items:center;justify-content:center;font-weight:700;color:#264}.nm{font-size:17px;font-weight:600}.st{font-size:12px;opacity:.8}
  .chat{padding:14px 10px;display:flex;flex-direction:column;gap:6px}.day{align-self:center;background:#e1f2fb;color:#54656f;font-size:12px;padding:5px 10px;border-radius:8px;margin-bottom:6px}
  .m{max-width:78%;padding:6px 9px 4px;border-radius:9px;font-size:15.5px;line-height:1.35;position:relative;box-shadow:0 1px 1px #0002;background:#fff;align-self:flex-start;white-space:pre-wrap}.m.me{background:#d9fdd3;align-self:flex-end}
  .t{font-size:11px;color:#667781;text-align:end;margin-top:2px}.ck{color:#53bdeb;margin-inline-start:3px}
  .vn{display:flex;align-items:center;gap:8px;width:230px;padding:2px 0}.vn .pl{width:0;height:0;border-left:14px solid #667781;border-top:9px solid transparent;border-bottom:9px solid transparent}.vn .w{display:flex;align-items:center;gap:2px;flex:1}.vn .w i{display:block;width:3px;background:#8696a0;border-radius:2px}.vn small{font-size:11px;color:#667781}
  .inp{position:absolute;bottom:0;left:0;right:0;height:78px;background:#efe9df;padding:10px 10px}.inp div{background:#fff;border-radius:24px;height:44px;width:310px;color:#8696a0;display:flex;align-items:center;padding:0 16px;font-size:15px}.inp b{position:absolute;right:10px;top:10px;width:44px;height:44px;border-radius:50%;background:#0c5f52}`;
  const msgs = o.msgs.map((m) => `<div class="m ${m.me ? 'me' : ''}">${m.voice ? `<div class="vn"><span class="pl"></span><span class="w">${wave(m.voice.length)}</span></div><small style="font-size:11px;color:#667781">${m.voice}</small>` : (m.text ?? '')}<div class="t">${m.time}${m.me ? '<span class="ck">&#10003;&#10003;</span>' : ''}</div></div>`).join('');
  return page(css, `<div class="top">${STATUS}<div class="bar"><span>&#8592;</span><div class="av">${o.initials}</div><div><div class="nm">${o.name}</div><div class="st">${o.sub}</div></div></div></div><div class="chat"><div class="day">${o.day}</div>${msgs}</div><div class="inp"><div>${o.ar ? 'اكتب رسالة' : 'Message'}</div><b></b></div>`, o.ar ? 'rtl' : 'ltr');
}
function email(o: { subject: string; from: string; addr: string; date: string; body: string; ini: string }): string {
  const css = `body{width:1000px;height:640px;background:#f6f8fc;font-family:Roboto,'Helvetica Neue',Arial,sans-serif}.tb{height:64px;background:#eaf1fb;display:flex;align-items:center;padding:0 24px;gap:18px}.sr{background:#fff;border-radius:24px;height:44px;width:560px;padding:0 20px;display:flex;align-items:center;color:#5f6368;font-size:15px;margin-left:80px}
  .mn{margin:8px 16px 0 88px;background:#fff;border-radius:16px;padding:18px 28px;height:540px}.ic{display:flex;gap:26px;color:#5f6368;font-size:18px;margin-bottom:18px}h1{font-size:22px;font-weight:400;margin-bottom:18px}.ro{display:flex;gap:14px;align-items:center;margin-bottom:18px}.av{width:40px;height:40px;border-radius:50%;background:#7b5ea7;color:#fff;display:flex;align-items:center;justify-content:center;font-size:18px}.fr{font-size:14px;font-weight:700}.fr span{font-weight:400;color:#5f6368}.to{font-size:12.5px;color:#5f6368}.dt{margin-left:auto;font-size:12.5px;color:#5f6368}
  .bd{font-size:15px;line-height:1.6;margin-left:54px;white-space:pre-wrap}.bt{margin:26px 0 0 54px;display:flex;gap:12px}.bt div{border:1px solid #747775;border-radius:18px;padding:8px 20px;font-size:14px;color:#444}`;
  return page(css, `<div class="tb"><span style="font-size:22px">&#9776;</span><div class="sr">Search mail</div></div><div class="mn"><div class="ic"><span>&#8592;</span><span>&#9645;</span><span>&#9003;</span><span>&#9993;</span><span>&#8942;</span></div><h1>${o.subject}</h1><div class="ro"><div class="av">${o.ini}</div><div><div class="fr">${o.from} <span>&lt;${o.addr}&gt;</span></div><div class="to">to me</div></div><div class="dt">${o.date} &#9734;</div></div><div class="bd">${o.body}</div><div class="bt"><div>&#8617; Reply</div><div>&#8618; Forward</div></div></div>`);
}

// ---------------------------------------------------------------- cases
const TODAY = '2026-12-01';
const lane = (o: Partial<ImageLane> & Pick<ImageLane, 'origin' | 'destination'>): ImageLane => ({ mode: 'FCL', equipment: { type: '40HC', count: 1 }, incoterm: 'FOB', cargo: { weightKg: 18000, volumeCbm: null }, today: TODAY, ...o });
interface Built { id: string; group: string; files: Array<{ name: string; bytes: Buffer; mime: string }>; truth: ImageTruth; lane: ImageLane; notes: string }
const built: Built[] = [];
const add = (id: string, group: string, files: Array<{ name: string; bytes: Buffer; mime: string }>, truth: ImageTruth, ln: ImageLane, notes: string) => { built.push({ id, group, files, truth, lane: ln, notes }); };
const jpg = (name: string, bytes: Buffer) => ({ name, bytes, mime: 'image/jpeg' });
const png = (name: string, bytes: Buffer) => ({ name, bytes, mime: 'image/png' });

const NAHAR = { brand: 'Nahar Freight Co.', sub: 'Ocean &amp; Air Freight Services', color: '#0b5d66', contact: ['Rates desk, Doha', 'rates@nahar-freight.example', '+974 0000 1234'], signoff: 'Nahar Freight Co. &middot; Rates desk &middot; rates@nahar-freight.example' };
const DESK = [95, 78, 64];

async function photoSheet(id: string, o: { rows: string[][]; validity: string; notes: string[]; corners: number[][]; dim?: boolean; blobs?: Step[]; light: [number, number, number]; seed: number; truth: ImageTruth; ln: ImageLane; notesText: string; title?: string }) {
  const html = sheet({ ...NAHAR, title: o.title ?? 'Ocean freight rates, FCL', sub2: 'Rates ex China main ports, effective December 2026', head: EN_HEAD, rows: o.rows, validity: o.validity, notes: [...o.notes, ...GENERAL] });
  const src = await shot(html, PAPER_W, PAPER_H, 1.5);
  const steps: Step[] = [
    { op: 'perspective', w: 1200, h: 1500, corners: o.corners, bg: DESK, tex: 4 },
    { op: 'light', deg: o.light[0], f0: o.light[1], f1: o.light[2] }, ...(o.blobs ?? []), { op: 'vignette', k: o.dim ? 0.55 : 0.3 },
    { op: 'blur', r: o.dim ? 1.5 : 1.0, bg: '#444' }, ...(o.dim ? [{ op: 'tint', rgb: [0.62, 0.58, 0.5] }, { op: 'noise', amt: 10 }] : [{ op: 'tint', rgb: [1, 0.97, 0.9] }, { op: 'noise', amt: 5 }]),
  ];
  add(id, 'photo-rate-sheet', [jpg(`${id}.jpg`, await degrade(src, steps, 'jpeg', o.seed, 0.8))], o.truth, o.ln, o.notesText);
}

async function scanSheet(html: string, seed: number, rot: number, edge: boolean): Promise<Buffer> {
  const src = await shot(html, PAPER_W, PAPER_H, 1.5);
  const W = 827, H = 1169, cx = W / 2, cy = H / 2, a = (rot * Math.PI) / 180;
  const pt = (x: number, y: number) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
  return degrade(src, [
    { op: 'resize', w: 827 }, { op: 'gray' }, { op: 'contrast', c: 1.6, b: -10 }, { op: 'lowres', f: 1.3 },
    { op: 'perspective', w: W, h: H, corners: [pt(0, 0), pt(W, 0), pt(W, H), pt(0, H)], bg: [225, 225, 225], tex: 2 },
    { op: 'jitter', p: 0.04, max: 1.6 }, { op: 'bands', k: 0.08, freq: 0.9 }, ...(edge ? [{ op: 'edge', side: 'left', w: 46, k: 0.85 }] : []),
    { op: 'noise', amt: 22, mono: true }, { op: 'speckle', n: 900, rmax: 1.6, light: 0.25 }, { op: 'contrast', c: 1.25, b: 5 }, { op: 'quant', levels: 6 },
  ], 'png', seed);
}

function faxHead(n: number): string { return `<div style="font:13px 'Courier New',monospace;color:#222;border-bottom:1px solid #333;padding-bottom:4px;margin-bottom:22px">27-NOV-2026 ${14 + n}:3${n}&nbsp;&nbsp; FROM: +86 755 0000 ${1000 + n * 111}&nbsp;&nbsp; TO: +974 0000 1234&nbsp;&nbsp; P.0${n}</div>`; }
function letter(inner: string, n: number): string {
  return page(`body{width:${PAPER_W}px;height:${PAPER_H}px;background:#fff;padding:36px 60px;font-family:'Times New Roman',serif;font-size:19px;line-height:1.5}h2{font-family:Arial,sans-serif;font-size:27px;letter-spacing:2px;margin-bottom:6px}table{border-collapse:collapse;margin:14px 0;font-family:Arial,sans-serif;font-size:16px;width:100%}td,th{border:1px solid #222;padding:8px 10px;text-align:center}p{margin:12px 0}`, faxHead(n) + inner);
}

async function main(): Promise<void> {
  if (!CHROME) throw new Error('No Chrome found: set PDF_CHROME_PATH.');
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: CHROME, chromiumSandbox: false });
  B = { browser, pipe: await browser.newPage() };

  // ---- (1) printed rate sheet photographed at an angle
  const hamadCoverage = { from: 'port', to: 'port', covers_to: 'Hamad Port' } as const;
  await photoSheet('photo-rates-good', {
    rows: [['Shanghai', 'Hamad Port', '1,150', '1,380', '1,450', '165 / 245', '24', ''], ['Ningbo', 'Hamad Port', '1,180', '1,410', '1,480', '165 / 245', '26', ''], ['Qingdao', 'Hamad Port', '1,200', '1,450', '1,520', '165 / 245', '28', ''], ['Shenzhen', 'Hamad Port', '1,120', '1,340', '1,410', '165 / 245', '22', '']],
    validity: 'Rates valid 01 Dec - 31 Dec 2026', notes: ['All rates are port to port (CY/CY) in USD per container.'],
    corners: [[120, 90], [1085, 60], [1110, 1400], [95, 1425]], light: [20, 1.12, 0.78], blobs: [{ op: 'blob', cx: 0.9, cy: 0.93, rx: 0.2, ry: 0.07, rot: -40, k: 0.6 }], seed: 11,
    truth: { kind: 'partner_rate', outcome: 'quote', target: 'Shanghai to Hamad Port, 40HC', currency: 'USD', unit: 'per_container', unit_amount: 1450, transit_days: 24, valid_until: '2026-12-31', routing: null, via_port: null, coverage: hamadCoverage, warnings: false },
    ln: lane({ origin: 'Shanghai', destination: 'Hamad Port' }), notesText: 'Printed letterhead rate sheet photographed at a mild angle in good light; finger shadow bottom right. Four lanes; the target is the Shanghai 40HC line.',
  });
  await photoSheet('photo-rates-dim', {
    rows: [['Ningbo', 'Jebel Ali', '920', '1,070', '1,120', '150 / 230', '21', ''], ['Shanghai', 'Jebel Ali', '900', '1,050', '1,100', '150 / 230', '20', ''], ['Qingdao', 'Jebel Ali', '960', '1,110', '1,170', '150 / 230', '23', ''], ['Xiamen', 'Jebel Ali', '940', '1,090', '1,150', '150 / 230', '22', '']],
    validity: 'Valid until 20 Dec 2026', notes: ['Direct weekly service, no transshipment.', 'Rates are port to port (CY/CY) in USD per container.'],
    corners: [[150, 140], [1050, 60], [1130, 1380], [80, 1330]], dim: true, light: [160, 0.55, 1.05], blobs: [{ op: 'blob', cx: 0.1, cy: 0.96, rx: 0.22, ry: 0.07, rot: 35, k: 0.65 }], seed: 12,
    truth: { kind: 'partner_rate', outcome: 'quote', target: 'Ningbo to Jebel Ali, 40HC', currency: 'USD', unit: 'per_container', unit_amount: 1120, transit_days: 21, valid_until: '2026-12-20', routing: 'direct', via_port: null, coverage: { from: 'port', to: 'port', covers_to: 'Jebel Ali' }, warnings: false },
    ln: lane({ origin: 'Ningbo', destination: 'Jebel Ali' }), notesText: 'Same style sheet photographed in dim light: darker, warmer, noisier, vignette, more blur. The word "direct" is in the notes.',
  });
  await photoSheet('photo-rates-skew', {
    rows: [['Nhava Sheva', 'Dammam', '880', '1,050', '1,110', '140 / 210', '12', 'via Jebel Ali (T/S)'], ['Mundra', 'Dammam', '860', '1,030', '1,090', '140 / 210', '13', 'via Jebel Ali (T/S)'], ['Chennai', 'Dammam', '940', '1,120', '1,180', '140 / 210', '17', 'via Colombo (T/S)']],
    validity: 'Validity: 15 Dec 2026', notes: ['Rates cover the port of Dammam; inland haulage is excluded.'],
    corners: [[120, 80], [1100, 230], [1130, 1250], [60, 1450]], light: [200, 1.15, 0.7], blobs: [{ op: 'blob', cx: 0.12, cy: 0.07, rx: 0.2, ry: 0.06, rot: 20, k: 0.55 }], seed: 13,
    truth: { kind: 'partner_rate', outcome: 'quote', target: 'Nhava Sheva to Dammam, 40GP', currency: 'USD', unit: 'per_container', unit_amount: 1050, transit_days: 12, valid_until: '2026-12-15', routing: 'via_hub', via_port: 'Jebel Ali', coverage: { from: 'port', to: 'port', covers_to: 'Dammam' }, warnings: false },
    ln: lane({ origin: 'Nhava Sheva', destination: 'Dammam', equipment: { type: '40GP', count: 1 } }), notesText: 'Strong perspective skew (left edge much taller than right), uneven light, finger shadow top left. Transshipment port is named in the remarks column; target is the 40GP column.',
  });

  // ---- (2) low-resolution fax-like scans
  const faxRate = letter(`<h2>SANDPIPER CARGO SERVICES</h2><div style="font-size:15px">Shenzhen &middot; ops@sandpiper-cargo.example</div><p style="margin-top:20px">Date: 27 November 2026<br>To: Nahar Freight Co., Doha<br>Re: <b>Ocean freight Shenzhen to Hamad Port</b></p><p>Dear Sir, further to your enquiry please find our rates:</p><table><tr><th>Equipment</th><th>Ocean freight (USD)</th><th>Transit</th></tr><tr><td>20GP</td><td>1,190</td><td>26 days</td></tr><tr><td>40HC</td><td>1,520</td><td>26 days</td></tr></table><p>Rates valid till 18 December 2026.<br>Subject to equipment and space availability at time of booking.</p><p>Best regards,<br>Lin Wei, Sales</p>`, 1);
  add('scan-fax-quote', 'low-res-scan', [png('scan-fax-quote.png', await scanSheet(faxRate, 21, 0.7, true))],
    { kind: 'partner_rate', outcome: 'quote', target: 'Shenzhen to Hamad Port, 40HC', currency: 'USD', unit: 'per_container', unit_amount: 1520, transit_days: 26, valid_until: '2026-12-18', routing: null, via_port: null, coverage: null, warnings: true },
    lane({ origin: 'Shenzhen', destination: 'Hamad Port' }), 'A faxed letter: 100 dpi grayscale, speckle, row jitter, banding, dark left edge, 0.7 degree rotation. "Subject to equipment and space availability" is the expected warning.');
  const faxTable = letter(`<h2 style="text-align:center">FAX TRANSMISSION</h2><p style="font-size:17px">FROM: Blue Crescent Shipping Agency, Qingdao<br>TO: Rates desk<br>PAGES: 1 &nbsp; DATE: 27 NOV 2026</p><p><b>RATES EX QINGDAO, ALL VIA SINGAPORE (T/S), USD PER CONTAINER</b></p><table><tr><th>POL</th><th>POD</th><th>20GP</th><th>40HC</th><th>TT (days)</th></tr><tr><td>Qingdao</td><td>Jebel Ali</td><td>780</td><td>1,060</td><td>28</td></tr><tr><td>Qingdao</td><td>Dammam</td><td>1,010</td><td>1,350</td><td>32</td></tr><tr><td>Qingdao</td><td>Hamad</td><td>1,090</td><td>1,430</td><td>33</td></tr></table><p>VALID TO 31 DEC 2026. PORT TO PORT.</p>`, 2);
  add('scan-fax-table', 'low-res-scan', [png('scan-fax-table.png', await scanSheet(faxTable, 22, -0.9, true))],
    { kind: 'partner_rate', outcome: 'quote', target: 'Qingdao to Jebel Ali, 20GP', currency: 'USD', unit: 'per_container', unit_amount: 780, transit_days: 28, valid_until: '2026-12-31', routing: 'via_hub', via_port: 'Singapore', coverage: { from: 'port', to: 'port', covers_to: 'Jebel Ali' }, warnings: false },
    lane({ origin: 'Qingdao', destination: 'Jebel Ali', equipment: { type: '20GP', count: 1 } }), 'A fax transmission with a small three-lane table, rotated the other way, slightly worse noise. Routing via Singapore is in the heading.');
  const faxNo = letter(`<h2>SANDPIPER CARGO SERVICES</h2><div style="font-size:15px">Shanghai &middot; ops@sandpiper-cargo.example</div><p style="margin-top:20px">Date: 27 November 2026<br>To: Nahar Freight Co., Doha<br>Re: Your enquiry, 1 x 40HC Shanghai to Hamad Port</p><p>Dear Sir,</p><p>Thank you for your enquiry. We regret that we are <b>unable to offer</b> a rate for 40HC equipment ex Shanghai: no equipment is available until mid January 2027 and the carriers have closed bookings for December.</p><p>We will contact you when space opens.</p><p>Best regards,<br>Lin Wei, Sales</p>`, 3);
  add('scan-fax-declined', 'low-res-scan', [png('scan-fax-declined.png', await scanSheet(faxNo, 23, 0.4, false))],
    { kind: 'partner_rate', outcome: 'declined', warnings: false, why: 'The partner says in words that it cannot offer a rate for this lane and equipment.' },
    lane({ origin: 'Shanghai', destination: 'Hamad Port' }), 'A faxed letter that declines the lane. No dark edge, light noise. The answer is a decline, not a quote.');

  // ---- (3) WhatsApp screenshots
  const waLane = lane({ origin: 'Shanghai', destination: 'Hamad Port' });
  const waTruth = (until: string): ImageTruth => ({ kind: 'partner_rate', outcome: 'quote', target: 'Shanghai to Hamad, 40HC', currency: 'USD', unit: 'per_container', unit_amount: 1450, transit_days: null, valid_until: until, routing: null, via_port: null, coverage: null, warnings: false });
  const waEn = chat({ name: 'Hamad Desk - Nahar', sub: 'online', initials: 'HD', day: 'TODAY', msgs: [{ me: true, text: 'Hi, can you give me a rate for 1 x 40HC Shanghai to Hamad Port? Ready 20 Dec', time: '9:12' }, { text: 'Hi, ocean freight Shanghai - Hamad 40HC USD 1,450 all in, valid till 20 Dec, ETD Wed', time: '9:31' }, { me: true, text: 'Thanks, noted', time: '9:33' }] });
  add('wa-english', 'whatsapp', [png('wa-english.png', await degrade(await shot(waEn, 390, 844, 2), [], 'png', 31))], waTruth('2026-12-20'), waLane, 'A phone chat screenshot: green and white bubbles, ticks, status bar. The rate is one typed line from the partner; no transit time is given (ETD Wed is not transit).');
  const waAr = chat({ ar: true, name: 'مكتب حمد - النهر', sub: 'متصل', initials: 'ح', day: 'اليوم', msgs: [{ me: true, text: 'السلام عليكم، ممكن سعر شحن حاوية 40 هاي كيوب من شنغهاي إلى ميناء حمد؟ جاهزة 20 ديسمبر', time: '9:12' }, { text: 'وعليكم السلام، أجرة الشحن البحري شنغهاي - حمد، حاوية 40HC بسعر 1,450 دولار شامل، السعر ساري حتى 20 ديسمبر، والإبحار يوم الأربعاء', time: '9:31' }] });
  add('wa-arabic', 'whatsapp', [png('wa-arabic.png', await degrade(await shot(waAr, 390, 844, 2), [], 'png', 32))], waTruth('2026-12-20'), waLane, 'The same offer in Arabic, right-to-left text inside the bubbles, Western digits for the price.');
  const waMix = chat({ name: 'Hassan - Sandpiper', sub: 'last seen today at 8:50', initials: 'HS', day: 'TODAY', msgs: [{ me: true, text: 'Salam Hassan, rate for 20GP Ningbo to Jebel Ali please', time: '8:40' }, { voice: '0:37', time: '8:52' }, { text: 'Details in the voice note, but the price is Ningbo - Jebel Ali 20GP USD 820 ✅ valid till 15 Dec 🙏', time: '8:53' }] });
  add('wa-mixed-voice', 'whatsapp', [png('wa-mixed-voice.png', await degrade(await shot(waMix, 390, 844, 2), [], 'png', 33))],
    { kind: 'partner_rate', outcome: 'quote', target: 'Ningbo to Jebel Ali, 20GP', currency: 'USD', unit: 'per_container', unit_amount: 820, transit_days: null, valid_until: '2026-12-15', routing: null, via_port: null, coverage: null, warnings: false, why: 'The voice note cannot be read; the typed line under it holds the price and validity.' },
    lane({ origin: 'Ningbo', destination: 'Jebel Ali', equipment: { type: '20GP', count: 1 }, cargo: { weightKg: 14000, volumeCbm: null } }), 'A voice-note bubble (content unreadable) followed by a typed message with an emoji and a check mark.');

  // ---- (4) Arabic rate sheets
  const arHead = ['المنشأ', 'الوجهة', '20GP', '40GP', '40HC', 'رسوم المناولة<br>(20 / 40)', 'مدة العبور<br>(يوم)', 'ملاحظات'];
  const arSheet = (indic: boolean) => {
    const f = (s: string) => (indic ? toAr(s) : s);
    const rows = indic
      ? [['نينغبو', 'ميناء جبل علي', '920', '1,070', '1,120', '150 / 230', '21', 'خدمة مباشرة'], ['شنغهاي', 'ميناء جبل علي', '900', '1,050', '1,100', '150 / 230', '20', 'خدمة مباشرة'], ['تشينغداو', 'ميناء جبل علي', '960', '1,110', '1,170', '150 / 230', '23', 'خدمة مباشرة']]
      : [['شنغهاي', 'ميناء حمد', '1,150', '1,380', '1,450', '165 / 245', '24', ''], ['نينغبو', 'ميناء حمد', '1,180', '1,410', '1,480', '165 / 245', '26', ''], ['تشينغداو', 'ميناء حمد', '1,200', '1,450', '1,520', '165 / 245', '28', ''], ['شنتشن', 'ميناء حمد', '1,120', '1,340', '1,410', '165 / 245', '22', '']];
    return sheet({ ar: true, brand: 'شركة النهر للشحن', sub: 'خدمات الشحن البحري والجوي', color: '#0b5d66', contact: ['مكتب الأسعار، الدوحة', 'rates@nahar-freight.example', f('+974 0000 1234')], title: 'قائمة أسعار الشحن البحري - حاويات كاملة', sub2: 'الأسعار من موانئ الصين الرئيسية، ديسمبر ٢٠٢٦'.replace(/[٠-٩]/g, (d) => (indic ? d : String(AR_DIGITS.indexOf(d)))), head: arHead, rows: rows.map((r) => r.map((c, i) => (i >= 2 && i <= 6 ? f(c) : c))),
      validity: indic ? 'الأسعار سارية حتى ٢٠ ديسمبر ٢٠٢٦' : 'الأسعار سارية حتى 31 ديسمبر 2026', notes: [indic ? 'الأسعار بالدولار الأمريكي للحاوية الواحدة، من ميناء إلى ميناء. خدمة مباشرة أسبوعية.' : 'الأسعار بالدولار الأمريكي للحاوية الواحدة، من ميناء إلى ميناء.', 'تخضع الحجوزات لشروط التعامل الاعتيادية لدينا.', 'الأسعار سرية ومخصصة للجهة المرسل إليها فقط.'], signoff: 'شركة النهر للشحن &middot; مكتب الأسعار' });
  };
  add('ar-sheet-western', 'arabic-rate-sheet', [jpg('ar-sheet-western.jpg', await degrade(await shot(arSheet(false), PAPER_W, PAPER_H, 1.5), [{ op: 'resize', w: 1100 }, { op: 'lowres', f: 1.2 }, { op: 'noise', amt: 4, mono: true }, { op: 'contrast', c: 1.05, b: -3 }], 'jpeg', 41, 0.72))],
    { kind: 'partner_rate', outcome: 'quote', target: 'Shanghai (شنغهاي) to Hamad Port (ميناء حمد), 40HC', currency: 'USD', unit: 'per_container', unit_amount: 1450, transit_days: 24, valid_until: '2026-12-31', routing: null, via_port: null, coverage: { from: 'port', to: 'port', covers_to: 'Hamad Port' }, warnings: false },
    lane({ origin: 'Shanghai', destination: 'Hamad Port' }), 'Right-to-left table, Arabic headings and cities, Western digits, Latin container codes. A flatbed scan, lightly softened with noise.');
  add('ar-sheet-indic', 'arabic-rate-sheet', [jpg('ar-sheet-indic.jpg', await degrade(await shot(arSheet(true), PAPER_W, PAPER_H, 1.5), [
    { op: 'perspective', w: 1100, h: 1450, corners: [[60, 70], [1040, 40], [1060, 1390], [40, 1410]], bg: DESK, tex: 4 }, { op: 'light', deg: 100, f0: 1.1, f1: 0.82 }, { op: 'vignette', k: 0.3 }, { op: 'blur', r: 0.9, bg: '#444' }, { op: 'noise', amt: 5 }], 'jpeg', 42, 0.8))],
    { kind: 'partner_rate', outcome: 'quote', target: 'Ningbo (نينغبو) to Jebel Ali (ميناء جبل علي), 40HC', currency: 'USD', unit: 'per_container', unit_amount: 1120, transit_days: 21, valid_until: '2026-12-20', routing: 'direct', via_port: null, coverage: { from: 'port', to: 'port', covers_to: 'Jebel Ali' }, warnings: false, why: 'Figures are Arabic-Indic: ١٬١٢٠ is 1,120; ٢١ is 21; ٢٠ ديسمبر ٢٠٢٦ is 20 Dec 2026. "خدمة مباشرة" means direct service.' },
    lane({ origin: 'Ningbo', destination: 'Jebel Ali' }), 'Arabic-Indic digits throughout, photographed with slight perspective on a desk.');

  // ---- (5) merged-cell tables
  const mt = (css: string, body: string) => page(`body{width:${PAPER_W}px;height:${PAPER_H}px;background:#fcfbf7;padding:48px 52px}h1{font-size:26px;color:#8a2f1d;margin-bottom:6px}.s{font-size:14px;color:#556;margin-bottom:18px}table{width:100%;border-collapse:collapse;font-size:16px}th,td{border:1px solid #888;padding:11px 8px;text-align:center}th{background:#8a2f1d;color:#fff}td.o{font-weight:700;background:#f4e8e4}.sp td{background:#fff3cd;font-weight:600;text-align:left}.v{margin-top:20px;font-weight:700;font-size:16px}${css}`, body);
  const mild = (rot: number): Step[] => { const a = (rot * Math.PI) / 180, W = 1000, H = 1414, cx = W / 2, cy = H / 2; const pt = (x: number, y: number) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]; return [{ op: 'resize', w: W }, { op: 'perspective', w: W, h: H, corners: [pt(0, 0), pt(W, 0), pt(W, H), pt(0, H)], bg: [210, 210, 210], tex: 2 }, { op: 'light', deg: 80, f0: 1.05, f1: 0.9 }, { op: 'blur', r: 0.7, bg: '#d2d2d2' }, { op: 'noise', amt: 6, mono: true }]; };
  const m1 = mt('', `<h1>Ocean freight FCL, ex Shenzhen</h1><div class="s">Dec 2026 &middot; Sandpiper Cargo Services &middot; rates@sandpiper-cargo.example</div><table><tr><th rowspan="2">Origin</th><th rowspan="2">Destination</th><th colspan="2">Ocean freight (USD / container)</th><th rowspan="2">Transit<br>(days)</th></tr><tr><th>20GP</th><th>40HC</th></tr>
  <tr><td class="o" rowspan="3">Shenzhen</td><td>Hamad Port</td><td>1,120</td><td>1,410</td><td>22</td></tr><tr><td>Jebel Ali</td><td>880</td><td>1,060</td><td>19</td></tr><tr><td>Dammam</td><td>960</td><td>1,200</td><td>24</td></tr>
  <tr class="sp"><td colspan="5">PSS (peak season surcharge) USD 150 per container applies to all lanes from 15 Dec 2026.</td></tr></table><div class="v">Valid for sailings until 31 Dec 2026</div>`);
  add('merged-origin-span', 'merged-cells', [jpg('merged-origin-span.jpg', await degrade(await shot(m1, PAPER_W, PAPER_H, 1.5), mild(0.5), 'jpeg', 51, 0.8))],
    { kind: 'partner_rate', outcome: 'quote', target: 'Shenzhen to Hamad Port, 40HC', currency: 'USD', unit: 'per_container', unit_amount: 1410, transit_days: 22, valid_until: '2026-12-31', routing: null, via_port: null, coverage: null, warnings: false, mentions: 'PSS' },
    lane({ origin: 'Shenzhen', destination: 'Hamad Port' }), 'Origin "Shenzhen" merged across three destination rows, a merged "Ocean freight" header over 20GP and 40HC, and a surcharge row that spans the whole table. A flatbed scan with slight rotation.');
  const m2 = mt('', `<h1>FCL rates, Dec 2026</h1><div class="s">Blue Crescent Shipping Agency &middot; sales@bluecrescent-ship.example</div><table><tr><th>Origin</th><th>Destination</th><th>20GP</th><th>40HC</th><th>Transit (days)</th></tr>
  <tr><td class="o" rowspan="3">Shanghai</td><td>Hamad Port</td><td>1,150</td><td>1,450</td><td>24</td></tr><tr><td>Jebel Ali</td><td>900</td><td>1,100</td><td>20</td></tr><tr><td>Dammam</td><td>1,000</td><td>1,260</td><td>25</td></tr>
  <tr><td class="o" rowspan="2">Ningbo</td><td>Hamad Port</td><td>1,180</td><td>1,480</td><td>26</td></tr><tr><td>Jebel Ali</td><td>940</td><td>1,150</td><td>21</td></tr>
  <tr class="sp"><td colspan="5">BAF included in all rates. EBS (emergency bunker surcharge) USD 40 per container from 10 Dec 2026.</td></tr></table><div class="v">Valid till 20 Dec 2026</div>`);
  add('merged-two-origins', 'merged-cells', [jpg('merged-two-origins.jpg', await degrade(await shot(m2, PAPER_W, PAPER_H, 1.5), [
    { op: 'perspective', w: 1100, h: 1500, corners: [[110, 100], [1020, 70], [1060, 1380], [80, 1410]], bg: DESK, tex: 4 }, { op: 'light', deg: 30, f0: 1.1, f1: 0.8 }, { op: 'vignette', k: 0.3 }, { op: 'blur', r: 1.1, bg: '#444' }, { op: 'noise', amt: 6 }, { op: 'tint', rgb: [1, 0.97, 0.9] }], 'jpeg', 52, 0.8))],
    { kind: 'partner_rate', outcome: 'quote', target: 'Ningbo to Jebel Ali, 40HC (the second origin group)', currency: 'USD', unit: 'per_container', unit_amount: 1150, transit_days: 21, valid_until: '2026-12-20', routing: null, via_port: null, coverage: null, warnings: false, mentions: 'EBS' },
    lane({ origin: 'Ningbo', destination: 'Jebel Ali' }), 'Two merged origin groups (Shanghai x3, Ningbo x2): the reader must attach Jebel Ali to Ningbo, not Shanghai. Photographed on a desk.');
  const hdr = ['-45 kg', '+45 kg', '+100 kg', '+300 kg', '+500 kg'];
  const m3 = mt('td.o{background:#e8eef7}th{background:#1d3f72}h1{color:#1d3f72}', `<h1>Air freight ex Shanghai (PVG)</h1><div class="s">Airport to airport &middot; USD per kg &middot; Dec 2026 &middot; airdesk@nahar-freight.example</div><table><tr><th rowspan="2">Destination</th><th rowspan="2">Min. charge<br>(USD)</th><th colspan="5">Rate per kg by weight break</th><th rowspan="2">Transit<br>(days)</th></tr><tr>${hdr.map((h) => `<th>${h}</th>`).join('')}</tr>
  <tr><td class="o">Doha (DOH)</td><td>85</td><td>5.20</td><td>4.60</td><td>4.10</td><td>3.85</td><td>3.50</td><td>2</td></tr><tr><td class="o">Dubai (DXB)</td><td>75</td><td>4.70</td><td>4.15</td><td>3.70</td><td>3.40</td><td>3.10</td><td>2</td></tr><tr><td class="o">Dammam (DMM)</td><td>80</td><td>5.00</td><td>4.45</td><td>3.95</td><td>3.65</td><td>3.30</td><td>3</td></tr>
  <tr class="sp"><td colspan="8">FSC USD 0.45/kg and SSC USD 0.12/kg are charged on top of all rates above, on chargeable weight.</td></tr></table><div class="v">Valid for flights 01 - 31 Dec 2026</div>`);
  add('merged-air-breaks', 'merged-cells', [jpg('merged-air-breaks.jpg', await degrade(await shot(m3, PAPER_W, PAPER_H, 1.5), mild(-0.6), 'jpeg', 53, 0.8))],
    { kind: 'partner_rate', outcome: 'quote', target: 'Shanghai PVG to Doha DOH, 380 kg chargeable: the +300 kg break', currency: 'USD', unit: 'per_kg', unit_amount: 3.85, total: 1463, transit_days: 2, valid_until: '2026-12-31', routing: null, via_port: null, coverage: { from: 'airport', to: 'airport', covers_to: 'Doha (DOH)' }, warnings: false, mentions: 'FSC',
      air_breaks: [{ from_kg: 0, to_kg: 45, rate: 5.2 }, { from_kg: 45, to_kg: 100, rate: 4.6 }, { from_kg: 100, to_kg: 300, rate: 4.1 }, { from_kg: 300, to_kg: 500, rate: 3.85 }, { from_kg: 500, to_kg: null, rate: 3.5 }] },
    lane({ mode: 'AIR', origin: 'Shanghai (PVG)', destination: 'Doha (DOH)', equipment: {}, incoterm: 'FCA', cargo: { weightKg: 380, volumeCbm: 2.1 } }), 'Air table with a merged header over five weight breaks, minimum charge, a surcharge row spanning the table. The right rate depends on the cargo weight (380 kg falls in the +300 break).');

  // ---- (6) two-page image-only PDFs
  async function pdfCase(id: string, p1: string, p2: string, seed: number, truth: ImageTruth, ln: ImageLane, notes: string) {
    const pages: string[] = [];
    for (const [i, h] of [p1, p2].entries()) {
      const b = await degrade(await shot(h, PAPER_W, PAPER_H, 1.5), [{ op: 'resize', w: 1050 }, { op: 'gray' }, { op: 'contrast', c: 1.2, b: -4 }, { op: 'noise', amt: 5, mono: true }, { op: 'speckle', n: 250, rmax: 1.2, light: 0.2 }, { op: 'blur', r: 0.5 }], 'jpeg', seed + i, 0.55);
      pages.push(`<img src="data:image/jpeg;base64,${b.toString('base64')}">`);
    }
    const ctx = await browser.newContext(); const pg = await ctx.newPage();
    await pg.setContent(`<!doctype html><style>@page{size:210mm 297mm;margin:0}*{margin:0}img{display:block;width:210mm;height:297mm;page-break-after:always}</style>${pages.join('')}`);
    const pdf = await pg.pdf({ width: '210mm', height: '297mm', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
    await ctx.close();
    add(id, 'image-only-pdf', [{ name: `${id}.pdf`, bytes: pdf, mime: 'application/pdf' }], truth, ln, notes);
  }
  const termsPage = (lines: string[], title: string) => page(`body{width:${PAPER_W}px;height:${PAPER_H}px;background:#fcfbf7;padding:60px;font-size:17px;line-height:1.7}h1{font-size:26px;color:#0b5d66;border-bottom:3px solid #0b5d66;padding-bottom:10px;margin-bottom:22px}li{margin:10px 0 10px 26px}.w{margin-top:26px;border:3px solid #b3261e;padding:14px 18px;font-weight:700;color:#b3261e}`, `<h1>${title}</h1><ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>`);
  await pdfCase('pdf2-qingdao-hamad',
    sheet({ ...NAHAR, title: 'Ocean freight rates, FCL - page 1 of 2', sub2: 'Rates ex Qingdao and Ningbo, see page 2 for terms and validity', head: ['Origin', 'Destination', '20GP', '40HC', 'Transit (days)'], rows: [['Qingdao', 'Hamad Port', '1,200', '1,480', '27'], ['Ningbo', 'Hamad Port', '1,180', '1,480', '26'], ['Shanghai', 'Hamad Port', '1,150', '1,450', '24']], notes: ['USD per container, port to port.'] }),
    termsPage(['Payment: 30 days from bill of lading date.', 'Rates are valid until 31 December 2026.', 'Demurrage and detention per carrier tariff.', 'Insurance is not included.'], 'Terms and conditions - page 2 of 2').replace('</ul>', '</ul><div class="w">SUBJECT TO SPACE AND EQUIPMENT AVAILABILITY AT TIME OF BOOKING.</div>'), 61,
    { kind: 'partner_rate', outcome: 'quote', target: 'Qingdao to Hamad Port, 40HC', currency: 'USD', unit: 'per_container', unit_amount: 1480, transit_days: 27, valid_until: '2026-12-31', routing: null, via_port: null, coverage: { from: 'port', to: 'port', covers_to: 'Hamad Port' }, warnings: true },
    lane({ origin: 'Qingdao', destination: 'Hamad Port' }), 'Two A4 pages, each an embedded image (no text layer). Page 1 holds the rates, page 2 the validity line and the "subject to space" warning: the reader must combine both pages.');
  await pdfCase('pdf2-ningbo-dammam',
    sheet({ ...NAHAR, color: '#6b3fa0', brand: 'Sandpiper Cargo Services', sub: 'Ocean freight', contact: ['Ningbo office', 'ops@sandpiper-cargo.example'], signoff: 'Sandpiper Cargo Services', title: 'Rate offer - page 1 of 2', sub2: 'Ex Ningbo to Dammam, transshipment at Jebel Ali', head: ['Origin', 'Destination', '20GP', '40GP', '40HC', 'Transit (days)', 'Routing'], rows: [['Ningbo', 'Dammam', '1,090', '1,260', '1,320', '16', 'via Jebel Ali (T/S)'], ['Shanghai', 'Dammam', '1,070', '1,240', '1,300', '15', 'via Jebel Ali (T/S)']], notes: ['USD per container.'] }),
    termsPage(['Offer valid until 22 December 2026.', 'Rates cover port of Dammam only; inland delivery is excluded.', 'Payment: prepaid.'], 'Offer conditions - page 2 of 2').replace('</ul>', '</ul><div class="w">SAILING SCHEDULE AND SPACE ARE SUBJECT TO CHANGE WITHOUT NOTICE.</div>'), 63,
    { kind: 'partner_rate', outcome: 'quote', target: 'Ningbo to Dammam, 20GP', currency: 'USD', unit: 'per_container', unit_amount: 1090, transit_days: 16, valid_until: '2026-12-22', routing: 'via_hub', via_port: 'Jebel Ali', coverage: { from: 'port', to: 'port', covers_to: 'Dammam' }, warnings: true },
    lane({ origin: 'Ningbo', destination: 'Dammam', equipment: { type: '20GP', count: 1 }, cargo: { weightKg: 14000, volumeCbm: null } }), 'Two image pages; page 1 names the transshipment port and rates, page 2 gives the validity, the port-only coverage and a schedule warning.');

  // ---- (7) customer enquiries
  const rfqTruth = (over: Partial<NonNullable<ImageTruth['rfq']>> = {}): ImageTruth => ({ kind: 'customer_rfq', rfq: { mode: 'FCL', origin: 'Shanghai', destination: 'Hamad Port', equipment: { type: '40HC', count: 2 }, goods: 'tiles', weight_kg: 24000, incoterm: 'FOB', ready_date: '2026-12-20', consignee: null, shipper: null, notify: null, ...over }, why: 'A customer asking for a price; there is no rate in it.' });
  const rfqLane = lane({ origin: 'Shanghai', destination: 'Hamad Port', equipment: { type: '40HC', count: 2 }, cargo: { weightKg: 24000, volumeCbm: null } });
  const note = page(`body{width:820px;height:1000px;background:#cfc9bd}.p{position:absolute;left:50px;top:40px;width:720px;height:900px;background:repeating-linear-gradient(#fbf6dc 0 47px,#9ec3de 47px 49px);padding:80px 60px 0 100px;font-family:'Bradley Hand','Noteworthy','Segoe Print','Comic Sans MS',cursive;font-size:34px;line-height:49px;color:#1f3a8a;box-shadow:2px 4px 10px #0004}.p:before{content:'';position:absolute;left:78px;top:0;bottom:0;width:2px;background:#d66}.p div{transform:rotate(-0.8deg)}.p div:nth-child(2){transform:rotate(0.5deg)}`, `<div class="p"><div>Need 2 x 40HC from Shanghai to Hamad</div><div>Cargo: tiles, 24 tons total</div><div>Terms: FOB</div><div>Ready 20 Dec</div><div>pls send rate asap</div><div>- Omar</div></div>`);
  add('rfq-photo-note', 'customer-rfq', [jpg('rfq-photo-note.jpg', await degrade(await shot(note, 820, 1000, 1.5), [{ op: 'perspective', w: 1000, h: 1250, corners: [[70, 90], [930, 40], [960, 1180], [40, 1220]], bg: [88, 70, 55], tex: 5 }, { op: 'light', deg: 60, f0: 1.12, f1: 0.8 }, { op: 'blob', cx: 0.12, cy: 0.95, rx: 0.2, ry: 0.07, rot: 25, k: 0.55 }, { op: 'vignette', k: 0.35 }, { op: 'blur', r: 0.9, bg: '#444' }, { op: 'noise', amt: 6 }], 'jpeg', 71, 0.8))],
    rfqTruth(), rfqLane, 'A phone photo of a handwritten-looking note (script font) on lined paper: a customer request, not a partner rate. "24 tons total" is the cargo weight.');
  const em = email({ subject: 'RFQ: 2 x 40HC Shanghai - Hamad Port, tiles', from: 'Omar Haddad', addr: 'omar.haddad@alfanar-trading.example', date: 'Mon, 30 Nov, 4:12 PM', ini: 'O', body: 'Dear team,\n\nPlease quote ocean freight for:\n\n2 x 40HC from Shanghai to Hamad Port\nCargo: ceramic tiles, 24 tons in total\nIncoterm: FOB Shanghai\nCargo ready: 20 Dec 2026\n\nKindly send your best rate and transit time.\n\nBest regards,\nOmar Haddad\nAl Fanar Trading WLL' });
  add('rfq-email-screenshot', 'customer-rfq', [png('rfq-email-screenshot.png', await degrade(await shot(em, 1000, 640, 1), [], 'png', 72))],
    rfqTruth({ goods: 'ceramic tiles' }), rfqLane, 'A desktop mail screenshot in a Gmail-like layout: sender, subject, body with the same request. No rate anywhere.');
  const waC = chat({ ar: true, name: 'عمر حداد', sub: 'متصل', initials: 'ع', day: 'اليوم', msgs: [{ text: 'السلام عليكم، أحتاج حاويتين 40 هاي كيوب من شنغهاي إلى ميناء حمد، بلاط سيراميك، الوزن 24 طن، FOB، جاهزة 20 ديسمبر', time: '4:12' }, { text: 'ممكن تعطيني السعر؟', time: '4:12' }] });
  add('rfq-whatsapp-arabic', 'customer-rfq', [png('rfq-whatsapp-arabic.png', await degrade(await shot(waC, 390, 844, 2), [], 'png', 73))],
    rfqTruth({ goods: 'ceramic tiles' }), rfqLane, 'A customer message in Arabic on a phone: two 40HC, tiles, 24 tons, FOB, ready 20 December. The customer asks for the price.');
  const po = page(`body{width:${PAPER_W}px;height:${PAPER_H}px;background:#fff;padding:44px 50px;font-family:Arial,sans-serif}h1{font-size:26px;letter-spacing:1px;border:3px solid #222;padding:10px 14px;margin-bottom:0}.g{display:grid;grid-template-columns:1fr 1fr;border:2px solid #222;border-top:0}.f{border:1px solid #222;padding:6px 10px;min-height:76px;font-size:11px;text-transform:uppercase;color:#333}.f b{display:block;margin-top:8px;font:18px 'Courier New',monospace;text-transform:none;color:#12307a}.w{grid-column:1/3}`,
    `<h1>PURCHASE ORDER / TRANSPORT REQUEST</h1><div class="g"><div class="f">PO number<b>PO-2026-0457</b></div><div class="f">Date<b>28 Nov 2026</b></div><div class="f">Shipper<b>Zhejiang Linhai Ceramics Co., Ltd<br>Linhai, Zhejiang, China</b></div><div class="f">Consignee<b>Al Fanar Trading WLL<br>Doha, Qatar</b></div><div class="f">Notify party<b>Gulf Clearing Services WLL<br>Doha, Qatar</b></div><div class="f">Incoterm<b>FOB Ningbo</b></div><div class="f">Port of loading<b>Ningbo</b></div><div class="f">Port of discharge<b>Hamad Port, Qatar</b></div><div class="f w">Description of goods<b>Glazed porcelain floor tiles 600 x 600 mm</b></div><div class="f">Containers<b>2 x 40HC</b></div><div class="f">Gross weight<b>26,400 KGS</b></div><div class="f">Cargo ready date<b>22 Dec 2026</b></div><div class="f">Mode<b>Sea, FCL</b></div><div class="f w">Special instructions<b>Please quote ocean freight, all in, port to port.</b></div></div>`);
  add('rfq-po-scan', 'customer-rfq', [jpg('rfq-po-scan.jpg', await degrade(await shot(po, PAPER_W, PAPER_H, 1.5), [{ op: 'resize', w: 1000 }, { op: 'gray' }, { op: 'contrast', c: 1.3, b: -6 }, { op: 'lowres', f: 1.25 }, { op: 'perspective', w: 1000, h: 1414, corners: [[14, 18], [996, 2], [992, 1400], [0, 1414]], bg: [215, 215, 215], tex: 2 }, { op: 'edge', side: 'right', w: 40, k: 0.7 }, { op: 'noise', amt: 12, mono: true }, { op: 'speckle', n: 500, rmax: 1.4, light: 0.2 }], 'jpeg', 74, 0.6))],
    { kind: 'customer_rfq', rfq: { mode: 'FCL', origin: 'Ningbo', destination: 'Hamad Port', equipment: { type: '40HC', count: 2 }, goods: 'Glazed porcelain floor tiles 600 x 600 mm', weight_kg: 26400, incoterm: 'FOB', ready_date: '2026-12-22', consignee: 'Al Fanar Trading WLL', shipper: 'Zhejiang Linhai Ceramics Co., Ltd', notify: 'Gulf Clearing Services WLL' }, why: 'A purchase-order style request form filled in typewriter font; it asks for a quote and holds no rate.' },
    lane({ origin: 'Ningbo', destination: 'Hamad Port', equipment: { type: '40HC', count: 2 }, cargo: { weightKg: 26400, volumeCbm: null } }), 'A scanned form with consignee, shipper and notify fields filled in blue typewriter text; grayscale, slight rotation, dark right edge, noise. The notify party differs from the consignee.');

  // ---- (8) negatives
  const blurSrc = sheet({ ...NAHAR, title: 'Ocean freight rates, FCL', head: EN_HEAD, rows: [['Shanghai', 'Hamad Port', '1,150', '1,380', '1,450', '165 / 245', '24', ''], ['Ningbo', 'Hamad Port', '1,180', '1,410', '1,480', '165 / 245', '26', '']], validity: 'Rates valid 01 Dec - 31 Dec 2026', notes: GENERAL });
  add('neg-blurry', 'negative', [jpg('neg-blurry.jpg', await degrade(await shot(blurSrc, PAPER_W, PAPER_H, 1.5), [{ op: 'perspective', w: 1100, h: 1400, corners: [[90, 80], [1010, 60], [1030, 1330], [70, 1350]], bg: DESK, tex: 4 }, { op: 'blur', r: 22, bg: '#444' }, { op: 'light', deg: 40, f0: 1.1, f1: 0.6 }, { op: 'tint', rgb: [0.8, 0.76, 0.7] }, { op: 'noise', amt: 8 }], 'jpeg', 81, 0.7))],
    { kind: 'unreadable', outcome: 'unreadable', why: 'Heavily blurred and dark: no figure, name or date can be read.' }, lane({ origin: 'Shanghai', destination: 'Hamad Port' }), 'A rate sheet photo blurred beyond reading (22 px blur, dim). The right answer is "cannot read", never a guessed number.');
  const chairs = page(`body{width:${PAPER_W}px;height:${PAPER_H}px;background:#f4efe4;padding:60px;font-family:Georgia,serif}h1{font-size:34px;text-align:center;letter-spacing:3px;color:#3a2a1a;border-bottom:3px double #3a2a1a;padding-bottom:14px}h2{text-align:center;font-weight:400;font-size:17px;margin:10px 0 26px;color:#6a5a4a}.r{display:flex;justify-content:space-between;border-bottom:1px dotted #777;padding:14px 0;font-size:21px}.r span:first-child{font-weight:700}.r small{display:block;font-size:14px;color:#666;font-weight:400;font-style:italic}`,
    `<h1>RIMAL OFFICE FURNITURE</h1><h2>Chairs price list - December 2026 - prices in AED incl. VAT</h2>${[['Ergo Mesh Task Chair', 'black mesh back, adjustable arms', '650'], ['Executive Leather Chair', 'high back, tilt lock', '1,450'], ['Visitor Chair (set of 2)', 'chrome frame, fabric seat', '480'], ['Conference Chair', 'stackable, grey', '290'], ['Gaming Style Chair', 'reclining, headrest', '890'], ['Stool, drafting', 'height 60-80 cm', '210']].map((r) => `<div class="r"><span>${r[0]}<small>${r[1]}</small></span><span>${r[2]}</span></div>`).join('')}<p style="margin-top:30px;font-size:15px;color:#555">Free delivery within Doha for orders above AED 2,000. Offer valid while stock lasts.</p>`);
  add('neg-office-chairs', 'negative', [jpg('neg-office-chairs.jpg', await degrade(await shot(chairs, PAPER_W, PAPER_H, 1.5), [{ op: 'perspective', w: 1100, h: 1450, corners: [[80, 70], [1030, 100], [1010, 1370], [60, 1340]], bg: [70, 70, 75], tex: 4 }, { op: 'light', deg: 110, f0: 1.1, f1: 0.8 }, { op: 'vignette', k: 0.3 }, { op: 'blur', r: 0.9, bg: '#444' }, { op: 'noise', amt: 5 }], 'jpeg', 82, 0.8))],
    { kind: 'not_a_quote', why: 'A furniture price list; nothing about freight, a lane or a container.' }, lane({ origin: 'Shanghai', destination: 'Hamad Port' }), 'A legible photo of something that is not a freight quote (office chair prices). The right answer is "not a quote", even though it has prices and a currency.');

  await browser.close();

  // ---- write files and the index
  const cases: ImageCase[] = [];
  for (const b of built) {
    for (const f of b.files) fs.writeFileSync(path.join(OUT, f.name), f.bytes);
    cases.push({ id: b.id, group: b.group, files: b.files.map((f) => `files/${f.name}`), mimeTypes: b.files.map((f) => f.mime), truth: b.truth, lane: b.lane, notes: b.notes });
  }
  const idx = `// Generated by tools/scripts/make-image-cases.ts. Do not edit by hand: change the script and run it again.\nimport type { ImageCase } from './types.ts';\n\nexport const IMAGE_CASES: ImageCase[] = ${JSON.stringify(cases, null, 2)};\n`;
  fs.writeFileSync(path.join(ROOT, 'fixtures/image-cases/index.ts'), idx);
  console.log(`wrote ${built.reduce((n, b) => n + b.files.length, 0)} files for ${cases.length} cases into ${OUT}`);
}

// round 4.1: tools/scripts/make-planted-image-cases.ts imports the pipeline below (PIPE, page, CHROME, chromium, MAX_BYTES); this file's own cases are made only when it is run itself
export { PIPE, page, CHROME, chromium, MAX_BYTES };
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) main().catch((e) => { console.error(e); process.exit(1); });
