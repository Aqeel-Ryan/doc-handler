# SEALING: what is sealed, how, and how a key is rotated

Round 5.2 (9 Dec 2026). The owner's order: "Every stored file (partner-reply files, quotation and hand-over PDFs, logos, WhatsApp media, uploads) is sealed in storage the same way, with keys from the existing key ring. Key rotation covers every sealed store, including learning secrets. Test a rotation." Decisions touched: 13 (nothing about ordinary mail is stored: unchanged), 33 (WhatsApp text and files kept encrypted), 47 (the company's own data kept clean; the export never writes a sealed column).

Code: `packages/kernel/src/keyring.ts` (the key rings), `packages/kernel/src/sealed-files.ts` (the file sealing and the sealed store), `packages/kernel/src/key-rotation.ts` (the registry of sealed columns, the re-seal and the rotation), `tools/scripts/keys-rotate.ts` (the operator's command), migration `0074_key_rotation.sql`.

## 1. The key rings

Every ring is the same mechanism (keyring.ts): AES-256-GCM, 32-byte keys from the environment, several keys loaded at once, one ACTIVE. A record names the key id that sealed it, so old records open with their own key while new ones use the active key.

| ring | environment | seals |
|---|---|---|
| MFA | `MFA_KEY`, `MFA_KEYS`, `MFA_KEY_ACTIVE` | two-step sign-in secrets |
| MAIL | `MAIL_TOKEN_KEY`, `MAIL_TOKEN_KEYS`, `MAIL_TOKEN_KEY_ACTIVE` | mailbox tokens (Google, Microsoft) and IMAP passwords |
| LEARN | `LEARNING_KEY`, `LEARNING_KEYS`, `LEARNING_KEY_ACTIVE` | the per-company learning secret |
| WA | `WA_TOKEN_KEY`, `WA_TOKEN_KEYS`, `WA_TOKEN_KEY_ACTIVE` | WhatsApp message text, numbers, profile names, the lines' token, app secret and webhook key |
| FILE (new in 5.2) | `FILE_KEY`, `FILE_KEYS`, `FILE_KEY_ACTIVE` | every stored file |

`<RING>_KEY` is loaded under the id `default`; `<RING>_KEYS` is `id=base64,id=base64`; `<RING>_KEY_ACTIVE` names the id that seals new records (default: the first id listed, else `default`).

## 2. Sealed database columns (the rotation's registry, `SEALED_COLUMNS`)

Each value is `v3.<key id>.<iv>.<tag>.<ciphertext>`, bound to its row (the row address is in the additional data: copied to another row or company it does not open). Older formats (v1, v2: not bound, or no key id) still open and are bound by the rotation.

| ring | table.column | bound to |
|---|---|---|
| MFA | `user_mfa.secret_ciphertext` | `mfa:<user id>` |
| MAIL | `mailbox.token_ciphertext` | `mailbox.token:<mailbox id>` |
| MAIL | `mailbox.password_ciphertext` | `mailbox.password:<mailbox id>` |
| LEARN | `learning_secret.sealed` | `learning_secret:<company id>` |
| WA | `whatsapp_connection.token_sealed`, `.app_secret_sealed`, `.webhook_key_sealed` | `whatsapp_connection.<token, app_secret, webhook_key>:<id>` |
| WA | `wa_party.number_sealed`, `.profile_name_sealed` | `wa_party.<number, profile_name>:<id>` |
| WA | `wa_message.body_sealed` | `wa_message.body:<id>` |
| WA | `whatsapp_identity.number_sealed` | `whatsapp_identity.number:<id>` |
| WA | `wa_staff_event.number_sealed`, `.body_sealed` | `wa_staff_event.<number, body>:<id>` |
| WA | `wa_staff_press.body_sealed` | `wa_staff_press.body:<id>` |

Mail text is not stored (decisions 13 and 33), so there is no sealed mail-body column. `tools/dev/sealed-store-structure.unit.test.ts` fails when a migration adds a `*_sealed` or `*_ciphertext` column, or the code seals with a WhatsApp bind, that the registry does not list, or when a registered bind differs from the one the code uses.

Not rotated by this (they are not sealing keys): `WA_PHONE_KEY` (the keyed hash a number is found by), the per-company learning secret itself (only the key that seals it), `INTERNAL_PROXY_SECRET`. The "Not for us" pepper is derived from `MAIL_TOKEN_KEY` (section 6).

## 3. Stored files: one sealing

Every file goes through `SealedObjectStore` (sealed-files.ts): sealed on put, opened on get. The API, the worker, the browser-test door and the e2e seed wrap their raw store once (`sealedObjectStore(objectStoreFromEnv(...))`); the structural test fails when product code builds a raw store without the wrapper, reaches past it (`.raw.put/get`) outside the rotation job, or seals a file by hand.

The sealed object: `\x89MSF\r\n\x1a\n` | format 1 | key id length | key id | iv (12) | tag (16) | ciphertext. AES-256-GCM, FILE ring, additional data `marsa:FILE:<key id>:<company>:<object key>`: bound to the object key and its company (the second part of every key the product writes). A key that names no company is refused. The bucket only ever holds ciphertext, typed `application/octet-stream`; the type a file is served with comes from its row or its bytes, as before.

| what | object key | written by | read by |
|---|---|---|---|
| partner-reply files | `partner-replies/<company>/<reply>/<file>-<name>` | `packages/sourcing/src/service/replies.ts` (worker intake; API sourcing and link-partner) | `apps/api/src/modules/sourcing/sourcing.controller.ts` (download), `replies.ts` (text files read) |
| quotation PDFs | `quotes/<company>/<quote>/v<n>.pdf` | `packages/quoting/src/quotation/service.ts` (API quotation and review) | `quotation/service.ts` `quotationPdf` (download), `apps/api/src/modules/send/send.controller.ts` (attachment at Send) |
| hand-over PDFs | `handover/<company>/<rfq>/<kind>-<sha>-<time>.pdf` | `apps/api/src/modules/outcome/outcome.controller.ts` | `send.controller.ts`; swept by `packages/outcome/src/service/handover-files.ts` |
| partner protection document | `company-documents/<company>/partner-protection/<id>.pdf` | `apps/api/src/modules/booking/protection-document.controller.ts` | `send.controller.ts` |
| footer logos | `footers/<company>/<user>/<id>.png or .jpg` | `apps/api/src/modules/footer/footer.controller.ts` | `footer.controller.ts` (served as a data URL), `packages/kernel/src/footer.ts` (into drafts) |
| company logo on the quotation | `company_branding.logo_key` (no writer yet) | none | `quotation/service.ts` `quotePdfData` |
| WhatsApp files | `whatsapp/<company>/<media row>` | `packages/intake/src/whatsapp/media.ts` (worker) | `media.ts` `openMedia` (API chat file route and "Read") ; deleted by `whatsapp/purge.ts` |

Uploads that are not stored, so there is nothing to seal: rate sheets (read in memory into rate lines), "Read an image" (read in memory, nothing kept), compose attachments (held by the mail provider's draft), mail attachments shown from a mailbox (fetched each time). A new stored kind must use a `<kind>/<company>/` key (the structural test lists the prefixes: `FILE_PREFIXES`).

WhatsApp files moved onto this sealing: `media.ts` now puts the plain bytes into the sealed store and never writes to a store that does not seal. Files kept before 5.2 (sealed with the WA ring, bound to `wa_message.media:<row>`) are BOTH still read (the sealed store opens them with the WA ring) AND migrated (the one-time sealing below moves each to the FILE ring), so nothing breaks between the deploy and the migration.

### The one-time sealing of files stored before 5.2: `pnpm files:seal`

**IRREVERSIBLE: `pnpm files:seal` and every FILE rotation PERMANENTLY DELETE the older versions of each object in the versioned bucket**, once the object's new sealed copy has been read back and opened (an older version is the plain or old-key copy, so it must go). That cannot be undone: **take a mirror (backup copy) of the bucket first** (END-CHECKLIST 2.6) and keep it until the run is COMPLETE and checked.

Walks the whole bucket. For each object: under the active FILE key already: left (its older versions are still removed); a plain file: sealed; a WhatsApp file sealed the round 4.3 way: opened with the WA ring and sealed with the FILE ring; sealed with another FILE key: sealed again. Each new copy is read back and opened before the object's older versions are deleted, and only the versions OLDER than the copy that was opened or read back are deleted (`purgeOlderThan`), and only while that copy is still the newest: if the product wrote since, or the store gave no version id for the write, nothing is deleted, the object is counted changedMeanwhile and the next run finishes it. An object whose version id is missing on read (an unversioned bucket) is treated as having none: it is never cleaned up by id.  Nothing is deleted when: the latest copy does not open (an older version may be the only good one: counted unreadable); the read-back does not open or differs (unreadable); a WhatsApp record does not open with the loaded WA keys (unreadable, never sealed as if it were plain); the product wrote the object meanwhile (the version read is checked just before the write, and the job's copy must sit directly on it just after: otherwise the job's copy is deleted again, the product's stays latest, counted changedMeanwhile). An object no product row holds is not touched, listed, and keeps the run from being COMPLETE. A hand-over PDF with no `message_file` row is deleted by the hand-over sweep after its grace hour. A WhatsApp object with no `wa_media` row is NOT deleted by any purge (the WhatsApp purge walks rows, not the bucket): it stays until someone removes it, keeps FILE from COMPLETE and keeps the old WA key from retiring (this fails safe; remove such an object by hand after the bucket mirror, END-CHECKLIST 1.4c; a WhatsApp orphan sweep is a proposal, REVIEW-LATER). An object whose key names no company is not touched and is listed (known: the old e2e seed key `e2e/<reply>/rates-photo.jpg` in the e2e bucket, and the MinIO unit test's own test buckets `t/...`; none in a product bucket). Idempotent and resumable (a re-run skips what is done); one `keys.files_sealed` audit entry per company changed; the run is recorded in `key_rotation`.

After it has run and reported COMPLETE, set `FILES_REQUIRE_SEALED=1` on the API and the worker: a plain object is then refused instead of served.

## 4. Rotating a key (any ring), for the operator

The old key stays loaded until the re-seal has completed; nothing is retired while anything uses it. Run on a machine with `DATABASE_OWNER_URL` (the owner role: the app role may not update every sealed column) and, for FILE, the bucket settings.

1. **Status:** `pnpm keys:rotate -- status` prints, per ring, how many records name each key id, and how many are unbound or unreadable (every record is opened).
2. **New key:** `pnpm keys:rotate -- new-key --purpose <RING> --id <new id> --out <file>` writes `id=<32 random bytes, base64>` to a NEW file of mode 0600 (never to the screen). Put that entry in the secret store: add it to `<RING>_KEYS` (keep the old key where it is), set `<RING>_KEY_ACTIVE=<new id>`, delete the file.
3. **Restart** the API and the worker. From now on new records use the new key; old ones still open.
4. **Re-seal:** `pnpm keys:rotate -- run --purpose <RING>`. It seals every record of the ring again under the active key (for FILE: every stored object, as in section 3), in batches that commit on their own, with one `keys.resealed` / `keys.files_sealed` audit entry per company. It ends with COMPLETE (nothing of the ring uses another key) or NOT complete with what is left (exit code 1): run it again; a record no loaded key opens needs its key loaded first. A run that stopped half way is carried on by the next.
For **WA**, the count also takes in the WhatsApp files still sealed with the WA ring in the bucket (kept before round 5.2): a WA rotation is not COMPLETE, and its old key is not retired, while any is left (opening or not). Run `pnpm files:seal` to COMPLETE first. The WA ring therefore needs the bucket settings too. For **FILE**, take a bucket mirror first (section 3: older versions are deleted).

5. **Retire:** `pnpm keys:rotate -- retire --purpose <RING> --key <old id>` counts again from scratch and refuses while anything still names the old key or the ring is not complete; then it records the retirement (`key_rotation.retired_keys`, a `keys.retired` audit entry in every company).
6. **Remove** the old key from `<RING>_KEYS` (or `<RING>_KEY` if it was `default`), restart, and run `status` once more.
7. **Keep the retired key offline** until the last database backup and bucket mirror made before the rotation has expired: those copies are sealed with it.

## 5. The test of a rotation

`packages/kernel/test/key-rotation.db.test.ts`: two companies seeded with a record in EVERY registered column (some unbound) and files of every kind in every shape (plain, WA-sealed, old FILE key, an object with an older version). Every ring gets a new active key and is rotated; then, with ONLY the new keys loaded, every record and file opens, every record is bound and names the new key, no older object version is left, the old keys are unused and retire (MAIL's `MAIL_TOKEN_KEY` excepted, section 6), the audit holds counts and never a value, and a second run changes nothing. A file run that stops half way is finished by the next; an object outside any company is left and listed. `packages/kernel/test/sealed-files.unit.test.ts` covers the format, the binding, the legacy reads and `FILES_REQUIRE_SEALED`.

## 6. Things to know

- **MAIL and the "Not for us" marks.** `MAIL_TOKEN_KEY` is also the root of the pepper that keys the "Not for us" marks (`docs/ops/OPERATIONS.md`). The rotation re-seals the mailbox tokens and passwords, but `retire` refuses the key that is `MAIL_TOKEN_KEY`: keep `MAIL_TOKEN_KEY` set (it seals nothing once the rotation is complete). Changing it changes every person's dismissals, as OPERATIONS.md says.
- **A file that does not open** (a key that is not loaded, a changed object, or a plain object while `FILES_REQUIRE_SEALED=1`) is answered with its own error, `file_not_openable` (500: "This stored file cannot be opened on this server ... ask your Admin"), never with "storage is not answering ... nothing was lost". No FILE key at a write: `files_not_sealable` (503).
- **No FILE key, no files.** Without `FILE_KEY` the API and the worker start with file storage off (as with no bucket): partner replies are kept as text without their files, a quotation cannot be drafted, WhatsApp files are not kept. Development `.env` files need `FILE_KEY` too.
- **Backups.** The bucket mirror and the database dump hold sealed data only, but sealed with the keys of their day: keep every key that sealed something in a backup you may restore (section 4, step 7).
