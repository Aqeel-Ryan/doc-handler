import type { Browser, TestInfo } from '@playwright/test';
import { CUSTOMER_TEMPLATES } from '../../packages/intake/src/whatsapp/rules.ts';
import { STAFF_LINE_TEMPLATES } from '../../packages/intake/src/staffline/templates.ts';
import { standin, submitted } from '../../tools/dev/meta-standin/client.ts';
import { asPersonApi } from './roles';

/**
 * The browser stack's Meta is the META STAND-IN (round 4.5; e2e/run.ts starts it; tools/dev/meta-standin). A line is connected the way the Admin does it, through the connection screen's routes: the ids and
 * the secrets go in (sealed, never shown back), the stand-in is given the same values and the webhook address MARSA shows (Meta's handshake is made), the templates as the record words them are approved,
 * "Sync with Meta" pulls them, and the Admin switches the line on. The specs then send messages and taps FROM the stand-in (signed webhooks) and read what MARSA sent from its outbox.
 */
export const STANDIN = process.env.META_STANDIN_URL ?? 'http://127.0.0.1:4118';
export const meta = standin(STANDIN);
export const LINES = {
  customer: { line: 'customer', phoneNumberId: '5550001', wabaId: '6660001', accessToken: 'EAAe2e-customer-token-0123456789', appSecret: 'e2ecustomerappsecret0001', verifyToken: 'e2e-verify-customer' },
  staff: { line: 'staff', phoneNumberId: '5550002', wabaId: '6660001', accessToken: 'EAAe2e-staff-token-0123456789abcd', appSecret: 'e2estaffappsecret0000002', verifyToken: 'e2e-verify-staff' },
} as const;
export const TEMPLATE_WORDS = { customer: CUSTOMER_TEMPLATES, staff: STAFF_LINE_TEMPLATES as Record<string, { body: string; button: string | null }> };
interface LineView { webhookUrl: string | null; enabled: boolean; status: string }

/** Connects one line as the Admin would, and switches it on. Idempotent (each language project runs it again). */
export async function connectLine(browser: Browser, info: TestInfo, which: 'customer' | 'staff'): Promise<LineView> {
  const l = LINES[which];
  const put = await asPersonApi<{ lines: Record<string, LineView> }>(browser, 'admin', info, 'PUT', '/settings/whatsapp/line', l);
  const view = put.lines[which]!;
  const shake = await meta.line({ phoneNumberId: l.phoneNumberId, wabaId: l.wabaId, token: l.accessToken, appSecret: l.appSecret, webhookUrl: view.webhookUrl, verifyToken: l.verifyToken, displayPhone: which === 'customer' ? '+974 4444 0001' : '+974 4444 0002', verifiedName: 'Gulf Example Freight' });
  if (shake.handshake !== 'ok') throw new Error(`Meta's handshake with MARSA did not pass: ${shake.handshake}`);
  await meta.templates(submitted(l.wabaId, TEMPLATE_WORDS[which], { notify: false }));
  await asPersonApi(browser, 'admin', info, 'POST', '/settings/whatsapp/sync', { line: which });
  return (await asPersonApi<{ lines: Record<string, LineView> }>(browser, 'admin', info, 'PATCH', '/settings/whatsapp', { line: which, enabled: true })).lines[which]!;
}
/** Switches the line off again, so no other spec sees it. */
export const lineOff = (browser: Browser, info: TestInfo, which: 'customer' | 'staff') => asPersonApi(browser, 'admin', info, 'PATCH', '/settings/whatsapp', { line: which, enabled: false });
