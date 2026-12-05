import http from 'node:http';
import { withoutTenant, withTenant, type Db } from '@spot/db';
import { buildMailItem } from '@spot/mail';
import { deliverItem, type PollAllOptions } from './intake.ts';

/**
 * The browser tests' INBOX: a FAKE MAIL SOURCE for the worker. With E2E_FAKE_MAIL=1, E2E_INBOX_PORT set and NODE_ENV not production, the worker listens on 127.0.0.1 only for
 * POST /__e2e/inbound { mailbox: "<address>", raw: "<the RFC 822 message, base64>" } and hands that mail to the intake EXACTLY as a mailbox poll does: the real parser and sender check
 * (buildMailItem: only Authentication-Results stamped by a trusted server count), then deliverItem (toInbound, handleInbound with the partner-reply and customer-answer hooks).
 * It answers what the intake did with the mail. Nothing is sent, and it never starts in production (apps/worker/test/e2e-inbox.unit.test.ts). Only e2e/run.ts sets these variables.
 */
export const e2eInboxEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_MAIL === '1' && env.NODE_ENV !== 'production' && /^\d+$/.test(env.E2E_INBOX_PORT ?? '');

const MAX_BODY = 30 * 1024 * 1024;
let seq = 0;

/** The company and mailbox a test's mail is delivered to, by the mailbox's address. */
async function mailboxByAddress(db: Db, address: string): Promise<{ tenantId: string; id: string; provider: 'google' | 'microsoft' | 'imap' } | null> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  for (const t of tenants) {
    const row = await withTenant(db, t, async (tx) => (await tx.query(`SELECT id, provider FROM mailbox WHERE lower(address) = lower($1) ORDER BY kind DESC LIMIT 1`, [address])).rows[0]);
    if (row) return { tenantId: t, id: row.id as string, provider: row.provider as 'google' | 'microsoft' | 'imap' };
  }
  return null;
}

/** Starts the inbox, or returns null when it is not switched on (always in production). */
export function startE2eInbox(db: Db, o: PollAllOptions, env: NodeJS.ProcessEnv = process.env): http.Server | null {
  if (!e2eInboxEnabled(env)) return null;
  const answer = (res: http.ServerResponse, status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/__e2e/inbound') return answer(res, 404, { error: 'not found' });
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      void (async () => {
        try {
          const b = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { mailbox?: string; raw?: string };
          if (!b.mailbox || !b.raw) return answer(res, 400, { error: 'mailbox and raw are required' });
          const mb = await mailboxByAddress(db, b.mailbox);
          if (!mb) return answer(res, 404, { error: `no mailbox ${b.mailbox}` });
          const item = await buildMailItem({ mailboxId: mb.id, provider: mb.provider, providerId: `e2e-inbox-${Date.now()}-${++seq}`, raw: new Uint8Array(Buffer.from(b.raw, 'base64')) });
          answer(res, 200, await deliverItem(db, mb.tenantId, item, o));
        } catch (e) {
          answer(res, 500, { error: e instanceof Error ? e.message : 'failed' });
        }
      })();
    });
  });
  server.listen(Number(env.E2E_INBOX_PORT), '127.0.0.1');
  return server;
}
