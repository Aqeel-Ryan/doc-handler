# Proposal: a lock an outsider cannot use against the genuine person

**BUILT in round 2.1 of batch 2 (7 Dec 2026, ordered by the coordinator; all three parts, with this document's own recommendations as the defaults; see `docs/records/rounds/ROUND-2.1-SURVEY.md` (d) and `docs/records/HARDENING-LIMITS.md`).** Originally: PROPOSAL, nothing built (5 Dec 2026). Owner: "an outsider who knows an address must not be able to keep that person out; count failures per address and network source; a correct password with the second factor still gets in."

**Today** (`packages/access/src/signin-throttle.ts`, HARDENING-LIMITS.md): per (address, source) 3 free tries then 4 s doubling to 15 min; per source 30 failures / 10 min; **per account 10 failures from anywhere in 15 min lock it for 15 min for everyone, a right password included**; 5 wrong codes per account lock the code step 15 min. The last two are the hole: repeating them keeps the person out for ever.

## Recommended rule
**Terms.** Source = `x-spot-client-ip` (IPv6 counted per /64). Pair = (address typed, source). *Known device* = browser holding a device cookie issued to that account after a full sign-in (password and code): 60 days, `HttpOnly`, `Secure`, random 32 bytes, only its SHA-256 kept (new table `signin_device`, dropped on password change). *Known source* = a source with a full sign-in on that account in 60 days (hash, at most 10 per account). Known = either.

| Count | Limit | Effect |
|---|---|---|
| Pair | unchanged: 3 free, then 4 s ... 15 min; right password clears that pair | delays that source only |
| Source, all addresses | unchanged: 30 failures / 10 min | stops that source |
| Known device, per (address, device) | same delays, counted on the device | an outsider on the same network cannot slow it |
| Account, failures from not-known sources | 10 in 15 min = **attack state for 30 min**, renewed by each failure | refuses nobody by itself; only changes how unknown sources are treated |

The old "10 failures lock everyone" is removed. A wrong password from an unknown source writes only to the attacker's own pair and source: it never touches the genuine person's pair, device or source. An address with no account is counted the same way (hashed address), so words and waits stay identical.

**Order of checks, before any password is tried:** (1) source (trusted header, below); (2) known device for this address: use the device counter, skip 3 and 4; (3) source limit; (4) pair delay; (5) in attack state, an unknown source on an account with **no second factor** takes one turn from a shared budget of **10 password checks / hour for all unknown sources together**; when used up it is refused unchecked, one sentence, same for a ghost address ("Too many tries on this account from new places. Sign in from a device you have used before, or try again later."); (6) only then the password is verified.

**Right password plus second factor still gets in.**
- *Account with a second factor* (all Owners must have one: force the setup before the first page after an invite): in attack state the password step is not capped by the shared budget (a right password alone opens nothing). The code is the gate: 5 wrong per challenge (as today), 5 per (account, source) / 15 min, and 10 / hour from unknown sources together. A correct code passes whenever those are not used up; known devices have their own code counter and are never blocked by an unknown source's wrong codes.
- *Account with no second factor yet:* the password is the only factor, so the shared budget in (5) is the only brake on a many-source guesser (10 / hour, 240 / day however many sources). A known device is unaffected.

**Distributed attacker.** k sources give about 3k free first guesses before the attack state starts. After that: no second factor, the shared budget caps him; with one, a guessed password opens nothing and the code budget caps the rest. Also needed, separately and not built: longer minimum password and a refusal of the commonest passwords.

**Trusted source.** `x-spot-client-ip` only with `x-spot-proxy-secret` equal to `INTERNAL_PROXY_SECRET` (constant-time), else the socket address (`clientIp`, `apps/api/src/common/auth.guard.ts`). `X-Forwarded-For` never read. Add: production refuses to start without `INTERNAL_PROXY_SECRET` (`assertSafeAuthConfig`); without it everyone is the proxy's address and every count merges.

**Audited:** `auth.sign_in_failed` (+ `known`, pair count), `auth.sign_in_attack_started` (replaces `auth.sign_in_locked`; counts and sources, no password), `auth.sign_in_budget_exhausted` (once an hour), `auth.signed_in` (+ `known_device`, `new_source`), `auth.mfa_failed`. **Told, in the app only, no mail:** the person at their next sign-in (the notice built this round, reworded): "Someone tried to sign in to your account N times from n sources. They did not get in; your own sign-in was not blocked", plus "You signed in from a new place" when it applies; the Owner (Admin later) gets the existing in-app alert; a refused person sees the sentence in (5).

## Rejected
1. Keep the account lock, shorter or higher: same hole, shorter. 2. Per pair only: no detection of a many-source spray, no notice, 3k unseen guesses. 3. Account-wide growing delay: slows the right password too. 4. CAPTCHA or proof of work: third party, hurts phones. 5. Unlock or alert by email: Spot sends no mail by itself. 6. Allow-list of addresses: people travel, phones change network; the device cookie does it better.

## Tests
Known device signs in at once after 20 wrong passwords from other sources; unknown source with right password and code gets in during attack (second factor on); without second factor the 10 checks pass, the 11th is refused unchecked, a known device passes; wrong passwords from source B never change source A's pair or wait; ghost and real address give identical sentences and waits in attack state; unknown-source wrong codes use up 10 / hour while a known device's code still passes; 30 parallel guesses stay bounded; IPv6 /64 grouping; forged header without the secret ignored; production start refused without the secret; device token revoked on password change; audit entries and notice appear once, outbox empty.

## Residual risks
1. A genuine person on a new device and network, account without a second factor, can be refused while an attack lasts (remedy: force the second factor, use a known device). 2. In attack state an observer can tell an address has a second factor (it is not capped), so that it exists. 3. An attacker who already knows the password can use up the unknown-source code budget and keep new places out an hour at a time; known devices are untouched. 4. A botnet still gets about 3k free first guesses; strong passwords and the second factor, not the lock, are the answer. 5. People behind one office address share a source; the cookie helps unless cookies are cleared. 6. A stolen device cookie skips delays (not password or code). 7. More state (a table, a cookie) and a rule harder to explain than "10 and you are locked".
