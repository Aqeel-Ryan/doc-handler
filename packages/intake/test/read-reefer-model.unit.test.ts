import { describe, expect, it } from 'vitest';
import { groundModel, modelContainerType, readEnquiry, readEnquiryRules } from '../src/read/enquiry.ts';
import { FakeReader, TODAY, ctx, modelAnswer } from './fixtures/ports.ts';

/**
 * Round 7.3 (decision 72): a reefer, open top or flat rack named in a mail is read right by the MODEL path as well as by the rules. The model's container_type is a phrase it may write in the customer's words
 * ("40ft reefer", "reefer 40ft", "20 flat rack"); modelContainerType makes it a code, and groundModel keeps it only when the mail itself names that type. A fake reader gives answers shaped like the recorded ones
 * (fixtures/llm-cassettes/enquiry-*: container_type "40RF", "40ft reefer", "reefer 40ft", "40 reefer"); no model is called.
 */
const mailOf = (body: string) => ({ from: 'buyer@argus.example', fromName: 'Buyer', subject: 'Rate request', body });
const CASES: Array<{ kind: string; type: string; model: string; body: string }> = [
  { kind: 'reefer', type: '40RF', model: '40RF', body: 'Please quote 1 x 40RF from Shanghai to Jebel Ali. Cargo: frozen chicken at -18 C.' },
  { kind: 'reefer', type: '40RF', model: '40ft reefer', body: 'Please quote one 40ft reefer from Shanghai to Jebel Ali for frozen chicken at -18 C.' },
  { kind: 'reefer', type: '40RF', model: 'reefer 40ft', body: 'Please quote a reefer 40ft from Shanghai to Jebel Ali for chilled fruit, keep at 4 C.' },
  { kind: 'flat rack', type: '40FR', model: '40FR', body: 'Please quote 1 x 40FR from Busan to Hamad port. Cargo: steel beams.' },
  { kind: 'flat rack', type: '20FR', model: '20 flat rack', body: 'Please quote one 20 flat rack from Busan to Hamad port for a generator.' },
  { kind: 'flat rack', type: '40FR', model: 'flat rack 40', body: 'Please quote a flat rack 40ft from Busan to Hamad port, cargo: a boat hull.' },
  { kind: 'open top', type: '20OT', model: '20OT', body: 'Please quote 1 x 20OT from Hamburg to Jeddah. Cargo: machinery.' },
  { kind: 'open top', type: '40OT', model: '40ft open top', body: 'Please quote one 40ft open top from Hamburg to Jeddah for a pressure vessel.' },
  { kind: 'open top', type: '20OT', model: 'open top 20', body: 'Please quote an open top 20 from Hamburg to Jeddah, cargo: tall machinery.' },
];

describe('the model path keeps a reefer, flat rack or open top named in the mail (decision 72)', () => {
  for (const c of CASES) {
    it(`${c.kind}: the model's "${c.model}" is kept as ${c.type}`, () => {
      const out = groundModel(modelAnswer({ container_type: c.model }) as never, c.body, TODAY);
      expect(out.containerType).toBe(c.type);
    });
  }
  it('through readEnquiry, where the rules do not read a count: the model fills the type and the lane keeps it', async () => {
    for (const c of CASES) {
      const reader = new FakeReader(modelAnswer({ mode: 'FCL', origin: c.body.match(/from (\w+)/)![1], container_type: c.model }));
      const r = await readEnquiry(mailOf(c.body.replace(/\b(?:1 x |one |a |an )/i, '')), { ...ctx(), reader });
      expect(r.status, c.body).toBe('read');
      if (r.status === 'read') expect(r.read.equipment.container_type, c.body).toBe(c.type);
    }
  });
  it('a type the mail does not name is dropped, and a 45 foot reefer, open top or flat rack is never made', () => {
    expect(groundModel(modelAnswer({ container_type: '40RF' }) as never, 'Please quote 2 x 40HC from Shanghai to Jebel Ali.', TODAY).containerType).toBeUndefined();
    expect(groundModel(modelAnswer({ container_type: '20 open top' }) as never, 'Please quote 2 x 20GP from Hamburg to Jeddah.', TODAY).containerType).toBeUndefined();
    expect(groundModel(modelAnswer({ container_type: '45ft reefer' }) as never, 'Please quote 1 x 45 reefer from Shanghai to Jebel Ali.', TODAY).containerType).toBeUndefined();
    expect(modelContainerType('40ft high cube')).toBe('40HC');
    expect(modelContainerType('40')).toBeNull();
    expect(modelContainerType('reefer')).toBeNull();
  });
  it('a reefer container named in the mail marks the request as a reefer when no temperature check is open; with the word "reefer" and no figure the check is open and the mark waits for the person', async () => {
    const body = 'Please quote 2 x 40RF from Shanghai to Jebel Ali. Cargo: ice cream.';
    const rules = readEnquiryRules(mailOf(body), ctx());
    expect(rules?.equipment.container_type).toBe('40RF');
    expect(rules?.cargo.reefer).toBe(true);
    const r = await readEnquiry(mailOf('Please quote 2 containers from Shanghai to Jebel Ali. Cargo: ice cream, a 40 foot reefer.'), { ...ctx(), reader: new FakeReader(modelAnswer({ mode: 'FCL', origin: 'Shanghai', destination: 'Jebel Ali', container_type: '40ft reefer', container_count: 2 })) });
    expect(r.status).toBe('read');
    if (r.status === 'read') { expect(r.read.equipment).toMatchObject({ container_type: '40RF', count: 2 }); expect(r.read.flags.some((f) => f.kind === 'check_reefer')).toBe(true); expect(r.read.cargo.reefer).toBe(false); }   // the word "reefer" with no figure: the person gives the temperature (round 5.0); the mark waits for it
    const dry = readEnquiryRules(mailOf('Please quote 2 x 40HC from Shanghai to Jebel Ali. Cargo: furniture.'), ctx());
    expect(dry?.cargo.reefer).toBe(false);
  });
  it('a flat rack or open top does not make a reefer', () => {
    expect(readEnquiryRules(mailOf('Please quote 1 x 40FR from Busan to Hamad port. Cargo: steel beams.'), ctx())?.cargo.reefer).toBe(false);
    expect(readEnquiryRules(mailOf('Please quote 1 x 20OT from Hamburg to Jeddah. Cargo: machinery.'), ctx())?.cargo.reefer).toBe(false);
  });
});
