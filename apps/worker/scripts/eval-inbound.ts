// Runs the inbound-mail cases through the RULES and through the LIVE model (when LLM_MODE=live and a key is set), and prints where they differ
// from what a person would say. Synthetic text only: this sends the cases to Anthropic (docs/reference/DECISIONS.md D-08).
//   pnpm eval:inbound   (runs in apps/worker, which has the model reader and the Sales flow)
import { jsonReaderFromEnv } from '@marsa/platform';
import { createPool } from '@marsa/db';
import { classifyByRules, classifyInbound, PortIndex, readEnquiry, readFields, stripQuoted, type InboundKind, type MailText } from '@marsa/module-workflow';
import { loadEnv } from '@marsa/db/env';

loadEnv();
const reader = jsonReaderFromEnv();
if (!reader) { console.error('The live reader is off: set LLM_MODE=live and ANTHROPIC_API_KEY. Nothing was run.'); process.exit(1); }

const today = new Date('2026-11-12T00:00:00Z');
const mk = (subject: string, body: string, attachmentNames?: string[]): MailText => ({ messageId: '<x@y>', from: 'sara@argus.example', fromName: 'Sara', to: [], subject, body, date: today, inReplyTo: ['<p@q>'], references: [], attachmentNames });

type Case = { name: string; mail: MailText; want: InboundKind[] };
const CASES: Case[] = [
  { name: 'status', mail: mk('RE: JOB-2026-0007', 'Any update on this? When will it sail?'), want: ['status_question'] },
  { name: 'amendment + status (the review’s example)', mail: mk('RE: JOB-2026-0007', 'Please change the weight to 4,000 kg. Can we still make the Thursday sailing?'), want: ['amendment', 'status_question'] },
  { name: 'implicit change, no change-words', mail: mk('RE: JOB-2026-0007', 'Cargo is ready on 20 Nov now.'), want: ['amendment'] },
  { name: 'cancellation', mail: mk('RE: JOB-2026-0007', 'The buyer pulled out. We will not be shipping this one.'), want: ['cancellation'] },
  { name: 'cancel + question', mail: mk('RE: JOB-2026-0007', 'We need to cancel. Is there any charge for that?'), want: ['cancellation', 'status_question'] },
  { name: 'documents', mail: mk('Docs', 'Please find the invoice and packing list attached.', ['INV-1.pdf', 'PL-1.pdf']), want: ['document_submission'] },
  { name: 'amendment + documents', mail: mk('Update', 'Weight is now 5,000 kg, updated packing list attached.', ['PL-2.xlsx']), want: ['amendment', 'document_submission'] },
  { name: 'attachment only', mail: mk('RE: JOB-2026-0007', '', ['BL-draft.pdf']), want: ['document_submission'] },
  { name: 'thanks', mail: mk('RE: JOB-2026-0007', 'Thank you, noted.'), want: ['other'] },
  { name: 'quoted history must be ignored', mail: mk('RE: JOB-2026-0007', 'Thanks!\n\nOn Mon, 9 Nov 2026 at 10:15, Noor wrote:\n> Do you want to cancel? Change the weight? Where is it?'), want: ['other'] },
  { name: 'Arabic: change the weight', mail: mk('رد: JOB-2026-0007', 'مرحباً، نود تغيير الوزن إلى 500 كيلوغرام.'), want: ['amendment'] },
  { name: 'Arabic: where is my shipment', mail: mk('رد: JOB-2026-0007', 'أين شحنتي؟ متى ستصل؟'), want: ['status_question'] },
  { name: 'Arabic: cancel', mail: mk('رد: JOB-2026-0007', 'نرجو إلغاء هذه الشحنة.'), want: ['cancellation'] },
  { name: 'mixed Arabic + English', mail: mk('RE: JOB-2026-0007', 'السلام عليكم, please change destination to Jebel Ali. شكراً'), want: ['amendment'] },
  { name: 'forwarded by the customer', mail: mk('Fwd: shipment', 'FYI, see below.\n\n---------- Forwarded message ---------\nFrom: supplier\nThe goods are ready.'), want: ['other'] },
  { name: 'polite question about a date', mail: mk('RE: JOB-2026-0007', 'Could you confirm the cut-off date for this booking?'), want: ['status_question'] },
  { name: 'VGM / B/L consignee change (the costly late ones)', mail: mk('RE: JOB-2026-0007', 'The consignee on the bill of lading must be changed to Gulf Home Trading WLL.'), want: ['amendment'] },
  { name: 'out-of-office', mail: mk('Automatic reply: JOB-2026-0007', 'I am out of the office until Monday.'), want: ['other'] },
];

let rulesRight = 0, modelRight = 0;
const same = (a: InboundKind[], b: InboundKind[]) => a.length === b.length && a.every((k) => b.includes(k));
console.log('case'.padEnd(52), 'want'.padEnd(34), 'rules'.padEnd(34), 'model');
for (const c of CASES) {
  // As in production: only what the customer wrote new (the quoted history and signature are cut) is classified.
  const fresh = { ...c.mail, body: stripQuoted(c.mail.body) };
  const r = classifyByRules(fresh);
  const m = await classifyInbound(fresh, reader);
  const [rOk, mOk] = [same(r.kinds, c.want), same(m.kinds, c.want)];
  rulesRight += +rOk; modelRight += +mOk;
  console.log(c.name.padEnd(52), c.want.join('+').padEnd(34), `${rOk ? 'ok ' : 'NO '}${r.kinds.join('+')}`.padEnd(34), `${mOk ? 'ok ' : 'NO '}${m.by === 'rules' ? '(fell back to rules) ' : ''}${m.kinds.join('+')}`);
}
console.log(`\nclassification: rules ${rulesRight}/${CASES.length}, live model ${modelRight}/${CASES.length}`);

// Extraction: what the live reader pulls out of the hard cases.
const db = createPool();
const rows = (await db.query(`SELECT code, country, name FROM ref_unlocode`)).rows as Array<{ code: string; country: string; name: string }>;
await db.end();
const ctx = { reader, ports: new PortIndex(rows), tenantCountry: 'QA', today };
const show = (o: unknown) => JSON.stringify(o, (k, v) => (v == null || (Array.isArray(v) && !v.length) ? undefined : v));
console.log('\nextraction (live):');
for (const [name, subject, body] of [
  ['Doha', 'Rates', 'Please quote LCL from Busan to Doha. Cargo: brake pads. 3,200 kg, 7.5 cbm. Ready 26 Nov 2026. FOB.'],
  ['03/04 and 5 tons', 'Rates', 'Quote FCL Busan to Hamad port, 1 x 40HC, tiles, 5 tons, ready 03/04/2026, FOB.'],
  ['Arabic enquiry', 'طلب عرض سعر', 'مرحباً، نرغب بعرض سعر لشحنة LCL من بوسان إلى ميناء حمد، 5 متر مكعب، قطع غيار، جاهزة في 20 ديسمبر 2026.'],
  ['no route', 'Quote', 'Hi, can you quote a 40HC to Jebel Ali for ceramic tiles? FOB.'],
] as const) {
  const e = await readEnquiry(mk(subject, body), ctx);
  console.log(`  ${name}: ${e ? show({ ...e, ids: undefined }) : 'NOT AN ENQUIRY'}`);
}
const amend = await readFields(mk('RE: JOB-2026-0007', 'Cargo is ready on 20 Nov now, and the weight is 4,000 kg.'), ctx);
console.log(`  amendment fields: ${show(amend)}`);
