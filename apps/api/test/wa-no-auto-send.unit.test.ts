import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Gate (WHATSAPP-PLAN, hard gates): no message to an outside party is sent from the chat. Proven structurally: nothing
 * reachable by imports from a chat entry point (the agent and channel packages, the worker's push loop, the WhatsApp
 * webhook and the agent routes, and Telegram's poll loop in the worker) reaches the Send route, the outgoing-message writer or the mail send door, calls a
 * provider's send, or writes outbound_message. Follows @marsa/agent and @marsa/channels too. The worker is an entry
 * point, so the push loop (CHAT5) is covered as soon as the worker imports the chat.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rel = (f: string) => path.relative(root, f);

function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(ts|tsx|mts)$/.test(e.name)) out.push(p);
  }
  return out;
}
const all = ['packages', 'apps', 'tools'].flatMap((d) => sources(path.join(root, d)));
const text = new Map(all.map((f) => [f, fs.readFileSync(f, 'utf8')]));

/** Every workspace package's entry points, from its package.json exports. */
const PKG: Record<string, string> = {};
for (const dir of fs.readdirSync(path.join(root, 'packages'))) {
  const pj = path.join(root, 'packages', dir, 'package.json');
  if (!fs.existsSync(pj)) continue;
  const p = JSON.parse(fs.readFileSync(pj, 'utf8')) as { name: string; exports?: Record<string, string> | string };
  const exp = typeof p.exports === 'string' ? { '.': p.exports } : p.exports ?? { '.': './src/index.ts' };
  for (const [k, v] of Object.entries(exp)) if (typeof v === 'string') PKG[k === '.' ? p.name : `${p.name}/${k.replace(/^\.\//, '')}`] = path.join('packages', dir, v);
}

function resolve(from: string, spec: string): string | null {
  if (PKG[spec]) return path.join(root, PKG[spec]!);
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) if (text.has(c)) return c;
  return base;
}

function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [path.join(root, entry)];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f) || !text.has(f)) continue;
    seen.add(f);
    for (const m of text.get(f)!.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const next = resolve(f, (m[1] ?? m[2])!);
      if (next) stack.push(next);
    }
  }
  return seen;
}

const ENTRIES = [
  'packages/agent/src/index.ts',
  'packages/channels/src/index.ts',
  'apps/worker/src/main.ts',
  'apps/worker/src/chat-push.ts',
  'apps/worker/src/telegram-poll.ts',
  'apps/api/src/modules/whatsapp/whatsapp.controller.ts',
  'apps/api/src/modules/agent/agent.controller.ts',
];
const FORBIDDEN = ['apps/api/src/modules/send/outbound.ts', 'apps/api/src/modules/send/send.controller.ts', PKG['@marsa/mail/send']!];

describe('no chat path can send to an outside party', () => {
  it('the package map knows the chat packages and the mail send door', () => {
    expect(PKG['@marsa/agent']).toBe('packages/agent/src/index.ts');
    expect(PKG['@marsa/channels']).toBe('packages/channels/src/index.ts');
    expect(PKG['@marsa/mail/send']).toMatch(/^packages\/mail\/src\//);
  });

  it.each(ENTRIES)('%s reaches the chat code but never the Send route, outbound.ts or the mail send door', (entry) => {
    expect(text.has(path.join(root, entry)), `${entry} exists`).toBe(true);
    const files = [...reachable(entry)].map(rel);
    expect(files.length).toBeGreaterThan(1);
    for (const f of FORBIDDEN) expect(files, `${entry} reaches ${f}`).not.toContain(f);
  });

  it('nothing reachable from a chat entry point calls a provider send or writes outbound_message', () => {
    const files = new Set(ENTRIES.flatMap((e) => [...reachable(e)]));
    const hits = [...files].filter((f) => /\.sendRaw\(|sendMail\(|INSERT INTO outbound_message/i.test(text.get(f)!)).map(rel);
    expect(hits).toEqual([]);
  });

  it('the worker reaches the chat push loop, so the checks above cover it (CHAT5)', () => {
    const files = [...reachable('apps/worker/src/main.ts')].map(rel);
    expect(files).toContain('apps/worker/src/chat-push.ts');
    expect(files).toContain('packages/agent/src/push.ts');
    expect(files).toContain('packages/agent/src/chat.ts');
  });

  it("the worker reaches Telegram's poll loop and the chat it feeds, so the checks above cover it (TELEGRAM T6)", () => {
    const files = [...reachable('apps/worker/src/main.ts')].map(rel);
    expect(files).toContain('apps/worker/src/telegram-poll.ts');
    expect(files).toContain('packages/channels/src/telegram-bot.ts');
    expect(files).toContain('packages/agent/src/chat.ts');
  });
});
