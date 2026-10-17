import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  { test: { name: 'unit', include: ['packages/*/test/**/*.unit.test.ts'], environment: 'node' } },
  // DB-backed suites share one Postgres; run files serially.
  { test: { name: 'db', include: ['packages/*/test/**/*.db.test.ts', 'apps/*/test/**/*.db.test.ts'], environment: 'node', fileParallelism: false, testTimeout: 60_000, hookTimeout: 60_000 } },
  { test: { name: 'golden', include: ['packages/*/test/**/*.golden.test.ts'], environment: 'node', fileParallelism: false, testTimeout: 180_000, hookTimeout: 180_000 } },
]);
