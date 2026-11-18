import { describe, expect, it } from 'vitest';
import type { ChatIntakeRow } from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import type { CardPictures } from '../src/build.ts';
import { wordingProblems, type CardOption } from '../src/cards.ts';
import { applyChoice, type ChoicePorts } from '../src/chat.ts';
import type { Card } from '../src/cockpit.ts';
import type { EffectPorts } from '../src/effects.ts';
import {
  NO_FILE, NO_SHIPMENT_HERE, fileRefusal, fileUnfiled, fileUnfiledRefusal, type FileOps, type FileRunner, type IntakeWho,
} from '../src/intake.ts';

// CHAT7: filing one held or unfiled forwarded file from the web, and the reading-check picture port through the chat.

const TENANT = '99999999-9999-4999-8999-999999999999';
const USER = '88888888-8888-4888-8888-888888888888';
const MY_CHANNEL = '77777777-7777-4777-8777-777777777777';
const OTHER_CHANNEL = '66666666-6666-4666-8666-666666666666';
const INTAKE = '55555555-5555-4555-8555-555555555555';
const SHIP = '44444444-4444-4444-8444-444444444444';
const now = new Date('2026-11-16T10:00:00Z');
const deps = {} as Deps;
const who = { tenantId: TENANT, userId: USER, scope: 'assigned', ch: { id: MY_CHANNEL, kind: 'whatsapp' } } as IntakeWho;

const row = (over: Partial<ChatIntakeRow> = {}): ChatIntakeRow => ({
  id: INTAKE, person_channel_id: MY_CHANNEL, provider_message_id: 'wamid.1', envelope_id: 'env-1', object_key: `tenants/${TENANT}/raw/x.pdf`,
  object_version_id: null, filename: 'PL-44482.pdf', mime_type: 'application/pdf', size_bytes: '1024', content_sha256: 'ab'.repeat(32), caption: null,
  batch_key: 'batch:x', state: 'unfiled', reject_reason: null, shipment_id: null, document_id: null, filed_by: null, filed_at: null,
  received_at: now, created_at: now, updated_at: now, ...over,
} as ChatIntakeRow);

/** A fake transaction: the row, the shipment as the person sees it, the filing, and every audit entry. */
function fakeRun(opts: { row?: ChatIntakeRow | null; visible?: boolean; exists?: boolean; upload?: 'ok' | 'unreadable' } = {}) {
  const log: string[] = [];
  const audits: { action: string; data: Record<string, unknown> }[] = [];
  const ops: FileOps = {
    row: async () => (opts.row === undefined ? row() : opts.row),
    shipment: async (id) => {
      log.push(`shipment:${id}`);
      return { visible: opts.visible === false ? null : { id, reference: 'MRS-4448' }, exists: opts.exists ?? true };
    },
    file: async (r, shipmentId) => {
      log.push(`file:${r.id}:${shipmentId}`);
      return opts.upload === 'unreadable'
        ? { documentId: null, refused: [{ filename: r.filename!, code: 'unreadable' as const }] }
        : { documentId: 'doc-1', refused: [] };
    },
    audit: async (action, _id, data) => { audits.push({ action, data }); },
  };
  const run: FileRunner = (_d, _w, _n, fn) => fn(ops);
  return { run, log, audits };
}

describe('filing a forwarded file from the unfiled list', () => {
  it('files the person’s own unfiled file on a shipment they can see', async () => {
    const f = fakeRun();
    expect(await fileUnfiled(deps, who, INTAKE, SHIP, { now }, f.run)).toEqual({ documentId: 'doc-1' });
    expect(f.log).toEqual([`shipment:${SHIP}`, `file:${INTAKE}:${SHIP}`]);
    expect(f.audits).toEqual([{ action: 'chat.intake_filed', data: { shipment_id: SHIP, document_id: 'doc-1' } }]);
  });

  it('a held file (no list answer yet) can be filed too', async () => {
    expect(await fileUnfiled(deps, who, INTAKE, SHIP, { now }, fakeRun({ row: row({ state: 'held' }) }).run)).toEqual({ documentId: 'doc-1' });
  });

  it('someone else’s file reads exactly like no file, and nothing is filed', async () => {
    const theirs = fakeRun({ row: row({ person_channel_id: OTHER_CHANNEL }) });
    const missing = fakeRun({ row: null });
    const a = await fileUnfiled(deps, who, INTAKE, SHIP, { now }, theirs.run);
    const b = await fileUnfiled(deps, who, INTAKE, SHIP, { now }, missing.run);
    expect(a).toMatchObject({ refused: 'not_yours', message: NO_FILE, status: 404 });
    expect(b).toMatchObject({ refused: 'not_found', message: NO_FILE, status: 404 });
    expect([(a as { message: string }).message, (a as { status: number }).status]).toEqual([(b as { message: string }).message, (b as { status: number }).status]);
    // Their shipment is not even looked up, and nothing is filed; the attempt is audited with its own code.
    expect(theirs.log).toEqual([]);
    expect(theirs.audits).toEqual([{ action: 'chat.intake_file_refused', data: { code: 'not_yours', shipment_id: SHIP } }]);
    expect(missing.audits).toEqual([]);
  });

  it('a file already filed is refused, and nothing is filed again', async () => {
    const f = fakeRun({ row: row({ state: 'filed', shipment_id: SHIP, document_id: 'doc-0' }) });
    expect(await fileUnfiled(deps, who, INTAKE, SHIP, { now }, f.run)).toMatchObject({ refused: 'already_filed', status: 409 });
    expect(f.log).toEqual([]);
  });

  it('a refused file (duplicate, not kept) is refused', async () => {
    expect(await fileUnfiled(deps, who, INTAKE, SHIP, { now }, fakeRun({ row: row({ state: 'rejected', reject_reason: 'duplicate of x' }) }).run))
      .toMatchObject({ refused: 'rejected', status: 409 });
  });

  it('an invisible shipment reads exactly like a missing one, and nothing is filed', async () => {
    const hidden = fakeRun({ visible: false, exists: true });
    const gone = fakeRun({ visible: false, exists: false });
    const a = await fileUnfiled(deps, who, INTAKE, SHIP, { now }, hidden.run);
    const b = await fileUnfiled(deps, who, INTAKE, SHIP, { now }, gone.run);
    expect(a).toMatchObject({ refused: 'shipment_not_visible', message: NO_SHIPMENT_HERE, status: 404 });
    expect(b).toMatchObject({ refused: 'shipment_not_found', message: NO_SHIPMENT_HERE, status: 404 });
    expect(hidden.log).toEqual([`shipment:${SHIP}`]);
    expect(hidden.audits[0]).toEqual({ action: 'chat.intake_file_refused', data: { code: 'shipment_not_visible', shipment_id: SHIP } });
  });

  it('a spreadsheet stays on the unfiled list', async () => {
    const f = fakeRun({ row: row({ filename: 'charges.xlsx', mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) });
    expect(await fileUnfiled(deps, who, INTAKE, SHIP, { now }, f.run)).toMatchObject({ refused: 'spreadsheet', status: 422 });
    expect(f.log).toEqual([]);
  });

  it('a file the upload cannot open is refused with its own line', async () => {
    const f = fakeRun({ upload: 'unreadable' });
    expect(await fileUnfiled(deps, who, INTAKE, SHIP, { now }, f.run))
      .toEqual({ refused: 'unreadable', message: '“PL-44482.pdf” could not be opened. Send a clearer photo or a PDF.', status: 422 });
    expect(f.audits[0]!.data).toMatchObject({ code: 'unreadable', upload: 'unreadable' });
  });

  it('the pure check, case by case', () => {
    const me = { ch: who.ch };
    const seen = { visible: true, exists: true };
    expect(fileUnfiledRefusal(row(), me, seen)).toBeNull();
    expect(fileUnfiledRefusal(null, me, seen)?.refused).toBe('not_found');
    expect(fileUnfiledRefusal(row({ person_channel_id: OTHER_CHANNEL }), me, seen)?.refused).toBe('not_yours');
    expect(fileUnfiledRefusal(row(), me, { visible: false, exists: true })?.refused).toBe('shipment_not_visible');
  });

  it('every message the caller may see passes the wording rules', () => {
    for (const c of ['not_found', 'not_yours', 'already_filed', 'rejected', 'spreadsheet', 'shipment_not_found', 'shipment_not_visible', 'unreadable'] as const) {
      expect(wordingProblems(fileRefusal(c).message)).toEqual([]);
    }
  });
});

describe('reading-check pictures from the chat', () => {
  const pictures: CardPictures = { crop: async () => null };
  const card = (options: CardOption[], evidence: Card['evidence'] = {}) => ({
    id: '33333333-3333-4333-8333-333333333333', shipment_id: SHIP, shipment_reference: 'MRS-4448', subject_key: 's', question: 'MRS-4448 · x',
    options, recommended: options[0]!.id, evidence, content_hash: null, status: 'open', chosen_option: null, chosen_by: null, chosen_by_name: null,
    chosen_via: null, chosen_at: null, expires_at: now, created_at: now, deadline_at: null, rank: 0,
  } as Card);

  function ports(reading: { documentId: string; path: string; absent: boolean } | null = null) {
    const seen: unknown[] = [];
    const effects: EffectPorts = {
      proposalFor: async () => ({ state: 'proposed', docType: 'packing_list' }),
      decide: async () => ({ replaced: true, documentId: 'doc-new', version: 2 }),
      raise: async (_d, _t, _s, _a, _n, p) => { seen.push(['effect-raise', p]); },
      undo: async () => {},
    };
    const p: ChoicePorts = {
      choose: (async (_db, _t, input) => ({ status: 'chosen', option: { id: input.optionId } as CardOption, next: 'none', findingIds: ['f1'], reading })) as ChoicePorts['choose'],
      person: async () => ({ role: 'staff', scope: 'all' }),
      effects,
      raise: async (_d, _t, _s, _a, _n, pic) => { seen.push(['raise', pic]); },
      markFalsePositive: async () => {},
      reviewField: async () => {},
      documentVisible: async () => true,
      setType: async () => {},
      undo: async () => {},
    };
    return { p, seen };
  }
  const input = (optionId: string) => ({ optionId, userId: USER, via: 'web' as const, reason: 'same weight, different rounding', actor: `user:${USER}`, now, pictures });

  it('a reading check raises the cards again with the picture port', async () => {
    const { p, seen } = ports({ documentId: 'doc-pl', path: 'cargo.gross_weight_kg', absent: false });
    await applyChoice(deps, TENANT, card([{ id: 'right', label: 'Reading is right', kind: 'confirm' }, { id: 'absent', label: 'Not on document', kind: 'confirm' }]), input('right'), p);
    expect(seen).toEqual([['raise', pictures]]);
  });

  it('Not an error raises them with it too', async () => {
    const { p, seen } = ports();
    await applyChoice(deps, TENANT, card([{ id: 'dismiss', label: 'Not an error', kind: 'dismiss' }, { id: 'call', label: 'I’ll call them', kind: 'record' }]), input('dismiss'), p);
    expect(seen).toEqual([['raise', pictures]]);
  });

  it('Accept passes it to the effect, which raises the cards with it', async () => {
    const { p, seen } = ports();
    await applyChoice(deps, TENANT, card([{ id: 'accept', label: 'Accept', kind: 'accept' }, { id: 'later', label: 'Not now', kind: 'record' }], { proposal_id: 'p1' }), input('accept'), p);
    expect(seen).toEqual([['effect-raise', pictures]]);
  });

  it('with no port, cards are raised without pictures, as before', async () => {
    const { p, seen } = ports();
    await applyChoice(deps, TENANT, card([{ id: 'dismiss', label: 'Not an error', kind: 'dismiss' }, { id: 'call', label: 'I’ll call them', kind: 'record' }]), { ...input('dismiss'), pictures: undefined }, p);
    expect(seen).toEqual([['raise', null]]);
  });
});
