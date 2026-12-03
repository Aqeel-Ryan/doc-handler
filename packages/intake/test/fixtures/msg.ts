/**
 * A minimal Outlook .msg (an OLE compound file, version 3) built in memory, synthetic: a subject, a body and a sender. Every stream is padded to the 4096-byte
 * mini-stream cutoff so it lives in ordinary sectors, which keeps the writer small. Text fields are UTF-16LE (property type 001F), padded with spaces.
 */
const END = 0xfffffffe, FREE = 0xffffffff, FATSECT = 0xfffffffd, NOSTREAM = 0xffffffff;

export function buildMsg(o: { subject: string; body: string; fromAddress: string; fromName: string }): Uint8Array {
  const utf16 = (s: string) => { const b = Buffer.from(s, 'utf16le'); const out = Buffer.alloc(4096, 0x20); out.fill(0x20); for (let i = 0; i < 4096; i += 2) out.writeUInt16LE(0x20, i); b.copy(out, 0, 0, Math.min(b.length, 4096)); return out; };
  const streams: Array<{ name: string; data: Buffer }> = [
    { name: '__properties_version1.0', data: Buffer.alloc(4096) },
    { name: '__substg1.0_0037001F', data: utf16(o.subject) },
    { name: '__substg1.0_1000001F', data: utf16(o.body) },
    { name: '__substg1.0_5D01001F', data: utf16(o.fromAddress) },
    { name: '__substg1.0_0C1A001F', data: utf16(o.fromName) },
  ];
  const SECTOR = 512;
  const entries = 1 + streams.length;
  const dirSectors = Math.ceil(entries / 4);
  const perStream = 4096 / SECTOR;
  const total = 1 + dirSectors + streams.length * perStream;
  const fat = new Array<number>(128).fill(FREE);
  fat[0] = FATSECT;
  for (let i = 0; i < dirSectors; i++) fat[1 + i] = i === dirSectors - 1 ? END : 2 + i;
  const starts: number[] = [];
  let next = 1 + dirSectors;
  for (const _ of streams) {
    starts.push(next);
    for (let i = 0; i < perStream; i++) fat[next + i] = i === perStream - 1 ? END : next + i + 1;
    next += perStream;
  }
  const header = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x3e, 24); header.writeUInt16LE(3, 26); header.writeUInt16LE(0xfffe, 28); header.writeUInt16LE(9, 30); header.writeUInt16LE(6, 32);
  header.writeUInt32LE(0, 40); header.writeUInt32LE(1, 44); header.writeUInt32LE(1, 48); header.writeUInt32LE(0, 52); header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(END, 60); header.writeUInt32LE(0, 64); header.writeUInt32LE(END, 68); header.writeUInt32LE(0, 72);
  header.writeUInt32LE(0, 76); for (let i = 1; i < 109; i++) header.writeUInt32LE(FREE, 76 + 4 * i);
  const entry = (name: string, type: number, right: number, child: number, start: number, size: number) => {
    const e = Buffer.alloc(128);
    if (name) { e.write(name, 0, 'utf16le'); e.writeUInt16LE((name.length + 1) * 2, 64); }
    e.writeUInt8(type, 66); e.writeUInt8(1, 67);
    e.writeUInt32LE(NOSTREAM, 68); e.writeUInt32LE(right, 72); e.writeUInt32LE(child, 76); e.writeUInt32LE(start, 116); e.writeUInt32LE(size, 120);
    return e;
  };
  const dir: Buffer[] = [entry('Root Entry', 5, NOSTREAM, 1, END, 0)];
  streams.forEach((s, i) => dir.push(entry(s.name, 2, i < streams.length - 1 ? i + 2 : NOSTREAM, NOSTREAM, starts[i]!, s.data.length)));
  while (dir.length < dirSectors * 4) dir.push(entry('', 0, NOSTREAM, NOSTREAM, 0, 0));
  const fatBuf = Buffer.alloc(512); fat.forEach((v, i) => fatBuf.writeUInt32LE(v, i * 4));
  return new Uint8Array(Buffer.concat([header, fatBuf, ...dir, ...streams.map((s) => s.data)], 512 + total * SECTOR));
}
