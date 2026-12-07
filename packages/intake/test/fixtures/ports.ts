import { PortResolver, type JsonReader, type JsonTask, type PortRow } from '@spot/kernel';
import type { EnquiryContext, InboundMail } from '../../src/index.ts';

/** Synthetic places in UN/LOCODE shape: enough to read the routes the tests use. Not the real table. */
const R = (code: string, name: string, functions: string, iata: string | null = null): PortRow => ({ code, country: code.slice(0, 2), name, nameAscii: name, functions, iata, source: 'test' });
export const ROWS: PortRow[] = [
  R('CNSGH', 'Shanghai', '12345---'), R('CNSHA', 'Shanghai Hongqiao Apt', '---4----'), R('KRPUS', 'Busan', '1234567-'), R('KRINC', 'Incheon', '123-----', 'ICN'), R('KRICN', 'Incheon Intl Apt/Seoul|Incheon', '---4----'),
  R('QAHMD', 'BGN/PCGN1956 - HAMAD', '1-------'), R('QADOH', 'Doha', '1--45---'), R('AEJEA', 'Jebel Ali', '1-------'), R('AEDXB', 'Dubai', '1-345---'),
  R('SADMM', 'Ad Dammam|Dammam', '12345---'), R('SAJED', 'Jeddah', '1--45---'), R('SARUH', 'Riyadh', '---45---'), R('DEHAM', 'Hamburg', '12345---'), R('USHAM', 'Hamburg', '--3-----'),
  R('MYPKG', 'Port Klang', '123-5---'), R('INBOM', 'Mumbai', '123456--'), R('OMSLL', 'Salalah', '1--4----'),
];
export const resolver = new PortResolver(ROWS, new Map([['hamad port', 'QAHMD']])).withHome('QA');
export const TODAY = new Date('2026-11-12T00:00:00Z');

export class FakeReader implements JsonReader {
  readonly id = 'fake-model';
  failures = 0;
  calls: JsonTask[] = [];
  constructor(private answer: unknown | null | 'fail') {}
  async readJson(task: JsonTask): Promise<unknown | null> {
    this.calls.push(task);
    if (this.answer === 'fail') { this.failures++; return null; }
    return this.answer;
  }
}

export const ctx = (over: Partial<EnquiryContext> = {}): EnquiryContext => ({ reader: null, resolver, companyCountry: 'QA', today: TODAY, ...over });

/** A model answer with every field "not stated" unless overridden. */
export const modelAnswer = (o: Record<string, unknown> = {}) => ({
  is_enquiry: true, customer_name: '', contact_name: '', contact_email: '', mode: 'none', origin: '', destination: '', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0,
  weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'likely', unsure_fields: [],
  // round 3.3: the enquiry answer also carries the five cargo facts (here: none stated)
  piece_size: { length: 0, width: 0, height: 0, unit: 'none', sentence: '' }, piece_weight: { value: 0, unit: 'none', sentence: '' }, stackable: { value: 'not_stated', sentence: '' },
  dangerous_goods: { value: 'not_stated', un_numbers: [], classes: [], sentence: '' }, temperature: { mode: 'not_stated', min: '', max: '', unit: 'none', sentence: '' }, ...o,
});

export const mail = (o: Partial<InboundMail> = {}): InboundMail => ({
  mailboxId: 'mb1', providerId: 'p1', messageId: '<m1@x>', inReplyTo: [], references: [], threadKey: null, from: { address: 'sara@marsa.example', name: 'Sara Khan' }, replyTo: null,
  to: ['rfq@marsa.example'], cc: [], subject: 'x', receivedAt: TODAY, text: '', attachments: [], senderCheck: { verified: true }, ...o,
});

export const eml = (o: { from: string; fromName?: string; to?: string; subject: string; body: string; messageId?: string; attach?: Array<{ filename: string; mime: string; data: Buffer }> }): Buffer => {
  const b = 'BND-' + Math.random().toString(36).slice(2);
  const head = [`From: ${o.fromName ? `"${o.fromName}" <${o.from}>` : o.from}`, `To: ${o.to ?? 'rfq@marsa.example'}`, `Subject: ${o.subject}`, `Message-ID: ${o.messageId ?? '<orig@customer.example>'}`, 'Date: Tue, 10 Nov 2026 09:15:00 +0300', 'MIME-Version: 1.0'];
  const parts = [`--${b}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${o.body}`];
  for (const a of o.attach ?? []) parts.push(`--${b}\r\nContent-Type: ${a.mime}; name="${a.filename}"\r\nContent-Disposition: attachment; filename="${a.filename}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${a.data.toString('base64')}`);
  return Buffer.from(`${head.join('\r\n')}\r\nContent-Type: multipart/mixed; boundary="${b}"\r\n\r\n${parts.join('\r\n')}\r\n--${b}--\r\n`);
};
