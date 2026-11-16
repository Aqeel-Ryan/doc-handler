import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Module boundaries (SPEC §2). A module may import kernel/db and the *published entry point* of
 * another module — never its internals. tools/dev/check-boundaries.mjs enforces the same in CI
 * independently of lint configuration.
 */
const deepImport = (mod) => ({
  group: [`@marsa/${mod}/*`, `**/packages/${mod}/src/**`, `../../${mod}/src/**`, `../${mod}/src/**`],
  message: `Import @marsa/${mod} through its public entry point only.`,
});

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/.next/**', '**/dist/**', 'apps/web/next-env.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-restricted-imports': ['error', {
        patterns: [deepImport('module-consistency'), deepImport('module-requirements'), deepImport('module-tracking'), deepImport('module-workflow'), deepImport('platform'), deepImport('agent'), deepImport('channels')],
      }],
    },
  },
  {
    files: ['packages/kernel/**', 'packages/platform/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ group: ['@marsa/module-*', '**/module-*/**', '@marsa/agent', '**/packages/agent/**'], message: 'kernel and platform must not depend on any module.' }],
      }],
    },
  },
  {
    files: ['**/*.mjs', 'tools/**'],
    languageOptions: { globals: { console: 'readonly', process: 'readonly', URL: 'readonly' } },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { module: 'readonly', __dirname: 'readonly' } },
  },
  {
    // Tests of a module may reach its own internals.
    files: ['packages/*/test/**'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
