import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import noHardcodedUiText from './tools/dev/eslint-rules/no-hardcoded-ui-text.mjs';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/.next/**', '**/dist/**', 'apps/web/next-env.d.ts', 'reference/**', 'e2e/.results/**', 'e2e/.report/**', 'e2e/.logs/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Nothing imports the old repo at run time or build time (it is read, then copied).
      // Name shield (decision 28): the Anthropic SDK and the raw model reader are reached only inside packages/llm/src (the gateway); everything else uses createGateway.
      'no-restricted-imports': ['error', { patterns: [
        { group: ['**/NewGenOS/**', '@marsa/*'], message: 'Copy code into this repo; never import the old system.' },
        { group: ['@anthropic-ai/*', '**/llm/src/raw', '**/llm/src/raw/**', '@spot/llm/raw*'], message: 'Every model call goes through the name-shield gateway: use createGateway or jsonReaderFromEnv from @spot/llm (recording scripts: @spot/llm/record).' },
      ] }],
    },
  },
  {
    // the gateway and its raw reader: the one place the SDK and the raw folder are imported
    files: ['packages/llm/src/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [{ group: ['**/NewGenOS/**', '@marsa/*'], message: 'Copy code into this repo; never import the old system.' }] }] },
  },
  { files: ['**/*.mjs', 'tools/**', 'evals/**'], languageOptions: { globals: { console: 'readonly', process: 'readonly', URL: 'readonly' } } },
  {
    // The web app's interface text is never a literal: see tools/dev/eslint-rules/no-hardcoded-ui-text.mjs.
    files: ['apps/web/**/*.tsx'],
    ignores: ['apps/web/test/**'],
    plugins: { marsa: { rules: { 'no-hardcoded-ui-text': noHardcodedUiText } } },
    rules: { 'marsa/no-hardcoded-ui-text': 'error' },
  },
);
