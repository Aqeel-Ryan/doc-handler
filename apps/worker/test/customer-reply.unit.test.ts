import { describe, expect, it } from 'vitest';
import type { LinkedMailHook } from '@spot/intake/service';
import { combineLinkedMail } from '../src/customer-reply.ts';

const args = [{}, {}, { id: 'r', reference: 'RFQ-1', assignee_id: null }] as unknown as Parameters<LinkedMailHook>;
describe('combineLinkedMail', () => {
  it('runs the hooks in order and keeps the first answer; later hooks do not run', async () => {
    const seen: string[] = [];
    const h = (name: string, out: { reason: string; intent: string } | null): LinkedMailHook => async () => { seen.push(name); return out; };
    const r = await combineLinkedMail(h('partner', null), h('customer', { reason: 'c', intent: 'customer_accept' }), h('third', { reason: 't', intent: 't' }))(...args);
    expect(r?.intent).toBe('customer_accept'); expect(seen).toEqual(['partner', 'customer']);
    seen.length = 0;
    expect((await combineLinkedMail(h('partner', { reason: 'p', intent: 'partner_reply' }), h('customer', null))(...args))?.intent).toBe('partner_reply');
    expect(seen).toEqual(['partner']);
    expect(await combineLinkedMail(h('a', null), h('b', null))(...args)).toBeNull();
  });
});
