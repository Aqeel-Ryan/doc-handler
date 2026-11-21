import { randomInt } from 'node:crypto';
import type { Db, Tx } from '@marsa/db';
import { withoutTenant } from '@marsa/db';

/**
 * Self-serve onboarding: a new company either connects Outlook (or another mailbox) or forwards mail to its own unique address, MARSA processes the first email, and a guided review follows.
 * The address is a random local part (`in-xxxxxxxxxxxx`) at INBOUND_MAIL_DOMAIN; the table that maps it to a company is outside row-level security and holds nothing else.
 */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const random = () => `in-${Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]!).join('')}`;

export const inboundDomain = (env: NodeJS.ProcessEnv = process.env) => (env.INBOUND_MAIL_DOMAIN ?? '').trim().toLowerCase() || null;

/** The company's address, made on first use and the same ever after. */
export async function ensureInboundAddress(tx: Tx, tenantId: string): Promise<string> {
  const have = (await tx.query(`SELECT local_part FROM inbound_address WHERE tenant_id = $1`, [tenantId])).rows[0];
  if (have) return have.local_part as string;
  for (let i = 0; i < 5; i++) {
    const lp = random();
    const r = await tx.query(`INSERT INTO inbound_address (tenant_id, local_part) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING local_part`, [tenantId, lp]);
    if (r.rowCount) return lp;
    const again = (await tx.query(`SELECT local_part FROM inbound_address WHERE tenant_id = $1`, [tenantId])).rows[0];
    if (again) return again.local_part as string;
  }
  throw new Error('could not make an inbound address');
}

/** The company an inbound recipient belongs to, or null. Only the local part counts; the domain must be ours when one is configured. */
export async function tenantForRecipient(db: Db, recipient: string, domain: string | null = inboundDomain()): Promise<string | null> {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(recipient.trim().toLowerCase().replace(/^.*<|>.*$/g, ''));
  if (!m || !/^in-[a-z2-7]{12}$/.test(m[1]!)) return null;
  if (domain && m[2] !== domain) return null;
  return withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM inbound_address WHERE local_part = $1 AND enabled`, [m[1]])).rows[0]?.tenant_id ?? null);
}

export interface OnboardingState {
  address: string | null;
  mailbox_connected: boolean;
  first_email_at: string | null;
  first_document: { id: string; status: string; shipment_id: string; filename: string | null } | null;
  review_open: boolean;
  steps: Array<{ key: 'choose' | 'first_email' | 'review'; done: boolean }>;
  complete: boolean;
}
export async function onboardingState(tx: Tx, tenantId: string): Promise<OnboardingState> {
  const addr = (await tx.query(`SELECT local_part FROM inbound_address WHERE tenant_id = $1`, [tenantId])).rows[0]?.local_part as string | undefined;
  const domain = inboundDomain();
  const mailbox = !!(await tx.query(`SELECT 1 FROM mailbox WHERE status <> 'disconnected' LIMIT 1`)).rows[0];
  const first = (await tx.query(`SELECT min(at) AS at FROM usage_request WHERE counted`)).rows[0]?.at as Date | null;
  const firstMail = first ?? ((await tx.query(`SELECT min(created_at) AS at FROM mail_message`)).rows[0]?.at as Date | null);
  const doc = (await tx.query(`SELECT d.id, d.status, d.shipment_id, (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) AS filename FROM document d ORDER BY d.created_at LIMIT 1`)).rows[0];
  const reviewed = !!doc && !['received', 'extracting', 'triage', 'review', 'match_conflict'].includes(doc.status);
  const steps = [{ key: 'choose' as const, done: mailbox || !!addr }, { key: 'first_email' as const, done: !!firstMail }, { key: 'review' as const, done: reviewed }];
  return { address: addr && domain ? `${addr}@${domain}` : null, mailbox_connected: mailbox, first_email_at: firstMail ? new Date(firstMail).toISOString() : null, first_document: doc ?? null, review_open: !!doc && !reviewed, steps, complete: steps.every((s) => s.done) };
}
