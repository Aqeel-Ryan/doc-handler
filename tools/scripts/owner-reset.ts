// The way back in for an Admin or an Owner who lost both their password and their authenticator codes. Run on the server, by a person who can already reach the database.
//   NEW_PASSWORD='a new password of 10 or more characters' pnpm owner:reset -- --email owner@company.com [--keep-mfa]
// It acts on an active Admin or Owner only, turns two-step sign-in off unless --keep-mfa, signs the person out everywhere, and writes an audit entry. The password comes
// from the environment, not the command line (a command line is kept in shell history and visible to other users of the machine).
import os from 'node:os';
import { resetOwnerAccess } from '@spot/access';
import { createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';

loadEnv();
const args = process.argv.slice(2).filter((a) => a !== '--');
const get = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const email = get('--email');
const password = process.env.NEW_PASSWORD;
if (!email || !password) { console.error("usage: NEW_PASSWORD='...' pnpm owner:reset -- --email <admin or owner email> [--keep-mfa]"); process.exit(2); }
const db = createPool();
try {
  const actor = `system:cli:${os.userInfo().username}@${os.hostname()}`;
  const r = await resetOwnerAccess(db, email, { newPassword: password, clearMfa: !args.includes('--keep-mfa') }, actor);
  console.log(`Reset done for ${email} (company ${r.tenantId}). They are signed out everywhere. It is in the audit log as ${actor}.`);
} catch (e) {
  console.error(`Not done: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
