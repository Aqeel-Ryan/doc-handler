// DEVELOPMENT ONLY: links a staff member's own WhatsApp number, so the webhook hears it (docs/WHATSAPP-SETUP.md).
//   pnpm wa:link --user owner@example.com --number +97312345678
//   pnpm wa:link --user owner@example.com --number +97312345678 --tenant <company id>   (same email in two companies)
// The email decides the company: the one active account with that email, in any company. The number is stored
// verified and opted in (the person running this vouches that it is their own phone), registered to that company,
// and audited with only its last 4 digits. Then the script checks the path the webhook takes: the registry finds
// the company, the allowlist holds the number for this person, and the agent prototype is on (a warning if not).
// Exits 0 when the webhook will hear the number, 1 when a check fails, 2 on bad arguments.
// Refuses when NODE_ENV=production. Prints no secrets.
import { createPool, withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { agentPrototypeOn } from '@marsa/agent';
import { e164, reachableChannel, tenantForAddress, upsertPersonChannel } from '@marsa/channels';
import { loadEnv } from '../../packages/db/src/env.ts';
import { checkLines, maskNumber, parseLinkArgs, pickAccount, USAGE, type AccountMatch } from './wa-link-args.ts';

loadEnv();
if (process.env.NODE_ENV === 'production') throw new Error('wa:link is for development only');

const args = parseLinkArgs(process.argv.slice(2), e164);
if ('error' in args) {
  console.error(args.error);
  console.error(USAGE);
  process.exit(2);
}

const KIND = 'whatsapp' as const;
const ACTOR = 'script:wa-link';
const db = createPool();
try {
  // app_user is under row-level security, so look in each company in turn (tenant_directory holds only ids).
  const tenants = (await db.query<{ tenant_id: string }>(`SELECT tenant_id FROM tenant_directory ORDER BY tenant_id`)).rows;
  const matches: AccountMatch[] = [];
  for (const { tenant_id } of tenants) {
    const rows = await withTenant(db, tenant_id, async (tx) =>
      (await tx.query<{ id: string; status: string }>(`SELECT id, status FROM app_user WHERE lower(email) = $1`, [args.email])).rows);
    for (const r of rows) matches.push({ tenantId: tenant_id, userId: r.id, status: r.status });
  }
  const account = pickAccount(matches, args.email, args.tenantId);
  if ('error' in account) {
    console.error(account.error);
    process.exitCode = 1;
  } else {
    const shown = maskNumber(args.number);
    try {
      await withTenant(db, account.tenantId, async (tx) => {
        const row = await upsertPersonChannel(tx, { userId: account.userId, kind: KIND, address: args.number, verified: true, actor: ACTOR, now: new Date() });
        await audit(tx, { actor: ACTOR, action: 'person_channel.linked', entity: 'person_channel', entityId: row.id, data: { kind: KIND, number: shown, user_id: account.userId } });
      });
    } catch (e) {
      // The registry refuses a number another company already has: say so plainly, nothing was saved.
      console.error(`Not linked: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    }
    if (!process.exitCode) {
      const registered = (await tenantForAddress(db, KIND, args.number)) === account.tenantId;
      const { reachable, samePerson, agentOn } = await withTenant(db, account.tenantId, async (tx) => {
        const ch = await reachableChannel(tx, KIND, args.number);
        return { reachable: !!ch, samePerson: ch?.user_id === account.userId, agentOn: await agentPrototypeOn(tx) };
      });
      const { lines, ok } = checkLines({ registered, reachable, samePerson, agentOn });
      console.log(`${args.email} · WhatsApp ${shown} · company ${account.tenantId}`);
      for (const l of lines) console.log(`  ${l}`);
      console.log(ok ? 'Linked: the webhook will hear this number.' : 'Not ready: the webhook will not hear this number yet.');
      if (!ok) process.exitCode = 1;
    }
  }
} finally {
  await db.end();
}
