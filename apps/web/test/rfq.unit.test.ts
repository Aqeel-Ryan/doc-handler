import { describe, expect, it } from 'vitest';
import { AR } from '../lib/ar-strings';
import {
  countryName, defaultCustomerRole, equipmentBody, equipmentText, flagEmoji, formatWhen, howArrivedText, initials, laneParts, modeView, placeText, placeView, statusTone, timelineWord, piecesLines, transPref, hueOf,
} from '../lib/rfq';
import { translate } from '../lib/tr';
import { cargoBody, emptyCargo } from '../components/features/rfqs/CargoFields';

describe('status tone', () => {
  it('keeps the three tones and greys anything else', () => {
    expect(statusTone('need')).toBe('need');
    expect(statusTone('wait')).toBe('wait');
    expect(statusTone('ok')).toBe('ok');
    expect(statusTone('neutral')).toBe('neutral');
    expect(statusTone('red')).toBe('neutral');
    expect(statusTone(undefined)).toBe('neutral');
  });
});

describe('lane text', () => {
  it('splits the board text into places and marks the unconfirmed one', () => {
    expect(laneParts('CNSHA > QAHMD')).toEqual([{ text: 'CNSHA', confirmed: true }, { text: 'QAHMD', confirmed: true }]);
    expect(laneParts('Shanghai? > QAHMD')).toEqual([{ text: 'Shanghai', confirmed: false }, { text: 'QAHMD', confirmed: true }]);
    expect(laneParts(null)).toEqual([]);
  });
  it('a known place shows its code, anything else shows as written', () => {
    expect(placeText({ text: 'hamad', locode: 'QAHMD', name: 'Hamad', status: 'known' })).toEqual({ text: 'Hamad (QAHMD)', confirmed: true });
    expect(placeText({ text: 'Jebel', locode: null, status: 'uncertain' })).toEqual({ text: 'Jebel', confirmed: false });
    expect(placeText(null)).toEqual({ text: '', confirmed: false });
  });
  it('the mode is an icon and a word', () => {
    expect(modeView('FCL')).toMatchObject({ icon: 'ship', known: true });
    expect(modeView('air')).toMatchObject({ icon: 'plane' });
    expect(modeView('ltl')).toMatchObject({ icon: 'truck' });
    expect(modeView('RORO')).toMatchObject({ known: false, label: 'RORO' });
    expect(modeView(null)).toBeNull();
  });
});

describe('how it arrived', () => {
  it('reads an object or a code:name string, in both languages', () => {
    const a = howArrivedText({ kind: 'allotted', by: 'Sara' })!;
    expect(translate(a.text, 'en', a.vars)).toBe('allotted by Sara');
    expect(translate(a.text, 'ar', a.vars)).toContain('Sara');
    const f = howArrivedText('forwarded:Omar')!;
    expect(translate(f.text, 'en', f.vars)).toBe('forwarded by Omar');
    expect(translate(howArrivedText('requested:Zed')!.text, 'en', { name: 'Zed' })).toBe('requested by Zed');
    expect(howArrivedText('common_mailbox')!.text).toBe('from the common mailbox');
    expect(howArrivedText('created')!.text).toBe('created by you');
    expect(howArrivedText(null)).toBeNull();
    expect(howArrivedText('something_new')).toEqual({ text: 'something_new', plain: true });
  });
  it('every phrase it can return has Arabic', () => {
    for (const k of ['allotted:A', 'allotted', 'forwarded:A', 'forwarded', 'requested:A', 'requested', 'common', 'created:A', 'created', 'own_mailbox:A', 'own_mailbox', 'account_owner', 'lane_rule', 'claimed', 'passed_on']) {
      const h = howArrivedText(k)!;
      expect(AR[h.text], h.text).toBeTruthy();
    }
  });
});

describe('place resolution view model', () => {
  it('known: code, name, country and a flag', () => {
    expect(placeView({ status: 'known', code: 'QAHMD', name: 'Hamad Port', country: 'QA' })).toEqual({ kind: 'known', code: 'QAHMD', name: 'Hamad Port', country: 'QA', flag: '🇶🇦' });
  });
  it('assumed is its own kind, so the screen can say "taken as" and offer Change', () => {
    expect(placeView({ status: 'known', code: 'QADOH', name: 'Doha', country: 'QA', assumed: 'taken as Doha, Qatar' }).kind).toBe('assumed');
  });
  it('uncertain lists the options and marks a loose one as the closest match; it never picks one', () => {
    const v = placeView({ status: 'uncertain', reason: 'two ports', suggestions: [{ code: 'AEJEA', name: 'Jebel Ali', country: 'AE', score: 0.9 }, { code: 'AEAUH', name: 'Abu Dhabi', country: 'AE', loose: true }] });
    expect(v.kind).toBe('uncertain');
    if (v.kind === 'uncertain') {
      expect(v.options.map((o) => [o.code, o.closest])).toEqual([['AEJEA', false], ['AEAUH', true]]);
      expect(v.options[0]!.flag).toBe('🇦🇪');
    }
  });
  it('empty or missing is empty', () => {
    expect(placeView({ status: 'empty' }).kind).toBe('empty');
    expect(placeView(null).kind).toBe('empty');
  });
  it('flags and country names', () => {
    expect(flagEmoji('qa')).toBe('🇶🇦');
    expect(flagEmoji('Q')).toBe('');
    expect(countryName('QA', 'en')).toBe('Qatar');
    expect(countryName('QA', 'ar')).toBe('قطر');
  });
});

describe('small helpers', () => {
  it('initials and a steady hue', () => {
    expect(initials('Sara Coordinator')).toBe('SC');
    expect(initials('olivia')).toBe('OL');
    expect(initials(null)).toBe('');
    expect(hueOf('Sara')).toBe(hueOf('Sara'));
    expect(hueOf('Sara')).toBeLessThan(360);
  });
  it('the customer is the buyer unless the goods leave the company country', () => {
    expect(defaultCustomerRole('QAHMD', 'CNSHA', 'QA')).toBe('buyer');
    expect(defaultCustomerRole('CNSHA', 'QAHMD', 'QA')).toBe('seller');
    expect(defaultCustomerRole(null, null, 'QA')).toBe('buyer');
  });
  it('equipment becomes numbers, blanks are left out', () => {
    expect(equipmentBody('FCL', { containerType: '40HC', count: '2' })).toEqual({ containerType: '40HC', count: 2 });
    expect(equipmentBody('LTL', { pallets: '4', kg: '', cbm: ' 3.5 ' })).toEqual({ pallets: 4, cbm: 3.5 });
  });
  it('cargo body leaves blanks out and only sends the hub when "via" is chosen', () => {
    const b = cargoBody({ ...emptyCargo, goods: ' tiles ', weightKg: '1200', viaHub: { text: 'Jebel Ali', locode: null, resolution: null } });
    expect(b).toMatchObject({ goods: 'tiles', weightKg: 1200, transshipmentPref: 'acceptable', customerRole: 'buyer', dangerousGoods: false });
    expect(b).not.toHaveProperty('viaHub');
    expect(b).not.toHaveProperty('volumeCbm');
    expect(cargoBody({ ...emptyCargo, pref: 'via', viaHub: { text: 'Salalah', locode: null, resolution: null } })).toMatchObject({ transshipmentPref: 'via', viaHub: 'Salalah' });
    // once a person settled the place, the code is sent
    expect(cargoBody({ ...emptyCargo, pref: 'via', viaHub: { text: 'Salalah', locode: 'OMSLL', resolution: null } })).toMatchObject({ viaHub: 'OMSLL' });
  });
  it('timeline words: known kinds have Arabic, an unknown kind is tidied', () => {
    for (const k of ['rfq.created', 'rfq.assigned', 'rfq.unassigned', 'rfq.claimed', 'rfq.passed_on', 'rfq.released', 'rfq.edited', 'rfq.customer_picked', 'rfq.possible_duplicate', 'rfq.unclaimed_alert', 'mail.arrived', 'draft.created', 'draft.edited', 'draft.readdressed', 'triage.not_for_us']) {
      const w = timelineWord(k);
      expect(w.plain, k).toBe(false);
      expect(AR[w.text], k).toBeTruthy();
    }
    expect(timelineWord('rfq.passed_on').text).toBe('Passed on');
    expect(timelineWord('x.some_new_thing')).toEqual({ text: 'X some new thing', plain: true });
    expect(timelineWord('some_new_thing')).toEqual({ text: 'Some new thing', plain: true });
  });
  it('pieces: lines stay as written and mail objects are read out, never "[object Object]"', () => {
    expect(piecesLines(['2 pallets', { qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }])).toEqual(['2 pallets', '3 x 120 x 80 x 100 cm, 150 kg each']);
    expect(piecesLines(null)).toEqual([]);
    expect(piecesLines('a\nb')).toEqual(['a', 'b']);
  });
  it('transshipment words from the API and from the form both map to the form choice', () => {
    expect([transPref('direct_only'), transPref('via_hub'), transPref('acceptable'), transPref('direct'), transPref(null)]).toEqual(['direct', 'via', 'acceptable', 'direct', 'acceptable']);
  });
  it('dates in Latin digits, in the reader language', () => {
    expect(formatWhen('2026-12-03T10:05:00Z', 'en', 'UTC')).toBe('3 Dec 2026, 10:05');
    expect(formatWhen('2026-12-03T10:05:00Z', 'ar', 'UTC')).toMatch(/2026/);
    expect(formatWhen('nope', 'en')).toBe('');
  });
});

describe('the optional reefer details (round 7.3, decision 72)', () => {
  it('they are typed as equipment of a reefer container only, each optional, and left out when blank', () => {
    expect(equipmentBody('FCL', { containerType: '40RF', count: '1', ventilationCbmH: '25', humidityPct: '', powerOnRoad: 'yes' })).toEqual({ containerType: '40RF', count: 1, ventilationCbmH: 25, powerOnRoad: 'yes' });
    expect(equipmentBody('FCL', { containerType: '40RF', count: '1' })).toEqual({ containerType: '40RF', count: 1 });
    expect(equipmentBody('FCL', { containerType: '40GP', count: '1', ventilationCbmH: '25' })).toEqual({ containerType: '40GP', count: 1 });
  });
  it('they are shown in words on the request, not as field names', () => {
    const t = equipmentText('FCL', { containerType: '40RF', count: 1, ventilationCbmH: 25, humidityPct: 60, powerOnRoad: 'yes' }, (x) => x);
    expect(t).toContain('Ventilation (cbm per hour): 25');
    expect(t).toContain('Humidity (%): 60');
    expect(t).toContain('Power needed on the road leg: yes');
    expect(t).not.toMatch(/ventilationCbmH|humidityPct|powerOnRoad|optional/);
  });
});
