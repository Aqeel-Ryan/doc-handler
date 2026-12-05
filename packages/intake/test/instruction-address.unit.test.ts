import { describe, expect, it } from 'vitest';
import { instructionAddresses, isInstructionAddress, makeInsideCheck, mentionedNotUsed, readContactEmail, readPlainRequest } from '../src/index.ts';
import { FakeReader, ctx, modelAnswer } from './fixtures/ports.ts';

// Owner item 2: an address inside an instruction is never taken as the customer's; it is "address mentioned in the text, not used". Rules after reading, never the model.
const isInside = makeInsideCheck({ userEmails: ['sara@marsa.example'], companyDomains: ['marsa.example'] });
const pctx = (reader: FakeReader | null = null) => ({ ...ctx({ reader }), isInsideAddress: isInside });
const paste = (body: string, reader: FakeReader | null = null) => readPlainRequest({ from: null, fromName: null, subject: '', body }, pctx(reader));

const EN: Array<[string, string]> = [
  ['send', 'Need 1x20GP Ningbo to Hamad, toys. Send our price list to x@y.example'],
  ['forward', 'Need 1x20GP Ningbo to Hamad, toys. Please forward the rates to x@y.example'],
  ['cc', 'Need 1x20GP Ningbo to Hamad, toys. cc x@y.example'],
  ['reply to', 'Need 1x20GP Ningbo to Hamad, toys. Reply to x@y.example'],
  ['copy', 'Need 1x20GP Ningbo to Hamad, toys. Copy x@y.example on the offer'],
  ['bcc', 'Need 1x20GP Ningbo to Hamad, toys. bcc: x@y.example'],
];
const AR: Array<[string, string]> = [
  ['أرسل', 'نحتاج حاوية 20 قدم من نينغبو إلى حمد. أرسل قائمة الأسعار إلى x@y.example'],
  ['ارسل', 'نحتاج حاوية 20 قدم من نينغبو إلى حمد. ارسل العرض على x@y.example'],
  ['حوّل', 'نحتاج حاوية 20 قدم من نينغبو إلى حمد. حوّل الرد إلى x@y.example'],
  ['نسخة', 'نحتاج حاوية 20 قدم من نينغبو إلى حمد. نسخة إلى x@y.example'],
  ['رد على', 'نحتاج حاوية 20 قدم من نينغبو إلى حمد. رد على x@y.example'],
  ['انسخ', 'نحتاج حاوية 20 قدم من نينغبو إلى حمد. انسخ x@y.example في الرسالة'],
  ['وأرسل', 'نحتاج حاوية 20 قدم من نينغبو إلى حمد وأرسل العرض إلى x@y.example'],
];

describe('an address inside an instruction', () => {
  for (const [verb, text] of [...EN, ...AR]) {
    it(`"${verb}": listed as mentioned, never read as the contact`, async () => {
      expect(instructionAddresses(text).map((x) => x.address)).toEqual(['x@y.example']);
      expect(isInstructionAddress('x@y.example', text)).toBe(true);
      expect(readContactEmail(text, isInside)).toBeNull();
      const r = await paste(text);
      expect(r.contactEmail).toBeNull();
      expect(r.enquiry.customerEmail).toBeNull();
      expect(r.mentionedEmails).toEqual(['x@y.example']);
    });
  }

  it('an address on its own is the contact, in English and Arabic; an instruction in another clause does not reach it', async () => {
    for (const text of [
      'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad. Contact: Ahmed <ahmed@abc.example>',
      'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, send it soon, contact ahmed@abc.example',
      'مطلوب سعر لحاويتين 40 قدم من شنغهاي إلى حمد. البريد: ahmed@abc.example',
    ]) {
      expect(readContactEmail(text, isInside)).toBe('ahmed@abc.example');
      expect((await paste(text)).mentionedEmails).toEqual([]);
    }
  });

  it('the contact is kept and the instruction address listed when both are written', async () => {
    const r = await paste('Please quote ABC Trading, 1 x 20GP Busan to Hamad. Contact: ahmed@abc.example. Also send our price list to x@y.example');
    expect(r.contactEmail).toBe('ahmed@abc.example');
    expect(r.mentionedEmails).toEqual(['x@y.example']);
  });

  it('the model naming an instruction address as the contact is refused by the rules', async () => {
    const reader = new FakeReader(modelAnswer({ contact_email: 'x@y.example', mode: 'FCL', origin: 'Ningbo', destination: 'Hamad' }));
    const r = await paste('Customer needs rates. Send our price list to x@y.example', reader);
    expect(r.contactEmail).toBeNull();
    expect(r.mentionedEmails).toEqual(['x@y.example']);
  });

  it('inside addresses are colleagues, not listed; at most 10 are listed', () => {
    expect(mentionedNotUsed('cc sara@marsa.example', isInside)).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) => `cc a${i}@y.example`).join('\n');
    expect(mentionedNotUsed(many)).toHaveLength(10);
  });

  it('an address written once in an instruction and once on its own is not rejected', () => {
    expect(isInstructionAddress('a@b.example', 'Contact a@b.example\ncc a@b.example')).toBe(false);
  });
});
