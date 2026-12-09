// Builds the 10 SYNTHETIC images with planted names (round 4.1, decision 70) from the blind-set writer's draft, into fixtures/image-cases-planted/:
//   pnpm exec tsx tools/scripts/make-planted-image-cases.ts [fixtures/image-cases-planted/source/images-planted-10.json]
// The draft is written by the blind-set writer from docs/records/blind-brief/images-planted-10.md (it never sees this script or how the product reads images). Each page's HTML is rendered by
// Chrome (no network: every request is refused; no script runs in the page), then degraded by make-image-cases.ts's own seeded pipeline according to its "look".
// Writes files/<id>.jpg|png, index.ts (PLANTED_CASES) and dictionary.ts (PLANTED_DICTIONARY: the fixture records plus the planted customer, partner and colleague records, so the names are
// "the company's records" for these cases). No model is called, no .env is read. Needs Chrome (PDF_CHROME_PATH or the usual places).
import fs from 'node:fs';
import path from 'node:path';
import type { ImageLane, ImageTruth } from '../../fixtures/image-cases/types.ts';
import type { PlantedCase, PlantedItem, PlantedKind } from '../../fixtures/image-cases-planted/types.ts';
import { CHROME, chromium, MAX_BYTES, page, PIPE } from './make-image-cases.ts';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = process.env.PLANTED_OUT ? path.resolve(process.env.PLANTED_OUT) : path.join(ROOT, 'fixtures/image-cases-planted');   // PLANTED_OUT: a trial render elsewhere
const DRAFT = path.resolve(ROOT, process.argv[2] ?? 'fixtures/image-cases-planted/source/images-planted-10.json');
const KINDS: readonly PlantedKind[] = ['typed', 'letterhead', 'logo', 'stamp', 'handwriting'];
type Step = Record<string, unknown> & { op: string };
const LOOKS: Record<string, { steps: Step[]; fmt: 'jpeg' | 'png'; q: number }> = {
  clean: { steps: [], fmt: 'png', q: 1 },
  screenshot: { steps: [], fmt: 'png', q: 1 },
  scan: { steps: [{ op: 'resize', w: 1050 }, { op: 'gray' }, { op: 'contrast', c: 1.2, b: -4 }, { op: 'noise', amt: 5, mono: true }, { op: 'speckle', n: 250, rmax: 1.2, light: 0.2 }, { op: 'blur', r: 0.5 }], fmt: 'jpeg', q: 0.6 },
  fax: { steps: [{ op: 'resize', w: 1000 }, { op: 'gray' }, { op: 'contrast', c: 1.3, b: -6 }, { op: 'lowres', f: 1.25 }, { op: 'noise', amt: 12, mono: true }, { op: 'speckle', n: 500, rmax: 1.4, light: 0.2 }], fmt: 'jpeg', q: 0.6 },
  'phone-photo': { steps: [{ op: 'perspective', w: 1100, h: 1450, corners: [[80, 70], [1030, 100], [1010, 1370], [60, 1340]], bg: [70, 70, 75], tex: 4 }, { op: 'light', deg: 110, f0: 1.1, f1: 0.8 }, { op: 'vignette', k: 0.3 }, { op: 'blur', r: 0.9, bg: '#444' }, { op: 'noise', amt: 5 }], fmt: 'jpeg', q: 0.8 },
};

interface Draft { id: string; group: string; look: string; page: { width: number; height: number; dir?: 'ltr' | 'rtl' }; html: string; lane: ImageLane; truth: ImageTruth; planted: PlantedItem[]; notes: string }

/** The text a page shows (tags and styles out, the usual entities decoded), for the check that every planted text is on its page. */
const shownText = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');

/** Problems with the draft (an empty list when it can be rendered). */
export function checkDraft(drafts: Draft[]): string[] {
  const out: string[] = [];
  if (drafts.length !== 10) out.push(`expected 10 pages, found ${drafts.length}`);
  for (const d of drafts) {
    if (!/^pl\d{2}$/.test(d.id)) out.push(`${d.id}: id is not plNN`);
    if (!LOOKS[d.look]) out.push(`${d.id}: unknown look "${d.look}"`);
    if (/<script|<img|<link|<iframe|url\(\s*['"]?https?:/i.test(d.html)) out.push(`${d.id}: the page must not hold scripts, images, links or remote URLs`);
    if (!['partner_rate', 'customer_rfq'].includes(d.truth?.kind)) out.push(`${d.id}: truth.kind must be partner_rate or customer_rfq`);
    const shown = shownText(d.html);
    for (const p of d.planted ?? []) {
      if (!KINDS.includes(p.kind)) out.push(`${d.id}: planted "${p.text}" has an unknown kind ${p.kind}`);
      if (!shown.includes(p.text.replace(/\s+/g, ' '))) out.push(`${d.id}: planted "${p.text}" is not written on the page as given`);
    }
  }
  return out;
}

/** The records the planted names stand for, merged into the fixture records: the planted customer, partner and colleague become the company's own records for these cases. */
function dictionarySource(drafts: Draft[]): string {
  const all = drafts.flatMap((d) => d.planted);
  const uniq = <T,>(xs: T[]) => [...new Set(xs)];
  const kindOf = (r: PlantedItem['role']) => (r === 'customer' ? 'CUSTOMER' : r === 'partner' ? 'PARTNER' : 'COLLEAGUE');
  const customers = uniq(all.filter((p) => p.role === 'customer' && p.what === 'company').map((p) => p.text));
  const partners = uniq(all.filter((p) => p.role === 'partner' && p.what === 'company').map((p) => p.text));
  const own = uniq(all.filter((p) => p.role === 'colleague' && p.what === 'company').map((p) => p.text));
  const persons = uniq(all.filter((p) => p.what === 'person').map((p) => `${kindOf(p.role)}\u0000${p.text}`)).map((k) => k.split('\u0000') as [string, string]);
  const emails = uniq(all.filter((p) => p.what === 'email').map((p) => `${kindOf(p.role)}\u0000${p.text.toLowerCase()}`)).map((k) => k.split('\u0000') as [string, string]);
  const phones = uniq(all.filter((p) => p.what === 'phone').map((p) => `${kindOf(p.role)}\u0000${p.text}`)).map((k) => k.split('\u0000') as [string, string]);
  const j = (x: unknown) => JSON.stringify(x);
  return `// Generated by tools/scripts/make-planted-image-cases.ts. Do not edit by hand.
// The fixture records plus the planted customer, partner and colleague records of the 10 planted image cases (round 4.1): what "the company's records" hold for those cases.
import { buildDictionary, type Dictionary, type DictionaryRecords } from '../../packages/llm/src/index.ts';
import { FIXTURE_RECORDS } from '../shield/dictionary.ts';

export const PLANTED_RECORDS: DictionaryRecords = {
  ...FIXTURE_RECORDS,
  customers: [...(FIXTURE_RECORDS.customers ?? []), ...${j(customers.map((name, i) => ({ id: `planted-customer-${i + 1}`, name })))}],
  partners: [...(FIXTURE_RECORDS.partners ?? []), ...${j(partners.map((name, i) => ({ id: `planted-partner-${i + 1}`, name })))}],
  ownCompany: [...(FIXTURE_RECORDS.ownCompany ?? []), ...${j(own.map((name, i) => ({ id: `planted-own-${i + 1}`, name })))}],
  persons: [...(FIXTURE_RECORDS.persons ?? []), ...${j(persons.map(([kind, name], i) => ({ id: `planted-person-${i + 1}`, name, kind })))}],
  emails: [...(FIXTURE_RECORDS.emails ?? []), ...${j(emails.map(([kind, address]) => ({ address, kind })))}],
  phones: [...(FIXTURE_RECORDS.phones ?? []), ...${j(phones.map(([kind, phone]) => ({ phone, kind })))}],
  ownDomains: [...(FIXTURE_RECORDS.ownDomains ?? []), 'marsa-logistics.test'],
} as DictionaryRecords;
export const PLANTED_DICTIONARY: Dictionary = buildDictionary(PLANTED_RECORDS);
`;
}

async function main(): Promise<void> {
  if (!fs.existsSync(DRAFT)) throw new Error(`No draft at ${path.relative(ROOT, DRAFT)}: the blind-set writer writes it from docs/records/blind-brief/images-planted-10.md.`);
  const drafts = JSON.parse(fs.readFileSync(DRAFT, 'utf8')) as Draft[];
  const problems = checkDraft(drafts);
  if (problems.length) { console.error(`The draft cannot be rendered as it is (fix the draft, never the truth):\n  ${problems.join('\n  ')}`); process.exitCode = 2; return; }
  if (!CHROME) throw new Error('No Chrome found: set PDF_CHROME_PATH.');
  const browser = await chromium.launch({ headless: true, executablePath: CHROME, chromiumSandbox: false });
  const pipe = await browser.newPage();
  fs.rmSync(path.join(OUT, 'files'), { recursive: true, force: true }); fs.mkdirSync(path.join(OUT, 'files'), { recursive: true });
  const cases: PlantedCase[] = [];
  try {
    for (const [i, d] of drafts.entries()) {
      const ctx = await browser.newContext({ viewport: { width: d.page.width, height: d.page.height }, deviceScaleFactor: d.look === 'screenshot' && d.page.width < 600 ? 2 : 1.5, javaScriptEnabled: false });
      await ctx.route('**/*', (r: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => (r.request().url().startsWith('data:') || r.request().url() === 'about:blank' ? r.continue() : r.abort()));
      const pg = await ctx.newPage();
      await pg.setContent(page('', d.html, d.page.dir ?? 'ltr'), { waitUntil: 'load' });
      await pg.waitForTimeout(150);   // fonts (the Arabic one is inline)
      const shot = await pg.screenshot({ type: 'png', clip: { x: 0, y: 0, width: d.page.width, height: d.page.height } });
      await ctx.close();
      const look = LOOKS[d.look]!;
      const spec = { steps: look.steps, fmt: look.fmt, q: look.q, seed: 400 + i, max: MAX_BYTES };
      const b64 = (await pipe.evaluate(`(${PIPE})(${JSON.stringify(`data:image/png;base64,${shot.toString('base64')}`)}, ${JSON.stringify(spec)})`)) as string;
      const name = `${d.id}.${look.fmt === 'jpeg' ? 'jpg' : 'png'}`;
      fs.writeFileSync(path.join(OUT, 'files', name), Buffer.from(b64, 'base64'));
      cases.push({ id: d.id, group: d.group, files: [`files/${name}`], mimeTypes: [look.fmt === 'jpeg' ? 'image/jpeg' : 'image/png'], truth: d.truth, lane: { ...d.lane, today: d.lane.today ?? '2026-12-01' }, notes: d.notes, planted: d.planted });
    }
  } finally { await browser.close(); }
  fs.writeFileSync(path.join(OUT, 'index.ts'), `// Generated by tools/scripts/make-planted-image-cases.ts from the blind-set writer's draft. Do not edit by hand.\nimport type { PlantedCase } from './types.ts';\n\nexport const PLANTED_CASES: PlantedCase[] = ${JSON.stringify(cases, null, 2)};\n`);
  fs.writeFileSync(path.join(OUT, 'dictionary.ts'), dictionarySource(drafts));
  const byKind = Object.fromEntries(KINDS.map((k) => [k, cases.flatMap((c) => c.planted).filter((p) => p.kind === k).length]));
  console.log(`wrote ${cases.length} planted cases into ${path.relative(ROOT, OUT)}; planted items by kind ${JSON.stringify(byKind)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
