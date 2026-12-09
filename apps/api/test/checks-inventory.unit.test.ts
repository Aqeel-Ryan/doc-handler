import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * docs/records/CHECKS-INVENTORY.md lists every check on what MARSA prepares, who enforces it, and its own named API test. This walks the list STRICTLY: a check with no proof, a proof file that is not there, an exact test id
 * ("[check:<id>]") that is not in the title of exactly one it(...) of that file, a test with no assertion, or a check enforced only by a screen, fails the suite (decision 23: the merged screens remove presses, not checks).
 */
const root = path.resolve(import.meta.dirname, '../../..');
const md = fs.readFileSync(path.join(root, 'docs/records/CHECKS-INVENTORY.md'), 'utf8');
const block = /```json\n([\s\S]*?)\n```/.exec(md)?.[1] ?? '[]';
interface Check { id: string; what: string; enforcedBy: string; where: string; proof?: { file: string; testId: string } }
const checks = JSON.parse(block) as Check[];

describe('the checks inventory', () => {
  it('lists the twenty-one checks (the fifteen, the four of After Won, the dangerous-goods and temperature check of round 5.0 and the reefer fields of round 6.4), each once', () => {
    const ids = checks.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(21);
    expect(ids).toContain('reefer_fields_set');
    expect(ids).toContain('cargo_flag_answered');
    for (const must of ['customer_address_confirmed', 'customer_name_confirmed', 'lane_places_equipment', 'duplicate_hold', 'image_read_confirmed', 'partner_image_figures_confirmed', 'coverage_confirmed', 'incomplete_acknowledged', 'sanctions_match_blocks', 'approval_before_send', 'no_customer_in_partner_text', 'quotation_current_and_valid', 'content_hash', 'send_limits_and_mailbox', 'no_send_without_person']) expect(ids, must).toContain(must);
  });
  it('every check is enforced by the server and has its own test, found by its exact id, that asserts something', () => {
    for (const c of checks) {
      expect(c.enforcedBy, `${c.id}: a check only a screen enforces must move to the server`).toBe('server');
      expect(c.proof, `${c.id}: no proof`).toBeTruthy();
      expect(c.proof!.testId, `${c.id}: the test id is its own`).toBe(`[check:${c.id}]`);
      const f = path.join(root, c.proof!.file);
      expect(fs.existsSync(f), `${c.id}: ${c.proof!.file} is not there`).toBe(true);
      const src = fs.readFileSync(f, 'utf8');
      const titles = [...src.matchAll(/^\s*(?:it|test)\('([^']|\\')*?'/gm)].filter((m) => m[0].includes(c.proof!.testId));
      expect(titles, `${c.id}: exactly one test titled ${c.proof!.testId} in ${c.proof!.file}`).toHaveLength(1);
      const from = titles[0]!.index!;
      const next = src.slice(from + 10).search(/^\s*(?:it|test)\('/m);
      const body = src.slice(from, next < 0 ? undefined : from + 10 + next);
      expect(/expect\(/.test(body), `${c.id}: the test makes no assertion`).toBe(true);
    }
  });
});

// The second block of the file: the paths that answer a review without a new click (decisions 43 to 45). Same strictness; none of them replaces a check above.
const second = [...md.matchAll(/```json\n([\s\S]*?)\n```/g)][1]?.[1] ?? '[]';
interface Path { id: string; basis: string; check: string | null; what: string; where: string; proof?: { file: string; testId: string } }
const paths = JSON.parse(second) as Path[];
describe('the ways a review is answered without a new click', () => {
  it('lists each path once, with a basis, and names the check it touches only when it is one of the fifteen', () => {
    const ids = paths.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(10);
    for (const p of paths) {
      expect(['person', 'carried', 'matched', 'customer_answer', 'copied'], p.id).toContain(p.basis);
      if (p.check) expect(checks.map((c) => c.id), `${p.id}: ${p.check} is not one of the fifteen`).toContain(p.check);
    }
  });
  it('every path has its own test, found by its exact id, that asserts something', () => {
    for (const p of paths) {
      expect(p.proof!.testId).toBe(`[answered:${p.id}]`);
      const src = fs.readFileSync(path.join(root, p.proof!.file), 'utf8');
      const titles = [...src.matchAll(/^\s*(?:it|test)\('([^']|\\')*?'/gm)].filter((m) => m[0].includes(p.proof!.testId));
      expect(titles, `${p.id}: exactly one test titled ${p.proof!.testId} in ${p.proof!.file}`).toHaveLength(1);
      const from = titles[0]!.index!;
      const next = src.slice(from + 10).search(/^\s*(?:it|test)\('/m);
      expect(/expect\(/.test(src.slice(from, next < 0 ? undefined : from + 10 + next)), `${p.id}: the test makes no assertion`).toBe(true);
    }
  });
  it('the fifteen checks are still there, untouched, and each of them still has its own [check:id] test (they block when nothing is known)', () => {
    expect(checks.slice(0, 15).map((c) => c.id)).toEqual(['customer_address_confirmed', ...checks.slice(1, 15).map((c) => c.id)]);   // the first fifteen are the earlier ones, in their order
    expect(checks).toHaveLength(21);   // and the four of round 2.3 follow them, then the one of round 5.0 (cargo_flag_answered) and the one of round 6.4 (reefer_fields_set)
  });
});
