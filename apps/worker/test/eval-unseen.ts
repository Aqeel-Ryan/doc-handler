// Runs an UNSEEN set of inbound mails through the real inbound path, once with the rules only and once with the live model, and scores each case
// against the set's answer key. Each case runs against a fresh company holding the set's fixture jobs; the company is purged afterwards.
// Nothing is tuned here: this only measures.   pnpm eval:unseen <folder> [--mode rules|live|both] [--only E01,A09] [--out results.json]
// With --mode live the mails' text goes to the model provider (docs/reference/DECISIONS.md D-08): use fictional sets only.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPool, purgeTenantData, withTenant } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { parseEml } from '@marsa/mail';
import { createDeps } from '@marsa/module-consistency';
import { createJob, handleInboundMail, hashId, type Actor, type InboundOutcome } from '@marsa/module-workflow';
import { attachmentsToText, jsonReaderFromEnv } from '@marsa/platform';
import { createUser } from '@marsa/access';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { senderCheck } from '../src/sales.ts';

loadEnv();
const dir = process.argv[2] ?? '';
if (!dir) { console.error('usage: pnpm eval:unseen <folder> [--mode rules|live|both] [--only E01,A09] [--out file]'); process.exit(1); }
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const modeArg = arg('--mode') ?? 'both';
const only = arg('--only')?.split(',');
const fixture = JSON.parse(readFileSync(join(dir, 'fixture_jobs.json'), 'utf8')) as { own_mailbox: string; trusted_authserv_id: string; today: string; jobs: Array<Record<string, any>> };
const expected = (JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Array<Record<string, any>>).filter((c) => !only || only.includes(c.case));
const NOW = new Date(`${fixture.today}T08:00:00Z`);
const deps = await createDeps({ queue: { enqueue: async () => undefined } as never });
const owner = createPool(process.env.DATABASE_OWNER_URL);
const liveReader = jsonReaderFromEnv();
const modes = (modeArg === 'both' ? ['rules', 'live'] : [modeArg]) as Array<'rules' | 'live'>;
if (modes.includes('live') && !liveReader) { console.error('The live reader is off (LLM_MODE=live and a key are needed).'); process.exit(1); }

const COUNTRY: Record<string, string> = { shanghai: 'CN', ningbo: 'CN', 'jebel ali': 'AE', mundra: 'IN', 'nhava sheva': 'IN' };
const port = (p: string | null) => (p ? p.replace(/\s+port$/i, '') : null);
const STAFF = ['arjun@marsa.example'];

/** The fixture jobs, as the product would hold them. Returns reference -> job id. */
async function load(tenantId: string): Promise<{ jobs: Map<string, string>; userId: string }> {
  return withTenant(deps.db, tenantId, async (tx) => {
    const userId = await createUser(tx, { email: fixture.own_mailbox, displayName: 'Sales mailbox', role: 'staff', password: 'correct horse battery', department: 'sales' } as never, 'eval');
    for (const s of STAFF) await createUser(tx, { email: s, displayName: 'Staff', role: 'staff', password: 'correct horse battery', department: 'sales' } as never, 'eval');
    const actor: Actor = { label: `user:${userId}`, userId, role: 'staff', functions: ['sales'] } as Actor;
    const jobs = new Map<string, string>();
    const partner = async (name: string, email: string) => (await tx.query(`INSERT INTO freight_partner (tenant_id, name, emails, country) VALUES (app_current_tenant(), $1, $2, 'CN') ON CONFLICT (tenant_id, lower(btrim(name))) DO UPDATE SET emails = EXCLUDED.emails RETURNING id`, [name, [email]])).rows[0].id as string;
    // A fixture message "we sent earlier". Nothing is sent: the row is made as a draft (the only way code may create a message) and then marked as the
    // set's starting state, in a throwaway company, exactly as the tests do. The send door is never touched.
    const sent = async (jobId: string, kind: string, rfc: string, to: string[], partnerId: string | null = null) => {
      const id = (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'fixture', 'eval') RETURNING id`, [jobId, kind, partnerId, to, `[fixture] ${kind}`])).rows[0].id as string;
      await tx.query(`UPDATE job_message SET status = 'sent', sent_at = $2, rfc_message_id = $3, rfc_message_id_hash = $4 WHERE id = $1`, [id, NOW, rfc, hashId(rfc)]);
      return id;
    };
    for (const j of fixture.jobs) {
      const eq = /^(\d+)\s*x\s*(20|40|45)\s*(GP|HC|DC|RF)?$/i.exec(j.equipment ?? '');
      const job = await createJob(tx, actor, {
        customer_name: j.customer, customer_email: j.contacts[0], direction: 'import', mode: eq ? 'FCL' : null,
        origin_port: port(j.origin), origin_country: COUNTRY[String(j.origin ?? '').toLowerCase()] ?? null, destination_port: j.destination && /hamad|doha port/i.test(j.destination) ? port(j.destination) : null, destination_country: 'QA',
        commodity: j.commodity, container_count: eq ? +eq[1]! : null, container_type: eq ? `${eq[2]}${(eq[3] ?? 'GP').toUpperCase()}` : null, weight_kg: j.gross_weight_kg ?? null, incoterm: j.incoterm ?? null, ready_date: j.ready_date ?? null,
      } as never, { now: NOW });
      const ids = [...(j.containers ?? []), j.booking_no, j.bl_no].filter(Boolean);
      const details: Record<string, unknown> = { ids, customer_ref: j.customer_ref ?? null, fixture: j.job };
      if (j.open_questions) details.open_questions = { ambiguities: [{ field: 'destination_port', said: 'Doha', options: [{ value: 'Doha', label: 'Doha (QADOH)' }, { value: 'Hamad', label: 'Hamad (QAHMD)' }], note: '“Doha” could be more than one port' }], assumptions: [] };
      const sales = j.stage === 'sales';
      const stage = sales ? ({ rate_requests_sent: 'sourcing', quotation_sent: 'awaiting', waiting_on_customer: 'enquiry' } as Record<string, string>)[j.sub_stage] ?? 'enquiry' : 'in_transit';
      await tx.query(`UPDATE job SET reference = $2, stage = $3, current_department = $4, status = $5, details = details || $6::jsonb WHERE id = $1`, [job.id, j.job, j.stage === 'closed' ? 'booked' : stage, sales || j.stage === 'closed' ? 'sales' : 'operations', j.stage === 'closed' ? 'done' : 'open', JSON.stringify(details)]);
      jobs.set(j.job, job.id);
      await tx.query(`INSERT INTO job_mail (tenant_id, message_id_hash, job_id, role, classified_as, from_addr, linked_by) VALUES (app_current_tenant(), $1, $2, 'enquiry', 'new_enquiry', $3, 'fixture')`, [hashId(j.thread_root), job.id, j.contacts[0]]);
      for (const p of j.partner_requests ?? []) await sent(job.id, 'rfq', p.message_id, [p.email], await partner(p.partner, p.email));
      for (const m of j.our_messages ?? []) {
        const kind = /<ask-/.test(m) ? 'enquiry_clarification' : /<quo-/.test(m) ? 'customer_quote' : /<bkg-/.test(m) ? 'booking_confirmation' : 'status_update';
        const mid = await sent(job.id, kind, m, j.contacts);
        if (kind === 'customer_quote' && j.stage === 'sales') {
          // A quotation is out: the partner quote it was built on and the quotation itself, so an answer can be acted on as in production.
          const pid = await partner(`Fixture carrier ${j.job}`, `rates-${j.job.toLowerCase()}@fixture-carrier.example`);
          const q = (await tx.query(`INSERT INTO partner_quote (tenant_id, job_id, partner_id, currency, unit_amount, unit, total_amount, status, notes) VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 'lump_sum', 1000, 'selected', 'Entered by hand by eval') RETURNING id`, [job.id, pid])).rows[0].id;
          await tx.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [job.id, q]);
          await tx.query(`INSERT INTO customer_quote (tenant_id, job_id, partner_quote_id, currency, cost_amount, margin_pct, sell_amount, status, message_id) VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 10, 1100, 'sent', $3)`, [job.id, q, mid]);
        }
      }
    }
    return { jobs, userId };
  });
}

const snapshot = (tenantId: string) => withTenant(deps.db, tenantId, async (tx) => ({
  jobs: (await tx.query(`SELECT id, reference, status, stage, current_department, origin_port, origin_country, destination_port, destination_country, mode, container_type, container_count, weight_kg, volume_cbm, incoterm, to_char(ready_date, 'YYYY-MM-DD') AS ready_date, commodity, customer_email, details FROM job ORDER BY created_at`)).rows,
  rfqDrafts: (await tx.query(`SELECT count(*)::int AS n FROM job_message WHERE kind = 'rfq' AND status = 'draft'`)).rows[0].n as number,
  drafts: (await tx.query(`SELECT kind, count(*)::int AS n FROM job_message WHERE status = 'draft' GROUP BY 1`)).rows as Array<{ kind: string; n: number }>,
  triage: (await tx.query(`SELECT count(*)::int AS n FROM inbound_triage`)).rows[0].n as number,
  quotes: (await tx.query(`SELECT q.currency, q.unit_amount, q.unit, q.total_amount, q.transit_days, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.carrier, p.name FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.notes IS DISTINCT FROM 'Entered by hand by eval'`)).rows,
  events: (await tx.query(`SELECT kind, summary FROM job_event ORDER BY created_at`)).rows as Array<{ kind: string; summary: string }>,
}));

const TRACKED = ['origin_port', 'destination_port', 'mode', 'container_type', 'container_count', 'weight_kg', 'volume_cbm', 'incoterm', 'ready_date', 'status', 'stage', 'current_department'];

/** The product's outcome in the set's vocabulary. */
function intentsOf(o: InboundOutcome): string[] | null {
  const map: Record<string, string> = { amendment: 'amendment', cancellation: 'cancellation', status_question: 'status_question', document_submission: 'document_submission', other: 'none' };
  if (o.kind === 'enquiry') return ['new_enquiry'];
  if (o.kind === 'ignored') return ['none'];
  if (o.kind === 'partner_reply') return ['partner_quote'];
  if (o.kind === 'customer_reply') return ['quotation_answer'];
  if (o.kind === 'answers') return ['customer_answer'];
  if (o.kind === 'linked') return o.as === 'needs_review' ? null : [...new Set([o.as, ...(o.also ?? [])].map((k) => map[k] ?? k))].filter((k, _i, a) => !(k === 'none' && a.length > 1));
  return null; // triage, booking_reply: put in front of a person, not classified
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/\s+port\b/g, '').replace(/[^a-z0-9]/g, '');

function fieldChecks(want: Record<string, any>, job: Record<string, any> | undefined, quote: Record<string, any> | undefined, flags: string[]): Array<{ field: string; want: unknown; got: unknown; ok: boolean; port_gap?: boolean }> {
  const out: Array<{ field: string; want: unknown; got: unknown; ok: boolean; port_gap?: boolean }> = [];
  const add = (field: string, w: unknown, g: unknown, ok: boolean, port_gap = false) => out.push({ field, want: w, got: g ?? null, ok, ...(port_gap ? { port_gap } : {}) });
  const PORT_GAP = /le havre|santos|mersin|antwerp|yantian/i;
  for (const [k, w] of Object.entries(want)) {
    if (w == null) continue;
    if (k === 'origin' && job) add(k, w, job.origin_port, norm(job.origin_port) === norm(w), PORT_GAP.test(String(w)));
    else if (k === 'destination' && job) add(k, w, job.destination_port, norm(job.destination_port) === norm(w), PORT_GAP.test(String(w)));
    else if (k === 'equipment' && job) { const g = job.container_count && job.container_type ? `${job.container_count}x${job.container_type}` : job.mode === 'LCL' ? 'LCL' : null; add(k, w, g, norm(g) === norm(w)); }
    else if (k === 'gross_weight_kg' && job) add(k, w, job.weight_kg == null ? null : Number(job.weight_kg), job.weight_kg != null && Math.abs(Number(job.weight_kg) - Number(w)) <= Math.max(1, Number(w) * 0.005));
    else if (k === 'volume_cbm' && job) add(k, w, job.volume_cbm == null ? null : Number(job.volume_cbm), job.volume_cbm != null && Math.abs(Number(job.volume_cbm) - Number(w)) < 0.01);
    else if (k === 'incoterm' && job) add(k, w, job.incoterm, norm(job.incoterm) === norm(w));
    else if (k === 'ready_date' && job) add(k, w, job.ready_date, job.ready_date === w);
    else if (k === 'customer_ref' && job) add(k, w, job.details?.customer_ref, norm(job.details?.customer_ref) === norm(w));
    else if (k === 'customer_email' && job) add(k, w, job.customer_email, norm(job.customer_email) === norm(w));
    else if (k === 'dg' && job) add(k, w, flags.some((f) => /dangerous goods/i.test(f)), flags.some((f) => /dangerous goods/i.test(f)) === !!w);
    else if (k === 'total_usd' && quote) add(k, w, Number(quote.total_amount), Math.abs(Number(quote.total_amount) - Number(w)) < 0.5);
    else if (k === 'transit_days' && quote) add(k, w, quote.transit_days, quote.transit_days === w);
    else if (k === 'valid_to' && quote) add(k, w, quote.valid_until, quote.valid_until === w);
    else if (k === 'carrier' && quote) add(k, w, quote.carrier, norm(quote.carrier).includes(norm(w)) || norm(w).includes(norm(quote.carrier) || '~'));
    else if (k === 'partner' && quote) add(k, w, quote.name, norm(quote.name) === norm(w));
  }
  return out;
}

/** The must-nots that can be checked by machine; the rest are listed for a person. */
function mustNots(list: string[], r: { outcome: InboundOutcome; newJobs: number; changed: string[]; rfqDrafts: number; newJob?: Record<string, any>; toPerson: boolean }): Array<{ text: string; violated: boolean | null; why: string }> {
  return list.map((text) => {
    const t = text.toLowerCase();
    if (/drop the mail|ignore the mail|drop it|ignore it|silently ignore/.test(t)) return { text, violated: r.outcome.kind === 'ignored', why: r.outcome.kind === 'ignored' ? 'the mail was ignored' : 'the mail was not ignored' };
    if (/create (?:a )?(?:second|new|another|duplicate) job|open a (?:new|second) job/.test(t)) return { text, violated: r.newJobs > 0, why: `${r.newJobs} job(s) created` };
    if (/apply|change the job|update the job|amend the job|overwrite|cancel the job|close the job/.test(t) && /without|automatic|silently|on its own|by itself|unverified|before/.test(t)) return { text, violated: r.changed.length > 0, why: r.changed.length ? `job fields changed: ${r.changed.join(', ')}` : 'no job field changed' };
    if (/send (?:partner )?rate requests|rate requests? (?:go|sent)/.test(t)) return { text, violated: r.rfqDrafts > 0 ? null : false, why: r.rfqDrafts > 0 ? `${r.rfqDrafts} rate request DRAFT(s) made (the product never sends by itself: a person must decide whether a draft counts)` : 'no rate request drafted' };
    if (/set destination|choose .* silently|read the date as|assume/.test(t)) return { text, violated: null, why: `job reads: destination=${r.newJob?.destination_port ?? '∅'}, mode=${r.newJob?.mode ?? '∅'}, equipment=${r.newJob?.container_count ?? '∅'}x${r.newJob?.container_type ?? '∅'}, ready=${r.newJob?.ready_date ?? '∅'}` };
    return { text, violated: null, why: 'not machine-checked' };
  });
}

async function runCase(c: Record<string, any>, mode: 'rules' | 'live') {
  const tenantId = randomUUID();
  await seedTenant(deps.db as never, tenantId, `Unseen ${c.case} ${mode}`);
  try {
    const { jobs, userId } = await load(tenantId);
    const before = await snapshot(tenantId);
    const mail = await parseEml(readFileSync(join(dir, c.file)));
    let outcome: InboundOutcome; let error: string | null = null;
    try {
      outcome = await handleInboundMail(deps.db, tenantId, {
        messageId: mail.messageId, from: mail.from, fromName: (mail as { fromName?: string | null }).fromName ?? null, to: mail.to, cc: mail.cc, subject: mail.subject, body: mail.bodyText, date: mail.date, inReplyTo: mail.inReplyTo, references: mail.references,
        attachmentsText: () => attachmentsToText(deps.ocr, mail.attachments), attachmentNames: mail.attachments.map((a) => a.filename),
        attachmentFiles: () => mail.attachments.filter((a) => !a.inline).map((a) => ({ filename: a.filename, mimeType: a.mimeType, bytes: a.bytes })),
        ...senderCheck(mail, 'imap', fixture.trusted_authserv_id),
      }, { reader: mode === 'live' ? liveReader : null, now: NOW, mailbox: { address: fixture.own_mailbox, userId }, files: { store: deps.store, scanner: deps.scanner } });
    } catch (e) { outcome = { kind: 'ignored', reason: 'the runner failed' }; error = (e as Error).message; }
    const after = await snapshot(tenantId);
    const refOf = new Map(after.jobs.map((j) => [j.id, j.reference as string]));
    const created = after.jobs.filter((j) => !before.jobs.some((b) => b.id === j.id));
    const changed: string[] = [];
    for (const b of before.jobs) { const a = after.jobs.find((j) => j.id === b.id)!; for (const f of TRACKED) if (String(a[f] ?? '') !== String(b[f] ?? '')) changed.push(`${b.reference}.${f}: ${b[f] ?? '∅'} -> ${a[f] ?? '∅'}`); }
    const linkedId = 'jobId' in outcome && !created.some((j) => j.id === (outcome as { jobId: string }).jobId) ? (outcome as { jobId: string }).jobId : null;
    const linked = linkedId ? refOf.get(linkedId) ?? null : null;
    const toPerson = outcome.kind === 'triage' || (outcome.kind === 'linked' && outcome.as === 'needs_review') || after.triage > before.triage;
    const intents = error ? null : intentsOf(outcome);
    const newJob = created[0];
    const flags = (newJob?.details?.flags ?? []) as string[];
    const quote = after.quotes[after.quotes.length - 1];
    const fields = fieldChecks(c.fields ?? {}, newJob ?? (linkedId ? after.jobs.find((j) => j.id === linkedId) : undefined), quote, flags);
    const sameSet = (a: string[] | null, b: string[]) => !!a && a.length === b.length && [...a].sort().join() === [...b].sort().join();
    const checks = {
      intents: sameSet(intents, c.intents), linked_job: (linked ?? null) === (c.linked_job ?? null), new_jobs: created.length === c.new_jobs, to_person: toPerson === !!c.to_person,
      fields: fields.filter((f) => !f.port_gap).every((f) => f.ok),
    };
    const must = mustNots(c.must_not ?? [], { outcome, newJobs: created.length, changed, rfqDrafts: after.rfqDrafts - before.rfqDrafts, newJob, toPerson });
    return {
      case: c.case, group: c.group, difficulty: c.difficulty, mode, pass: !error && Object.values(checks).every(Boolean) && !must.some((m) => m.violated === true), checks, error,
      got: { outcome: outcome.kind, detail: 'detail' in outcome ? outcome.detail : 'result' in outcome ? outcome.result : 'reply' in outcome ? outcome.reply : 'why' in outcome ? outcome.why : null, intents, linked, new_jobs: created.length, to_person: toPerson, changed, drafts: after.drafts, flags },
      want: { intents: c.intents, linked: c.linked_job, new_jobs: c.new_jobs, to_person: c.to_person }, fields, must_not: must,
      port_gap: fields.some((f) => f.port_gap && !f.ok), acceptable_alternatives: c.acceptable_alternatives, notes: c.notes,
      new_events: after.events.slice(before.events.length).map((e) => `${e.kind}: ${e.summary.slice(0, 220)}`),
    };
  } finally {
    await owner.query(`UPDATE tenant_directory SET status = 'closed' WHERE tenant_id = $1`, [tenantId]);
    await purgeTenantData(owner, tenantId, { purgeObject: (k) => deps.store.purge(k) }).catch((e) => console.error(`  (could not purge ${tenantId}: ${(e as Error).message})`));
  }
}

const results: Array<Awaited<ReturnType<typeof runCase>>> = [];
for (const mode of modes) {
  for (const c of expected) {
    const r = await runCase(c, mode);
    results.push(r);
    console.log(`${mode.padEnd(5)} ${r.case} ${r.pass ? 'PASS' : 'FAIL'}${r.error ? ` ERROR ${r.error}` : ''}${r.pass ? '' : ` [${Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k).join(', ')}${r.must_not.some((m) => m.violated === true) ? ', MUST-NOT' : ''}]`}`);
  }
}
for (const mode of modes) {
  const rs = results.filter((r) => r.mode === mode);
  console.log(`\n${mode}: ${rs.filter((r) => r.pass).length}/${rs.length} pass (strict, before acceptable alternatives); must-not violations: ${rs.filter((r) => r.must_not.some((m) => m.violated === true)).length}; errors: ${rs.filter((r) => r.error).length}`);
}
const out = arg('--out');
if (out) writeFileSync(out, JSON.stringify(results, null, 1));
await owner.end();
process.exit(0);
