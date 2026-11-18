// DEVELOPMENT ONLY: makes a one-time link that connects a staff member's Telegram account to MARSA (docs/TELEGRAM-SETUP.md).
//   pnpm tg:link --user owner@example.com
//   pnpm tg:link --user owner@example.com --tenant <company id>   (same email in two companies)
// The email decides the company: the one active account with that email, in any company. The script prints
// https://t.me/<bot>?start=<token>; the person opens it on their phone and presses Start. The token works once and
// expires after 15 minutes; only its hash is stored, and the printed link is the only copy. The bot's username comes
// from TELEGRAM_BOT_USERNAME in .env (never printed back besides inside the link).
// Exits 0 when a link was made, 1 when it could not be, 2 on bad arguments. Refuses when NODE_ENV=production.
import { createPool, withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { issueLinkToken, LINK_TOKEN_TTL_MS } from '@marsa/channels';
import { loadEnv } from '../../packages/db/src/env.ts';
import { pickAccount, type AccountMatch } from './wa-link-args.ts';
import { deepLink, parseTgLinkArgs, USAGE } from './tg-link-args.ts';

loadEnv();
if (process.env.NODE_ENV === 'production') throw new Error('tg:link is for development only');

const args = parseTgLinkArgs(process.argv.slice(2));
if ('error' in args) {
  console.error(args.error);
  console.error(USAGE);
  process.exit(2);
}
const username = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '');
if (!username) {
  console.error('TELEGRAM_BOT_USERNAME is not set. Put the bot\'s username (from @BotFather, without the @) in .env.');
  process.exit(1);
}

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
    const { token } = await withTenant(db, account.tenantId, async (tx) => {
      const t = await issueLinkToken(tx, { userId: account.userId, kind: 'telegram', now: new Date() });
      await audit(tx, { actor: 'script:tg-link', action: 'channel_link_token.issued', entity: 'app_user', entityId: account.userId, data: { kind: 'telegram' } });
      return t;
    });
    console.log(`${args.email} · company ${account.tenantId}`);
    console.log(`Open this on your phone and press Start (works once, ${LINK_TOKEN_TTL_MS / 60_000} minutes):`);
    console.log(deepLink(username, token));
  }
} finally {
  await db.end();
}
