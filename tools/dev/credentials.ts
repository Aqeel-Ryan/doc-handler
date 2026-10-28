import fs from 'node:fs';
import path from 'node:path';

/** A dev account from .local-credentials (git-ignored; written by pnpm db:seed). Never printed. */
export function credentials(who: string): { email: string; password: string } {
  const file = path.resolve('.local-credentials');
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const line = lines.find((l) => l.startsWith(`${who}=`) || l.includes(`${who}@`));
  if (!line) throw new Error(`no ${who} in .local-credentials`);
  const [, email, password] = line.match(/=\s*(\S+)\s+(\S+)/) ?? [];
  if (!email || !password) throw new Error('malformed .local-credentials');
  return { email, password };
}

