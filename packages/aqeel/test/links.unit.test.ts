import { describe, expect, it } from 'vitest';
import { draftHref, rfqHref, screenHref } from '../src/service/links.ts';
import { neverAnswer, NEVER_REASONS } from '../src/index.ts';

const id = '0f6c2f4e-5b8a-4a43-9a3e-2b8f1d6c7e10';
const coordinator = { role: 'coordinator' }, ownerAlso = { role: 'owner', alsoCoordinator: true }, manager = { role: 'manager' }, owner = { role: 'owner' };

describe('Aqeel\'s links go to the new places (round 3.2, decision 60)', () => {
  it('an RFQ opens in its pane in the inbox for a person who works RFQs; a manager keeps the read-only page', () => {
    expect(rfqHref(coordinator, id)).toBe(`/inbox?rfq=${id}`);
    expect(rfqHref(ownerAlso, id, 'compare')).toBe(`/inbox?rfq=${id}&step=compare`);
    expect(rfqHref(manager, id, 'compare')).toBe(`/rfqs/${id}`);
  });
  it('a draft opens on the step where it is read and sent; an unknown kind opens the pane on its next step', () => {
    expect(draftHref(coordinator, id, 'partner_request')).toBe(`/inbox?rfq=${id}&step=ask_partners`);
    expect(draftHref(coordinator, id, 'quotation')).toBe(`/inbox?rfq=${id}&step=send_quotation`);
    expect(draftHref(coordinator, id, 'customer_questions')).toBe(`/inbox?rfq=${id}&step=check_request`);
    expect(draftHref(coordinator, id, 'colleague_question')).toBe(`/inbox?rfq=${id}`);
  });
  it('the old board is the inbox (or a manager\'s approvals page); other screens are unchanged', () => {
    expect(screenHref(coordinator, '/rfqs')).toBe('/inbox');
    expect(screenHref(manager, '/rfqs')).toBe('/');   // a manager's home is the approvals page (homeFor); Aqeel never names an approval route
    expect(screenHref(owner, '/rfqs')).toBe('/rfqs');
    expect(screenHref(coordinator, '/triage')).toBe('/inbox?filter=possible');
    expect(screenHref(coordinator, '/archive')).toBe('/archive');
  });
  it('no fixed answer sends the person to the RFQ page for work', () => {
    for (const r of NEVER_REASONS) for (const l of ['en', 'ar'] as const) expect(neverAnswer(r, l).text, r).not.toMatch(/RFQ page|صفحة طلب التسعير/);
  });
});
