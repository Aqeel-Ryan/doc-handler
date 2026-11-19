import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { affectedDocuments, blocks, classifyByRules, conventionsFor, cutoffStatus, dueStep, excerptOf, LEVELS, levelFrom, localToInstant, looksLikeLateChange, placeCutoffs, readFields, readTimeNote, relationOf, zoneOffsetMinutes, type Facts, documentNames, extractIds, findAmbiguities, heuristicEnquiry, isReplySubject, missingFor, readEnquiry, parseCsv, pickOption, PortIndex, sameParty, stripQuoted, validContainerNumber, type MailText } from '../src/index.ts';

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
  it('a shipper-owned box with a non-standard prefix is still found (the check digit is not required to link: only a number we hold can match)', () => {
    expect(extractIds('our box ABCD1234567 is ready').containers).toEqual(['ABCD1234567']);
  });
  it('finds job references, containers (spaced or dashed), bookings and bills of lading', () => {
    const ids = extractIds('Re JOB-2026-0007: container CSQU 305438-3, Booking No: BK-778899/A and B/L number MEDU1234567. Booking confirmation attached.');
    // MEDU1234567 is also container-shaped: harmless, because a number only links to a job that holds that exact number.
    expect(ids).toEqual({ jobRefs: ['JOB-2026-0007'], containers: ['CSQU3054383', 'MEDU1234567'], bookings: ['BK-778899/A'], bls: ['MEDU1234567'] });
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
    for (const d of ['outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'qq.com', 'yandex.ru', 'rediffmail.com', 'proton.me']) expect(sameParty(`x@${d}`, `y@${d}`), d).toBe(false);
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
  it('a mail can do SEVERAL things: every intent is returned, most important first', () => {
    const r = classifyByRules({ subject: 'x', body: 'Please change the weight to 4,000 kg. Can we still make Thursday?' });
    expect(r.kinds).toEqual(['amendment', 'status_question']);
    expect(r.kind).toBe('amendment');
    expect(classifyByRules({ subject: 'x', body: 'We need to cancel. Where do we stand on the deposit?' }).kinds).toEqual(['cancellation', 'status_question']);
    expect(classifyByRules({ subject: 'x', body: 'Updated packing list attached, and the weight has changed to 5,000 kg.', attachmentNames: ['PL.pdf'] }).kinds).toEqual(['amendment', 'document_submission']);
    expect(classifyByRules({ subject: 'x', body: 'Thanks.' }).kinds).toEqual(['other']);
  });
  it('documents are real attachments only: a signature image is not a document, and an amendment with a file is still an amendment', () => {
    expect(documentNames(['image001.png', 'logo.jpg', 'INV.pdf'])).toEqual(['INV.pdf']);
    expect(k('x', 'Hello', ['image001.png'])).not.toBe('document_submission');
    expect(k('x', 'Please change the weight to 5,000 kg, updated packing list attached.', ['PL.xlsx'])).toBe('amendment'); // and it is also a document submission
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

  it('a numeric date that reads two ways is TAKEN the way the company’s country writes it, and stated: day/month in the Gulf', () => {
    const two = heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, ready 03/04/2026.'), ctx)!;
    expect(two.ready_date).toBe('2026-04-03');
    expect(two.ambiguities).toEqual([]); // not a question: nothing waits on it
    expect(two.assumptions[0]).toMatchObject({ field: 'ready_date', taken: { value: '2026-04-03', label: '3 April 2026' }, alternatives: [{ value: '2026-03-04', label: '4 March 2026' }] });
    const us = heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, ready 03/04/2026.'), { ...ctx, tenantCountry: 'US' })!;
    expect(us.ready_date).toBe('2026-03-04'); // month first in the US
    const one = heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, ready 25/11/2026.'), ctx)!;
    expect(one.ready_date).toBe('2026-11-25');
    expect(one.assumptions).toEqual([]);
    expect(heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, ready 05/05/2026.'), ctx)!.assumptions).toEqual([]); // 5 May either way
  });

  it('"tons" is taken as metric (short tons only in the US) and stated; "tonnes", "MT" and "metric tons" need no assumption', () => {
    const e = heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, 5 tons.'), ctx)!;
    expect(e.weight_kg).toBe(5000);
    expect(e.assumptions[0]).toMatchObject({ field: 'weight_kg', taken: { value: '5000' }, alternatives: [{ value: '4536' }] });
    expect(heuristicEnquiry(mail('Quote', 'Quote LCL from Busan to Hamad, 5 tons.'), { ...ctx, tenantCountry: 'US' })!.weight_kg).toBe(4536);
    for (const unit of ['tonnes', 'MT', 'metric tons']) {
      const m = heuristicEnquiry(mail('Quote', `Quote LCL from Busan to Hamad, 5 ${unit}.`), ctx)!;
      expect(m.weight_kg).toBe(5000);
      expect(m.assumptions).toEqual([]);
    }
  });

  it('country conventions', () => {
    expect(conventionsFor('QA')).toEqual({ monthFirst: false, shortTons: false });
    expect(conventionsFor('us')).toEqual({ monthFirst: true, shortTons: true });
    expect(conventionsFor('PH').monthFirst).toBe(true);
  });

  it('what the model says it is unsure of becomes a question too', () => {
    const e = { origin_country: 'KR', commodity: 'parts', weight_kg: 900 };
    // A field that does not decide the price is taken as stated, flagged to check; one that does is a question and is blanked.
    const d = findAmbiguities('x', e, ports, {}, ['weight_kg', 'origin_country']);
    expect(d.assumptions).toEqual([expect.objectContaining({ field: 'weight_kg', alternatives: [] })]);
    expect(d.questions).toEqual([expect.objectContaining({ field: 'origin_country', said: 'KR', options: [] })]);
    expect(e).toHaveProperty('weight_kg');
    expect(e).not.toHaveProperty('origin_country');
  });

  it('LCL with containers is a contradiction, asked rather than picked', () => {
    const e = { mode: 'LCL' as const, container_count: 2 };
    expect(findAmbiguities('LCL 2 x 40HC', e, ports).questions[0]).toMatchObject({ field: 'mode' });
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
  it('only the ROUTE and the EQUIPMENT block: FCL needs the container, LCL needs a size; goods, dates and Incoterm never hold the job', () => {
    const base = { origin_country: 'KR', destination_country: 'QA', origin_port: 'Busan', destination_port: 'Hamad', commodity: 'x', ready_date: '2026-12-01', incoterm: 'FOB' };
    expect(missingFor({ ...base, mode: 'FCL' })).toEqual([expect.objectContaining({ field: 'container_type', blocking: true })]);
    expect(missingFor({ ...base, mode: 'LCL' })).toEqual([expect.objectContaining({ field: 'volume_cbm', blocking: true })]);
    expect(missingFor({ ...base, mode: 'LCL', weight_kg: 5 }).map((x) => [x.field, x.blocking])).toEqual([['volume_cbm', false]]); // a size is known: the other half is only asked
    expect(missingFor({ ...base }).map((x) => [x.field, x.blocking])).toEqual([['mode', true], ['weight_kg', false]]);
    const nothingElse = missingFor({ origin_country: 'KR', destination_country: 'QA', mode: 'FCL', container_type: '40HC', container_count: 1 });
    expect(nothingElse.some((m) => m.blocking)).toBe(false);
    expect(nothingElse.map((m) => m.field)).toEqual(expect.arrayContaining(['commodity', 'ready_date', 'incoterm']));
  });
  it('a field in doubt is not also "missing", and a route doubt blocks', () => {
    expect(missingFor({ origin_country: 'KR', destination_country: 'QA', mode: 'LCL' }, ['destination_port']).map((x) => x.field)).not.toContain('destination_port');
    const amb = [{ field: 'destination_port', said: 'Doha', options: [] }];
    expect(blocks([], amb)).toBe(true);
    expect(blocks([], [{ field: 'ready_date', said: '03/04', options: [] }])).toBe(false);
    expect(blocks([], [{ field: 'container_type', said: '40', options: [] }])).toBe(true); // equipment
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

describe('quoted history, signatures and footers are not what the customer wrote now', () => {
  const REPLY = `Hi, the weight is now 4,000 kg.

Regards,
Sara

On Mon, 9 Nov 2026 at 10:15, Noor Freight <sales@noor.test> wrote:
> Please quote LCL from Busan to Hamad, 3,200 kg, 7.5 cbm.
> Container CSQU3054383`;
  it('cuts at "On … wrote:" (also when the client wraps it over two lines), quoted lines, and the Outlook header block', () => {
    expect(stripQuoted(REPLY)).toBe('Hi, the weight is now 4,000 kg.\n\nRegards,\nSara');
    expect(stripQuoted('New text.\n\nOn Mon, 9 Nov 2026 at 10:15, Noor Freight <sales@noor.test>\nwrote:\n> old')).toBe('New text.');
    expect(stripQuoted('New text.\n\nFrom: Noor <s@noor.test>\nSent: Monday, 9 November 2026 10:15\nTo: Sara\nSubject: RE: quote\n\nold values 3,200 kg')).toBe('New text.');
    expect(stripQuoted('New text.\n-----Original Message-----\nFrom: x\nold')).toBe('New text.');
    expect(stripQuoted('New text.\n________________________________\nFrom: x')).toBe('New text.');
  });
  it('a customer’s own "From:" and "To:" lines are NOT mistaken for a quoted header (it used to cut there)', () => {
    const structured = 'Please quote:\nFrom: Busan\nTo: Doha\nCargo: tiles';
    expect(stripQuoted(structured)).toBe(structured);
  });
  it('cuts the signature and the confidentiality footer, and Arabic and other languages’ reply markers', () => {
    expect(stripQuoted('Thanks, done.\n-- \nSara Khan\n+974 5555 5555')).toBe('Thanks, done.');
    expect(stripQuoted('Ok.\n\nSent from my iPhone\n\nOn Mon wrote:\n> x')).toBe('Ok.');
    expect(stripQuoted('Ok.\n\nThis email and any attachments are confidential and intended only for the addressee.')).toBe('Ok.');
    expect(stripQuoted('شكراً، تم.\n\nفي الاثنين، 9 نوفمبر 2026 كتب Noor Freight:\n> قديم')).toBe('شكراً، تم.');
    expect(stripQuoted('Danke.\n\nAm 09.11.2026 um 10:15 schrieb Noor:\n> alt')).toBe('Danke.');
  });
  it('the subject of a reply repeats the first mail’s, with its route', () => {
    for (const s of ['RE: Rate request Busan to Doha', 'Re: x', 'AW: x', 'SV: x', 'رد: عرض سعر']) expect(isReplySubject(s), s).toBe(true);
    expect(isReplySubject('Rate request')).toBe(false);
  });
  it('old values in the quoted history are not read as new ones: no false amendment', () => {
    const e = heuristicEnquiry(mail('Quote', stripQuoted(REPLY).replace('the weight is now 4,000 kg', 'please quote LCL from Busan to Hamad, 4,000 kg')), ctx)!;
    expect(e.weight_kg).toBe(4000);
    expect(extractIds(stripQuoted(REPLY)).containers).toEqual([]); // the container number was only in the quoted text
  });
});

describe('the rules cover the obvious phrases, Arabic included, for when no model is set up', () => {
  const k = (body: string) => classifyByRules({ subject: 'x', body }).kinds;
  it('cancellation, change and status in English and Arabic', () => {
    expect(k('The buyer pulled out. We will not be shipping this one.')).toEqual(['cancellation']);
    expect(k('نرجو إلغاء هذه الشحنة.')).toEqual(['cancellation']);
    expect(k('مرحباً، نود تغيير الوزن إلى 500 كيلوغرام.')).toEqual(['amendment']);
    expect(k('أين شحنتي؟ متى ستصل؟')).toEqual(['status_question']);
    expect(k('Weight is now 5,000 kg.')).toEqual(['amendment']);
    expect(k('The consignee on the bill of lading must be changed to Gulf Home.')).toEqual(['amendment']);
    expect(k('Could you confirm the cut-off for this booking?')).toEqual(['status_question']);
  });
});

describe('what the model returns is normalised and its over-caution is not passed on', () => {
  const model = (answer: Record<string, unknown>) => ({ id: 'stub', readJson: async () => ({ is_enquiry: true, customer_name: null, direction: null, mode: 'LCL', origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad port', commodity: 'parts', container_type: null, container_count: null, weight_kg: 500, volume_cbm: 2, incoterm: 'FOB', ready_date: '2026-12-20', required_by: null, confidence: 'certain', unsure_fields: [], ...answer }) });
  it('"Hamad port" becomes the one canonical port name, so partner lanes and requests match', async () => {
    const e = await heuristicOrModel(model({}));
    expect(e).toMatchObject({ origin_port: 'Busan', destination_port: 'Hamad' });
  });
  it('a port our table names once is not turned into a question just because the model hedged; a real doubt still is', async () => {
    expect((await heuristicOrModel(model({ unsure_fields: ['destination_port'] }))).ambiguities).toEqual([]);
    const doha = await heuristicOrModel(model({ destination_port: 'Doha', unsure_fields: [] }));
    expect(doha.ambiguities[0]).toMatchObject({ field: 'destination_port' });
    expect(doha.destination_port).toBeUndefined();
    // Something that decides the price and is not a port: the model's doubt stands.
    expect((await heuristicOrModel(model({ unsure_fields: ['mode'] }))).ambiguities[0]).toMatchObject({ field: 'mode', options: [] });
  });
  const heuristicOrModel = async (reader: ReturnType<typeof model>) => (await readEnquiry(mail('Quote', 'Please quote LCL from Busan to Hamad port, cargo parts. 500 kg.'), { ...ctx, reader }))!;
});

describe('time: a cut-off is a wall-clock time at the port, converted before it is compared', () => {
  const SHANGHAI = { iana: 'Asia/Shanghai', offsetMinutes: null, label: 'Asia/Shanghai', source: 'port' as const };
  const HOUSTON = { iana: 'America/Chicago', offsetMinutes: null, label: 'America/Chicago', source: 'port' as const };
  it('zone offsets, including daylight saving', () => {
    expect(zoneOffsetMinutes('Asia/Shanghai', new Date('2026-12-05T00:00:00Z'))).toBe(480);
    expect(zoneOffsetMinutes('Asia/Qatar', new Date('2026-12-05T00:00:00Z'))).toBe(180);
    expect(zoneOffsetMinutes('America/Chicago', new Date('2026-12-05T00:00:00Z'))).toBe(-360); // winter
    expect(zoneOffsetMinutes('America/Chicago', new Date('2026-07-05T00:00:00Z'))).toBe(-300); // summer
    expect(zoneOffsetMinutes('Asia/Kolkata', new Date('2026-12-05T00:00:00Z'))).toBe(330);
  });
  it('a local time becomes the right instant in each zone (Shanghai is 8 hours ahead of UTC, Houston 6 behind)', () => {
    expect(localToInstant('2026-12-05T12:00', SHANGHAI)!.toISOString()).toBe('2026-12-05T04:00:00.000Z');
    expect(localToInstant('2026-12-05T12:00', HOUSTON)!.toISOString()).toBe('2026-12-05T18:00:00.000Z');
    expect(localToInstant('2026-07-05T12:00', HOUSTON)!.toISOString()).toBe('2026-07-05T17:00:00.000Z');
    expect(localToInstant('2026-07-01T12:00', { iana: 'Europe/Berlin', offsetMinutes: null })!.toISOString()).toBe('2026-07-01T10:00:00.000Z');
    expect(localToInstant('2026-12-05T12:00', { iana: null, offsetMinutes: 330 })!.toISOString()).toBe('2026-12-05T06:30:00.000Z'); // a stated UTC+5:30
    expect(localToInstant('2026-12-05', SHANGHAI)!.toISOString()).toBe('2026-12-05T15:59:00.000Z'); // a bare date means the end of that day
    expect(localToInstant('soon', SHANGHAI)).toBeNull();
  });
  it('THE BUG: a cut-off read as UTC is hours off, and it decides whether the cargo makes the vessel', () => {
    // Shanghai, cut-off 12:00 local = 04:00 UTC. At 08:00 UTC it has PASSED (read as UTC it would look 4 hours ahead).
    expect(relationOf('2026-12-05T12:00', SHANGHAI, new Date('2026-12-05T08:00:00Z')).relation).toBe('past');
    // Houston, cut-off 12:00 local = 18:00 UTC. At 15:00 UTC it is still AHEAD (read as UTC it would look 3 hours past).
    expect(relationOf('2026-12-05T12:00', HOUSTON, new Date('2026-12-05T15:00:00Z')).relation).toBe('future');
  });
  it('with no zone, only a verdict that holds in every zone on earth is given; the rest is unconfirmed, never guessed', () => {
    const now = new Date('2026-12-05T08:00:00Z');
    expect(relationOf('2026-12-10T12:00', null, now).relation).toBe('future'); // days away: ahead in every zone
    expect(relationOf('2026-12-01T12:00', null, now).relation).toBe('past');
    expect(relationOf('2026-12-05T12:00', null, now)).toEqual({ relation: 'unconfirmed', utc: null }); // within a day: depends on the zone
    expect(relationOf('2026-12-05T06:00', null, now).relation).toBe('unconfirmed');
  });
  it('the booking confirmation’s own note on how to read its times', () => {
    expect(readTimeNote('all times local at port of loading')).toEqual({ kind: 'local' });
    expect(readTimeNote('Times are GMT+8')).toEqual({ kind: 'offset', offsetMinutes: 480 });
    expect(readTimeNote('UTC-6')).toEqual({ kind: 'offset', offsetMinutes: -360 });
    expect(readTimeNote('UTC+5:30')).toEqual({ kind: 'offset', offsetMinutes: 330 });
    expect(readTimeNote('Beijing time')).toEqual({ kind: 'other' }); // a basis we do not interpret: not converted
    expect(readTimeNote(null)).toEqual({ kind: 'none' });
  });
});

describe('late changes: what a change touches depends on how far the job has gone', () => {
  const cut = (o: Partial<{ si: string; vgm: string; cargo: string }> = {}, source: 'booking confirmation' | 'entered by hand' | 'none' = 'entered by hand') => ({ si: null, vgm: null, cargo: null, source, note: null, ...o });
  const QATAR = { iana: 'Asia/Qatar', offsetMinutes: null, label: 'Asia/Qatar', source: 'port' as const };
  const facts = (o: Partial<Facts> = {}): Facts => ({ cutoffs: cut({ si: '2026-12-10T12:00', vgm: '2026-12-10T18:00', cargo: '2026-12-11T10:00' }), zone: QATAR, zoneNote: null, blIssued: false, draftBl: false, vgmOnFile: false, declarationFiled: false, docs: [], blNo: null, bookingNo: null, ...o });
  const NOW = new Date('2026-12-05T08:00:00Z');

  it('the level follows the data: cut-offs, the B/L, the declaration (the furthest certain level wins)', () => {
    expect(levelFrom(facts(), NOW).level).toBe('before_si');
    expect(levelFrom(facts(), new Date('2026-12-10T10:00:00Z')).level).toBe('after_cutoff'); // 12:00 in Qatar (UTC+3) is 09:00 UTC: passed
    expect(levelFrom(facts(), new Date('2026-12-10T08:00:00Z')).level).toBe('before_si'); // 08:00 UTC is 11:00 in Qatar: still ahead
    expect(levelFrom(facts({ cutoffs: cut({ si: '2026-12-20T12:00', vgm: '2026-12-05T07:00' }) }), NOW)).toMatchObject({ level: 'after_cutoff', why: [expect.stringMatching(/vgm cut-off has passed/)] });
    expect(levelFrom(facts({ blIssued: true }), NOW).level).toBe('bl_issued');
    expect(levelFrom(facts({ blIssued: true, declarationFiled: true }), NOW).level).toBe('declaration_filed');
    expect(levelFrom(facts({ vgmOnFile: true, draftBl: true }), NOW).why).toEqual(['a VGM declaration is already on file', 'a draft B/L is already on file']);
  });
  it('the same cut-off wording gives a different level in a different zone', () => {
    const at = new Date('2026-12-05T08:00:00Z');
    const f = (zone: Facts['zone']) => facts({ cutoffs: cut({ si: '2026-12-05T12:00' }), zone });
    expect(levelFrom(f({ iana: 'Asia/Shanghai', offsetMinutes: null, label: '', source: 'port' }), at).level).toBe('after_cutoff'); // 12:00 Shanghai = 04:00Z: gone
    expect(levelFrom(f({ iana: 'America/Chicago', offsetMinutes: null, label: '', source: 'port' }), at).level).toBe('before_si'); // 12:00 Houston = 18:00Z: ahead
  });
  it('NOT ENOUGH DATA IS UNKNOWN, never the cheapest case', () => {
    const none = levelFrom(facts({ cutoffs: cut({}, 'none') }), NOW);
    expect(none.level).toBe('unknown');
    expect(none.why[0]).toMatch(/no cut-off is recorded/);
    expect(levelFrom(facts({ zone: null, zoneNote: 'the time zone of Houston is not known, so its cut-off times cannot be placed', cutoffs: cut({ si: '2026-12-05T12:00' }) }), NOW)).toMatchObject({ level: 'unknown', placed: [expect.objectContaining({ relation: 'unconfirmed', utc: null })] });
    expect(levelFrom(facts({ cutoffs: cut({ vgm: '2026-12-20T10:00' }) }), NOW).why[0]).toMatch(/shipping-instruction cut-off is not recorded/); // later cut-offs do not prove we are before the SI one
    // A cut-off far enough away to be ahead in every zone is still certain without a zone.
    expect(levelFrom(facts({ zone: null, cutoffs: cut({ si: '2026-12-20T12:00' }) }), NOW).level).toBe('before_si');
    // What IS known still wins over the missing rest.
    expect(levelFrom(facts({ cutoffs: cut({}, 'none'), blIssued: true }), NOW).level).toBe('bl_issued');
    expect(levelFrom(facts({ cutoffs: cut({}, 'none'), declarationFiled: true }), NOW).level).toBe('declaration_filed');
  });
  it('each level says what it costs, from nothing to a customs penalty; unknown says to assume the dearest', () => {
    expect(LEVELS.before_si).toMatchObject({ cost: 'No cost' });
    expect(LEVELS.after_cutoff).toMatchObject({ consequence: expect.stringMatching(/miss the vessel.*carrier’s agreement/), cost: expect.stringMatching(/late fee/) });
    expect(LEVELS.bl_issued).toMatchObject({ consequence: expect.stringMatching(/B\/L has to be amended.*manifest/), cost: expect.stringMatching(/fee/) });
    expect(LEVELS.declaration_filed).toMatchObject({ consequence: expect.stringMatching(/amended with customs/), cost: expect.stringMatching(/penalty/) });
    expect(LEVELS.unknown).toMatchObject({ consequence: expect.stringMatching(/most expensive case until the carrier confirms/), rank: 4 });
  });
  it('the next cut-off is the earliest one still ahead, placed in time; passed and unconfirmed ones are reported apart', () => {
    const placed = (c: ReturnType<typeof cut>, zone = QATAR, now = NOW) => placeCutoffs(c, zone, now);
    const c = cut({ si: '2026-12-10T12:00', vgm: '2026-12-09T18:00', cargo: '2026-12-11T10:00' });
    expect(cutoffStatus(placed(c)).next).toMatchObject({ key: 'vgm', utc: '2026-12-09T15:00:00.000Z' });
    expect(cutoffStatus(placed(c, QATAR, new Date('2026-12-10T00:00:00Z'))).next).toMatchObject({ key: 'si' });
    expect(cutoffStatus(placed(c, QATAR, new Date('2026-12-20T00:00:00Z'))).next).toBeNull();
    expect(cutoffStatus(placed(cut({}, 'none'))).next).toBeNull();
    const mixed = cutoffStatus(placeCutoffs(cut({ si: '2026-12-05T12:00' }), null, NOW));
    expect(mixed.unconfirmed).toHaveLength(1);
    expect(mixed.next).toBeNull();
  });
  it('the documents touched depend on the field and the level, with what to do to each', () => {
    const docs = (fields: string[], level: Parameters<typeof affectedDocuments>[1], on: string[] = []) => Object.fromEntries(affectedDocuments(fields, level, on).map((d) => [d.type, d.action]));
    expect(docs(['consignee_name'], 'before_si', ['shipping_instruction'])).toMatchObject({ shipping_instruction: 'Update it', final_bill_of_lading: 'Issue with the new details', customs_declaration: 'Prepare with the new details' });
    expect(docs(['consignee_name'], 'after_cutoff', ['shipping_instruction']).shipping_instruction).toBe('Needs the carrier’s agreement');
    expect(docs(['consignee_name'], 'bl_issued', ['final_bill_of_lading'])).toMatchObject({ final_bill_of_lading: 'Amend the B/L with the carrier (usually a fee)', manifest: 'The carrier corrects the manifest' });
    expect(docs(['weight_kg'], 'declaration_filed', ['customs_declaration']).customs_declaration).toBe('Amend the declaration with customs');
    expect(Object.keys(docs(['vgm_kg'], 'after_cutoff'))).toEqual(['shipping_instruction', 'vgm_declaration', 'final_bill_of_lading']);
    expect(Object.keys(docs(['ready_date'], 'before_si'))).toEqual(['booking_confirmation']);
    expect(affectedDocuments(['consignee_name'], 'bl_issued', []).find((d) => d.type === 'manifest')!.label).toBe('Cargo manifest');
  });
  it('when the level is unknown no document is told it is "cheap to update": it says to confirm how far it has gone', () => {
    const d = affectedDocuments(['consignee_name'], 'unknown', ['final_bill_of_lading']);
    expect(d.find((x) => x.type === 'final_bill_of_lading')!.action).toBe('Amend or re-issue (confirm with the carrier how far it has gone)');
    expect(d.find((x) => x.type === 'customs_declaration')!.action).toBe('Check whether it has been issued');
  });
});

describe('routing a late change to the people who hold the job', () => {
  it('detects broadly: any change request counts, whatever the field; thanks and questions do not', () => {
    for (const t of ['Please change the HS code to 8708.30', 'The marks on the B/L are wrong', 'We need to correct the package count', 'Switch freight to collect', 'Please add the notify party', 'Can you re-route to Jebel Ali?', 'Hold the shipment', 'The description should read "brake pads"', 'نريد تعديل البوليصة'])
      expect(looksLikeLateChange(t), t).toBe(true);
    for (const t of ['Thanks, noted.', 'Where is my container?', 'Good morning', 'See you on Sunday'])
      expect(looksLikeLateChange(t), t).toBe(false);
  });
  it('the customer’s words are kept for the department, cut to a readable length', () => {
    expect(excerptOf('  hello  ')).toBe('hello');
    expect(excerptOf('x'.repeat(5000))).toHaveLength(2001);
  });
  const NOW = new Date('2026-12-05T08:00:00Z');
  const mins = (m: number) => new Date(NOW.getTime() - m * 60_000);
  const step = (o: Partial<Parameters<typeof dueStep>[0]> & { ageMin?: number }) => dueStep({ escalation: 0, createdAt: mins(o.ageMin ?? 0), level: 'before_si', nextCutoffAt: null, unplaced: false, ...o }, NOW);
  it('escalates in steps, each once: reminder, then the Owners and Managers, then again if a cut-off passes', () => {
    expect(step({ ageMin: 5 })).toBe(0);
    expect(step({ ageMin: 31 })).toBe(1);
    expect(step({ ageMin: 31, escalation: 1 })).toBe(0); // already reminded
    expect(step({ ageMin: 121, escalation: 1 })).toBe(2);
    expect(step({ ageMin: 500, escalation: 2 })).toBe(0); // already escalated
  });
  it('a near cut-off, an unknown level or an unplaced cut-off escalates sooner', () => {
    expect(step({ ageMin: 10, nextCutoffAt: new Date(NOW.getTime() + 6 * 3_600_000) })).toBe(2); // the cut-off is within 12 hours
    expect(step({ ageMin: 10, nextCutoffAt: new Date(NOW.getTime() + 48 * 3_600_000) })).toBe(0); // days away: not yet
    expect(step({ ageMin: 61, level: 'unknown' })).toBe(2);
    expect(step({ ageMin: 61, unplaced: true })).toBe(2);
    expect(step({ ageMin: 61, level: 'before_si' })).toBe(1); // a known, comfortable level waits for the longer limit
  });
  it('a cut-off that passes with nobody on it is the last step', () => {
    expect(step({ ageMin: 90, nextCutoffAt: new Date(NOW.getTime() - 60_000), escalation: 2 })).toBe(3);
    expect(step({ ageMin: 90, nextCutoffAt: new Date(NOW.getTime() - 60_000), escalation: 3 })).toBe(0); // told already
  });
});

describe('what a late change is about: the parties on the documents and the VGM', () => {
  const read = (body: string) => heuristicEnquiry(mail('Re', body), ctx)?.extra;
  it('reads a consignee, notify party, shipper and VGM change in plain words', () => {
    // These are read as the details of a change (the "fields" reader), not as an enquiry.
    const ex = async (body: string) => (await readFields(mail('RE: JOB-2026-0007', body), ctx))?.extra;
    return Promise.all([
      ex('The consignee on the bill of lading must be changed to Gulf Home Trading WLL.').then((e) => expect(e).toEqual({ consignee_name: 'Gulf Home Trading WLL' })),
      ex('Please change the notify party to Al Noor Logistics, thanks.').then((e) => expect(e).toEqual({ notify_party: 'Al Noor Logistics' })),
      ex('The shipper should be Busan Parts Co Ltd.').then((e) => expect(e).toEqual({ shipper_name: 'Busan Parts Co Ltd' })),
      ex('Our VGM is 4,200 kg, please update.').then((e) => expect(e).toEqual({ vgm_kg: 4200 })),
      ex('VGM is 4.2 tonnes').then((e) => expect(e).toEqual({ vgm_kg: 4200 })),
    ]);
  });
  it('nothing is read into a mail that names none', () => {
    expect(read('Thanks, see you.')).toBeUndefined();
  });
});
