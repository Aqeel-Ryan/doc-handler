import { deliver, type ChannelAdapter } from '@marsa/channels';
import type { CostAlertDelivery } from '@marsa/access';
import type { NoticeMailer } from '@marsa/mail/notice';

/**
 * Delivers a model-cost ceiling alert to the OPERATOR (the person who runs the platform), through the notice email sender and the Telegram adapter that already deliver people's own alerts (D-52).
 * The recipients come from the server's configuration only: OPERATOR_ALERT_EMAIL (one address) and OPERATOR_ALERT_TELEGRAM_CHAT (the operator's own Telegram chat id), never from data. The text is
 * a company name and three numbers, nothing from a document. It is internal: no customer or partner address can be reached from here. A channel that is not configured is "skipped".
 */
export interface OperatorAlertIo { telegram: ChannelAdapter | null; mailer: NoticeMailer | null }

export function operatorAlertDeliverer(io: OperatorAlertIo, env: NodeJS.ProcessEnv = process.env, log: (m: string) => void = console.log) {
  return async (m: { subject: string; body: string }): Promise<CostAlertDelivery[]> => {
    const email = env.OPERATOR_ALERT_EMAIL?.trim(), chat = env.OPERATOR_ALERT_TELEGRAM_CHAT?.trim();
    const out: CostAlertDelivery[] = [];
    if (!email) out.push({ channel: 'email', status: 'skipped', detail: 'OPERATOR_ALERT_EMAIL is not set' });
    else if (!io.mailer) out.push({ channel: 'email', status: 'skipped', detail: 'no notice mail service (NOTICE_MAIL_URL or SYSTEM_MAIL_URL)' });
    else {
      try { await io.mailer.send({ to: email, subject: m.subject, text: m.body }); out.push({ channel: 'email', status: 'sent' }); }
      catch (e) { out.push({ channel: 'email', status: 'failed', detail: (e as Error).message }); }
    }
    if (!chat) out.push({ channel: 'telegram', status: 'skipped', detail: 'OPERATOR_ALERT_TELEGRAM_CHAT is not set' });
    else if (!io.telegram) out.push({ channel: 'telegram', status: 'skipped', detail: 'Telegram is not set up on this server' });
    else {
      const d = await deliver(io.telegram, chat, { kind: 'text', text: `${m.subject}\n${m.body}`.slice(0, 3500) }, { inWindow: true, template: null }, log);
      out.push(d.sent ? { channel: 'telegram', status: 'sent' } : { channel: 'telegram', status: 'failed', detail: d.error ?? d.reason });
    }
    return out;
  };
}
