import { test as setup } from '@playwright/test';
import { authFile, signIn, type Who } from './support';

// Sign in once per person and language, through the real form, and keep each session for the specs. (Sign-in is rate limited, as it should be: a suite that signed in for every test would be locked out.)
// A spec picks its person with `test.use({ who })` (./roles); with nothing said it is the coordinator Sara.
for (const who of ['sara', 'omar', 'owner', 'admin', 'mina'] as Who[]) {
  for (const lang of ['en', 'ar'] as const) {
    setup(`sign in as ${who} (${lang})`, async ({ page }) => {
      await signIn(page, lang, who);
      // the pop-up notices (what Spot reads, AI reading) are accepted in the saved sessions, so the other specs are not stopped by them; notice.spec.ts clears this on purpose
      await page.evaluate(() => localStorage.setItem('spot.accepted-notices', JSON.stringify(['mail-connect', 'ai-read-text', 'ai-read-image'])));
      await page.context().storageState({ path: authFile(who, lang) });
    });
  }
}
