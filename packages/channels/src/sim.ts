import { randomUUID } from 'node:crypto';
import { ChannelError, messageProblems, type OutboundMessage, type PersonChannel, type SendResult } from './types.ts';

/**
 * The development simulator's adapter. Sending stores nothing itself: the caller logs every message in
 * channel_message (as for WhatsApp), and the simulator page shows that log. Same limits as WhatsApp, so a card that
 * works here works on a phone.
 */
export class SimChannel implements PersonChannel {
  readonly kind = 'whatsapp_sim' as const;
  async send(_to: string, msg: OutboundMessage): Promise<SendResult> {
    const problems = messageProblems(msg);
    if (problems.length) throw new ChannelError(`message not sendable: ${problems.join('; ')}`);
    return { providerMessageId: `sim:${randomUUID()}` };
  }
}

export const simAddress = (userId: string) => `sim:${userId}`;
