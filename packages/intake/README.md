# @spot/intake

Round 2 (intake). `src/read/**` holds the PURE readers: no database, no network, no clock except where passed in (`today`). Customer mail text is read in memory and is never logged or stored here.
Everything is exported from `@spot/intake` (`src/index.ts` re-exports `./read/index.ts`). The database service calls these and does the queries.

A place is never guessed: an unresolved place stays as the text written, with status `uncertain`. The resolver passed in must already be `withAliases(company aliases).withHome(company country)`.

## Exports

Types (`types.ts`)
- `InboundMail`: what a mailbox read hands over (in memory only). `Party`, `Mode` (`FCL|LCL|AIR|FTL|LTL`), `MODES`.
- `ReadPlace`: the resolver's result plus `text`, the place as written. `Equipment`, `Piece`, `Flag`, `Assumption`, `Question`, `PossibleSecondLeg`, `UnwrappedMail`, `MailText`.

Text and checks (`text.ts`, `ground.ts`)
- `parseLooseDate(s, today)`, `parseMonthFirst(s)`, `parseAmount(s)`, `plainDigits(s)` (Arabic digits), `hasArabic(s)`, `EMAIL_RE`: small parsers.
- `squash`, `appearsIn(value, text)`, `emailAppears`, `numberAppears(n, text, scales)`, `datesIn(text, today)`: "the value appears in the mail" checks used on every model value.

Identifiers and sender (`identifiers.ts`)
- `extractIds(text)` -> `{rfqRefs, containers, bookings, bls}`; `externalIds`, `anyIds`, `RFQ_REF` (`RFQ-YYYY-NNNN`), `validContainerNumber`.
- `sameParty(sender, customerEmail)`: same address or same company domain, never webmail.
- `FREE_MAIL_DOMAINS`, `isFreeMailDomain`, `emailDomain`: public webmail never counts as a company domain.
- `makeInsideCheck({userEmails, companyDomains})` -> `isInside(address)`: a user's address or a listed company domain (webmail ignored).

Forwards (`forward.ts`, `inside.ts`)
- `parseForward(body)`, `hasForwardBlock`, `isForwardSubject`, `attachedMessages(mail)`: English, Arabic, French, German blocks and subjects.
- `unwrapForwards(mail, isInside)` -> `{chain, outside, status:'found'|'no_outside_sender', depth}`: inline blocks and attached .eml/.msg, forwards of forwards; `outside` is the innermost sender outside the company.
- `insideStanding(mail, isInside)` -> `'outside'|'inside'|'inside_unverified'`.
- `classifyInside(mail, ctx)` -> `{shape:'forward', original, customer|null, noOutsideSender, requester, newText, allot, chain}` | `{shape:'plain_request', ...}` | `{shape:'other', ...}`.
- `readsLikeRequest(subject, newText)`.

Enquiry (`enquiry.ts`, `enquiry-rules.ts`, `route.ts`)
- `readEnquiry(mail, ctx)` -> `EnquiryResult`: `read` | `not_enquiry` | `failed` (the model call failed and rules could not read it: a person) | `unread` (looks like one, could not be read: a person). Rules first, the model (task `enquiry`) only for what is left; every model value must appear in the mail or is dropped.
- `readEnquiryRules(mail, ctx)`: rules only, `EnquiryRead | null`.
- `EnquiryRead`: `mode`, `origin`/`dest` (`ReadPlace`), `equipment` (the mode's keys), `cargo`, `transshipment {pref, viaHub}`, `flags`, `assumptions`, `questions`, `missing`, `blocks`, `possibleSecondLeg` (reported only), `ids`, `customerName/Email/Ref`, `readBy`, `modelFailed`.
- `enquiryFlags(text, resolver)`, `looksLikeEnquiry(m)`, `readPieces(text)`, `readContainers(text)`, `findSecondLeg(text, mode)`, `findRoutes`, `resolvePlace(resolver, text, mode)`, `routeText`.
- `ENQUIRY_SCHEMA`, `ENQUIRY_INSTRUCTIONS`, `groundModel`, `mergeFacts`, `assemble`, `askModel`: the model path's parts (the service normally needs only `readEnquiry`).

Questions and assumptions (`ambiguity.ts`)
- `missingFor(laneFacts, doubtful)` for all five modes; `blocks(missing, questions, places)`; `conventionsFor(country)`; `placeQuestion`, `modeContradiction`, `dateAssumptions`, `tonAssumption`, `MODE_OPTIONS`, `FIELD_LABEL`.

Assignment (`allot.ts`)
- `parseAllot(text, users, senderIsInside)` -> `matched {userId, by:'email'|'name'|'handle'}` | `none` | `unknown {written}` | `ambiguous {written, candidates}`.
- `allotFromRecipients(to, cc, commonMailbox, users, senderIsInside)`: a coordinator beside the common mailbox.
- `allotOf(text, to, cc, commonMailbox, users, senderIsInside)`: the allot line first, then the recipients. `matchUser`, `allotWritten`.

Plain request and customer (`plain-request.ts`, `customer-match.ts`)
- `readPlainRequest(mail, ctx)` -> `{customerName, contactName, contactEmail, enquiry, readBy, modelFailed}`; model task `plain-request`; every value must appear in the text; an address is never invented and never the company's own.
- `matchCustomer(read, candidates)` -> `one {customerId, contactId?}` | `new {create:{name,email,contactName?}}` | `hold {reason:'no_email'|'no_name'|'several', candidates}`; `normaliseCompany`, `sameDomainCustomers`.

Guards and triage (`duplicate.ts`, `triage.ts`, `link.ts`)
- `likelyDuplicate(candidate, existing, now)` -> the matching `DupRfq` or null: same customer, same lane places, shipment (3+ fields agree, none differs), within 14 days, open or paused only.
- `noiseReason(mail)`, `mightBeEnquiry(mail, resolver?)`, `needsPerson(kind, detail?)`, `TRIAGE_KINDS`, `TriageKind` (= `triage_item.kind`).
- `linkKeys(mail)` -> hashed `thread`, `messageId`, `inReplyTo`, `references`, and `lookup` (nearest ancestor first); `hashMessageIdKey`, `hashThreadKey`: use these for every `rfq_mail_link.key_hash`.
- `refsInNewText(text)`: RFQ references in the NEW text only (after `stripQuoted`); `idsInNewText`, `externalIdsInNewText`, `LINK_ORDER` (reply to something we sent > existing RFQ > new enquiry).
