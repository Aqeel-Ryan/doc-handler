import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blocks, classifyByRules, documentNames, extractIds, findAmbiguities, heuristicEnquiry, missingFor, parseCsv, pickOption, PortIndex, sameParty, validContainerNumber, type MailText } from '../src/index.ts';

const csv = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../kernel/src/reference-data/unlocode.csv'), 'utf8');
const ports = new PortIndex(parseCsv(csv).slice(1).map(([code, country, , name]) => ({ code: code!, country: country!, name: name! })));
const today = new Date('2026-11-12T00:00:00Z');
const ctx = { reader: null, ports, tenantCountry: 'QA', today };
const mail = (subject: string, body: string): MailText => ({ messageId: '<m@x>', from: 'sara@argus.example', fromName: 'Sara Khan', to: [], subject, body, date: today, inReplyTo: [], references: [] });

describe('the numbers a customer quotes', () => {
  it('container numbers must pass the ISO 6346 check digit, so a typo never links to the wrong job', () => {
    expect(validContainerNumber('CSQU3054383')).toBe(true);
    expect(validContainerNumber('MSKU0000000')).toBe(false);
    expect(validContainerNumber('CSQU3054384')).toBe(false);
    expect(validContainerNumber('CSQX3054383')).toBe(false); // not a U, J or Z category letter
  });
  it('finds job references, containers (spaced or dashed), bookings and bills of lading', () => {
    const ids = extractIds('Re JOB-2026-0007: container CSQU 305438-3, Booking No: BK-778899/A and B/L number MEDU1234567. Booking confirmation attached.');
    expect(ids).toEqual({ jobRefs: ['JOB-2026-0007'], containers: ['CSQU3054383'], bookings: ['BK-778899/A'], bls: ['MEDU1234567'] });
  });
  it('plain words after "booking" are not numbers', () => {
    expect(extractIds('Please send the booking confirmation and the booking request form').bookings).toEqual([]);
  });
});

describe('who may change a job by mail', () => {
  it('the same address, or a colleague at the same company; never free-mail strangers', () => {
    expect(sameParty('Sara@Argus.example', 'sara@argus.example')).toBe(true);
    expect(sameParty('ali@argus.example', 'sara@argus.example')).toBe(true);
    expect(sameParty('ali@other.example', 'sara@argus.example')).toBe(false);
    expect(sameParty('a@gmail.com', 'b@gmail.com')).toBe(false);
    expect(sameParty('a@gmail.com', 'a@gmail.com')).toBe(true);
    expect(sameParty(null, 'a@b.com')).toBe(false);
    expect(sameParty('a@b.com', null)).toBe(false);
  });
});

describe('what kind of mail it is (the rules)', () => {
  const k = (subject: string, body: string, attachmentNames?: string[]) => classifyByRules({ subject, body, attachmentNames }).kind;
  it('classifies each path', () => {
    expect(k('x', 'Please cancel this shipment.')).toBe('cancellation');
    expect(k('x', 'Where is my container? Any update?')).toBe('status_question');
    expect(k('x', 'When will it arrive?')).toBe('status_question');
    expect(k('x', 'We changed the weight to 4,000 kg.')).toBe('amendment');
    expect(k('x', 'Please find the documents attached.', ['BL.pdf'])).toBe('document_submission');
    expect(k('x', 'Thanks.')).toBe('other');
  });
  it('a change outranks a question, and a cancellation outranks both', () => {
    expect(k('x', 'Please change the destination to Jebel Ali. When will it sail?')).toBe('amendment');
    expect(k('x', 'We need to cancel. Where do we stand on the deposit?')).toBe('cancellation');
  });
  it('documents are real attachments only: a signature image is not a document, and an amendment with a file is still an amendment', () => {
    expect(documentNames(['image001.png', 'logo.jpg', 'INV.pdf'])).toEqual(['INV.pdf']);
    expect(k('x', 'Hello', ['image001.png'])).not.toBe('document_submission');
    expect(k('x', 'Please change the weight to 5,000 kg, updated packing list attached.', ['PL.xlsx'])).toBe('amendment');
  });
});

describe('never guess', () => {
  it('"Doha" answers to two ports in our table; "Hamad" and "Jebel Ali" answer to one', () => {
    expect(ports.candidates('Doha').map((p) => p.code).sort()).toEqual(['QADOH', 'QAHMD']);
    expect(ports.candidates('Hamad')).toHaveLength(1);
    expect(ports.candidates('Jebel Ali')).toHaveLength(1);
    expect(ports.candidates('Port of Doha').length).toBeGreaterThanOrEqual(1);
  });

  it('a route to "Doha" is read with the port left blank and the question kept', () => {
    const e = heuristicEnquiry(mail('Quote', 'Please quote LCL from Busan to Doha, 4 cbm, goods: tiles.'), ctx)!;
    expect(e).toMatchObject({ origin_port: 'Busan', destination_country: 'QA' });
    expect(e.destination_port).toBeUndefined();
    expect(e.ambiguities).toEqual([expect.objectContaining({ field: 'destination_port', said: 'Doha' })]);
  });

  it('a numeric date that reads two ways is blanked; one that cannot is kept', () => {
    const two = heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, ready 03/04/2026.'), ctx)!;
    expect(two.ready_date).toBeUndefined();
    expect(two.ambiguities[0]).toMatchObject({ field: 'ready_date', options: [{ value: '2026-04-03' }, { value: '2026-03-04' }] });
    const one = heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, ready 25/11/2026.'), ctx)!;
    expect(one.ready_date).toBe('2026-11-25');
    expect(one.ambiguities).toEqual([]);
    const same = heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, ready 05/05/2026.'), ctx)!;
    expect(same.ambiguities).toEqual([]); // 5 May either way
  });

  it('"tons" is asked about; "tonnes" and "MT" are metric and are not', () => {
    expect(heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, 5 tons.'), ctx)!.ambiguities[0]).toMatchObject({ field: 'weight_kg', options: [{ value: '5000' }, { value: '4536' }] });
    for (const unit of ['tonnes', 'MT', 'metric tons']) {
      const e = heuristicEnquiry(mail('Quote', `Quote LCL from Busan to Hamad, 5 ${unit}.`), ctx)!;
      expect(e.weight_kg).toBe(5000);
      expect(e.ambiguities).toEqual([]);
    }
  });

  it('what the model says it is unsure of becomes a question too', () => {
    const e = { origin_country: 'KR', commodity: 'parts', weight_kg: 900 };
    expect(findAmbiguities('x', e, ports, {}, ['weight_kg'])).toEqual([expect.objectContaining({ field: 'weight_kg', said: '900', options: [] })]);
    expect(e).not.toHaveProperty('weight_kg');
  });

  it('LCL with containers is a contradiction, asked rather than picked', () => {
    const e = { mode: 'LCL' as const, container_count: 2 };
    expect(findAmbiguities('LCL 2 x 40HC', e, ports)[0]).toMatchObject({ field: 'mode' });
  });
});

describe('what is missing', () => {
  it('route and FCL/LCL block the rate requests; everything else is asked in the same reply but does not hold the job', () => {
    const m = missingFor({ origin_country: 'KR' });
    expect(m.filter((x) => x.blocking).map((x) => x.field)).toEqual(['destination_country', 'mode']);
    expect(m.map((x) => x.field)).toEqual(expect.arrayContaining(['commodity', 'ready_date', 'incoterm']));
    const full = missingFor({ origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad', mode: 'LCL', commodity: 'x', weight_kg: 10, volume_cbm: 1, ready_date: '2026-12-01', incoterm: 'FOB' });
    expect(full).toEqual([]);
  });
  it('FCL asks for the container size; LCL for weight and volume; an unknown mode for the size of the shipment', () => {
    const base = { origin_country: 'KR', destination_country: 'QA', origin_port: 'Busan', destination_port: 'Hamad', commodity: 'x', ready_date: '2026-12-01', incoterm: 'FOB' };
    expect(missingFor({ ...base, mode: 'FCL' }).map((x) => x.field)).toEqual(['container_type']);
    expect(missingFor({ ...base, mode: 'LCL', weight_kg: 5 }).map((x) => x.field)).toEqual(['weight_kg']);
    expect(missingFor({ ...base }).map((x) => x.field)).toEqual(['mode', 'weight_kg']);
  });
  it('a field in doubt is not also "missing", and a route doubt blocks', () => {
    expect(missingFor({ origin_country: 'KR', destination_country: 'QA', mode: 'LCL' }, ['destination_port']).map((x) => x.field)).not.toContain('destination_port');
    const amb = [{ field: 'destination_port', said: 'Doha', options: [] }];
    expect(blocks([], amb)).toBe(true);
    expect(blocks([], [{ field: 'ready_date', said: '03/04', options: [] }])).toBe(false);
  });
});

describe('reading the customer’s answer', () => {
  const dates = { field: 'ready_date', said: '03/04/2026', options: [{ value: '2026-04-03', label: '3 April 2026' }, { value: '2026-03-04', label: '4 March 2026' }] };
  const ports2 = { field: 'destination_port', said: 'Doha', options: [{ value: 'Doha', label: 'Doha (QADOH)' }, { value: 'Hamad', label: 'Hamad (QAHMD)' }] };
  const weight = { field: 'weight_kg', said: '5 tons', options: [{ value: '5000', label: '5,000 kg (metric tonnes)' }, { value: '4536', label: '4,536 kg (US tons)' }] };
  it('picks the one choice the reply names, by name, code, date or unit', () => {
    expect(pickOption(ports2, 'Hamad port please', today)?.value).toBe('Hamad');
    expect(pickOption(ports2, 'QADOH', today)?.value).toBe('Doha');
    expect(pickOption(dates, 'It is 4 March', today)?.value).toBe('2026-03-04');
    expect(pickOption(dates, '3 April 2026 sorry for the confusion', today)?.value).toBe('2026-04-03');
    expect(pickOption(weight, 'Metric tonnes', today)?.value).toBe('5000');
    expect(pickOption(weight, 'US short tons', today)?.value).toBe('4536');
  });
  it('picks nothing when the reply names none, or both', () => {
    expect(pickOption(ports2, 'Whichever is cheaper', today)).toBeNull();
    expect(pickOption(ports2, 'Doha or Hamad, either', today)).toBeNull();
    expect(pickOption(dates, 'next week', today)).toBeNull();
  });
});
