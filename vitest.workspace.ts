import path from 'node:path';
import { defineWorkspace } from 'vitest/config';

const setupFiles = ['tools/dev/vitest.setup.ts'];

export default defineWorkspace([
  { esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.resolve('apps/web') } }, test: { name: 'unit', testTimeout: 20_000, include: ['packages/*/test/**/*.unit.test.ts', 'apps/*/test/**/*.unit.test.ts', 'tools/**/*.unit.test.ts'], environment: 'node', setupFiles } },
  // DB-backed suites share one fresh Postgres database per run; files run serially.
  { test: { name: 'db', include: ['packages/*/test/**/*.db.test.ts', 'apps/*/test/**/*.db.test.ts'], environment: 'node', fileParallelism: false, poolOptions: { forks: { singleFork: true }, threads: { singleThread: true } }, testTimeout: 60_000, hookTimeout: 60_000, setupFiles, globalSetup: ['tools/dev/vitest.global-setup.ts'] } },
]);
