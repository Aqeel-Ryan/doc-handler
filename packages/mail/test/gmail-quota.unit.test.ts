import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GMAIL_UNITS_PER_MINUTE, gmailUnits, pacerFor, pollWithStore, setGmailClock, type GoogleConfig, type HeadSkip, type MailItem } from '../src/index.ts';
import { FakeGoogle } from './fake-google.ts';
import { MemoryStore, mime, row, tokensFor } from './sync-kit.ts';

/**
 * GMAIL QUOTA (owner's G2). Google's figures, read from the quota page on 6 Dec 2026: messages.get 20 units with format metadata or minimal and 60 with full or raw; messages.list 5; history.list 2;
 * labels and profile 1; 6,000 units a minute per user; over it, 403 "User rate limit exceeded" (or 429); truncated exponential backoff. MARSA keeps a mailbox to 3,000 a minute, look-back included.
 * The fake provider answers like Google; time is a virtual clock, so a week of look-back runs in a second.
 */
let google: FakeGoogle, gcfg: GoogleConfig;
beforeAll(async () => { google = await new FakeGoogle().start(); gcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base }; });
afterAll(async () => { await google.stop(); });

let virtual = 0;
beforeEach(() => { google.messages = []; google.requests = []; google.throttle = null; google.accessToken = 'at-1'; virtual = 1_800_000_000_000; setGmailClock({ now: () => virtual, sleep: async (ms) => { virtual += ms; } }); });

/** The units Google would charge for the requests the fake saw: an independent copy of the table, built from the quota page. */
const unitsOf = (r: { method: string; path: string; search?: string }): number => {
  if (/\/messages\/[^/]+$/.test(r.path)) return /format=(metadata|minimal)/.test(r.search ?? '') ? 20 : 60;
  if (/\/messages$/.test(r.path)) return 5;
  if (/\/history$/.test(r.path)) return 2;
  if (/\/(labels|profile)/.test(r.path)) return 1;
  return 0;   // the token endpoint is not a Gmail call
};
const newsletter: HeadSkip = (h) => h.listUnsubscribe || h.listId;

describe('Gmail quota', () => {
  it('the cost table is Google\'s', () => {
    expect(gmailUnits('GET', '/gmail/v1/users/me/messages/abc?format=raw')).toBe(60);
    expect(gmailUnits('GET', '/gmail/v1/users/me/messages/abc?format=full')).toBe(60);
    expect(gmailUnits('GET', '/gmail/v1/users/me/messages/abc?format=metadata&metadataHeaders=From')).toBe(20);
    expect(gmailUnits('GET', '/gmail/v1/users/me/messages/abc?format=minimal')).toBe(20);
    expect(gmailUnits('GET', '/gmail/v1/users/me/messages?q=x')).toBe(5);
    expect(gmailUnits('GET', '/gmail/v1/users/me/history?startHistoryId=1')).toBe(2);
    expect(gmailUnits('GET', '/gmail/v1/users/me/profile')).toBe(1);
    expect(gmailUnits('GET', '/gmail/v1/users/me/labels/INBOX')).toBe(1);
    expect(GMAIL_UNITS_PER_MINUTE).toBe(3000);
  });

  it('a 7-day look-back of 600 mails finishes, within 3,000 units a minute, and fetches the full mail only for mail that is not ordinary by its headers', async () => {
    const base = virtual;
    for (let i = 0; i < 600; i++) {
      const bulk = i % 10 === 0;   // 60 newsletters
      google.add(mime({ id: `m${i}@s.example`, subject: bulk ? 'Weekly rates' : `Rate request ${i}`, from: bulk ? 'promo@vendor.example' : 'buyer@customer.example', extra: bulk ? ['List-Unsubscribe: <mailto:u@vendor.example>'] : [] }), { at: base - 7 * 86_400_000 + i * 1_000_000 });
    }
    const store = new MemoryStore({ ...row({ provider: 'google', window_start: new Date(base - 7 * 86_400_000 - 1000), daily_cap: 5000 }), token_ciphertext: '' });
    store.mb.token_ciphertext = tokensFor(store.mb.id, google.accessToken);
    const got: MailItem[] = [];
    const perMinute = new Map<number, number>();
    let seen = 0, passes = 0, worstPacer = 0;
    while (got.length < 540 && passes < 400) {
      const t0 = virtual;
      await pollWithStore(store, store.mb.id, async (i) => { got.push(i); }, { google: gcfg, microsoft: null, now: new Date(virtual), headSkip: newsletter });
      passes++;
      worstPacer = Math.max(worstPacer, pacerFor(store.mb.id).used());
      const spent = google.requests.slice(seen).reduce((a, r) => a + unitsOf(r), 0); seen = google.requests.length;
      perMinute.set(Math.floor(t0 / 60_000), (perMinute.get(Math.floor(t0 / 60_000)) ?? 0) + spent);
      virtual += 30_000;   // the worker's poll interval
    }
    expect(got.length).toBe(540);
    expect(got.some((g) => /Weekly rates/.test(g.subject))).toBe(false);
    expect(worstPacer, 'the pacer\'s rolling minute never passed 3,000').toBeLessThanOrEqual(3000);
    const fullFetches = google.requests.filter((r) => /\/messages\/[^/]+$/.test(r.path) && /format=raw/.test(r.search ?? '')).length;
    const headFetches = google.requests.filter((r) => /\/messages\/[^/]+$/.test(r.path) && /format=metadata/.test(r.search ?? '')).length;
    expect(fullFetches).toBe(540);   // never for the 60 newsletters
    expect(headFetches).toBeGreaterThanOrEqual(600);
    const per = [...perMinute.values()];
    const max = Math.max(...per), total = per.reduce((a, b) => a + b, 0), minutes = (virtual - base) / 60_000;
    console.info(`GMAIL QUOTA RUN: 600 mails, ${passes} passes, ${minutes.toFixed(1)} virtual minutes, ${total} units in all (${(total / minutes).toFixed(0)} a minute on average, busiest minute ${max}, pacer's rolling-minute peak ${worstPacer}); head fetches ${headFetches} x 20, full fetches ${fullFetches} x 60`);
    expect(max).toBeLessThanOrEqual(3000);
    expect(store.mb.failures).toBe(0);
  });

  it('403 "User rate limit exceeded" and 429: back off, resume, lose nothing, never mark the mailbox as broken', async () => {
    for (const status of [403, 429] as const) {
      google.messages = []; google.requests = [];
      const base = virtual;
      for (let i = 0; i < 12; i++) google.add(mime({ id: `q${status}-${i}@s.example`, subject: `Rate ${i}` }), { at: base - 3_600_000 + i * 1000 });
      const store = new MemoryStore({ ...row({ provider: 'google', window_start: new Date(base - 7_200_000) }), token_ciphertext: '' });
      store.mb.token_ciphertext = tokensFor(store.mb.id, google.accessToken);
      const got: string[] = [];
      // 1. a short squeeze: three refusals in a row are waited out inside the same pass (1 s, 2 s, 4 s)
      google.throttle = { count: 3, status };
      const t0 = virtual;
      await pollWithStore(store, store.mb.id, async (i) => { got.push(i.subject); }, { google: gcfg, microsoft: null, now: new Date(virtual) });
      expect(got).toHaveLength(12);
      expect(virtual - t0, 'it waited, with growing pauses').toBeGreaterThanOrEqual(7000);
      // 2. a long squeeze: Google keeps refusing. The pass ends, the mailbox is fine, and the next pass finishes the job
      google.add(mime({ id: `q${status}-late@s.example`, subject: 'Late one' }), { at: virtual - 1000 });
      google.throttle = { count: 100, status };
      const r = await pollWithStore(store, store.mb.id, async (i) => { got.push(i.subject); }, { google: gcfg, microsoft: null, now: new Date(virtual) });
      expect(r.stoppedBy).toBeNull();
      expect(store.mb).toMatchObject({ status: 'connected', failures: 0 });
      expect((store.mb as unknown as { last_error?: string }).last_error ?? null).toBeNull();
      google.throttle = null; virtual += 30_000;
      await pollWithStore(store, store.mb.id, async (i) => { got.push(i.subject); }, { google: gcfg, microsoft: null, now: new Date(virtual) });
      expect(got.filter((s) => s === 'Late one')).toHaveLength(1);
      expect(new Set(got).size).toBe(13);
    }
  });
});
