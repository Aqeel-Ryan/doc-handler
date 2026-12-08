# WhatsApp in the inbox: plan (documents only, no code written)

Written 5 Dec 2026 against the owner's spec. Tags: **[verified]** = read in the file or on the Meta page named (with the page's own date where it shows one); **[unverified]** = inferred, not found, or could not be confirmed. Every Meta claim has a link in section 19.

**This document REPLACES the Round 10 plan where they differ** (section 2 lists exactly where). Where this document is silent, `docs/plans/AQEEL.md` section J and K (staff side, Meta setup) and `docs/plans/SPOT-PLAN.md` ("Scope change, 3 Dec 2026") stand.

**[reconciled 8 Dec, batch 4]** Reconciled with DECISIONS.md 1 to 70 in round 4.2. The conflicts, the stale references, the defaults, the items that need the owner and the build order are in `docs/records/WHATSAPP-RECONCILE.md`. Where this file and that record differ, the record and DECISIONS.md win. In short:
- **Direct route only, two numbers** (customer line, staff line; decision 67 and the third-batch ruling). **No coexistence and no Tech Provider work**: section 5 is background only, and step W7 is out of batch 4.
- **Decision 33 settles the storage question.** WhatsApp message text is kept sealed for 30 days (the Admin sets 7 to 90).
- **Decision 30 holds:** one list, no "unmatched list", no "Other", no cards. An enquiry from an unknown number that the rules are unsure of gets the Possible RFQ mark; a clear one settles as an RFQ (decision 40).
- **The quotation goes through the one Send route** with `rfq.send`, and there is no `whatsapp.send`. A tapped Accept follows ask-once choice 3 (decision 68). The follow-up template is ask-once choice 11, off by default (decision 69). Templates are **English first** (decision 52).
- **Photos and documents are read only on a person's press, through the decision-70 local reader.** Voice notes are played, not transcribed.
- **Staff line:** coordinators and Managers link their own account, the Admin does not, and an unlinked number gets no reply. Aqeel does the tasks that are possible by a confirm button, and sending stays in MARSA (decision 67; the table is in the record, section 5).
- Builds: 4.3 customer line, 4.4 staff line, 4.5 templates record, the Meta stand-in and END-CHECKLIST.

**Checked against DECISIONS.md (original, 5 Dec; superseded by the line above):** decisions 5, 11, 13, 25 to 29 read. No conflict, with three notes. (a) Decision 11 says "WhatsApp for lookups, intake and alerts" (staff); decision 27 widens it to customers' conversations: this plan does that and nothing more. (b) Decision 5 ("nothing leaves by itself") is read as: nothing goes to a customer or any non-staff number without a person pressing Send. The two things that do leave by themselves are the ones already decided for staff: an answer to a staff member's own question, and opt-in alerts to a staff member's own number (AQEEL.md J4). Section 9 says how code keeps that line. (c) The storage rule ("the full text of customer mail is not stored; short supporting sentences are", SPOT-PLAN item 6, `docs/guides/mailboxes.md`) is not in DECISIONS.md but is a product rule; WhatsApp cannot follow it as it stands (section 7). That is an owner decision.

---

## 1. The short version

1. Customers' WhatsApp messages to the company number arrive in the product and sit in the bunch of their RFQ beside the email. A coordinator replies from the product and presses Send. Nothing is answered by itself. **[reconciled 8 Dec, batch 4]** A chat that is not an RFQ is an ordinary row in the same list, shown as it is (decisions 13 and 30). An RFQ chat carries the status tag and opens the right pane (decisions 60 and 61). MARSA sends no read receipt and no typing indicator (decisions 5 and 31).
2. Meta's facts that shape everything [all verified, section 19]: free-text replies only inside 24 hours of the customer's last message; after that only an approved template; Meta charges per delivered message since 1 July 2025; **since 1 Oct 2026 free-text replies ("service") and utility templates inside the window are charged again**, with 1,000 free service messages a month per business phone number; messages from customers are free.
3. **Meta has no way to read a message later.** No history endpoint, no history of webhooks. So the bunch can only show what the product itself kept. The storage rule must change for WhatsApp, or the inbox cannot show a conversation (section 7). Recommendation: keep message text encrypted for N days (default 30) and delete it; owner decision. **[reconciled 8 Dec, batch 4] Settled by decision 33** (30 days; the Admin sets 7 to 90).
4. **[reconciled 8 Dec, batch 4] Parked by decision 67 and the order (no coexistence, no Tech Provider work); kept as background.** **Coexistence** (keep using the WhatsApp Business phone app on the same number) exists and is documented, but Meta's documentation requires the connecting party to be a **Solution Partner or Tech Provider**. A forwarder cannot switch it on from its own app by the documented route. MARSA would have to become a Tech Provider (business verification, app review, access verification) [verified; whether a company can self-onboard coexistence with its own app is unresolved in Meta's own forum: [unverified]] (section 5).
5. **AI-use policy:** Meta Terms for WhatsApp Business Platform section 4.7 bans "AI Providers" whose AI is the primary functionality. An RFQ tool where the model is incidental, with no bot talking to customers, is outside that ban in my reading, but Meta decides "in its sole discretion". Section 4.1(b) (no sharing WhatsApp data with third parties except a Solution Provider) needs a lawyer's reading because message text goes to a model (section 12).
6. A personal WhatsApp number cannot be read by any product, and there is no side panel inside the WhatsApp app. See section 3.
7. Recommendation on numbers: **two numbers**, a customer line (the company's number, coexistence if available) and a staff line for Aqeel (Cloud API only). Reason: section 9. **[reconciled 8 Dec, batch 4]** Two numbers, both on the direct route (Cloud API only, a new number not on any phone app). There is no coexistence (decision 67).

---

## 2. What this replaces in the Round 10 plan

| Earlier text | Where | Now |
|---|---|---|
| "Staff only. ... Nothing is sent to anyone else" | AQEEL.md J1 | Replaced for the customer line: customers' messages come in, and a person sends replies. Staff side unchanged. |
| "`customer.ts`, `whatsapp-window.ts`, `intake.ts`, `telegram.ts`, `poll.ts`, `customer_whatsapp_window` dropped (staff only; no customer WhatsApp; no stranger numbers kept; no media)" | AQEEL.md section C table (line 119) | Customer WhatsApp is in. Customer numbers are kept (encrypted, looked up by HMAC). The 24-hour window is tracked per customer number again (the old `windowOpen` idea, `deliver.ts:14`, is the starting point). Telegram stays dropped. |
| "Text only. Images, documents, voice notes ... one reply in the open window: 'I can read text only'" | AQEEL.md J7, and "remove image/document parse" in the `whatsapp.ts` row (line 112) | Replaced for the customer line: media is received, scanned, shown (section 8). Also, **no auto-reply of any kind to a customer** (decision 5). On the staff line, unsupported media still gets the one "text only" reply, because that is an answer to a staff member's own message. |
| "Unknown sender: one pointer reply, at most 3 an hour" | AQEEL.md J6 | Replaced: on the customer line an unknown number is a possible customer, never answered by itself. On the staff line, a message that is not a valid link code is silent by default (owner may restore the pointer, Question 13). **[reconciled 8 Dec, batch 4]** Silent, by the order ("an unlinked number gets no reply"). |
| "Alerts ... default off; 6 an hour, 30 a day, working hours only" and the 12 template versions | AQEEL.md J4, K1; SPOT-PLAN decision (17) | Kept for staff. One fact changed: **an alert inside the window is no longer free** (section 6). **[reconciled 8 Dec, batch 4]** The kinds are those of `docs/records/ALERTS-QUIET.md` whose receiver can link a number (`quote_expiring` is removed). There is one English template per kind plus "more updates"; Arabic comes later (decision 52). The list is in WHATSAPP-RECONCILE section 3, 4.4. |
| "Meta signatures carry no timestamp [unverified]" | AQEEL.md J3 | Now verified: the documented signature is an HMAC of the body only, no timestamp. Replay protection stays the message-id dedupe. |
| `WA_*` single-company environment variables | AQEEL.md section K and the env table | Replaced for the token, app secret and phone-number ids: they move to a per-company connection record (section 10). The names `WA_TOKEN`, `WA_APP_SECRET`, `WA_PHONE_NUMBER_ID` remain valid for a single-company deployment and local tests only. |
| "Round 10 size M-L" | SPOT-PLAN line 165 | Sizes in section 17. |
| "Nothing is submitted to Meta until the owner confirms the English and a native speaker has read the Arabic" | SPOT-PLAN (21) | Kept. |

Kept as they were: the link-code flow (J8), STOP for staff (J5), the staff lookups and intake (J1 staff part), the price switch (E4), rate limits for staff (J6 staff part), security summary (J9) and the test list (J10) with the additions in section 15.

---

## 3. What cannot be done, plainly

- **A personal WhatsApp number cannot be read by any product.** The platform only connects a *business* phone number. A number already registered on WhatsApp must be deleted first before it can be registered for Cloud API [verified, phone-numbers page]. If a coexistence number is re-registered on the ordinary WhatsApp app, the Cloud API link is dropped (`BUSINESS_DOWNGRADE`) [verified, coexistence page]. Unofficial tools that read a personal chat by driving WhatsApp Web are not planned: Meta's terms forbid scraping the platform (Terms 4.1(f)) and the account can be disabled [verified for the terms; the account risk is [unverified]].
- **There is no side panel inside the WhatsApp app.** The product cannot put a panel, a button or a lookup inside the WhatsApp phone app or WhatsApp Web. The only inbound route is webhooks to our server.
- **A coordinator's own phone chats are invisible.** A coordinator who writes to a customer from a personal number is outside the product. They can forward the text to the staff line (intake), as designed.
- **No per-user numbers.** One business phone number per role (customer line, staff line) per company. A coordinator cannot have "their own" WhatsApp inside the product.
- **No reading of old conversations.** Nothing sent before connection reaches us, except the one-time coexistence history sync (section 5). There is no endpoint to fetch a message again [verified: "There are no APIs for fetching historical webhook data, so capture and store webhook payloads accordingly"].
- **Groups are not supported** on the platform side of coexistence (not synchronised) [verified].
- **The product cannot know which coordinator typed a reply in the phone app** (section 5).

---

## 4. Meta facts (each with its page in section 19)

### 4.1 The customer service window and templates
- A 24-hour timer starts when a user messages or calls the business and resets on each new user message. While open, any non-template ("service") message may be sent; when closed, only approved templates [verified, "Service messages", updated 4 Nov 2026]. A message sent the instant the window closes can fail; Meta notes a "known issue" where a reply cannot be sent even inside the window [verified, same page].
- Businesses must have the user's **opt-in** before messaging [verified, opt-in page and policy; section 13].
- Template categories on the platform are **marketing, utility, authentication** (templates); **service** is the category of non-template messages (and "Meta Business Agent", Meta's own AI product, which we do not use) [verified, pricing page updated 2 Dec 2026].
- Templates are reviewed automatically, "up to 24 hours" [verified, templates overview]. A template submitted as utility that Meta judges to be marketing "is approved as MARKETING" since 9 April 2025, with no 24-hour notice for businesses flagged as abusing it [verified, template categorization]. The review can be asked for again within 60 days.
- A template's language is set at creation and Meta does not translate; each language counts against the template limit [verified, templates overview]. **Arabic is supported** (`ar`, also `ar_AE`, `ar_QA`, `ar_LB`, `ar_EG`, `ar_MA`) [verified, supported languages]. For Saudi Arabia, Kuwait, Oman and Bahrain use `ar`. There is no Meta document I found that names a GCC-specific template restriction [unverified: absence of a restriction in the pages I read].
- Interactive reply buttons: up to **3** buttons, label at most **20** characters, body at most **1,024** characters, header may be **document**, image, text or video; a button's id is ours, up to 256 characters [verified, interactive reply buttons page]. Free-form, so inside the window only. A template with a document header and quick-reply buttons is the outside-the-window form [verified that templates can have document headers and buttons; that the PDF can be supplied at send time is [unverified]].

### 4.2 What a message costs (pricing page updated 2 Dec 2026, rates effective 1 Oct 2026)
- **Per delivered message since 1 July 2025**, by category and by the recipient's country calling code. Messages from users to the business are not charged. Charged when *delivered*, not sent [verified].
- Rates in USD per delivered message, from Meta's USD rate card (effective 1 Oct 2026) [verified, read from the USD list-rate file linked on the pricing page]:

| Market | Marketing | Utility | Authentication | Service (free-text) |
|---|---|---|---|---|
| United Arab Emirates | 0.0576 | 0.0157 | 0.0157 | 0.0157 |
| Saudi Arabia | 0.0576 | 0.0107 | 0.0107 | 0.0107 |
| Qatar | 0.0341 | 0.0120 | 0.0120 | 0.0120 |
| Kuwait | 0.0792 | 0.0440 | 0.0440 | 0.0440 |
| Oman | 0.0341 | 0.0247 | 0.0247 | 0.0247 |
| Bahrain (priced as "Rest of Middle East") | 0.0392 | 0.0091 | 0.0091 | 0.0091 |

- **What a coordinator's reply costs:** one *service* message at the customer's market rate, e.g. USD 0.0157 for a customer with a +971 number, **after** the first 1,000 service messages each month for that business phone number (the free tier resets monthly, no roll-over). A reply-buttons message carrying the quotation PDF is one service message. A reply as a template (outside the window) is utility (or marketing if Meta re-classifies it) [verified].
- **Utility templates sent inside the window were free from 1 July 2025 and are charged again from 1 Oct 2026** [verified]. So an alert to a staff member costs the utility rate whether or not their window is open, unless it is sent as free text inside the window (then it counts in the free tier).
- **Free entry point window:** if the customer wrote from a Click-to-WhatsApp ad on a phone (not desktop or web) and the business replies within the window, that reply is free and opens a window of up to 7 days in which marketing, utility, authentication and service messages are free [verified]. Only relevant if the company runs such ads.
- **Messages sent from the WhatsApp Business app after coexistence remain free;** messages sent through the Cloud API are priced [verified, coexistence page].
- **Currencies:** billing can be in AED or SAR (launched 1 April 2026) or USD; there is no QAR, KWD, OMR or BHD billing currency among the 16 enabled [verified]. The currency is chosen when the Messaging account is created and cannot be changed afterwards, except through Meta's migration APIs [verified].
- **A payment method must be on file** in Meta's Billing Hub or service messages stop being delivered once the free tier is used [verified].
- **Rates move.** New rate cards take effect 1 Jan 2027 (the announcement names the USD, INR and IDR cards and Colombia; it does not name the UAE rows; [unverified] whether any GCC rate changes). Re-read the pricing page before launch.
- Volume tiers (utility and authentication discounts) exist only at volume and are ignored here [verified they exist].

### 4.3 Limits and quality
- A new business portfolio can message **250 unique customers a day outside the window**; verifying the business or sending 2,000 messages with good-quality templates moves it to 2,000, then automatic scaling to 10,000, 100,000, unlimited. Replies inside the window do not count [verified, messaging limits page, 21 May 2026]. Fine for this product: it replies to people who wrote first.
- **Quality:** from users' blocks, reports, mutes and archives over seven days; low quality for a sustained time means rate limiting; repeat violations mean blocks of 1 to 30 days on templates or all messages, then an account lock [verified, send-messages and policy-enforcement pages]. Templates have a GREEN/YELLOW/RED rating and can be paused or disabled [verified].
- Throughput: 20 messages a second for numbers on coexistence, more otherwise [verified for coexistence]. Irrelevant at 20 RFQs a day.
- New portfolios may register **two** business phone numbers (20 once verified or at the 2,000 limit) [verified]. Two numbers (customer line, staff line) fit.

### 4.4 Display name, number registration, verification
- A display name is required when registering; it shows in the number's profile and, after "display name verification", in chat lists. Verification starts automatically once the number reaches a higher messaging limit; names can change 10 times in 30 days; after approval of a change, re-register within 14 days [verified, display names]. The naming rules themselves are in a Help Center article [unverified: not read; the company name as on its licence is the safe choice].
- A number must be owned by the company, have a country and area code, and receive SMS or voice calls. Mobile numbers are recommended; landlines and VoIP work by voice; a number behind a phone menu must pass registration calls to a person [verified]. A number registered with the consumer app or WhatsApp Business app must be deleted from it first (except the coexistence route) [verified].
- Business verification: needed to become a Tech Provider; for a direct company it is one of the paths to a 2,000 limit and raises the number cap to 20 [verified]. Documents for GCC companies: [unverified].

### 4.5 Webhooks
- Meta signs each POST with `X-Hub-Signature-256: sha256=` HMAC-SHA256 of the raw body with the app secret; compare after the prefix; no timestamp [verified, create-webhook-endpoint page].
- Respond **200**; anything else is retried "immediately, then a few more times with decreasing frequency over the next 7 days"; duplicates can occur; a POST may batch up to **1,000** updates; batching "cannot be guaranteed" so handle each individually [verified]. Order of delivery is not promised [unverified: not stated; assume none].
- Message fields: text, image, audio (with `voice: true` for voice notes), document, interactive replies (`button_reply` with our button id, `list_reply`), `edit` (within 15 minutes), `revoke` (within two days), system messages (number or user-id change) [verified]. Status webhooks give sent, delivered, read, failed with a pricing object [verified].
- Usernames: **a WhatsApp user who adopts a username may reach us with no phone number**, only a business-scoped user id (BSUID) and the username; "your integration should handle this scenario gracefully" [verified, business-scoped user IDs page]. Matching by phone number therefore works for most customers but not all (section 11). A message can be sent to a BSUID [verified].

### 4.6 Media
- Webhook carries a media id. Fetch its URL with the API; **the URL expires after 5 minutes**; the downloaded file is checked against the `sha256` in the response. Media IDs returned by the API expire after **30 days** and uploaded media persists 30 days (stated for upload; for inbound media assume the same, [unverified]). Maximum media message size on Cloud API: **100 MB** (a webhook tells us when a user's file is too big) [verified, media page, 30 Oct 2026].
- Whether the download needs the bearer token: [unverified] (assume yes).

### 4.7 What Meta keeps
- Messages: "a maximum retention period of 30 days" for retransmission; encrypted at rest; user identifiers deleted within 30 days of the last status update; Meta is the data processor for the business [verified, data privacy page].
- **Local storage:** per phone number, choose where message content (text, media, template content) is stored at rest. For the GCC the options are **United Arab Emirates (AE)** and **Bahrain (BH)** (other options are in Asia, Europe, Brazil, South Africa, Canada). Data may sit in Meta's international centres up to 60 minutes while in use. It can be enabled only while the number is unregistered, so it must be set at registration [verified, local storage and registration pages]. Compatibility with coexistence: [unverified].
- A custom "No Storage" configuration keeps data up to an hour only, and then a webhook outage over an hour loses messages (error 131035) [verified, no-storage page]. Not recommended.
- With coexistence the messages also live in the WhatsApp Business app on the phone and in WhatsApp's own systems [unverified what Meta keeps for coexistence chats beyond the above].

---

## 5. Coexistence, and the route to it

**[reconciled 8 Dec, batch 4] PARKED.** Decision 67 says "direct connection only; coexistence with the phone app comes later", and the order says "no coexistence, no Tech Provider work". This section is kept as background for later. Only 5.5 (the direct route) and the "Direct" row of 5.6 apply now. The recommendation in 5.6 to start the Tech Provider steps is withdrawn, and END-CHECKLIST 10.10 is parked (round 4.5).

### 5.1 What it is (Meta's page: "Onboard WhatsApp Business app users", updated 14 Nov 2026)
A company that already uses the **WhatsApp Business app** (not the ordinary WhatsApp app) on its number can connect that number to the Cloud API and keep using the app one-to-one. Meta calls it coexistence in support channels. History and messages are kept in sync between the two [verified].

### 5.2 How it is switched on
1. The company must be onboarded through **Embedded Signup** configured with `featureType: whatsapp_business_app_onboarding` (on version 5 it is on by default) [verified].
2. The company enters its Business app number, then copies a code shown by WhatsApp, taps **Connect** in the Business app, confirms, and chooses whether to **share chat history** [verified].
3. The connecting party then exchanges the token code, subscribes to the webhooks (including `account_update`, `history`, `smb_app_state_sync`, `smb_message_echoes`), **skips number registration** (already registered), and has **24 hours** to start the contacts and history sync (each can be requested once) or the company must be offboarded and start again [verified].

### 5.3 Eligibility
- Business app version **2.24.17 or higher** [verified].
- **"You must already be a Solution Partner or Tech Provider"** [verified, requirements list]. Embedded Signup for coexistence is a feature of partners' apps. Meta's own overview says internal-only apps should use "Cloud API Get Started" [verified, partners page]. Whether a company that owns both the app and the number can run coexistence for itself without becoming a Tech Provider is **not answered in the documentation**; unresolved questions from other companies sit on Meta's developer forum [unverified: ask Meta Developer Support before committing].

### 5.4 Limits and what stops working
- Fixed throughput **20 messages a second** [verified].
- **Features switched off or not available on the API:** disappearing messages are turned off for 1:1 chats; view-once and live-location messages disabled; **broadcast lists** disabled (existing ones read-only); groups not synchronised; calls, catalogue, orders, status, greeting/away messages, quick replies, labels, business profile, channels are not on the API (the app keeps its own; the API cannot use them) [verified].
- **History:** 1:1 chats of the most recent **6 months** and the contacts can be synchronised, once, within 24 hours of onboarding, only if the owner agrees at the phone [verified]. After that every new message arrives as a webhook (customer messages) or an **echo** (messages typed in the app or a linked device).
- **Linked devices:** up to four companions; at onboarding all are unlinked and must be re-linked; WhatsApp for Windows and for WearOS are unsupported; a customer using an unsupported companion may not trigger webhooks (error 131060) [verified].
- **The phone must stay alive.** The connection is dropped if the main phone is inactive about **14 days** (`PRIMARY_INACTIVITY`) or a companion about 30 days; also on re-registration on a new device, number change, or switching to the ordinary app [verified, `account_update` reasons]. A phone in a drawer breaks the inbox. The product must show the Admin a banner on `account_update` and re-onboarding follows the "reconnect" flow.
- **Window rules:** the 24-hour window only counts customer messages received after onboarding; a message that arrived just before cannot be answered free-text from the API. **Messages sent from the phone app are not subject to the window**, are free, and do not open, extend or affect the Cloud API window [verified].
- **Offboarding:** only the company, from the app (Settings, Account, Business Platform, Disconnect); the deregister API cannot do it [verified].
- **Attribution:** an echo shows that "someone typed on the phone"; the product cannot tell which coordinator. Reports that credit time to quote and similar per person (decision "Accepted details", Reports) cannot credit those messages. They show in the bunch as "sent from the WhatsApp Business app". A person's act (decision 5) is still satisfied: a person pressed send, in the app.
- **Visibility bypass:** the phone app shows every customer's chat to whoever holds the phone or a linked device, including conversations of RFQs that coordinator may not see in the product. This is the cost of coexistence and the owner should accept it knowingly (Question 3).

### 5.5 Without coexistence (the direct route)
The number is deleted from the WhatsApp Business app and registered for the Cloud API only. Nobody can use a phone app on it; replying is only possible through the product (or Meta's own web tools [unverified whether WhatsApp Manager offers a usable inbox for Cloud API numbers]). The product is then a single point of failure for customer replies, and the service-window rule applies to every reply. This is the simplest route, works with Meta's test number today, and is what the earlier Round 10 plan assumed.

### 5.6 Business Solution Provider, direct, or Tech Provider
| | What it means | What a small forwarder or MARSA must do |
|---|---|---|
| **Direct** (the company is its own developer) | The company creates a Meta app (WhatsApp use case), a business portfolio and a Messaging account (formerly "WABA"), registers its number, makes a **system user** and a long-lived token, sets the webhook and templates. | No app review. Meta's own page: "if you are a direct developer, meaning only you or your business accesses your own data, use a System User access token" [verified]. The Admin does it (END-CHECKLIST phase 10, AQEEL.md section K). No coexistence by the documented route. |
| **Tech Provider** (what MARSA would be, serving many forwarders) | MARSA's own Meta app runs Embedded Signup; each forwarder logs in, picks or creates assets, and grants MARSA access; MARSA uses per-client "business tokens". Needed for coexistence. | MARSA: **verify its business**; pass **App Review** for advanced access to `whatsapp_business_messaging` and `whatsapp_business_management` (a video of a message sent from the app and received in WhatsApp, a video of a template being created, documentation); **Access Verification** for more than 10 new clients in 7 days (raises the limit to 200); handle the extra webhooks; each client **adds its own payment method** (Tech Providers have no credit line) [verified: get-started-for-tech-providers, 20 Aug 2026; embedded-signup overview, 29 Oct 2026]. Time: [unverified, days to weeks]. |
| **Solution Partner** | A Tech Provider with a credit line who can invoice clients. "A lengthy process" [verified]. | Not recommended for a small forwarder tool. |
| **A reseller BSP** (a third-party company that hosts the number for the forwarder) | Someone else holds the connection. | MARSA could connect to the BSP's API instead of Meta's. Terms and fees [unverified]; not planned. The webhook and send parts in section 10 would become an adapter. |

**Recommendation.** Build everything against a *connection record* (section 10) so that both routes work. Develop and test on Meta's test number through the direct route. **Start the Tech Provider steps now** (they wait on Meta): verify MARSA's own business, build and record the two App Review videos once the inbox can send, apply. Offer coexistence to a forwarder only when MARSA is a Tech Provider. If Meta turns MARSA down or is slow, a forwarder uses the direct route on a **new** number and keeps its old number on the phone app for personal chats (Question 1).

---

## 6. The staff side (Aqeel on WhatsApp), restated with the Cloud API

The design in AQEEL.md J stands: link by one-time code; lookups (my RFQs, status of one, what waits on me, unassigned); intake of a forwarded or typed message as an RFQ; opt-in alerts; nothing is acted on from WhatsApp; no prices unless "prices on WhatsApp" is on; any act is "open it in the app" with a link (the confirm card is in the app); names shown as last four digits.

**[reconciled 8 Dec, batch 4]** Decision 67 replaces "nothing is acted on from WhatsApp".
- **Who links:** a coordinator, an Owner marked also a coordinator, or a Manager (only while the Managers switch is on) links their own account with a code. A plain Owner and the Admin have no staff line. An unlinked number gets no reply.
- **What Aqeel does:** the tasks that are possible, each by a **confirm button** on WhatsApp (the `aqeel_card` row sent as reply buttons; the tap is the person's press, runs the normal route as that person, and is good once, for 30 minutes).
- **Send stays in MARSA.** `propose_send` is not built on WhatsApp; a prepared mail gets an alert and a link.
- **Manager approvals:** a Manager approves or declines by button only where the Owner allows prices on WhatsApp (`whatsapp_prices_enabled`); otherwise the alert carries a link.
- **Limits:** visibility and role limits are exactly those of the web app (`rfqVisibleSql`; a Manager sees no unassigned RFQ).
- **Alerts** follow `docs/records/ALERTS-QUIET.md`.
- Intake is read, shown and created only on the "Create RFQ" button.

The task table and the 4.4 build are in `docs/records/WHATSAPP-RECONCILE.md` sections 3 and 5.

**What the Cloud API changes:**
1. **Who is staff.** The product tells staff from customers by the **company's staff list of linked numbers** (`whatsapp_identity`, with the HMAC registry from AQEEL.md section H). Nothing else makes a sender staff: not a name, not a message that says "I am Ahmed". A number joins the list only by redeeming a code created in the app by that signed-in person.
2. **By the line, not by the sender.** A message to the **customer line** is always a customer conversation, even if the number is on the staff list (it shows an "internal number" mark and is never answered by Aqeel). A message to the **staff line** gets lookups only from linked numbers; from anyone else, silence (except a valid code).
3. **One number or two: two.** A single number would put staff lookups and alerts in the same chat list as customers; with coexistence they would also show in the shared Business app, and their echoes would reach every holder of the phone (visibility of one person's RFQ list to the others). Two numbers (both within the new-portfolio cap of two, section 4.3) keep Aqeel's conversations private and keep coexistence for customers only. Cost: a second SIM, a second display name, a second verification, a second 1,000-message free tier (a benefit). The staff line is Cloud API only, direct route works.
4. **The window for alerts.** A staff member's window opens when they message the staff line and lasts 24 hours from their latest message. Outside it, an alert **must** be an approved **utility template**. The six templates of AQEEL.md K1 (rfq_allotted, rfq_unclaimed, partner_replied, customer_answered, quote_expiring, and "N more updates"), each in English (`en`) and Arabic (`ar`), so twelve template versions, variables only the RFQ reference, an hour count or a date (no names, no amounts). **[reconciled 8 Dec, batch 4]** Stale. The kinds are those of ALERTS-QUIET whose receiver can link a number (`rfq_new`, not `rfq_allotted`; `quote_expiring` is removed). English only in version 1 (decision 52). The list is in WHATSAPP-RECONCILE 3, 4.4. Review up to 24 hours; Meta may re-classify to marketing (UAE rate 0.0576 instead of 0.0157), so the wording must be strictly transactional: it is triggered by the person's own opt-in, names a specific RFQ, has no promotion [verified categorisation rule].
5. **Cost of an alert** is a utility message at the staff member's market rate, in or out of the window (section 4.2); alerts sent as free text inside the window count toward the free tier. Alert limits already set stay: at most 6 an hour and 30 a day per user, working hours only, per-kind opt-in off by default, "more updates" past the limit.
6. **What does not change:** a person must be a linked, active Owner-as-coordinator or coordinator; a deactivated person's link stops at once and their stored number is erased (section 13). **[reconciled 8 Dec, batch 4]** Managers may link too (decision 67). The Admin and a plain Owner may not.
7. **Alerts about customer WhatsApp** (a customer wrote on an RFQ I hold) use the existing alert kinds: `customer_answered` and the reply notice. They carry no customer text and no name, as the existing alerts do.

---

## 7. The storage-rule problem and the recommendation

**[reconciled 8 Dec, batch 4]** Option B is now **decision 33**: WhatsApp message text is kept encrypted for 30 days (the Admin sets 7 to 90) and then deleted, and email text stays unstored. Retention is an **Admin** setting, not an Owner one. Messages that join no RFQ are "ordinary chat" rows (decision 30), not "Other". Two storage items are not covered by decision 33 and wait for the owner (WHATSAPP-RECONCILE N1, N2): media bytes (section 8), and how long the customer number record (`wa_party`) is kept.

**The rule today:** the full text of customer mail is not stored; short supporting sentences (at most 300 characters each) are kept on the RFQ; attachments of customers are not stored; the mail itself is fetched again from the mailbox when someone opens it ("Where is the customer's text? Not stored. Open the mail in the mailbox", `docs/guides/customer-answers.md`).

**Why WhatsApp cannot follow it:** email has a place the product can read again (the mailbox). WhatsApp has none: Meta offers no way to read a message later, keeps content only up to 30 days for retransmission, and does not let us fetch it (section 4.5, 4.7). On the direct route there is no other copy anywhere. So "show the conversation (the bunch)" is impossible without keeping something.

**Options:**

| Option | What the coordinator sees | Verdict |
|---|---|---|
| A. Keep only the short supporting sentences and "a message arrived" | No conversation. The coordinator must read the customer in the phone app, which only exists with coexistence, and cannot then reply from the product with context. On the direct route the customer's words are simply lost. | **Bad.** Not workable. |
| B. Keep each message for N days, encrypted, delete automatically | The whole conversation for N days; after that the RFQ keeps only the short sentences and a timeline line ("WhatsApp message received, text deleted after 30 days"). | **Recommended.** It needs a rule change the owner must make. |
| C. Rely on the coexistence phone-app history | The product still gets each new message as a webhook, so it still has to keep it to show it. The app's history cannot be read by the product after the one-time sync. | Does not remove the need for B. |
| D. Keep only the media id and fetch media again from Meta for up to 30 days | Photos, files and voice notes without storing the bytes. | **Good for media** (like email attachments), section 8. [unverified that an inbound media id works for 30 days.] |

**Recommendation (owner decision, Question 2):**
- The rule is reworded: "The full text of customer **mail** is not stored; it stays in the mailbox. **WhatsApp messages exist nowhere else the product can read, so they are kept, encrypted, for the number of days the Admin sets (30 to start with, 7 to 90) and then deleted.** Short sentences that support a value are kept on the RFQ as before."
- 30 days matches Meta's own 30-day retention and Aqeel's conversation retention (`aqeel_retention_days`), so there is one story to tell the company: nothing is kept longer than Meta keeps it unless it became a supporting sentence.
- Stored per message: direction, time, message id, kind (text, image, audio/voice, document, button tap, template, system, edit, revoke), the **text encrypted** (AES-256-GCM in the same key ring as the mail tokens, new domain `WA`, bound to the row like `mailbox.token:<id>`), delivery status and error code, reply-to message id, which coordinator pressed Send (or "sent from the WhatsApp Business app"), the template name, the content hash of what a person was shown, and for media only the media id, mime type, size and sha256 (bytes per section 8). The WhatsApp profile name is stored as shown but never trusted as the customer's name.
- A daily worker `purgeWhatsApp` (the pattern of `purgeAqeel`, AQEEL.md I) deletes `body_enc`, media files and rows past the date, then writes `whatsapp.purged` with counts. A customer's "revoke" (they deleted a message) removes the stored text at once; an "edit" replaces it (the original text is not kept) [verified the webhooks exist; the policy of honouring them is ours].
- Anything the model read stays as before: only the short supporting sentences.
- Outbound text is kept the same N days (it is our own words), then only the hash, time, sender and template name stay on the timeline.
- Messages that join no RFQ (chatter, "Other") are kept the same N days and then deleted; they never become a card or an alert (decision 13 applied: ordinary messages appear only in the conversation list, "Other").
- The audit log gets: connection created/changed (Admin), a person sent a WhatsApp message (hash, not text), purge counts, the owner's retention change.

**"Live":** nothing is fetched live. A message is shown from our store within seconds of the webhook. If the owner will not accept B, the honest fall-back is A with coexistence only, which is a different, weaker product ("a message arrived; open the phone app").

---

## 8. Media, voice notes and photos

**[settled by the owner, 8 Dec 2026; built in round 4.3]** The owner's ruling: "WhatsApp media (photos, documents, voice notes) are kept like message text under decision 33: encrypted, 30 days (the Admin's 7 to 90), then deleted; malware-scanned; shown in the chat. With the direct route there is no phone app to open them on. A photo or document is read only when a person asks, through round 4.1. Voice notes can be played, not transcribed."
- **Keeping the files:** the worker downloads each file once (Meta's id, through the transport interface), checks its size (16 MB photos, voice notes and videos; 25 MB documents), judges it by its BYTES, malware-scans it with the scanner partner-reply files pass (`@spot/storage` `MalwareScanner`: clamd, the development scanner outside production), fail closed, and keeps it SEALED with the WA key ring in the private object store, in `wa_media`, with the message's expiry. The purge deletes the object with its message.
- **Showing:** a real image inline, a PDF opened or downloaded, a voice note as a player, anything else as a download; a file the scan refused, or that could not be scanned, is never shown or read, with the reason.
- **Reading (decision 70):** only when a person presses "Read" on a photo or a document, through the round 4.1 vision readers (the local step runs inside the gateway), with the rights of "Read an image". The result is shown; nothing is saved.
- **Voice notes:** played, never transcribed (no path reads audio).

**Pipeline for each inbound media message** (worker, not the webhook request):
1. Webhook stores the message row with the media id, mime, size and sha256 and answers 200.
2. Worker asks Meta for the URL (valid 5 minutes), downloads within that time, **checks the size** (our cap 16 MB for images and voice, 25 MB for documents, below Meta's 100 MB; larger is shown as "file too large, ask the customer to send it by email"), **checks the sha256** against Meta's value, checks the mime by content, not by the declared type.
3. **Malware scan before anything is shown:** the existing scanner in `packages/storage/src/malware.ts` (`ClamdScanner`, `DevScanner` only in development) [verified]. Clean: store in the object store with the same expiry as the message. Infected or the scanner unavailable: the file is **not shown**, the message says "file held back", retry with back-off, never opened; an infected file is deleted and the event is audit-logged (name and hash only). This is the same rule the mail path uses [unverified: the exact mail rule text was not re-read; confirm in the mail code at build].
4. Served from the API as an attachment with a fixed content type, never inline HTML or SVG; the link needs sign-in and the RFQ's visibility.
5. Unmatched conversation files are visible only to coordinators of the unmatched list (same rule as common-mailbox cards).

**Voice notes** (`audio` with `voice: true`, `audio/ogg; codecs=opus`) [verified]. Default: **shown as a player in the bunch, not transcribed.** Reasons: a transcript needs a speech-to-text service that Anthropic's model does not provide [unverified for Dec 2026], so it would be a new supplier receiving the customer's voice (which is personal data of a kind that can identify a person); name shielding (decision 28) **cannot** shield a name inside audio before it is transcribed, so the only place shielding could apply is on the transcript afterwards; Arabic dialect accuracy is unproven [unverified]; cost is per audio minute [unverified, typically cents]. **Proposal if the owner wants it:** a "Transcribe this" button per voice note, pressed by a coordinator, off by default, Admin switch, daily cap, the transcript kept only as supporting sentences, and a supplier named in the privacy text. Not in v1.

**Photos.** A photo is shown (after the scan) as a thumbnail. **Reading it with the image reader** (`packages/vision`) happens **only when a coordinator presses "Read this image as a request"**, because customers' WhatsApp photos are mostly cargo or documents rather than RFQ sheets, because each read counts against the company's daily image cap (`image_reads_per_day`, default 50) and costs about USD 0.020 [verified in the Round 8 recording note], and because the email path reads images only "when the text gave nothing". A coordinator-pressed read follows the same trust rules as email images: values marked "Read from an image", never suggested until a person confirms, short evidence sentences only. Optional later (Question 6): auto-read a first photo from a known customer with no text, like email.

**Documents (PDF, Word, Excel):** their text layer can be read by `@spot/filetext` when a coordinator uses "Make an RFQ from this", as with email attachments; the file is not kept beyond the message's expiry.

**Stickers, location, contacts, calls:** location and contact cards are shown as text lines; stickers as "sticker"; calls only as "customer called on WhatsApp" if the calls webhook is subscribed (not in v1). A customer's contact card shows the number inside it, which then sits in Meta's contact book [verified in local storage page] only if that feature is enabled: leave it off.

---

## 9. Number ownership, who may send, and guarding "nothing leaves by itself"

- **The number, the Meta business portfolio and the Messaging account belong to the company, never to a person.** The Admin holds them, with at least **two** administrators of the Meta business portfolio and two-step sign-in on the Meta accounts, so that one person leaving cannot lock the company out. The Cloud API token is a **system user** token (long-lived, not tied to a person) [verified]; for a Tech Provider onboarding it is a business token scoped to the client [verified]; what happens to it when the Facebook user who ran Embedded Signup leaves is [unverified]: record who ran it and ask Meta.
- **When an employee leaves:** deactivation (Admin) already sends their open RFQs to unassigned; the WhatsApp conversations follow the RFQs, so nothing is stranded. Their staff-line link is removed, their stored staff number erased, alerts stop. If the leaver carried the **phone** with the WhatsApp Business app, the phone is a company asset; its 14-day inactivity rule (section 5.4) means it must be handed on the same day. Customer-line messages the leaver wrote in the app remain in the thread as "sent from the WhatsApp Business app".
- **Who may send:** a new permission `whatsapp.send`, given to the same people as `rfq.send` (Owner-as-coordinator and coordinators), checked on the RFQ the thread belongs to (a thread with no RFQ yet: any coordinator, like a common-mailbox card). Managers, Owner (as Owner) and Admin never send. **[reconciled 8 Dec, batch 4]** There is no `whatsapp.send`. The quotation and the customer templates (need details, follow-up) are RFQ drafts and go through **the one Send route** (`POST /rfqs/:id/messages/:mid/send`, `rfq.send`, channel `whatsapp`). A free-text reply a person types goes through the chat reply route, the WhatsApp equivalent of the inbox reply (decision 42): pressed by a person, with the same window, opt-in, STOP and number checks, and never reachable by a worker, timer, model, Aqeel or webhook. A reply on an unassigned RFQ chat claims the RFQ (decision 44d).
- **The Send route** is the same shape as email Send: the screen shows the exact text, buttons and file; the person presses Send; the route checks the hash of what was shown, the window, opt-in/stop, that the number is the thread's own number, and writes the row. **No worker, timer, model or Aqeel path can call it.** The existing "never reaches the send door" tests are extended to the new files; a new test asserts that nothing under the customer-line code imports the staff alert sender and vice versa; the staff alert sender reads recipients only from the staff registry and refuses a number that is also a customer party in the same company.
- **Text a model produced is a draft** (decision 5, polish rules of SPOT-PLAN (11)): a draft reply may be suggested; the person edits and presses Send. Nothing is pre-sent, no "I got your message" acknowledgement, no template.
- **What the customer sees:** the company's display name; the coordinator's name is not shown by the platform. The product may append nothing but what the person wrote. **[reconciled 8 Dec, batch 4]** No email footer goes on WhatsApp (decision 36 is about mail). MARSA never marks a customer's message read on Meta and never sends a typing indicator (decisions 5 and 31).

---

## 10. Tenancy, connection, tokens, webhook security

**Tenancy:** one customer line and at most one staff line per company. Per-user numbers are not possible (section 3). The Admin's "mail and WhatsApp integration" screen (decision "Role definitions", ROLES.md row at line 63, `settings.system`) holds the connection; the Owner sees only the retention and prices switches (Owner policy), the Admin sees no messages. **[reconciled 8 Dec, batch 4]** Retention is the **Admin's** (decision 33). The Owner holds only "prices on WhatsApp" (`whatsapp_prices_enabled`, END-CHECKLIST 10.6; no route sets it yet). The route column holds `direct` only for now.

**Connection record** (new table `whatsapp_connection`): company, purpose (`customer` or `staff`), route (`direct` or `tech_provider`), phone number id, Messaging account id, last four digits shown, token (encrypted), app secret (encrypted), webhook verify value (hash), status, coexistence on/off, data-storage region, last webhook time, last `account_update`. One endpoint `POST /webhooks/whatsapp/:connectionKey` where `connectionKey` is an unguessable id (so the right secret is chosen before the body is parsed), or one shared endpoint for a Tech Provider app using the phone number id from the payload after the signature passes. Both are supported.

**Token storage:** like the mail secrets in `packages/mail/src/secret.ts` (AES-256-GCM, versioned key ring in `@spot/kernel`, record `v2.<keyId>.<iv>.<tag>.<ciphertext>`, bound to the row, never logged, never returned to the browser): a new ring domain `WA` with `WA_TOKEN_KEY` (32 bytes, base64) and `WA_TOKEN_KEYS` / `WA_TOKEN_KEY_ACTIVE` for rotation. The same ring seals message text. A separate HMAC key `WA_PHONE_KEY` looks up numbers (a phone number space is small; a plain hash can be reversed, as AQEEL.md H already says). No key in `.env` for a company's token once records exist.

**Webhook receiving** (reuses the AQEEL.md J3 shape):
1. `GET`: handshake with the verify value.
2. `POST`: raw body (the app needs raw-body capture, AQEEL.md line 117), **HMAC-SHA256 with the connection's app secret, constant-time compare** with `X-Hub-Signature-256` [verified]; bad or missing: 401 and nothing parsed; unconfigured: 503; body cap (a batch can be up to 1,000 updates).
3. Parse each update independently; ignore any other `phone_number_id`.
4. **Idempotency:** the message id (`wamid`) is unique; a second delivery changes nothing. Statuses are keyed by message id + status + timestamp. Dedupe rows are kept 14 days (Meta retries up to 7). [verified retries and duplicates]
5. **Ordering:** a status can arrive before its message, an edit before the original, a reply before the message it quotes. Sort by the message timestamp; keep an orphan status for a few minutes; apply an edit or revoke when the original appears. Display order is the customer's timestamp. [ordering unverified, therefore handled]
6. **Respond 200 after the message row is saved**, then queue the heavy work (media download and scan, reading, matching) on the existing queue (AQEEL.md J3 decision). An exception before saving returns non-200 so Meta retries. Meta redelivers for 7 days; if our service is down longer, those messages are lost; a health check alerts the Admin if the customer line has had no webhook for N working hours and a replay of the week is impossible.
7. Subscribe to: `messages`, `account_update`, `account_alerts`, `phone_number_quality_update`, `phone_number_name_update`, `message_template_status_update` and `message_template_quality_update`, `template_category_update`, `business_capability_update`; and for coexistence `history`, `smb_app_state_sync`, `smb_message_echoes` [verified names].
8. Meta's `account_update` for a restriction or disconnection shows to the Admin as a banner and **switches template sending off** (a safe direction).
9. Replay beyond the dedupe: a captured signed body replayed later is dropped by the id; the only effect of an old valid message would be an old line. No action ever runs from an inbound message.

**Prompt injection:** a customer's message is data. It never becomes a recipient, a tool call or a link. The model that reads an enquiry gets a fixed schema and no tools (the same as email).

---

## 11. The inbox, joining the bunch, one person on two channels

**Conversation = (company line, customer number).** The thread shows messages in time order; with the RFQ page the bunch shows email and WhatsApp interleaved with a channel mark. Decision 26 (bunching by context) is built in another plan; this plan only adds a second source to it, called `whatsapp`.

**[reconciled 8 Dec, batch 4]** The inbox was built in batch 3: decisions 30 and 59 to 63, `packages/intake/src/inbox/work.ts` (tag, step, Needs me, folder), `apps/web/components/features/inbox/` (`InboxView`, `RfqPanel`, `pane/`), and `apps/api/src/modules/inbox/inbox.controller.ts`. WhatsApp is added there as a second source.
- **One list.** Chats sit among mail with a WhatsApp mark. An RFQ chat's messages are grouped with that RFQ's bunch and get the tag and the right pane. The messages of a number that joined no RFQ form one ordinary chat row, shown as it is.
- **Not in the plan any more:** no "unmatched list", no "Other", no card (decision 30).
- **Sorting by rules (decision 32):** number, known contact, reply context, reference, then text. The model reads only chats the rules settle as RFQ chats.
- **Possible RFQ:** an enquiry from an unknown number that the rules are unsure of gets the Possible RFQ mark with "Make an RFQ from it" and "Not for us". On the customer line "Not for us" applies to everyone, with a 12-hour undo (decision 40).
- **Visibility (plan Q10 default):**

  | Who | Sees |
  |---|---|
  | Coordinator | RFQ chats under decision 12, and every ordinary chat |
  | Manager | Only the RFQ chats of their own coordinators |
  | Owner (plain) and Admin | None |

**Joining an RFQ** (a person confirms any weak guess):
1. A customer **replying to a message we sent** (the `context.id` of an inbound message is our message id) joins that message's RFQ. Strong.
2. A reference in the text (`RFQ-2026-0042`, the existing `identifiers.ts`) joins that RFQ if the thread's customer owns it. Strong.
3. A thread with exactly one open RFQ of the linked customer contact in the last 30 days joins it. Medium.
4. Otherwise the thread is **unattached**: it shows in the unmatched list for every coordinator (like common-mailbox cards); one click "Make an RFQ" or "Add to RFQ...".
5. A message that reads as an enquiry (the existing gate) from a known customer contact creates an RFQ with source `whatsapp`, assigned by the company's assignment rules, with the RFQ's sanctions and customer-match checks as for email. An enquiry from an **unknown number** is a labelled card, not an RFQ, until a person decides ("WhatsApp from a new number"). Fragments ("hi", "need quote", "20ft x2") are grouped: read after the conversation has been quiet **2 minutes** (setting, default), again if more arrives before a person confirms; ordinary chatter is "Other" and never a card, alert or reminder (decision 13).

**The same customer on email and WhatsApp (proposal).**
- `customer_contact.phone` is free text today [verified in `0001_spot.sql`]. Add a normalised E.164 digit string derived on write (best effort using the company's country as default), stored beside the original.
- On a new thread whose number (from `wa_id`) equals a contact's normalised phone, the product **suggests** "This looks like Ahmed at Acme (phone matches)" and **a person confirms once**; after that the thread is linked and the RFQs, alerts and bunch treat them as one person. Two or more matching contacts: the person picks. No match: the person may link to a contact or add one, or leave it unlinked.
- When the customer has adopted a WhatsApp username and no phone arrives, the thread is keyed by the BSUID; the person links it once by hand; a `user_changed_user_id` or number-change system message keeps the link. Matching **cannot** be automatic for these users [verified they exist].
- Linking is a reversible, audited act (who, when). A WhatsApp profile name is never used to match.
- The privacy wrinkle: Meta's terms forbid using WhatsApp data to "build or augment profiles on individual WhatsApp Users" except message-thread content (Terms 4.1(a)) [verified wording]. Linking a number to the company's *own* customer contact in its own CRM is, in my reading, within the business's own use but should be on the lawyer's list ([unverified legal reading]; do not enrich contacts from WhatsApp profile data).

**Reply box.** Defaults to the channel of the latest inbound message. Shows a line such as "Window open for 21 h" or "Window closed: choose an approved template". If the customer asked to stop, shows that and blocks templates (section 13).

---

## 12. The AI-use policy finding, and what the model sees

**Wording found (Meta Terms for WhatsApp Business Platform, last modified 23 Sept 2026, section 4.7, "AI Providers"):** "Providers and developers of artificial intelligence or machine learning technologies, including but not limited to large language models, generative artificial intelligence platforms, general-purpose artificial intelligence assistants, or similar technologies as determined by Meta in its sole discretion ... are strictly prohibited from accessing or using the WhatsApp Business Platform ... for the purposes of providing, delivering, offering, selling, or otherwise making available such technologies **when such technologies are the primary (rather than incidental or ancillary) functionality being made available for use**, as determined by Meta in its sole discretion". A business may retain an AI Provider as its Solution Provider, but then may not allow platform data to be used to **train** AI models (fine-tuning a model for its exclusive use is allowed). Meta's pricing note says the terms update took effect 15 January 2026 and that AI Providers may offer general-purpose assistants only where Meta is legally required to permit it (Brazil, Italy, EU markets and Türkiye are listed; **no GCC country**) [verified: pricing/ai-providers, updated 15 Oct 2026].

**Finding for MARSA.** An RFQ product whose function is freight RFQs, quotations and customer conversations, where the model reads an enquiry or helps a coordinator, has AI as an incidental part, and it does not offer a general-purpose assistant to the public. So I read it as **inside the allowed use**. Two things keep it that way: (1) **no bot talks to customers**: the customer line never gets an automatic or model-written reply (decision 5 already does this); (2) **Aqeel on WhatsApp stays staff-only and narrow**: fixed tool list, no free chat, no general questions answered, every act is "open the app". The strongest risk is that Meta judges "Aqeel" itself an assistant offered over WhatsApp. If so the staff line is the first thing to lose; it is a small, separable part, and alerts can stay as templates (Question 4).

**Two terms the lawyer must read (END-CHECKLIST 5.4):**
- **4.1(b):** the business must not "share, transfer ... WhatsApp Business Platform Data ... to any third parties, except to a Solution Provider". Sending a customer's message text (in memory) to the model provider is a transfer to a third party unless that provider counts as the business's processor/Solution Provider [unverified legal reading]. Mitigations already designed: name shielding (decision 28), in-memory only, short texts, no phone numbers or WhatsApp ids to the model, no training by the provider (END-CHECKLIST 4.1 Anthropic terms). If the lawyer says no, WhatsApp text would be read by rules only and the model would be left to email: a reduced but safe product.
- **4.7 second half:** no WhatsApp data may be used to train AI models: our "learning from reviews" (decision 15, LEARNING.md) must never take WhatsApp message text as training data; only the person's corrected values. Add a test.

**[reconciled 8 Dec, batch 4]** Stale. `docs/plans/NAME-SHIELD.md` exists, and every model call goes through the gateway (`packages/llm/src/gateway.ts`, `packages/llm/src/shield/`). The WhatsApp profile name is added to the names shielded for the call. The lawyer item END-CHECKLIST 5.5 stays a launch gate for customer chat text reaching the model (WHATSAPP-RECONCILE N3).

**Name shielding.** `docs/plans/NAME-SHIELD.md` does not exist yet [verified: not in `docs/plans`]. The rule is decision 28: before any model call on WhatsApp text, customer names (company names, contact names, the WhatsApp profile name, names in a quoted message) are replaced by tokens and put back on return; phone numbers, BSUIDs and message ids are never sent; audio cannot be shielded (section 8), so only a transcript could be.

---

## 13. Opt-in, consent text, unsubscribing, spam and quality bounds

**Meta's rule:** a business must have opt-in before messaging, which may be general rather than WhatsApp-specific, must state clearly that a person is opting in and the business's name, and must follow local law; methods can be SMS, website, phone/IVR, in person or on paper [verified, opt-in page, which cites the November 2024 policy]. "You must respect all requests ... to block, discontinue, or otherwise opt out" [verified from the policy page text]. Whether a customer **writing first** is itself opt-in for later template messages is not stated [unverified]; the safe reading is that a reply inside the window is covered and a template outside it is not.

**Proposal.**
- Free-text and button replies **inside the window** to a customer who wrote first: allowed (they are answers).
- **Templates outside the window** to a customer: allowed only if the contact has a recorded opt-in (who, how, when) on `wa_party`, set by a person ("Customer agreed to WhatsApp messages: in writing / website / by phone"), or the customer ticked it on a company form. No recorded opt-in: the template button is disabled with the reason.
- **Suggested consent text (English):** "I agree that [Company name] may contact me on WhatsApp on this number about my shipping enquiries and quotations. I can stop at any time by sending STOP." **(Arabic, for native review):** "أوافق على أن تتواصل معي [اسم الشركة] عبر واتساب على هذا الرقم بخصوص طلبات الشحن وعروض الأسعار. يمكنني إيقاف ذلك في أي وقت بإرسال كلمة إيقاف." Place it on the company's request form or the quotation email footer; the product stores that text's version with the opt-in. The Owner (not the model) approves the final wording; a lawyer and an Arabic reviewer read it (END-CHECKLIST 5.4, 7.x).
- **Unsubscribe:** an inbound short message equal to STOP, UNSUBSCRIBE, "إيقاف", "إلغاء الاشتراك" (and the customer's own stated block) sets `stopped_at` on the party: templates are blocked, the thread shows the banner, **no confirmation is sent** (decision 5), and a coordinator may still answer **inside the window** if the customer wrote again. A person clears the stop only if the customer later opts in again. Detection by rules; when unsure it blocks (the safe direction) and flags for a person.
- **Staff opt-out** (STOP on the staff line) as AQEEL.md J5.

**Quality and spam bounds on features.**
- No marketing templates are built, ever (they cost 3.7 times the utility rate in the UAE and invite blocks).
- **Reminders to customers on WhatsApp** (chase of a quotation) are drafts only, like email reminders. A reminder outside the window is a template and is the likeliest message to be reported: v1 builds **no** customer reminder template; the coordinator may write in the window or send `quotation_follow_up` (utility) by hand, at most **one template per customer per RFQ per day**, only with opt-in, only to a number that wrote to us. **[reconciled 8 Dec, batch 4]** Decision 69 overrides "no customer reminder template". The follow-up template is built as **ask-once choice 11** (`whatsapp_follow_up`): a per-user switch, off by default, changed through Aqeel or on My choices (decisions 39 and 51). When it is on, MARSA prepares the follow-up as a draft after the customer-reminder wait time (alert `draft_ready`) and the person presses Send. The limits above still hold.
- Meta watches blocks, reports and mutes. The product shows the Admin the number's quality and limit (`phone_number_quality_update`, `account_alerts`) and the template status; a RED or paused template, a restriction, or `STOP` spike **switches template sending off** until the Admin looks. The 250-contact daily limit outside the window is far above a forwarder's need.
- Customer templates proposed (utility, English and Arabic, for owner and reviewer; none sent automatically): `spot_quotation_attached` (document header = the PDF, body "Quotation {{1}} from {{2}} is attached.", quick-reply buttons "Accept" / "Ask a question"), `spot_need_details` ("About your request {{1}}: we need a few details to quote. Please reply here."), `spot_quotation_follow_up` ("Your quotation {{1}} is valid until {{2}}. Reply here if you have questions."). Bodies neither start nor end with a variable. [Category and approval of each is Meta's call.] **[reconciled 8 Dec, batch 4]** Decision 69 fixes the first two texts, which match. The follow-up wording is the default (REVIEW-LATER). Version 1 is **English only** (decision 52), and the Arabic versions are later. The full record is `docs/records/WHATSAPP-TEMPLATES.md` (round 4.5).

---

## 14. Small features (each a proposal)

### 14.1 A quotation sent on WhatsApp as a PDF with "Accept" and "Ask a question"

**[reconciled 8 Dec, batch 4] Decision 68 adopts this section.**
- **Route:** the send goes through **the one Send route** (`apps/api/src/modules/send/send.controller.ts`, `@spot/quoting/send` `prepareSend`, `recordSent`), not `markSent` or `send-state` (old code). The route checks the window or template, the opt-in, STOP, the confirmed customer number, sanctions, approvals and the claim.
- **Button ids** carry the quotation version (`quote:<id>:<version>:<hash prefix>:accept|ask`), so a tap "names" the version as `packages/answers/src/service/record.ts` requires.
- **Choice 3:** a tap on the latest version follows `plain_yes_from_customer` (`packages/kernel/src/choices.ts`, fallback `ask_me`) like a plain yes in mail. `recordOutcome`'s `how` gains `whatsapp`.
- **Message body:** inside the window it defaults to the decision-69 sentence and the person may edit it. Outside the window it is the approved template unchanged, with the opt-in required.
- **Labels:** the Arabic button labels come later (decision 52).
- **How it is sent:** in the window, one **interactive reply-buttons message**: header = the quotation PDF (document), body = a short line written or edited by the coordinator, two buttons "Accept" and "Ask a question" (20 characters maximum each; Arabic labels "قبول" and "لدي سؤال"); the coordinator sees the PDF, the body and the buttons exactly, and presses Send (decision 5). Outside the window: the `spot_quotation_attached` template with the same shape. Both are priced as in section 4.2.
- **The PDF** is the existing quotation PDF (the same file and content hash as the email attachment); the message hash covers text, buttons and the PDF hash; `markSent` records the quotation as sent on WhatsApp with the same state change as email (`send-state`), once.
- **Button ids** carry `quote:<quotation id>:<hash prefix>:accept|ask`. We create them, so a tap is **an answer no reader has to interpret.**
- **How a tap fits the customer-answer / outcome code.** A tap arrives as `interactive.button_reply` with the id and `context.id` (our message). The code:
  1. Check the id's quotation is the **current** sent quotation of this RFQ and the hash prefix matches. If not (an older version, an expired quotation, a changed RFQ), the answer is recorded as "needs you: the customer tapped Accept on an older quotation", never as acceptance. This mirrors the existing rule that a changed RFQ blocks automatic acceptance (`customer-answers.md`).
  2. "Accept" is stored as a customer answer of kind **accept (plain yes)**, source `whatsapp_button`, with no free text and no model call, from the verified number of the thread (a tap can only come from the recipient of our message). It is therefore the cleanest possible "plain yes".
  3. **Ask-once choice 3** ("a plain yes from the customer: record Won at once, or ask me first") applies unchanged: if the person chose "record Won at once", the existing path records Won (the quotation becomes accepted, the RFQ closes won) and the timeline says "The customer tapped Accept on WhatsApp"; if "ask me first", the line shows "Needs you: the customer tapped Accept" and a person presses Customer accepted. If the person has not been asked yet, they are asked, as for email.
  4. **Won stays a person's act or the ask-once choice**; a button does not add a third way. The tap never triggers anything but that existing step (no booking, no message back).
  5. "Ask a question" is stored as a customer answer of kind **question**, "needs you", with no text; **nothing is sent back by itself.** It opens/keeps the window; the coordinator replies in the thread.
  6. A later message that adds a condition ("accept but at 4,000") is read as usual and flagged "needs you"; if Won was already recorded the coordinator may **Reopen**, which exists. Taps are idempotent (a second tap changes nothing) and recorded once.
- Tests: tap on current/old/expired quotation, double tap, tap by a number other than the thread's, forged payload with a good signature but an id for another RFQ, a tap after the RFQ closed, a text "yes" (goes through the ordinary reader as email does).

### 14.2 A customer's voice note or photo in the bunch
Section 8: shown, scanned, not transcribed, photo read only when a person asks. The bunch shows "Voice note 0:42" with a player; a photo thumbnail with "Read this image as a request".

### 14.3 One person on two channels
Section 11: matched by normalised phone, a person confirms, BSUID fallback done by hand.

### 14.4 Smaller touches
- Window clock on the thread and a "reply by email instead" shortcut when the window has closed and no template fits.
- "Sent from the WhatsApp Business app" echoes shown in the bunch (coexistence only). **[reconciled 8 Dec, batch 4] Parked (no coexistence).**
- Read receipts ("read") shown as a small mark (status webhook); no alert on it. **[reconciled 8 Dec, batch 4]** This shows the customer's read status of OUR messages only. MARSA never sends a read receipt for the customer's messages (decisions 5 and 31).
- A coordinator can copy a thread's key facts into the RFQ notes as a supporting sentence (at most 300 characters), the same way as email.

---

## 15. Data model, tests, what cannot be tested without Meta

**New tables** (all with tenant row security, one migration each, applied migrations never edited): `whatsapp_connection`; `wa_party` (company, line, number encrypted + HMAC, BSUID, profile name, linked contact, link confirmed by/at, opt-in source/at/text version, stopped_at, last inbound time = window start); `wa_message` (section 7 columns, `expires_at`); `wa_media` (id, message id, scan result, object key, expires_at); `wa_status_seen` and message-id dedupe (14 days); `wa_template` (name, language, category, status, quality, synced from Meta). Existing staff tables from AQEEL.md H stay (`whatsapp_identity`, `whatsapp_registry`, `whatsapp_link_code`, `whatsapp_alert_pref`, `whatsapp_outbound`, `whatsapp_seen`). New company settings (Admin): `whatsapp_retention_days` (30), customer-line on/off, grouping quiet time (2 min). `rfq.source` gets `whatsapp`. **[reconciled 8 Dec, batch 4]**
- `whatsapp_retention_days` is limited to 7 to 90 (decision 33).
- `customer_answer` gains a source (`mail|whatsapp_text|whatsapp_button`) and a WhatsApp message id beside `ledger_id`, and the outcome `how` gains `whatsapp`.
- `wa_media` waits for the owner (N1). The retention of `wa_party` is pending (N2).
- Tests are added: no read receipt is ever sent, the Manager, Owner and Admin visibility, and the decision-70 "Read" button is hidden while there is no local reader.
- The Meta stand-in (a fake Graph API and signed webhook sender, behind a test flag, never in production) is built in round 4.5. Rounds 4.3 and 4.4 use in-test fakes through the `HttpTransport` seam.

**Testable without Meta** (hand-written payload fixtures, fake HTTP, fixed clock): signature good/bad/missing; handshake; text, image, voice, document, button reply, edit, revoke, status, system (number and BSUID change), username with no phone; dedupe and duplicates in a 1,000-item batch; out-of-order status/edit/reply; window open/closed arithmetic including the reset; send refused when closed, when stopped, when the number differs, when the hash differs; no auto-reply (no outbound row is ever created by a webhook on the customer line); template sending needs opt-in; button tap cases (14.1); matching and linking; unmatched list visibility; media: size cap, sha256 mismatch, infected, scanner down, content-type lie; purge removes text and media at expiry and honours revoke; keys: sealed text opens only in its row; the staff/customer separation tests; the "no WhatsApp text to training" test; the shield test (names replaced before the model, restored after).

**Cannot be tested without Meta:** business verification, display-name approval, template review and re-classification, real delivery and read status, real payload variants (forwarded flag, ads referral, status codes), webhook retry timing, quality and limit behaviour, Arabic rendering on phones, Embedded Signup and coexistence flows and history sync, `account_update` disconnection reasons, Graph API version support (docs show `v27.0`; the old code defaulted to `v21.0`, `whatsapp.ts:16`: update and re-check), pricing actually billed.

---

## 16. Costs (per month, a typical forwarder)

**Formula** (customers' market rate `r_s` service, `r_u` utility; staff market rate for alerts):

`cost = max(0, R x D x w x s - 1000) x r_s  +  P x D x a x r_u  +  t x r_u`

R = RFQs a day (20); D = working days a month (22); w = share of RFQs that involve WhatsApp; s = messages we send per such RFQ (replies plus the quotation); P = staff with alerts on (5); a = alerts per staff per day; t = customer template messages a month. 1,000 = free service messages for the customer line each month. Inbound messages are free. Rates from section 4.2 (UAE customers and UAE staff, USD per delivered message, effective 1 Oct 2026).

| Case | w | s | outbound | beyond free | a | alerts | t | Cost (USD) |
|---|---|---|---|---|---|---|---|---|
| Light | 30% | 5 | 660 | 0 | 8 | 880 | 20 | 0 + 13.82 + 0.31 = **14.13** |
| Typical | 50% | 6 | 1,320 | 320 | 8 | 880 | 40 | 5.02 + 13.82 + 0.63 = **19.47** |
| Heavy | 100% | 8 | 3,520 | 2,520 | 15 | 1,650 | 100 | 39.56 + 25.91 + 1.57 = **67.04** |
| Heavy, customers in Kuwait | 100% | 8 | 3,520 | 2,520 | 15 | 1,650 (UAE staff) | 100 | 110.88 + 25.91 + 4.40 = **141.19** |

Notes: all four cases are Meta's charges only. In AED or SAR the same rates are published in those currencies. If Meta re-classifies a UAE template as marketing it costs 0.0576 instead of 0.0157. Messages typed in the WhatsApp Business app (coexistence) cost nothing. A second number (staff line) has its own 1,000 free service messages but templates are not in it. The model cost is separate (a photo read is about USD 0.020; a text read is a fraction of a cent) and is not Meta's. A reseller BSP or a Tech Provider's own fee, if any, is extra [unverified]. SIM cards are the company's. Rates change on 1 Jan 2027 [partly unverified for GCC]; re-check.

---

## 17. Sizes, build order, risks

**Sizes** (S = up to 1 day, M = 2 to 4 days, L = 5 to 9 days; build days, not waiting for Meta):

| Step | What | Size |
|---|---|---|
| W0 | Owner decisions (below); Meta accounts, number, business verification, display name, first templates (manual, END-CHECKLIST phase 10); start Tech Provider steps | S build, long wait |
| W1 | Connection record, key ring `WA`, webhook receiver (signature, dedupe, order, queue), number registry, encrypted message store and purge, Admin screen, health and `account_update` banners | M |
| W2 | Inbox: thread and unmatched list, joining RFQs, phone matching and linking, enquiry gate (RFQ from WhatsApp, grouping), "Other" | L |
| W3 | Reply: compose with window state, Send route with hash and permission, statuses, opt-in/STOP, template list and sending | M |
| W4 | Media: download, scan, store, show, voice player, "Read this image", document text | M |
| W5 | Quotation on WhatsApp with buttons and the answer mapping | M |
| W6 | Staff side from AQEEL.md J (link code, lookups, intake, alerts, templates) rebased on W1, two-line rules | M (AQEEL.md sized it M-L; W1 removes some) |
| W7 | Embedded Signup, coexistence (history sync, echoes, offboarding, reconnect), Tech Provider onboarding screen | L, plus Meta's review time |
| W8 | Hardening, guides in `docs/guides/`, privacy text, test list of section 15 | S to M |

Totals: about **20 to 25 build days** for the customer inbox with reply (W1 to W5), plus **6 to 8** for coexistence and **4 to 6** for the staff side. The numbers are estimates [unverified].

**[reconciled 8 Dec, batch 4] Build order replaced** (`docs/records/WHATSAPP-RECONCILE.md` section 3):

| Round | Covers |
|---|---|
| 4.3 | Customer line: W1 to W5 on the direct route, with the corrections above |
| 4.4 | Staff line: W6, with decision 67's confirm buttons and Manager approvals |
| 4.5 | Templates record, `wa_template` sync, the Meta stand-in, the Admin connection screen, END-CHECKLIST items, and the batch-4 grouped recording run |

W7 (coexistence and Tech Provider) is out of batch 4. Risks 1, 3, 10 and 11 below apply only to coexistence and are parked.

**Build order (original):** W0, W1, W2 (receive only, then join), W3, W4, W5, W6, W7, W8. W1 to W6 are identical for the direct route and for coexistence: only how the connection record is made differs, so coexistence (W7) can come last without rework. This comes **after the email-first inbox** (decisions 25, 26) because the bunch is built there; this plan only adds a second source.

**Risks**
1. **Coexistence needs Tech Provider status** (section 5.3): schedule risk and a Meta review outside our control. Mitigation: direct route works without it.
2. **Storage-rule change not accepted** (section 7): the product would be much weaker.
3. **The phone must stay active** (14 days) or the Cloud API link drops (section 5.4).
4. **Meta's AI-use terms** (4.7) and data-sharing term (4.1(b)): lawyer, and keep Aqeel staff-only.
5. **Usernames hide phone numbers**: automatic matching cannot be complete.
6. **Quality and spam**: a few reported messages can throttle the number; templates can be paused; the product turns template sending off when warned.
7. **Template re-classification** to marketing (3.7 times the cost, and the wording may not suit).
8. **Pricing moved on 1 Oct 2026 and moves again on 1 Jan 2027.**
9. **Webhook outage over 7 days loses messages**; Meta keeps content only 30 days.
10. **Visibility bypass** through the phone app on the coexistence number.
11. **Unattributed phone replies** in reports.
12. Graph API versions and Embedded Signup versions change often (v2 and v3 were retired on 15 Oct 2026; v5 is current in the docs I read).

---

## 18. Questions for the owner (each with my default)

**[reconciled 8 Dec, batch 4]** The order says: "take its defaults, except where a decision says otherwise".

| Q | Outcome |
|---|---|
| 1 | Direct route only (decision 67; no Tech Provider work) |
| 2 | Decision 33 |
| 3 | Not applicable (no coexistence) |
| 4 | Keep, on its own number (decision 67) |
| 5 | Two numbers (decision 67, third-batch ruling) |
| 6 | Photos and documents on request through the decision-70 local reader; voice notes played, not transcribed (the order) |
| 7 | Yes (decision 68) |
| 8 | **Overridden by decision 69**: the follow-up template is built as a per-user switch, off by default |
| 9 | Default taken |
| 10 | Default taken |
| 11 | Default taken (2 minutes) |
| 12 | Default taken (UAE, chosen at registration) |
| 13 | Silent (the order) |
| 14 | Kept as the launch gate END-CHECKLIST 5.5 (N3) |
| 15 | Default taken |
| 16 | The company's verification yes; MARSA's own verification for Tech Provider dropped |

The defaults are logged in `docs/records/REVIEW-LATER.md` (round 4.2).

1. **Route.** The documented coexistence route needs MARSA to be a Tech Provider. **Default:** start the Tech Provider process now and offer coexistence to a forwarder once approved; until then, and as the fallback, the direct route on a new number (customers move to the new number, the old one stays on the phone app).
2. **Storage rule for WhatsApp** (section 7). **Default:** keep message text encrypted for 30 days (Admin setting, 7 to 90), then delete; short sentences stay on the RFQ as for email.
3. **Coexistence and the shared phone.** Accept that whoever holds the Business app sees every customer's chat, and that phone replies are not credited to a person. **Default:** accept, with a line in the Admin screen saying so.
4. **Aqeel on WhatsApp (staff line)** given the AI-policy risk. **Default:** keep it, narrow, on its own number; alerts stay even if Meta objects to the assistant.
5. **One number or two.** **Default:** two (customer line, staff line).
6. **Photos:** read only when a person asks. **Default:** on request only. Voice notes: **default** listen only, no transcription; a transcribe button is a later switch.
7. **A tapped "Accept"** follows ask-once choice 3 exactly like a plain yes in email. **Default:** yes.
8. **Customer templates in v1:** only `spot_quotation_attached` and `spot_need_details`, by hand, with a recorded opt-in. **Default:** yes; no reminders template.
9. **Opt-in rule:** a person records opt-in; inside the window replies need none. **Default:** as section 13, with the consent text for the Owner and an Arabic reviewer to approve.
10. **Who sees a thread:** the RFQ's visibility; unattached threads to every coordinator, like common-mailbox cards; the Admin sees none. **Default:** yes.
11. **Grouping quiet time** before a fragmented chat becomes an RFQ: **default** 2 minutes.
12. **Data region.** Store message content at rest in the UAE (or Bahrain) through Meta's local storage if the company's residency check (END-CHECKLIST 5.2) asks for it. It must be chosen when the number is registered. **Default:** UAE, if the number is registered for the first time; confirm it also works with coexistence ([unverified]).
13. **Staff line silence:** no reply to anyone who is not linked and sends no valid code. **Default:** silent (restores the older "pointer reply" only if you say so).
14. **Lawyer** reads Meta Terms 4.1(a), 4.1(b), 4.7 and the opt-in rule before launch (END-CHECKLIST 5.4). **Default:** yes, before any customer text reaches the model.
15. **Billing currency** for Meta: AED, SAR or USD, chosen when the account is created and hard to change. **Default:** the company's own billing currency among AED, SAR, USD.
16. **Business verification** (the company's and MARSA's), start now. **Default:** yes; it takes days and raises the limits.

---

## 19. Sources (Meta pages, with the date each shows; read 5 Dec 2026)

- Pricing on the WhatsApp Business Platform (updated 2 Dec 2026; rates effective 1 Oct 2026; USD rate file linked from it): https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- AI Providers pricing policy (updated 15 Oct 2026): https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers
- Meta Terms for WhatsApp Business Platform (last modified 23 Sept 2026; section 4.1, 4.7): https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform (also linked as https://www.whatsapp.com/legal/business-solution-terms)
- Service messages and customer service windows (updated 4 Nov 2026): https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- Interactive reply buttons: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages
- Interactive reply webhook: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/interactive
- Audio message webhook (voice flag): https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/audio
- Webhooks overview (retries up to 7 days; duplicates): https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview
- Create a webhook endpoint (X-Hub-Signature-256, batching, no history API): https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
- Media (30-day ids, 5-minute URLs, 100 MB; updated 30 Oct 2026): https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
- Messaging limits (updated 21 May 2026): https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits
- Policy and spam enforcement: https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement
- Template categorization: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization
- Template fundamentals (review up to 24 hours, languages): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- Template quality: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-quality
- Supported template languages (Arabic and variants): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/supported-languages
- Opt-in: https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in and the policy https://business.whatsapp.com/policy
- Display names: https://developers.facebook.com/documentation/business-messaging/whatsapp/display-names
- Phone numbers, eligibility and number cap: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers
- Registration and local-storage regions: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration
- Local storage: https://developers.facebook.com/documentation/business-messaging/whatsapp/local-storage
- No Storage: https://developers.facebook.com/documentation/business-messaging/whatsapp/no-storage
- Data privacy and security (30-day retention): https://developers.facebook.com/documentation/business-messaging/whatsapp/data-privacy-and-security
- Business-scoped user IDs and usernames: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
- Embedded Signup overview (updated 29 Oct 2026): https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview
- Coexistence, "Onboard WhatsApp Business app users" (updated 14 Nov 2026): https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
- Reconnect offboarded coexistence clients: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/reconnect-offboarded-coexistence-clients
- Become a Tech Provider (updated 20 Aug 2026): https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers
- Partners overview (Solution Partner, Tech Provider, direct): https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/overview
- Access tokens (direct developer uses a system user token): https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens
- Cloud API get started (direct route): https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started
- Meta developer forum threads on self-onboarding coexistence (unresolved, community not official): https://developers.facebook.com/community/threads/1563774285450829/ and https://developers.facebook.com/community/threads/29453713447568199/

Repository files read for this plan: `docs/DECISIONS.md`; `docs/plans/SPOT-PLAN.md` (Round 10, 3 Dec scope change and the privacy and image sections); `docs/plans/AQEEL.md` (sections A to K); `docs/plans/ROLES.md` (Admin rows); `docs/guides/aqeel.md`, `mailboxes.md`, `customer-answers.md`, `outcome.md`, `customers.md`, `mail-needs-a-person.md`; `docs/END-CHECKLIST.md` (WhatsApp lines); `packages/mail/src/secret.ts`; `packages/storage/src/malware.ts`; `packages/vision/src/cap.ts`; `packages/db/migrations/0001_spot.sql` (`customer_contact`). I did not read `.env`, ran no model, wrote no code. The ask-once list of decision 18 is not in a file I could find; section 14.1 treats "choice 3" as the owner described it.
