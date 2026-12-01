import { describe, expect, it } from 'vitest';
import { batchProblems, BatchFile, jpegOrientation, privacyHints, scoreDocument, stripJpegMetadata, summariseReal, TruthFile, valueRead, type Batch } from '../src/eval/real-scans.ts';

// A tiny JPEG: SOI, APP0, an EXIF APP1 with GPS-ish junk and Orientation=6, a COM, SOS, data, EOI.
function jpegWith(orientation: number) {
  const exifBody = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]), Buffer.from('GPSLatitude=25.28N')]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (exifBody.length + 2) >> 8, (exifBody.length + 2) & 255]), exifBody]);
  const app0 = Buffer.from([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const com = Buffer.from([0xff, 0xfe, 0, 8, 0x68, 0x65, 0x6c, 0x6c, 0x6f, 0x21]);
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8]), app0, app1, com, Buffer.from([0xff, 0xda, 0, 4, 0, 0, 1, 2, 3, 4, 5, 0xff, 0xd9])]));
}

describe('JPEG metadata clean-up', () => {
  it('reads the orientation', () => expect(jpegOrientation(jpegWith(6))).toBe(6));
  it('removes the location and the comment, keeps the picture bytes, and keeps the orientation', () => {
    const src = jpegWith(6);
    const r = stripJpegMetadata(src);
    expect(r.removed).toBe(true);
    const text = Buffer.from(r.bytes).toString('latin1');
    expect(text).not.toContain('GPSLatitude');
    expect(text).not.toContain('hello!');
    expect(jpegOrientation(r.bytes)).toBe(6);
    expect(Buffer.from(r.bytes).subarray(-12).equals(Buffer.from(src).subarray(-12))).toBe(true); // scan data and EOI untouched
    expect(Buffer.from(r.bytes).includes(Buffer.from([0xff, 0xe0]))).toBe(true); // JFIF kept
  });
  it('a photo with no metadata is unchanged, and a non-JPEG is returned as is', () => {
    const plain = stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 1, 0xff, 0xd9]));
    expect(plain.removed).toBe(false);
    expect(stripJpegMetadata(new Uint8Array([1, 2, 3])).removed).toBe(false);
  });
});

describe('formats', () => {
  const truth = { schema: 1, doc_type: 'packing_list', languages: ['en'], capture: { kind: 'phone_photo', difficulty: ['skew'] }, fields: { 'cargo.gross_weight_kg': 1200, 'cargo.containers[0].number': 'MSKU1234565' } };
  it('accepts a good answer key, refuses a bad path, an unknown kind and extra keys', () => {
    expect(TruthFile.safeParse(truth).success).toBe(true);
    expect(TruthFile.safeParse({ ...truth, fields: { 'Gross Weight': 1 } }).success).toBe(false);
    expect(TruthFile.safeParse({ ...truth, capture: { kind: 'carrier_pigeon' } }).success).toBe(false);
    expect(TruthFile.safeParse({ ...truth, surprise: 1 }).success).toBe(false);
  });
  const batch = (over: Partial<Batch> = {}): Batch => BatchFile.parse({
    schema: 1, batch: 'pilot-1', source: 'Customer A', collected_by: 'Sai', collected_on: '2026-11-20', permission: { from: 'Customer A', on: '2026-11-19' }, model_use: 'never',
    redaction: { checked: { individuals: true, ids: true, bank: true, location: true, permission: true, no_model: true }, complete: true, done_by: 'Sai', done_on: '2026-11-20' },
    files: [{ id: 'pilot-1-001', file: 'pilot-1-001.jpg', sha256: 'a'.repeat(64), bytes: 10, kind_guess: 'phone_photo', metadata_removed: true, orientation: 6, skew_deg: 1.2, width: 100, height: 100 }], ...over,
  });
  it('a batch is ready only when redaction is ticked, permission is recorded, photos are clean and every file has an answer key', () => {
    const t = new Map([['pilot-1-001', TruthFile.parse(truth)]]);
    expect(batchProblems(batch(), t)).toEqual([]);
    expect(batchProblems(batch({ redaction: { checked: {}, complete: false, done_by: null, done_on: null } }), t).length).toBeGreaterThan(6);
    expect(batchProblems(batch({ permission: { from: null, on: null } }), t)[0]).toMatch(/permission/);
    expect(batchProblems(batch(), new Map())[0]).toMatch(/no answer key/);
    expect(batchProblems(batch(), new Map([['pilot-1-001', null]]))[0]).toMatch(/does not match/);
    const dirty = batch(); dirty.files[0]!.metadata_removed = false;
    expect(batchProblems(dirty, t).join()).toMatch(/location/);
  });
  it('model_use can only ever be "never"', () => expect(() => batch({ model_use: 'live' as never })).toThrow());
});

describe('privacy hints', () => {
  it('flags email, phone, IBAN, card-like numbers and ID words, and passes a clean packing list', () => {
    expect(privacyHints('Contact: ali@gulf-freight.com')).toContain('an email address');
    expect(privacyHints('Tel +974 4412 3456')).toContain('a phone number');
    expect(privacyHints('IBAN QA58 DOHB 0000 1234 5678 90AB CDEF G')).toContain('something shaped like an IBAN');
    expect(privacyHints('Card 4539 1488 0343 6467')).toContain('a card-like number');
    expect(privacyHints('Passport no. A1234567')).toContain('the word passport / ID');
    expect(privacyHints('PACKING LIST 460 CARTONS 18,240 KGS MSKU4471880')).toEqual([]);
  });
});

describe('scoring OCR text against the answer key', () => {
  it('exact ignores case, spacing, punctuation and Arabic-Indic digits', () => {
    expect(valueRead('MSKU4471880', 'Container: MSKU 447 1880')).toBe('exact');
    expect(valueRead('18,240', 'Gross weight ١٨٬٢٤٠ KGS')).toBe('exact');
    expect(valueRead('Hajar Ceramics Trading LLC', 'hajar ceramics trading l.l.c')).toBe('exact');
  });
  it('near forgives look-alike confusions and a small slip, but not a different value', () => {
    expect(valueRead('MSKU4471880', 'MSKU447188O')).toBe('near'); // 0 read as O
    expect(valueRead('Al Masah Building Supplies Co.', 'AI Masah Bulding Supplies Co')).toBe('near');
    expect(valueRead('MSKU4471880', 'MSKU4471990')).toBe('missing');
    expect(valueRead('18240', 'nothing relevant')).toBe('missing');
  });
  it('summarises by capture kind, language, difficulty and field', () => {
    const t1 = TruthFile.parse({ schema: 1, doc_type: 'x', languages: ['en'], capture: { kind: 'scan', difficulty: ['skew'] }, fields: { 'a.b': 'HELLO123', 'a.c': 'WORLD456' } });
    const t2 = TruthFile.parse({ schema: 1, doc_type: 'x', languages: ['ar', 'en'], capture: { kind: 'phone_photo', difficulty: [] }, fields: { 'a.b': 'HELLO123' } });
    const s = summariseReal([scoreDocument(t1, 'hello123 world456', 'd1'), scoreDocument(t2, 'blurry', 'd2')]);
    expect(s.overall).toEqual({ exact: 2, near: 0, total: 3 });
    expect(s.byKind.scan).toEqual({ exact: 2, near: 0, total: 2 });
    expect(s.byKind.phone_photo).toEqual({ exact: 0, near: 0, total: 1 });
    expect(s.byLanguage.ar!.total).toBe(1);
    expect(s.byDifficulty.skew!.total).toBe(2);
    expect(s.byField['a.b']!.total).toBe(2);
  });
});
