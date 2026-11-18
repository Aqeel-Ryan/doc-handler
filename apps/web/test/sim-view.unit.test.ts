import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  canReply, CARD_IMAGE_ALT, fileProblem, forwardParts, imageSrc, inboundText, LIMITS, limitProblems, MAX_FILE_BYTES, outboundText, quoteExcerpt,
} from '../components/features/agent-chat/sim-view';
import type { ChatMessage } from '../components/features/agent-chat/types';

// The WhatsApp simulator (/sim/whatsapp): what it shows and sends, without a browser.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

const out = (body: Extract<ChatMessage, { direction: 'out' }>['body'], provider: string | null = 'sim:o1'): ChatMessage =>
  ({ id: 'r1', direction: 'out', provider_message_id: provider, status: provider ? 'sent' : 'failed', created_at: '2026-11-16T10:00:00Z', body });
const inn = (body: Extract<ChatMessage, { direction: 'in' }>['body']): ChatMessage =>
  ({ id: 'r2', direction: 'in', provider_message_id: 'sim:i1', status: 'received', created_at: '2026-11-16T10:01:00Z', body });

describe('the simulator uses WhatsApp limits', () => {
  it('the same numbers as packages/channels/src/types.ts', () => {
    const src = read('packages/channels/src/types.ts');
    const n = (name: string) => Number(new RegExp(`export const ${name} = (\\d+);`).exec(src)?.[1]);
    expect(LIMITS).toEqual({
      buttons: n('MAX_BUTTONS'), buttonTitle: n('BUTTON_TITLE_MAX'), text: n('CARD_TEXT_MAX'),
      listRows: n('LIST_MAX_ROWS'), rowTitle: n('ROW_TITLE_MAX'), rowDescription: n('ROW_DESCRIPTION_MAX'), listButton: n('LIST_BUTTON_MAX'),
      linkLabel: n('LINK_LABEL_MAX'),
    });
  });

  it('the same 25 MB file cap as the API route', () => {
    expect(read('apps/api/src/modules/agent/agent.controller.ts')).toContain('fileSize: 25 * 1024 * 1024');
    expect(MAX_FILE_BYTES).toBe(25 * 1024 * 1024);
  });
});

describe('over the limits: marked, never clipped', () => {
  it('a message within the limits has no mark', () => {
    expect(limitProblems({ type: 'card', text: 'MRS-4448 · Gross weight differs.', buttons: [{ id: 'a', title: 'Accept' }, { id: 'b', title: 'Not now' }] })).toEqual([]);
    expect(limitProblems({ type: 'list', text: 'Which shipment?', button: 'Pick a shipment', rows: [{ id: 'x', title: 'MRS-4448', description: 'Ningbo to Dammam' }] })).toEqual([]);
    expect(limitProblems({ type: 'link', text: 'Open it on the web.', label: 'Open document', url: 'https://x.test/d/1' })).toEqual([]);
    expect(limitProblems({ type: 'text', text: 'x'.repeat(5000) })).toEqual([]);
  });

  it('a card: too many buttons, a long title, long text', () => {
    const buttons = ['1', '2', '3', '4'].map((id) => ({ id, title: id }));
    expect(limitProblems({ type: 'card', text: 'x', buttons })).toEqual(['4 buttons (WhatsApp takes 3)']);
    expect(limitProblems({ type: 'card', text: 'x', buttons: [{ id: 'a', title: 'Open the packing list now' }] })).toEqual(['button "Open the packing list now" is over 20 characters']);
    expect(limitProblems({ type: 'card', text: 'x'.repeat(1025), buttons: [{ id: 'a', title: 'OK' }] })).toEqual(['text is 1025 characters (WhatsApp takes 1024)']);
  });

  it('a list: 11 rows, a long row title, description and button', () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, title: `MRS-44${i}` }));
    expect(limitProblems({ type: 'list', text: 'x', button: 'Pick', rows })).toEqual(['11 rows (WhatsApp takes 10)']);
    expect(limitProblems({ type: 'list', text: 'x', button: 'Pick a shipment from the list', rows: [{ id: 'a', title: 'MRS-4448 Ningbo Hardware Co', description: 'd'.repeat(73) }] })).toEqual([
      'list button "Pick a shipment from the list" is over 20 characters',
      'row "MRS-4448 Ningbo Hardware Co" is over 24 characters',
      'row "MRS-4448 Ningbo Hardware Co" description is over 72 characters',
    ]);
  });

  it('a link: a long label', () => {
    expect(limitProblems({ type: 'link', text: 'x', label: 'Open the document page', url: 'https://x.test' })).toEqual(['link label "Open the document page" is over 20 characters']);
  });

  it('the text shown is the text sent, in full', () => {
    const long = `MRS-4448 ${'x'.repeat(1100)}`;
    expect(outboundText({ type: 'card', text: long, buttons: [] })).toBe(long);
    expect(outboundText({ type: 'template', name: 'cards_waiting', language: 'en', params: ['2'] })).toBe('[template cards_waiting] 2 decisions are waiting. Reply to see them.');
  });
});

describe('replying to a message', () => {
  it('quotes the first line, shortened like WhatsApp', () => {
    expect(quoteExcerpt(out({ type: 'card', text: 'MRS-4448 · Gross weight differs\nPacking list 27,240 kg', buttons: [] }))).toBe('MRS-4448 · Gross weight differs');
    expect(quoteExcerpt(out({ type: 'text', text: 'y'.repeat(100) }), 20)).toBe(`${'y'.repeat(19)}…`);
    expect(quoteExcerpt(inn({ type: 'file', mediaId: 'sim-media:1', filename: 'PL-4448.pdf', mimeType: 'application/pdf', caption: 'MRS-4448' }))).toBe('📄 PL-4448.pdf');
    expect(quoteExcerpt(inn({ type: 'button', id: 'b', title: 'Accept' }))).toBe('Accept');
  });

  it('only a message that reached the phone can be quoted', () => {
    expect(canReply(out({ type: 'text', text: 'hi' }))).toBe(true);
    expect(canReply(out({ type: 'text', text: 'hi' }, null))).toBe(false);
  });

  it('a tap on a card button or a list row sends the id of the message it sits on (WhatsApp context.id)', () => {
    const src = read('apps/web/components/features/agent-chat/WhatsAppSim.tsx');
    expect(src).toMatch(/function tap\(m: ChatMessage[^)]*\)\s*{[\s\S]*?sendInbound\([^;]*m\.provider_message_id\)/);
    expect(src).toMatch(/body: JSON\.stringify\(\{ \.\.\.content, replyTo: quoted \}\)/);
  });
});

describe('forwarding files', () => {
  it('any type goes; empty or over 25 MB does not', () => {
    expect(fileProblem({ name: 'rates.xlsx', size: 20_000 })).toBeNull();
    expect(fileProblem({ name: 'holiday.mp4', size: 3_000_000 })).toBeNull();
    expect(fileProblem({ name: 'PL-4448.pdf', size: MAX_FILE_BYTES })).toBeNull();
    expect(fileProblem({ name: 'scan.pdf', size: MAX_FILE_BYTES + 1 })).toBe('scan.pdf is over 25 MB.');
    expect(fileProblem({ name: 'blank.pdf', size: 0 })).toBe('blank.pdf is empty.');
  });

  it('a batch: one message per file in order, the caption on the first only, the quote on each', () => {
    expect(forwardParts(['a', 'b', 'c'], '  MRS-4448 ', null)).toEqual([
      { file: 'a', caption: 'MRS-4448', replyTo: null }, { file: 'b', caption: null, replyTo: null }, { file: 'c', caption: null, replyTo: null },
    ]);
    expect(forwardParts(['a'], '   ', 'sim:o1')).toEqual([{ file: 'a', caption: null, replyTo: 'sim:o1' }]);
  });

  it('the person sees their file and caption', () => {
    expect(inboundText({ type: 'file', mediaId: 'm', filename: 'PL-4448.pdf', mimeType: 'application/pdf', caption: 'MRS-4448' })).toBe('📄 PL-4448.pdf\nMRS-4448');
    expect(inboundText({ type: 'file', mediaId: 'm', filename: null, mimeType: null, caption: null })).toBe('📄 File');
  });
});

describe('card pictures', () => {
  it('load through the API proxy by object key, encoded', () => {
    expect(imageSrc('tenants/t1/crops/a b.png')).toBe('/api/proxy/sim/whatsapp/image?key=tenants%2Ft1%2Fcrops%2Fa%20b.png');
  });

  it('carry alt text', () => {
    expect(CARD_IMAGE_ALT.length).toBeGreaterThan(10);
    expect(read('apps/web/components/features/agent-chat/WhatsAppSim.tsx')).toMatch(/<img [^>]*alt=\{CARD_IMAGE_ALT\}/);
  });
});
