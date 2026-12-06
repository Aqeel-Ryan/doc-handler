/**
 * "SEND ALL" (decision 45). One press of the button is one press of Send for each partner request that is shown: every draft's own Send is run, one after the other, and each goes through THE Send route with its
 * own checks (the hash of what is on screen, the customer address, sanctions, no customer in the partner's text, the send limits, the mailbox). A request that is stopped is left behind with its reason; the others
 * go. This function adds nothing of its own: no check is skipped, nothing is sent that was not on the screen, and it never runs by itself (only a click on the button calls it).
 */
export interface Sendable { id: string; run: () => Promise<{ ok: boolean; text: string }> }
export interface SendAllResult { sent: string[]; behind: Array<{ id: string; reason: string }> }

export async function sendAll(items: readonly Sendable[]): Promise<SendAllResult> {
  const out: SendAllResult = { sent: [], behind: [] };
  for (const it of items) {
    let r: { ok: boolean; text: string };
    try { r = await it.run(); } catch { r = { ok: false, text: 'The service is not answering.' }; }
    if (r.ok) out.sent.push(it.id); else out.behind.push({ id: it.id, reason: r.text });
  }
  return out;
}
