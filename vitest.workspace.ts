import { defineWorkspace } from 'vitest/config';

// tools/dev/vitest.setup.ts points every project at the marsa_test database and refuses live calls.
const setupFiles = ['tools/dev/vitest.setup.ts'];

export default defineWorkspace([
  { esbuild: { jsx: 'automatic' }, test: { name: 'unit', testTimeout: 20_000, include: ['packages/*/test/**/*.unit.test.ts', 'apps/*/test/**/*.unit.test.ts'], environment: 'node', setupFiles } },
  // DB-backed suites share one Postgres, so files must run one after another. `fileParallelism: false` is NOT honoured inside a workspace project
  // (vitest 2.1.8 ran 40+ files at once, 262 overlapping pairs), so the project runs in ONE forked process instead, which is serial by construction.
  { test: { name: 'db', include: ['packages/*/test/**/*.db.test.ts', 'apps/*/test/**/*.db.test.ts'], environment: 'node', pool: 'forks', poolOptions: { forks: { singleFork: true } }, testTimeout: 60_000, hookTimeout: 60_000, setupFiles } },
  // Golden corpus (recorded model output). Run on request only: pnpm test:golden
  { test: { name: 'golden', include: ['packages/*/test/**/*.golden.test.ts'], environment: 'node', fileParallelism: false, testTimeout: 180_000, hookTimeout: 180_000, setupFiles } },
]);
