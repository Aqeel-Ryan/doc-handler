# Round 2 API contract (adds to API-ROUND1.md; same conventions: errors `{error:{code,message,params}}`, 404 for what a person may not see, CSRF on changes)

## RFQ board and page
- `GET /rfqs?scope=mine|unassigned|all&tab=todo|all` -> `{ items:[{ id, reference, customer, lane, mode, status, statusTone:'need'|'wait'|'ok'|'neutral', assignee:string|null, assigneeId, howArrived, canClaim, updatedAt }], counts:{mine,unassigned,all,todo}, banners:{unassigned,needPerson} }`. `lane` is text like `CNSHA > QAHMD` (or the place as written, with a "?" when not confirmed).
- `POST /rfqs/:id/claim` (an unassigned RFQ; any coordinator or the Owner) -> 200 with the RFQ; 409 `taken` if someone claimed first. Audited, timeline.
- `POST /rfqs/:id/pass-on` `{toUserId}` (the assignee passes their own; the Owner may pass any) and `POST /rfqs/:id/reassign` `{toUserId}` (Owner only). Audited, timeline. After passing, the former assignee reads but cannot edit.
- `GET /rfqs/:id` -> `{ rfq:{ id, reference, stage, status, customer:{id,name}|null, contact:{id,name,email}|null, customerPickNeeded:'customer'|'contact'|null, assignee:{id,name}|null, assignedHow, assignedNote, requestedBy:{name,email}|null, forwardedByEmail, source, unverifiedSender, cargo:{goods,weightKg,volumeCbm,pieces,dangerousGoods,reefer,outOfGauge,incoterm,customerRole,readyDate,neededBy}, transshipment:{pref,viaHub}, flags:[{kind,text}], assumptions:[{field,text}], openQuestions:[{field,text,options?}], heldReason, possibleDuplicateOf:{id,reference}|null, replyToRequester, canEdit, canClaim, canPassOn }, lanes:[{ seq, mode, origin:{text,locode,name,status:'known'|'uncertain'|'empty',suggestions?}, dest:{...}, equipment }], messages:[{id,kind,status,recipientBasis,to,cc,subject,body,language,inReplyTo,updatedAt}], timeline:[{id,at,actor,actorName,automatic,kind,data}] }`
- `PATCH /rfqs/:id` any of: `goods, weightKg, volumeCbm, pieces, dangerousGoods, reefer, outOfGauge, incoterm, customerRole, readyDate, neededBy, transshipmentPref, viaHub, lane:{mode,originText,originLocode,destText,destLocode,equipment}` (one lane in Round 2). Place codes are accepted only if they exist in ref_unlocode. Audited.
- `POST /rfqs/:id/customer` `{customerId, contactId?}` picks (or confirms) the customer and contact; clears `customerPickNeeded`.
- `POST /rfqs/:id/reply-to` `{basis:'customer'|'requester'}` -> re-addresses the open reply drafts ("send to the requester instead"); recorded on the timeline.
- `PATCH /rfqs/:id/messages/:mid` `{subject?,body?,language?,cc?}` edits a DRAFT only.

## New RFQ
- `POST /rfqs` `{ customer:{id?, name?, email?, contactName?}, lane:{mode,originText,originLocode?,destText,destLocode?,equipment}, cargo:{...as PATCH}, incoterm?, source:'form'|'paste' }` -> `{id, reference}`. Assigned to the creator ("created"). Places not confirmed stay blank with their text.
- `POST /rfqs/read-text` `{text}` -> `{ read:{ customerName, contactName, contactEmail, lane:{mode,origin:Resolution,dest:Resolution,equipment}, cargo:{...}, incoterm, flags:[...], assumptions:[...], questions:[...] } }`. For the paste box. Nothing is stored; the text is only read (rules first, then the model if rules cannot decide).

## Places
- `GET /places/search?q=&mode=sea|air|road&country=` -> up to 10 `{code,name,country,functions}` (suggestions only; never an answer).
- `POST /places/resolve` `{text, mode, country?}` -> a Resolution: `{status:'known', code, name, country, via, assumed?}` | `{status:'uncertain', reason, suggestions:[{code,name,country,score,loose?}]}` | `{status:'empty'}`.
- `POST /places/confirm` `{written, locode}` -> saves the company alias (source "confirmed"); rfq.work permission.

## Customers
- `GET /customers?q=` -> `[{id,name,country,language,accountOwner:{id,name}|null,contacts:[{id,name,email}]}]`; `POST /customers` `{name,country?,language?,contacts?:[{name,email?,phone?}]}`; `GET /customers/:id`; `PATCH /customers/:id` (name, language, country, accountOwnerId (Owner), credit fields are a later round); `POST /customers/:id/contacts`. Creating or renaming a customer is audited (and sanctions-screened in a later round).

## Mail that needs a person
- `GET /triage` -> `{ items:[{id, kind, from, fromName, subject, receivedAt, reason, mailbox}], count }` (open items the person may act on: the Owner and coordinators).
- `GET /triage/:id/mail` -> fetches the original from its mailbox on demand (never stored): `{subject, from, date, text, truncated}`; 404 if the mailbox no longer has it.
- `POST /triage/:id/make-rfq` -> reads the fetched mail and creates an RFQ from it (assigned to the person who pressed it); `POST /triage/:id/not-for-us`. Both audited; the ledger row keeps its reason and gains the person's decision.

## Settings
- `GET /settings/assignment-rules`, `PUT /settings/assignment-rules` `[{mode?,originCountry?,destCountry?,cargoType?,assigneeId,enabled}]` (Owner; order = position).
- Place aliases: `GET/POST/DELETE /settings/aliases` (already built in Round 1 follow-up).
- `GET /team` already returns `suggestSecondOwner`.
