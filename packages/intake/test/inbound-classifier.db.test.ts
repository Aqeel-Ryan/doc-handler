import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, type InboundOutcome } from '../src/service/index.ts';
import type { InboundMail } from '../src/index.ts';

// Places the tests use (shared reference data: added here, removed at the end)
const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------'], ['QADOH', 'QA', 'Doha', '1--45---'], ['AEJEA', 'AE', 'Jebel Ali', '1-------']] as const;
beforeAll(async () => {
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
});
afterAll(async () => {
  // the lanes point at the shared places: they go first, then the places
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

let worldSeq = 0;
const worlds: string[] = [];
const NOW = new Date('2026-11-12T08:00:00Z');
const BODY = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 24 tons, ready 20 December 2026. FOB.\nRegards';

interface World { dom: string; t: string; owner: string; sara: string; omar: string; nadia: string; ali1: string; ali2: string; commonId: string; saraBox: string; omarBox: string }
async function world(): Promise<World> {
  const t = await makeCompany('World Co');
  worlds.push(t);
  const dom = `w${++worldSeq}-${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const user = async (email: string, name: string, handle: string | null, role = 'coordinator') =>
      (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, handle, role) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [email, name, handle, role])).rows[0].id as string;
    const owner = await user(`olivia@${dom}`, 'Olivia Owner', 'olivia', 'owner'), sara = await user(`sara@${dom}`, 'Sara Khan', 'sara'), omar = await user(`omar@${dom}`, 'Omar Haddad', 'omar'), nadia = await user(`nadia@${dom}`, 'Nadia Saleh', 'nadia');
    const ali1 = await user(`ali.h@${dom}`, 'Ali Hassan', 'alih'), ali2 = await user(`ali.r@${dom}`, 'Ali Rashid', 'alir');
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    const mb = async (userId: string, kind: string, addr: string) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'imap', $3) RETURNING id`, [userId, kind, addr])).rows[0].id as string;
    return { dom, t, owner, sara, omar, nadia, ali1, ali2, commonId: await mb(owner, 'common', `rfq@${dom}`), saraBox: await mb(sara, 'personal', `sara@${dom}`), omarBox: await mb(omar, 'personal', `omar@${dom}`) };
  });
}

let seq = 0;
const mailOf = (w: World, o: Partial<InboundMail> & { box?: 'common' | 'sara' | 'omar' }): InboundMail => {
  seq++;
  const box = o.box ?? 'common';
  return {
    mailboxId: box === 'common' ? w.commonId : box === 'sara' ? w.saraBox : w.omarBox, providerId: `p${seq}`, messageId: `<m${seq}@test>`, inReplyTo: [], references: [], threadKey: null,
    from: { address: 'ahmed@abc-trading.test', name: 'ABC Trading' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'Rates please', receivedAt: NOW, text: BODY, attachments: [], senderCheck: { verified: true }, ...o,
  };
};
const rfqOf = async (w: World, out: InboundOutcome) => {
  expect(out.outcome).toBe('rfq');
  return withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT r.*, c.name AS customer_name FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id WHERE r.id = $1`, [(out as { rfqId: string }).rfqId])).rows[0]);
};


const answer = (o: Record<string, unknown> = {}) => ({
  kind: 'new_enquiry', customer_name: '', mode: 'none', origin: '', destination: '', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0,
  weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'likely', unsure_fields: [], ...o,
});
/** A model that answers by task: the enquiry reader says "not an enquiry", the classifier says what it is told. */
const reader = (cls: unknown, enquiry: Record<string, unknown> = { is_enquiry: false }) => new (class {
  readonly id = 'fake'; failures = 0; calls: string[] = [];
  async readJson(t: { name: string }) { this.calls.push(t.name); if (t.name === 'mail-classify') { if (cls === 'fail') { this.failures++; return null; } return cls; } return { ...answer(), ...enquiry }; }
})();
const asked = (w: World, m: InboundMail, r: ReturnType<typeof reader>) => handleInbound(appDb(), w.t, m, { reader: r, now: NOW });
const card = (w: World, id: string) => withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT kind, label, model_kind, reason, state FROM triage_item WHERE id = $1`, [id])).rows[0]);
const ledger = (w: World) => withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT outcome FROM inbound_ledger ORDER BY created_at`)).rows.map((r) => r.outcome as string));
const ROUTE_MAIL = 'Hello, could you tell me what it would cost to send a machine from Shanghai to Doha? About 6 tons.';

// F2 (the owner's rule): only mail the RULES settle as an RFQ is read at intake, and so only that mail can reach the classifier. The mails below carry a clear ask for a price in the subject
// ('Please quote ...': an ask plus a shipping word), which settles them; before F2 a mail with only some shipping words reached the classifier too (that case is now a Possible RFQ: see possible-rfq.db.test.ts).
describe('the classifier in the intake: a card is labelled or promoted, never dropped', () => {
  it('"the model says not an enquiry" no longer drops the mail: it stays a card, labelled by what the classifier says it is', async () => {
    const w = await world();
    const r = reader(answer({ kind: 'invoice_or_bill' }));
    const out = await asked(w, mailOf(w, { subject: 'Please quote: container invoice', text: 'Please find our container shipment paperwork attached for your records.' }), r);
    expect(out.outcome).toBe('person');
    expect(r.calls).toEqual(['enquiry', 'mail-classify']);
    expect(await card(w, (out as { triageId: string }).triageId)).toMatchObject({ kind: 'unreadable', label: 'probably_not_rfq', model_kind: 'invoice_or_bill', state: 'open' });
    expect(await ledger(w)).toEqual(['person']);
  });

  it('a card the classifier cannot place keeps no label; one that is "unclear" is a plain card', async () => {
    const w = await world();
    const out = await asked(w, mailOf(w, { subject: 'Please quote the shipment', text: 'Container shipment, see the attached.' }), reader(answer({ kind: 'unclear' })));
    expect(await card(w, (out as { triageId: string }).triageId)).toMatchObject({ label: null, model_kind: 'unclear' });
  });

  it('a FAILED classifier call is not an opinion: the card is exactly what the rules made, with no label', async () => {
    const w = await world();
    const out = await asked(w, mailOf(w, { subject: 'Please quote the shipment', text: 'Container shipment, see the attached.' }), reader('fail'));
    expect(out.outcome).toBe('person');
    expect(await card(w, (out as { triageId: string }).triageId)).toMatchObject({ kind: 'unreadable', label: null, model_kind: null });
  });

  it('it turns a card into an RFQ only when every value it read is in the mail', async () => {
    const w = await world();
    const good = await asked(w, mailOf(w, { text: ROUTE_MAIL, subject: 'Help with a shipment' }), reader(answer({ origin: 'Shanghai', destination: 'Doha', weight_kg: 6000 })));
    expect(good.outcome).toBe('rfq');
    const r = await rfqOf(w, good);
    expect(r.id).toBeTruthy();
    const w2 = await world();
    const bad = await asked(w2, mailOf(w2, { text: ROUTE_MAIL, subject: 'Help with a shipment' }), reader(answer({ origin: 'Shanghai', destination: 'Doha', weight_kg: 6000, incoterm: 'CIF' })));
    expect(bad.outcome).toBe('person');   // CIF is not in the mail: no RFQ
    expect(await card(w2, (bad as { triageId: string }).triageId)).toMatchObject({ kind: 'unreadable', label: null, model_kind: 'new_enquiry' });
  });

  it('mail the rules already read as an enquiry never reaches the classifier; automatic mail is noise by the rules and never reaches it either', async () => {
    const w = await world();
    const r = reader(answer({ kind: 'other_business' }), { is_enquiry: true });
    const ok = await asked(w, mailOf(w, {}), r);
    expect(ok.outcome).toBe('rfq');
    const noise = await asked(w, mailOf(w, { subject: 'Weekly newsletter', text: 'Freight news. Unsubscribe here.' }), r);
    expect(noise.outcome).toBe('noise');
    expect(r.calls).not.toContain('mail-classify');
  });

  it('the list of cards sorts a labelled card below the unlabelled ones, and no outcome of the classifier is noise', async () => {
    const w = await world();
    await asked(w, mailOf(w, { subject: 'First: please quote', text: 'Container shipment, see the attached.' }), reader(answer({ kind: 'partner_rates' })));
    await asked(w, mailOf(w, { subject: 'Second: please quote', text: 'Container shipment, details attached.' }), reader(answer({ kind: 'unclear' })));
    const rows = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT provider_ref, label, subject FROM triage_item WHERE state = 'open' ORDER BY (label IS NOT NULL), created_at DESC`)).rows);
    expect(rows.map((x) => x.label)).toEqual([null, 'probably_not_rfq']);   // the unlabelled one first; no mark holds a subject
    expect(rows.every((x) => x.subject === null)).toBe(true);
    expect(await ledger(w)).not.toContain('noise');
  });
});
