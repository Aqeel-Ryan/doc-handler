import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

// W7 (decision 52): the full suite runs in English; the `ar` project runs only the specs listed in e2e/arabic-check.json, unless E2E_AR=all (e2e/run.ts sets it when a spec is named by hand, so a named spec runs in both languages).
const arabicCheck: string[] = (JSON.parse(fs.readFileSync(new URL('./arabic-check.json', import.meta.url), 'utf8')) as { specs: { file: string }[] }).specs.map((s) => s.file);
const arMatch = process.env.E2E_AR === 'all' ? undefined : arabicCheck.map((f) => new RegExp(`${f.replace(/\./g, '\\.')}$`));

// One project per language: the same journeys run in English (left to right) and Arabic (right to left, the `lang` cookie the app reads).
// Locally the installed Chrome is used; CI installs Chromium (`pnpm exec playwright install --with-deps chromium`) and sets CI=1.
const base = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3110';
const common = { baseURL: base, channel: process.env.CI ? undefined : 'chrome', trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'off' } as const;
export default defineConfig({
  testDir: './specs',
  outputDir: process.env.E2E_OUT ? `${process.env.E2E_OUT}/results` : './.results',   // E2E_OUT: a second run at the same time keeps its own results and report (Playwright empties its output folder at the start)
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: process.env.E2E_OUT ? `${process.env.E2E_OUT}/report` : './.report' }]],
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/, use: { ...common } },
    { name: 'en', dependencies: ['setup'], testIgnore: /auth\.setup\.ts/, use: { ...common, locale: 'en-GB', viewport: { width: 1360, height: 900 }, storageState: `${process.env.E2E_AUTH_DIR ?? 'e2e/.auth'}/sara-en.json` } },
    { name: 'ar', dependencies: ['setup'], testIgnore: /auth\.setup\.ts/, ...(arMatch ? { testMatch: arMatch } : {}), use: { ...common, locale: 'ar-QA', viewport: { width: 1360, height: 900 }, storageState: `${process.env.E2E_AUTH_DIR ?? 'e2e/.auth'}/sara-ar.json` } },
  ],
});
