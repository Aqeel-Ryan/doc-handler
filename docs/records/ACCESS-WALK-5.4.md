# Access walk 5.4: every route, every role, both lines (round 5.4, 9 Dec 2026)

> **Superseded in part, 13 Dec 2026 (owner, decision 76):** two-step sign-in is no longer required of the Admin and the Owner; it is each person's own choice and off by default. Findings below that describe the old requirement (S-items about forced set-up) are history.

The owner's order: "Full access walk: every route, every role, both lines." No product code was changed. Checked against DECISIONS.md (3 roles, 12 visibility, 24, 67; also 5, 33, 42, 52 for the lines).

Tests (each run alone, nothing else running):
- `apps/api/test/access-walk.db.test.ts` (existing, generated from the running app; 10 tests passed: `ACCESS-WALK routes: 191 with an object id, 103 without, 10 not an id`; calls per person: Sara 296, Omar 293, Mina 419, Owner 324, Admin 337, other company's coordinator 191, Owner 225, Admin 191) [verified]
- `apps/api/test/access-walk-ids.db.test.ts` (existing second pass, ids in body, query and headers): not changed, not re-run in this round [unverified this round]
- `apps/api/test/access-walk-5.4.db.test.ts` (NEW, 12 tests, all passed) [verified]
- `apps/web/test/page-gates.unit.test.ts` (NEW, 3 tests, all passed) [verified]

## Counts

| What | Count |
|---|---|
| API routes registered (the `__e2e` test routes left out) | 304 (191 with an object id, 103 without, 10 whose parameter is not an id) |
| of which public (no session) | 7, named in the new test |
| Web pages (`page.tsx`) | 36, each classified with its gate |
| People walked by the generated walk | 8: Sara (coordinator), Omar (another coordinator), Mina (Manager), plain Owner, Admin, and company B's coordinator, Owner (also a coordinator) and Admin |
| Added in 5.4 | outsider (no cookie, a forged cookie, a forged cookie with a made-up CSRF token); four deactivated people (coordinator, Manager, Owner, Admin); company A's Owner and Admin and company B's Owner and Admin without two-step sign-in; a coordinator and a Manager (never stopped by it); four WhatsApp lines (customer and staff, two companies) |
| Calls made by the new API test | outsider 891 (297 routes x 3 ways) + 8 public probes; deactivated 1188 (297 routes x 4 people); no second factor 1098 + 22 account calls; Meta handshake 36; signature 28; chats across companies 34; connection screen and link-code 16; staff press 15 |

## Gaps found and closed (all were gaps in the walk, none in the product)

1. The generated walk used signed-in people only. An outsider was tested on a few routes elsewhere (`api.db`, `limits.db`), never on every route. Now: every one of the 297 non-public routes answers 401 to no cookie, a forged cookie, and a forged cookie with a made-up CSRF token; the public set is exactly seven routes, so a new unguarded route fails the test; nothing in either company changes.
2. A deactivated person was walked on five routes (`roles.db`). Now: a coordinator, a Manager, an Owner and an Admin, each with the cookie they held, get 401 on all 297 routes; a new sign-in with the right password is refused with exactly the sentence a wrong password gets.
3. Two-step sign-in (`staff-mfa.db`) was tested on `/team`, `/settings`, `/audit`. Now: for company A's Owner and Admin and company B's Owner and Admin, every registered route except the account's own (`/me/...`, sign-out) is 403 `mfa_setup_required`; the account stays open; a coordinator and a Manager are not stopped.
4. Meta's two public routes were tested for one line of one company. Now, for four lines (customer and staff, companies A and B): the handshake answers only for its own key AND its own verify value (all 12 cross pairings 403, unknown key 404, wrong or missing mode 403, a challenge that is not plain 403); a POST is read only with its own line's secret (no signature, a wrong one, and every other line's secret, including the other purpose and the other company, are 401 and keep nothing: message and staff-event counts unchanged in both companies); an unknown key is 404; a session cookie changes nothing on these routes.
5. Chats across companies: a customer writing to company B's line is in company B only; company A's coordinators' chat list never holds it and B's coordinator never sees A's; chat, reply, opt-in, not-for-us and make-RFQ of the other company's chat are 404 for coordinators, Owner and Admin of the other company; nothing changes.
6. The staff line across people and companies: an unlinked number, and company B's linked number on company A's staff line (and A's on B's), get no reply to a question, a code, or a pressed button (nothing sent at all); another company's number pressing company A's button does nothing and learns nothing of A's reference; a Manager's number on a coordinator's button does nothing, and a Manager who asks for the same claim gets no assignment; a person deactivated after linking has the link erased at once, and the button they held does nothing.
7. The web pages had no walk. Now each of the 36 pages is classified and its source must carry its gate (table below).

## The table: route class x role -> outcome (API)

Columns: S = Sara (coordinator, holder), O = Omar (another coordinator), M = Mina (Sara's Manager), Own = plain Owner, Adm = Admin, B = anyone of company B, Out = outsider, Dea = deactivated, NoMFA = Owner or Admin without a second factor. Source of each cell: the generated walk for S to B (kinds below), the 5.4 test for Out, Dea, NoMFA.

| Class (kind in the walk) | S | O | M | Own | Adm | B | Out | Dea | NoMFA |
|---|---|---|---|---|---|---|---|---|---|
| RFQ routes (`rfq`, `/rfqs/:id...`) | reach | 404 | GET reach, change 403 (mail, colleague questions, suggestions: 404 or 403) | GET 404, change 403 or 404 | GET 404, change 403 or 404 | 404 | 401 | 401 | 403 mfa |
| Person's own (`person`: cards, alerts, Aqeel) | reach | 404 | refused | refused | refused | 404 or refused | 401 | 401 | 403 mfa |
| Personal mailbox (`mailbox`) | reach | 404 | 404 | 404 | pause, sending off, disconnect only (403 on the rest, 404 on allow-manage) | 404 | 401 | 401 | 403 mfa |
| Live inbox, compose (`inbox`) | reach | 404 | 404 | 404 | 404 | 404 | 401 | 401 | 403 mfa |
| Company-wide, coordinators' (`company`) | reach | reach | 403 | 403 (a customer: read) | 403 | 404 or 403 | 401 | 401 | 403 mfa |
| Owner's policy (`owner`) | 403 | 403 | 403 | reach | 403 | 403 (B's Owner 404) | 401 | 401 | 403 mfa |
| Admin's objects (`admin`) | 403 | 403 | 403 | 403 | reach | 403 (B's Admin 404) | 401 | 401 | 403 mfa |
| Approve or decline (`approver`) | 403 | 403 | reach (addressed to her) | 403 | 403 | 403 | 401 | 401 | 403 mfa |
| Sanctions decision (`reviewer`) | 403 | reach (named) | 403 | 403 | 403 | 403 | 401 | 401 | 403 mfa |
| No-id routes (103), by the walk's own matrix | per route (coord, mgr, owner, admin allow-lists; 403, or 404 where there is no such page) | same | same | same | same | own company only | 401 | 401 | 403 mfa, except `/me/...` and sign-out |
| Public (7): health, sign-in, MFA step, invite page, invite accept, Meta GET and POST | open to all, each with its own proof (password, token, key plus verify value, key plus signature) | | | | | | open | open | open |

### Both lines

| Route | S (coordinator) | O | M (Managers on) | M (Managers off) | Own (plain) | Adm | B coordinator | Out | Dea |
|---|---|---|---|---|---|---|---|---|---|
| `GET /inbox/whatsapp/chats` (list) | 200 | 200 | 404 | 404 | 404 | 404 | own company's only | 401 | 401 |
| `GET /inbox/whatsapp/chats/:party`, `POST .../reply`, `parties/:party/opt-in`, `contact`, `not-for-us` (+ undo), `make-rfq`, `media/:id`, `media/:id/read` | reach (409 where the 24-hour window or the file check says so) | reach | 404 | 404 | 404 | 404 | 404 (other company's party) | 401 | 401 |
| `POST /inbox/whatsapp/rfqs/:rfq/need-details` | RFQ rules | 404 | 404 | 404 | 404 | 404 | 404 | 401 | 401 |
| `PATCH /rfqs/:id/quotation/channel` and the one Send route | the holder only | 404 | 403 | 404 | refused | refused | 404 | 401 | 401 |
| `GET/PATCH /settings/whatsapp`, `PUT .../line`, `POST .../sync` (connection screen) | 403 | 403 | 403 | 403 | 403 | reach (secrets, verify value and key never shown back) | 403 (B's Admin: its own only) | 401 | 401 |
| `GET /me/whatsapp`, `POST .../link-code`, `DELETE`, `PUT .../alerts` (staff link) | 200 | 200 | 200 | 404 | 404 (200 for an Owner marked also a coordinator) | 404 | own company's | 401 | 401 |
| Meta `GET /webhooks/whatsapp/:key` | key + verify value, else 403; unknown key 404 | | | | | | other company's key 404 or 403 | same | same |
| Meta `POST /webhooks/whatsapp/:key` | signature of that line's secret, else 401; unknown key 404; nothing read or kept before it passes | | | | | | other line's secret 401 | same | same |
| The staff press (a button or a message on the staff line) | linked number: its own cards only | linked number: Sara's button does nothing | linked: no RFQ work; a coordinator's button does nothing | no link page | cannot link | cannot link (a forced link is erased, `whatsapp-staff.db`) | silence for an unlinked number, the other company's number, another company's button | n/a | link erased at once, silence |

## Web pages: gate per page (`apps/web/test/page-gates.unit.test.ts`)

| Page | Who opens it (others: not-found, or redirected to their home) |
|---|---|
| `/sign-in`, `/invite/:token` | public |
| `/`, `/rfqs`, `/freight-partners` | every role (redirect to its home or to `/partners`) |
| `/account`, `/alerts` | every role, own data only; no staff-line block for the Admin and a plain Owner |
| `/design` | every signed-in role (a static specimen, no company data) |
| `/settings/email-templates` | every role sees the page; only the Owner gets the editor and the texts |
| `/rfqs/:id` | whoever the API lets read the RFQ; others reach not-found (API 404) |
| `/inbox`, `/inbox/read`, `/inbox/compose`, `/partners`, `/rate-sheets`, `/exchange-rates`, `/rfqs/new`, `/settings`, `/account/footer`, `/account/lcl-digest` | coordinator, Owner also a coordinator |
| `/account/choices` | the same, and only while Aqeel is off |
| `/customers`, `/customers/:id`, `/margin-rules`, `/destination-tariff`, `/settings/learning` | coordinator, any Owner |
| `/archive` | coordinator, Owner also a coordinator, Manager |
| `/approvals` | Manager |
| `/reports`, `/policy`, `/settings/protection` | Owner |
| `/audit` | Owner, Admin |
| `/settings/sanctions` | coordinator, Owner, Admin (not the Manager) |
| `/mailboxes` | Admin (list), coordinator, Owner also a coordinator |
| `/team`, `/system/:section` | Admin |

The web gates are a courtesy; the API refuses the same people by itself. Without a session cookie the web middleware sends a page to sign-in and a proxy call to 401 (a unit test pins the public prefixes). With a session but no second factor, `lib/api.ts` sends an Owner or Admin to `/account`.

## Holes

None found. No route, role or line reached what it should not, and none was refused what it should reach. (A W4 stop for visibility was not triggered.)

## Notes and things not walkable

- A coordinator and a Manager without two-step sign-in: the code does not require it for them (`needsStaffMfa`: Owner and Admin only), so "a user without MFA where MFA is required" is the Owner and the Admin; the test asserts the coordinator and the Manager are not stopped. If the owner wants it required for coordinators or Managers, that is a decision, not a test.
- The `__e2e` routes (inbox fake, Microsoft fake, outbox) are public by design but are registered only when `E2E_FAKE_MAIL` or `E2E_FAKE_SEND` is 1 and `NODE_ENV` is not production, and each handler answers 404 again outside that (read in `apps/api/src/app.module.ts` and `fake-inbox.ts`; not exercised by the walk) [unverified by a test in this round]. They are for the browser tests.
- Meta itself, real phone numbers and a real signed delivery cannot be walked: the walk signs payloads with the line's own secret in-test, Meta is a fake transport, no network.
- The staff press as the Admin or a plain Owner: no link can be made (404 before a code exists); a link forced into the table is erased and never answered, tested in `apps/api/test/whatsapp-staff.db.test.ts` [staff:deactivated]; not repeated here.
- The ids walk (`access-walk-ids`) was not re-run in 5.4 (not changed; the machine was kept to one file at a time).
- `GET /health` and the web middleware's `/api/proxy/auth/` and `/api/proxy/invites/` prefixes let a no-cookie request through the web layer; the API's own guard then answers 401 on every non-public route under them (covered by the outsider test, which calls the API directly, and by the unit test of the prefixes).
- Web page gates are checked in source, not by a browser per role (the browser suite is English-only and costly; the pages carry no data the API would not give).
