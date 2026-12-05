import { describe, expect, it } from 'vitest';
import { PortResolver, type PortRow } from '@spot/kernel';
import { preAnswerOf } from '../src/compare/choose-coverage.ts';
import { limitingWords, otherPlaces } from '../src/compare/coverage-limits.ts';

const row = (code: string, name: string, functions: string, iata: string | null = null): PortRow => ({ code, country: code.slice(0, 2), name, nameAscii: name, functions, iata, source: 'test' }) as PortRow;
const resolver = new PortResolver([
  row('QAHMD', 'Hamad', '1-------'), row('QADOH', 'Doha', '1-34----'), row('AEJEA', 'Jebel Ali', '1-3-----'), row('CNSHA', 'Shanghai', '1-34----'),
  row('SADMM', 'Dammam', '1-3-----'), row('SGSIN', 'Singapore', '1--4----'), row('NLBST', 'Best', '--3-----'),
], new Map([['hamad port', 'QAHMD']]));
const dest = { locode: 'QAHMD', names: ['Hamad', 'Hamad Port', 'QAHMD'], mode: 'FCL', functions: '1-------' };
const origin = { locode: 'CNSHA', names: ['Shanghai'] };
const places = (t: string, mode = 'FCL') => otherPlaces(t, { resolver, mode, dest, origin });

describe('limiting words (the owner\'s list, whole words)', () => {
  it.each([
    'Rate up to Hamad.', 'This is for the sea leg only.', 'Held until discharge.', 'ex works pick-up', 'Price ex Jebel Ali.', 'Delivery is not included.', 'THC excluded.',
    'On-carriage is yours.', 'oncarriage extra', 'THC for consignee’s account', 'DTHC for consignee account', 'port-to-port', 'Port to Port rate', 'CY/CY terms',
    'حتى ميناء جبل علي', 'وحتى الميناء', 'السعر لغاية الدوحة', 'للميناء فقط', 'التوصيل غير مشمول', 'الرسوم غير مشمولة', 'غير شامل التوصيل', 'لا يشمل التخليص', 'ولا تشمل الرسوم',
    'باستثناء الجمارك', 'التخليص مستثنى', 'الرسوم مستثناة', 'على حساب المرسل إليه', 'من ميناء إلى ميناء', 'مِن مِيناءٍ الى ميناء', 'للنقل اللاحق', 'النقل اللاحق', 'ساحة الحاويات', 'بساحة الحاويات', 'فَقَطْ',
  ])('holds the answer back: %s', (t) => { expect(limitingWords(t).length).toBeGreaterThan(0); });
  it.each(['An excellent rate with express service.', 'Export clearance included, next sailing Friday.', 'The agency policy applies.', 'سعر ممتاز يشمل التوصيل إلى حمد', 'من الباب إلى الباب', 'مشمول التوصيل'])(
    'does not: %s', (t) => { expect(limitingWords(t)).toEqual([]); });
});

describe('places other than the destination (the origin is not one)', () => {
  it.each([
    ['Delivered to Dammam.', ['Dammam']], ['SHANGHAI - JEBEL ALI ocean freight', ['JEBEL ALI']], ['Rate to Jebel Ali port', ['Jebel Ali']], ['التسليم في جبل علي', ['Jebel Ali']], ['السعر إلى الدمام', ['Dammam']], ['وبجبل علي', ['Jebel Ali']],
  ])('%s', (t, want) => { expect(places(t)).toEqual(want); });
  it.each(['Shanghai to Hamad Port, door delivery to Hamad.', 'From Shanghai to Port of Hamad', 'Best rate, valid to Dec 31.', 'من شنغهاي إلى ميناء حمد', 'Delivery to your warehouse in Qatar.', 'Contact Mr Wei at our office.'])(
    'none: %s', (t) => { expect(places(t)).toEqual([]); });
  it('three capital letters are an airport code on an air lane only', () => {
    expect(otherPlaces('rate to BST', { resolver, mode: 'AIR', dest, origin })).toEqual([]);   // no airport of that code
    expect(otherPlaces('rate to SIN', { resolver, mode: 'AIR', dest, origin })).toEqual(['SIN']);
    expect(places('THC to SIN')).toEqual([]);
  });
});

describe('the pre-answer', () => {
  const cov = (text: string | null, extra: object = {}) => ({ from: 'port' as const, to: 'door' as const, covers_to: null, text, ...extra });
  it.each<[string, Parameters<typeof preAnswerOf>[0], string | null, 'yes' | 'no' | null]>([
    ['en reaching', cov('door delivery to Hamad'), 'We deliver to Hamad.', 'yes'],
    ['ar reaching', cov('شامل التوصيل'), 'السعر شامل التوصيل إلى حمد.', 'yes'],
    ['not stated', null, null, 'yes'],
    ['en limiting word in the sentence', cov('door to door'), 'Door to door, THC excluded.', null],
    ['ar limiting word in the sentence', cov('شامل التوصيل'), 'شامل التوصيل باستثناء الرسوم.', null],
    ['limiting word in coverage.text only', cov('port to port'), null, null],
    ['en another place', cov('door to door'), 'Door to door, via Jebel Ali to Dammam.', null],
    ['ar another place', cov('شامل التوصيل'), 'شامل التوصيل إلى الدمام.', null],
    ['stated stop-short stays No', cov('up to Jebel Ali only', { covers_to: 'Jebel Ali', limited: true }), 'Up to Jebel Ali only.', 'no'],
    ['ar stated stop-short stays No', cov('حتى ميناء جبل علي فقط', { limited: true }), 'السعر حتى ميناء جبل علي فقط.', 'no'],
  ])('%s', (_n, c, sentence, want) => { expect(preAnswerOf(c, dest, { sentence, origin, resolver }).preAnswer).toBe(want); });
  it('lane 1 of two (interLane): "up to Jebel Ali only" is the lane\'s own end, so No is not suggested (a person reads the sentence); with the final destination it stays No', () => {
    const c = cov('up to Jebel Ali only', { covers_to: 'Jebel Ali', limited: true });
    const join = { locode: 'AEJEA', names: ['Jebel Ali'], mode: 'FCL', functions: '1-------' };
    expect(preAnswerOf(c, { ...join, interLane: true }, { sentence: 'Up to Jebel Ali only.', origin, resolver }).preAnswer).toBeNull();
    expect(preAnswerOf(c, join, { sentence: 'Up to Jebel Ali only.', origin, resolver }).preAnswer).toBe('no');
    expect(preAnswerOf(c, { ...dest, interLane: true }, { sentence: 'Up to Jebel Ali only.', origin, resolver }).preAnswer).toBe('no');   // lane 1 ends elsewhere: still a stop short
  });
});
