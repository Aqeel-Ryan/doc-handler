/**
 * EV2: the WhatsApp cases seed what they say (fixtures/agent-cases/whatsapp). These check the fixtures, not the chat:
 * the acceptance tests (EV1) use the same cases to check behaviour.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as access from '@marsa/access';
import * as channels from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import * as consistency from '@marsa/module-consistency';
import * as agent from '../src/index.ts';
import { CASE_IDS, loadCase, seedCase, setupDb, type Seeded } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { decodePng, meanLuminance, pixelBox, type Bbox } from '../../../fixtures/agent-cases/whatsapp/files.ts';

const kit = { access, channels, consistency, agent };
let db: Db;

beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

const q = async (s: Seeded, sql: string, args: unknown[] = [], company = s.case.companies[0]!.key) =>
  withTenant(db, s.companies[company]!.tenantId, async (tx) => (await tx.query(sql, args)).rows);

const isDark = ([r, g, b]: [number, number, number]) => r + g + b < 150;

/** Dark in the bbox's middle, light just outside it. */
function darkOnlyAt(bytes: Uint8Array, bbox: Bbox) {
  const img = decodePng(bytes);
  const p = pixelBox(bbox, img.width, img.height);
  const mid = img.pixel(Math.floor((p.x0 + p.x1) / 2), Math.floor((p.y0 + p.y1) / 2));
  const outside = img.pixel(Math.max(0, p.x0 - 4), Math.max(0, p.y0 - 4));
  return isDark(mid) && !isDark(outside);
}

describe('every acceptance step and adversarial item has a case', () => {
  it('covers done 1 to 10 and adversarial 1 to 6', () => {
    const covered = new Set(CASE_IDS.flatMap((id) => loadCase(id).covers));
    for (let n = 1; n <= 10; n++) expect(covered, `done-${n}`).toContain(`done-${n}`);
    for (let n = 1; n <= 6; n++) expect(covered, `adversarial-${n}`).toContain(`adversarial-${n}`);
  });

  it('every case file is named after its id', () => {
    for (const id of CASE_IDS) expect(loadCase(id).id).toBe(id);
  });
});

describe.each(CASE_IDS)('case %s seeds what it says', (id) => {
  let s: Seeded;
  beforeAll(async () => { s = await seedCase(db, kit, id); });

  it('the shipments, documents and open problems', async () => {
    const want = s.case.expect.seeded;
    const a = s.companies[s.case.companies[0]!.key]!;
    if (want.shipments) {
      for (const co of s.case.companies) {
        const refs = (await q(s, `SELECT reference FROM shipment ORDER BY reference`, [], co.key)).map((r) => r.reference);
        expect(refs).toEqual(co.key === s.case.companies[0]!.key ? want.shipments : co.shipments.map((x) => x.reference).sort());
      }
    }
    if (want.documents) {
      for (const [ref, n] of Object.entries(want.documents)) {
        expect((await q(s, `SELECT 1 FROM document WHERE shipment_id = $1`, [a.shipments[ref]!.id])).length).toBe(n);
      }
    }
    const findings = await q(s, `SELECT rule_id, subject_key, owner_party_role FROM finding WHERE state = 'open' ORDER BY rule_id, subject_key`);
    expect(findings.map((f) => ({ rule: f.rule_id, subject: f.subject_key, owner: f.owner_party_role }))).toEqual(want.openFindings);
  });

  it('the cards waiting for the case owner, and those already delivered', async () => {
    const want = s.case.expect.seeded;
    const a = s.companies[s.case.companies[0]!.key]!;
    const owner = a.users[s.case.companies[0]!.shipments[0]!.owner]!;
    const { cards } = await agent.waitingCards(db, a.tenantId, owner.id, s.now, 50);
    // A correction's own card (replace:<proposal id>) is CORR2's behaviour, checked by the acceptance tests: here, the cards
    // as they stood when the corrected file arrived.
    expect(a.cardsBeforeCorrections ?? cards.map((c) => s.alias(c.subject_key)).sort()).toEqual(want.waitingCards);
    for (const c of cards) expect(agent.validateCard({
      subjectKey: c.subject_key, question: c.question, options: c.options, recommended: c.recommended, evidence: c.evidence, contentHash: c.content_hash, expiresAt: c.expires_at,
    })).toEqual([]);
    expect(a.delivered).toHaveLength(want.delivered);
    if (want.delivered) {
      const logged = await q(s, `SELECT provider_message_id FROM channel_message WHERE direction = 'out' AND body->>'type' = 'card' ORDER BY provider_message_id`);
      expect(logged.map((r) => r.provider_message_id)).toEqual(a.delivered.map((d) => d.providerMessageId).sort());
    }
    if (want.handled) {
      const card = await agent.getCard(db, a.tenantId, s.card(want.handled.card), s.now);
      expect(card).toMatchObject({ status: want.handled.status, chosen_option: want.handled.option, chosen_by_name: s.case.companies[0]!.users.find((u) => u.key === want.handled.by)!.displayName, chosen_via: want.handled.via });
    }
  });

  it('the held values, untyped files and replacement proposals', async () => {
    const want = s.case.expect.seeded;
    const a = s.companies[s.case.companies[0]!.key]!;
    const held = await q(s, `SELECT t.document_id, jsonb_array_length(t.reason->'fields') AS n FROM review_task t
      WHERE t.kind = 'extraction_review' AND t.state = 'open' AND t.reason->>'reason' = 'critical_fields_below_threshold'`);
    expect(Object.fromEntries(held.map((h) => [s.docKey(h.document_id), Number(h.n)]))).toEqual(want.heldValues ?? {});
    const untyped = await q(s, `SELECT v.filename FROM document d JOIN document_version v ON v.document_id = d.id
      JOIN review_task t ON t.document_id = d.id AND t.kind = 'classification_triage' AND t.state = 'open' WHERE d.doc_type IS NULL ORDER BY v.filename`);
    expect(untyped.map((r) => r.filename)).toEqual(want.untyped ?? []);
    const proposals = await q(s, `SELECT incoming_document_id, target_document_id, reason, state, finding_id FROM replacement_proposal ORDER BY created_at`);
    expect(proposals.map((p) => ({ correction: s.docKey(p.incoming_document_id), target: s.docKey(p.target_document_id), reason: p.reason, state: p.state }))).toEqual(want.proposals ?? []);
    for (const p of proposals) if (p.reason === 'chase_thread') expect(p.finding_id).toBeTruthy();
    for (const [key, corr] of Object.entries(a.corrections)) expect(corr.proposalId, key).toBeTruthy();
  });

  it('the parties and the spellings a person confirmed', async () => {
    for (const co of s.case.companies) {
      const got = await q(s, `SELECT p.name, a.alias, a.confirmed_at IS NOT NULL AS confirmed FROM party p JOIN entity_alias a ON a.party_id = p.id ORDER BY p.name, a.alias`, [], co.key);
      expect(got).toEqual((co.parties ?? []).flatMap((p) => p.aliases.map((a) => ({ name: p.name, alias: a.alias, confirmed: a.confirmed }))));
    }
  });

  it('the stored pages: a dark box at each held field with a bbox', async () => {
    const want = s.case.expect.seeded;
    const a = s.companies[s.case.companies[0]!.key]!;
    const docs = Object.values(a.shipments).flatMap((sh) => Object.entries(sh.docs));
    for (const at of want.darkAt ?? []) {
      const [, doc] = docs.find(([k]) => k === at.doc)!;
      const spec = s.case.companies[0]!.shipments.flatMap((x) => x.documents).find((d) => d.key === at.doc)!;
      const bbox = spec.holds!.find((h) => h.path === at.path)!.bbox!;
      const row = (await q(s, `SELECT page, bbox FROM extracted_field WHERE id = $1`, [doc.fieldIds[at.path]]))[0]!;
      expect(row.bbox).toEqual(bbox);
      expect(row.page).toBe(1);
      const v = (await q(s, `SELECT object_key, mime_type, content_sha256 FROM document_version WHERE id = $1`, [doc.versionId]))[0]!;
      expect(v.object_key).toBe(doc.objectKey);
      expect(v.mime_type).toBe('image/png');
      expect(darkOnlyAt(await s.deps.store.get(v.object_key), bbox)).toBe(true);
    }
  });

  it('the forwarded files', () => {
    const want = s.case.expect.seeded;
    const magic: Record<string, number[]> = { 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46], 'audio/ogg': [0x4f, 0x67, 0x67, 0x53] };
    for (const f of s.case.forwards ?? []) {
      const got = s.files[f.name]!;
      expect(got.bytes.length).toBeGreaterThan(0);
      if (magic[got.mimeType]) expect([...got.bytes.slice(0, 4)]).toEqual(magic[got.mimeType]);
      if (got.mimeType.includes('spreadsheet')) expect([...got.bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
      if (got.mimeType === 'image/png') decodePng(got.bytes);
      if (f.meanLuminanceBelow !== undefined) expect(meanLuminance(got.bytes)).toBeLessThan(f.meanLuminanceBelow);
    }
    if (want.sameBytes) expect(new Set(want.sameBytes.map((n: string) => s.files[n]!.sha256)).size).toBe(1);
    const shas = Object.values(s.files).map((f) => f.sha256);
    expect(new Set(shas).size).toBe(shas.length - (want.sameBytes ? want.sameBytes.length - 1 : 0));
  });

  it('every inbound step fills into a webhook body', () => {
    for (const step of s.case.inbound) {
      const { body, repeat, from } = s.inbound(step.id);
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/\{\{|@button:|@delivered:|@file:/);
      expect(repeat).toBeGreaterThanOrEqual(1);
      expect(from).toMatch(/^\+\d{8,15}$/);
      expect(text).toContain(`"from":"${from.slice(1)}"`);
    }
  });
});
