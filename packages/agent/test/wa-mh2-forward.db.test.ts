/**
 * EV1, must have 2: forward a document to the bot. Only the spec points no verify run covers; the rest is referenced:
 *   one acknowledgement per batch, caption, list of 5 + "File it later", 4th file no second list, duplicate once,
 *   not-a-document lines, spreadsheet stored for the web, injected caption: wa-chat.db (V-CHAT2)
 *   the unfiled list and filing from the web: wa-unfiled.db (V-CH5)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@marsa/db';
import { setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { at, post, push, rows, settleAll, start, step } from './wa-harness.ts';

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

describe('Must have 2: forward a document to the bot', () => {
  it('step 2: the answer comes within seconds of the batch going quiet, not per file', async () => {
    const r = await start(db, 'intake');
    await step(r, 'three-files');
    await settleAll(r, 1000); // still within the batch's quiet time
    expect(r.phone.sent).toEqual([]);
    await settleAll(r, 4000);
    expect(r.phone.texts()).toEqual(['MRS-4448 · Received 3 files. Reading them.']);
  });

  it('step 3: a reference typed in the same batch files it (no caption)', async () => {
    const r = await start(db, 'intake-no-caption');
    await step(r, 'no-caption');
    await post(r, 'text', { text: 'MRS-4445' }, { now: at(r, 2000) });
    expect(r.phone.texts()).toEqual(['MRS-4445 · Received 1 file. Reading it.']);
    expect((await rows(r, `SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [r.s.companies.a!.shipments['MRS-4445']!.id]))[0].n).toBe(1);
    expect(r.phone.sent.some((x) => x.msg.type === 'list')).toBe(false);
  });

  it.todo('step 3: a booking, B/L or container number printed on the document finds the shipment (moved to later: plan, G1 departure 1)');

  it('a photo too dark to read: "MRS-4448 · Photo of the delivery order is too dark to read. Send a clearer photo or a PDF."', async () => {
    const r = await start(db, 'intake-dark-photo');
    await step(r, 'dark');
    await settleAll(r, 4000);
    const doc = (await rows(r, `SELECT document_id FROM chat_intake`))[0].document_id;
    // What reading leaves for a photo with almost no text (extraction's ocr_no_text), typed as a delivery order.
    await rows(r, `UPDATE document SET status = 'review', doc_type = 'delivery_order' WHERE id = $1`, [doc]);
    await rows(r, `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', $2)`,
      [doc, JSON.stringify({ reason: 'ocr_no_text', message: 'OCR found almost no text on this scan.' })]);
    await push(r, 30_000);
    expect(r.phone.texts()).toContain('MRS-4448 · Photo of the delivery order is too dark to read. Send a clearer photo or a PDF.');
  });
});
