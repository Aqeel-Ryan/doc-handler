import { afterAll, describe, expect, it } from 'vitest';
import { CHARGE_TYPES, COUNTRIES, DECLINE_REASONS, EQUIPMENT, INCOTERMS, isCountryCode, CURRENCY_CODES, MAIL_INTENTS, MODES, normaliseCountry, OUTCOME_REASONS, PARTNER_QUOTE_REASONS, PROTECTION_DECLINE_REASONS, PROTECTION_SKIP_REASONS, UNITS, withTenant } from '../src/index.ts';
import { appDb, closeDbs, makeCompany, makeRfq, ownerDb } from '../../../tools/dev/testkit.ts';

// Decision 47: the code lists are tables with keys, and each table is generated from ONE list in code (packages/db/src/code-lists.ts).
afterAll(closeDbs);
const rows = async (sql: string) => (await ownerDb().query(sql)).rows;

describe('each code-list table equals its list in code', () => {
  it('ref_country, ref_mode, ref_incoterm, ref_decline_reason, ref_mail_intent, ref_charge_type, ref_partner_quote_reason', async () => {
    expect(await rows(`SELECT code, name FROM ref_country ORDER BY code`)).toEqual([...COUNTRIES].sort((a, b) => (a.code < b.code ? -1 : 1)).map((c) => ({ code: c.code, name: c.name })));
    expect((await rows(`SELECT code, label FROM ref_mode ORDER BY sort`))).toEqual(MODES.map((m) => ({ code: m.code, label: m.label })));
    expect((await rows(`SELECT code, label FROM ref_incoterm ORDER BY sort`))).toEqual(INCOTERMS.map((m) => ({ code: m.code, label: m.label })));
    expect((await rows(`SELECT code, label FROM ref_decline_reason ORDER BY sort`))).toEqual(DECLINE_REASONS.map((m) => ({ code: m.code, label: m.label })));
    expect((await rows(`SELECT code, label FROM ref_mail_intent ORDER BY sort`))).toEqual(MAIL_INTENTS.map((m) => ({ code: m.code, label: m.label })));
    expect((await rows(`SELECT code, section, label FROM ref_charge_type ORDER BY sort`))).toEqual(CHARGE_TYPES.map((m) => ({ code: m.code, section: m.section, label: m.label })));
    expect((await rows(`SELECT code, outcome, label FROM ref_partner_quote_reason ORDER BY sort`))).toEqual(PARTNER_QUOTE_REASONS.map((m) => ({ code: m.code, outcome: m.outcome, label: m.label })));
  });
  it('ref_outcome_reason, ref_unit, ref_equipment', async () => {
    expect(await rows(`SELECT code, label, outcomes FROM ref_outcome_reason ORDER BY sort`)).toEqual(OUTCOME_REASONS.map((m) => ({ code: m.code, label: m.label, outcomes: [...m.outcomes] })));
    expect(await rows(`SELECT code, label, maps_to, aliases FROM ref_unit ORDER BY sort`)).toEqual(UNITS.map((m) => ({ code: m.code, label: m.label, maps_to: m.maps_to || null, aliases: [...m.aliases] })));
    expect(await rows(`SELECT code, iso_code, label, mode, in_use FROM ref_equipment ORDER BY sort`)).toEqual(EQUIPMENT.map((m) => ({ ...m })));
  });
  it('the keys to the lists exist and are validated (the three older unit vocabularies are all inside ref_unit)', async () => {
    const fks = await rows(`SELECT conrelid::regclass::text AS t, conname, convalidated FROM pg_constraint WHERE contype = 'f' AND conname LIKE '%\\_list\\_fk' ORDER BY 1, 2`);
    const names = fks.map((r) => r.conname as string);
    for (const n of ['partner_quote_unit_list_fk', 'rate_line_basis_list_fk', 'rate_surcharge_basis_list_fk', 'destination_tariff_basis_list_fk', 'rfq_incoterm_list_fk', 'customer_country_list_fk', 'partner_quote_currency_list_fk', 'rfq_lane_mode_list_fk', 'destination_tariff_equipment_key_list_fk', 'llm_usage_currency_list_fk']) expect(names, n).toContain(n);
    expect(fks.filter((r) => !r.convalidated)).toEqual([]);
  });
  it('every mail intent in the ledger is on the list (the column itself is open-ended)', async () => {
    const listed = new Set(MAIL_INTENTS.map((m) => m.code));
    for (const code of ['linked', 'partner_reply', 'partner_reply_unverified', 'customer_mail_unverified', 'customer_answer_confirmed', 'customer_answer_early']) expect(listed.has(code)).toBe(true);
    for (const k of ['accept', 'reject', 'question', 'conditional', 'counter', 'change', 'cancel', 'other']) expect(listed.has(`customer_${k}`)).toBe(true);
  });
});

describe('the After Won code lists', () => {
  it('ref_protection_skip_reason and ref_protection_decline_reason equal their lists', async () => {
    expect(await rows(`SELECT code, label FROM ref_protection_skip_reason ORDER BY sort`)).toEqual(PROTECTION_SKIP_REASONS.map((m) => ({ code: m.code, label: m.label })));
    expect(await rows(`SELECT code, label FROM ref_protection_decline_reason ORDER BY sort`)).toEqual(PROTECTION_DECLINE_REASONS.map((m) => ({ code: m.code, label: m.label })));
  });
});

describe('currency and time zone', () => {
  it('ref_currency holds exactly the codes of CURRENCY_CODES (the ISO 4217 active list), so a real currency is never unknown', async () => {
    expect((await rows(`SELECT code FROM ref_currency ORDER BY code`)).map((r) => String(r.code).trim())).toEqual([...CURRENCY_CODES].sort());
    for (const c of ['XOF', 'XAF', 'BND', 'USD', 'QAR', 'CNY']) expect(CURRENCY_CODES).toContain(c);
    expect(CURRENCY_CODES).not.toContain('RMB');
  });
  it('a company with an odd stored time zone can still save its other settings; the zone itself must be an IANA name when written', async () => {
    const t = await makeCompany();
    await ownerDb().query(`ALTER TABLE company_setting DISABLE TRIGGER company_setting_timezone_guard`);
    try { await withTenant(ownerDb(), t, (tx) => tx.query(`UPDATE company_setting SET timezone = 'Mars/Olympus'`)); } finally { await ownerDb().query(`ALTER TABLE company_setting ENABLE TRIGGER company_setting_timezone_guard`); }
    await withTenant(appDb(), t, async (tx) => {
      await tx.query(`UPDATE company_setting SET fx_max_age_days = 21, aqeel_enabled = false`);       // not blocked by the odd zone
      expect((await tx.query(`SELECT timezone FROM company_setting`)).rows[0].timezone).toBe('Mars/Olympus');
      await tx.query('SAVEPOINT s');
      await expect(tx.query(`UPDATE company_setting SET timezone = 'Mars/Phobos'`)).rejects.toMatchObject({ code: '23514' });
      await tx.query('ROLLBACK TO s');
      await tx.query(`UPDATE company_setting SET timezone = 'Asia/Riyadh'`);
    });
  });
});

describe('the keys are enforced', () => {
  it('a country, incoterm, currency or unit that is not on its list is refused', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const bad = async (sql: string, params: unknown[] = []) => { await tx.query('SAVEPOINT s'); await expect(tx.query(sql, params)).rejects.toThrow(/foreign key|violates|timezone_iana/); await tx.query('ROLLBACK TO s'); };
      await bad(`INSERT INTO customer (tenant_id, name, name_norm, country) VALUES (app_current_tenant(), 'A', 'a', 'ZZ')`);
      await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, country, credit_currency, credit_limit) VALUES (app_current_tenant(), 'B', 'b', 'GB', 'USD', 100)`);
      await bad(`INSERT INTO customer (tenant_id, name, name_norm, credit_currency, credit_limit) VALUES (app_current_tenant(), 'C', 'c', 'XXX', 100)`);
      const rfq = await makeRfq(tx);
      await bad(`UPDATE rfq SET incoterm = 'EXWORKS' WHERE id = $1`, [rfq]);
      await bad(`UPDATE company_setting SET quote_currency = 'XXX'`);
      await bad(`UPDATE company_setting SET timezone = 'Mars/Olympus'`);
      await tx.query(`UPDATE company_setting SET timezone = 'Asia/Qatar'`);
    });
  });
  it('a via place that is a UN/LOCODE is also kept as a code (via_locode); words are not', async () => {
    const t = await makeCompany();
    await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, source) VALUES ('ZZVIA', 'ZZ', 'Via Test Place', 'test-via') ON CONFLICT DO NOTHING`);
    try {
    await withTenant(appDb(), t, async (tx) => {
      const rfq = await makeRfq(tx);
      const partner = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'P', 'p', ARRAY['p@p.test']) RETURNING id`)).rows[0].id;
      const ins = (via: string | null) => tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, source, via_port) VALUES (app_current_tenant(), $1, $2, 'USD', 1, 'per_container', 1, 'hand', $3) RETURNING via_locode`, [rfq, partner, via]);
      expect((await ins('zzvia')).rows[0].via_locode).toBe('ZZVIA');
      expect((await ins('Jebel Ali')).rows[0].via_locode).toBeNull();
      expect((await ins(null)).rows[0].via_locode).toBeNull();
    });
  } finally {
      await withTenant(ownerDb(), t, (tx) => tx.query(`DELETE FROM partner_quote`)).catch(() => undefined);
      await ownerDb().query(`DELETE FROM ref_unlocode WHERE code = 'ZZVIA'`).catch(() => undefined);
    }
  });
  it('the app role can no longer write the old shared ref_fx_rate', async () => {
    await expect(appDb().query(`INSERT INTO ref_fx_rate (base, quote, rate, valid_from, source) VALUES ('QAR', 'USD', 0.27, '2026-01-01', 'x')`)).rejects.toThrow(/permission denied/);
    await expect(appDb().query(`UPDATE ref_fx_rate SET rate = 1`)).rejects.toThrow(/permission denied/);
    expect((await appDb().query(`SELECT count(*)::int AS n FROM ref_fx_rate`)).rows[0].n).toBeGreaterThanOrEqual(0);
  });
});

describe('the helpers', () => {
  it('country codes: UK is read as GB, a code not on the list is not a country', () => {
    expect(isCountryCode('QA')).toBe(true);
    expect(isCountryCode('XK')).toBe(true);
    expect(isCountryCode('ZZ')).toBe(false);
    expect(normaliseCountry(' uk ')).toBe('GB');
    expect(normaliseCountry('qa')).toBe('QA');
    expect(COUNTRIES.length).toBe(250);
  });
});
