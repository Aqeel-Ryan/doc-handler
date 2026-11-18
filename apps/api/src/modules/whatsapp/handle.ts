import { firstTimeSeen, looksLikeCode, normaliseCode, personByPhone, redeemLinkCode } from '@marsa/access';
import type { Deps } from '@marsa/module-consistency';
import { RateLimiter } from '../../common/auth.guard.ts';
import { answer, helpMessage, notLinked } from './bot.ts';
import type { Incoming, Out } from './client.ts';

/** One incoming WhatsApp message: link the number, or answer the person behind it. Replies go back to the sender and nobody else. */

// A guessed code links a stranger's phone to someone's account, so tries are limited per number and overall.
const perPhoneTries = new RateLimiter(5, 3_600_000);
const allTries = new RateLimiter(100, 3_600_000);
// Strangers get a short pointer, not a conversation.
const strangerReplies = new RateLimiter(3, 3_600_000);

/** "link ABCD-EFGH", "/start ABCD-EFGH" or just the code. */
export function codeIn(text: string): string | null {
  const t = text.trim();
  const m = t.match(/^\/?(?:link|start)\s+(.+)$/i);
  const candidate = m ? m[1]! : t;
  return looksLikeCode(candidate) ? normaliseCode(candidate) : null;
}

export async function handleIncoming(deps: Deps, msg: Incoming, send: (to: string, o: Out) => Promise<boolean>): Promise<void> {
  if (!(await firstTimeSeen(deps.db, msg.id))) return;
  const reply = async (outs: Out[]) => { for (const o of outs) await send(msg.from, o); };
  try {
    const person = await personByPhone(deps.db, msg.from, deps.now());
    if (!person) {
      const code = msg.text ? codeIn(msg.text) : null;
      if (code) {
        if (!perPhoneTries.allow(msg.from) || !allTries.allow('all')) return reply([{ kind: 'text', text: 'Too many tries. Wait a while, then make a new code on the Account page.' }]);
        const r = await redeemLinkCode(deps.db, msg.from, code, deps.now());
        if (!r.ok) return reply([{ kind: 'text', text: 'That code did not work. It may have expired or been used. Make a new one on the Account page.' }]);
        const linked = await personByPhone(deps.db, msg.from, deps.now());
        if (!linked) return reply([notLinked]);
        return reply([{ kind: 'text', text: `Linked to MARSA as ${linked.displayName}.` }, helpMessage(linked)]);
      }
      if (strangerReplies.allow(msg.from)) await reply([notLinked]);
      return;
    }
    await reply(await answer(deps, person, { text: msg.text, buttonId: msg.buttonId }));
  } catch (e) {
    console.warn(`whatsapp: could not answer a message: ${(e as Error).message}`);
    await reply([{ kind: 'text', text: 'Something went wrong on my side. Try again in a moment, or use the web.' }]).catch(() => undefined);
  }
}
