import { Worker } from 'bullmq';
import { loadEnv } from '@marsa/db/env';
import { createDeps, handleJob, markExtractionFailed, purgeDeletedDueEverywhere, requeueWaitingDocuments, type Job } from '@marsa/module-consistency';
import { anchorStoreFromEnv, installUsageSink, obs, withContext, runWithUsage, BullJobQueue, jsonReaderFromEnv, quoteReaderFromEnv, QUEUE_NAMES, redisConnection, sorterReaderFromEnv, statusReaderFromEnv, providerInfo } from '@marsa/platform';
import { inbox } from '@marsa/module-workflow';
import { googleConfig, mailKey, microsoftConfig, syncAllMailboxes } from '@marsa/mail';
import { startTelegramPolling } from './telegram-poll.ts';
import { telegramFromEnv } from '@marsa/channels';
import { smtpNoticeMailer } from '@marsa/mail/notice';
import { noticesEverywhere } from './notices.ts';
import { operatorAlertDeliverer } from './cost-alert.ts';
import { trialLifecycle } from './trials.ts';
import { ceilingFromEnv, recordCostAlerts, runAuditAnchoring, runAuditVerification } from '@marsa/access';
import { AisWatcher, checkTransshipmentsEverywhere } from '@marsa/module-tracking';
import { accountsEverywhere, chaseEverywhere, compareDueEverywhere, customsEverywhere, customsClearanceEverywhere, jobClocksEverywhere, escalateLateEverywhere, mailHooks, operationsEverywhere, configEverywhere, docDeadlinesEverywhere, followupsEverywhere, tmsEverywhere, supplierInvoicesEverywhere, quotesEverywhere, sanctionsEverywhere, transportEverywhere } from './sales.ts';


loadEnv();
const selected = (process.env.WORKER_QUEUES ?? 'extract,reconcile').split(',').map((s) => s.trim()) as Array<keyof typeof QUEUE_NAMES>;
const queue = new BullJobQueue();
const deps = await createDeps({ queue });
installUsageSink(deps.db);   // no model call is made without a usage record (docs/guides/usage-logging.md)

const workers = selected.map((name) => {
  const w = new Worker<Job>(QUEUE_NAMES[name], async (job) => withContext({ tenantId: (job.data as { tenantId?: string }).tenantId ?? null, job: `${name}:${job.data.type ?? name}` }, () => obs().span(`job.${name}`, () => runWithUsage({ tenantId: (job.data as { tenantId?: string }).tenantId ?? null }, () => handleJob(deps, job.data)), { type: String(job.data.type ?? '') })), {
    connection: redisConnection(),
    concurrency: name === 'extract' ? Number(process.env.EXTRACT_CONCURRENCY ?? 4) : 2,
  });
  w.on('failed', (job, err) => {
    console.error(`[${name}] job ${job?.id} failed: ${err.message}`);
    obs().captureError(err, { queue: name, job: String(job?.data.type ?? ''), attempts: job?.attemptsMade ?? 0 });
    // Out of attempts: record it on the document so it does not sit in "Checking…" with no way out.
    if (job?.data.type === 'extract' && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      markExtractionFailed(deps, job.data.tenantId, job.data.documentVersionId, err.message)
        .catch((e) => console.error(`[${name}] could not record failure for ${job.id}: ${(e as Error).message}`));
    }
  });
  w.on('completed', (job) => console.log(`[${name}] ${job.id} done`));
  return w;
});
console.log(`worker consuming: ${selected.join(', ')}`);

// Documents left "being read" because their job was lost (Redis reset, API stopped mid-upload): queue them
// again, on start and then every few minutes. A job still waiting or running is not added twice. After
// READ_SWEEP_MAX_ATTEMPTS tries a document goes to a person ("Needs a person to check").
const sweepEvery = Number(process.env.READ_SWEEP_SECONDS ?? 300) * 1000;
const sweep = () => requeueWaitingDocuments(deps, Number(process.env.READ_SWEEP_AFTER_MINUTES ?? 10), Number(process.env.READ_SWEEP_MAX_ATTEMPTS ?? 3))
  .then(({ queued, toPerson }) => {
    if (queued) console.log(`[extract] queued ${queued} waiting document(s) again`);
    if (toPerson) console.log(`[extract] ${toPerson} document(s) still not read after every try: sent to a person`);
  })
  .catch((e) => console.error(`[extract] sweep failed: ${(e as Error).message}`));
const sweepTimer = selected.includes('extract') ? (void sweep(), setInterval(sweep, sweepEvery)) : null;

// Deleted shipments are removed 30 days after they were deleted (the existing purge: summary record and audit
// trail kept, files shared with another shipment kept). Checked on start and then every few hours.
const purgeEvery = Number(process.env.DELETED_PURGE_SECONDS ?? 6 * 3600) * 1000;
const purgeDeleted = () => purgeDeletedDueEverywhere(deps)
  .then((rs) => { for (const r of rs) console.log(r.ok ? `[purge] removed deleted shipment ${r.reference}` : `[purge] could not remove ${r.reference}: ${r.error}`); })
  .catch((e) => console.error(`[purge] deleted-shipment pass failed: ${(e as Error).message}`));
const purgeTimer = selected.includes('extract') ? (void purgeDeleted(), setInterval(purgeDeleted, purgeEvery)) : null;

// Mail reading (read-only): every connected, started, unpaused mailbox (Google, Outlook and IMAP), on a timer.
// Polling with back-off; IMAP IDLE is not used (one short connection per mailbox per round is enough at
// this interval, and survives restarts). Off until MAIL_TOKEN_KEY is set; Google and Outlook mailboxes also need
// their provider set up.
const mailCfg = { google: googleConfig(), microsoft: microsoftConfig() };
const mailOn = !!mailKey();
const mailEvery = Number(process.env.MAIL_SYNC_SECONDS ?? 120) * 1000;
// The Sales flow reads each mail with the model when LLM_MODE=live (and a key is set), otherwise with rules. Either way it only drafts.
const salesReader = jsonReaderFromEnv();
const quoteReader = quoteReaderFromEnv();
// A model also sorts each mail (shadow mode by default: logged beside the rules, changes nothing). LLM_MODE=live + a key, else nothing is logged.
try { const p = providerInfo(); console.log(`model provider: ${p.provider}${p.provider === 'vertex' ? ` (${p.endpoint}, project ${p.projectId})` : ''}`); } catch (e) { console.error(`model provider misconfigured: ${(e as Error).message}`); process.exit(1); }
const sorterReader = sorterReaderFromEnv();
const mailSorter = sorterReader ? inbox.readerSorter(sorterReader) : null;
const statusReader = statusReaderFromEnv();
const hooks = mailHooks(deps, salesReader, console.log, quoteReader, mailSorter, statusReader);
let mailBusy = false;
const mailTimer = mailOn ? setInterval(async () => {
  if (mailBusy) return;
  mailBusy = true;
  try {
    for (const r of await syncAllMailboxes(deps, mailCfg, hooks)) if (r.processed || r.stoppedBy === 'error' || r.stoppedBy === 'reconnect' || r.ms > 5000) console.log(`[mail] ${r.mailbox} (${r.provider}): ${r.processed} read, ${r.attachmentsAdded} attachments, ${r.ms}ms${r.stoppedBy ? `, stopped: ${r.stoppedBy}` : ''}`);
  } catch (e) {
    console.error(`[mail] sync failed: ${(e as Error).message}`);
  } finally {
    mailBusy = false;
  }
}, mailEvery) : null;
const notSetUp = [!mailCfg.google && 'Google', !mailCfg.microsoft && 'Microsoft'].filter(Boolean).join(' and ');
console.log(!mailOn ? 'mail reading off: MAIL_TOKEN_KEY is not set' : `mail reading every ${mailEvery / 1000}s${notSetUp ? ` (${notSetUp} not set up yet)` : ''}`);

// Sales and Operations: compare the jobs whose wait for partner quotes is over, and look at every shipment file in Operations
// (every minute). Drafts, stage moves and timeline entries only: a person sends every message.
const salesEvery = Number(process.env.SALES_TICK_SECONDS ?? 60) * 1000;
let salesBusy = false;
// AIS: the vessel of every active shipment leg is watched without anyone starting it (docs/guides/tracking.md has the provider's limits).
let aisWatcher: AisWatcher | null = null;
let aisTimer: ReturnType<typeof setInterval> | null = null;
if (process.env.AISSTREAM_API_KEY && process.env.AIS_WATCH !== 'off') {
  aisWatcher = new AisWatcher({ db: deps.db, apiKey: process.env.AISSTREAM_API_KEY, now: deps.now });
  const syncAis = () => aisWatcher!.sync().then((r) => { if (r.watching || r.needMmsi) console.log(`[ais] watching ${r.watching} vessel(s); ${r.needMmsi} without an MMSI yet${r.over ? `; ${r.over} over the cap` : ''}`); }).catch((e) => console.error(`[ais] sync failed: ${(e as Error).message}`));
  void syncAis();
  aisTimer = setInterval(syncAis, 60_000);
} else console.log('[ais] automatic vessel watching is off (no AISSTREAM_API_KEY, or AIS_WATCH=off)');
// Alert delivery to a person's OWN linked Telegram chat and own verified email (D-52). Off for a channel that is not set up, with a line in the log of what was skipped.
const noticeIo = { telegram: telegramFromEnv(process.env, undefined, () => undefined), mailer: smtpNoticeMailer(), base: (process.env.PUBLIC_BASE_URL ?? process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '') };
// The trial's warnings, and (only with TRIAL_ERASE_ENABLED=on and an owner connection) its erasure. Hourly.
const trialEvery = Number(process.env.TRIAL_LIFECYCLE_SECONDS ?? 3600) * 1000;
let trialBusy = false;
const trialTimer = setInterval(async () => {
  if (trialBusy) return; trialBusy = true;
  try { for (const line of await trialLifecycle(deps, { mailer: noticeIo.mailer })) console.log(`[trials] ${line}`); }
  catch (e) { console.error(`[trials] pass failed: ${(e as Error).message}`); }
  finally { trialBusy = false; }
}, trialEvery);
// Transshipment: a container that did not load on its connecting vessel ("possibly rolled") or has sat at a hub too long becomes a task for the people on the shipment. Every 15 minutes.
let tsBusy = false;
const transshipTimer = setInterval(async () => {
  if (tsBusy) return; tsBusy = true;
  try { for (const line of await checkTransshipmentsEverywhere(deps.db, deps.now())) console.log(`[transshipment] ${line}`); }
  catch (e) { console.error(`[transshipment] pass failed: ${(e as Error).message}`); }
  finally { tsBusy = false; }
}, Number(process.env.TRANSSHIPMENT_CHECK_SECONDS ?? 900) * 1000);
// Model cost per request against the operator's ceiling (LLM_COST_CEILING_PER_REQUEST; unset: nothing is checked). Hourly; one operator-audit row per company per day, and the alert goes to OPERATOR_ALERT_EMAIL and OPERATOR_ALERT_TELEGRAM_CHAT through the notice sender.
const costEvery = Number(process.env.LLM_COST_CHECK_SECONDS ?? 3600) * 1000;
let costBusy = false;
const costTimer = ceilingFromEnv() === null ? null : setInterval(async () => {
  if (costBusy) return; costBusy = true;
  try { for (const line of await recordCostAlerts(deps.db, deps.now(), { windowDays: 1, deliver: operatorAlertDeliverer(noticeIo) })) console.error(`[llm-cost] ${line}`); }
  catch (e) { console.error(`[llm-cost] check failed: ${(e as Error).message}`); }
  finally { costBusy = false; }
}, costEvery);

// The audit log's hash chain (D-58): checked once a day (the pass runs hourly; the day's run is recorded, so a restart does not repeat it). A break alerts the operator
// through the same channels as the cost alert and is reported again every day.
const auditEvery = Number(process.env.AUDIT_VERIFY_CHECK_SECONDS ?? 3600) * 1000;
let auditBusy = false;
// The daily anchor of each company's audit head to a locked bucket (D-61): off until AUDIT_ANCHOR_BUCKET (or, on a developer machine, AUDIT_ANCHOR_DIR) is set.
const anchors = anchorStoreFromEnv();
console.log(anchors ? `audit anchors: ${anchors.id}` : 'audit anchors off: AUDIT_ANCHOR_BUCKET is not set');
const auditTimer = setInterval(async () => {
  if (auditBusy) return; auditBusy = true;
  try { for (const line of await runAuditAnchoring(deps.db, deps.now(), anchors)) console.error(`[audit-anchor] ${line}`); } catch (e) { console.error(`[audit-anchor] failed: ${(e as Error).message}`); }
  try { for (const line of await runAuditVerification(deps.db, deps.now(), { deliver: operatorAlertDeliverer(noticeIo), anchorStore: anchors })) console.error(`[audit-chain] ${line}`); }
  catch (e) { console.error(`[audit-chain] check failed: ${(e as Error).message}`); }
  finally { auditBusy = false; }
}, auditEvery);
const salesTimer = setInterval(async () => {
  if (salesBusy) return;
  salesBusy = true;
  try {
    const n = await compareDueEverywhere(deps);
    if (n) console.log(`[sales] compared quotes on ${n} job(s) whose wait is over`);
    for (const line of await operationsEverywhere(deps)) console.log(`[operations] ${line}`);
    for (const line of await escalateLateEverywhere(deps)) console.log(`[late-change] ${line}`);
    for (const line of await customsEverywhere(deps)) console.log(`[customs] ${line}`);
    for (const line of await customsClearanceEverywhere(deps)) console.log(`[customs] ${line}`);
    for (const line of await jobClocksEverywhere(deps)) console.log(`[free-time] ${line}`);
    for (const line of await sanctionsEverywhere(deps)) console.log(`[sanctions] ${line}`);
    for (const line of await quotesEverywhere(deps)) console.log(`[quotes] ${line}`);
    for (const line of await configEverywhere(deps)) console.log(`[config] ${line}`);
    for (const line of await supplierInvoicesEverywhere(deps)) console.log(`[invoices] ${line}`);
    for (const line of await docDeadlinesEverywhere(deps)) console.log(`[expected-documents] ${line}`);
    for (const line of await followupsEverywhere(deps)) console.log(`[followups] ${line}`);
    for (const line of await tmsEverywhere(deps)) console.log(`[tms] ${line}`);
    for (const line of await noticesEverywhere(deps, noticeIo)) console.log(`[notices] ${line}`);
    for (const line of await transportEverywhere(deps)) console.log(`[transport] ${line}`);
    for (const line of await accountsEverywhere(deps)) console.log(`[accounts] ${line}`);
    for (const line of await chaseEverywhere(deps)) console.log(`[chase] ${line}`);
  } catch (e) {
    console.error(`[sales] comparison pass failed: ${(e as Error).message}`);
  } finally {
    salesBusy = false;
  }
}, salesEvery);
console.log(`sales automation: reading mail with ${salesReader ? salesReader.id : 'rules (no live model)'}, partner quotes with ${quoteReader ? `${quoteReader.id} (the rules check it)` : 'rules'}; comparing due jobs every ${salesEvery / 1000}s`);

const telegram = startTelegramPolling(deps);

const shutdown = async () => {
  await telegram?.stop();
  clearInterval(salesTimer);
  if (mailTimer) clearInterval(mailTimer);
  if (sweepTimer) clearInterval(sweepTimer);
  if (purgeTimer) clearInterval(purgeTimer);
  clearInterval(trialTimer);
  if (aisTimer) clearInterval(aisTimer);
  clearInterval(transshipTimer);
  if (costTimer) clearInterval(costTimer);
  clearInterval(auditTimer);
  await Promise.all(workers.map((w) => w.close()));
  await queue.close();
  await deps.db.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
