// DEVELOPMENT ONLY: give a seeded account a real email address, so Sandbox messages (which go to the
// Owner's address) can actually arrive, e.g. for the live Zoho check.
//   pnpm exec tsx scripts/dev-set-email.ts owner you@yourdomain.com
// Refuses when NODE_ENV=production. The address is marked unverified until the person connects that
// mailbox. Updates .local-credentials so the dev tools still find the account. Audited. Prints no password.
import fs from 'node:fs';
import { withTenant, createPool } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { loadEnv } from '../packages/db/src/env.ts';
import { CREDENTIALS_FILE, DEV_TENANT_ID } from './seed.ts';

loadEnv();
if (process.env.NODE_ENV === 'production') throw new Error('dev-set-email is for development only');
const [key, raw] = process.argv.slice(2);
const email = (raw ?? '').trim().toLowerCase();
if (!key || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('usage: pnpm exec tsx scripts/dev-set-email.ts <owner|sales.a|sales.b> <email>');
  process.exit(2);
}
const lines = fs.readFileSync(CREDENTIALS_FILE, 'utf8').split('\n');
const i = lines.findIndex((l) => l.startsWith(`${key}=`));
if (i < 0) throw new Error(`no ${key} in .local-credentials`);
const [, current, password] = lines[i]!.match(/=\s*(\S+)\s+(\S+)/) ?? [];
if (!current || !password) throw new Error('malformed .local-credentials');

const db = createPool();
await withTenant(db, DEV_TENANT_ID, async (tx) => {
  const r = await tx.query(`UPDATE app_user SET email = $2, email_verified_at = NULL WHERE email = $1 RETURNING id`, [current, email]);
  if (!r.rowCount) throw new Error(`no account with the address in .local-credentials for ${key}`);
  await audit(tx, { actor: 'script:dev-set-email', action: 'user.email_changed_dev', entity: 'user', entityId: r.rows[0].id, data: { from: current, to: email } });
});
await db.end();
lines[i] = `${key}= ${email} ${password}`;
fs.writeFileSync(CREDENTIALS_FILE, lines.join('\n'), { mode: 0o600 });
console.log(`${key} now signs in as ${email} (same password, in .local-credentials)`);
