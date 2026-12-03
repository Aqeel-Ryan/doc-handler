import { describe, expect, it } from 'vitest';
import { matchCustomer, normaliseCompany, readPlainRequest, makeInsideCheck, type CustomerCandidate } from '../src/index.ts';
import { FakeReader, ctx, modelAnswer } from './fixtures/ports.ts';

const isInside = makeInsideCheck({ userEmails: ['sara@marsa.example'], companyDomains: ['marsa.example'] });
const pctx = (reader: FakeReader | null = null) => ({ ...ctx({ reader }), isInsideAddress: isInside });
const req = (body: string, reader: FakeReader | null = null) => readPlainRequest({ from: 'sara@marsa.example', fromName: 'Sara Khan', subject: 'Quote', body }, pctx(reader));
const plainAnswer = (o: Record<string, unknown> = {}) => modelAnswer(o);

describe('reading a plain request from inside', () => {
  it('the brief\'s example, by rules alone', async () => {
    const r = await req('Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed');
    expect(r).toMatchObject({ customerName: 'ABC Trading', contactName: 'Ahmed', contactEmail: null, readBy: 'rules' });
    expect(r.enquiry).toMatchObject({ mode: 'FCL', equipment: { container_type: '40HC', count: 2 }, origin: { code: 'CNSGH' }, dest: { code: 'QAHMD' } });
    expect(r.enquiry.customerEmail).toBeNull(); // the sender is the requester, never the customer
  });
  it('a contact email is read from the text; the company\'s own address is not', async () => {
    const r = await req('Please quote ABC Trading LLC, 1 x 20GP Busan to Hamad. Contact: Ahmed Saleh <ahmed@abctrading.example>, cc sara@marsa.example');
    expect(r).toMatchObject({ customerName: 'ABC Trading LLC', contactName: 'Ahmed Saleh', contactEmail: 'ahmed@abctrading.example' });
  });
  it('rules decide: the model is not asked', async () => {
    const reader = new FakeReader(plainAnswer());
    await req('Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed', reader);
    expect(reader.calls).toHaveLength(0);
  });
  it('the model fills what rules cannot, task "plain-request", and each value must appear in the mail', async () => {
    const reader = new FakeReader(plainAnswer({
      customer_name: 'Delta Foods', contact_name: 'Mariam Odeh', contact_email: 'mariam@deltafoods.example', mode: 'FCL', origin: 'Santos', destination: 'Hamad', container_type: '40HC', container_count: 3, incoterm: 'CIF', goods: 'frozen chicken',
    }));
    const r = await req('Customer Delta Foods needs rates, 3 x 40HC, Santos to Hamad, CIF. Mariam Odeh (mariam@deltafoods.example) is the contact. Goods: frozen chicken', reader);
    expect(reader.calls[0]!.name).toBe('plain-request');
    expect(r).toMatchObject({ customerName: 'Delta Foods', contactName: 'Mariam Odeh', contactEmail: 'mariam@deltafoods.example', readBy: expect.stringContaining('model') });
    expect(r.enquiry.cargo).toMatchObject({ incoterm: 'CIF', goods: 'frozen chicken' });
  });
  it('a model value that is not in the mail stays blank; an email is never invented', async () => {
    const reader = new FakeReader(plainAnswer({ customer_name: 'Omega Ltd', contact_name: 'Karim Nour', contact_email: 'karim@omega.example', origin: 'Rotterdam', incoterm: 'DDP', container_count: 9 }));
    const r = await req('Please quote for our client, 2 pallets to Dubai urgently', reader);
    expect(r.customerName).toBeNull();
    expect(r.contactName).toBeNull();
    expect(r.contactEmail).toBeNull();
    expect(r.enquiry.origin.status).toBe('empty');
    expect(r.enquiry.cargo.incoterm).toBeNull();
    expect(r.enquiry.equipment).toEqual({});
  });
  it('an address the model returns for the company\'s own staff is refused even when it is in the text', async () => {
    const reader = new FakeReader(plainAnswer({ contact_email: 'sara@marsa.example' }));
    const r = await req('Please quote for our client, 2 pallets to Dubai. Talk to sara@marsa.example', reader);
    expect(r.contactEmail).toBeNull();
  });
  it('a failed model call leaves the rules\' reading and says so', async () => {
    const reader = new FakeReader('fail');
    const r = await req('Please quote Delta Foods 2 pallets to Dubai', reader);
    expect(reader.failures).toBe(1);
    expect(r.modelFailed).toBe(true);
  });
});

const cust = (id: string, name: string, contacts: Array<[string, string, string | null]> = []): CustomerCandidate => ({ id, name, contacts: contacts.map(([cid, n, e]) => ({ id: cid, name: n, email: e })) });
const known: CustomerCandidate[] = [
  cust('c-abc', 'A.B.C. Trading W.L.L.', [['k1', 'Ahmed Saleh', 'ahmed@abctrading.example'], ['k2', 'Noor', null]]),
  cust('c-xyz', 'XYZ Logistics Co', [['k3', 'Sami', 'sami@xyz.example']]),
  cust('c-delta1', 'Delta Foods LLC'), cust('c-delta2', 'Delta Foods Ltd'),
];

describe('matching the customer', () => {
  it('an existing customer, by normalised name (suffixes, case and punctuation ignored)', () => {
    expect(matchCustomer({ name: 'abc trading' }, known)).toEqual({ status: 'one', customerId: 'c-abc' });
    expect(matchCustomer({ name: 'ABC Trading LLC', contactName: 'ahmed saleh' }, known)).toEqual({ status: 'one', customerId: 'c-abc', contactId: 'k1' });
    expect(normaliseCompany('A.B.C. Trading W.L.L.')).toBe(normaliseCompany('ABC trading'));
  });
  it('an existing customer, by the contact\'s email', () => {
    expect(matchCustomer({ name: null, contactEmail: 'Sami@XYZ.example' }, known)).toEqual({ status: 'one', customerId: 'c-xyz', contactId: 'k3' });
  });
  it('a new company WITH an email creates it', () => {
    expect(matchCustomer({ name: 'Omega Shipping', contactEmail: 'k@omega.example', contactName: 'Karim' }, known)).toEqual({ status: 'new', create: { name: 'Omega Shipping', email: 'k@omega.example', contactName: 'Karim' } });
  });
  it('a new name with no email is held', () => {
    expect(matchCustomer({ name: 'Omega Shipping', contactName: 'Karim' }, known)).toEqual({ status: 'hold', reason: 'no_email', candidates: [] });
    expect(matchCustomer({ name: null }, known)).toMatchObject({ status: 'hold', reason: 'no_email' });
  });
  it('an email with no company name and no match is held (a name is not invented)', () => {
    expect(matchCustomer({ name: null, contactEmail: 'k@omega.example' }, known)).toMatchObject({ status: 'hold', reason: 'no_name' });
  });
  it('two possible matches are held, with the candidates', () => {
    expect(matchCustomer({ name: 'Delta Foods' }, known)).toEqual({ status: 'hold', reason: 'several', candidates: ['c-delta1', 'c-delta2'] });
  });
  it('an email of one customer and a name of another is a conflict, held', () => {
    expect(matchCustomer({ name: 'XYZ Logistics', contactEmail: 'ahmed@abctrading.example' }, known)).toMatchObject({ status: 'hold', reason: 'several' });
  });
  it('different companies are never fuzzy-merged', () => {
    expect(matchCustomer({ name: 'ABC Logistics', contactEmail: 'x@abclog.example' }, known)).toMatchObject({ status: 'new' });
    expect(matchCustomer({ name: 'ABD Trading', contactEmail: 'x@abd.example' }, known)).toMatchObject({ status: 'new' });
  });
});
