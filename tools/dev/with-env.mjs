#!/usr/bin/env node
// Runs a command with this checkout's .env.local loaded (per-worktree overrides from `pnpm worktree:init`).
//   node tools/dev/with-env.mjs docker compose ps
//   node tools/dev/with-env.mjs 'next dev -p ${WEB_PORT:-3000}'     (one quoted argument: run through the shell)
// Without a .env.local it runs the command unchanged, so a single checkout keeps the default ports.
// Values already set in the environment win, as in packages/db/src/env.ts.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function findEnvLocal(start) {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const p = path.join(dir, '.env.local');
    if (fs.existsSync(p)) return p;
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return null;
    dir = path.dirname(dir);
  }
  return null;
}

const file = findEnvLocal(process.cwd());
if (file) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$/);
    if (m && m[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2] ?? '';
  }
}

const args = process.argv.slice(2);
if (!args.length) {
  console.error('usage: with-env.mjs <command> [args...]');
  process.exit(2);
}
const child = args.length === 1
  ? spawn(args[0], { stdio: 'inherit', shell: true })
  : spawn(args[0], args.slice(1), { stdio: 'inherit' });
child.on('exit', (code, signal) => (signal ? process.kill(process.pid, signal) : process.exit(code ?? 1)));
