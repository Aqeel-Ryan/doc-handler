import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CALLBACK_DATA_MAX_BYTES, packButtonId, unpackButtonId } from '@marsa/channels';
import { DOC_TYPES } from '@marsa/kernel';
import { buttonId } from '../src/chat.ts';
import { intakeRowId } from '../src/intake.ts';
import { snapButtonId } from '../src/snapshot.ts';

// TELEGRAM T3: every option id the cards module can produce fits Telegram's 64-byte callback_data once packed.

const U = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = (f: string) => fs.readFileSync(path.join(here, '../src', f), 'utf8');

describe('option ids fit Telegram', () => {
  // Static ids come from the card builders; type cards add t_<doc type> for every type.
  const staticIds = [...new Set([src('build.ts'), src('snapshot.ts')].flatMap((s) => [...s.matchAll(/\bid: '([a-z0-9_]+)'/g)].map((m) => m[1]!)))];
  const optionIds = [...staticIds, ...DOC_TYPES.map((t) => `t_${t}`)];

  it('finds the ids it should', () => {
    expect(optionIds).toEqual(expect.arrayContaining(['accept', 'open', 'later', 'send', 'call', 'dismiss', 'other', 't_packing_list']));
  });

  it.each(optionIds)('card button with option id %s packs within 64 bytes and round-trips', (o) => {
    const id = buttonId(U, o);
    const packed = packButtonId(id);
    expect(Buffer.byteLength(packed)).toBeLessThanOrEqual(CALLBACK_DATA_MAX_BYTES);
    expect(unpackButtonId(packed)).toBe(id);
  });

  it('snapshot and intake ids fit and round-trip', () => {
    for (const id of [snapButtonId(U, 'open'), snapButtonId(U, 'review'), intakeRowId(`batch:${U}`, U), intakeRowId(`batch:${U}`, 'later')]) {
      expect(Buffer.byteLength(packButtonId(id))).toBeLessThanOrEqual(CALLBACK_DATA_MAX_BYTES);
      expect(unpackButtonId(packButtonId(id))).toBe(id);
    }
  });
});
