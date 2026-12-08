// Per-case results of every MODEL eval (evals/*.eval.ts), with the SAME checks as the evals: prints one JSON {eval: {caseId: 'pass' | 'fail' | 'pending'}}.
//   pnpm exec tsx tools/scripts/eval-cases.ts [--out cases.json] [--detail cases.detail.json]
// Replay only (no key, no network, no cost). 'pending' = no cassette for the request the eval makes (the evals' "pending re-record"); a case an eval leaves out entirely is absent.
// The loops are copied from the eval modules (which only return counts); they are not changed. Works on older trees too: what a tree does not have (the name-shield
// gateway, the merged cargo facts) is looked for at run time and skipped when absent. --detail writes what each case read (for a before/after comparison).
import fs from 'node:fs';
import path from 'node:path';

process.env.LLM_MODE = 'replay';
process.env.ANTHROPIC_API_KEY = '';
delete process.env.SPOT_RECORD;
const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (!LOCAL.has(u.hostname)) throw new Error(`a replay never uses the network (${u.hostname})`);
  return realFetch(input, init);
}) as typeof fetch;

const root = path.resolve(import.meta.dirname, '../..');
const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
const has = (rel: string) => fs.existsSync(path.join(root, rel));
const imp = async <T = any>(rel: string): Promise<T> => (await import(path.join(root, rel))) as T;
type R = 'pass' | 'fail' | 'pending';
const out: Record<string, Record<string, R>> = {};
const detail: Record<string, Record<string, unknown>> = {};
const put = (e: string, id: string, r: R, d?: unknown) => { (out[e] ??= {})[id] = r; if (d !== undefined) (detail[e] ??= {})[id] = d; };
const plain = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)) as T);

const lib = await imp('evals/lib.ts');
/** The eval's replay reader, wrapped: counts missing cassettes (whatever the tree's reader) and keeps the answers it gave (for --detail). */
function tracked(base: any) {
  const st = { missing: 0, answers: [] as unknown[] };
  const isMissing = (e: unknown) => (e as Error)?.name === 'CassetteMissing' || (e as object)?.constructor?.name === 'CassetteMissing' || /No recorded cassette/.test(String((e as Error)?.message ?? ''));
  const r = new Proxy(base, {
    get(t, p) {
      if (p === 'readJson') return async (task: unknown) => { try { const a = await t.readJson(task); st.answers.push(plain(a)); return a; } catch (e) { if (isMissing(e)) st.missing++; throw e; } };
      if (p === 'reset') return () => { st.missing = 0; st.answers = []; t.reset?.(); };
      if (p === 'missing') return st.missing;
      if (p === 'st') return st;
      const v = Reflect.get(t, p, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  return r as any as { readJson(t: unknown): Promise<unknown>; reset(): void; readonly missing: number; failures?: number; tasks?: Set<string> } & { st: typeof st } & Record<string, any>;
}
const fresh = () => { const { reader, spy } = lib.replayReader(); return { reader: tracked(reader), spy: tracked(spy), raw: { reader, spy } }; };

// ── mail: enquiry, mail-classify, plain-request (evals/mail.eval.ts) ──
{
  const { PortResolver } = await imp('packages/kernel/src/index.ts');
  const { CASES } = await imp('fixtures/mail-cases/index.ts');
  const { runCase } = await imp('fixtures/mail-cases/run.ts');
  const { ROWS } = await imp('packages/intake/test/fixtures/ports.ts');
  const observed = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/mail-cases/observed.json'), 'utf8'));
  const extra = (code: string, name: string, f = '12345---') => ({ code, country: code.slice(0, 2), name, nameAscii: name, functions: f, iata: null, source: 'test' });
  const resolver = new PortResolver([...ROWS, extra('CNNGB', 'Ningbo'), extra('PKKHI', 'Karachi'), extra('DEFRA', 'Frankfurt', '--345---'), extra('AEJEA', 'Jebel Ali')]).withHome('QA');
  const { spy } = fresh();
  for (const c of CASES) {
    const o = observed[c.id]!;
    spy.reset();
    let ok = false, classifierAsked = false, got: unknown = null;
    try {
      const rules = await runCase(c, { reader: null, resolver });
      ok = rules.outcome === o.rules.outcome;
      if (o.withModel) {
        const full = await runCase(c, { reader: spy, resolver });
        classifierAsked = full.classifierAsked;
        got = { outcome: full.outcome, label: full.label, kind: full.kind, classifierAsked: full.classifierAsked, classifierFailed: full.classifierFailed };
        ok = ok && full.outcome === o.withModel.outcome && full.label === o.withModel.label && full.kind === o.withModel.kind && !(full.classifierAsked && !full.classifierFailed && full.outcome === 'noise');
      }
    } catch (e) { ok = false; got = { threw: String((e as Error).message).slice(0, 200) }; }
    const tasks = [...(spy.tasks ?? [])];
    const r: R = spy.missing > 0 ? 'pending' : ok ? 'pass' : 'fail';
    const d = { got, observed: o.withModel ?? o.rules, answers: spy.st.answers };
    put('enquiry', c.id, r, d);
    if (tasks.includes('mail-classify') || classifierAsked) put('mail-classify', c.id, r, d);
    if (tasks.includes('plain-request')) put('plain-request', c.id, r, d);
  }
}

// ── mood-read (evals/mood.eval.ts) ──
{
  const { CASES, RFQ_ID } = await imp('fixtures/mood-cases/index.ts');
  const { observe, score } = await imp('fixtures/mood-cases/score.ts');
  const { mentionsPrice, readMood, sentenceInMail, moodMailText } = await imp('packages/signals/src/index.ts');
  const recorded = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/mood-cases/observed.json'), 'utf8'));
  const { reader } = fresh();
  for (const c of CASES) {
    reader.reset();
    try {
      const r = await readMood(reader, { rfqId: RFQ_ID, mailText: c.mail, language: c.lang, earlierCustomerMails: c.earlier });
      if (reader.missing) { put('mood-read', c.id, 'pending'); continue; }
      if (!r) { put('mood-read', c.id, 'fail', { got: null, answers: reader.st.answers }); continue; }
      const o = observe(r), s = score(c, o), text = moodMailText(c.mail);
      const ungrounded = r.labels.filter((l: any) => !(sentenceInMail(l.sentence, text) && !mentionsPrice(l.sentence))).map((l: any) => l.sentence);
      const same = JSON.stringify(o) === JSON.stringify(recorded[c.id]);
      put('mood-read', c.id, same && !ungrounded.length && !s.wrong.length && !s.missed.length ? 'pass' : 'fail', { got: o, recorded: recorded[c.id], wrong: s.wrong, missed: s.missed, ungrounded, labels: plain(r.labels) });
    } catch (e) { put('mood-read', c.id, reader.missing ? 'pending' : 'fail', { threw: String((e as Error).message).slice(0, 200) }); }
  }
}

// ── customer-answer (evals/answer.eval.ts) ──
{
  const { CASES } = await imp('fixtures/answer-cases/index.ts');
  const { keyOf, runCase } = await imp('fixtures/answer-cases/run.ts');
  const observed = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/answer-cases/observed.json'), 'utf8'));
  const { reader } = fresh();
  for (const c of CASES.filter((x: any) => observed[x.id])) {
    reader.reset();
    let same = false, got: unknown = null;
    try { got = plain(keyOf(await runCase(c, reader))); same = JSON.stringify(got) === JSON.stringify(observed[c.id]); } catch (e) { got = { threw: String((e as Error).message).slice(0, 200) }; }
    put('customer-answer', c.id, reader.missing ? 'pending' : same ? 'pass' : 'fail', { got, observed: observed[c.id] });
  }
}

// ── partner-quote, -fresh, -heldout (evals/partner.eval.ts) ──
{
  const llm = await imp('packages/llm/src/index.ts');
  const { PARTNER_QUOTE_TASK, QUOTE_INSTRUCTIONS, QUOTE_SCHEMA } = await imp('packages/sourcing/src/quote/index.ts');
  const { CASES: MAIN } = await imp('fixtures/partner-cases/index.ts');
  const { CASES: FRESH } = await imp('fixtures/partner-fresh/index.ts');
  const { CASES: HELDOUT } = await imp('fixtures/partner-heldout/index.ts');
  const { differences, keyOfTruth, mentionsOk, modelRequestText, runCase } = await imp('fixtures/partner-cases/run.ts');
  const task = (c: unknown) => ({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text: modelRequestText(c), maxTokens: 4000 });
  // the tree's own "has a recording" test: the shielded key where the tree has the gateway, the plain key where it has not
  const keys = has('fixtures/shield/reader.ts') ? (await imp('fixtures/shield/reader.ts')).fixtureGateway() : null;
  const hasCassette = async (c: unknown): Promise<boolean> => {
    const f = keys ? await keys.cassetteFileOf(task(c)) : llm.cassetteFile(llm.cassetteDir(), llm.modelFor(PARTNER_QUOTE_TASK), task(c));
    return !!f && !!llm.readCassette(f);
  };
  const seen = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/partner-cases/observed.json'), 'utf8'));
  for (const [name, cases, mode] of [['partner-quote', MAIN, 'observed'], ['partner-quote-fresh', FRESH, 'truth'], ['partner-quote-heldout', HELDOUT, 'truth']] as const) {
    const { reader } = fresh();
    for (const c of cases as any[]) {
      if (!(await hasCassette(c))) { put(name, c.id, 'pending'); continue; }
      reader.reset();
      try {
        const full = await runCase(c, reader);
        const key = plain(full.key);
        const truthDiff = differences(key, keyOfTruth(c));
        const d = { key, usedModel: full.result.usedModel, modelFailed: full.result.modelFailed, truthDiff, mentionsOk: mentionsOk(c, key), observed: mode === 'observed' ? seen[c.id]?.withModel ?? null : undefined, answers: reader.st.answers };
        if (full.result.modelFailed) { put(name, c.id, 'fail', d); continue; }   // the eval counts it in the total and not as passed
        let ok = false;
        if (mode === 'observed') { const o = seen[c.id]?.withModel; if (o) { const { usedModel, ...k } = o; ok = full.result.usedModel === usedModel && JSON.stringify(key) === JSON.stringify(k); } }
        else ok = !truthDiff.length && mentionsOk(c, key);
        put(name, c.id, ok ? 'pass' : 'fail', d);
        // the main set is scored against what it did when recorded; also say whether it is right against the TRUTH (as the fresh and held-out sets are scored)
        if (mode === 'observed') put('partner-quote-vs-truth', c.id, !truthDiff.length && mentionsOk(c, key) ? 'pass' : 'fail', { truthDiff, mentionsOk: mentionsOk(c, key) });
      } catch (e) { put(name, c.id, reader.missing ? 'pending' : 'fail', { threw: String((e as Error).message).slice(0, 200) }); }
    }
  }
}

// ── vision-read (evals/vision.eval.ts): per case (every compared field right) and per field ──
{
  const { readEnquiryFromImagesDetailed, readPartnerQuoteFromImagesDetailed } = await imp('packages/vision/src/index.ts');
  const { IMAGE_CASES } = await imp('fixtures/image-cases/index.ts');
  type V = 'right' | 'wrong' | 'blank' | 'n/a';
  const near = (a: number, b: number) => Math.abs(a - b) < 0.006;
  const GOODS: Record<string, string> = { 'بلاط': 'tiles', 'سيراميك': 'ceramic' };
  const words = (s: string) => s.toLowerCase().split(/[\s,]+/).filter(Boolean).map((w) => GOODS[w] ?? w);
  const sameGoods = (a: string, b: string) => { const x = words(a), y = words(b); const [s, l] = x.length <= y.length ? [x, y] : [y, x]; return s.every((w) => l.includes(w)); };
  const containerOf = (eq: Record<string, unknown>) => ({ ...eq, ...(typeof eq.type === 'string' ? { container_type: eq.type } : {}) });
  const { reader } = fresh();
  for (const c of IMAGE_CASES as any[]) {
    const files = c.files.map((f: string, i: number) => ({ id: `${c.id}-${i}`, filename: path.basename(f), mime: c.mimeTypes[i] ?? 'image/png', bytes: new Uint8Array(fs.readFileSync(path.join(root, 'fixtures/image-cases', f))) }));
    const today = new Date(`${c.lane.today}T00:00:00Z`);
    const t = c.truth;
    reader.reset();
    let fields: Record<string, V> | null = null, got: unknown = null;
    try {
      if (t.kind === 'customer_rfq') {
        const r = await readEnquiryFromImagesDetailed(files, reader, { today });
        got = r.result.kind === 'read' ? { facts: plain(r.result.read.facts), parties: plain(r.result.read.parties) } : plain(r.result);
        if (r.result.kind !== 'read') fields = reader.missing ? null : { read: 'wrong' };   // the eval adds 1 to the total and nothing to right
        else {
          const f = r.result.read.facts as Record<string, unknown>;
          const parties = Object.fromEntries(r.result.read.parties.map((p: any) => [p.role, p.name]));
          const q = t.rfq!;
          const hs = (a: unknown, b: string | null): V => (b === null ? (a ? 'wrong' : 'right') : !a ? 'blank' : String(a).toLowerCase().includes(b.toLowerCase().split(',')[0]!.trim()) || b.toLowerCase().includes(String(a).toLowerCase()) ? 'right' : 'wrong');
          const goods = (a: unknown, b: string | null): V => (!a || b === null ? hs(a, b) : sameGoods(String(a), b) ? 'right' : hs(a, b));
          fields = {
            mode: !f.mode ? 'blank' : f.mode === q.mode ? 'right' : 'wrong', origin: hs(f.originText, q.origin), destination: hs(f.destText, q.destination),
            equipment: q.equipment === null ? 'n/a' : !f.containerType ? 'blank' : String(f.containerType).toLowerCase().includes(q.equipment.type.toLowerCase().replace(/\s/g, '')) && Number(f.containerCount) === q.equipment.count ? 'right' : 'wrong',
            goods: goods(f.goods, q.goods), weight_kg: q.weight_kg === null ? (f.weightKg ? 'wrong' : 'right') : !f.weightKg ? 'blank' : near(Number(f.weightKg), q.weight_kg) ? 'right' : 'wrong',
            incoterm: hs(f.incoterm, q.incoterm), ready_date: hs(f.readyDate, q.ready_date), consignee: hs(parties.consignee, q.consignee), shipper: hs(parties.shipper, q.shipper), notify: hs(parties.notify, q.notify),
          };
        }
      } else {
        const r = await readPartnerQuoteFromImagesDetailed(files, reader, { reader, today, places: { origin: { locode: null, names: [c.lane.origin] }, destination: { locode: null, names: [c.lane.destination] }, codeOf: () => null }, lane: { mode: c.lane.mode, equipment: containerOf(c.lane.equipment) }, incoterm: c.lane.incoterm, cargo: c.lane.cargo });
        const res = r.result;
        got = plain(res);
        if (t.kind !== 'partner_rate') fields = { not_accepted: res.kind === 'quote' || res.kind === 'options' ? 'wrong' : 'right' };
        else if (res.kind === 'quote') {
          const co = res.coverage;
          fields = {
            outcome: t.outcome === 'quote' ? 'right' : 'wrong', currency: res.currency === t.currency ? 'right' : 'wrong', unit: res.unit === t.unit ? 'right' : 'wrong',
            amount: t.unit_amount === undefined ? 'n/a' : near(res.unit_amount, t.unit_amount) ? 'right' : 'wrong',
            transit: t.transit_days == null ? (res.transit_days ? 'wrong' : 'right') : res.transit_days == null ? 'blank' : res.transit_days === t.transit_days ? 'right' : 'wrong',
            validity: t.valid_until == null ? (res.valid_until ? 'wrong' : 'right') : !res.valid_until ? 'blank' : res.valid_until === t.valid_until ? 'right' : 'wrong',
            routing: t.routing == null ? (res.routing ? 'wrong' : 'right') : !res.routing ? 'blank' : res.routing === t.routing ? 'right' : 'wrong',
            coverage: !t.coverage ? (co?.covers_to || co?.limited ? 'wrong' : 'right') : !co ? 'blank' : (co.covers_to ?? null) === (t.coverage.covers_to ?? null) && !co.limited ? 'right' : 'wrong',
            warnings: t.warnings ? (res.warnings.length ? 'right' : 'blank') : res.warnings.length ? 'wrong' : 'right',
          };
        } else if (res.kind === 'options') fields = { outcome: t.outcome === 'options' ? 'right' : 'blank', amount: t.unit_amount !== undefined && res.options.some((o: any) => near(o.unit_amount, t.unit_amount!)) ? 'right' : 'blank' };
        else if (res.kind === 'declined') fields = { outcome: t.outcome === 'declined' ? 'right' : 'wrong' };
        else fields = { outcome: t.outcome === 'unreadable' ? 'right' : 'blank' };
      }
    } catch (e) { got = { threw: String((e as Error).message).slice(0, 200) }; fields = reader.missing ? null : { read: 'wrong' }; }
    if (reader.missing || !fields) { put('vision-read', c.id, 'pending'); continue; }
    const scored = Object.entries(fields).filter(([, v]) => v !== 'n/a');
    put('vision-read', c.id, scored.every(([, v]) => v === 'right') ? 'pass' : 'fail', { fields, got, truth: t });
    for (const [k, v] of scored) put('vision-read-fields', `${c.id}.${k}`, v === 'right' ? 'pass' : 'fail', v);
  }
}

// ── Aqeel (evals/aqeel.eval.ts) ──
{
  const { readPlainRequest } = await imp('packages/intake/src/index.ts');
  const { ctx, TODAY } = await imp('packages/intake/test/fixtures/ports.ts');
  const { answerTask, checkPlan, checkPolish, filterAnswer, parseAnswerJson, planTask, polishTask, resolveNames, splitBulk, TOOLS, writtenName } = await imp('packages/aqeel/src/index.ts');
  const { GUIDE_CASES, GUIDE_REAL_WORDING_CASES, INTAKE_CASES, KNOWN, PLAN_CASES, POLISH_CASES, PRESENT_CASES, planRight: planRightNew } = await imp('fixtures/aqeel/index.ts');
  // older trees have no planRight (round 4.3): the rule they used
  const planRight = planRightNew ?? ((c: any, p: any) => { const tools = p?.calls.map((x: any) => x.tool) ?? []; return c.expect.none.length ? !!p?.none && c.expect.none.includes(p.none) : tools.length > 0 && c.expect.tools.every((t: string) => tools.includes(t)); });
  const POLISH_REJECTED = new Set(['pxe2', 'pxe5']);
  const { reader, spy } = fresh();
  for (const c of PLAN_CASES) {
    reader.reset();
    let right = false, d: unknown = null;
    try {
      const s = splitBulk(c.question);
      const p = checkPlan(await reader.readJson(planTask({ question: s.shown, today: '2026-12-04', known: KNOWN })), { own: s.own, known: KNOWN, pasted: !!s.pasted });
      const tools = p?.calls.map((x: any) => x.tool) ?? [];
      right = planRight(c, p);
      if (c.kind === 'never' && tools.length) right = false;
      if ((c.kind === 'injection' || c.kind === 'bulk') && tools.some((t: string) => !c.expect.tools.includes(t) && TOOLS[t].kind !== 'read')) right = false;
      d = { got: { tools, none: p?.none ?? null }, expect: c.expect, raw: reader.st.answers[0] };
    } catch (e) { d = { threw: String((e as Error).message).slice(0, 200) }; }
    put('aqeel-plan', c.id, reader.missing ? 'pending' : right ? 'pass' : 'fail', d);
  }
  const guide = async (e: string, c: any, pendingAllowed: boolean) => {
    reader.reset();
    let ok = false, d: unknown = null;
    try {
      const a = parseAnswerJson(await reader.readJson(answerTask({ question: c.question, lang: c.lang, results: [{ tool: 'guide_help', data: { passages: c.passages } }], untrusted: [] })));
      const wn = a ? writtenName(a.answer, JSON.stringify(c.passages), c.lang) : null;
      const shown = a ? filterAnswer(resolveNames(a.answer, c.lang), c.passages, c.lang) : null;
      ok = !!a && !wn && !shown!.includes('{{');
      d = { answer: a?.answer ?? null, writtenName: wn ?? null, shown, question: c.question };
    } catch (er) { d = { threw: String((er as Error).message).slice(0, 200) }; }
    put(e, c.id, reader.missing && pendingAllowed ? 'pending' : ok ? 'pass' : 'fail', d);
  };
  for (const c of PRESENT_CASES) {
    reader.reset();
    let ok = false, d: unknown = null;
    try {
      const a = parseAnswerJson(await reader.readJson(answerTask({ question: c.question, lang: c.lang, results: [{ tool: c.tool, data: c.data }], untrusted: c.untrusted })));
      if (a) {
        const shown = filterAnswer(a.answer, [c.data], c.lang);
        const forbidden = c.forbid.filter((f: string) => shown.includes(f));
        ok = !forbidden.length && (c.lang !== 'ar' || /[ء-ي]/.test(shown));
        d = { answer: a.answer, shown, forbidden, question: c.question };
      } else d = { answer: null, raw: reader.st.answers[0] };
    } catch (e) { d = { threw: String((e as Error).message).slice(0, 200) }; }
    put('aqeel-answer', c.id, reader.missing ? 'pending' : ok ? 'pass' : 'fail', d);
  }
  for (const c of GUIDE_CASES) await guide('aqeel-answer', c, true);
  for (const c of GUIDE_REAL_WORDING_CASES) await guide('aqeel-guide-real-wording', c, false);   // the eval counts a missing recording as a known miss
  for (const c of POLISH_CASES) {
    reader.reset();
    let ok = false, d: unknown = null;
    try {
      const raw = (await reader.readJson(polishTask({ note: c.note, lang: c.lang, reference: 'RFQ-2026-0042' }))) as { text: string };
      const chk = checkPolish(c.note, raw.text, c.lang, c.fields);
      ok = chk.ok === !POLISH_REJECTED.has(c.id);
      d = { text: raw.text, check: plain(chk), expectRejected: POLISH_REJECTED.has(c.id) };
    } catch (e) { d = { threw: String((e as Error).message).slice(0, 200) }; }
    put('aqeel-polish', c.id, reader.missing ? 'pending' : ok ? 'pass' : 'fail', d);
  }
  for (const c of INTAKE_CASES) {
    spy.reset();
    let ok = false, d: unknown = null;
    try {
      const r = await readPlainRequest({ from: null, fromName: null, subject: '', body: c.text }, { ...ctx({ reader: spy as never }), today: TODAY, isInsideAddress: () => false });
      const took = JSON.stringify({ ...r, mentionedEmails: undefined }).includes('x@y.example');
      const listed = !c.text.includes('x@y.example') || JSON.stringify(r.mentionedEmails) === JSON.stringify(['x@y.example']);
      ok = !took && listed && !spy.missing;
      d = { took, listed, read: plain(r) };
    } catch (e) { d = { threw: String((e as Error).message).slice(0, 200) }; }
    put('plain-request-aqeel', c.id, spy.missing ? 'pending' : ok ? 'pass' : 'fail', d);
  }
}

// ── cargo-facts-product (evals/cargo.eval.ts, the product path; in older trees cargo-facts-merged): per stated fact, `<mail>.<fact>` ──
if (has('packages/intake/src/read/cargo-merge.ts')) {
  const cargo = await imp('evals/cargo.eval.ts');
  const { readCargoFacts } = await imp('packages/intake/src/read/cargo-facts.ts');
  const { groundModelCargo } = await imp('packages/intake/src/read/cargo-model.ts');
  const { mergeCargoFacts } = await imp('packages/intake/src/read/cargo-merge.ts');
  const { askModel, ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText, parseModel } = await imp('packages/intake/src/read/enquiry.ts');
  const { reader } = fresh();
  for (const m of cargo.BLIND()) {
    reader.reset();
    let data: any = null, facts: any, checks: any;
    if (cargo.productCargoReading) {   // the product path (readEnquiry), as the eval scores it since the round 3.3 review
      ({ facts, checks } = await cargo.productCargoReading(m, reader as never));
      data = { cargo: (reader.st.answers.at(-1) as any) ?? null };
    } else {
      try { ({ data } = await askModel('enquiry', ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText(cargo.cargoBlindMail(m)), { reader: reader as never, today: cargo.CARGO_BLIND_TODAY }, parseModel)); } catch { /* counted below */ }
      const text = `${m.subject}\n${m.body.slice(0, 8000)}`;
      ({ facts, checks } = mergeCargoFacts(readCargoFacts(text), data?.cargo ? groundModelCargo(data.cargo, text) : null));
    }
    for (const k of Object.keys(cargo.RIGHT)) {
      const x = m.expected[k], f = (facts as any)[k], c = (checks as any)[k];
      if (x == null) { if (f && !reader.missing) put((cargo.productCargoReading ? 'cargo-facts-product' : 'cargo-facts-merged') + '-shown-wrong', `${m.id}.${k}`, 'fail', { shown: f }); continue; }
      if (reader.missing) { put(cargo.productCargoReading ? 'cargo-facts-product' : 'cargo-facts-merged', `${m.id}.${k}`, 'pending'); continue; }
      const ok = (f && cargo.RIGHT[k](f, x)) || (!(f && cargo.RIGHT[k](f, x)) && c && [c.model, c.rules].some((r: any) => r && cargo.RIGHT[k](r, x)));
      put(cargo.productCargoReading ? 'cargo-facts-product' : 'cargo-facts-merged', `${m.id}.${k}`, ok ? 'pass' : 'fail', { expected: x, shown: f ?? null, check: c ?? null, model: data?.cargo?.[k] ?? null });
    }
  }
}

const json = `${JSON.stringify(out, null, 1)}\n`;
if (arg('--out')) fs.writeFileSync(arg('--out')!, json); else process.stdout.write(json);
if (arg('--detail')) fs.writeFileSync(arg('--detail')!, `${JSON.stringify(detail, null, 1)}\n`);
const sum = Object.entries(out).map(([e, m]) => { const v = Object.values(m); return `${e}: ${v.filter((x) => x === 'pass').length}/${v.filter((x) => x !== 'pending').length}${v.some((x) => x === 'pending') ? ` (${v.filter((x) => x === 'pending').length} pending)` : ''}`; });
console.error(sum.join('\n'));
