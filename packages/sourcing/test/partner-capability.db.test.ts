import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAPABILITIES, capabilityRank, learnFromReply, markOf, neededCapabilities, orderByCapability, recordPartnerReply, refusedCapabilities, rfqNeeds, setCapability, startSourcing, suggestPartners, type ReplyDeps, type ReplyInput } from '../src/service/index.ts';
import type { PartnerReplyRead } from '../src/contracts.ts';
import { addPlaces, appDb, cleanup, FakeStore, fakeScanner, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world, type World } from './service-kit.ts';

/** Round 6.4 (decision 72): what a partner can handle (reefer, dangerous goods, oversized): yes, no or unknown; set by a person or learned from a reply; it only ORDERS the list. */
describe('the rules (no database)', () => {
  it('a request needs the capabilities its flags and its boxes say', () => {
    expect(neededCapabilities({}, [{ containerType: '40HC' }])).toEqual([]);
    expect(neededCapabilities({}, [{ containerType: '40RF' }])).toEqual(['reefer']);
    expect(neededCapabilities({ reefer: true, dangerous_goods: true }, [{ container_type: '20GP' }])).toEqual(['reefer', 'dangerous_goods']);
    expect(neededCapabilities({}, [{ containerType: '20OT' }])).toEqual(['oversized']);
    expect(neededCapabilities({ out_of_gauge: true }, [{ containerType: '40FR' }])).toEqual(['oversized']);
  });
  it('the order is yes, then unknown, then no; the same order inside a group; nobody is dropped', () => {
    const p = (name: string, cap?: 'yes' | 'no') => ({ name, capabilities: cap ? { reefer: { mark: cap, source: 'person', at: 'x', by: 'u' } } : {} });
    const list = [p('a', 'no'), p('b'), p('c', 'yes'), p('d'), p('e', 'yes')];
    expect(orderByCapability(list, ['reefer']).map((x) => x.name)).toEqual(['c', 'e', 'b', 'd', 'a']);
    expect(orderByCapability(list, []).map((x) => x.name)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(capabilityRank({ reefer: { mark: 'yes' } }, ['reefer', 'dangerous_goods'])).toBe(1);
    expect(markOf({}, 'oversized')).toBe('unknown');
  });
  it('a refusal counts only when it clearly names a capability the request needed', () => {
    expect(refusedCapabilities('Sorry, we do not accept reefer cargo.', ['reefer'])).toEqual(['reefer']);
    expect(refusedCapabilities('We cannot take dangerous goods', ['reefer', 'dangerous_goods'])).toEqual(['dangerous_goods']);
    expect(refusedCapabilities('We do not serve that route', ['reefer'])).toEqual([]);
    expect(refusedCapabilities('Reefer space is available', ['reefer'])).toEqual([]);
    expect(refusedCapabilities(null, ['reefer'])).toEqual([]);
    expect(CAPABILITIES).toEqual(['reefer', 'dangerous_goods', 'oversized']);
  });
});

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const deps = (read: PartnerReplyRead): ReplyDeps => ({ readReply: readerReturning(read), store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, now: new Date(NOW.getTime() + 2 * 3_600_000) });
const input = (rfqId: string, partnerId: string, hash: string): ReplyInput => ({ rfqId, partnerId, from: 'rates@han.example', subject: 'Re: rate', body: `reply ${hash}`, messageId: `<${hash}@han.example>`, receivedAt: new Date(NOW.getTime() + 3_600_000), attachments: [] });
const marks = async (tx: Tx, id: string) => (await tx.query(`SELECT capabilities FROM freight_partner WHERE id = $1`, [id])).rows[0].capabilities;

describe('marks in the database', () => {
  it('a person sets a mark (audited); unknown clears it; a bad capability is refused', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const p = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
      await setCapability(tx, `user:${w.user}`, p, 'reefer', 'yes');
      expect((await marks(tx, p)).reefer).toMatchObject({ mark: 'yes', source: 'person' });
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'partner.capability_set' AND entity_id = $1`, [p])).rows[0].n).toBe(1);
      await setCapability(tx, `user:${w.user}`, p, 'reefer', 'unknown');
      expect(await marks(tx, p)).toEqual({});
      await expect(setCapability(tx, 'u', p, 'flying' as never, 'yes')).rejects.toThrow();
    });
  });

  it('the list for a reefer request is yes, unknown, no; nobody is hidden; the not-needed case keeps its order', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const a = await mkPartner(tx, { name: 'A Line', emails: ['a@x.example'], routes: [route('CN', 'QA')] });
      await mkPartner(tx, { name: 'B Line', emails: ['b@x.example'], routes: [route('CN', 'QA')] });
      const c = await mkPartner(tx, { name: 'C Line', emails: ['c@x.example'], routes: [route('CN', 'QA')] });
      await setCapability(tx, 'u', a, 'reefer', 'no'); await setCapability(tx, 'u', c, 'reefer', 'yes');
      const dry = await mkRfq(tx, w, 'FCL');
      expect((await suggestPartners(tx, dry.id))[0]!.matches.map((m) => m.name)).toEqual(['A Line', 'B Line', 'C Line']);
      const cold = await mkRfq(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET reefer = true WHERE id = $1`, [cold.id]);
      const s = (await suggestPartners(tx, cold.id))[0]!;
      expect(s.needs).toEqual(['reefer']);
      expect(s.matches.map((m) => m.name)).toEqual(['C Line', 'B Line', 'A Line']);
      expect(await rfqNeeds(tx, cold.id)).toEqual(['reefer']);
    });
  });

  it('a quote means yes; a clear refusal means no with the sentence kept; an unclear one sets nothing; a person\'s mark is never overwritten', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const p = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
      const rfq = await mkRfq(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET reefer = true WHERE id = $1`, [rfq.id]);
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      await recordPartnerReply(tx, input(rfq.id, p, 'r1'), deps({ kind: 'declined', reason: 'Our manager is away', read_by: 'rules' }));
      expect(await marks(tx, p)).toEqual({});
      await recordPartnerReply(tx, input(rfq.id, p, 'r2'), deps({ kind: 'declined', reason: 'Sorry, we cannot take reefer cargo', read_by: 'rules' }));
      expect((await marks(tx, p)).reefer).toMatchObject({ mark: 'no', source: 'reply', sentence: 'Sorry, we cannot take reefer cargo' });
      await recordPartnerReply(tx, input(rfq.id, p, 'r3'), deps(quoteRead()));
      expect((await marks(tx, p)).reefer).toMatchObject({ mark: 'yes', source: 'reply' });
      await setCapability(tx, 'u', p, 'reefer', 'no');
      expect(await learnFromReply(tx, p, ['reefer'], { outcome: 'quote', quoteId: 'q' })).toEqual([]);
      expect((await marks(tx, p)).reefer).toMatchObject({ mark: 'no', source: 'person' });
    });
  });
});
