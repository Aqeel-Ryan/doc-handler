// Dev tool: browser check of the "Connect a mailbox" screen (Zoho / IMAP) at 1360 and 390 px.
//   pnpm exec tsx tools/dev/connect-check.ts      (dev app running; Owner account in .local-credentials)
// Screenshots → docs/design/built/connect-mailbox-<width>.png, results → docs/design/built/connect-checks.md.
// Never presses Test connection: no mail server is contacted. Typing a zoho.com address makes the API do
// one DNS MX lookup for zoho.com. Prints no secret.
import fs from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { credentials } from './credentials.ts';
import { reportFrontmatter } from './report-frontmatter.ts';

const base = 'http://localhost:3000';
const out = 'docs/design/built';
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const width of [1360, 390]) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, isMobile: width < 500, hasTouch: width < 500 });
  await ctx.addInitScript('window.__name = (f) => f');
  const page: Page = await ctx.newPage();
  const c = credentials('owner');
  await page.goto(`${base}/sign-in`);
  await page.fill('input[name=email]', c.email);
  await page.fill('input[name=password]', c.password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });

  await page.goto(`${base}/account`, { waitUntil: 'networkidle' });
  check(`${width}: Account offers "Connect Zoho or another mailbox"`, await page.getByRole('link', { name: 'Connect Zoho or another mailbox' }).isVisible());

  await page.goto(`${base}/mail/connect`, { waitUntil: 'networkidle' });
  await page.fill('#mail-address', 'test.person@zoho.com');
  await page.locator('#mail-address').blur();
  await page.waitForFunction(() => (document.querySelector('#mail-username') as HTMLInputElement | null)?.value === 'test.person@zoho.com' && !document.querySelector('[role=status]'), null, { timeout: 15_000 }).catch(() => {});
  const s = await page.evaluate(() => {
    const vis = (el: Element) => (el as HTMLElement).offsetParent !== null;
    const controls = [...document.querySelectorAll('main .button, main input:not([type=radio]):not([type=checkbox]), main select, main .check-row')].filter(vis)
      .map((el) => ({ h: Math.round(el.getBoundingClientRect().height), t: ((el as HTMLInputElement).id || el.textContent || el.tagName).trim().slice(0, 30) }));
    const v = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? null;
    return {
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: controls.filter((x) => x.h < 44),
      passwordType: (document.getElementById('app_password') as HTMLInputElement | null)?.type,
      presets: [...document.querySelectorAll('input[name=preset]')].map((r) => (r.parentElement?.textContent ?? '').trim()),
      checked: (document.querySelector('input[name=preset]:checked')?.parentElement?.textContent ?? '').trim(),
      values: { imap: v('imap-host'), imapPort: v('imap-port'), smtp: v('smtp-host'), smtpPort: v('smtp-port'), user: v('mail-username') },
      steps: document.getElementById('zoho-steps')?.textContent ?? null,
      button: [...document.querySelectorAll('main button')].some((b) => b.textContent?.includes('Test connection')),
    };
  });
  check(`${width}: no sideways scrolling`, s.sideways <= 0, `${s.sideways}px`);
  check(`${width}: every control at least 44 px tall`, s.small.length === 0, JSON.stringify(s.small));
  check(`${width}: app password is masked`, s.passwordType === 'password', String(s.passwordType));
  check(`${width}: the four presets are offered`, s.presets.length === 4 && s.presets[0]!.startsWith('Zoho: personal'), s.presets.join(' | '));
  check(`${width}: a zoho.com address picks the personal preset and fills the servers`, s.checked.startsWith('Zoho: personal') && s.values.imap === 'imap.zoho.com' && s.values.imapPort === '993' && s.values.smtp === 'smtp.zoho.com' && s.values.user === 'test.person@zoho.com', JSON.stringify(s.values));
  check(`${width}: Zoho steps shown beside (or below) the form`, s.steps === 'Zoho Mail: before you connect');
  check(`${width}: Test connection button`, s.button);
  await page.screenshot({ path: `${out}/connect-mailbox-${width}.png`, fullPage: true });
  await ctx.close();
}
await browser.close();

const failed = results.filter((r) => !r[1]).length;
fs.writeFileSync(`${out}/connect-checks.md`, `${reportFrontmatter('Last run of the Connect-a-mailbox browser check (tools/dev/connect-check.ts).', ['marsa/mail'])}# Connect a mailbox: browser check\n\nRun ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC with \`pnpm exec tsx tools/dev/connect-check.ts\` against the dev app. ${results.length - failed} of ${results.length} passed.\n\n| Check | Result | Detail |\n|---|---|---|\n${results.map(([n, ok, d]) => `| ${n} | ${ok ? 'PASS' : 'FAIL'} | ${d.replace(/\|/g, '/')} |`).join('\n')}\n\nScreenshots: \`connect-mailbox-1360.png\`, \`connect-mailbox-390.png\`.\n`);
process.exit(failed ? 1 : 0);
