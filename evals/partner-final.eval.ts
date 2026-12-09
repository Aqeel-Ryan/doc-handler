// The FINAL blind partner set of round 5.4 (30 replies, fixtures/partner-final/partner-final-30.json; run once, untouched; never edited), pinned as partner-quote-final: whole replies right
// against the truth, floor PINNED_PARTNER_FINAL = 15 (15 when run). The two hard rules are CHECKS that fail the eval outright: any money figure WRONG; a reply that stops short read as reaching the
// destination. Replay of the recordings only. A reply with no recording fails the eval (scored whole or not at all). The scoring is the harness's own (tools/scripts/lib/final-sets.ts), unchanged.
import { readPartnerReply } from '../packages/sourcing/src/quote/index.ts';
import { keyOfRead } from '../fixtures/partner-cases/run.ts';
import { finalCtx, loadPartnerFinal, scoreFinal, type FinalResult } from '../tools/scripts/lib/final-sets.ts';
import { plain, replayReader, type Eval } from './lib.ts';

export const PINNED_PARTNER_FINAL = 15;

export const evals: Eval[] = [{
  name: 'partner-quote-final', task: 'partner-quote', what: 'final blind partner replies (30, round 5.4), vs the truth; no wrong money figure, no stop-short read as reaching',
  async run() {
    const { reader } = replayReader();
    const out: FinalResult[] = [];
    for (const c of loadPartnerFinal()) {
      let result;
      try { result = await readPartnerReply(c.reply, finalCtx(c, reader)); } catch (e) { throw new Error(`final partner set: ${c.id} could not be replayed (${(e as Error).message.slice(0, 120)}): the set is scored whole or not at all`); }
      const key = plain(keyOfRead(result.read, c));
      const opts = result.read && result.read.kind === 'options' ? result.read.options : [];
      out.push(scoreFinal(c, result.read, key, opts, `${c.reply.subject}\n${c.reply.body}${c.reply.attachments ? `\n${c.reply.attachments}` : ''}`, result.modelFailed));
    }
    const money = out.filter((r) => r.moneyWrong?.length).map((r) => `${r.id}: ${r.moneyDetail!.join(', ')}`);
    const reaching = out.filter((r) => r.reaching).map((r) => r.id);
    if (money.length) throw new Error(`a money figure is WRONG on the final partner set (${money.join('; ')}): the hard rule`);
    if (reaching.length) throw new Error(`a reply that stops short is read as reaching the destination (${reaching.join(', ')}): the hard rule`);
    return { passed: out.filter((r) => r.whole).length, total: out.length, limit: PINNED_PARTNER_FINAL, note: `money wrong 0; stop-short read as reaching 0; stop-short read as not stated ${out.filter((r) => r.notStated).length}` };
  },
}];
