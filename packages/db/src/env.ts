import fs from 'node:fs';
import path from 'node:path';

/** Loads the repo-root .env into process.env without overriding values already set. */
export function loadEnv(start = process.cwd()): void {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const p = path.join(dir, '.env');
    if (fs.existsSync(p)) {
      for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$/);
        if (m && m[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2] ?? '';
      }
      return;
    }
    dir = path.dirname(dir);
  }
}
