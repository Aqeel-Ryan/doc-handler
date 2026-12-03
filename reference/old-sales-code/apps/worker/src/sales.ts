import { withoutTenant, withTenant } from '@marsa/db';
import { dbEntitlements, withAiTrace, type ModuleName } from '@marsa/kernel';
import { attachmentsToText, runWithUsage } from '@marsa/platform';
import { hashMessageId, messageKey, normaliseAddress, replyDetector, trustedAuthentication, type MailboxRow, type ParsedMail, type SyncHooks } from '@marsa/mail';
import { llmModels, queries, type Deps } from '@marsa/module-consistency';
import { auditDeclaration, lookupTariffFor, runCustomsChecks, tariffInfoFor } from '@marsa/module-requirements';
import { proposeEvents, readStatusMail, type StatusReader } from '@marsa/module-tracking';
import { DEFAULT_CALENDAR, guardedFetch, tmsEnv, listConnections, pullConnection, sendAutomatic, followupTick, reExportTick, statusAgeTick, labelDocReply, docDeadlinesTick, countRequest, invoicesFromDocuments, alertRulesTick, reportsTick, rates, bondedTick, sanctions, chaseTick, compareDueJobs, escalateLateRequests, alertUnallocatedEnquiries, accountsTick, customsTick, freeTimeTick, manifestTick, routeAuditFindings, clearanceCountry, customsEvalContext, getDeclaration, raiseCustomsTasks, handleInboundMail, operationsTick, statusMailToInbox, transportTick, type inbox, type JsonReader } from '@marsa/module-workflow';

/**
 * The Sales automation in the worker. Two things, neither of which can send a message:
 *   - every mail that arrives in a connected mailbox is offered to the Sales flow (an enquiry becomes a job; a partner's
 *     price or a customer's answer is recorded; replies to what we sent are matched by their ids);
 *   - on a timer, jobs whose wait for quotes is over are compared.
 * It writes drafts and timeline entries only. A person presses Send (apps/api/test/no-auto-send.unit.test.ts proves it).
 */

/**
 * Is the sender who they say they are? Only the Authentication-Results our OWN mail provider stamped count (a sender can write their own header),
 * a mail with none is unverified, and so is one whose Reply-To points to another address (the usual sign of a spoofed or redirected mail).
 */
export function senderCheck(mail: Pick<ParsedMail, 'from' | 'replyTo' | 'authenticationResultsAll'>, provider = 'imap', extraTrusted?: string): { senderUnverified: boolean; senderNote: string | null } {
  const auth = trustedAuthentication(mail.authenticationResultsAll, provider, extraTrusted);
  if (!auth.verified) return { senderUnverified: true, senderNote: auth.note };
  const [f, r] = [mail.from?.toLowerCase(), mail.replyTo?.toLowerCase()];
  if (f && r && f !== r) return { senderUnverified: true, senderNote: `its Reply-To (${r}) is a different address from the sender (${f})` };
  return { senderUnverified: false, senderNote: null };
}

/** Mail hooks: reply detection for findings (as before), then the Sales flow. A failure in Sales never stops mail from being read. */
function mailHooksInner(deps: Deps, reader: JsonReader | null, log: (m: string) => void = console.log, quoteReader: JsonReader | null = null, sorter: inbox.MailSorter | null = null, statusReader: StatusReader | null = null): SyncHooks {
  const replies = replyDetector(deps);
  return {
    async beforeIngest(tenantId: string, mb: MailboxRow, mail: ParsedMail, threadId: string | null, providerId: string | null = null): Promise<void | 'hold'> {
      // The meter: one request per inbound email, once. A request the plan holds (a trial that is used up or over, a plan that blocks) is NOT read: the mailbox stops here and resumes when the cap allows.
      try {
        const v = await withTenant(deps.db, tenantId, (tx) => countRequest(tx, { kind: 'email', dedupeKey: hashMessageId(messageKey(mail)), from: mail.from, subject: mail.subject, own: !!mail.from && normaliseAddress(mail.from) === mb.address }, deps.now()));
        if (!v.process) { log(`[billing] a mail was held, not read (${v.reason})`); return 'hold'; }
      } catch (e) { log(`[billing] could not meter a mail (it is read anyway): ${(e as Error).message}`); }
      await replies.beforeIngest?.(tenantId, mb, mail, threadId);
      try {
        const out = await handleInboundMail(deps.db, tenantId, {
          messageId: mail.messageId, from: mail.from, fromName: mail.fromName ?? null, to: mail.to, cc: mail.cc, subject: mail.subject, body: mail.bodyText, date: mail.date, inReplyTo: mail.inReplyTo, references: mail.references,
          // Read only when needed: a partner's rate sheet (PDF, CSV, photo), or an enquiry form attached to a short email.
          attachmentsText: () => attachmentsToText(deps.ocr, mail.attachments),
          attachmentNames: mail.attachments.map((a) => a.filename),
          attachmentFiles: () => mail.attachments.filter((a) => !a.inline).map((a) => ({ filename: a.filename, mimeType: a.mimeType, bytes: a.bytes })),
          ...senderCheck(mail, mb.provider),
          origin: { mailboxId: mb.id, providerId },
        }, { reader, quoteReader, now: deps.now(), mailbox: { address: mb.address, userId: mb.user_id }, files: { store: deps.store, scanner: deps.scanner }, sorter, docReplyLabeler: (m, at, tz) => labelDocReply(deps.llm, llmModels().classify, m, at, { ...DEFAULT_CALENDAR, timezone: tz }) });
        if (out.kind === 'enquiry') log(`[sales] enquiry -> ${out.reference}: ${out.drafted} rate request(s) drafted${out.asked ? ', questions drafted for the customer' : ''}${out.note ? ` (${out.note})` : ''}`);
        else if (out.kind === 'linked') log(`[sales] mail linked to job ${out.jobId}: ${out.as} (${out.detail})`);
        else if (out.kind === 'triage') log(`[sales] mail put in front of a person: ${out.why}`);
        else if (out.kind === 'answers') log(`[sales] customer answered on job ${out.jobId}: ${out.set.length} filled in${out.drafted ? `, ${out.drafted} rate request(s) drafted` : ''}`);
        else if (out.kind === 'partner_reply') log(`[sales] partner reply on job ${out.jobId}: ${out.result}${out.compared ? ', quotes compared' : ''}`);
        else if (out.kind === 'customer_reply') log(`[sales] customer reply on job ${out.jobId}: ${out.reply ?? 'noted'}`);
      } catch (e) {
        log(`[sales] could not process a mail: ${(e as Error).message}`);
      }
      // A carrier's or terminal's status mail (discharged, released by customs...) is read for facts and queued for a person to confirm. Never applied by itself.
      try {
        if (mail.from?.toLowerCase() !== mb.address.toLowerCase() && await withTenant(deps.db, tenantId, (tx) => dbEntitlements(tx, deps.now).has('ops_docs'))) {
          const { result: read, calls: readCalls } = await withAiTrace(() => readStatusMail(statusReader, { subject: mail.subject, body: mail.bodyText, date: mail.date }, deps.now()));
          if (read.events.length) { const r = await proposeEvents(deps.db, tenantId, read.events, 'email', read.via === 'model' ? 'system:status-mail-model' : 'system:status-mail', deps.now(), { via: read.via === 'model' ? 'model' : 'rules', calls: readCalls, mailRef: mail.messageId }); if (r.added || r.unmatched) log(`[tracking] status mail read by ${read.via}: ${r.added} event(s) waiting for a person, ${r.unmatched} not tied to a shipment`); }
          else if (read.noReference) { const id = await statusMailToInbox(deps.db, tenantId, { messageId: mail.messageId, from: mail.from, date: mail.date, subject: mail.subject, body: mail.bodyText }, read.why, { mailboxId: mb.id, mailboxUserId: mb.user_id }); if (id) log(`[tracking] status mail with no usable reference put in the Inbox: ${read.why}`); }
        }
      } catch (e) {
        log(`[tracking] could not read a status mail: ${(e as Error).message}`);
      }
    },
  };
}

/** Active companies that have the module. Every background pass uses this, so a company without a module never has its jobs run. */
/** Every active company (for Core jobs). */
export async function activeTenants(deps: Deps): Promise<string[]> {
  return withoutTenant(deps.db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
}
export async function entitledTenants(deps: Deps, module: ModuleName): Promise<string[]> {
  const all = await withoutTenant(deps.db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
  const out: string[] = [];
  for (const t of all) if (await withTenant(deps.db, t, (tx) => dbEntitlements(tx, deps.now).has(module))) out.push(t);
  return out;
}

/** One pass over every company: compare the jobs whose deadline has passed. Returns how many were compared. */
export async function compareDueEverywhere(deps: Deps, now = new Date()): Promise<number> {
  const tenants = await entitledTenants(deps, 'sales');
  let n = 0;
  for (const t of tenants) n += (await compareDueJobs(deps.db, t, now)).length;
  return n;
}

/** One pass over every company: messages we sent that nobody has answered are chased (a draft for a person), then escalated. */
export async function chaseEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const out: string[] = [];
  for (const t of await entitledTenants(deps, 'sales')) {
    try { out.push(...(await withTenant(deps.db, t, (tx) => chaseTick(tx, now)))); } catch (e) { out.push(`could not check unanswered messages for a company: ${(e as Error).message}`); }
  }
  return out;
}

/**
 * One pass over every company: a customer's change request on a job past Sales that nobody has picked up is reminded, then escalated to the Owners
 * and Managers, then again if a cut-off passes. In-app alerts only. Returns what was done, for the log.
 */
export async function escalateLateEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const tenants = await activeTenants(deps); // customers' change requests are Core: every company
  const out: string[] = [];
  for (const t of tenants) {
    try {
      for (const line of await withTenant(deps.db, t, (tx) => escalateLateRequests(tx, now))) out.push(line);
      for (const line of await withTenant(deps.db, t, (tx) => alertUnallocatedEnquiries(tx, now))) out.push(line);
    } catch (e) {
      out.push(`could not check late changes for a company: ${(e as Error).message}`);
    }
  }
  return out;
}

/**
 * One pass over every company's Documentation and Operations jobs: each shipment file is looked at once (missing documents, documents in order,
 * vessel sailed, arrival near) and the job moves or a draft is written. Returns what was done, for the log. Drafts only.
 */
export async function operationsEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const tenants = await entitledTenants(deps, 'ops_docs');
  const out: string[] = [];
  for (const t of tenants) {
    const jobs = await withTenant(deps.db, t, async (tx) => (await tx.query(
      `SELECT id, reference, shipment_id FROM job WHERE status = 'open' AND current_department IN ('documentation', 'operations') AND shipment_id IS NOT NULL AND NOT (details ? 'paused')`)).rows as Array<{ id: string; reference: string; shipment_id: string }>);
    for (const j of jobs) {
      try {
        const signals = await queries.fileSignals(deps.db, t, j.shipment_id, deps.rules);
        if (!signals) continue;
        const did = await withTenant(deps.db, t, (tx) => operationsTick(tx, j.id, signals, now));
        if (did.length) out.push(`${j.reference}: ${did.join(', ')}`);
      } catch (e) {
        console.error(`[operations] could not check ${j.reference}: ${(e as Error).message}`);
      }
    }
  }
  return out;
}

/**
 * Free-time clocks (port storage, demurrage, detention) and the empty container's return, for EVERY company: the job record is shared, so whoever works a job (Customs, Operations,
 * Transport) is told when its free days run out. Core: it does not need any module.
 */
export async function jobClocksEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const out: string[] = [];
  for (const t of await activeTenants(deps)) {
    // on every open job that has a clock, wherever it has got to (cargo released, empty not yet back)
    const clocked = await withTenant(deps.db, t, async (tx) => (await tx.query(`SELECT DISTINCT f.job_id AS id, j.reference FROM job_free_time f JOIN job j ON j.id = f.job_id WHERE j.status = 'open'`)).rows as Array<{ id: string; reference: string }>);
    for (const c of clocked) {
      try { const did = await withTenant(deps.db, t, (tx) => freeTimeTick(tx, c.id, now)); if (did.length) out.push(`${c.reference}: ${did.join(', ')}`); } catch (e) { console.error(`[customs] free time ${c.reference}: ${(e as Error).message}`); }
    }
  }
  return out;
}

/**
 * Clearance watching for every company with Customs, wherever a job has got to (not only jobs in the Customs department, and not only in companies that also have Operations):
 * the post-filing audit selection, the manifest task before arrival, and the re-export deadline of goods admitted temporarily. Drafts and tasks only.
 */
export async function customsClearanceEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const tenants = await entitledTenants(deps, 'customs');
  const out: string[] = [];
  for (const t of tenants) {
    // filed declarations nobody has looked at yet: chosen for audit or not, once
    const toAudit = await withTenant(deps.db, t, async (tx) => (await tx.query(`SELECT d.job_id AS id, j.reference FROM customs_declaration d JOIN job j ON j.id = d.job_id LEFT JOIN declaration_audit a ON a.job_id = d.job_id WHERE d.status NOT IN ('draft', 'ready') AND a.id IS NULL LIMIT 50`)).rows as Array<{ id: string; reference: string }>);
    for (const a of toAudit) {
      try { const o = await withTenant(deps.db, t, async (tx) => { const r = await auditDeclaration(tx, a.id, await customsEvalContext(tx, a.id, now)); if (r) await routeAuditFindings(tx, { jobId: a.id, reference: r.reference, failures: r.failures, routedTo: r.routedTo }); return r; }); if (o?.selected) out.push(`${a.reference}: audited, ${o.failures} to resolve`); } catch (e) { console.error(`[customs] audit ${a.reference}: ${(e as Error).message}`); }
    }
    const open = await withTenant(deps.db, t, async (tx) => (await tx.query(`SELECT j.id, j.reference FROM job j WHERE j.status = 'open' AND EXISTS (SELECT 1 FROM customs_declaration d WHERE d.job_id = j.id)`)).rows as Array<{ id: string; reference: string }>);
    for (const j of open) {
      try { const did = await withTenant(deps.db, t, (tx) => statusAgeTick(tx, j.id, now)); if (did.length) out.push(`${j.reference}: ${did.join(', ')}`); } catch (e) { console.error(`[customs] status age ${j.reference}: ${(e as Error).message}`); }
      try { const did = await withTenant(deps.db, t, (tx) => reExportTick(tx, j.id, now)); if (did.length) out.push(`${j.reference}: ${did.join(', ')}`); } catch (e) { console.error(`[customs] re-export ${j.reference}: ${(e as Error).message}`); }
      try { const did = await withTenant(deps.db, t, (tx) => manifestTick(tx, j.id, now)); if (did.length) out.push(`${j.reference}: ${did.join(', ')}`); } catch (e) { console.error(`[customs] manifest ${j.reference}: ${(e as Error).message}`); }
    }
    try { const bn = await bondedTick(deps.db, t, now); if (bn) out.push(`${bn} bonded reminder(s)`); } catch (e) { console.error(`[customs] bonded: ${(e as Error).message}`); }
  }
  return out;
}

const NO_FILE_SIGNALS = { requiredKnown: false, received: 0, total: 0, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null, documents: [], facts: {}, containers: [] } as never;

/** The same for Customs jobs: the declaration worksheet is refreshed and checked, and the last free day watched. Prepares and warns; never files. */
export async function customsEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const tenants = await entitledTenants(deps, 'customs');
  const out: string[] = [];
  for (const t of tenants) {
    const jobs = await withTenant(deps.db, t, async (tx) => (await tx.query(
      `SELECT id, reference, shipment_id, hs_code FROM job WHERE status = 'open' AND current_department = 'customs' AND NOT (details ? 'paused')`)).rows as Array<{ id: string; reference: string; shipment_id: string | null; hs_code: string | null }>);
    for (const j of jobs) {
      try {
        // A customs request that came by email or from a TMS has no shipment file yet: it is still worked (the deadline task, the worksheet), from what the job itself holds.
        const signals = j.shipment_id ? await queries.fileSignals(deps.db, t, j.shipment_id, deps.rules) : NO_FILE_SIGNALS;
        if (!signals) continue;
        const did = await withTenant(deps.db, t, async (tx) => {
          // the tariff edition of the job's country (its UN/LOCODE prefix), else the bundled one of unknown source
          let tariff = null;
          try { tariff = j.hs_code ? tariffInfoFor(await lookupTariffFor(tx, (await clearanceCountry(tx, j.id)).country, j.hs_code, now)) : null; } catch { /* the tariff file is not installed here */ }
          const done = await customsTick(tx, j.id, signals, tariff, now);
          // the pre-filing checks: graded problems, and a task before the deadline is missed
          const out = await runCustomsChecks(tx, j.id, await customsEvalContext(tx, j.id, now), (await getDeclaration(tx, j.id))?.data);
          if (await raiseCustomsTasks(tx, j.id, out.tasks)) done.push('raised a task for the pre-filing deadline');
          return done;
        });
        if (did.length) out.push(`${j.reference}: ${did.join(', ')}`);
      } catch (e) {
        console.error(`[customs] could not check ${j.reference}: ${(e as Error).message}`);
      }
    }
  }
  return out;
}

/**
 * Sanctions and bonded cargo, for every company with Customs. Shipments whose parties and lists have not changed since their last screening are skipped (cheap), so this can run often.
 * A hit blocks outbound on the shipment at once (the ApprovalGate refuses) and alerts the people on it. A bonded job whose date is near gets one reminder.
 */
export async function sanctionsEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const out: string[] = [];
  for (const t of await activeTenants(deps)) { // sanctions screening is Core: every company
    try {
      const r = await sanctions.rescreenAll(deps.db, t, 'system:screening', now);
      if (r.screened) out.push(`screened ${r.screened} shipment(s): ${r.hits} new possible match(es), ${r.open} open`);
    } catch (e) { console.error(`[sanctions] pass failed: ${(e as Error).message}`); }
  }
  return out;
}

/** Quotes over time: a contract rate nearing its end alerts the sales people; a sent quotation whose validity passed becomes expired. Nothing is sent. */
export async function quotesEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const out: string[] = [];
  for (const t of await entitledTenants(deps, 'sales')) {
    try {
      const a = await rates.rateExpiryTick(deps.db, t, now);
      const e = await rates.expireQuotes(deps.db, t, now);
      if (a) out.push(`${a} rate-expiry alert(s)`);
      if (e) out.push(`${e} quotation(s) expired`);
    } catch (err) { console.error(`[quotes] pass failed: ${(err as Error).message}`); }
  }
  return out;
}

/** Supplier invoices that came by email and were read as such: each becomes a purchase invoice, is matched to its job, compared with what was agreed, and its differences become tasks. */
export async function supplierInvoicesEverywhere(deps: Deps): Promise<string[]> {
  const out: string[] = [];
  const tenants = await entitledTenants(deps, 'accounts');
  for (const t of tenants) {
    try { const r = await invoicesFromDocuments(deps.db, t); if (r.recorded || r.problems) out.push(`${r.recorded} supplier invoice(s) from email, ${r.problems} need a person`); }
    catch (e) { console.error(`[invoices] pass failed: ${(e as Error).message}`); }
  }
  return out;
}

/**
 * The data hub (Core: the job record belongs to every company): each enabled, scheduled TMS / ERP connection is pulled (a file connection only reads what a person uploads), then what the
 * Owner has let go without a person (status only) is sent. Inbound data flows whatever modules are on; a module's pushes only go while it is active. A failure marks the connection and
 * shows in Tasks > Errors; it never stops the other companies.
 */
export async function tmsEverywhere(deps: Deps, now = new Date(), doFetch: typeof fetch = guardedFetch(tmsEnv())): Promise<string[]> {
  const out: string[] = [];
  for (const t of await activeTenants(deps)) {
    try {
      await withTenant(deps.db, t, async (tx) => {
        for (const c of await listConnections(tx)) {
          if (!c.enabled || c.adapter === 'file') continue;
          const r = await pullConnection(tx, c, { env: tmsEnv(), fetch: doFetch, now, since: c.last_sync_at ? new Date(c.last_sync_at) : null });
          out.push('error' in r ? `${c.name}: ${r.error}` : `${c.name}: ${r.records} record(s), ${r.created} new job(s), ${r.conflicts} conflict(s)`);
        }
        const sent = await sendAutomatic(tx, { env: tmsEnv(), fetch: doFetch, now: () => now });
        if (sent) out.push(`${sent} status update(s) sent`);
      });
    } catch (e) { console.error(`[tms] pass failed: ${(e as Error).message}`); }
  }
  return out;
}

/** Document checklists: documents received tick their items, reminders are drafted on working days inside the customer's business hours, cut-offs and the reminder limit raise tasks. Drafts and tasks only. */
export async function followupsEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const out: string[] = [];
  for (const t of await entitledTenants(deps, 'ops_docs')) {
    try { out.push(...(await withTenant(deps.db, t, (tx) => followupTick(tx, now)))); }
    catch (e) { console.error(`[followups] pass failed: ${(e as Error).message}`); }
  }
  return out;
}

/** Expected documents: a company's enabled rules ("document X by cut-off minus N hours") raise a task and a draft chase for what is still missing. */
export async function docDeadlinesEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const out: string[] = [];
  const tenants = await entitledTenants(deps, 'ops_docs');
  for (const t of tenants) {
    try { const r = await docDeadlinesTick(deps.db, t, now); if (r.length) out.push(`${r.length} expected document(s) missing: ${r.map((x) => `${x.rule} on ${x.shipment}`).join('; ')}`); }
    catch (e) { console.error(`[expected-documents] pass failed: ${(e as Error).message}`); }
  }
  return out;
}

/** Settings an admin approved (Build with Alex): alert rules raise in-app alerts, scheduled reports are made as snapshots for their recipients. Nothing is sent outside the app. */
export async function configEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const out: string[] = [];
  const tenants = await withoutTenant(deps.db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
  for (const t of tenants) {
    try {
      const a = await alertRulesTick(deps.db, t, now), r = await reportsTick(deps.db, t, now);
      if (a) out.push(`${a} rule alert(s)`);
      if (r) out.push(`${r} scheduled report(s) made`);
    } catch (e) { console.error(`[config] pass failed: ${(e as Error).message}`); }
  }
  return out;
}

/** And Transport: ask for the delivery address, ask the hauliers, compare their prices, watch the appointment and the empty container's return. Drafts only. */
export async function transportEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const tenants = await entitledTenants(deps, 'transport');
  const out: string[] = [];
  for (const t of tenants) {
    const jobs = await withTenant(deps.db, t, async (tx) => (await tx.query(`SELECT id, reference FROM job WHERE status = 'open' AND current_department = 'transport' AND NOT (details ? 'paused')`)).rows as Array<{ id: string; reference: string }>);
    for (const j of jobs) {
      try {
        const did = await withTenant(deps.db, t, (tx) => transportTick(tx, j.id, now));
        if (did.length) out.push(`${j.reference}: ${did.join(', ')}`);
      } catch (e) {
        console.error(`[transport] could not check ${j.reference}: ${(e as Error).message}`);
      }
    }
  }
  return out;
}

/** And Accounts: draft the invoice from the ledger, watch it, draft payment reminders after the due date, and close a job that is paid and settled. Drafts only. */
export async function accountsEverywhere(deps: Deps, now = new Date()): Promise<string[]> {
  const tenants = await entitledTenants(deps, 'accounts');
  const out: string[] = [];
  for (const t of tenants) {
    const jobs = await withTenant(deps.db, t, async (tx) => (await tx.query(`SELECT id, reference FROM job WHERE status = 'open' AND current_department = 'accounts' AND NOT (details ? 'paused')`)).rows as Array<{ id: string; reference: string }>);
    for (const j of jobs) {
      try {
        const did = await withTenant(deps.db, t, (tx) => accountsTick(tx, j.id, now));
        if (did.length) out.push(`${j.reference}: ${did.join(', ')}`);
      } catch (e) {
        console.error(`[accounts] could not check ${j.reference}: ${(e as Error).message}`);
      }
    }
  }
  return out;
}

/** The mailbox hooks, with every model call made while a mail is handled recorded against its company. */
export function mailHooks(...a: Parameters<typeof mailHooksInner>): SyncHooks {
  const h = mailHooksInner(...a);
  return { ...h, beforeIngest: (tenantId, mb, mail, threadId, providerId) => runWithUsage({ tenantId }, () => h.beforeIngest!(tenantId, mb, mail, threadId, providerId)) };
}
