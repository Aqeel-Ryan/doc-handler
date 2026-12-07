import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { followStep, isStep, NARROW, openable, paneHref, paneLink, railState, railSteps, STEPS, STEP_WORDS, stepFromState, TAG_WORDS, tagWords, widen, type WidenEvent, type Widening } from '../lib/pane';
import { translate } from '../lib/tr';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p: string) => fs.readFileSync(path.join(web, p), 'utf8');
const ID = '0b6b7300-0000-4000-8000-000000000001';

describe('the step rail (decision 60): done, current, later', () => {
  it('shows the six working steps; the won steps once won; Closed only when closed', () => {
    expect(railSteps('check_request')).toEqual(['check_request', 'ask_partners', 'compare', 'price_quotation', 'send_quotation', 'after_send']);
    expect(railSteps('won_booking')).toEqual([...railSteps('check_request'), 'won_protection', 'won_booking', 'won_handover']);
    expect(railSteps('closed', true)).toEqual([...railSteps('check_request'), 'won_protection', 'won_booking', 'won_handover', 'closed']);
    expect(railSteps('closed')).toEqual([...railSteps('check_request'), 'closed']);
  });
  it('marks the steps before the next one done, the next one current, the rest later; only done and current open', () => {
    const r = railState('compare', 'compare');
    expect(r.map((s) => s.mark)).toEqual(['done', 'done', 'current', 'later', 'later', 'later']);
    expect(r.filter((s) => s.canOpen).map((s) => s.key)).toEqual(['check_request', 'ask_partners', 'compare']);
    expect(r.filter((s) => s.viewed).map((s) => s.key)).toEqual(['compare']);
    expect(railState('compare', 'check_request').find((s) => s.viewed)?.key).toBe('check_request');
    expect(railState('check_request', 'check_request')[0]!.mark).toBe('current');
  });
  it('a later (or unknown) step asked for shows the current one; an earlier one is shown', () => {
    expect(openable('ask_partners', 'compare')).toBe('ask_partners');
    expect(openable('send_quotation', 'compare')).toBe('compare');
    expect(openable('send_quotation', null)).toBe('send_quotation');
    expect(openable('after_send', 'won_booking')).toBe('after_send');
    expect(openable('won_handover', 'won_protection', true)).toBe('won_protection');
  });
  it('follows the work from the current step; stays on an earlier one the person opened, unless the work went back past it', () => {
    expect(followStep('check_request', 'check_request', 'ask_partners')).toBe('ask_partners');
    expect(followStep('check_request', 'compare', 'price_quotation')).toBe('check_request');
    // a revision (decision 53) takes the work back to compare: someone looking at "send the quotation" sees compare
    expect(followStep('send_quotation', 'after_send', 'compare')).toBe('compare');
  });
  it('every step and every tag has words (the Arabic is checked by the parity test)', () => {
    for (const s of STEPS) expect(STEP_WORDS[s]).toBeTruthy();
    expect(isStep('compare')).toBe(true);
    expect(isStep('price')).toBe(false);
    expect(translate(tagWords('waiting_partners')!, 'en', { replied: 2, asked: 3 })).toBe('Waiting on partners, 2 of 3 replied');
    expect(tagWords('nonsense')).toBeNull();
    for (const k of ['needs_check', 'needs_compare', 'waiting_customer', 'waiting_colleague', 'won']) expect(TAG_WORDS[k]).toBeTruthy();
  });
  it('without the server\'s work (an older API), the step comes from the RFQ\'s state', () => {
    expect(stepFromState({ status: 'open', stage: 'new' })).toBe('check_request');
    expect(stepFromState({ status: 'open', stage: 'sourcing' })).toBe('ask_partners');
    expect(stepFromState({ status: 'open', stage: 'compare' })).toBe('compare');
    expect(stepFromState({ status: 'open', stage: 'quote' })).toBe('price_quotation');
    expect(stepFromState({ status: 'open', stage: 'awaiting' })).toBe('after_send');
    expect(stepFromState({ status: 'won', stage: 'awaiting' })).toBe('won_booking');
    expect(stepFromState({ status: 'lost', stage: 'awaiting' })).toBe('closed');
  });
});

describe('widening over the reading area (decision 60)', () => {
  const run = (...es: WidenEvent[]): Widening => es.reduce(widen, NARROW);
  it('widens by itself for compare, and narrows again on another step', () => {
    expect(run({ type: 'show', step: 'compare' }).wide).toBe(true);
    expect(run({ type: 'show', step: 'compare' }, { type: 'show', step: 'price_quotation' }).wide).toBe(false);
    expect(run({ type: 'show', step: 'check_request' }).wide).toBe(false);
  });
  it('widens for reading a draft, and by its button', () => {
    expect(run({ type: 'show', step: 'ask_partners' }, { type: 'read' })).toMatchObject({ wide: true, why: 'reading' });
    expect(run({ type: 'widen' }).wide).toBe(true);
  });
  it('the shrink button and Esc make it narrow; compare does not widen again by itself until another step was shown', () => {
    const shrunk = run({ type: 'show', step: 'compare' }, { type: 'shrink' });
    expect(shrunk.wide).toBe(false);
    expect(widen(shrunk, { type: 'show', step: 'compare' }).wide).toBe(false);
    expect(run({ type: 'show', step: 'compare' }, { type: 'shrink' }, { type: 'show', step: 'check_request' }, { type: 'show', step: 'compare' }).wide).toBe(true);
    expect(run({ type: 'show', step: 'compare' }, { type: 'escape' }).wide).toBe(false);
    expect(run({ type: 'escape' })).toEqual(NARROW);
  });
});

describe('links to RFQ work go to the pane, on the mail screen (decision 60)', () => {
  it('builds /inbox?rfq=…&step=…', () => {
    expect(paneHref(ID)).toBe(`/inbox?rfq=${ID}`);
    expect(paneHref(ID, 'compare')).toBe(`/inbox?rfq=${ID}&step=compare`);
  });
  it('turns the old work addresses (check, price, drafts and partner anchors) into the pane\'s; the bare RFQ address stays the read-only page, and a manager keeps it', () => {
    expect(paneLink(`/rfqs/${ID}`)).toBe(`/rfqs/${ID}`);   // a bare address is the read-only details page (the server gives a coordinator the pane's own address; a manager keeps this one)
    expect(paneLink(`/rfqs/${ID}/check`)).toBe(`/inbox?rfq=${ID}&step=check_request`);
    expect(paneLink(`/rfqs/${ID}/price`)).toBe(`/inbox?rfq=${ID}&step=compare`);
    expect(paneLink(`/rfqs/${ID}#drafts-h`)).toBe(`/inbox?rfq=${ID}&step=ask_partners`);
    expect(paneLink(`/rfqs/${ID}#src-h`)).toBe(`/inbox?rfq=${ID}&step=ask_partners`);
    expect(paneLink('/partners')).toBe('/partners');
    expect(paneLink(`/rfqs/${ID}/price`, false)).toBe(`/rfqs/${ID}`);
  });
  it('no web link points at the removed pages or the board any more', () => {
    expect(fs.existsSync(path.join(web, 'app/(app)/rfqs/[id]/check'))).toBe(false);
    expect(fs.existsSync(path.join(web, 'app/(app)/rfqs/[id]/price'))).toBe(false);
    const files: string[] = [];
    (function walk(d: string) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (['node_modules', '.next', 'test'].includes(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name)) files.push(p);
      }
    })(web);
    // a page link, not an API call (/rfqs/:id/check-request is a server route; the RFQ list is still read for the rail's badge); lib/pane.ts is where the old addresses are turned into the pane's
    const bad = files.filter((f) => !f.endsWith(path.join('lib', 'pane.ts')) && /\/rfqs\/\$\{[^}]+\}\/(check|price)(?![\w-])|#drafts-h|#src-h|href=["{`']*\/rfqs\?scope=/.test(fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
    expect(bad.map((f) => path.relative(web, f))).toEqual([]);
  });
  it('no step component of the pane navigates (no router.push in them), and they refresh through the pane', () => {
    for (const f of ['components/features/rfqs/CheckRequest.tsx', 'components/features/sourcing/Sourcing.tsx', 'components/features/compare/ReviewPrice.tsx', 'components/features/quotation/Quotation.tsx',
      'components/features/booking/BookingCard.tsx', 'components/features/outcome/Outcome.tsx', 'components/features/answers/CustomerAnswer.tsx', 'components/features/colleague/ColleaguePanel.tsx']) {
      const s = src(f);
      expect(s, f).not.toMatch(/router\.(push|replace)\(/);
      expect(s, f).toContain("from '@/components/features/inbox/pane/refresh'");
    }
  });
});
