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
  it('lists the fifteen checks, each once', () => {
    const ids = checks.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(15);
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
