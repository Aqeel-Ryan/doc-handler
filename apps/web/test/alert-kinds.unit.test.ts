import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALERT_KINDS } from '../lib/alert-kinds';
import { dict } from '../lib/i18n';

/** Every kind of alert the database allows has its text in English AND Arabic; the Arabic is Arabic, not the English copied, and keeps the same {placeholders}. */
const CONSTRAINT = /ADD CONSTRAINT user_alert_kind_check CHECK \(kind IN \(([^)]*)\)\)/;
const migrations = path.resolve(import.meta.dirname, '../../../packages/db/migrations');
const newest = fs.readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort().reverse().map((f) => fs.readFileSync(path.join(migrations, f), 'utf8')).find((sql) => CONSTRAINT.test(sql))!;
const inDb = [...CONSTRAINT.exec(newest)![1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
const ARABIC = /[؀-ۿ]/;
const en = dict.en as Record<string, string>, ar = dict.ar as Record<string, string>;
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
/** The keys each kind needs (beyond the shared ones). */
const KEYS: Record<string, string[]> = {
  shipment_deleted: ['al_shipment_deleted_title', 'al_shipment_deleted_body'],
  arrival_moved: ['al_arrival_moved_title', 'al_arrival_moved_body'],
  late_change: ['al_late_change_title', 'al_late_change_carrier_title', 'al_late_change_body'],
  late_change_escalated: ['al_late_change_escalated_title'],
  mail_handed_over: ['al_mail_handed_over_title', 'al_mail_handed_back_title', 'al_mail_handed_over_body'],
  chase_escalated: ['al_chase_escalated_title', 'al_chase_escalated_body'],
  customs_hold: ['al_customs_hold_title', 'al_customs_hold_body'],
  milestone: ['al_milestone_title', 'al_milestone_body'],
  sanctions_hit: ['al_sanctions_hit_title', 'al_sanctions_hit_body'],
  bonded_due: ['al_bonded_due_title', 'al_bonded_due_body'],
  rate_expiring: ['al_rate_expiring_title', 'al_rate_expiring_body'],
  rule_alert: ['al_rule_alert_title', 'al_rule_alert_body'],
  report_ready: ['al_report_ready_title', 'al_report_ready_body'],
  task_assigned: ['al_task_assigned_title', 'al_task_assigned_body'],
  draft_ready: ['al_draft_ready_title', 'al_draft_ready_body', 'al_what_status_update', 'al_what_payment_reminder'],
};

describe('alert kinds', () => {
  it('the web list is exactly what the database allows (its newest constraint); a new kind must be added to both', () => { expect([...ALERT_KINDS].sort()).toEqual([...inDb].sort()); });
  it('every kind has a key list here (a new kind fails until its texts are listed and translated)', () => { expect(Object.keys(KEYS).sort()).toEqual([...ALERT_KINDS].sort()); });
  for (const kind of ALERT_KINDS) {
    it(`${kind}: every text exists in both languages, with the same placeholders, and the Arabic is Arabic`, () => {
      for (const k of KEYS[kind]!) {
        expect(en[k], `en ${k}`).toBeTruthy();
        expect(ar[k], `ar ${k}`).toBeTruthy();
        expect(placeholders(ar[k]!), `placeholders of ${k}`).toBe(placeholders(en[k]!));
        const words = en[k]!.replace(/\{\w+\}/g, '').replace(/[^A-Za-z]/g, '');
        if (words) { expect(ar[k], `ar ${k} is Arabic`).toMatch(ARABIC); expect(ar[k]).not.toBe(en[k]); }
      }
    });
  }
  it('every shared alert text (al_*) and milestone label (tm_*) is translated', () => {
    for (const k of Object.keys(en).filter((x) => /^(al|tm)_/.test(x))) {
      expect(ar[k], k).toBeTruthy();
      if (en[k]!.replace(/\{\w+\}/g, '').replace(/[^A-Za-z]/g, '')) expect(ar[k], `ar ${k}`).toMatch(ARABIC);
    }
  });
});
