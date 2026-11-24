// Builds ONE page that tracks this round of changes: a change log, then before/after screenshots of the Sales job at every step, the other screens that changed, the
// customer quotation email before and after, and what the screen sweep found per account. Everything is copied next to report.html, so the folder can be moved or zipped.
//   node tools/dev/change-report/build.mjs --flow tmp/ui-flow/<run> --extras tmp/change-report/extras [--sweeps tmp/dept-sweep/a,tmp/dept-sweep/b] [--emails file.json]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../sales-flow/harness.mjs';

const args = process.argv.slice(2);
const val = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const flowDirs = val('--flows', val('--flow', '')).split(',').filter(Boolean).map((d) => path.resolve(ROOT, d));
const extrasDir = path.resolve(ROOT, val('--extras', 'tmp/change-report/extras'));
const sweeps = val('--sweeps', '').split(',').filter(Boolean).map((d) => path.resolve(ROOT, d));
const emails = val('--emails', '') ? JSON.parse(fs.readFileSync(path.resolve(ROOT, val('--emails')), 'utf8')) : null;
const out = path.resolve(ROOT, 'tmp/change-report', new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'));
fs.mkdirSync(path.join(out, 'img'), { recursive: true });
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
const copy = (src, name) => { try { fs.copyFileSync(src, path.join(out, 'img', name)); return `img/${name}`; } catch { return null; } };
const cls = (f) => (/^(✓)/.test(f) ? 'ok' : /^(✗|WARNING)/.test(f) ? 'bad' : '');

const CHANGES = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'changes.json'), 'utf8'));

const extras = fs.existsSync(path.join(extrasDir, 'extras.json')) ? JSON.parse(fs.readFileSync(path.join(extrasDir, 'extras.json'), 'utf8')) : [];

let html = '';
// 1. change log
html += `<h2 id="log">1. What changed, and why</h2><table class="log"><tr><th>#</th><th>Area</th><th>Before</th><th>After</th><th>Where to see it</th></tr>${CHANGES.map((c, i) => `<tr><td>${i + 1}</td><td><b>${esc(c.area)}</b><br><small>${esc(c.kind)}</small></td><td>${esc(c.before)}</td><td>${esc(c.after)}</td><td>${esc(c.see)}</td></tr>`).join('')}</table>`;

// 2. the flows: Sales, then each department
const label = (d) => { const b = path.basename(d); const m = b.match(/^(.*?)-?(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})$/); return `${(m?.[1] || 'Sales flow').replace(/^./, (c) => c.toUpperCase())} (${m ? `${m[3]}:${m[4]}` : b})`; };
let flowBad = 0, flowShots = 0, body = '';
flowDirs.forEach((dir, di) => {
  const sf = path.join(dir, 'steps.json'); if (!fs.existsSync(sf)) return;
  const flow = JSON.parse(fs.readFileSync(sf, 'utf8'));
  const bad = flow.flatMap((x) => x.findings).filter((f) => cls(f) === 'bad').length; flowBad += bad; flowShots += flow.length;
  body += `<h3 id="flow-${di}">${esc(label(dir))} <small>${flow.length} screens · ${bad ? `<b class="bad">${bad} check(s) or browser error(s)</b>` : '<b class="ok">every check passed, no browser errors</b>'}</small></h3>`;
  flow.forEach((x, i) => {
    const a = copy(path.join(dir, x.file), `f${di}-${i}-after.png`);
    const b = x.before ? copy(path.join(dir, x.before), `f${di}-${i}-before.png`) : null;
    body += `<section class="pair${b ? '' : ' single'}">${b ? `<div class="b"><span>BEFORE</span><a href="${b}"><img loading="lazy" src="${b}"></a></div>` : ''}<div class="b"><span>AFTER</span>${a ? `<a href="${a}"><img loading="lazy" src="${a}"></a>` : ''}</div><div class="t"><h3>${esc(x.file.replace(/\.png$/, ''))}</h3><small>${esc(x.note)}</small><ul>${x.findings.map((f) => `<li class="${cls(f)}">${esc(f)}</li>`).join('')}</ul></div></section>`;
  });
});
html += `<h2 id="flow">2. One job through every department, step by step: before and after</h2><p class="sub">${flowShots} screens · ${flowBad ? `<b class="bad">${flowBad} check(s) or browser error(s) written down</b>` : '<b class="ok">every check passed, no browser errors</b>'}. Left: the previous build on the same job at the same moment. Right: this build.</p>${body}`;

// 3. other screens
html += `<h2 id="screens">3. Other screens that changed</h2>`;
for (const r of extras) {
  const a = r.after?.file ? copy(path.join(extrasDir, r.after.file), `x-${r.id}-after.png`) : null;
  const b = r.before?.file ? copy(path.join(extrasDir, r.before.file), `x-${r.id}-before.png`) : null;
  const pr = (side) => (side?.problems?.length ? side.problems.map((p) => `<li class="bad">✗ browser: ${esc(p)}</li>`).join('') : '<li class="ok">✓ no browser errors</li>');
  html += `<section class="pair"><div class="b"><span>BEFORE · HTTP ${r.before?.status}</span>${b ? `<a href="${b}"><img loading="lazy" src="${b}"></a>` : ''}</div><div class="b"><span>AFTER · HTTP ${r.after?.status}</span>${a ? `<a href="${a}"><img loading="lazy" src="${a}"></a>` : ''}</div><div class="t"><h3>${esc(r.title)}</h3><small>${esc(r.what)}</small><p><b>Before</b></p><ul>${pr(r.before)}</ul><p><b>After</b></p><ul>${pr(r.after)}</ul></div></section>`;
}

// 4. emails
if (emails) {
  html += `<h2 id="email">4. The customer quotation email</h2><section class="mail"><div><span>BEFORE</span><pre>${esc(emails.before)}</pre></div><div><span>AFTER</span><pre>${esc(emails.after)}</pre></div></section>`;
}

// 4b. what was found and not changed
const OPEN = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'open-items.json'), 'utf8'));
html += `<h2 id="open">Open: waiting for your decision, or not changed</h2><table class="log"><tr><th>#</th><th>What</th><th>Detail</th><th>Weight</th></tr>${OPEN.map((o, i) => `<tr><td>${i + 1}</td><td><b>${esc(o.item)}</b></td><td>${esc(o.detail)}</td><td class="${o.severity === 'high' ? 'bad' : ''}">${esc(o.severity)}</td></tr>`).join('')}</table>`;

// 5. sweeps
html += `<h2 id="sweep">5. Screen sweep: every screen of every account</h2>`;
if (!sweeps.length) html += '<p class="sub">No sweep was attached.</p>';
for (const d of sweeps) {
  const jf = path.join(d, 'findings.json'); const sf = path.join(d, 'steps.json');
  const f = fs.existsSync(jf) ? JSON.parse(fs.readFileSync(jf, 'utf8')) : { findings: [], notFor: [] };
  const steps = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : [];
  const accts = [...new Set(steps.map((x) => x.name.split('-')[0]))];
  html += `<h3>${esc(path.basename(d))}: ${steps.length} screens, ${f.findings.length} finding(s)${accts.length ? ` (${esc(accts.join(', '))})` : ''}</h3>`;
  html += f.findings.length ? `<table class="log"><tr><th>Account</th><th>Screen</th><th>Kind</th><th>What</th></tr>${f.findings.map((x) => `<tr><td>${esc(x.acct)}</td><td>${esc(x.route)}</td><td>${esc(x.kind)}</td><td>${esc(x.text)}</td></tr>`).join('')}</table>` : '<p class="ok">✓ nothing found on any screen.</p>';
  const shots = steps.map((x, i) => { const n = copy(path.join(d, x.file), `sw-${path.basename(d)}-${i}.png`); const nb = x.before ? copy(path.join(d, x.before), `sw-${path.basename(d)}-${i}-b.png`) : null; return { x, n, nb }; });
  html += `<details><summary>Screenshots (${shots.length})</summary><div class="grid">${shots.map(({ x, n, nb }) => `<figure>${nb ? `<a href="${nb}"><img loading="lazy" src="${nb}"></a><figcaption>before</figcaption>` : ''}<a href="${n}"><img loading="lazy" src="${n}"></a><figcaption>${esc(x.name)}${nb ? ' · after' : ''}</figcaption></figure>`).join('')}</div></details>`;
}

fs.writeFileSync(path.join(out, 'report.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MARSA change report</title>
<style>:root{color-scheme:light}body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f5f6f4;color:#16242c}header{padding:22px 32px;background:#17303b;color:#fff}h1{margin:0 0 4px;font-size:24px}nav a{color:#bfe3dc;margin-inline-end:16px}main{padding:8px 32px 60px;max-width:1700px;margin:auto}h2{margin:36px 0 8px;font-size:21px}.sub{color:#46555e}
table.log{border-collapse:collapse;width:100%;background:#fff;border:1px solid #dde2e0;border-radius:10px;overflow:hidden}.log th,.log td{padding:9px 12px;border-bottom:1px solid #e8ecea;text-align:start;vertical-align:top}.log th{background:#eef1ef;font-size:13px}
section{background:#fff;border:1px solid #dde2e0;border-radius:14px;overflow:hidden;display:grid;grid-template-columns:1fr 1fr minmax(260px,380px);margin:18px 0}section.single{grid-template-columns:minmax(300px,640px) 1fr}
.b{border-inline-end:1px solid #dde2e0;min-width:0}.b span{display:block;padding:6px 12px;font-weight:700;font-size:12px;letter-spacing:.06em;background:#eef1ef}.b+.b span{background:#dff1ea}.b img{width:100%;display:block}
.t{padding:16px 20px}.t h3{margin:0 0 4px;font-size:16px}small{color:#46555e}ul{padding-inline-start:18px;margin:8px 0}li{margin:3px 0}.ok{color:#0b5c45}.bad{color:#a3322a;font-weight:600}
section.mail{grid-template-columns:1fr 1fr}.mail pre{white-space:pre-wrap;margin:0;padding:14px 18px;font:13px/1.5 ui-monospace,monospace}.mail span{display:block;padding:6px 12px;font-weight:700;font-size:12px;background:#eef1ef}.mail div+div span{background:#dff1ea}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;padding:12px}figure{margin:0;background:#fff;border:1px solid #dde2e0;border-radius:10px;overflow:hidden}figure img{width:100%;max-height:340px;object-fit:cover;object-position:top;display:block}figcaption{padding:6px 10px;font-size:12px;color:#46555e}
@media(max-width:1000px){section,section.single,section.mail{grid-template-columns:1fr}}</style>
<header><h1>MARSA change report</h1><div class="sub" style="color:#bfe3dc">${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · before = the last committed build · after = this working tree</div><nav><a href="#log">What changed</a><a href="#flow">Every department, step by step</a><a href="#screens">Other screens</a><a href="#email">Quotation email</a><a href="#open">Not changed</a><a href="#sweep">Screen sweep</a></nav></header><main>${html}</main>`);
console.log('Report:', path.join(out, 'report.html'));
