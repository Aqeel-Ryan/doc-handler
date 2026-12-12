// The worker: scheduled and queued work. It writes drafts, cards, alerts and timeline entries only; it can never send mail
// (apps/api/test/no-auto-send.unit.test.ts proves the worker cannot reach the send door).
import { Queue, Worker } from 'bullmq';
import { assertRuntimeRole, createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { installUsageSink, jsonReaderFromEnv } from '@spot/llm';
import { ensureLocalImageStep } from '@spot/vision';
import { objectStoreFromEnv, scannerFromEnv } from '@spot/storage';
import { afterSalesTick, lclDigestAll, sweepHandoverFiles } from '@spot/outcome/service';
import { accessRemindersAll, deliverAccessReminderEmails, purgeAccountTokens } from '@spot/access';
import { systemMailerFromEnv } from '@spot/mail/system';
import { purgeAqeel } from '@spot/aqeel/service';
import { demoteIdleAll, filesSealable, refreshDuplicatesAll, sealedObjectStore } from '@spot/kernel';
import { alertUnclaimedAll, alertUnhandledMailAll, remindApprovalsAll, chaseAll, pollAll, sweepAll, type PollAllOptions } from './intake.ts';
import { startE2eInbox } from './e2e-inbox.ts';
import { fakeVisionEnabled, fakeVisionReader } from './fake-vision.ts';
import { fakeMoodEnabled, fakeMoodReader } from './mood.ts';
import { purgeWhatsAppAll, whatsappAll } from './wa-customer.ts';
import { purgeStaffLineAll, staffUpdatesAll } from './wa-staff.ts';

loadEnv();
const connection = { url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6389', maxRetriesPerRequest: null as null };
const db = createPool();
await assertRuntimeRole(db);
installUsageSink(db);               // no model call is made without a usage record
ensureLocalImageStep();           // round 4.1 (decision 70): the local reading step (Tesseract, on this server) is installed before any image can reach the gateway; without it every image is refused
// Round 7.2: MARSA's own account mail (never RFQ mail). Only the access-end reminder is sent from here, one plain sentence with a date; without a sender nothing is sent and the bell notice is all there is.
const systemMailer = systemMailerFromEnv();
const reader = jsonReaderFromEnv(db); // null unless a model is switched on: then the rules read everything. Always the name-shield gateway, with each company's dictionary from the database (decision 28)

let files = null;
try {
  // round 5.2: every stored file is sealed (FILE key ring, packages/kernel/src/sealed-files.ts); without a FILE key nothing is kept
  if (!filesSealable(process.env)) throw new Error('FILE_KEY is not set: stored files are sealed, so none can be kept (docs/records/SEALING.md)');
  files = { store: sealedObjectStore(objectStoreFromEnv(process.env)), scanner: scannerFromEnv(process.env) }; await files.store.ensureReady();
} catch (e) { console.error(`[worker] file storage is not available: ${(e as Error).message}. Partner replies are kept as text; their attachments are not.`); files = null; }

// What every mail is read with. The browser-test stack alone reads a partner's scan with the fake image reader, reads a customer's mood with the fake mood reader, and opens its test inbox (both off in production).
const readWith: PollAllOptions = { reader, files, ...(fakeVisionEnabled() ? { imageReader: fakeVisionReader() } : {}), ...(fakeMoodEnabled() ? { moodReader: fakeMoodReader() } : {}) };
const inbox = startE2eInbox(db, readWith);

const every = (name: string, seconds: number) => ({ name, seconds });
const PASSES = [every('poll', Number(process.env.WORKER_POLL_SECONDS ?? 30)), every('chase', Number(process.env.WORKER_CHASE_SECONDS ?? 900)), every('unclaimed', Number(process.env.WORKER_UNCLAIMED_SECONDS ?? 300)), every('sweep', Number(process.env.WORKER_SWEEP_SECONDS ?? 300)), every('aftersales', Number(process.env.WORKER_AFTERSALES_SECONDS ?? 900)), every('aqeel-purge', Number(process.env.WORKER_AQEEL_PURGE_SECONDS ?? 86400)), every('learning-idle', Number(process.env.WORKER_LEARNING_IDLE_SECONDS ?? 86400)), every('duplicates', Number(process.env.WORKER_DUPLICATES_SECONDS ?? 86400)), every('lcl-digest', Number(process.env.WORKER_LCL_DIGEST_SECONDS ?? 21600)), every('handover-files', Number(process.env.WORKER_HANDOVER_FILES_SECONDS ?? 3600)), every('whatsapp', Number(process.env.WORKER_WA_SECONDS ?? 15)), every('wa-purge', Number(process.env.WORKER_WA_PURGE_SECONDS ?? 86400)), every('staff-updates', Number(process.env.WORKER_STAFF_SECONDS ?? 60)), every('access-reminders', Number(process.env.WORKER_ACCESS_REMINDERS_SECONDS ?? 3600))];
const queue = new Queue('spot', { connection: { ...connection } });
for (const p of PASSES) await queue.upsertJobScheduler(p.name, { every: p.seconds * 1000 }, { name: p.name });

let polling = false;   // one read pass at a time
const worker = new Worker('spot', async (job) => {
  if (job.name === 'poll') {
    if (polling) return;
    polling = true;
    try { const n = await pollAll(db, readWith); if (n && process.env.WORKER_LOG === '1') console.log(`[worker] ${n} mail(s) handled`); } finally { polling = false; }
  } else if (job.name === 'unclaimed') { await alertUnclaimedAll(db); await alertUnhandledMailAll(db); await remindApprovalsAll(db); }
  else if (job.name === 'sweep') { await sweepAll(db); await purgeAccountTokens(db, new Date()); }   // round 7.2: used and expired password-reset links and the old forgot-password counters
  else if (job.name === 'chase') await chaseAll(db);
  else if (job.name === 'aftersales') await afterSalesTick(db, new Date());
  else if (job.name === 'aqeel-purge') await purgeAqeel(db, new Date());
  else if (job.name === 'duplicates') await refreshDuplicatesAll(db);   // the daily full recompute of the possible-duplicate marks (nothing is merged; no mail is read)
  else if (job.name === 'lcl-digest') await lclDigestAll(db, new Date());   // once a week per person who switched it on: a TEXT and an alert; no mailbox is touched and nothing is sent
  else if (job.name === 'handover-files') { if (files) await sweepHandoverFiles(db, files.store, new Date()); }   // decision 66 (owner, 3.3): a cancelled or replaced hand-over draft's PDF, and a stored PDF no row holds, are deleted
  else if (job.name === 'learning-idle') await demoteIdleAll(db, new Date());   // an entry nobody used for 180 days goes back to learning (no mail is read)
  // round 4.3: the WhatsApp customer line. The chats the webhook saved are sorted (by rules; the model reads only RFQ chats); answers are handled; nothing is sent. Daily: text past its retention is deleted (decision 33)
  else if (job.name === 'whatsapp') await whatsappAll(db, { reader, files });   // the files are scanned by the same scanner as partner-reply files and kept sealed in the same store
  else if (job.name === 'wa-purge') { await purgeWhatsAppAll(db, new Date(), files?.store ?? null); await purgeStaffLineAll(db, new Date()); }   // the files go with their messages (no object is left behind); the staff line's answered messages, old codes and idle links
  // round 4.4: the staff line. Copies of the alerts a linked person switched on, only while someone still waits on them, in working time, 6 an hour and 30 a day; never a sanctions alert
  else if (job.name === 'staff-updates') await staffUpdatesAll(db, new Date());
  // round 7.1 (decision 74): 14, 7 and 1 days before a company's end date, a notice for its Owner and Admin (the bell); a row is kept for the system email of round 7.2. Nothing is sent and no mail is read
  else if (job.name === 'access-reminders') { await accessRemindersAll(db, new Date()); if (systemMailer) await deliverAccessReminderEmails(db, systemMailer, new Date()); }   // round 7.2: the same reminder by email to the Owner and the Admin, once per row
}, { connection: { ...connection } });
worker.on('failed', (j, e) => console.error(`[worker] ${j?.name} failed: ${e.message}`));
console.log('worker started');

const stop = async () => { inbox?.close(); await worker.close(); await queue.close(); await db.end(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
