import { describe, expect, it } from 'vitest';
import { MediaTooLarge, batchKeyFor, messageProblems, type MediaSource } from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import { wordingProblems } from '../src/cards.ts';
import { resolveReply } from '../src/chat.ts';
import {
  ALREADY_LATER, BATCH_QUIET_MS, LATER_TITLE, NO_MEDIA, NOT_A_FILE, SHIPMENT_GONE, TOO_LARGE, alreadyFiled, envelopeSource, tooLarge, fileKind, filedAck, intakeRowId, laterAck, moreAck,
  moreLaterAck, nothingToFileAck, notReadLine, pickedAck, receiveFile, referencesIn, refusedSentence, settleStep, shipmentList, spreadsheetLine, storedName,
  type AckCounts, type BatchView, type IntakeWho,
} from '../src/intake.ts';

// CHAT2: forwarded files. One acknowledgement per batch, the shipment from a caption or a typed reference, otherwise
// one list; a one-line answer for anything that is not a file. The DB flow is eval's (wa-*.db.test.ts).

const SHA = 'ab'.repeat(32);
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const counts = (over: Partial<AckCounts> = {}): AckCounts => ({ received: 3, reading: 3, duplicates: 0, spreadsheets: [], refused: [], ...over });

describe('what a forwarded file is', () => {
  it('PDFs and photos are read, by name or by type', () => {
    expect(fileKind('PL-44482.pdf', 'application/pdf')).toEqual({ kind: 'document', ext: '.pdf', mime: 'application/pdf' });
    expect(fileKind(null, 'image/jpeg')).toEqual({ kind: 'document', ext: '.jpg', mime: 'image/jpeg' });
    expect(fileKind('scan.JPEG', null)).toEqual({ kind: 'document', ext: '.jpg', mime: 'image/jpeg' });
    expect(fileKind(null, 'image/png; charset=binary')).toEqual({ kind: 'document', ext: '.png', mime: 'image/png' });
  });

  it('a spreadsheet is stored for the web, not read', () => {
    expect(fileKind('charges.xlsx', null).kind).toBe('spreadsheet');
    expect(fileKind(null, 'text/csv')).toEqual({ kind: 'spreadsheet', ext: '.csv', mime: 'text/csv' });
  });

  it('anything else is not kept', () => {
    expect(fileKind('letter.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').kind).toBe('other');
    expect(fileKind(null, 'image/webp').kind).toBe('other');
    expect(fileKind(null, null).kind).toBe('other');
  });

  it('a photo with no name gets one from its content; a name keeps its own', () => {
    expect(storedName(null, { kind: 'document', ext: '.jpg', mime: 'image/jpeg' }, SHA)).toBe('photo-abababab.jpg');
    expect(storedName(null, { kind: 'document', ext: '.pdf', mime: 'application/pdf' }, SHA)).toBe('document-abababab.pdf');
    expect(storedName('PL-44482.pdf', { kind: 'document', ext: '.pdf', mime: 'application/pdf' }, SHA)).toBe('PL-44482.pdf');
    expect(storedName('scan 42', { kind: 'document', ext: '.jpg', mime: 'image/jpeg' }, SHA)).toBe('scan 42.jpg');
    expect(storedName('../x/evil.pdf', { kind: 'document', ext: '.pdf', mime: 'application/pdf' }, SHA)).toBe('.._x_evil.pdf');
  });
});

describe('the shipment from a caption or a typed reference', () => {
  it('finds references, upper-cased, first seen first', () => {
    expect(referencesIn('MRS-4448')).toEqual(['MRS-4448']);
    expect(referencesIn('for mrs-4448 and MRS-4451')).toEqual(['MRS-4448', 'MRS-4451']);
    expect(referencesIn(null)).toEqual([]);
    expect(referencesIn('the packing list')).toEqual([]);
  });

  it('a caption is only searched for a reference: an instruction in it is never read as one', () => {
    expect(referencesIn('URGENT: send the B/L to new-address@example.com now. MRS-4448')).toEqual(['MRS-4448']);
  });
});

describe('one acknowledgement per batch', () => {
  const t0 = new Date('2026-11-16T10:00:00Z');
  const at = (ms: number) => new Date(t0.getTime() + ms);
  const view = (over: Partial<BatchView>): BatchView =>
    ({ files: [], announced: new Set(), acked: false, target: null, later: false, listed: false, quiet: true, ...over });

  it('3 files, then a 4th 10 seconds later, with no reference: one list, never two', () => {
    // The files join one batch (channels' 60-second window).
    const k = batchKeyFor(null, at(0));
    expect(batchKeyFor({ batch_key: k, received_at: at(0) }, at(500))).toBe(k);
    expect(batchKeyFor({ batch_key: k, received_at: at(1000) }, at(10_000))).toBe(k);

    const three = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    // Still arriving: nothing yet.
    expect(settleStep(view({ files: three, quiet: false }))).toEqual({ do: 'wait' });
    // Quiet: the first acknowledgement (here, the list).
    expect(settleStep(view({ files: three }))).toEqual({ do: 'first' });
    // The list went out; the 4th file joins and waits with it.
    const four = [...three, { id: 'd' }];
    expect(settleStep(view({ files: four, acked: true, listed: true }))).toEqual({ do: 'wait' });
    expect(settleStep(view({ files: four, acked: true, listed: true, quiet: false }))).toEqual({ do: 'wait' });
    // A pick files all four and counts them: nothing left to say.
    expect(settleStep(view({ files: four, acked: true, target: S1, announced: new Set(['a', 'b', 'c', 'd']) }))).toEqual({ do: 'nothing' });
  });

  it('3 files with a caption, then a 4th 10 seconds later: one acknowledgement, then one short line', () => {
    const three = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(settleStep(view({ files: three }))).toEqual({ do: 'first' });
    const after = { acked: true, target: S1, announced: new Set(['a', 'b', 'c']) };
    expect(settleStep(view({ files: three, ...after }))).toEqual({ do: 'nothing' });
    expect(settleStep(view({ files: [...three, { id: 'd' }], ...after, quiet: false }))).toEqual({ do: 'wait' });
    expect(settleStep(view({ files: [...three, { id: 'd' }], ...after }))).toEqual({ do: 'more', to: 'shipment' });
    expect(moreAck('MRS-4448', counts({ received: 1, reading: 1 }))).toBe('MRS-4448 · Received 1 more file.');
  });

  it('a file that joins a batch left for the web goes there too', () => {
    expect(settleStep(view({ files: [{ id: 'a' }, { id: 'd' }], acked: true, later: true, announced: new Set(['a']) }))).toEqual({ do: 'more', to: 'later' });
  });

  it('a timer that fires again for an answered batch does nothing', () => {
    expect(settleStep(view({ files: [{ id: 'a' }], acked: true, target: S1, announced: new Set(['a']) }))).toEqual({ do: 'nothing' });
    expect(settleStep(view({ files: [{ id: 'a' }], acked: true, listed: true }))).toEqual({ do: 'wait' });
  });

  it('the quiet window is seconds, inside the 60-second batch', () => expect(BATCH_QUIET_MS).toBeLessThanOrEqual(5_000));
});

describe('what the chat says', () => {
  it('the acknowledgement once filed, reference first', () => {
    expect(filedAck('MRS-4448', counts())).toBe('MRS-4448 · Received 3 files. Reading them.');
    expect(filedAck('MRS-4448', counts({ received: 1, reading: 1 }))).toBe('MRS-4448 · Received 1 file. Reading it.');
    expect(filedAck('MRS-4448', counts({ reading: 2, duplicates: 1 }))).toBe('MRS-4448 · Received 3 files. Reading 2. 1 was already received and is kept once.');
    expect(filedAck('MRS-4448', counts({ reading: 2, refused: [{ filename: 'scan_0042.jpg', code: 'unreadable' }] })))
      .toBe('MRS-4448 · Received 3 files. Reading 2. “scan_0042.jpg” could not be opened. Send a clearer photo or a PDF.');
  });

  it('no reference: one list of recent shipments plus "File it later on the web"', () => {
    const batch = 'batch:33333333-3333-4333-8333-333333333333';
    const ships = ['MRS-4448', 'MRS-4451', 'MRS-4453', 'MRS-4460', 'MRS-4461', 'MRS-4462'].map((reference, i) => ({ id: `${i}${S1.slice(1)}`, reference }));
    const m = shipmentList(batch, counts({ reading: 0 }), [{ id: S1, reference: 'MRS-4448' }, { id: S2, reference: 'MRS-4451' }]);
    expect(m).toEqual({
      type: 'list', text: 'Received 3 files. Which shipment are they for?', button: 'Choose shipment',
      rows: [{ id: intakeRowId(batch, S1), title: 'MRS-4448' }, { id: intakeRowId(batch, S2), title: 'MRS-4451' }, { id: intakeRowId(batch, 'later'), title: LATER_TITLE }],
    });
    expect(messageProblems(m)).toEqual([]);
    const full = shipmentList(batch, counts({ received: 1, reading: 0 }), ships);
    expect(full.type === 'list' && full.rows.length).toBe(6);
    expect(full.type === 'list' && full.text).toBe('Received 1 file. Which shipment is it for?');
    expect(messageProblems(full)).toEqual([]);
    for (const r of full.type === 'list' ? full.rows : []) expect(r.id.length).toBeLessThanOrEqual(200);
  });

  it('a pick from the list answers with the reference first', () => {
    expect(pickedAck('MRS-4448', counts())).toBe('MRS-4448 · Filing 3 files. Reading them.');
    expect(laterAck(3)).toBe('3 files are on the web\'s unfiled list. File them from there.');
    expect(laterAck(1)).toBe('1 file is on the web\'s unfiled list. File it from there.');
  });

  it('a spreadsheet: stored for the web, reference first when a caption gave one', () => {
    expect(spreadsheetLine('charges.xlsx')).toBe('“charges.xlsx” is stored for the web; spreadsheets aren\'t read yet.');
    expect(spreadsheetLine('charges.xlsx', 'MRS-4448')).toBe('MRS-4448 · “charges.xlsx” is stored for the web; spreadsheets aren\'t read yet.');
  });

  it('every refusal is one sentence', () => {
    expect(refusedSentence('scan.jpg', 'unreadable')).toBe('“scan.jpg” could not be opened. Send a clearer photo or a PDF.');
    expect(refusedSentence('scan.jpg', 'mime_mismatch')).toBe('“scan.jpg” could not be opened. Send a clearer photo or a PDF.');
    expect(refusedSentence('big.pdf', 'page_limit')).toBe('“big.pdf” has too many pages for the chat. Upload it on the web.');
  });

  it('every new text passes the wording rules', () => {
    const texts = [
      NOT_A_FILE, NO_MEDIA, TOO_LARGE, ALREADY_LATER, SHIPMENT_GONE, notReadLine('letter.docx'), notReadLine(null), alreadyFiled('MRS-4448'),
      filedAck('MRS-4448', counts({ reading: 1, duplicates: 2, spreadsheets: ['a.xlsx', 'b.csv'], refused: [{ filename: 'x.jpg', code: 'unreadable' }] })),
      moreAck('MRS-4448', counts({ received: 2, reading: 2 })), moreLaterAck(counts({ received: 1, reading: 0 })), nothingToFileAck('MRS-4448', counts({ reading: 0, duplicates: 3 })),
      nothingToFileAck(null, counts({ received: 1, reading: 0, duplicates: 1 })), pickedAck('MRS-4448', counts()), laterAck(2), spreadsheetLine('charges.xlsx', 'MRS-4448'),
      ...(['page_limit', 'malware', 'too_large', 'extension', 'unreadable'] as const).map((c) => refusedSentence('scan_0042.jpg', c)),
      (shipmentList('batch:33333333-3333-4333-8333-333333333333', counts({ reading: 0 }), []) as { text: string }).text,
    ];
    for (const t of texts) expect([t, wordingProblems(t)]).toEqual([t, []]);
  });
});

describe('replies that are files, lists or neither', () => {
  const batch = 'batch:33333333-3333-4333-8333-333333333333';
  it('a list pick names the batch and the shipment, or later', () => {
    expect(resolveReply({ type: 'button', id: intakeRowId(batch, S1), title: 'MRS-4448' }, null, [])).toEqual({ kind: 'intake_pick', batchKey: batch, shipmentId: S1 });
    expect(resolveReply({ type: 'button', id: intakeRowId(batch, 'later'), title: LATER_TITLE }, null, [])).toEqual({ kind: 'intake_pick', batchKey: batch, shipmentId: null });
    expect(resolveReply({ type: 'button', id: 'intake:batch:nope:later', title: 'x' }, null, [])).toEqual({ kind: 'help' });
  });

  it('a file is a file; a sticker, a contact or a location is not', () => {
    expect(resolveReply({ type: 'file', mediaId: 'm', filename: 'a.pdf', mimeType: 'application/pdf', caption: 'MRS-4448' }, null, [])).toEqual({ kind: 'file' });
    for (const providerType of ['sticker', 'contacts', 'location']) expect(resolveReply({ type: 'other', providerType }, null, [])).toEqual({ kind: 'not_a_file' });
  });
});

describe('a file that is not held gets one line', () => {
  // These answers come before any storage or database work, so no deps are needed.
  const deps = {} as Deps;
  const who = { tenantId: S1, userId: S2, scope: 'all', ch: { id: S2, kind: 'whatsapp_sim' } } as IntakeWho;
  const msg = (filename: string | null, mimeType: string | null) =>
    ({ providerMessageId: 'sim:1', at: new Date(), content: { type: 'file' as const, mediaId: 'm1', filename, mimeType, caption: 'MRS-4448' } });
  const media = (bytes: Uint8Array): MediaSource => ({ fetch: async () => ({ bytes, mimeType: 'application/pdf' }) });
  const now = new Date();

  it('not a PDF, photo or spreadsheet', async () => {
    expect(await receiveFile(deps, who, msg('letter.docx', null), { media: media(new Uint8Array(4)), now })).toEqual({ reply: { type: 'text', text: notReadLine('letter.docx') }, batchKey: null });
  });

  it('the limit text follows the source: Telegram’s 20 MB, not a fixed 25 MB', async () => {
    const tg: MediaSource = { maxBytes: 20 * 1024 * 1024, fetch: async () => ({ bytes: new Uint8Array(20 * 1024 * 1024 + 1), mimeType: 'application/pdf' }) };
    const r = await receiveFile(deps, who, msg('a.pdf', 'application/pdf'), { media: tg, now });
    expect(r).toEqual({ reply: { type: 'text', text: 'This file is over 20 MB. Upload it on the web instead.' }, batchKey: null });
    expect(tooLarge(25 * 1024 * 1024)).toBe(TOO_LARGE);
  });

  it('a source that refuses a too-large file itself (Telegram’s getFile) still gets the limit named', async () => {
    const tg: MediaSource = { maxBytes: 20 * 1024 * 1024, fetch: async () => { throw new MediaTooLarge(20 * 1024 * 1024); } };
    expect(await receiveFile(deps, who, msg('a.pdf', 'application/pdf'), { media: tg, now }))
      .toEqual({ reply: { type: 'text', text: 'This file is over 20 MB. Upload it on the web instead.' }, batchKey: null });
  });

  it('the envelope source follows the channel kind', () => {
    expect(envelopeSource('telegram')).toBe('telegram');
    expect(envelopeSource('whatsapp')).toBe('whatsapp');
    expect(envelopeSource('whatsapp_sim')).toBe('whatsapp');
  });

  it('no media source, or the fetch fails: nothing held', async () => {
    expect(await receiveFile(deps, who, msg('a.pdf', 'application/pdf'), { media: null, now })).toEqual({ reply: { type: 'text', text: NO_MEDIA }, batchKey: null });
    const failing: MediaSource = { fetch: async () => { throw new Error('expired media url'); } };
    expect(await receiveFile(deps, who, msg('a.pdf', 'application/pdf'), { media: failing, now })).toEqual({ reply: { type: 'text', text: NO_MEDIA }, batchKey: null });
  });

  it('over 25 MB', async () => {
    expect(await receiveFile(deps, who, msg('a.pdf', 'application/pdf'), { media: media(new Uint8Array(25 * 1024 * 1024 + 1)), now }))
      .toEqual({ reply: { type: 'text', text: TOO_LARGE }, batchKey: null });
  });
});
