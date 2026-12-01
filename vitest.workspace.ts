import path from 'node:path';
import { defineWorkspace } from 'vitest/config';

// tools/dev/vitest.setup.ts points every project at the marsa_test database and refuses live calls.
const setupFiles = ['tools/dev/vitest.setup.ts'];

export default defineWorkspace([
  { esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.resolve('apps/web') } }, test: { name: 'unit', testTimeout: 20_000, include: ['packages/*/test/**/*.unit.test.ts', 'apps/*/test/**/*.unit.test.ts'], environment: 'node', setupFiles } },
  // DB-backed suites share one Postgres; run files serially. fileParallelism alone is not honoured in a workspace
  // project, so one fork runs every file (the migration-checksum test edits shared state for a moment). Migrations run
  // once first (globalSetup), so an empty database (CI) is never migrated by several files at once.
  { test: { name: 'db', include: ['packages/*/test/**/*.db.test.ts', 'apps/*/test/**/*.db.test.ts'], environment: 'node', fileParallelism: false, poolOptions: { forks: { singleFork: true }, threads: { singleThread: true } }, testTimeout: 60_000, hookTimeout: 60_000, setupFiles, globalSetup: ['tools/dev/vitest.global-setup.ts'] } },
  // Golden corpus (recorded model output). Run on request only: pnpm test:golden
  { test: { name: 'golden', include: ['packages/*/test/**/*.golden.test.ts'], environment: 'node', fileParallelism: false, testTimeout: 180_000, hookTimeout: 180_000, setupFiles, globalSetup: ['tools/dev/vitest.keep-awake.ts'] } },
]);
