'use client';
import { useRouter } from 'next/navigation';
import { apiFetch, errorText } from '@/lib/client';
import type { MadeRfq } from '@/lib/inbox';
import { paneHref } from '@/lib/pane';

/**
 * "Make an RFQ from it" from a row's right-click menu: the same route as the conversation's button and the Possible RFQ's (POST …/make-rfq), then the new RFQ's pane on "Check the request" (the same screen, decision 60). Only the RFQ's id goes in the
 * address, never anything of the mail. Returns the error text when it cannot be made.
 */
export function useMakeRfq(down: string): (mailboxId: string, messageId: string) => Promise<string | null> {
  const router = useRouter();
  return async (mailboxId, messageId) => {
    const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}/make-rfq`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
    if (!r || !r.ok) return r ? errorText(r) : down;
    const made = (await r.json()) as MadeRfq;
    router.push(paneHref(made.id, 'check_request'));
    return null;
  };
}
