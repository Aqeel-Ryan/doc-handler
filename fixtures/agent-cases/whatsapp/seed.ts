/**
 * Seeds one WhatsApp case (fixtures/agent-cases/whatsapp/cases/<id>.json) into the test database with the
 * module-consistency testkit (EV2). No PDFs and no model: documents are inserted already read (addDocument), problems
 * come from reconciliation, cards from the agent's own raiseCards.
 *
 * This file sits outside every package, so it cannot import @marsa/* by name, and must not deep-import a module. The
 * test passes the modules it already imports:
 *
 *   import * as access from '@marsa/access';
 *   import * as channels from '@marsa/channels';
 *   import * as consistency from '@marsa/module-consistency';
 *   import * as agent from '../src/index.ts';
 *   const s = await seedCase(db, { access, channels, consistency, agent }, 'two-problems');
 *
 * Symbolic values in a case's inbound vars:
 *   @button:<card>|<option>   the reply-button id of that option ("d:<decision id>:<option id>")
 *   @delivered:<card>         the provider id the card was delivered under (after.deliver)
 *   @file:<name>|<field>      filename, mimeType, sha256 or mediaId of a forwarded file
 * A <card> is its subject key, with a document key in place of a document id: chase:shipper, read:pl:cargo.gross_weight_kg.
 * A step's "from" is a user key ("owner", "b:owner" for another company) or a literal E.164 number.
 */
import { withTenant, type Db } from '../../../packages/db/src/index.ts';
import { normaliseCommercial } from '../../../packages/kernel/src/index.ts';
import { addDocument, makeDeps, newShipment, newTenant, setDeadline } from '../../../packages/module-consistency/test/testkit.ts';
import { loadCase, type CaseFile, type DocSpec } from './cases.ts';
import { fileBytes, MIME, sha256, type FileSpec } from './files.ts';
import { webhook } from './webhooks.ts';

export * from './cases.ts';
/** The testkit's database setup, for tests outside module-consistency (they may not import its test folder). */
export { setupDb } from '../../../packages/module-consistency/test/testkit.ts';

// ── what the test passes in ──

type Fn = (...args: any[]) => any;
export interface Kit {
  access: { createUser: Fn };
  channels: { upsertPersonChannel: Fn; channelForUser: Fn; recordOutbound: Fn };
  consistency: { reconcileShipment: Fn; refreshReplacementProposal: Fn; saveShipmentContact: Fn };
  agent: { setAgentPrototype: Fn; raiseCards: Fn; waitingCards: Fn; chooseOption: Fn; cardMessage: Fn; buttonId: Fn };
}

// ── what the seed gives back ──

export interface SeededDoc { documentId: string; versionId: string; fieldIds: Record<string, string>; objectKey: string | null }
export interface SeededCompany {
  tenantId: string;
  users: Record<string, { id: string; email: string; displayName: string; addresses: Partial<Record<'whatsapp' | 'whatsapp_sim' | 'telegram', string>> }>;
  shipments: Record<string, { id: string; docs: Record<string, SeededDoc> }>;
  corrections: Record<string, { documentId: string; targetDocumentId: string; proposalId: string | null }>;
  /** Cards waiting for each user right after seeding, by alias (subject key with document keys). */
  cards: Record<string, string>;
  delivered: Array<{ card: string; decisionId: string; providerMessageId: string }>;
  /** The aliases of the cards waiting before any correction arrived (cases with corrections only). */
  cardsBeforeCorrections: string[] | null;
}
export interface Seeded {
  case: CaseFile;
  now: Date;
  deps: ReturnType<typeof makeDeps>;
  companies: Record<string, SeededCompany>;
  files: Record<string, { bytes: Uint8Array; mimeType: string; sha256: string; mediaId: string; filename: string }>;
  /** The filled Meta webhook body of one inbound step, and how many times it is delivered. */
  inbound(stepId: string): { body: unknown; repeat: number; from: string };
  /** A card alias resolved to its decision id (company a unless given). */
  card(alias: string, company?: string): string;
  /** A stored subject key as its alias. */
  alias(subjectKey: string): string;
  /** A document id as its key in the case file. */
  docKey(documentId: string): string | undefined;
}

const ACTOR = 'system:wa-fixture';

/**
 * A WhatsApp number is registered to one company across the whole database (channel_registry), so every seed gets
 * its own: +974 5551 and 7 digits from the company and user. Never in the +974 5550 range that the cases use for a
 * number nobody linked.
 */
export function fixtureNumber(tenantId: string, userKey: string): string {
  const n = BigInt(`0x${sha256(new TextEncoder().encode(`${tenantId}:${userKey}`)).slice(0, 12)}`) % 10_000_000n;
  return `+9745551${n.toString().padStart(7, '0')}`;
}
const digits = (e164: string) => e164.replace(/^\+/, '');

/**
 * The alias a test uses for a card: read:<doc key>:<path> for read:<document id>:<path>. A corrected document's card
 * keeps its real subject, replace:<proposal id> (the id is in Seeded.companies[k].corrections[key].proposalId).
 */
function aliasFor(subjectKey: string, docs: Map<string, string>): string {
  const m = /^read:([0-9a-f-]{36}):(.+)$/.exec(subjectKey);
  return m && docs.has(m[1]!) ? `read:${docs.get(m[1]!)}:${m[2]}` : subjectKey;
}

export interface SeedOptions {
  /** The reading-check crop port (storedCrops from @marsa/platform), given the seed's object store: cards are raised with pictures. */
  pictures?: (store: ReturnType<typeof makeDeps>['store']) => unknown;
  /**
   * Which channel the people's phones are: 'whatsapp' (default), or 'telegram', which seeds every WhatsApp channel of the
   * case as a Telegram account (its address the number's digits, like a Telegram user id) and every delivered card under
   * a Telegram provider id (<chat id>:<message id>).
   */
  channel?: 'whatsapp' | 'telegram';
}

export async function seedCase(db: Db, kit: Kit, id: string, opts: SeedOptions = {}): Promise<Seeded> {
  const c = loadCase(id);
  const now = new Date(c.now);
  const deps = makeDeps(db, { now });
  // Filing a file queues reading; these cases hold documents already read, so jobs are recorded, never run.
  deps.queue.handler = async (job) => { deps.jobs.push(job.type); };
  const pictures = opts.pictures ? opts.pictures(deps.store) : null;
  const tg = opts.channel === 'telegram';
  /** A case's channel kind on this run: its WhatsApp channels are Telegram ones on a Telegram run. */
  const kindOf = <K extends string>(k: K): K | 'telegram' => (tg && k === 'whatsapp' ? 'telegram' : k);
  const companies: Record<string, SeededCompany> = {};
  const docKeyById = new Map<string, string>();
  const alias = (k: string) => aliasFor(k, docKeyById);

  async function insertDoc(tenantId: string, shipmentId: string, d: DocSpec): Promise<SeededDoc> {
    const fields: Record<string, [string, any, number?]> = {};
    for (const [p, [raw, type, conf]] of Object.entries(d.fields)) fields[p] = conf === undefined ? [raw, type] : [raw, type, conf];
    const status = d.status ?? (d.classification ? 'triage' : d.holds?.length ? 'review' : 'applied');
    const r = await addDocument(db, tenantId, shipmentId, (d.docType ?? d.classification?.candidates[0]?.docType ?? 'packing_list') as never, fields as never, status);
    let objectKey: string | null = null;
    let bytes: Uint8Array | null = null;
    if (d.file) {
      const boxes = d.file.spec.boxes === 'holds'
        ? (d.holds ?? []).filter((h) => h.bbox).map((h) => ({ bbox: h.bbox! }))
        : d.file.spec.boxes;
      bytes = fileBytes({ ...d.file.spec, boxes } as FileSpec);
      objectKey = `tenants/${tenantId}/raw/${sha256(bytes)}.png`;
      await deps.store.put(objectKey, bytes, MIME.png);
    }
    await withTenant(db, tenantId, async (tx) => {
      const filename = d.file?.name ?? d.filename;
      if (filename || bytes) {
        await tx.query(
          `UPDATE document_version SET filename = COALESCE($2, filename), mime_type = COALESCE($3, mime_type), object_key = COALESCE($4, object_key),
             content_sha256 = COALESCE($5, content_sha256), size_bytes = COALESCE($6, size_bytes), page_count = COALESCE($7, page_count) WHERE id = $1`,
          [r.versionId, filename ?? null, bytes ? MIME.png : d.mimeType ?? null, objectKey, bytes ? sha256(bytes) : null, bytes?.length ?? null, bytes ? 1 : null]);
      } else if (d.mimeType) {
        await tx.query(`UPDATE document_version SET mime_type = $2 WHERE id = $1`, [r.versionId, d.mimeType]);
      }
      if (d.source && d.source !== 'manual_upload') {
        await tx.query(`UPDATE ingest_envelope SET source = $2 WHERE id = (SELECT envelope_id FROM document_version WHERE id = $1)`, [r.versionId, d.source]);
      }
      if (d.classification) {
        const [best] = d.classification.candidates;
        await tx.query(`UPDATE document SET doc_type = NULL, doc_type_source = NULL, doc_type_confidence = $2, status_detail = $3 WHERE id = $1`,
          [r.documentId, best?.confidence ?? null, 'Could not tell what kind of document this is.']);
        await tx.query(`INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'classification_triage', $2)`,
          [r.documentId, JSON.stringify({
            reason: 'low_classification_confidence', message: 'Could not tell what kind of document this is.',
            candidate: best?.docType ?? null, confidence: best?.confidence ?? null,
            candidates: d.classification.candidates, modelCues: [], heuristicEvidence: [], billOfLading: null,
          })]);
      }
      if (d.holds?.length) {
        for (const h of d.holds) {
          const fid = r.fieldIds[h.path];
          if (!fid) throw new Error(`${c.id}: hold on ${d.key}.${h.path}, which the document does not carry`);
          await tx.query(`UPDATE extracted_field SET confidence = LEAST(confidence, 0.85), is_critical = true, page = $2, bbox = $3 WHERE id = $1`,
            [fid, h.page ?? null, h.bbox ? JSON.stringify(h.bbox) : null]);
        }
        await tx.query(`INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', $2)`,
          [r.documentId, JSON.stringify({
            reason: 'critical_fields_below_threshold', message: 'Some critical fields need confirmation.',
            fields: d.holds.map((h) => ({ path: h.path, confidence: 0.85, reasons: h.reasons })),
          })]);
      }
    });
    docKeyById.set(r.documentId, d.key);
    return { ...r, objectKey };
  }

  for (const co of c.companies) {
    const tenantId = await newTenant(db, co.name);
    const out: SeededCompany = { tenantId, users: {}, shipments: {}, corrections: {}, cards: {}, delivered: [], cardsBeforeCorrections: null };
    companies[co.key] = out;

    for (const u of co.users) {
      const email = `${u.key}.${tenantId.slice(0, 8)}@wa-fixture.test`;
      const userId: string = await withTenant(db, tenantId, (tx) => kit.access.createUser(tx, {
        email, displayName: u.displayName, role: u.role, password: 'synthetic fixture password',
      }, ACTOR));
      const addresses: SeededCompany['users'][string]['addresses'] = {};
      for (const ch of u.channels) {
        const number = ch.kind === 'whatsapp_sim' ? `sim:${userId}` : ch.address === 'auto' ? fixtureNumber(tenantId, u.key) : ch.address;
        const kind = kindOf(ch.kind);
        const address = kind === 'telegram' ? digits(number) : number; // a Telegram user id is digits
        await withTenant(db, tenantId, (tx) => kit.channels.upsertPersonChannel(tx, { userId, kind, address, verified: ch.verified, actor: ACTOR, now }));
        addresses[kind] = address;
      }
      out.users[u.key] = { id: userId, email, displayName: u.displayName, addresses };
    }
    await kit.agent.setAgentPrototype(db, tenantId, true, ACTOR);

    for (const p of co.parties ?? []) {
      await withTenant(db, tenantId, async (tx) => {
        const partyId = (await tx.query(`INSERT INTO party (tenant_id, name) VALUES (app_current_tenant(), $1) RETURNING id`, [p.name])).rows[0].id as string;
        for (const a of p.aliases) {
          await tx.query(
            `INSERT INTO entity_alias (tenant_id, party_id, alias, normalised, script, confirmed_by, confirmed_at) VALUES (app_current_tenant(), $1, $2, $3, 'latin', $4, $5)`,
            [partyId, a.alias, normaliseCommercial(a.alias), a.confirmed ? ACTOR : null, a.confirmed ? now : null]);
        }
      });
    }

    for (const s of co.shipments) {
      const shipmentId = await newShipment(db, tenantId, s.reference);
      const owner = out.users[s.owner];
      if (!owner) throw new Error(`${c.id}: shipment ${s.reference} names unknown owner ${s.owner}`);
      await withTenant(db, tenantId, async (tx) => {
        await tx.query(`INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'creator', $3)`, [shipmentId, owner.id, ACTOR]);
        if (s.createdAt) await tx.query(`UPDATE shipment SET created_at = $2 WHERE id = $1`, [shipmentId, s.createdAt]);
      });
      for (const dl of s.deadlines) await setDeadline(db, tenantId, shipmentId, dl.kind, dl.dueAt);
      for (const ct of s.contacts) await kit.consistency.saveShipmentContact(deps, tenantId, shipmentId, ct.party_role, { name: ct.name, email: ct.email }, ACTOR);
      const docs: Record<string, SeededDoc> = {};
      for (const d of s.documents.filter((x) => !x.afterReconcile)) docs[d.key] = await insertDoc(tenantId, shipmentId, d);
      out.shipments[s.reference] = { id: shipmentId, docs };
    }

    for (const s of co.shipments) {
      const sh = out.shipments[s.reference]!;
      if (c.after.reconcile) await kit.consistency.reconcileShipment(deps, tenantId, sh.id);
      if (c.after.raiseCards) await kit.agent.raiseCards(db, tenantId, sh.id, ACTOR, now, { pictures });
      for (const d of s.documents.filter((x) => x.afterReconcile)) sh.docs[d.key] = await insertDoc(tenantId, sh.id, d);
    }

    const corrections = co.key === c.companies[0]!.key ? c.corrections ?? [] : [];
    const firstOwner = out.users[co.shipments[0]?.owner ?? 'owner'];
    if (corrections.length && firstOwner && c.after.raiseCards) {
      out.cardsBeforeCorrections = ((await kit.agent.waitingCards(db, tenantId, firstOwner.id, now, 50, { pictures })).cards as Array<{ subject_key: string }>).map((x) => alias(x.subject_key)).sort();
    }
    for (const corr of corrections) {
      const sh = out.shipments[corr.shipment];
      const target = sh?.docs[corr.replaces];
      if (!sh || !target) throw new Error(`${c.id}: correction ${corr.key} replaces unknown ${corr.shipment}/${corr.replaces}`);
      const inc = await insertDoc(tenantId, sh.id, corr.document);
      sh.docs[corr.key] = inc;
      const proposalId = await withTenant(db, tenantId, async (tx) => {
        await kit.consistency.refreshReplacementProposal(tx, inc.documentId);
        if (corr.viaChase) {
          // The corrected file came back in the chase thread of this problem (the email path sets chase_thread).
          await tx.query(
            `UPDATE replacement_proposal SET reason = 'chase_thread', finding_id = (
               SELECT id FROM finding WHERE shipment_id = $2 AND rule_id = $3 AND state = 'open' ORDER BY opened_at LIMIT 1)
             WHERE incoming_document_id = $1 AND state = 'proposed'`, [inc.documentId, sh.id, corr.viaChase]);
        }
        return (await tx.query(`SELECT id FROM replacement_proposal WHERE incoming_document_id = $1`, [inc.documentId])).rows[0]?.id as string | undefined;
      });
      out.corrections[corr.key] = { documentId: inc.documentId, targetDocumentId: target.documentId, proposalId: proposalId ?? null };
    }

    const caseOwner = out.users[co.shipments[0]?.owner ?? 'owner'];
    if (caseOwner && (c.after.raiseCards || c.after.deliver)) {
      const { cards } = await kit.agent.waitingCards(db, tenantId, caseOwner.id, now, 50, { pictures });
      for (const card of cards as Array<{ id: string; subject_key: string }>) out.cards[alias(card.subject_key)] = card.id;
      if (c.after.deliver && co.key === c.companies[0]!.key) {
        const who = out.users[c.after.deliver.user]!;
        const sorted = [...(cards as Array<{ id: string; subject_key: string }>)].sort((a, b) => alias(a.subject_key).localeCompare(alias(b.subject_key)));
        await withTenant(db, tenantId, async (tx) => {
          const ch = await kit.channels.channelForUser(tx, who.id, kindOf(c.after.deliver!.kind));
          if (!ch) throw new Error(`${c.id}: ${c.after.deliver!.user} has no reachable ${c.after.deliver!.kind} channel`);
          for (const [i, card] of sorted.entries()) {
            const providerMessageId = tg ? `${who.addresses.telegram}:${1000 + i + 1}` : `wamid.fixture.${c.id}.card.${i + 1}`;
            await kit.channels.recordOutbound(tx, ch, { msg: kit.agent.cardMessage(card), decisionId: card.id, providerMessageId });
            out.delivered.push({ card: alias(card.subject_key), decisionId: card.id, providerMessageId });
          }
        });
      }
    }
  }

  const a = companies[c.companies[0]!.key]!;
  if (c.after.handledOnWeb) {
    const h = c.after.handledOnWeb;
    const decisionId = a.cards[h.card];
    if (!decisionId) throw new Error(`${c.id}: handledOnWeb names card ${h.card}, which was not raised`);
    await kit.agent.chooseOption(db, a.tenantId, { decisionId, optionId: h.option, userId: a.users[h.by]!.id, via: 'web', now });
  }

  const files: Seeded['files'] = {};
  for (const f of c.forwards ?? []) {
    const bytes = fileBytes(f.spec);
    files[f.name] = { bytes, mimeType: MIME[f.spec.kind], sha256: sha256(bytes), mediaId: `media.fixture.${f.name.replace(/[^A-Za-z0-9]+/g, '-')}`, filename: f.name };
  }

  const card = (name: string, company = c.companies[0]!.key) => {
    const idOf = companies[company]?.cards[name];
    if (!idOf) throw new Error(`${c.id}: no card ${name} for company ${company}`);
    return idOf;
  };

  const resolve = (v: string): string => {
    if (!v.startsWith('@')) return v;
    const [kind, rest = ''] = [v.slice(1, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
    if (kind === 'button') {
      const [name, option] = rest.split('|');
      return kit.agent.buttonId(card(name!), option!);
    }
    if (kind === 'delivered') {
      const d = a.delivered.find((x) => x.card === rest);
      if (!d) throw new Error(`${c.id}: card ${rest} was not delivered`);
      return d.providerMessageId;
    }
    if (kind === 'file') {
      const [name, field] = rest.split('|') as [string, keyof Seeded['files'][string]];
      const f = files[name];
      if (!f || field === 'bytes' || !(field in f)) throw new Error(`${c.id}: no file value ${rest}`);
      return String(f[field]);
    }
    throw new Error(`${c.id}: unknown symbolic value ${v}`);
  };

  const inbound = (stepId: string) => {
    const step = c.inbound.find((s) => s.id === stepId);
    if (!step) throw new Error(`${c.id}: no inbound step ${stepId}`);
    let from = step.from;
    let profileName = 'Unknown Sample';
    if (!from.startsWith('+')) {
      const [company, userKey] = from.includes(':') ? from.split(':') as [string, string] : [c.companies[0]!.key, from];
      const u = companies[company]?.users[userKey];
      const phone = tg ? u?.addresses.telegram : u?.addresses.whatsapp;
      if (!phone) throw new Error(`${c.id}: ${from} has no ${tg ? 'Telegram account' : 'WhatsApp number'}`);
      from = phone;
      profileName = u!.displayName;
    }
    const vars: Record<string, string> = {
      waId: digits(from), profileName, wamid: `wamid.fixture.${c.id}.${step.id}`, timestamp: String(Math.floor(now.getTime() / 1000)),
    };
    for (const n of [1, 2, 3]) vars[`wamid${n}`] = `wamid.fixture.${c.id}.${step.id}.${n}`;
    for (const [k, v] of Object.entries(step.vars)) vars[k] = resolve(v);
    return { body: webhook(step.template, vars), repeat: step.repeat ?? 1, from };
  };

  return { case: c, now, deps, companies, files, inbound, card, alias, docKey: (d) => docKeyById.get(d) };
}
