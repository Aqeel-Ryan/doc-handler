import { test as setup } from '@playwright/test';
import { authFile, signIn } from './support';

// Sign in once per language, through the real form, and keep the session for the specs. (Sign-in is rate limited, as it should be: a suite that signed in for every test would be locked out.)
for (const lang of ['en', 'ar'] as const) {
  setup(`sign in as the owner (${lang})`, async ({ page }) => {
    await signIn(page, lang);
    await page.context().storageState({ path: authFile(lang) });
  });
}
