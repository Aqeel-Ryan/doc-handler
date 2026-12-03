import fs from 'node:fs';
import path from 'node:path';

function loadFile(p: string): void {
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$/);
    if (m && m[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2] ?? '';
  }
}

/**
 * Loads the repo-root .env into process.env without overriding values already set. A .env.local
 * beside it (per-worktree ports and URLs, written by `pnpm worktree:init`) is read first, so it wins.
 */
export function loadEnv(start = process.cwd()): void {
  // Under vitest only .env.test (or its committed example) is read, never the developer's .env, so a local setting cannot change a test.
  const testing = !!process.env.VITEST;
  let dir = start;
  for (let i = 0; i < 6; i++) {
    if (testing) {
      const t = ['.env.test', '.env.test.example'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
      if (t) { loadFile(t); return; }
    }
    const p = path.join(dir, '.env');
    if (!testing && fs.existsSync(p)) {
      const local = path.join(dir, '.env.local');
      if (fs.existsSync(local)) loadFile(local);
      loadFile(p);
      return;
    }
    dir = path.dirname(dir);
  }
}
