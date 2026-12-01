import fs from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { expectDirection, signIn, type Lang } from '../support';

/**
 * WCAG 2.1 AA, automated (axe-core: tags wcag2a, wcag2aa, wcag21a, wcag21aa) on the main screens, in English and Arabic (right to left), signed in as the Owner. Automation finds about a third of
 * accessibility problems: it does not replace a keyboard and screen-reader pass (docs/records/WCAG-AUDIT.md says what was and was not checked). The run writes every violation to
 * e2e/.results/wcag-<lang>.json. It FAILS on any violation of impact serious or critical that is not in KNOWN (a debt written down with its reason); a new one stops the build.
 */
test.use({ storageState: { cookies: [], origins: [] } });
const PAGES = ['/inbox', '/tasks', '/shipments', '/shipments/new', '/rates', '/team', '/account', '/settings', '/demo', '/help'];
/** Known and not yet fixed: rule id -> why. Empty is the goal. */
const KNOWN: Record<string, string> = {};

test('the main screens pass WCAG 2.1 AA checks (axe), in English and Arabic', async ({ page }, info) => {
  const l = info.project.name as Lang;
  await signIn(page, 'owner', l);
  const found: Array<{ page: string; id: string; impact: string; help: string; nodes: number; example: string }> = [];
  for (const p of ['/sign-in', ...PAGES]) {
    if (p === '/sign-in') { await page.context().clearCookies(); await page.context().addCookies([{ name: 'lang', value: l, url: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100' }]); }
    await page.goto(p, { waitUntil: 'load' });
    await page.locator('h1, h2, form').first().waitFor({ timeout: 10_000 }).catch(() => undefined);   // (the Inbox keeps a connection open, so the network never goes idle)
    if (p === '/sign-in') await expectDirection(page, l);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    for (const v of r.violations) found.push({ page: p, id: v.id, impact: String(v.impact), help: v.help, nodes: v.nodes.length, example: v.nodes[0]?.html.slice(0, 160) ?? '' });
    if (p === '/sign-in') await signIn(page, 'owner', l);
  }
  fs.mkdirSync('e2e/.results', { recursive: true });
  fs.writeFileSync(`e2e/.results/wcag-${l}.json`, JSON.stringify(found, null, 1));
  const blocking = found.filter((v) => ['serious', 'critical'].includes(v.impact) && !(v.id in KNOWN));
  expect(blocking.map((v) => `${v.page} ${v.id} (${v.impact}, ${v.nodes}): ${v.help}`), 'serious or critical accessibility violations').toEqual([]);
});
