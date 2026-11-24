/* global document */
// The shared frame of a department flow: a signed-in window for that department, helpers to read the job page, a recorder (screenshots + report), and a runner that
// numbers the steps, prints each one as it finishes and stops with a screenshot at the first failure.
import path from 'node:path';
import { openSession, recorder, sendMail, until, sleep, ROOT, WEB } from '../sales-flow/harness.mjs';

export { sendMail, until, sleep, ROOT, WEB };

export async function startFlow({ name, email, key, ref, args }) {
  const val = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const run = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const rec = recorder(path.join(ROOT, 'tmp/dept-flow', `${name}-${run}`));
  const s = await openSession({ email, key });
  rec.problems = () => s.problems.splice(0);
  // --before http://127.0.0.1:3100 : a second window on the PREVIOUS build of the web app, shot at the same address after every step (the report shows both).
  if (args.includes('--before')) { const origin = val('--before'); const b = await openSession({ email, key, origin }); rec.before = { page: b.page, origin }; }
  const { page, api } = s;
  const job = async (as = api) => { const j = ((await as('GET', '/jobs')).body ?? []).find((x) => x.reference === ref); if (!j) throw new Error(`${ref} is not visible to ${key}`); return (await as('GET', `/jobs/${j.id}`)).body; };
  const h = {
    page, api, rec, s, job,
    url: async () => `${WEB}/jobs/${(await job()).id}`,
    open: async () => { await page.goto(await h.url(), { waitUntil: 'networkidle' }); await sleep(1000); },
    pill: async () => (await page.locator('.page-head .status-pill').first().innerText().catch(() => '(no status pill)')).replace(/\s+/g, ' '),
    buttons: async () => page.locator('main button:visible').evaluateAll((e) => e.map((x) => `${x.textContent.trim()}${x.disabled ? ' (disabled)' : ''}`)),
    height: () => page.evaluate(() => document.documentElement.scrollHeight),
    text: () => page.locator('main').innerText(),
    messages: async () => { const j = await job(); const a = ((await api('GET', `/jobs/${j.id}/sales`)).body ?? {}).messages; if (Array.isArray(a)) return a; return ((await api('GET', `/jobs/${j.id}/file`)).body ?? {}).messages ?? []; },
    /** "Done: move to ..." then, when asked, "Hand to X". Returns what happened as findings. */
    advance: async () => {
      const f = []; const done = page.getByRole('button', { name: /^Done: move to/ });
      if (await done.count() && await done.first().isEnabled()) {
        const t = (await done.first().innerText()).trim(); await done.first().click(); await sleep(2500);
        // The step may not be finished: the screen lists what is open and asks for a second, deliberate press.
        const panel = page.locator('.notice', { hasText: 'Not everything is done for this step' });
        if (await panel.count()) {
          const gaps = (await panel.locator('li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' '));
          f.push(`“${t}” asked first: ${gaps.join(' | ')}`);
          await page.getByRole('button', { name: 'Move on anyway' }).click(); await sleep(2500);
        }
        await page.reload({ waitUntil: 'networkidle' });
        f.push(`pressed “${t}” → stage now ${(await job()).stage_label}`);
      } else f.push('no "Done" button to press');
      return f;
    },
    run: async (steps) => {
      const from = Number(val('--from', 1)), only = val('--only', null) ? Number(val('--only')) : null;
      for (let i = 0; i < steps.length; i++) {
        const n = i + 1; if (n < from || (only && n !== only)) continue;
        rec.step(n); console.log(`\n══ Step ${n}/${steps.length}: ${steps[i][0]}`);
        try { await steps[i][1](); } catch (e) { console.log(`  ✗ step ${n} failed: ${e.message.split('\n')[0]}`); await rec.shot(page, `step-${n}-failed`, e.message.split('\n')[0], [`✗ ${e.message.split('\n')[0]}`]).catch(() => {}); rec.save(); await s.close(); process.exit(1); }
      }
      rec.save(); console.log(`\nReport: ${path.join(rec.dir, 'report.html')}`); await s.close(); process.exit(0);
    },
  };
  return h;
}
