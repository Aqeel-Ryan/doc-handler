import { test as setup } from '@playwright/test';
import { authFile, signIn, type Lang } from '../support';

// Sign in once per person and language, through the real form, and keep the session for the specs. (Sign-in is rate limited, as it should be:
// a suite that signed in for every test would be locked out.)
for (const lang of ['en', 'ar'] as const) {
  for (const who of ['owner', 'kim', 'sam'] as const) {
    setup(`sign in as ${who} (${lang})`, async ({ page }) => {
      await signIn(page, who, lang as Lang);
      await page.context().storageState({ path: authFile(who, lang) });
    });
  }
}
