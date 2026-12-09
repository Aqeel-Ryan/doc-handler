// Run by local-ocr-joined.unit.test.ts in a child process with block-network.mjs preloaded: the product's local reading (Tesseract and PP-OCRv5) reads a crisp image, then a control fetch shows the
// block works.
import fs from 'node:fs';
import { canvasModule } from '@spot/filetext';
import { closeLocalReaders, JOINED_PASS, localOcrWords } from '../../src/index.ts';

const { createCanvas } = canvasModule();
const c = createCanvas(1000, 200);
const x = c.getContext('2d');
x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 200);
x.fillStyle = '#000'; x.font = '40px sans-serif';
x.fillText('Rate USD 1,450 Shanghai to Jebel Ali', 30, 110);
const words = await localOcrWords({ mediaType: 'image/png', data: new Uint8Array(await c.encode('png')) });
await closeLocalReaders();
const lines = () => (fs.existsSync(process.env.NO_NET_LOG!) ? fs.readFileSync(process.env.NO_NET_LOG!, 'utf8').trim().split('\n').filter(Boolean).length : 0);
const before = lines();
let control = 'not blocked';
try { await fetch('https://example.com/'); } catch { control = 'blocked'; }
console.log(JSON.stringify({ tesseract: words.filter((w) => w.pass !== JOINED_PASS).map((w) => w.text), ppocr: words.filter((w) => w.pass === JOINED_PASS).map((w) => w.text), before, after: lines(), control }));
