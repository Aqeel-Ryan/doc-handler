import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * docs/records/CHECKS-INVENTORY.md lists every check on what MARSA prepares, who enforces it, and the test that proves it blocks. This walks the list: a check with no proof, a proof file that is not there, a test title that
 * is not in that file, or a check enforced only by a screen, fails the suite (decision 23: the merged screens remove presses, not checks).
 */
const root = path.resolve(import.meta.dirname, '../../..');
const md = fs.readFileSync(path.join(root, 'docs/records/CHECKS-INVENTORY.md'), 'utf8');
const block = /```json\n([\s\S]*?)\n```/.exec(md)?.[1] ?? '[]';
interface Check { id: string; what: string; enforcedBy: string; where: string; proof?: { file: string; title: string } }
const checks = JSON.parse(block) as Check[];

describe('the checks inventory', () => {
  it('lists the checks the owner named, each once', () => {
    const ids = checks.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const must of ['customer_address_confirmed', 'customer_name_confirmed', 'coverage_confirmed', 'image_read_confirmed', 'sanctions_match_blocks', 'approval_before_send', 'incomplete_acknowledged', 'no_customer_in_partner_text', 'content_hash']) expect(ids, must).toContain(must);
  });
  it('every check is enforced by the server, and each has a proof: a test file that exists and holds the named test', () => {
    for (const c of checks) {
      expect(c.enforcedBy, `${c.id}: a check only a screen enforces must move to the server`).toBe('server');
      expect(c.proof, `${c.id}: no proof`).toBeTruthy();
      const f = path.join(root, c.proof!.file);
      expect(fs.existsSync(f), `${c.id}: ${c.proof!.file} is not there`).toBe(true);
      expect(fs.readFileSync(f, 'utf8').includes(c.proof!.title), `${c.id}: "${c.proof!.title}" is not in ${c.proof!.file}`).toBe(true);
    }
  });
});
