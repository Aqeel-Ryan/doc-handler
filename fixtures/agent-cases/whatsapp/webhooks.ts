/**
 * Meta Cloud API webhook bodies for the WhatsApp cases (EV2), as templates with {{name}} placeholders. Shapes follow
 * Meta's "messages" webhook: one entry, one change, value.messages (or value.statuses). A reply to a message carries
 * context.id, the provider id of the message replied to.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WEBHOOK_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'webhooks');

export const TEMPLATE_NAMES = fs.readdirSync(WEBHOOK_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

/** Fixed, made-up ids of the business side (no real WABA or phone number id). */
export const BUSINESS = { wabaId: '200000000000001', phoneNumberId: '100000000000001', displayPhoneNumber: '15550000001' } as const;

export function loadTemplate(name: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(WEBHOOK_DIR, `${name}.json`), 'utf8'));
}

const PLACEHOLDER = /\{\{([A-Za-z0-9]+)\}\}/g;

/** Every placeholder name a template uses. */
export function placeholders(template: unknown): string[] {
  return [...new Set([...JSON.stringify(template).matchAll(PLACEHOLDER)].map((m) => m[1]!))].sort();
}

/** The template with every placeholder replaced. A missing value throws: a half-filled payload is never sent. */
export function fillTemplate(template: unknown, vars: Record<string, string>): unknown {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      return v.replace(PLACEHOLDER, (_, k: string) => {
        if (!(k in vars)) throw new Error(`webhook template: no value for {{${k}}}`);
        return vars[k]!;
      });
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(template);
}

/** Template + vars, with the business ids filled in. */
export function webhook(name: string, vars: Record<string, string>): unknown {
  return fillTemplate(loadTemplate(name), { ...BUSINESS, ...vars });
}
