# OPERATIONS: things to know when running MARSA Spot

Written 6 Dec 2026 (the 3d run). Short notes; the long procedures are in `BACKUP-RESTORE.md` and `e2e-runner.md`.

## Rotating `MAIL_TOKEN_KEY`

`MAIL_TOKEN_KEY` seals the mailbox tokens (see `docs/END-CHECKLIST.md` 1.4) **and** it is the root of the company pepper that keys the "Not for us" mark on a Possible RFQ (an HMAC of the mailbox id and the provider's mail id, per person: `docs/records/INBOX-3B.md`, "Not for us key").

**Effect of a rotation on the second use:** after the key changes, the stored "Not for us" marks no longer match the mails they were made for. **Every Possible RFQ a person dismissed appears again** in their inbox (with the small "Possible RFQ" mark) until they dismiss it again. Nothing is lost and nothing is sent; it is noise to the people. Plan the rotation for a quiet hour and tell the coordinators.

## Rotating any key; sealing stored files

Every key ring (MFA, MAIL, LEARN, WA, FILE) is rotated the same way with `pnpm keys:rotate`; every stored file is sealed with the FILE ring (`FILE_KEY`). Steps, what each ring seals and the one-time `pnpm files:seal`: `docs/records/SEALING.md`. For MAIL, `MAIL_TOKEN_KEY` stays set after a rotation (the section above).

## Gmail pacing

Each Gmail mailbox is read at no more than 3,000 quota units a minute (half of Google's per-user limit of 6,000), counted per call (a full or raw message 60, metadata or minimal 20, a list 5, history 2, labels and profile 1). Over the budget the read stops where it is and the next pass (30 seconds later) goes on. A 403 "User rate limit exceeded" or a 429 is waited out with growing pauses (1, 2, 4, 8 seconds, never more than 16) and, if Google keeps refusing, ends the pass without marking the mailbox broken. Interactive reads in the inbox are not paced (they are a person's clicks) but use the same backoff. `docs/END-CHECKLIST.md` 3.9.
