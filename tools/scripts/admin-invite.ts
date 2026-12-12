// Prints a fresh one-time sign-up link for the Admin of a company the operator added, on the server (round 7.1). The operator console never shows this link (it would let the operator become the Admin);
// round 7.2 emails it to the Admin instead and this script is no longer needed.
//   pnpm admin:invite -- --company <company id> --admin-email admin@abc.test
import { createInvite } from '@spot/access';
import { createPool, withTenant } from '@spot/db';
import { loadEnv } from '@spot/db/env';

loadEnv();
const args = process.argv.slice(2).filter((a) => a !== '--');
const get = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const company = get('--company'), email = get('--admin-email');
if (!company || !email) { console.error('usage: pnpm admin:invite -- --company <company id> --admin-email <the Admin\'s address>'); process.exit(2); }
const db = createPool(process.env.DATABASE_URL);
try {
  const inv = await withTenant(db, company, (tx) => createInvite(tx, email, 'admin', 'system:admin-invite'));
  const origin = (process.env.WEB_ORIGIN || 'http://127.0.0.1:3110').replace(/\/+$/, '');
  console.log(`Admin invite (one use, valid until ${inv.expiresAt.toISOString()}):\n${origin}/invite/${inv.token}`);
} catch (e) {
  console.error(`Not done: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
