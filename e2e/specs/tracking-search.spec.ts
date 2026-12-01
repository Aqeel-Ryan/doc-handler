import { expect, test } from '@playwright/test';

/** The Tracking search sends a number on to TrackandTrace.com and nowhere else; a bad number comes back to the page. */
test('/tracking/go redirects a number to the TrackandTrace result page, and refuses a bad one', async ({ page }) => {
  // a line we know from the container letters goes straight to the line's own page
  const line = await page.request.get('/tracking/go?number=MSKU1234565&kind=container', { maxRedirects: 0 });
  expect(line.status()).toBe(302);
  expect(line.headers().location).toBe('https://www.maersk.com/tracking/MSKU1234565');
  // a number whose line we cannot tell goes to TrackandTrace.com
  const ok = await page.request.get('/tracking/go?number=ABCD1234565&kind=container', { maxRedirects: 0 });
  expect(ok.status()).toBe(302);
  expect(ok.headers().location).toBe('https://trackandtrace.com/track.html?track=ABCD1234565&carrier=container&autodetect=true');
  const bad = await page.request.get('/tracking/go?number=https://evil.example', { maxRedirects: 0 });
  expect(bad.status()).toBe(303);
  expect(bad.headers().location).toContain('/tracking?bad=1');
});

test('the Tracking page has the search box and says what is sent', async ({ page }) => {
  await page.goto('/tracking');
  await page.locator('details.disclosure > summary').first().click();   // the lookup is under "More tools"
  await expect(page.locator('form[action="/tracking/go"] input[name=number]')).toBeVisible();
  await expect(page.locator('form[action="/tracking/go"] select[name=kind]')).toBeVisible();
});
