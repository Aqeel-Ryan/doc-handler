#!/usr/bin/env node
// Gives this checkout its own Docker stack, so several worktrees run side by side.
//   pnpm worktree:init <slot>          slot 1-9; writes .env.local (gitignored)
//   pnpm worktree:init <slot> --force  overwrite an existing .env.local
// Slot N moves every port by N*100 (Postgres 5432 → 5432+N*100, …) and names the compose project
// marsa-wt<N>, so its containers and volumes (and its marsa / marsa_test databases) belong to this
// checkout alone. The main checkout keeps no .env.local and the default ports.
// Then: pnpm setup:dev && pnpm test:db:create
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const args = process.argv.slice(2);
const slot = Number(args.find((a) => !a.startsWith('--')));
if (!Number.isInteger(slot) || slot < 1 || slot > 9) {
  console.error('usage: pnpm worktree:init <slot 1-9> [--force]');
  process.exit(2);
}
const target = path.join(root, '.env.local');
if (fs.existsSync(target) && !args.includes('--force')) {
  console.error(`${target} already exists (use --force to overwrite)`);
  process.exit(1);
}

const off = slot * 100;
const p = {
  PG_PORT: 5432 + off, REDIS_PORT: 6379 + off, S3_PORT: 4566 + off,
  OCR_TESSERACT_PORT: 8701 + off, OCR_PADDLE_PORT: 8702 + off, OCR_PADDLE_MOBILE_PORT: 8704 + off,
  PORT: 4000 + slot * 10, WEB_PORT: 3000 + slot * 10,
};
const lines = [
  `# Written by pnpm worktree:init ${slot}. Per-worktree overrides; loaded before .env.`,
  `COMPOSE_PROJECT_NAME=marsa-wt${slot}`,
  ...Object.entries(p).map(([k, v]) => `${k}=${v}`),
  `DATABASE_OWNER_URL=postgres://marsa_owner:marsa_owner@localhost:${p.PG_PORT}/marsa`,
  `DATABASE_URL=postgres://marsa_app:marsa_app@localhost:${p.PG_PORT}/marsa`,
  `REDIS_URL=redis://localhost:${p.REDIS_PORT}`,
  `S3_ENDPOINT=http://localhost:${p.S3_PORT}`,
  `API_URL=http://localhost:${p.PORT}`,
  `WEB_ORIGIN=http://localhost:${p.WEB_PORT}`,
  `GOOGLE_REDIRECT_URI=http://localhost:${p.WEB_PORT}/mail/google/callback`,
  '',
];
fs.writeFileSync(target, lines.join('\n'));
console.log(`wrote ${target}: project marsa-wt${slot}, Postgres ${p.PG_PORT}, web ${p.WEB_PORT}, API ${p.PORT}`);
console.log('next: pnpm setup:dev && pnpm test:db:create');
