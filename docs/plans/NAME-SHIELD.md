# Name shield: one gateway for every model call

Written 5 Dec 2026. A plan, no code. It answers decision 28 ("customer names are replaced before text goes to the model and put back on return") and widens it to the owner's spec: customers, contacts, consignees, shippers, partners, the sender's display name, email addresses, phone numbers and the company's own name.
Marks: `[verified file:line]` was read in this repo. `[unverified]` was not checked or comes from outside the repo. Sizes: S = 1 to 2 days, M = 3 to 5, L = 6 to 10.

## 0. What this is and is not

**It is** a reduction of what the model sees. Every request is rewritten by rules, with no model, so that the names of people and companies already in our records, and every email address and phone number, leave as placeholders; the answer comes back with placeholders and the gateway puts the real values back before any code sees them.

**It is not**
- Anonymity. Shipment details still go: ports, cargo, weights, dates, prices, currencies, references. Lane plus cargo plus date can identify a customer to someone who knows the trade.
- Complete. Rules cannot find a company named for the first time in free text, a name inside an image, or an unusual spelling or an Arabic form of a known name (section 7). The plan says what closes each gap and what it costs. Those are not built until the owner chooses.
- A substitute for the decision on where model processing runs (data residency) or on the provider's retention terms.

**What the plan assumes about the provider.** The standard API terms: inputs and outputs are deleted from the provider's backend within 30 days, unless a zero-data-retention (ZDR) arrangement is agreed; content flagged by the provider's safety systems can be kept longer (a third-party page says up to 2 years: check the provider's own page). Pages to read before the owner signs off:
- https://platform.claude.com/docs/en/manage-claude/api-and-data-retention (API and data retention, ZDR)
- https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data (30-day default and the exceptions)
- https://privacy.claude.com/en/articles/8956058-i-have-a-zero-data-retention-agreement-with-anthropic-what-products-does-it-apply-to (which products ZDR covers)
Whether training on API data is excluded, and where the provider processes it, are `[unverified]` here: read the commercial terms. The shield lowers what is exposed under those terms; it does not change them. `Residency: live modes send the mail text to Anthropic's API` is already the first comment in `packages/llm/src/claude-json.ts:15` [verified].

## 1. The inventory: every model call

One transport exists: `client.beta.messages.create` at `packages/llm/src/claude-json.ts:100` [verified]. Everything else reaches it through the `JsonReader` interface (`packages/kernel/src/json-reader.ts:11`, `readJson`). No other provider SDK, `fetch` to a model host or OCR service exists in `apps/`, `packages/`, `tools/` (grep of `anthropic`, `readJson`, `fetch(` over the three trees) [verified]. `packages/filetext` reads text layers only: "no OCR, no rasterising" (`extract.ts:5`) [verified].

### 1.1 Product call sites (6 sites, 10 task names, 1 transport)

| # | Site | Task (model) | What the model is given | Names in it |
|---|---|---|---|---|
| 1 | `packages/intake/src/read/enquiry.ts:198` (`askModel`, shared) | called from the four rows below | `Received <date>` plus up to 8000 chars | see below |
| 1a | called at `enquiry.ts:224` | `enquiry` (Haiku) | `From: <display name> <address>`, subject, body (`enquiryModelText`, `enquiry.ts:~230`) | sender name and address, signature, quoted history, customer, contacts, consignee |
| 1b | called at `intake/src/read/plain-request.ts:105` | `plain-request` (Haiku) | subject and body of an inside mail or a pasted request (`plainModelText`) | customer, contact, addresses; forwarded names |
| 1c | called at `intake/src/read/classify.ts:73` | `mail-classify` (Haiku) | `From: name <addr>`, subject, body (`classifyModelText`, `classify.ts:51`) | as 1a |
| 1d | called at `answers/src/read/reader.ts:81` | `customer-answer` (Haiku) | subject and the new text of the customer's answer (`answerModelText`, `reader.ts:42`) | customer, contact, signature |
| 2 | `sourcing/src/quote/read.ts:18` (called at `read.ts:45`) | `partner-quote` (Sonnet) | asked-for line, subject, new text, up to 20000 chars of attachment text (`modelText`, `quote/text.ts`) | partner company, contact, our staff, addresses, phones. The product never puts the customer in a partner request (`0007_sourcing.sql:2`) [verified] |
| 3 | `vision/src/read.ts:59` | `vision-read` (Sonnet) | the images and PDFs whole, plus a label list of file names | names inside the image: cannot be shielded by rules |
| 4 | `vision/src/enquiry.ts:152` | `vision-read` (Sonnet) | the images and PDFs whole | customer, consignee, shipper, notify inside the image |
| 5 | `aqeel/src/service/ask.ts:87` (the `model()` closure) | called at `ask.ts:96`, `:150`, `:196` | | |
| 5a | `ask.ts:96` | `aqeel-plan` (Haiku) | the question, the last 3 earlier questions, the known-id list with partner names (`plan.ts planTask`) | whatever the person typed; partner names |
| 5b | `ask.ts:150` | `aqeel-answer` (Haiku) | question, tool results as JSON (customer, partner, assignee names, emails), outside mail text inside `<untrusted>` (`present.ts answerTask`) | many |
| 5c | `ask.ts:196` | `aqeel-polish` (Haiku, off by default: `aqeel_polish_enabled`, `ask.ts:~199`) | the person's own note | any |
| 6 | `packages/signals/src/read/mood.ts:78` (`readMood`, called from `apps/worker/src/mood.ts:28`; added in step 3b, decision 37 item 3) | `mood-read` (Haiku; not in the `routing.ts` table, so an unknown name routes to the small tier) | the NEW text of one customer mail on an RFQ (`moodMailText`: quoted history stripped, cut at `MOOD_TEXT_MAX`) plus a language hint and, when there are any, earlier customer mails on that request (`moodModelText`); RFQ customer mail only, never ordinary mail; the text is handed over in memory and not stored | customer, contact, signature, sender names written in the mail's own words; no `From:` line and no address list, but a name can sit in the new text. Name shielding must cover it (the gateway wraps it like the others) |

Entry points that reach these sites (so the gateway needs a company in context, which `runWithUsage({tenantId})` already gives them) [verified]: `apps/worker/src/intake.ts:88` (every inbound mail: enquiries, classify, inside forwards and plain requests, partner replies, customer answers, image reads); `apps/api/.../rfqs.controller.ts:240` (paste read) and `:263` (image upload read); `triage.controller.ts:59,86` (RFQ from a card); `sourcing.controller.ts:132,138` (paste and re-read a reply); `aqeel/service/tools.ts:445` (`prepare_rfq_from_text`, a plain-request read of pasted text). Not yet confirmed that every one of these sets the tenant in `runWithUsage` `[unverified: confirm in step 1]`; the gateway refuses a call with no company (section 2.3).

### 1.2 Everything else that touches the model class

| What | Where | Passes the gateway? |
|---|---|---|
| The reader factory | `packages/llm/src/from-env.ts:17` builds the one `ClaudeJsonReader` for the API and the worker (`apps/api/src/main.ts:13`, `apps/worker/src/main.ts:19`) | Becomes the gateway (step 1) |
| `ClaudeJsonReader` constructed in 10 scripts | `tools/scripts/record-cases.ts:59-60`, `record-answer-cases.ts:33-34`, `record-partner-cases.ts:48-49`, `record-partner-heldout.ts:67-68`, `record-partner-fresh.ts:67-68`, `record-image-cases.ts:56,59`, `record-aqeel-cases.ts:33`, `heldout-table.ts:133`, `coverage-unanswered-check.ts:27`, `record-cassettes.ts:34` (via `recordCassette`, `llm/src/record.ts:15`) | Must go through the gateway factory, with a fixture dictionary (step 6) |
| `anthropicClient`, `cappedClient` | `claude-json.ts:32`, `capped.ts:11` (used by the same scripts, "the product never uses it") | Stay, but only as the injected `client` of the gateway; moved out of the public index |
| Test doubles | `apps/api/src/modules/aqeel/fake-aqeel.ts`, `rfqs/fake-vision.ts`, `apps/worker/src/fake-vision.ts`; switched on only by `E2E_FAKE_AQEEL=1` / `E2E_FAKE_VISION=1` and `NODE_ENV !== 'production'` (`fake-aqeel.ts:7`, `fake-vision.ts:8`) [verified] | Never reach a model; they sit above the interface. The e2e canary of section 9 runs through them too |
| Usage log | `llm/src/usage.ts` writes task, model, tokens, cost, never text [verified] | Unchanged |

Total: **6 `readJson` call sites in 5 packages (intake, answers, sourcing, vision, signals) plus the Aqeel closure with 3 tasks, 10 task names (the 9 of `routing.ts:9` and `mood-read`, which that table does not list), 1 real transport, 10 scripts.** Counting the shared helper once, the model is asked from 10 places. (Before step 3b this read 5 sites in 4 packages and 9 places; the mood read is the one new site. The mood hook is reached from the worker's intake pass, `apps/worker/src/intake.ts:88`, so it is one of the existing entry points; `[unverified]` that `runWithUsage` has the tenant set on that path, to be confirmed in step 0 with the others.)

## 2. The gateway

### 2.1 Shape

A new package `packages/shield` (pure: dictionary, matching, placeholders, restore, scan; no database, no network) and a thin `ShieldedReader` in `packages/llm`:

```
reader code  ->  ShieldedReader.readJson(task)  ->  [shield task.text]  ->  raw ClaudeJsonReader  (cassette key = hash of the SHIELDED task)
             <-  [restore + scan]  <-  answer with placeholders  <-
```

`ShieldedReader implements JsonReader`, so none of the 6 call sites changes shape. It does, per call: (1) take the tenant from `currentTenant()` (`usage.ts:48`); (2) get that company's dictionary (section 3.3); (3) shield `task.text` only (instructions are fixed text, schemas are ours; a test asserts no dictionary name appears in any instruction); (4) call the raw reader; (5) walk every string in the answer, restore, scan (section 5); (6) return restored JSON. The mapping is a local variable of that call (section 8.2).

### 2.2 How a new call cannot bypass it

Five layers; each one alone can be bypassed, the five together make it deliberate and visible.
1. **One public factory.** `@spot/llm` exports `createGateway(...)` and `jsonReaderFromEnv` (which returns the gateway). `ClaudeJsonReader`, `anthropicClient`, `cappedClient` move to `packages/llm/src/raw/` and leave the package index. Recording scripts import `@spot/llm/record`, which builds a gateway around a capped client.
2. **A runtime brand.** The raw reader's constructor demands a token only `createGateway` can mint (a module-private symbol); a `new ClaudeJsonReader` anywhere else throws at start-up. Its `readJson` accepts only a `ShieldedTask` (a branded type that `shieldTask()` returns).
3. **Lint.** `no-restricted-imports` in `eslint.config.mjs` (the file already has this rule type, `eslint.config.mjs:13` [verified]) for `@anthropic-ai/sdk` and `**/llm/src/raw/**`, with an override allowing only `packages/llm/src/gateway*.ts`, `packages/llm/src/raw/**` and `tools/scripts/**`.
4. **A boundary test** (`packages/llm/test/boundary.unit.test.ts`) that reads every `.ts` file outside `node_modules` and fails on: `@anthropic-ai/sdk`, `api.anthropic.com`, `beta.messages`, `new ClaudeJsonReader`, other providers' SDK names (`openai`, `@google/generative-ai`, `mistral`, `cohere`, `ollama`), unless the file is on a short allow-list. A new model call therefore needs an owner-visible edit of that list.
5. **A network guard in the test setup.** The vitest and e2e setup replaces `globalThis.fetch` (and the SDK's HTTP agent, `[unverified: which one the installed SDK version uses]`) with one that throws for any model host unless the call comes from the gateway's injected client. Tests also run with `LLM_MODE=replay`, so nothing live happens by accident.

A sixth, optional, ops layer: an egress allow-list on the server permitting the model host from the API and worker only. It cannot tell the gateway from other code in the same process, so it is a backstop, not a guarantee.

### 2.3 Fail closed

- No company in context, no dictionary, a dictionary load error, a placeholder-looking string already in the mail (section 5.3), or a shield error: the call is **not made**; `failures` goes up so callers do not read it as the model's opinion (the contract in `json-reader.ts:15`), and the rules read the mail or a card goes to a person, as today for a failed call. A mail with no company records yet is not an exception: emails and phones are still shielded.
- A mode switch `SHIELD=off` does not exist in production code. Tests that need the unshielded path build the gateway with an empty dictionary and `rules: ['none']` in test code only (the boundary test forbids that option name outside `test/`).

## 3. What is found, by rules alone

### 3.1 Entity classes and placeholders

Per-class counters, in order of first appearance in that request: `CUSTOMER_1`, `CUSTOMER_2`, `PARTNER_1`, `PERSON_1`, `PARTY_1` (consignee, shipper, notify, `rfq_party`), `OWN_COMPANY_1`, `EMAIL_1`, `OWN_EMAIL_1`, `PHONE_1`, `DOMAIN_1`. (The owner's examples number across classes; per class reads better and loses nothing. Default: per class.) Numbers depend only on the order of the text, so the same input always gives the same output (needed for cassettes, section 10).

What a placeholder maps to (in memory, one call): the class, the **surface string as it appeared in the text** (first one seen), every other surface that was folded into it, and the record id it matched. Restore writes back the first surface, not the record's canonical name. Reason: every reader checks that a value appears in the mail (`appearsIn`, `ground.ts:15`; `emailAppears`, `ground.ts:20`); the written form passes that check by construction, and `matchCustomer` (`customer-match.ts:35`) then maps it to the record exactly as today, using `normaliseCompany` (`customer-match.ts:21`). A customer the model returns as `CUSTOMER_1` therefore reaches the same record the unshielded run would have reached.

### 3.2 What the dictionary holds (from the company's own records)

| Class | Source [verified in migrations] | Forms indexed |
|---|---|---|
| CUSTOMER | `customer.name`, `name_norm` (`0001_spot.sql:375`) | full name as written; name without legal suffix (`normaliseCompany`); with and without `ال`; Latin and Arabic script if both stored |
| PERSON | `customer_contact.name` (`0001_spot.sql:398`), `freight_partner.contact_name` (`0007_sourcing.sql`), `app_user.display_name` and `handle` (`0001_spot.sql:185`), the sender's display name of this mail | full name; first + last; first name alone only with a cue (3.4); each token of the sender's display name |
| PARTNER | `freight_partner.name` (`0007_sourcing.sql:6`) | as CUSTOMER |
| PARTY | `rfq_party.name` (`0025_rfq_parties.sql:7`): consignees, shippers, notify parties of earlier RFQs, plus the labelled lines of this mail (`readParties`, `parties.ts:45`) | as CUSTOMER |
| OWN_COMPANY | `company.name` (`0001_spot.sql:76`) | as CUSTOMER |
| EMAIL | every address in the text by pattern, whether in the records or not; plus all `customer_contact.email`, `freight_partner.emails[]`, `app_user.email` | whole address |
| DOMAIN | domains of the addresses above and `company_domain.domain` (`0001_spot.sql:137`), never a free-mail domain (`isFreeMailDomain`, `identifiers.ts:61`) | the bare domain or `www.` form in signatures |
| PHONE | `customer_contact.phone`; plus the pattern rules in 3.5 | normalised digits |

`rfq_party` grows with every RFQ. Default: distinct names from the last 24 months, capped at 50,000 `[unverified volume]`, plus the parties of the RFQ the call is about.

### 3.3 Matching engine

- **Normalisation** reuses the repo's own folds so shield and readers agree: NFKC, marks and tatweel dropped, alef variants to one alef, ى to ي, ة to ه, Arabic-Indic digits to plain (`foldArabic`, `intake/src/read/arabic.ts:8`; the same set in `port-resolver.ts:~20`; `ARABIC-GROUNDING.md` first paragraph), case folded, accents dropped (`squash`, `ground.ts:11`). A fold keeps an **offset map** back to the original text, so a replacement cuts the original characters, not the folded ones.
- **Structure:** a token trie (Aho-Corasick at word level): each dictionary key is a sequence of folded tokens; the scan walks the folded tokens of the text once, longest match first. Word boundaries are token boundaries (Unicode letter and digit runs), which is correct for Arabic and for names with punctuation (`A.B.C.`, `W.L.L.`).
- **Arabic clitics:** a token starting with و ف ب ل (and the article ال) is tried whole first, then without that one prefix (as the grounding check does, `ARABIC-GROUNDING.md`). The dictionary indexes each Arabic name with and without ال.
- **Longest first, then class priority** (CUSTOMER over PARTNER over PERSON) when two records have the same surface. Two customers with the same short form never disambiguate for the model: both get the same class, the surface is restored as written, and `matchCustomer` still answers "several" as today (`customer-match.ts:50`).
- **Variants of one company in one mail** ("ABC Trading LLC", "ABC Trading", "ABC") that resolve to one record share one placeholder; names of two different records never do.
- **Cache and rebuild** per company in process memory; invalidated by a version stamp (a small `dictionary_version` row bumped inside the services that write customers, contacts, partners, users, parties, domains and the company name) with a 5-minute time limit as backstop. Load runs inside `withTenant` (row-level security applies).

### 3.4 What must NOT be shielded, and the collision rules

Never shielded: ports and places (the resolver's `fullKey`/`looseKey` index and the company's own aliases, `port-resolver.ts`), carrier and airline names, cargo words, units, currencies, Incoterms, container and equipment codes, RFQ references (`RFQ-2026-0042`), dates, figures, the product's own name "MARSA Spot". The place and carrier rules decide the readers' answers (origin, destination, `carrier`, `via_port`), so the model must see them.

How a customer called "Hamad Trading" does not break "Hamad" the port:
1. At dictionary build, each key is tested against a **do-not-shield set**: every port and place key and alias, a carrier allow-list (see the open question, section 12), cargo and unit words, currencies, and a stop-list of common English and Arabic words. A key is marked **needs context** when its full form, or its short form, equals one of those, or is a single token of fewer than 4 letters.
2. The **full name as written** ("Hamad Trading") always matches, longest first. A bare short form ("Hamad") is shielded only when it is not marked needs-context. A needs-context short form is shielded only with a cue: followed by a legal or business word (Trading, Co, LLC, Group, Logistics, ش.م.م, للتجارة), or on a labelled line (`Customer:`, `Consignee:`, `From:`, `Attn:`, `Dear`), or in the signature block. `to Hamad` and `Port of Hamad` stay as they are.
3. A first name alone ("Ahmed") is shielded when it is a token of this mail's sender display name, or follows a salutation or closing cue (Dear, Hi, Hello, Regards, Thanks, Best, Attn, contact, Mr, Mrs, السيد, تحية, مع تحياتي, عزيزي), or is the name of a contact already matched in the same mail.
4. The collision list (keys marked needs-context) is shown to the Owner in settings as a read-only list (not an extra step: it is a report) so a surprising customer name can be seen. [Optional, S.]
Cost of this rule: a customer named exactly like a port, written bare with no cue, leaks. It is a stated gap (section 7, row 6).

### 3.5 Email, domain, phone

- **Addresses:** every address, matched by pattern (`EMAIL_IN_TEXT`, `intake/src/read/text.ts:73`, plus the display-name form `Name <a@b>`), is replaced as a whole by `EMAIL_n` (own domains: `OWN_EMAIL_n`, so the model can still tell "ours" from "theirs", which `plain-request` instructions ask for, `plain-request.ts:~90`). **Domain: decided to hide it inside the address and also hide known counterparties' bare domains** (`DOMAIN_n`), because the domain names the company. Free-mail domains are not shielded as bare words. Cost: the model cannot judge from a domain whether two senders share a company; no reader depends on that, because `sameDomainCustomers` is rules (`customer-match.ts:58`).
- **Restoring an address** is a plain text substitution, so `EMAIL_RE.test`, `emailAppears` and `isInstructionAddress` in `plain-request.ts:~110` run on the real address, because the gateway restores before the reader sees the answer (section 4).
- **Phones:** found by (a) a leading `+` or `00` and 8 to 15 digits with spaces, dots, dashes or brackets; (b) a cue word (tel, mob, mobile, phone, whatsapp, cell, direct, ext, هاتف، جوال، موبايل، واتساب، تلفون) before a 7 to 15 digit run; (c) a match to a known `customer_contact.phone`, by last 8 digits. Arabic-Indic digits are folded first. Excluded so they stay readable: ISO and written dates, figures with a decimal or a unit (kg, cbm, USD), container numbers (4 letters + 7 digits), references (`REFERENCE_RE`), HS codes with cue, booking and B/L numbers with a cue word. Local numbers with no cue and no `+` (for example `4412 3456` in the middle of a sentence) can be missed or confused with a quantity; the exclusion list errs towards not shielding digits that look like cargo. [A small false-negative gap, see section 7.]
- **Sender display name:** the gateway shields the `From:` line pieces wherever they occur (the model text builders write `From: <name> <addr>`, `enquiry.ts:~230`, `classify.ts:51`), plus each name token of 3 or more letters in the whole text, even if the name is not in the records. WhatsApp profile names and numbers are treated the same way (section 11).
- **Own company name:** **default: shield** (`OWN_COMPANY_n`). Reason: the forwarder's identity plus lane plus cargo is information we do not need to send; the model only needs to know "this is us" for plain-request ("not the sender's own company"), which the placeholder class says. The product name stays. Question 3.

## 4. The readers work on shielded text

**Decision: the gateway restores the answer before returning it, and each reader's own checks then run against the original mail text, exactly as today.** The owner's spec says the check "every value appears in the mail" should run on the same shielded text. Both are possible; this is why the plan restores first:
- `restore(shield(text)) == text` by construction, and every placeholder the model returns is checked to be one this call issued, so `appearsIn(restored value, original text)` is true exactly when `appearsIn(placeholder, shielded text)` is true. The two checks are equivalent for a name.
- The readers' other rules need real values: `isInsideAddress(addr)` (`plain-request.ts:~108`), `isInstructionAddress`, `readContactEmail`, `readParties` (rules, labelled lines), `matchCustomer`, the EMAIL regexes, `sameParty`. A shielded address would fail `EMAIL_RE` and never be "inside". Running them on real text and real restored values keeps one code path and no change to the five readers.
- Test (section 9) proves the equivalence on every cassette: the grounding result on the shielded text and on the restored text agree.
If the owner wants the check literally on the shielded text as well, add it in the gateway as a second, redundant check (cheap, M-): **Question 2**.

Per reader, what changes:

| Reader | Change | What to verify |
|---|---|---|
| `enquiry` / `mail-classify` / `customer-answer` | none in the reader; the gateway shields the `From:` line, subject, body | `groundModel` (`enquiry.ts:~140`) still keeps the same fields; the customer, contact, email grounding passes on the restored surface |
| `mood-read` | none in the reader (`readMood`, `packages/signals/src/read/mood.ts`); the gateway shields the mail text; the label's one sentence (at most 300 characters) is restored before it is checked against the mail text and kept | the sentence the model returns, with a name in it as `CUSTOMER_1`, restores to the written surface and still passes the check that it occurs in the mail; a failed call shows nothing (decision 37) |
| `plain-request` | none | `customer_name` returned as `CUSTOMER_1` restores to the written surface; `appearsIn(contact_name)`; `emailAppears(contact_email)`; a forwarded customer's address is `EMAIL_n`, never the company's `OWN_EMAIL_n` |
| `partner-quote` | none | evidence sentences restore and still pass `evidenceIn` (`quote/ground.ts`); 12000-char body and 20000-char attachment slices are cut by the reader before the gateway, so grounding text and shielded text stay in step |
| `vision-read` | see section 7 | |
| Aqeel plan | restore before `checkPlan`; its grounding is against the person's own words (`plan.ts grounded`) which stay real | a partner or colleague name returned as `PARTNER_1` / `PERSON_2` restores to the surface typed |
| Aqeel presenter | restore before `filterAnswer` (`present.ts:~45`), whose address allow-list is built from the real tool data | a restored address that is in our own data survives; an invented one is still `[address removed]` |

**The 300-character and "short sentence" rules** (`SENTENCE` in `quote/model.ts`, `ev = z.string().max(500)`, evidence stored up to 300/400 [verified `LEARNING.md` section 7]) run on restored text, because the gateway restores before zod and the services see only restored values. A restored name can be longer than its placeholder (`PERSON_1` is 8 characters; a name can be 200). An answer that now exceeds a zod limit is read as "no usable answer" and the rules stand, which is today's behaviour for an over-long value. Test with a 150-character company name. [S]

## 5. Output: restore, scan, fail closed

### 5.1 Restore

A deep walk over the parsed JSON: every string value and array item is restored; object keys are not (they are ours). The match is tolerant to what models do to such tokens: case (`Customer_1`), a space or hyphen for the underscore (`CUSTOMER 1`, `customer-1`), and being glued to Arabic letters or punctuation. Replacement uses the first surface. An Arabic answer may put a Latin placeholder inside Arabic text; the gateway adds nothing around it, so right-to-left runs in the restored string are as the name was written.

### 5.2 Guarantee: a placeholder never reaches a screen, a draft, a stored row or a sent mail

Four lines, any one of which stops it:
1. **Issued-only.** After restore, any string that still matches the placeholder pattern (`/\b(?:CUSTOMER|PARTNER|PERSON|PARTY|OWN_COMPANY|OWN_EMAIL|EMAIL|PHONE|DOMAIN)[_\s-]?\d+\b/i`) means the model invented one or mangled one. The gateway returns `null` and counts a failure (`ShieldLeak`, no text in the error). The reader then reads by rules, or the item becomes a card for a person, as for any failed call. A field-by-field drop is not done: a half-restored answer is not trusted.
2. **Branded output.** The gateway returns the answer typed `Restored<unknown>`; the services receive only that. The raw reader is not importable (section 2.2), so there is no way to get unrestored model output into code that stores it.
3. **Egress scan at the doors**, because a placeholder could also come from a bug elsewhere: the same pattern is checked, with a thrown `PlaceholderEscaped`, at (a) the Aqeel `ask()` result before it is stored and returned (`ask.ts` step 7, before the `INSERT INTO aqeel_message`); (b) the draft writers (`rfq_message` inserts and `editRequestDraft`); (c) the mail send door (`mail/src/send-door.ts`); (d) the common `audit()` and `addTimeline()` writers (`kernel/src/audit.ts`, `timeline.ts`) for text fields; (e) the 300-character evidence writers. Each is one call to a shared `assertNoPlaceholder(text)`. A real mail that legitimately contains such a token is exempted only for text the gateway recorded as present in the original input.
4. **A canary test** (section 9) that proves the other three by experiment.

### 5.3 A mail that already contains a placeholder-shaped token

Before shielding, if the original text matches the pattern (`customer 1`, `Person_2`...), the call is refused (fail closed, counted). Rare; the owner can look at the count. The alternative (rename the placeholder family per call) is more code for a case that has not appeared in the 76 mail fixtures `[unverified: not grepped]`.

## 6. Aqeel

What is stored today [verified `0027_aqeel.sql`, `ask.ts`]: `aqeel_message.text` holds the person's question (pasted blocks replaced by their length, 4000 chars) and the answer (the answer of a turn that read mail is replaced by "(a summary of mail, not kept)", `ask.ts:21,TAINTED_NOT_KEPT`); `refs` holds our own ids and names; nothing holds model output other than the restored answer text. All of it is in our database under row-level security, so the shield changes **nothing stored**. The history that goes back to the model is rebuilt from that stored real text on every question (`ask.ts:70-72`, `earlier`, `known`) and shielded fresh.

**Stable placeholders across a conversation are not needed.** Each Aqeel call is stateless: the model gets the whole context it will ever see in that one request, and nothing from an earlier call's answer except through the stored text we resend. Inside one request the numbering is consistent because it is one mapping over the whole text, including earlier questions and known ids. Across requests the numbers can differ and nothing breaks. The mapping stays in memory for the request only, as the owner wants. Considered and rejected: a stored mapping (a table of names to placeholders per conversation: a second copy of the names, and a bigger leak surface) and a stable HMAC-derived placeholder (links the same customer across calls at the provider). Question 5.

- **The person's question** contains names; they are shielded as above, **including names that are not in our records and that Aqeel then cannot find** (gap: a typo or a new name goes through as typed; section 7).
- **Tool results to the presenter:** shield them. The answer is shown to the person, so every name must come back; restore happens before `filterAnswer` and before storage. The results are our own records, so every name in them is in the dictionary: rules find them with no gap. The JSON is scanned as text, so a name containing `"` or `\` is also indexed in its JSON-escaped form (S). The money fields stay (decision 19 and `money.ts` already hide prices on WhatsApp).
- **Outside text** (`<untrusted>` mail) is shielded like any mail.
- **`guide_help`** answers contain `{{ui:...}}` marks and screen names, not people; they are never in the dictionary. `guide-names.ts writtenName` runs after restore.
- **Polish** is off by default; when on, its input is shielded, and `checkPolish` (names and figures unchanged) runs on the restored text, which also makes it stricter.
- **WhatsApp channel** is the same `ask()` (`channel` argument); it adds the sender's number and profile name to the sender class (section 11).

## 7. The gaps rules cannot close, and what would

| # | Gap | Example | What closes it | Cost |
|---|---|---|---|---|
| 1 | A company or person named for the first time in free text | "please quote Zamzam Foods, contact Rashid" with no such record | A small name finder (NER) run on our own server or in-process; its ORG and PER spans become `CUSTOMER_n` / `PERSON_n` after the protected places, carriers and cargo are removed from its candidates | L (6-9 days incl. a labelled test set of our own mails); CPU 20 to 100 ms per mail `[unverified]`; adds false positives (a port read as ORG), which the do-not-shield set removes |
| 2 | Arabic and transliteration variants of a known name | record "Al Fajr Trading"; mail says "الفجر للتجارة" or "Al-Fajr Trdg" | (a) fuzzy tier: edit distance 1 on tokens of 6 or more letters, a list of abbreviations (Trdg, Trdng, Co, Corp, Intl, Grp, Ent, Est, Svcs), definite article, hamza and ya/ta-marbuta folds (already in `foldArabic`); (b) an Arabic-to-Latin consonant-skeleton key for each name (rules, no model); (c) a per-customer "also written as" list that a coordinator extends, fed by their own name confirmations (`customer-name.ts`) | (a) S-M 3 days; (b) M 4 days, with a measured false-positive rate; (c) S 2 days (a table `customer_alias`, human action only; this is not the learning table: those never come from a reader) |
| 3 | A typo | "ABC Tradng" | fuzzy tier (a) | in 2(a) |
| 4 | Names inside images and scans | a letterhead, a stamp, a consignee box | section 7.1 | see below |
| 5 | Names in attachment text that the dictionary does not know | the Excel rate sheet header "Prepared for Zamzam Foods" | NER (row 1), applied to the attachment text too | in row 1 |
| 6 | A customer named like a port or common word, written bare with no cue | customer "Hamad", mail "Hamad needs 2x40" | A cue list is already used (3.4); a stronger fix needs NER or a person's choice of "always shield this key" | S for a per-key owner switch |
| 7 | Free-text street addresses and company numbers (registration, VAT, IBAN) in signatures | "PO Box 123, Doha"; "CR 12345" | Address and number patterns (S-M); a place name inside an address is in the do-not-shield set, so it is shielded only as part of a recognised address line | S-M 2-3 days, optional |
| 8 | Quoted forwarded text from a company that is not a customer yet | a forward of a stranger's mail | Row 1 | in row 1 |

NER candidates (check before choosing; do not build): **spaCy `xx_ent_wiki_sm`**, multi-language, 10 MB, MIT licence, labels `LOC` `MISC` `ORG` `PER`, trained on WikiNER (https://spacy.io/models/xx) [verified page]. Whether WikiNER covers Arabic is `[unverified]`: my recollection is that its languages are English, German, Spanish, French, Italian, Dutch, Polish, Portuguese and Russian, which would make it poor for Arabic. Transformer NER exported to ONNX (a multilingual model that lists Arabic, or an Arabic-specific one such as CAMeL Lab's) `[unverified: names, sizes, licences to be read from their model pages before the owner chooses]`; these run in-process through an ONNX runtime or in a small local service; sizes in the hundreds of MB are likely `[unverified]`. A spaCy model needs a Python sidecar (spaCy is not a Node library) `[unverified for a JS port]`.

### 7.1 Images (the largest gap)

Today the image goes whole to the model (sites 3 and 4); the model's own transcribed sentences are checked afterwards (`vision/src/read.ts`, `enquiry.ts`). The owner chooses:
- **A. Accept (default for the first build).** Images are not shielded. The retention and residency decision decides whether that is acceptable. The cap and the "unsure, needs a person" marks stay (`docs/records/IMAGE-RECORDING-RUN2.md`: 22 cases, cost USD 0.0197 per file).
- **B. Do not send images** until the owner agrees: the rules and a person read them. Zero exposure; the image reader is switched off (the product already has a "the model is not connected, so images cannot be read" answer, `read.ts:~46`).
- **C. OCR first, send text.** OCR locally (Tesseract: Apache 2.0, ships Arabic data, 2 s per page; one 2026 vendor-run comparison gives about 77 % character accuracy on Arabic pages against 96 % for the vendor's own product https://deep.sa/compare/arabic-ocr/en `[unverified: a vendor's benchmark]`; EasyOCR is also Apache 2.0, slower and lower on that page; https://imagetotable.ai/blog/tesseract-vs-easyocr-2026 `[unverified]`), shield the OCR text, send text instead of the image. **Accuracy:** this throws away what the vision model is good at: tables, stamps, handwriting, photos, skewed or low-resolution scans. In the 22-case run the model read amount 13 of 13 with no wrong value, and the groups that matter here are exactly the photo, low-resolution, WhatsApp and Arabic rate sheets (`IMAGE-RECORDING-RUN2.md`). OCR errors would reach the model as text and the grounding checks would drop more values ("needs a person") rather than accept wrong ones. Expect more drops; the measured size needs a new recording run of the 22 images through OCR then the text path: 22 live Sonnet text calls, about USD 0.25 `[estimate]` (text calls cost less than image calls). **Cost:** an OCR service (container, CPU, Arabic language data); L (8-10 days), plus the run. Cheaper per image than today.
- **D. Redact the image, then send it (OCR for finding only).** Run OCR to find word boxes (Tesseract TSV), find known names and emails and phones in them, paint those boxes over (for a customer RFQ image, draw `PARTY_1` etc. in the box so the consignee and customer fields can still be read as placeholders), send the redacted image. Keeps the vision model's accuracy on everything else. Misses what OCR misses (logos, stamps, handwriting, poor scans), so it is a reduction, not a guarantee. L (8-12 days) plus the re-recording of the 22 images (image cassette keys include the image bytes, `cassette.ts:24`, so all 22 re-record: about 22 x USD 0.02 = USD 0.44, matching `IMAGE-RECORDING-RUN2.md`).
Default: **A for now**, with the gap stated on the owner's data-handling page; owner decides B, C or D.

## 8. Performance, mapping lifetime, logging

### 8.1 Performance for 10,000 customers
Keys: 10,000 customers x about 3 forms + 30,000 contacts x about 2 + partners + parties up to 50,000 = roughly 100,000 to 200,000 token sequences `[estimate]`. A word-level trie with interned tokens: tens of MB per company `[estimate, measure in step 2]`, build 0.1 to 0.5 s once, then a scan is linear in the text (a 20,000-character mail: about 1 to 3 ms). The dictionary is cached per company, so the database is touched on a miss or a version change only. Limits: refuse to build above 500,000 keys (fail closed, alert); an LRU of 20 companies per process; a build runs once per company at a time (a promise per tenant, so a burst does not build twice). Aqeel adds the question and the tool results (a few KB). No model latency changes: shielding is local.

### 8.2 Mapping lifetime
The mapping is a plain object created inside `readJson`, referenced only by that call's closure, not in `AsyncLocalStorage`, not in a module variable, not in the usage context, not in an error, not in the cassette. Cleared in a `finally` (maps emptied, references dropped). Node cannot promise to zero memory; heap snapshots and core dumps in production must stay disabled `[unverified: ops setting, add to the hardening list]`.

### 8.3 Logging rules
Never log: `task.text`, the shielded text, the restored answer, the mapping, a surface string, or a dictionary key. The gateway's own log line is counts only: `{task, tenant, shielded:{customer:2,person:1,email:3,phone:0}, blocked:{leak:0,nodict:0}, ms}` (no names). Errors carry a class name only, as `ask.ts:87` does today (`e.name`). The usage table stays counts, tokens, cost (`usage.ts`). A test spies on `console`, the usage sink and `fs` during a run with known fixture names and asserts none appears. A debug dump of shielded text is not provided (it would make the shielded text, which still holds shipment details and any unfound names, a stored artefact).

### 8.4 The learning review log and name keys
`review_log` and `learned_entry` keep hashing normalised phrases with the per-company HMAC (`LEARNING.md` section 7). The gateway does not read or write them, and no placeholder or mapping ever reaches them: they are written inside services, in the same transaction as a person's action, from the restored real values. The `customer_alias` list in 7 row 2(c) is a plain readable table (the gateway has to match names, which a hash does not allow) and is written only by a person's act. Reusing the HMAC to make placeholders stable across calls is rejected (links the same customer across requests at the provider).

## 9. Tests

All run offline with `LLM_MODE=replay` or a fake client; none calls the model.
1. **Spy on the model client.** A recording client under the raw reader keeps every request body. For every fixture (76 mails, 40 customer answers, 57 + 25 + 30 partner replies, 110 plan and 90 presenter cases, plain requests, pastes), with a dictionary built from the fixture's own customers, contacts, partners, parties and staff: the serialised request body (system, messages, schema, `JSON.stringify` of the whole payload) contains **no** known name, address, domain or phone. Case-folded and Arabic-folded comparison, so a variant leak is also found.
2. **Round trip on every existing cassette** (570 files, free): `restore(shield(answer)) == answer` for answers; and for each request `restore(shield(text)) == text`.
3. **Equivalence:** the readers' output (fields kept, fields dropped, notes) for a cassette run through the gateway equals an unshielded run on the same cassette (the model's answer is mapped to placeholders and back). Needs the re-recorded cassettes for the full proof; the round trip proves the machinery without them.
4. **Placeholder never escapes (the canary).** A spy model returns, in every string field of every schema, every placeholder it was given, and also invented ones (`CUSTOMER_99`), mangled ones (`Customer 1`, `customer-1`) and Arabic-glued ones. The flows run end to end (worker intake to RFQ, partner reply to quote, quotation draft, Aqeel ask); afterwards the test dumps every text column of the test database, the outbox, the timeline and audit rows, the API JSON of the screens touched, and the Aqeel result, and asserts zero matches of the placeholder pattern. Invented ones must have produced `ShieldLeak` and a card or rules reading.
5. **Bypass tests:** the boundary test (2.2 layer 4); `new ClaudeJsonReader` outside the factory throws; the fetch guard fails a direct call.
6. **Adversarial cases**, each a named fixture: names in Arabic script and in both scripts; a name in quoted forwarded text (inside a `>` block and in a `----- Forwarded` header); a signature block with name, title, mobile, landline and website; the sender's display name with a first name used alone later in the mail; two customers with similar names ("Al Noor Trading", "Al Noor Logistics"); a customer whose name equals a port ("Hamad") written as `Hamad Trading`, `to Hamad` and bare; a name with the definite article and without; alef and ya variants; tatweel; diacritics; an Arabic-Indic phone; a phone that looks like a quantity; a container number; an address in an instruction ("send ... to x@y"); the company's own name in a signature; a placeholder-shaped string in the mail.
7. **Lint test** that no source file outside the gateway passes raw output to a writer (the branded output type).
8. **Performance test:** a 10,000-customer, 30,000-contact synthetic dictionary builds in the stated bound and scans a 20,000-character mail in under 10 ms.
9. **Logging test** (8.3).

## 10. Cassettes and the re-record

Today the key is the hash of task name, model, instructions, text, schema and image bytes (`cassette.ts:22`), so changing the text misses [verified]. **Plan: the cassette reader sits below the gateway.** The raw reader receives the already shielded task, so the key is the hash of the **shielded** request and `cassette.ts` does not change. Shielding is deterministic (order-of-appearance numbering, fixed class names, sorted dictionary), so the key is stable run to run. A cassette then stores the model's **raw answer with placeholders**; replay returns it and the gateway above restores it with the current mapping. Consequence: cassettes (committed to the repository) hold no names even from a live recording.

Cassettes today: 570 files in `fixtures/llm-cassettes` (569 recordings and one `tasks` file; 541 before the 29 mood cassettes were recorded) [verified 5 Dec 2026]:
| Task | Count | Changes key? |
|---|---|---|
| partner-quote | 169 | yes, where the body has an address, a phone, a signature name or a partner name |
| aqeel-plan | 110 | yes, where a name is in the question or the known-id list (`KNOWN`, `fixtures/aqeel/index.ts`: "Gulf Lines") |
| aqeel-answer | 90 | yes, where the data holds a customer, partner, assignee or address (`PARTNERS`, `Test Trading n`) |
| enquiry | 64 | yes: every one has a `From: name <address>` line |
| customer-answer | 40 | where an address, name or signature is present |
| vision-read | 22 | **no**: the text is a label list and the image bytes decide the key |
| aqeel-polish | 20 | where a name is in the note |
| plain-request | 18 | yes |
| mail-classify | 7 | yes (`From:`) |
| mood-read | 29 | where a name or signature is in the new text of the mail (synthetic cases, `fixtures/mood-cases`: 14 English, 15 Arabic; recorded for USD 0.005, `MOOD-RECORDING-RUN.md`) |
The exact number is unknown until the free dry run: a replay-only script (`tools/scripts/shield-rekey-report.ts`, no key, no call) lists every cassette whose shielded key is missing. Upper bound **547 text cassettes** (518 before the 29 mood cassettes); the lower bound is lower (most partner replies and polish notes carry few names). It is also the first deliverable of step 7.

**Re-record budget** (the owner's rule: no live calls without approval). From the recording records: Haiku calls cost about USD 0.0003 (`MODEL-RECORDING-COST.md`: 75 calls, USD 0.022), Aqeel about USD 0.00023 (`AQEEL-RECORDING-RUN.md`: 220 calls, USD 0.050), customer answers about USD 0.00015 (`ANSWER-RECORDING-RUN.md`); Sonnet partner calls about USD 0.009 to 0.013 (`PARTNER-HELDOUT-RUN.md`: 25 calls USD 0.233; `PARTNER-RECORDING-RUN.md`: 11 calls USD 0.144). Worst case, every text cassette: partner 169 x about USD 0.0105 = **USD 1.8**; Haiku 378 calls (the 349 earlier plus the 29 mood cassettes, which cost about USD 0.00017 a call: USD 0.005 in all, so they add under USD 0.01) = **USD 0.1**; total **about USD 1.9 for about 550 calls**. Images, if option C or D is chosen later: 22 calls, about USD 0.44 (`IMAGE-RECORDING-RUN2.md`). Proposed approval: **a cap of 600 calls and USD 3.00** through the existing `cappedClient` (`capped.ts`), run in two stages: a **pilot of 40 calls** (a mix across tasks, about USD 0.4) compared field by field with the old unshielded cassettes for the same cases; the rest only if the pilot's field differences are zero or explained. Model answers on shielded text may differ slightly from the old ones (a model reading "CUSTOMER_1" instead of a name); this is the real quality check and cannot be done without live calls. Because the held-out partner sets were "scored once" (`PARTNER-FRESH-RUN.md`), re-recording them is a regression check, not a new scoring: keep the old tables, add the shielded ones beside them.

Alternative considered and rejected: key the cassette on the **unshielded** request so old cassettes keep working. It costs nothing now, but then the committed cassettes hold names, replay never exercises the shielded request, and a prompt change (placeholders in the model's input) is invisible to the quality records. Not recommended.

## 11. Related: inbox, WhatsApp, voice notes

- **Inbox mail and forwards** go through the worker (`worker/src/intake.ts:88`), so they are covered by the gateway with no change.
- **WhatsApp** (decision 27; `docs/plans/AQEEL.md` sections on `whatsapp.ts`, `identity.ts`): a message is text; the sender's phone number and profile name are two more sender entities for the call (`PHONE_n`, `PERSON_n`); the stored `whatsapp_registry` keeps HMAC and encrypted numbers, which the gateway does not touch. The planned WhatsApp-inbox plan file is not in `docs/plans` yet `[unverified]`; when it lands it must say that every model read goes through `createGateway`.
- **Voice notes:** out of this version (`AQEEL.md:376,475`, `SPOT-PLAN.md:441`). When they come, the same gap as images: a transcription done by the provider sends the audio whole. A local transcription (e.g. an open speech model on our own server `[unverified: not evaluated]`) then shield-and-send of the text is the shielded path. Add to the owner's choice list; do not build.

## 12. Build order, sizes

| Step | What | Size |
|---|---|---|
| 0 | Confirm the tenant is set at all 10 entry points; list the real customers' name shapes the owner can share (shapes only, not names) | S |
| 1 | `packages/shield` skeleton; `ShieldedReader` wrapped around the raw reader; move `ClaudeJsonReader` to `raw/`; factory; brand; lint rule; boundary test; fetch guard; rewrite the 10 scripts to the gateway; `from-env.ts` returns the gateway (still with an empty dictionary: emails and phones only) | M (4 days) |
| 2 | Dictionary load, versioning, token trie, folds with offset map, collision rules, longest-first, Arabic clitics; performance test | M-L (6 days) |
| 3 | Emails, domains, phones, sender name, own company, cues for first names | M (4 days) |
| 4 | Restore, deep walk, tolerant matching, issued-only check, fail closed, egress `assertNoPlaceholder` at the doors, canary test | M (4 days) |
| 5 | Per-reader verification and tests (section 4 table), Aqeel (history, JSON results, escapes, filterAnswer order), adversarial fixtures | M (4 days) |
| 6 | Free dry run `shield-rekey-report`; pilot of 40 calls; full re-record under the approved cap; update the records | S plus the owner's approval |
| 7 | Settings read-only collision report (optional) | S |
Core total **about 22 to 26 days (L)**. Options, only when chosen: fuzzy and abbreviation tier **S-M (3 days)**; Arabic transliteration key **M (4 days)**; per-customer "also written as" list **S (2 days)**; address and number patterns **S-M (2-3 days)**; NER **L (6-9 days)**; images C **L (8-10 days)**, images D **L (8-12 days)**; transcription of voice later **L**.
Steps 1 to 4 are each shippable alone behind the factory; step 1 alone already gives the structural guarantee, with emails and phones shielded.

## 13. Questions for the owner (each with the default)

1. **Placeholder numbering:** per class (`CUSTOMER_1`, `PERSON_1`) or one counter across classes as in your examples? Default: per class.
2. **Where the "value appears in the mail" check runs:** after restoring, on the original text (equivalent for names, needed for inside-address and email rules), or also a second time on the shielded text? Default: after restoring, plus the issued-only check.
3. **The company's own name:** shield it as `OWN_COMPANY_n`? Default: yes. The product name "MARSA Spot" is never shielded.
4. **Email domain:** hide the whole address and the bare domains of known customers and partners, keep free-mail domains visible as words? Default: yes. The model then cannot see whether two senders share a company.
5. **Aqeel placeholders across a conversation:** keep per-request numbering with no stored mapping (default), or a stored mapping per conversation (not recommended)?
6. **Carrier list:** a short shipped list of well-known carriers and airlines is needed so a partner named like a line is not shielded when the model must return it as `carrier`. Who supplies it? Default: a list of about 60 major lines and airlines, editable by the Owner, and partners of kind `shipping_line` or `airline` shielded only when their name is not on it.
7. **A customer named like a port** ("Hamad"): shield only with a cue (default), or let the Owner mark keys "always shield"?
8. **Images:** A (accept, default), B (switch off), C (OCR then text) or D (redact then send)?
9. **First-time names** (gap 1): build a local name finder? Default: not now; reconsider after one month of the collision and miss counts from `shielded:{...}` logs and coordinator corrections.
10. **Variants of a known name** (gap 2): build the fuzzy and abbreviation tier first (S-M, default yes), the transliteration key later, and the per-customer "also written as" list (default yes, S)?
11. **Street addresses and registration numbers** in signatures: shield by pattern? Default: not in the first build.
12. **A mail that already contains a placeholder-shaped word:** refuse the model read (default) and let the rules or a person read it.
13. **Re-record:** approve a pilot of 40 calls (about USD 0.4) then up to 600 calls and USD 3.00 in all? Default: approve the pilot only; the rest after the field comparison.
14. **Retention and residency:** is the standard 30-day deletion acceptable, or should a ZDR arrangement be asked for first? Shielding does not decide this; default: ask for ZDR before any real customer's mail goes live.
15. **A company with no records yet:** the shield then protects emails and phones only. Accept, or hold the model off until the customer list is loaded? Default: accept.

## 14. Marked unverified

Tenant set at every call site; WikiNER language list; every NER model other than the spaCy page (names, sizes, licences, Arabic quality); OCR Arabic accuracy numbers (a vendor's page); CPU and memory figures for NER and for a 10,000-customer dictionary; `rfq_party` volume; whether the installed Anthropic SDK uses the global `fetch`; provider's training and residency terms; ZDR availability; core-dump settings in production; whether any fixture mail already contains a placeholder-shaped token; voice transcription options; the WhatsApp-inbox plan file.
