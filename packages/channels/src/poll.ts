import type { TelegramAdapter } from './telegram.ts';
import { handleInbound, type ChannelContext } from './handle.ts';

/**
 * One round of Telegram long polling: fetch updates after `offset`, handle each message, and return the next offset (the last update id + 1,
 * which also tells Telegram those are done). A restart that loses the offset is safe: Telegram re-sends what it was not told about, and the
 * duplicate guard (channel_seen) ignores anything already handled.
 */
export async function pollOnce(adapter: TelegramAdapter, ctx: Omit<ChannelContext, 'adapter'>, offset: number | null, timeoutSeconds = 25): Promise<number | null> {
  const updates = await adapter.poll(offset, timeoutSeconds);
  let next = offset;
  for (const u of updates) {
    next = Math.max(next ?? 0, u.update_id + 1);
    for (const m of adapter.parse([u])) await handleInbound({ ...ctx, adapter }, m).catch((e) => (ctx.log ?? console.warn)(`telegram: could not handle a message: ${(e as Error).message}`));
  }
  return next;
}
