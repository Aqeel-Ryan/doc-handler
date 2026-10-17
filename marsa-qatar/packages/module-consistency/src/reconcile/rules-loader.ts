import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { RuleSchema, UNSUPPORTED_RULE_TYPES, type Rule } from '@marsa/kernel';

/**
 * Loads and validates every rule file. Any invalid rule fails the load — a coordinator's typo
 * must surface at deploy time, not silently disable a check.
 */
export function loadRules(dir: string): Rule[] {
  const rules: Rule[] = [];
  const seen = new Set<string>();
  for (const file of fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const doc = YAML.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    if (UNSUPPORTED_RULE_TYPES.includes(doc?.type)) {
      throw new Error(`${file}: rule type "${doc.type}" is not implemented in this build`);
    }
    const parsed = RuleSchema.safeParse(doc);
    if (!parsed.success) {
      throw new Error(`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    }
    if (seen.has(parsed.data.id)) throw new Error(`${file}: duplicate rule id ${parsed.data.id}`);
    if (path.basename(file).replace(/\.ya?ml$/, '') !== parsed.data.id) {
      throw new Error(`${file}: file name must equal the rule id (${parsed.data.id})`);
    }
    seen.add(parsed.data.id);
    rules.push(parsed.data);
  }
  return rules;
}
