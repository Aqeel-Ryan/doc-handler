import { defineConfig } from '@playwright/test';

// One project per language: the same journeys run in English (left to right) and Arabic (right to left, the `lang` cookie the app reads).
// Locally the installed Chrome is used; CI installs Chromium (`pnpm exec playwright install --with-deps chromium`) and sets CI=1.
const base = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100';
const common = { baseURL: base, channel: process.env.CI ? undefined : 'chrome', trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'off' } as const;
export default defineConfig({
  testDir: './specs',
  outputDir: './.results',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './.report' }]],
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/, use: { ...common } },
    { name: 'en', dependencies: ['setup'], testIgnore: /auth\.setup\.ts/, use: { ...common, locale: 'en-GB', viewport: { width: 1360, height: 900 }, storageState: 'e2e/.auth/owner-en.json' } },
    { name: 'ar', dependencies: ['setup'], testIgnore: /auth\.setup\.ts/, use: { ...common, locale: 'ar-QA', viewport: { width: 1360, height: 900 }, storageState: 'e2e/.auth/owner-ar.json' } },
  ],
});
