# Plan: the Outlook add-in ("What Aqeel found" beside the mail)

Written 5 Dec 2026 against the owner's spec (decisions 5, 13, 18, 23 to 26, 29 in `docs/DECISIONS.md`; roles in `docs/plans/ROLES.md`). Documents only: no code was written or changed.

Tags: **[verified: link]** = read in Microsoft's or Google's current documentation on 5 Dec 2026, or in a repo file named; **[unverified]** = inferred, remembered, or not found in what was read. Where a Microsoft page carries a "last updated" date it is given. Microsoft's pages change often; every platform claim below must be re-read before the build starts (section 15).

Repo files read: `docs/DECISIONS.md`, `docs/plans/ROLES.md`, `packages/quoting/src/send/prepare.ts`, `apps/api/src/modules/send/send.controller.ts`, `packages/mail/src/{microsoft,send-door}.ts` and the sync folder (grep), `packages/intake/src/service/inbound.ts` (head), `apps/api/src/common/{auth.guard,rate-limit.guard}.ts`, `apps/web/next.config.mjs`, `apps/web/middleware.ts`, `apps/web/app/(app)/rfqs/[id]/page.tsx`. Not read: `.env`, model code.

---

## 1. What it is, and what it is not

A side panel (task pane) in Outlook beside the selected mail, for **coordinators only**. For a business mail it shows what the product already knows, in the words of the product's own inbox:

- **What Aqeel found:** reference, route with flags, state, the fields read (customer, shipper, consignee, mode, route, Incoterm, cargo, ready date) and what is still missing.
- Buttons: **Make an RFQ from it**, **Open the RFQ**, and the one next-step button (**Check the request**, **Review the price**, or **Open**).
- **Drafts:** a draft the product prepared is placed into Outlook's own reply window.
- **Checks still run when a person presses Send** on RFQ mail (section 4, the heart of this plan).

Not in v1: WhatsApp (decision 27, its own plan), Gmail (section 11), appointments, anything for Owner, Admin or Manager.

## 2. Checked against DECISIONS.md

- **Decision 5 (a person presses Send; nothing leaves by itself) and the spec line "every mail linked to an RFQ goes through the one Send route".** Conflict to state plainly: a mail sent with Outlook's own Send button is sent by Exchange, not by `POST /rfqs/:id/messages/:mid/send`, so it cannot pass through that route. The test `apps/api/test/no-auto-send.unit.test.ts` also says only that route may build a transport. The design in section 4 resolves this by making **Spot's route the only sender for RFQ mail** and turning Outlook's Send into "use Spot's Send" on the clients that allow it. On clients that do not, Outlook's Send cannot be stopped; the plan says so and adds detection (section 4.5). The owner should read table 4.3 before accepting "no client may become a way round the checks": **it cannot be fully true for phones and for non-Outlook mail apps.** [verified in the sources of table 4.3]
- **Decision 13 (ordinary mail):** the panel shows nothing for ordinary mail; it calls the server with a one-way hash of the Message-ID only (section 7).
- **Decision 18 (ask-once choices):** "Send mode block or soft block" changes how strong a safety check is. It is an Admin deployment setting, never a user choice (the closing note of the second batch forbids choices about sends and checks). Listed as Q2.
- **Decision 25 (email-first, "inside Outlook"):** met on web, Windows and Mac; **only partly met on phones** (read-only panel, no drafts in the reply window). See 4.3.
- **Decisions 12, 28:** visibility and name shielding are reused unchanged because the add-in calls the same services (section 6, 7).
- Not covered by a decision (owner to accept or remove): an Admin-deployed add-in as a company-level integration; the new event `message.sent_outside_spot`; reading the Sent Items folder. See Q1, Q5.

---

## 3. What Microsoft's platform allows today (checked 5 Dec 2026)

| Topic | Fact | Source |
|---|---|---|
| Manifest types | Two production kinds for Outlook: the XML **add-in only manifest** and the JSON **unified manifest for Microsoft 365**. | https://learn.microsoft.com/en-us/office/dev/add-ins/develop/add-in-manifests |
| Unified manifest support | Supported in Outlook on the web, new Outlook on Windows, classic Outlook on Windows (Version 2307, Build 16626.20132 or later, with feature caveats). **Not supported in Outlook on Mac and not on mobile.** Page last updated 15 Oct 2026. | https://learn.microsoft.com/en-us/office/dev/add-ins/develop/unified-manifest-overview |
| Mobile and unified | Custom add-ins using the unified manifest can be deployed in Integrated apps but "won't be installable in Outlook mobile". | https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/outlook-mobile-addins |
| **Which to build on** | **The add-in only (XML) manifest**, because Smart Alerts on Mac and the phone panel need it. Revisit the unified manifest when Mac and mobile are supported. No retirement date for the XML manifest was found in the pages read [unverified absence]. | the three pages above |
| Smart Alerts | `OnMessageSend` (message) and `OnAppointmentSend` run add-in logic after the user selects Send. Introduced in Mailbox requirement set 1.12. | https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/onmessagesend-onappointmentsend-events |
| Send modes | `PromptUser` (user may Send Anyway; sent if add-in unavailable), `SoftBlock` (default; user must fix; **sent if add-in unavailable**), `Block` (not sent if conditions unmet, if the add-in cannot connect, or on load error). | same page |
| Timing | Over 5 seconds and under 5 minutes: user is told it is slow; with SoftBlock or Block the user cannot send until it finishes. At 5 minutes it times out; with SoftBlock or Block the user must press Send again. The event-based limit is "approximately 300 seconds". | same page; https://learn.microsoft.com/en-us/office/dev/add-ins/develop/event-based-activation |
| Runtime override | Send mode can be overridden at run time from requirement set 1.14; if the add-in errors or is unavailable, the manifest's mode applies. | https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/smart-alerts-onmessagesend-walkthrough |
| Dialog buttons | "Take Action" button (open a task pane or run a function) from 1.14 / 1.15; in classic Windows from Version 2412 (Build 18324.20000) a task pane or function command is required for it to show. `errorMessageMarkdown` needs 1.15. | same walkthrough |
| Supported clients (Smart Alerts) | Web browser (modern UI) yes; new Outlook on Windows yes; classic Windows 2206 (Build 15330.20196) or later yes (Exchange Online and on-premises 2016 CU22, 2019 CU12, SE); Mac 16.65 (22082700) or later yes (Exchange Online); **Android: not applicable (not supported); iOS: not applicable (not supported)**. | onmessagesend page, "Supported clients and platforms" |
| Phones, events | Outlook mobile handles only `OnNewMessageCompose`, `OnMessageRecipientsChanged`, `OnMessageFromChanged`. **No `OnMessageSend` on phones.** | https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/outlook-mobile-apis |
| What happens on a phone | The add-in does not run on Send at all, so the send proceeds as Outlook would send it. Nothing in the docs offers a phone block. (This is the reading of the two rows above, not a sentence Microsoft prints.) | same |
| Mobile panel | Mailbox requirement set 1.5 plus selected later APIs; **only Message Read is supported in general**; Microsoft 365 business and Outlook.com accounts only (no Gmail or on-premises Exchange accounts); marketplace listing of a mobile add-in needs UI-guideline compliance and, for iOS, an Apple Developer ID. | https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/outlook-mobile-addins (last updated 29 Sep 2026) |
| Not on phones | `displayReplyForm`, `displayReplyAllForm`, `displayMessageForm`, `convertToRestId`, `body.setAsync`, `body.prependAsync`, `subject.setAsync` are **unsupported** on mobile. Supported on mobile compose: `internetHeaders` get/set, `sessionData`, `setSignatureAsync`, `addFileAttachmentFromBase64Async`, `from.getAsync`. | outlook-mobile-apis page |
| Event-based limits | Work only when admin-deployed, or from an **unrestricted** Marketplace listing; need an internet connection; five event-based add-ins may run at once; handlers short and light; on classic Windows no imports (one bundled JS file) and `Office.onReady` does not run in the handler; behaviour of several add-ins on one event is not deterministic. | event-based-activation page |
| Marketplace and Block | An add-in with send mode `Block` "can only be deployed by an organization's admin" and fails Marketplace validation; PromptUser and SoftBlock may be listed. Legacy on-send (`ItemSend`) add-ins are not allowed in the store. | event-based-activation; https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/outlook-on-send-addins |
| Offline | If Outlook starts offline, Smart Alerts add-ins cannot activate. To force the check, the admin sets mailbox policy `OnSendAddinsEnabled` (web and new Windows, Exchange Online PowerShell) or the Mac key `OnSendAddinsWaitForLoad` (16.27+). Both apply to all installed add-ins, so mail cannot be sent offline. Classic Windows and Mac have a Work Offline behaviour from 2310 / 16.80. | onmessagesend page |
| Insert content | Compose body: `body.setAsync`, `body.prependAsync`, `setSelectedDataAsync` (check `getTypeAsync` first; HTML into an HTML item, text into a text item). Read mode: `item.displayReplyForm(formData)` and `displayReplyFormAsync`, `displayReplyAllForm`. | https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/insert-data-in-the-body ; https://learn.microsoft.com/en-us/javascript/api/outlook/office.messageread |
| Read ids | `item.internetMessageId` is available on a message in read mode. `body.getAsync` reads the body; on reply in web, mobile and new Windows it returns the whole thread unless `bodyMode` is set (mobile `bodyMode` from 4.2538.0). | messageread page; insert-data-in-the-body page |
| Identity: removed | Legacy Exchange user identity tokens and callback tokens "are no longer supported and turned off across all Microsoft 365 tenants" (still supported for on-premises Exchange). Page updated 14 Jul 2026. | https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/authenticate-a-user-with-an-identity-token |
| Identity: legacy SSO | `getAccessToken` is called "legacy Office single sign-on"; Microsoft points to MSAL with NAA. | https://learn.microsoft.com/en-us/office/dev/add-ins/develop/sso-in-office-add-ins |
| **Identity: recommended** | **MSAL.js with nested app authentication (NAA).** App registration needs a Single-page application redirect `brk-multihub://<add-in-domain>` (origin only). Supports Entra work or school accounts and personal Microsoft accounts. **Not supported if the add-in is loaded in an Outlook.com or Gmail mailbox.** Requirement set `NestedAppAuth 1.1`: Outlook web; Windows 2409 (18025.20000); Mac 16.89; iOS and Android v4.2433.0; GA on web, Windows, Mac, iOS, Android. Check at run time with `isSetSupported('NestedAppAuth','1.1')`; it cannot be declared in the manifest. Page updated 31 Mar 2026. | https://learn.microsoft.com/en-us/office/dev/add-ins/develop/enable-nested-app-authentication-in-your-add-in ; https://learn.microsoft.com/en-us/javascript/api/requirement-sets/common/nested-app-auth-requirement-sets |
| Dialog API | `Office.context.ui.displayDialogAsync`: the dialog URL must be on the **same full domain** (a sub-domain does not work) as the host page; HTTPS; default 80% of screen; one dialog per host window; only `messageParent` and `isSetSupported` are callable inside it; in Outlook web and new Windows do not set `window.name`. | https://learn.microsoft.com/en-us/office/dev/add-ins/develop/dialog-api-in-office-add-ins |
| Install, org-wide | Admin uploads the manifest in the Microsoft 365 admin center, Settings, **Integrated apps**, Upload custom apps; assign to everyone, users or groups (top-level groups only: nested groups are not supported); up to 200 admin-deployed Office add-ins per tenant; needs Exchange Online mailboxes and a Microsoft 365 organizational sign-in; an admin can switch it off. Any later change to an admin-deployed event-based add-in's manifest needs admin consent again. | https://learn.microsoft.com/en-us/microsoft-365/admin/manage/centralized-deployment-faq ; https://learn.microsoft.com/en-us/microsoft-365/admin/manage/manage-deployment-of-add-ins ; event-based-activation page |
| Install, per user / store | Event-based add-ins installed by a user from the store do not auto-launch unless the listing is unrestricted (and then not with Block). Options: admin-managed, restricted listing (flight code), unrestricted listing. | https://learn.microsoft.com/en-us/office/dev/add-ins/publish/autolaunch-store-options (linked from event-based-activation) |

Consequence in one line: **Smart Alerts can guard Send on the web, new Windows, classic Windows and Mac (XML manifest, admin-deployed); it cannot guard Send on Android or iOS, and no add-in guards a mail app that is not Outlook.**

---

## 4. The send design

### 4.1 What the product's Send route does today (so the add-in cannot weaken it) [verified: `packages/quoting/src/send/prepare.ts`, `apps/api/src/modules/send/send.controller.ts`]

`POST /rfqs/:id/messages/:mid/send` with `content_hash`: RFQ visible and editable by the person, `rfq.send`; hash equals the hash of the stored draft (recipients, subject, body, attachment sha); recipient shape; partner text never names the customer; customer-basis messages never go to the inside requester; **address confirmed** for customer kinds; quotation current and not expired; **approvals** re-evaluated at send; signature added (if it changes the text, nothing is sent, 409); **sanctions guard** (and blocked countries); mailbox is the person's own, connected, allowed to send (the common mailbox never sends); **hourly cap**; then the atomic claim draft to sending, then the single send call (Graph `sendMail` with the MIME Spot built, own Message-ID, PDF attached; the Graph door needs only `Mail.Send`), then the recorded outcome. A stuck `sending` is resolved by a person ("it went" / "it did not go").

### 4.2 Options evaluated

**(a) Draft placed in Outlook, send only from Spot; Smart Alerts blocks a plain send.**
- For: keeps decision 5 literal; one sender; every check, the claim and the idempotency stay. The add-in contains no check logic, so Microsoft or add-in bugs cannot loosen the checks.
- Against: only the clients that run `OnMessageSend` are guarded; a coordinator must press an add-in button ("Send with Spot") instead of Outlook's Send, which is a habit to teach; Outlook's quoted history is not sent (see 4.4: a feature for partner mail).

**(b) The add-in's `OnMessageSend` calls a checks API and, if all pass, lets Outlook/Exchange send.**
- For: the person's habit is unchanged.
- Against: **the mail would not go through the Send route** (Exchange sends it): no claim, no hourly-cap counting of the real send, no Spot Message-ID, no PDF-sha check, no recorded `sent` state until the sync sees it. The hash means "what the person read", which cannot be proved from a compose window. Time-of-check to time-of-use gap: the user can change recipients between the check and the send (the handler runs at Send, but other add-ins and Outlook's own pipeline run after). The attachment bytes would have to be hashed in the add-in. And the same limit as (a) applies: no coverage on phones. **Rejected as the main path.** Kept only as a pre-flight inside (a): the handler asks the server "would this be allowed?" so it can show the reason (blocked country, sanctions, waiting for approval) in the Smart Alert text.

**(c) Spot sends through Graph; the user presses the add-in's own Send; Outlook's Send is blocked where Smart Alerts exists.**
- This is (a) plus the button. It is the same as today's server path (Graph `sendMail`, `Mail.Send` consent per user). On phones Outlook's Send cannot be blocked; the add-in there is read-only, so the user has no "Send with Spot" button either (see 4.3).

**(d) Where the add-in cannot guard: detect and say so, server-side.**
- What Spot can still do: read the user's Sent Items (the mailbox is already connected with `Mail.Read`; the Graph reader already skips only Junk, Deleted and Drafts [verified: `packages/mail/src/microsoft.ts` `SKIP_FOLDERS`], so Sent Items may already be read; whether sent mail is processed at all is [unverified: `packages/mail/src/sync`]), match each sent mail to an RFQ by `In-Reply-To` or `References` against the stored link keys, `conversationId`, or the RFQ reference in the subject plus a recipient that is a customer or partner address of that RFQ, and when the Message-ID is not one Spot sent: record timeline `message.sent_outside_spot`, tell the coordinator, run the sanctions and blocked-country screening on the recipients after the fact and flag a match to the sanctions reviewers.
- It cannot un-send, and it cannot stop the mail. It is detection, not a guard. Say so in the product text.

### 4.3 What can and cannot be guaranteed, per client

"Guard" means: Outlook's own Send on an RFQ mail is stopped and redirected to Spot's Send route.

| Client | Smart Alerts `OnMessageSend` | Add-in manifest | Panel | Draft into reply window | Guard | What can go wrong | If the add-in is unavailable |
|---|---|---|---|---|---|---|---|
| Outlook on the web (modern) | Yes | XML or unified | yes | yes (`displayReplyForm`, `body.prependAsync`) | **Yes** with Block | User opens Outlook offline: only the `OnSendAddinsEnabled` policy forces the check; user removes a user-installed add-in (admin-fixed deployment prevents that) | Block: cannot send any mail (all mail, not only RFQ) until it loads. SoftBlock: sends. |
| New Outlook on Windows | Yes | XML or unified | yes | yes | **Yes** with Block | same as web | same |
| Classic Outlook on Windows 2206+ | Yes (any Exchange) | XML or unified (2307+, caveats) | yes | yes | **Yes** with Block | single bundled JS, no imports; Simple MAPI senders need the "Running Outlook for Simple MAPI Mail Sending" group policy; Work Offline blocks send for Block | same |
| Outlook for Mac 16.65+ | Yes (Exchange Online) | **XML only** | yes | yes | **Yes** with Block (needs the Mac policy key for offline) | unified manifest not supported; some Smart Alerts features only in preview builds (`errorMessageMarkdown`, function button) | same |
| Outlook for iOS and Android | **No** | XML (mobile section) | read-only panel, Mailbox 1.5 + selected APIs | **No** (no `displayReplyForm`, no body setters) | **None** | A coordinator can reply from the phone with Outlook's own reply and Send; nothing in Outlook stops it. | not applicable |
| Any other mail app on the user's mailbox (Apple Mail, Thunderbird, native phone mail, scripts, rules) | none | none | none | none | **None** | Spot cannot see the compose window | not applicable |
| Outlook with a Gmail or Outlook.com mailbox | NAA not supported there | n/a | n/a | n/a | **None** | out of scope in v1 | not applicable |

On every row without a guard the only protection is (d) detection after the fact plus company policy. **Recommendation to the owner:** state in the Admin guide that RFQ mail must not be answered from a phone Outlook or another mail app; Spot's own site and (later) the WhatsApp/web inbox are the way to answer from a phone. Whether an Exchange admin can block replies from Outlook mobile for selected users (device access rules, Intune app protection) is [unverified]; ask the customer's IT.

### 4.4 Recommended design (a + c, with b only as a pre-flight, and d everywhere)

1. **The panel on an RFQ mail offers "Draft a reply".** The server prepares the draft as a Spot message (`rfq_message`, status draft) exactly as the inbox does. On desktop and web the add-in opens Outlook's reply window (`displayReplyFormAsync`) with the draft text, or, if the user already opened a reply, fills it (`body.setAsync` after `getTypeAsync`). It also stamps the window with `internetHeaders.setAsync('X-Spot-Draft', '<message id>')` and `sessionData` (both exist on mobile compose, 1.8 and 1.11) and shows an **infobar** "Spot checks this mail before it goes: use Send with Spot in the panel." [infobar API availability per client: unverified]
2. **The compose panel's main button is "Send with Spot".** It does three things in order: (i) reads the window's To, Cc, Subject and body; (ii) if different from what the server placed, sends the new text to the draft (`PUT`), the server stores a new version and hash, and the panel **shows the text Spot will send** (the person reads it; this is the "what the person read" for the hash); (iii) calls the existing Send route with that hash. Every check in 4.1 runs there, unchanged. The errors the route returns (`sanctions_blocked`, `address_not_confirmed`, `waiting_for_approval`, `customer_in_partner_message`, `hourly_cap`, `changed_read_again`, `signature_changed_show_again`) are shown in the panel in the same words as in the web app.
3. **Spot sends the text Spot holds, not the Outlook window.** Outlook's quoted history, signature blocks and fonts are not sent. This also closes a leak: an Outlook reply to a customer mail drags the customer's text into a partner mail; Spot's own text never does (rule "no customer in partner text").
4. **Outlook's own Send on a stamped window:** the `OnMessageSend` handler sees `X-Spot-Draft` locally, makes no network call, and completes with `allowEvent: false` and a short message in the user's language: "This is an RFQ mail. Press Send with Spot in the panel." with **Take Action** opening the panel (1.14+). The handler never sends and never calls the model.
5. **Outlook's own Send on a reply that the add-in did not stamp** (the user pressed Reply themselves): at `OnMessageCompose` (1.12; off the send path) the add-in calls the server once with a hash of the thread key (`conversationId`; whether `In-Reply-To` is readable at that moment is [unverified]) and, if the thread is linked to an RFQ the person may see, stamps the window `sessionData` and shows the infobar. At send the handler reads the stamp locally: stamped means the path in 4; no stamp means `allowEvent: true` at once (ordinary mail must never wait on a network call and never be blocked). Fail-open for unstamped mail is the cost of not delaying every mail the company sends; detection (d) is the backstop.
6. **Send mode:** deploy with **Block** for companies that want a real guard (Admin-deployed, so not on the Marketplace), **SoftBlock** for a trial. Block has a cost that must be said aloud: if the add-in cannot load, **every** mail from those users is stopped (documented behaviour above), not only RFQ mail. SoftBlock lets the mail go when the add-in is down, which silently removes the guard. Default: **SoftBlock for the first month, then Block** (Q2). A runtime override to PromptUser for unstamped mail is possible from 1.14 but does not help the unavailable case (the manifest mode applies).
7. **Time budget:** the handler's work on stamped mail is local; the only network call is optional (a pre-flight "would this be allowed" to show the reason). Keep it under 3 seconds; the 5-second slow-dialog threshold applies to all users' mail.
8. **Phones:** the panel is read-only. "Draft a reply" is replaced by **"Open in Spot"** (opens the browser on the draft; send there). No guard (table 4.3).

### 4.5 Learning that a mail went from Outlook, and never sending twice

- **Spot's own sends:** already recorded with `rfc_message_id_hash` and a `rfq_mail_link` row (`role 'sent'`) [verified: `recordSent`]. When the Sent Items sync sees that Message-ID it is ignored (no timeline entry, no second record).
- **Sent from Outlook outside Spot** (phone, other app, user bypass): the 4.2(d) rule writes `message.sent_outside_spot`, tells the coordinator, and links the mail's Message-ID so that the customer's reply threads back to the RFQ. Only mail linked to an RFQ is considered; **unlinked sent mail is ignored and not stored** (decision 13).
- **The Outlook draft that Spot already sent:** after a successful Spot send the add-in closes the compose item (`item.close()`, 1.3; what it does to the saved draft is [unverified], test on each client) and the server marks the message `sent`. A later press of Outlook's Send on the same stamped window finds the stamp, asks the server, gets `already_sent` (409 from the existing route), and the handler blocks with "Already sent." Spot never builds a second MIME for a message whose status is not `draft` (the claim UPDATE is atomic [verified]).
- **A stuck claim:** unchanged: the existing "it went / it did not go" decision by a person applies; the add-in shows the same two buttons.

---

## 5. The panel, and sharing with the product's own inbox (decisions 23, 26, 29)

- **One implementation.** "What Aqeel found", the bunching of mail by context and the state names are produced by one server service and one React component library used by both the product's inbox and the pane; the pane is a thin client. Nothing in the add-in decides what an RFQ is.
- **Endpoints for the pane** (all under `/addin/*`, bearer-token only, section 6): `GET /addin/mail/lookup?h=<hash>` (is this mail linked to an RFQ the person may see; returns the card or nothing), `POST /addin/mail/make-rfq` (idempotent; reads the mail), `GET /addin/rfqs/:id/found` (the same summary view the inbox uses), `GET /addin/rfqs/:id/next` (which of the three buttons and its URL), `POST /addin/rfqs/:id/draft` (prepare a draft), `PUT /addin/messages/:mid` (store an edit from Outlook), and the existing Send route (reachable with a bearer token through the same guard; see 6.3).
- **The two review screens ("Check the request", "Review the price").** The pane is narrow (desktop panes are about the width of a phone; the exact width is [unverified] and differs per client; mobile is full width). Options: (1) inside the pane: unusable for tables of lanes and prices; (2) a dialog (`displayDialogAsync`): the dialog URL must be on the **same full domain as the pane** [verified], so the product's own domain (which also sends `frame-ancestors 'none'` and `X-Frame-Options: DENY` [verified: `apps/web/next.config.mjs`]) cannot be the dialog unless the pane lives on the same host, and whether the cookie session works inside the dialog's browser context is [unverified]; (3) a **browser tab** on the product's own URL, signed in by the user's normal session. **Recommendation: v1 opens a browser tab** (same URLs as the inbox, so the same screens and the same Send step); the pane shows a one-line summary and the button. Try a same-origin dialog for "Check the request" only after the device test matrix (section 9) shows cookies work in it on all four desktop clients. On phones always a tab.
- **State on the pane:** unmatched mail shows "Make an RFQ from it" only when the product's own intake already classed it as a business mail; for ordinary mail the pane shows only a neutral line and no button (section 7).

---

## 6. Sign-in, tenancy and roles

### 6.1 Sign-in: MSAL + NAA (not `getAccessToken`, not Exchange tokens)

Microsoft: Exchange identity and callback tokens are off; `getAccessToken` is legacy; **NAA is the recommendation** (section 3). Flow:

1. One Entra app registration owned by the **product company** (multi-tenant, "organizations" accounts), with an exposed API scope (for example `access_as_user`) for the Spot API, and the SPA redirect `brk-multihub://<add-in host>`. Customer admins grant consent for their tenant when they deploy (admin consent prompt in the admin center, or a consent URL) [consent mechanics: unverified in detail].
2. The pane calls `createNestablePublicClientApplication` (MSAL.js), gets a token for the Spot API silently (Outlook is the trusted broker), and sends it as `Authorization: Bearer` on every call.
3. **First use, linking:** the token proves `tid` and `oid` (use these, never the e-mail address, which is not a safe key). The server has no link yet, so the pane opens a **Spot sign-in** (browser tab, Spot's own password and second factor), and on success the server stores `identity_link(tenant, app_user, entra_tid, entra_oid)`. Afterwards the bearer token alone authenticates. Unlinking is a button in the product's account page and an Admin action when a person is deactivated (decision: deactivation also revokes links).
4. The server validates every token: signature (Microsoft JWKS), `iss` with the tenant id, `aud` equal to the Spot API id, `exp`, `scp`, and then looks up `(tid, oid)`. No match: 401 `not_linked` with no data. Tenant comes **only** from the link, never from a header or body the client sends; the request then runs inside `withTenant(...)` like every other route.
5. Phones: NAA is GA on iOS and Android from v4.2433.0 [verified]; add-ins are for Microsoft 365 and Outlook.com mailboxes only, and NAA is not supported for Outlook.com or Gmail mailboxes [verified], so **only work or school (Entra) mailboxes** in v1.

### 6.2 Roles

- Only users who hold `rfq.work` as a Sales coordinator (and an Owner marked also a coordinator) are served. For Owner, Admin and Manager tokens the API answers 403 `not_a_coordinator` and the pane shows one line "This panel is for sales coordinators" and **no data**. Manager and Owner do not read RFQs (`docs/plans/ROLES.md` section 3).
- Visibility is the existing `rfqVisibleSql` and `visibleRfq` (own or unassigned); a hidden RFQ answers 404 **identically** to an unknown mail, so the pane cannot reveal that a colleague holds a mail. Mail in the **common mailbox** (read-only) may be shown to coordinators if its RFQ is unassigned; whether Outlook runs add-ins in a shared mailbox for a delegate is [unverified].

### 6.3 Calling the API: tokens, not cookies

The product's web uses an HttpOnly session cookie and an `x-csrf-token` header derived from it [verified: `apps/api/src/common/auth.guard.ts`]. A task pane runs on another origin (the add-in host), so cookies and the CSRF scheme do not apply and must not be bent to fit.

- Add a second guard, `AddinAuthGuard`, on `/addin/*` only: **accepts only `Authorization: Bearer <Entra token>`**, ignores any cookie, so a cross-site browser request can never ride a session (this removes the CSRF class for these routes; the existing cookie guard stays for the rest).
- The Send route is shared with the web app, so the add-in does not call it with a cookie; it calls a thin `/addin/rfqs/:id/messages/:mid/send` that runs the same controller method and `prepareSend` after the bearer guard has set `req.session` and `req.tenantId`. `@ViaAqeel('send')` stays the same. The "only the Send route builds a transport" test then gets one more caller route and must be updated (named in section 12).
- **CORS** on `/addin/*` only: `Access-Control-Allow-Origin` exactly the add-in origin (no wildcard), `Allow-Headers: Authorization, Content-Type, Idempotency-Key`, **no credentials**. Preflight cached 10 minutes.
- **Rate limits:** add entries to `LIMITS` in `apps/api/src/common/rate-limit.guard.ts` by `Controller.handler` name (the test `apps/api/test/limits.db.test.ts` fails by name for a missing one [verified]). Proposed per user per minute: lookup 120, found 60, make-rfq 6, draft 20, edit 30, send 10; plus a per-tenant ceiling on make-rfq. Make-rfq is the only route that costs a model read, so it also counts against the Aqeel daily caps.

---

## 7. Privacy: what the add-in reads, and what it sends

Principle: **the add-in reads and sends the least; the server, which already has the mailbox connection, does the reading.**

| Moment | The add-in sends | The server does | Stored |
|---|---|---|---|
| Panel opens on a mail | `sha256(internetMessageId)` only (the pane never reads the body), plus the bearer token | looks up the existing `rfq_mail_link` key hashes (`rfq_mail_link.key_hash` and `rfc_message_id_hash` are already Message-ID hashes; whether the pane's `sha256` must match `hashMessageId` exactly is for the builder to align) and the inbox ledger | nothing |
| The mail is ordinary or unknown | same | answers 204; **no card, no alert, no model call, nothing stored** | nothing |
| Mail is linked to an RFQ | same | returns the same "What Aqeel found" the inbox shows | nothing new |
| User clicks **Make an RFQ from it** (the only moment a mail is read for the pane) | `internetMessageId` and an `Idempotency-Key` | **fetches the mail through Graph** with the user's own connected mailbox (the code already looks messages up by `internetMessageId`: `packages/mail/src/microsoft.ts`), reads it in memory exactly as inbound intake does (name shielding on before the model, decision 28), keeps only the facts and the short supporting sentences, never the full text (the rule in the head of `packages/intake/src/service/inbound.ts`) | the RFQ and its supporting sentences |
| User's mailbox is not connected to Spot | the pane says "Connect your mailbox to read this mail", with a link to the Mailboxes page | nothing | nothing |
| Optional fallback (Q6) | `item.body.getAsync` text, only on the same click, over TLS, processed in memory | same read path | same |

Why the id and not the body: (1) the body would be sent for every mail the user selects, including private ordinary mail; (2) the server reads the identical MIME through Graph, so the result is the same as the inbox's (no second reader to keep in step); (3) a compromised pane or a token cannot hand the server text of other mail. Cost: the user's Spot must already have their mailbox connected, which the product's own inbox needs anyway. On phones `convertToRestId` is unsupported, which does not matter because the server looks up by `internetMessageId`. [mobile `internetMessageId` availability is in the read-mode interface; not separately listed for mobile: unverified]

Sending nothing at all until a click would also be possible (the pane shows "Look at this mail" and nothing else); the hash lookup is chosen because it reveals nothing the server did not already ingest from the same mailbox and makes the panel useful on open. If the owner prefers zero calls on ordinary mail, switch to click-to-look (Q7).

---

## 8. Security

- **Hosting:** static files (HTML, one bundled JS per entry, icons) on a **separate HTTPS origin**, for example `addin.<product domain>`, with a valid certificate; not on the web app's origin, whose CSP forbids framing. HTTPS is required by Office [the requirement is a general Office add-ins rule: unverified for this plan, confirmed by the dialog page for dialogs].
- **CSP for the add-in origin:** `default-src 'none'; script-src 'self' https://appsforoffice.microsoft.com; connect-src 'self' https://<api host> https://login.microsoftonline.com; img-src 'self' data:; style-src 'self'; frame-ancestors https://outlook.office.com https://outlook.office365.com https://*.office.com https://*.microsoft.com` [list of Outlook hosts that must be allowed to frame the pane: unverified, test in each client]. No inline script; no third-party analytics. Office.js is loaded from Microsoft's CDN (Microsoft's documented way; self-hosting Office.js is not supported [unverified]).
- **Manifest hygiene:** the XML manifest lists exact domains (`AppDomains`), no wildcards; permission level `ReadItem` for the pane and the minimum needed for compose (`ReadWriteItem`); `Block` only when the Admin asks for it. Sign and version the manifest; every change to an admin-deployed event-based add-in needs admin consent again [verified], so the manifest is changed rarely and behaviour changes ship in the hosted JS.
- **Token handling:** MSAL cache in memory (the NAA broker holds the long-lived credential); the pane never stores tokens in `localStorage`.
- **Input:** treat everything from Outlook as hostile (subject, display names): render as text, never HTML; the "text to place into the window" comes from the server, is escaped, and is inserted as HTML only through the API's `coercionType`.
- **Abuse:** idempotency key on make-rfq and send; 429 with `Retry-After` as the web app does.
- **Admin switch:** the Aqeel on/off switch (decision 24) and the Admin's mailbox settings apply to the add-in routes too.

---

## 9. Testing

- **Unit:** the handler logic (`OnMessageSend`, `OnMessageCompose`) and the pane view models tested against a **fake `Office` object**; the server routes against the existing fake Graph (`packages/mail/test/fake-graph.ts`) and DB tests, including the limits test and the "only the Send route sends" test.
- **Playwright:** can drive the pane's pages in an ordinary browser tab with `Office` stubbed (all layouts, Arabic/RTL, error text), and can drive **Outlook on the web** in a test tenant for one or two smoke paths (open mail, see panel, press Send with Spot). It **cannot** drive classic Outlook, new Outlook, Mac Outlook or phones; sign-in with a second factor in a test tenant is awkward and flaky. Keep Playwright to browser-hosted flows.
- **Sideloading:** web and new Outlook: upload the manifest as a custom add-in for one test user; classic Windows and Mac: sideload from a manifest file or deploy through the admin center to a test group (event-based add-ins launch only when admin-deployed [verified]). Phones: the Microsoft page "Test your Outlook add-in on mobile devices" (linked from the mobile page; not read). Use a Microsoft 365 developer test tenant [the developer program's current terms in 2026: unverified] with an Exchange Online mailbox.
- **Manual client matrix** before each release (a printed checklist): the seven rows of table 4.3, each with: panel opens; draft placed; Outlook Send blocked on stamped mail; Send with Spot sends; second press blocked as already sent; offline start; add-in unavailable (block the add-in host in the firewall) under Block and SoftBlock.
- **Contract tests** for each Microsoft API the plan depends on, run at the start of a release against a test tenant; any change in Microsoft's doc tables in section 3 is a ticket.

## 10. Arabic and right-to-left

- Language: the user's saved Spot language (the same `getLang()` as the web) decides the pane's language and `dir`; `Office.context.displayLanguage` is only a first-run hint.
- One dictionary, shared with the web (`T.tsx`): every string in English and Arabic before it ships, including the Smart Alert message (plain text or Markdown from 1.15; Outlook's own buttons "Don't Send" and "Take Action" use Outlook's language, not ours).
- Layout with CSS logical properties (`margin-inline-start`, not `left`); icons that imply direction are mirrored; numbers, references (`MS-...`), ports and Latin names are wrapped in `<bdi>` so a Latin name inside Arabic text does not reorder; dates follow the web app's formatting.
- Test with Outlook set to Arabic on web and Windows, and a mixed Arabic/Latin customer name.

---

## 11. Installing it, and Gmail later

### Microsoft 365
1. **Admin deployment is the supported way** (needed for event-based activation and for `Block`): the company's Admin (the role that owns mail integration, `ROLES.md` row "Mail and WhatsApp integration") opens the Microsoft 365 admin center, Settings, Integrated apps, Upload custom apps, uploads the manifest (or enters the manifest URL), assigns **everyone or a top-level group of coordinators**, grants consent, and sets fixed (cannot be removed) or available. Nested groups do not work [verified]. The Admin guide gets a one-page checklist with screenshots, including the offline policy (4.3) when `Block` is chosen.
2. **Marketplace (AppSource) listing** is for a later broadly-available listing: allowed only with PromptUser or SoftBlock, and for event-based activation to work for a user-installed copy the listing must be **unrestricted**; mobile support adds UI-guideline review and an Apple Developer ID for iOS [verified: mobile page]. Store review and its timing are [unverified]; plan on weeks. v1 does **not** need the store.
3. Per-user sideload exists for testing only.

### Gmail (later; not planned in detail)
- A **Google Workspace add-on for Gmail** has **contextual triggers** that fire for every message regardless of content (so the panel call would have to be the same hash lookup), and **compose triggers** that show a card in the compose window; add-ons can insert content into an active draft (`UpdateDraftActionResponse`: subject, body, recipients). [verified: https://developers.google.com/workspace/add-ons/concepts/workspace-triggers ; https://developers.google.com/workspace/add-ons/gmail/extending-compose-ui]
- **Send-time hook:** the trigger types Google lists are homepage, Calendar eventOpen and eventUpdate, Drive onItemsSelected, Gmail compose, Gmail contextual and Editor onFileScopeGranted. **None of them fires on Send; there is no `OnMessageSend` equivalent in Google's documentation** (searched 5 Dec 2026; absence of evidence, so [unverified absence]). A Gmail user can therefore always press Gmail's own Send; the only guard is "send from Spot" plus detection (4.2(d)) through the Gmail API Sent folder.
- Marketplace publishing and OAuth verification for restricted Gmail scopes (including a security assessment) are [unverified: not read]. Size L. Not before Outlook has run with real users.

---

## 12. Code touch points (for the builder, not done here)

New: `apps/addin` (static pane and handlers, bundled), `apps/api/src/modules/addin` (guard, routes, `identity_link` table and migration, never editing an applied migration), shared view services extracted from the inbox, the Sent Items detector in `packages/mail`/`packages/intake`. Changed: `rate-limit.guard.ts` (limits), `no-auto-send.unit.test.ts` (one more allowed caller, explicitly named), `packages/quoting/src/send` (a "draft updated from Outlook" function that stores a new hash and never sends), the web's Mailboxes/Account pages (link and unlink the Microsoft identity). Nothing in `prepareSend` changes: that is the point.

---

## 13. Build order, sizes, and which comes first

Sizes: S = 1 to 2 days, M = 3 to 5, L = 6 to 10 (one developer who knows the repo).

| # | Step | Size | Depends on |
|---|---|---|---|
| 1 | Product's own inbox with bunching, shared "What Aqeel found" service and component, both review screens (decisions 23, 26) | L (its own plan) | none |
| 2 | Sent Items detector: `message.sent_outside_spot`, match by link keys, after-the-fact screening, ignore Spot's own | M | 1 |
| 3 | `/addin/*` API: bearer guard, `identity_link`, CORS, limits, hashed lookup, `found`, `next` | M | 1 |
| 4 | Add-in shell: XML manifest, pane host, MSAL/NAA, hosting and CSP, Entra registration, Arabic/RTL | M | 3 |
| 5 | Panel content and actions: Make an RFQ (read via Graph), Open, next-step button, phone read-only manifest | M | 3, 4 |
| 6 | Draft into the reply window, `X-Spot-Draft` stamp, edit round-trip to a new draft hash | M | 5 |
| 7 | "Send with Spot", `OnMessageCompose` stamping, `OnMessageSend` handler (stamped = block), Smart Alert texts in Arabic and English | L | 6 |
| 8 | Admin guide, deployment checklist, offline policy notes, test tenant, client matrix, contract tests | M | 7 |
| 9 | Optional dialog for "Check the request" if the cookie test passes | S | 5 |
| 10 | Gmail add-on (later) | L | 1, 2 |

Totals: panel only (steps 3 to 5) about 10 to 14 days after the inbox; with drafts and the send guard (6 to 8) about 25 to 32 days; Sent Items detection (2) is needed with or without the add-in.

**Which first: the product's own inbox.** Reasons: (1) every part the pane shows (bunching, "What Aqeel found", the two review screens, the Send step) must exist once, in the product, and the pane is then a thin client; building the pane first would build them twice or build them inside a 330-pixel panel. (2) The inbox carries no platform risk (no manifest, no admin consent, no per-client behaviour, no Microsoft schedule). (3) The send guard is only partly achievable in Outlook (table 4.3); the product's own inbox is the one place where "a person presses Send, and every check runs" is true on every device including a phone. (4) The Sent Items detector and the Graph-by-Message-ID read are needed by the inbox too. Then a **read-only pane** (step 5, cheap, low risk, shows value to pilot companies), then drafts and the guard.

## 14. Risks

1. **Per-client differences** (table 4.3): phones and non-Outlook apps have no guard. Mitigation: policy text, detection, honest UI.
2. **Block mode can stop all of a user's mail** when the add-in cannot load. Mitigation: SoftBlock for a trial, a status page, a documented Admin switch to turn the add-in off in the admin center, local-only work on the send path.
3. **Microsoft changes:** manifest model (unified vs XML; Mac and mobile still unsupported for unified at the time of writing), requirement sets (Smart Alerts features arrive per client at different builds; several are Mac preview only), Exchange tokens already removed once. Mitigation: pin minimum versions, the contract tests in section 9, subscribe to the Office Add-ins release notes, XML manifest with a documented migration path (Microsoft's "manage both manifests" guidance: https://learn.microsoft.com/en-us/office/dev/add-ins/concepts/duplicate-legacy-metaos-add-ins).
4. **Admin consent churn:** any manifest change on an admin-deployed event-based add-in needs the customer admin's consent again. Mitigation: stable manifest, behaviour in hosted JS.
5. **Store review** (if listed): timing and rules unverified; mobile adds Apple Developer ID and UI review.
6. **Fail-open for unstamped replies** (4.4 item 5): a user who replies in a way the add-in did not stamp can send plain. Detection catches it afterwards only.
7. **Draft/window round-trip:** Outlook HTML, signatures and quoted text differ per client; the "show the text Spot will send" step is the safeguard; test each client.
8. **Offline start** bypass unless the Exchange or Mac policy is set (documented side effect: no sending offline at all).
9. **Identity mapping errors** (wrong person's data): mitigated by `(tid, oid)` keys, the explicit first-time Spot sign-in, 404 for hidden RFQs.
10. **Privacy surprise:** mitigated by hash-only lookup and read-only-on-click.

## 15. Before building, re-read these pages (the plan depends on them)

onmessagesend-onappointmentsend-events; smart-alerts-onmessagesend-walkthrough; event-based-activation; outlook-mobile-apis; outlook-mobile-addins; unified-manifest-overview; enable-nested-app-authentication-in-your-add-in; nested-app-auth-requirement-sets; dialog-api-in-office-add-ins; centralized-deployment-faq; autolaunch-store-options. (All under https://learn.microsoft.com/en-us/office/dev/add-ins/ or https://learn.microsoft.com/en-us/microsoft-365/admin/manage/.)

---

## Questions for the owner (each with the default used above)

1. **Is "every RFQ mail goes through Spot's Send route" required even where Outlook cannot be stopped (phones, other mail apps)?** Default: no; Spot guards where Smart Alerts exist, detects and records elsewhere, and the Admin guide says "do not answer RFQ mail from a phone Outlook". Needs a decision because it is a wording change to decision 5's reading.
2. **Block or soft block?** Default: soft block for the first month per company, then block, set by the Admin at deployment, never a user choice. Block can stop all mail if the add-in is down.
3. **Is it acceptable that RFQ mail is sent by Spot (Graph) and not by Exchange from the Outlook window, so Outlook's quoted history and fonts are not in the sent mail?** Default: yes (also prevents the customer text leaking into partner mail).
4. **Which accounts?** Default: Microsoft 365 work or school mailboxes only (Entra); no Gmail or Outlook.com mailbox in Outlook, no on-premises Exchange.
5. **May Spot read Sent Items and record "sent outside Spot", and alert the coordinator?** Default: yes, only for mail linked to an RFQ; unlinked sent mail ignored and not stored.
6. **If the user's mailbox is not connected to Spot, may the pane send the body for one explicit click?** Default: no in v1; the pane asks them to connect the mailbox.
7. **Hash lookup when a mail is selected, or nothing until a click?** Default: hash-only lookup on open (answers 204 for ordinary mail, stores nothing).
8. **Review screens in a browser tab or a dialog?** Default: browser tab in v1.
9. **Manifest:** XML (needed for Mac and phones) now, unified later? Default: yes.
10. **Phones:** read-only panel plus "Open in Spot", no draft in the Outlook reply window (not possible there). Default: yes.
11. **Who deploys it?** Default: the company's Admin, org-wide to a coordinators group; no AppSource listing in v1.
12. **Second factor for coordinators in the first-time Spot sign-in that links the Microsoft identity?** Default: whatever the company's current rule for coordinators is (the second factor is required for Admin and Owner only, decision text); Entra's own sign-in already applies the tenant's conditional access.
