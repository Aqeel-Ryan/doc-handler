import { assertRuntimeRole, createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { assertSafeAuthConfig, createOperatorPool } from '@spot/access';
import { installUsageSink, jsonReaderFromEnv } from '@spot/llm';
import { ensureLocalImageStep } from '@spot/vision';
import { objectStoreFromEnv, scannerFromEnv } from '@spot/storage';
import { filesSealable, sealedObjectStore } from '@spot/kernel';
import { systemMailerFromEnv } from '@spot/mail/system';
import { seedSampleCompany } from '@spot/quoting/sample';
import { createApp } from './app.module.ts';
import { fakeComposeDeps, fakeInboxDeps, fakeInboxEnabled, fakeInboxFetch } from './modules/inbox/fake-inbox.ts';

loadEnv();
assertSafeAuthConfig();
const db = createPool();
await assertRuntimeRole(db);   // production only: the app must not run as an owner or a role that bypasses row-level security
installUsageSink(db);                // no model call is made without a usage record
ensureLocalImageStep();           // round 4.1 (decision 70): the local reading step (Tesseract, on this server) is installed before any image can reach the gateway; without it every image is refused
// Round 7.1: the operator console. Its own database role (OPERATOR_DATABASE_URL); without it the /operator routes do not exist.
const operatorDb = process.env.OPERATOR_DATABASE_URL ? createOperatorPool() : undefined;
if (!operatorDb) console.warn('OPERATOR_DATABASE_URL is not set: the operator console is off.');
// Round 7.2: the system sender (MARSA's own account mail), from .env. Without it the product says so: no link is emailed, the server's printed-link path stays.
const systemMailer = systemMailerFromEnv();
if (!systemMailer) console.warn('SYSTEM_MAIL_FROM and SYSTEM_MAIL_SMTP_URL are not set: no sign-up or password-reset email is sent (docs/END-CHECKLIST.md, "System email").');
const reader = jsonReaderFromEnv(db);  // null unless a model is switched on: then the rules read everything. Always the name-shield gateway, with each company's dictionary from the database (decision 28)
let files = null;
try {
  // round 5.2: every stored file is sealed (FILE key ring, packages/kernel/src/sealed-files.ts); without a FILE key nothing is kept
  if (!filesSealable(process.env)) throw new Error('FILE_KEY is not set: stored files are sealed, so none can be kept (docs/records/SEALING.md)');
  files = { store: sealedObjectStore(objectStoreFromEnv(process.env)), scanner: scannerFromEnv(process.env) }; await files.store.ensureReady();
} catch (e) { console.error(`file storage is not available: ${(e as Error).message}. Partner replies can be pasted, but their attachments cannot be kept.`); files = null; }
let scanner = null;   // its own: showing a mail attachment needs the scan, never the store
try { scanner = scannerFromEnv(process.env); } catch (e) { console.error(`no malware scanner: ${(e as Error).message}. Mail attachments are not shown.`); }
// The browser tests' fake mail provider (apps/api/src/modules/inbox/fake-inbox.ts): only with E2E_FAKE_MAIL=1, never in production.
const app = await createApp({ db, operatorDb, systemMailer, sampleSeed: (appDb, tenantId) => seedSampleCompany(appDb, tenantId, { store: files?.store ?? null }), now: () => new Date(), reader, files, scanner, ...(fakeInboxEnabled() ? { inbox: fakeInboxDeps(), compose: fakeComposeDeps(), fetchOriginal: fakeInboxFetch } : {}) });
const port = Number(process.env.API_PORT ?? 4110);
const host = process.env.HOST || '127.0.0.1';
await app.listen(port, host);
console.log(`api listening on ${host}:${port}`);
