---
type: record
status: stale
summary: "Last run of the Connect-a-mailbox browser check (tools/dev/connect-check.ts), 24 Oct 2026."
known-issues:
  - "Old run; re-run the script for a current result"
tags: [marsa/ui, marsa/mail, marsa/eval]
---
# Connect a mailbox: browser check

Run 2026-10-24 23:17 UTC with `pnpm exec tsx tooling/connect-check.ts` against the dev app. 16 of 16 passed.

| Check | Result | Detail |
|---|---|---|
| 1360: Account offers "Connect Zoho or another mailbox" | PASS |  |
| 1360: no sideways scrolling | PASS | 0px |
| 1360: every control at least 44 px tall | PASS | [] |
| 1360: app password is masked | PASS | password |
| 1360: the four presets are offered | PASS | Zoho: personal or free organisation / Zoho: paid organisation (custom domain) / Zoho: another region / Another mail host |
| 1360: a zoho.com address picks the personal preset and fills the servers | PASS | {"imap":"imap.zoho.com","imapPort":"993","smtp":"smtp.zoho.com","smtpPort":"465","user":"test.person@zoho.com"} |
| 1360: Zoho steps shown beside (or below) the form | PASS |  |
| 1360: Test connection button | PASS |  |
| 390: Account offers "Connect Zoho or another mailbox" | PASS |  |
| 390: no sideways scrolling | PASS | 0px |
| 390: every control at least 44 px tall | PASS | [] |
| 390: app password is masked | PASS | password |
| 390: the four presets are offered | PASS | Zoho: personal or free organisation / Zoho: paid organisation (custom domain) / Zoho: another region / Another mail host |
| 390: a zoho.com address picks the personal preset and fills the servers | PASS | {"imap":"imap.zoho.com","imapPort":"993","smtp":"smtp.zoho.com","smtpPort":"465","user":"test.person@zoho.com"} |
| 390: Zoho steps shown beside (or below) the form | PASS |  |
| 390: Test connection button | PASS |  |

Screenshots: `connect-mailbox-1360.png`, `connect-mailbox-390.png`.
