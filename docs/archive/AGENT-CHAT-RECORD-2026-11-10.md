---
type: record
status: archived
summary: "10 Nov 2026 chat: positioning against CargoWise, why WhatsApp is the front door, Slice 0 reports. Superseded in part (D-45)."
aliases: ["MARSA chat record", "Positioning and the agentic WhatsApp prototype"]
tags: [marsa/agent, marsa/positioning]
---
# MARSA chat record: positioning and the agentic WhatsApp prototype

> [!note] Superseded in part
> This record asks to remove both the cockpit and the simulator. The owner later kept the simulator: see [[docs/reference/DECISIONS|D-45 in the decision log]].

Nov 10, 2026 · @Aqeel Ryan

The full conversation of 10 Nov 2026: a summary of where things stand, then every exchange in order, then the sources cited.

## Summary

The web app stays the main tool, WhatsApp becomes its front door, and the next build is a real WhatsApp bot on Meta’s test number.

**Where things stand**

- **Positioning.** The competitor is the status quo (email, WhatsApp groups, Excel and one senior person’s memory), not CargoWise. AI document reading is becoming standard everywhere, so MARSA sells cross-party checking and chasing, plus local knowledge turned into code.
- **Design.** Management by exception: the model plans and writes; code checks and permits. A dark-cockpit page was built and then dropped; the existing web app does the detailed work.
- **Built** on the `agent-prototype` branch, per Claude Code’s reports: a dev stack per worktree, the model id in the cassette key, a synthetic-only recording guard, agent case and decision tables, decision cards, a signed-in confirm page that sends only in Sandbox, units taken from the page, an Opus 5.5 second read (off unless switched on), a triage for held values, one finding per bad value, and a holds report.
- **Measured** on the 8 synthetic shipments with no reviewer: 8 of 10 planted problems found; 17 values left for a person, down from 76; 0 problem cards and 5 reading checks on the control shipment, MRS-4468; about $0.02 per shipment for the first read and $0.05 for the second.

**Decisions so far**

1. Replies are classified when the mail arrives; only the label, any suspicions and a one-line summary are kept, so D-29 holds.
2. Impersonal wording: “Waiting for the corrected invoice”.
3. The planner runs on Opus 5.5 and the reply classifier on Haiku 5.5. Extraction stays on Haiku 5.5 (D-32).
4. English for everything the product writes.
5. The shipment’s creator owns its case.
6. No autonomy promotion during the prototype.
7. Synthetic documents only. Argus is never sent to the model.
8. A corrected document still needs a tap, with a dry-run result on the card.
9. Agent timers use one narrow `scheduled_action` kind, with no cross-tenant claimer.
10. No D-29 amendment: a WhatsApp tap opens the signed-in confirm page, and the send happens there.
11. One finding per root cause.
12. The cockpit page is dropped; real WhatsApp on Meta’s test number comes forward.

**Ready for Claude Code, with no report back yet**

- The answers to the holds pass: second read on for the prototype; fix the consignee mapping and the quotation’s scope; HS code lengths per jurisdiction; the golden gate before Slice 1; a count of false problem cards in every report.
- The WhatsApp brief: remove the cockpit and simulator pages, build the Cloud API adapter on Meta’s test number, and make the confirm page reachable from the phone.

**Open**

- D-08, data residency, still blocks real documents, and with them the real-document accuracy test (priority one).
- No forwarder demo has happened yet, as far as this chat shows.
- Two planted problems need rules that don’t exist yet: the LC latest shipment date and a strict goods-description check.
- Logged product bugs: finding deadlines never refresh, and the cassette provider has no `structureV2`.
- Claude Code’s two baseline figures (about 4 versus 6 of 10 found without a reviewer) still need reconciling.

**Next**

1. Set up the Meta developer app and test number, and have Claude Code build the WhatsApp adapter.
2. Show a forwarder on real WhatsApp, with synthetic documents.
3. Settle D-08, then test on real documents.

The build brief is its own doc: [MARSA agentic prototype: build brief](https://claude.ai/artifact/NsZqnoQLC94MbxM9L9mcsw).

## Exchange 1: how to stand out against CargoWise

**You** (with the project files and the MARSA document-flow diagram attached):

> Im still not convinced with the Way the App is designed. YEs its working as intended as a Web App, and its satisfying all the requiremetns initially mentioned on Synthetic documents.
>
> I spoke with someone who works in a Freight forwarding company. When shown this demo, they have a tool called CargoWise. Which is kind of similar to what we do. But the catch was, Most of the people working in this idustry are old and are comfortable with the way they do things currently, hence they dont even use CargoWise. So how do we stand out?
>
> I see this in 2 aspects.
>
> 1. Tech advantages - cannot compete with CargoWise, as they have more money to spend on RnD
> 2. Non-Tech advantages - We are based in Qatar, we are more accesible to companies in GCC, and we are very agile in terms of making requirements, cuz we will only have a few clients to start.
>
> I want to knwo your thoughts, AGREE or DISAGREE with me on all the points, Suggest at at least 5 possible alternatives to approach this dilemma

**Claude:**

I agree with your conclusions on both points, but not with all of the reasoning. Your friend’s comment matters more than either point. If people at that company don’t even use CargoWise, then CargoWise isn’t your competitor. Your competitor is how they work today: email threads, WhatsApp groups, an Excel tracker and one senior person’s memory. That’s also why I think your doubt about the app design is right. Your Today, Review and shipment screens are a new place to go every day, which is the same change of habit they already refused once.

**First, find out why they don’t use CargoWise.** “Old and comfortable” is one person’s explanation, and each possible reason points somewhere different.

- **If it’s price,** that reason just got stronger. CargoWise moved to Value Packs on 1 December 2025, swapping seat licences for a compulsory fee on every transaction that forwarders are expected to pass on to shippers. One forwarder told The Loadstar its bill jumped 35% overnight, and several others reported paying 45–50% more per shipment \[verified, anecdotal\]. In fairness, WiseTech’s CEO denies it’s a cash grab and argues that simpler, predictable pricing opens CargoWise up to smaller firms.
- **If it’s complexity or migration pain,** that points to something that needs no migration at all.
- **If experienced people already catch most errors,** then software costs them time every day for a benefit that shows up now and then. That’s a rational position, not an age thing. It means whatever you build has to cost them almost nothing day to day.

**“CargoWise is kind of similar to what we do”: disagree.** CargoWise is a system of record, so a company has to move its whole operation into it. MARSA is designed never to be one (SPEC §13). That’s your opening: CargoWise asks them to change everything, and MARSA can ask them to change nothing.

The overlapping part, AI reading of documents, is quickly becoming a standard feature:

- WiseTech’s CEO justifies the new pricing with AI features already live inside it, including document ingestion, customs classification and compliance screening.
- WiseTech acquired Shipamax so that incoming documents become CargoWise data without manual keying.
- Logistaas now has AI document reading built into its own system.

So don’t sell “we read your documents with AI.” Sell the part I couldn’t find in their public material: checking the shipper’s, carrier’s and agent’s documents against each other, and chasing whoever has to fix the mismatch. I couldn’t confirm that CargoWise doesn’t do this, so ask a CargoWise user before you build a pitch on it.

**Point 1, tech: agree with the conclusion, disagree with the reason.** Don’t compete on breadth. But R&D money isn’t what keeps these people off CargoWise, and more features would make the adoption problem worse. There are two things their money doesn’t buy in your market:

- An interface that needs no change of habit. That’s a design decision, not a budget.
- Qatar knowledge turned into code: Al Nadeeb, attestation, Friday–Saturday weekends, prayer-time send windows, and a consignee that appears in Arabic on the CR and in English on the B/L. That’s cheap for you and not worth a global vendor’s engineering time.

Splitting your advantages into “tech” and “non-tech” hides your best one, which sits where the two overlap. Be honest about the Arabic part, though. Arabic OCR isn’t measured yet, cross-script matching is Phase 3, and the Arabic UI strings haven’t been reviewed. Today it’s a promise.

**Point 2, local and agile: agree it matters, disagree that it’s enough.**

- **Local gets you the meeting, not the sale,** and others already claim it. Logistaas markets itself on regional presence, with an Amman office and London headquarters, and at least one bilingual system built in Kuwait is pitched specifically at Gulf forwarders. Outside Qatar, you’re no more local than they are.
- **Agility is real while you have three to five design partners** and are learning fast. It becomes a trap if it means building whatever each client asks. Five clients with five feature lists is a custom software shop, and the requests will pull you towards being their system (invoicing, job files), which §13 rules out.
- **Make agility configuration, not code.** You already have the mechanism: rules are YAML and tolerances are per-company overrides (D-24). So the promise can be “tell us a check you do by hand and it’s live this week.”
- **“Only a few clients” reads as risk to a conservative owner.** They’ll wonder whether you’ll exist in three years and who fixes things when you’re away. Have the answer ready: a named local person, month-to-month terms, and their data exportable.
- **“Based in Qatar” rings hollow while D-08 is open.** Phase 1 sends document text to the Anthropic API outside the region. If locality is your pitch, someone will ask where the documents go. That decision is still open, and it now affects sales, not just compliance.

**Six alternatives.** The first three fit together; the other three are choices.

1. **Make the product invisible.** Email and WhatsApp become the interface, and the web app becomes the back office for whoever wants it.
   - Documents arrive the way they already do: MARSA reads the mailbox read-only (already built), or staff CC the forwarding address in SPEC §5.1.
   - What comes back is a message, not a screen: a morning digest, plus one message per problem saying what, where and what to do. The draft to the shipper is ready to go from their own address. Your WORDING guide already writes sentences in that shape.
   - Each send stays a person’s decision (C3, D-29). Use a link that opens a confirm page tied to the exact-content hash you already compute. Never use a link that sends on click, because some mail security filters open links automatically to scan them.
   - WhatsApp only through the Business Platform on their own number (C2).
   - The engine doesn’t change, only the front door.
2. **Open with an audit of their own last 90 days.** SPEC §9 already designs this, and the isolation tests exist. Conservative owners trust their own shipments and their own money: these shipments had these mismatches, and this is what they cost you.
   - **Use their numbers,** meaning amendment fees and demurrage they actually paid, not the rule estimates. The QAR 1,100 in the SPEC example is \[estimated\]. One inflated figure, caught by an owner who knows the real fees, discredits the whole report.
   - **Offer a smaller version.** If connecting a mailbox is too big an ask (for many it will be), take one live shipment’s documents and return the problems the same day.
   - **It doubles as your real-document accuracy test** (your Week 0 priority), so the sales wedge and the validation become one piece of work.
   - **It’s blocked by D-08** until you have in-region processing or that prospect’s written waiver, which D-08 already lists as an option.
3. **Sell a done-for-you documentation desk first, software second.** You run MARSA for them: your side clears the Review queue, and they see only confirmed problems and ready drafts. Confirming values one at a time is the step an old-school user abandons first, so take it off them. Your locality becomes the product, and every value you correct becomes labelled real-world data. There are two risks:
   - Your hours become the ceiling, so record minutes per shipment from day one.
   - This probably prices at the top of your band or above it. That’s a deviation from the product doc’s pricing logic, so check it rather than assume it.
4. **Pick one moment instead of a platform.** Own only the checkpoint where an error is still cheap to fix.
   - **On export,** your own diagram answers it. Four documents feed the SI, and the SI becomes the Draft B/L. The draft is the last cheap point before a mistake gets printed on a document of title.
   - **On import** (the Argus corpus, Qatar mainland requirements), the moment is before the customs declaration. Check that the B/L, invoice, packing list and certificate of origin agree on consignee, packages, weight and HS codes.
   - Which comes first depends on whether your first customers are mostly import or export. It also touches the FCL/LCL scope your docs still list as open, so I wouldn’t pick blind.
5. **Sit beside CargoWise and the other systems, not against them.** Forwarders on CargoWise or Logistaas still receive documents from shippers, carriers and agents that don’t agree. As far as I could find, their systems read documents into the job; they don’t chase the other party to fix them. The pitch is “keep your system; we check what other people send you.”
   - Don’t depend on a CargoWise integration, though. WiseTech’s strategy has forwarders and software vendors worried about a closed ecosystem that squeezes out third-party providers. Email-in needs no integration at all, and SPEC §7 already puts CargoWise last.
6. **Sell to the person who gets blamed, through people they already trust.** The buyer and the daily user may be different people. The documentation lead who gets the call when cargo is held at Hamad over a consignee name is a better champion than an owner who doesn’t feel the pain.
   - **Look for triggers:** a recent costly amendment, a growing book, staff turnover, or a senior person about to retire with the checks in their head. MARSA’s rules can hold that knowledge.
   - **Position it as a second pair of eyes** for their best person, not a replacement. The market leader is telling a story about fewer staff: an investor write-up attributes to WiseTech’s founder the view that AI agents could roughly halve customers’ staffing needs within two years \[unverified\]. The people who’d have to adopt a tool pitched that way have every reason to resist it.
   - **Get introduced by people they trust:** their customs broker, the line’s local agent, and your friend will do more than any marketing.

The one I’d avoid is becoming a simpler, cheaper local CargoWise. Rival software vendors say interest in switching spiked with the Value Pack announcement and is now turning into real moves. That market is already crowded with Logistaas, Magaya, GoFreight and Gulf-built systems. It would also break §13 and your verify-don’t-generate thesis.

**What I’d do this month:** go back to your friend with three questions:

- Why exactly don’t they use CargoWise?
- Who checks the documents today, and how?
- What did the last document mistake cost them?

Then run alternative 2 on their shipments, delivered the way alternative 1 describes. What you see will tell you whether you need alternative 3. None of this needs a rebuild: you’d be putting a message-first front door on an engine that already works.

Do you know whether your contact’s company is mostly import or export? That decides which moment to build the first pitch around.

## Exchange 2: the agentic, WhatsApp-first idea

**You:**

> I want to take an outside the box approach. Lets not be strict on the project rules for now.
>
> this is going to be a word dump, may not make sense.
>
> Harness enginerring, Integrations, Hermes Agent. Single interface for user, Agentic architecutre connected to all required things. Whatsapp, Email or whatever, documents come in, scanned, mismatches found, mismatches fixed, need to contact someone for mismach, email drafted, concnerned person contancted. converned person responds, main person gets notidfied, next required step done.
>
> The Human here is just overlooking the processes, each person has their own set of agents running doing various tasks, screen they look at looks like a big command center, top right something happening, top left something happening, center something happening. The human overlooks the processes, clicking here and there seems wastfeul, need something where only if its critical, the human needs explicit input, and even that too from the same command center. But if user wants to move away from command center, that also works, if they want only interactions through whatsapp, they can send voice notes in whatsapp, and everythign taken care off.

**Claude:**

It makes sense. What you’re describing is management by exception: agents do the routine work on every shipment, and a person only sees what needs judgment, on whatever screen or phone they’re already using. It’s also where last time’s “invisible product” idea ends up if you follow it all the way.

Project rules off, then. I’d keep most of your idea, change three things, and still treat three outside constraints as fixed.

**What I’d keep**

- **One brain, many doors.** The work lives in one place. The command center, WhatsApp and email are just windows onto it, so nobody has to adopt a new place to work.
- **Voice notes on WhatsApp.** For the old-school users your friend described, this is the best idea in the dump. There’s no training and no login, and it’s how a lot of Gulf business already runs.
- **Harness engineering as the strategy.** The idea is that an agent is the model plus everything built around it: constraints, context management, verification loops and monitoring. A mistake gets fixed by changing the system so it can’t easily happen again, not by patching the output.
  - That’s your answer to “we can’t compete with CargoWise on tech.” Everyone rents the same models; the harness is what you own.
  - You’ve been building one already without calling it that: grounding checks, YAML rules, the golden corpus, cassette replay, the outbound policy gate.

**What I’d change**

1. **Make the command center a dark cockpit, not a busy screen.**
   - Airbus designs its overhead panel to stay dark when everything is normal, so any light means attention is needed. A screen full of motion pulls the eye whether or not it matters. Watching agents work is a demo, not a job.
   - So the center shows only the one to three decisions waiting for you. The edges show quiet counts, like “41 shipments running, 6 waiting on shippers.”
   - Add the oldest lesson in automation (Bainbridge’s “ironies of automation”): the less often a person is asked, the less context they have when they are. So every escalation has to be ready to decide: what happened in two lines, the options, the agent’s recommendation, and one tap.
2. **Agents per shipment, not per person.**
   - If each person runs their own set, two people’s agents will chase the same shipper about the same shipment. The knowledge also walks out when that person goes on leave.
   - Instead, give each shipment one case agent that owns its state and next steps. Give each person one assistant (the voice-note one) that talks to the case agents for the shipments they own. You keep the “my agents” feeling without splitting up the work.
3. **Let code decide what’s critical, not the model.** Models aren’t reliable judges of their own uncertainty, and a cleverly worded document can talk one out of caution. So classify every action in code, by how bad and how reversible it is:
   - **Do it:** low risk and undoable, such as attaching a document to its shipment or writing an internal note.
   - **Tell me:** it goes in the digest.
   - **Ask me:** a chase to a customer, or anything touching a deadline.
   - **Never alone:** releasing cargo, payments or bank details, amending a B/L, customs filing, contacting someone new.
   - An action type moves up a class only after a track record, the way you’d trust a new employee.
   - Also, “mismatch fixed” usually means “the loop closed.” You can’t fix the shipper’s invoice; you can only get a corrected one from them. The agent fixes its own records and chases the issuer for everything else.

Put together, it looks like this:

> &#91;Diagram: everything inbound (email, WhatsApp, uploads) goes to a case agent per shipment, which plans the next step and uses the MARSA engine as its tools (extract, verify, reconcile). Every proposed action passes a policy gate where code decides, not the model, and lands in one of four classes: do it (low risk), tell me (note in the digest), ask me (tap to decide), never alone (a human does it). Tell and ask reach you in the command center or on WhatsApp (voice note in, one tap out), and your answer goes back to the case agent. Legend: purple, the model plans and writes; teal, code checks and permits.\]

The colours carry the main point. Purple is where the model works: planning the next step, writing the message, reading the reply. Teal is where code works: checking extracted values, running the rules, and deciding what’s allowed.

The engine you’ve already built becomes the case agent’s toolset, so very little of it is wasted. Integrations also become tools the agent can call (MCP is the usual way to expose them now): the mailbox, WhatsApp, tracking, and a customer’s FMS when they have one.

**Three constraints that aren’t project rules**

- **Every inbound document is untrusted.** An agent that has your data, reads outside content and can send messages is what Simon Willison calls the “lethal trifecta”: the combination that makes prompt injection dangerous. Freight already has payment-diversion emails (“our bank details have changed”) and fraudulent release requests without any AI. An agent that reads and acts turns those into instructions. The rule: outside content can inform the agent but can never authorise an action. That’s why money, release and new contacts sit in “never alone.”
- **WhatsApp has to go through the official API.**
  - Hermes itself offers two routes: a Baileys bridge that imitates a WhatsApp Web session and puts the number at risk of a ban, and Meta’s official Cloud API, which it describes as the production-grade path.
  - Since 15 January 2026, Meta’s Business API terms bar AI providers from distributing assistants whose main purpose is open-ended conversation, while businesses can still run their own chatbots for direct customer interactions. So scope the assistant to freight work, not “ask me anything.”
  - Messages a business starts outside the 24-hour window must use pre-approved templates. So the agent’s ping is a short template (“2 decisions waiting on Argus”), and the free conversation starts when the person taps.
- **Voice is for instructions, not approvals.** “Fifteen” and “fifty” sound alike, names get mangled, and switching between Arabic and English mid-sentence is normal here. The agent should read numbers and names back as text, and approval is a button, never a voice note alone.

**On Hermes Agent specifically**

What it is: Nous Research’s open-source, self-hosted agent, released under the MIT licence in February 2026. It runs as a persistent process on your own servers and talks through Telegram, Discord, Slack, WhatsApp and Signal, with voice transcription.

The problem is that it’s built as one person’s agent. It learns skills from experience and builds up a picture of who you are over time, and its memory lives in a folder on your machine. One review notes it still lacks role-based access, governed skills and enterprise audit logging. And a skill the agent writes for itself is a change to your process that nobody reviewed.

So I’d use it this week to prototype the WhatsApp and voice experience on your own phone, not as the core that runs several companies’ shipments. Nous has just raised $90M to build a business version, so it’s worth watching.

**First slice**

Build one loop, end to end, on one real shipment (with the owner’s OK):

1. A document arrives by email.
2. The engine finds a mismatch.
3. The case agent drafts the chase.
4. The person gets a WhatsApp ping and taps Send.
5. The email goes out from their own mailbox.
6. The reply arrives, and the agent reads it and tells them.
7. The corrected document arrives and gets re-checked.
8. The issue is closed, and the morning digest says so.

Mail reading and sending, extraction, rules and drafts already exist. What’s new is:

- the case-agent loop
- the four action classes
- the WhatsApp Cloud API with buttons
- voice transcription

That’s the demo to show your friend: their shipment, handled while they did nothing but tap once.

Want me to mock up the dark-cockpit command center and the WhatsApp decision card next?

## Exchange 3: a build brief for Claude Code

**You:**

> I have a claude code session attached to the code repo, give me something which will help at least build a prototype, and this session will be the judge along with my input on if that’s doable or not.

**Claude** wrote the brief as a separate doc, [MARSA agentic prototype: build brief](https://claude.ai/artifact/NsZqnoQLC94MbxM9L9mcsw), and replied:

> MARSA agentic prototype: build brief is ready. Download it as Markdown into `docs/`, or comment on it and I’ll revise.

The brief’s sections:

1. How to use this brief: the first reply is a feasibility report, then stop.
2. What we’re building: one shipment handled end to end, with a person who only taps when a decision is theirs.
3. Rules for the prototype: what is relaxed, and the eight rules that are not.
4. Slice 0: a feasibility check with no code, baseline commands and assumptions A1 to A17.
5. Architecture: an event-driven case agent per shipment, with a diagram.
6. Actions and the policy gate: the closed action list, the do, tell, ask and never classes, and the YAML policy.
7. Decision cards and channels: cards, the dark cockpit, WhatsApp and voice notes.
8. Data model: up to six new tables.
9. Build slices 1 to 6.
10. Tests and the harness, including the adversarial set.
11. Success criteria, hard and soft.
12. Open decisions and what is out of scope.
13. How to report back.

Claude also left one comment in the brief, on the mail-bodies decision: classify replies on arrival so D-29 holds, or store bodies with a retention limit.

## Exchange 4: the Slice 0 feasibility report and the 13 decisions

**You** uploaded the saved brief (`docs/archive/AGENT-PROTOTYPE.md`) and pasted Claude Code’s Slice 0 report. Its terminal tables are shown as tables here; the wording is unchanged.

*Claude Code’s report:*

Slice 0 feasibility report

Summary. The brief is buildable, but not quite as written. Five things change the plan:

1. No model output is recorded, so no extraction runs. fixtures/llm-cassettes/ is empty. In replay, all 14 Argus documents go to manual review and 0 findings open. Slice 1's acceptance test can't run until extraction output is recorded.
2. The agent can never send from the worker. apps/api/test/no-auto-send.unit.test.ts blocks any send path the worker can reach, and any INSERT INTO scheduled\_action anywhere. So send\_chase has to run in the API, inside the signed-in person's own request when they tap. That fits “only a person's tap turns an ask into a send”, but it changes where the code goes.
3. Contacts come from shipment\_contact, not party/contact. Nothing writes to party, contact or entity\_alias. The working map from party role to email is shipment\_contact (migration 0020), which people fill in by hand per shipment. The Argus run has none.
4. There is no outbox and no post-generation guard. Both have to be built. The places where outbox rows would be written all exist inside single transactions.
5. Argus contains a real bill of lading. Its README says it was “built outward from a genuine bill of lading you supplied” (KAPAS / Argus Middle East). D-08 says only synthetic data may go to the model, so recording Argus needs your explicit OK.

Baseline

| Step | Result |
| --- | --- |
| pnpm install | Pass |
| pnpm dev:infra | Fail: Bind for 0.0.0.0:4566 failed: port is already allocated |
| pnpm db:migrate, pnpm db:seed | Pass (already up to date) |
| pnpm test:unit | Pass: 660 passed, 7 skipped |
| pnpm test:db | Fail, 1 of 282: migrate-checksum.db.test.ts, ENOENT … 0025\_microsoft\_mailbox.sql |
| pnpm corpus:argus (replay) | Runs, but nothing is extracted. All 14 documents go to manual review (“Automatic extraction is not configured”), with 0 findings. |
| fixtures/corpora/argus/ | Present: 14 documents, ground-truth.json and the answer key |

Both failures come from the setup on this machine, not from the code.

- dev:infra: this worktree's compose project is called main, and the logistics-\* containers (Postgres, Redis, S3, running for 19 hours) already hold the ports. My run left main-ocr-\* running and main-postgres/redis/s3 created but stopped. I haven't removed them.
- test:db: the outlook-connector worktree applied its 0025\_microsoft\_mailbox.sql to the shared marsa\_test database. The dev database marsa matches this branch. I didn't touch the shared test database.

Recording cost (my estimate). The Argus text is about 18K characters, roughly 5K tokens. With classification, extraction and vision calls plus prompts and schemas, that's about 150–250K input and 30–60K output tokens.

- On Haiku 5.5 (what the code defaults to): about $0.05.
- On Opus 5.5 (what D-07 says for extraction): about $1–2.
- It needs ANTHROPIC\_API\_KEY and LLM\_MODE=record pnpm corpus:argus. I'm waiting for your go.

Assumptions

| # | Verdict | Evidence | What changes in the brief |
| --- | --- | --- | --- |
| A1 | True | packages/mail/src/ingest.ts (findLinks, ingestMail), sync.ts, imap-sync.ts. Linking is automatic: by reply chain, then by reference token, with a manual fallback. Mail sync runs on a setInterval in apps/worker/src/main.ts:52. | Bodies are never stored, so the classifier has to run inside the sync hook (replyDetector in replies.ts) while the mail is in memory. |
| A2 | True, API only | apps/api/src/modules/send/send.controller.ts, outbound.ts. Content hashing, idempotency key, Sandbox (sandboxOn, defaults on) and a 30-minute expiry on prepared messages all exist. person() refuses service logins. | send\_chase runs as a new API route on the cockpit tap and reuses prepare + send. It never runs in the worker. |
| A3 | Partly | requestDrafts (review/job.ts:108) bundles by owner\_party\_role, but never saves the result. Only the API writes message\_draft, through saveDraft in outbound.ts:76. Drafts are one per finding per person and have no bundle column. | Needs a writer in the module package that sets user\_id to the case owner. Bundles go through outbound\_message.also\_finding\_ids. |
| A4 | True | BullMQ queues marsa-extract and marsa-reconcile, run by handleJob (factory.ts:74). | Jobs are queued after commit, so a crash in between loses them. The reconcile job may drop repeat requests because it reuses a fixed job id (not tested). The outbox covers the agent's own events. |
| A5 | True, with gaps | finding has rule\_id, owner\_party\_role, evidence and deadline\_at, computed by ownership() in reconcile/engine.ts. | deadline\_at is set only when the finding opens and is never refreshed. It is null for manual and v2 findings, so the snapshot must say “no deadline” instead of guessing. |
| A6 | Partly | party has no role, and nothing writes party or contact. shipment\_contact (0020) has the role and email, but no country. | “Known contacts only” means shipment\_contact. The Argus run needs seeded shipment\_contact rows. |
| A7 | Partly | The gate exists: assertMayMessage in packages/kernel/src/policy.ts, a pure function that is easy to extend. There is no post-generation guard. | The guard is new work in Slice 1. |
| A8 | True | Triggers and grants enforce append-only (0001\_core.sql:416). Helper: audit() in packages/kernel/src/audit.ts, which takes any action name. | Add labels in apps/web/lib/audit-labels.ts. |
| A9 | Mostly true | Apply a document: the last withTenant block in extract/run.ts:209. Open or resolve findings: one transaction in reconcileShipment. Link mail: the first transaction in ingestMail. Human finding changes: setFindingState. | No outbox or domain-event table exists, so agent\_event is needed. |
| A10 | Partly | The port only has domain methods (structure, structureV2, classify in kernel/src/ports.ts:96). The Claude adapter does JSON Schema output with one repair retry (platform/src/llm/claude.ts). Its core call() isn't exported. Cassette keys are sha256 hashes that don't include the model id. | Add a generic generate({system, messages, schema}) to the port and the cassette wrapper. Separately, CassetteLlmProvider has no structureV2, so the extraction\_v2 switch does nothing in the real pipeline (an existing bug). |
| A11 | True | company\_setting plus the pattern in extract-v2/admin.ts. | New migration for an agent\_prototype column, with a rollback file. |
| A12 | True | versions/replace.ts, and re-checks in reconcile/run.ts:115. | A replacement waits for a person to decide (decideReplacement), which costs one tap unless you allow auto-accept (decision 10 below). |
| A13 | True | rankScore in queries/today.ts:11 is a pure function. | None. |
| A14 | Partly | Pages and roles are fine. A public webhook needs both an entry in the PUBLIC regex in auth.guard.ts:30 and @Public(). It has no tenant, so the handler resolves the tenant itself. | Slice 5 only. |
| A15 | False | app\_user has no phone column. | person\_channel holds the verified number, as the brief's table already says. |
| A16 | True | Only docs mention WhatsApp or speech-to-text. | None. |
| A17 | True | Only replyDetector exists; it records that a reply arrived and applies no labels. | None. |

Reuse decisions:

- Events: agent\_event is new; there's no outbox to reuse.
- Timers: scheduled\_action fits. Its schema is right and the existing cancel and purge logic would apply to it. But the no-auto-send test forbids any insert into it. I recommend allowing inserts from packages/agent only and tightening the test to forbid send-type kinds. That needs your approval (decision 11).
- Usage: agent\_usage can be a view over agent\_step.

Other things the new work must do:

- Add new tables to the hardcoded DOMAIN\_TABLES list in module-consistency/test/tenancy.db.test.ts.
- Add the new packages to MODULES in tools/dev/check-boundaries.mjs and to the matching lists in eslint.config.mjs.

Verdict per slice (sizes are my estimates)

| Slice | Verdict | Days | Main risk |
| --- | --- | --- | --- |
| 1. Case agent, gate, timeline | Doable with changes: outbox writes in the four transactions, an agent queue, a generic method on the model port, a draft writer in the package, Argus shipment\_contact rows, a new guard, and the extraction recording first. | 7–9 | Planner replay is fragile: the cassette key hashes the snapshot, so any change to the snapshot breaks every recorded planner response. Mitigation: a stable, versioned way to serialise the snapshot. |
| 2. Close the loop in Sandbox | Doable with changes: sends run from the API on the tap, the classifier runs in the mail-sync hook, pausing applies per party rather than per mailbox, and the replacement step is either a tap or an auto-accept. | 5–7 | A reply fixture has to travel through real mail sync (the mailtest stack) to count as end to end. |
| 3. WhatsApp simulator | Doable as written. The simulator page runs under a signed-in session, so a tap there can send through the existing path. | 4–5 | Keeping chat answers to numbers that exist in the snapshot, since the guard is new. |
| 4. Voice notes | Doable once a speech-to-text provider is chosen. The 10 fixtures, including Arabic and mixed speech, have to be recorded. | 4–6 | Accuracy on Arabic and mixed numbers. The hard criterion holds anyway, because nothing from voice runs without a tap. |
| 5. Meta Cloud API | Doable with changes, and blocked on a Meta account. A WhatsApp tap comes in through a webhook with no session, and person() refuses that. Sending on a WhatsApp tap needs a D-29 amendment: a verified person\_channel message counts as the person. | 4–5, plus Meta setup time | Template approval and Meta's terms for assistants. |
| 6. Demo script and measurements | Doable. | 2 | None of note. |

Open decisions before Slice 1. The brief's eight, with my recommendation where I have one:

1. Mail bodies: classify when the mail arrives and keep only the label and a one-line summary. That keeps D-29 intact and creates nothing to retain.
2. First person: “Waiting for the corrected invoice”, not “I'll wait”. WORDING.md already forbids describing the software.
3. Planner model: D-07 says Opus 5.5 for extraction, but the code defaults to Haiku 5.5. I'd start the planner on Opus 5.5 at medium effort, put the classifier on Haiku 5.5, and measure both in Slice 1.
4. Speech-to-text provider: not needed until Slice 4.
5. Reply language: English only for now, because the Arabic strings are unreviewed.
6. Case owner: the shipment's creator for the prototype, moving to D-27 assignment later.
7. Meta account: yours to decide; not needed until Slice 5.
8. Promotion: only after the prototype.

New ones from Slice 0:

9. Recording: may I record extraction output? Which corpus (Argus is partly real, under D-08) and which model? If Argus isn't allowed, Slice 1 has to use the synthetic corpus.
10. Replacement: does a corrected document arriving on the chase thread auto-accept, or cost one tap?
11. Timers: allow scheduled\_action inserts from packages/agent only, with the no-auto-send test tightened to match?
12. WhatsApp sends: amend D-29 so a verified WhatsApp tap counts as the person? This can wait until Slice 5, but it decides whether Slice 5 is worth building.
13. Test database: give each worktree its own compose project or test database, so test:db stops colliding with outlook-connector?

I saved the brief as docs/archive/AGENT-PROTOTYPE.md; it's untracked and the root copy is still there. The replay run left one extra CORPUS-argus-… shipment in the dev tenant. No product code was written. I'll stop here until you say go.

## Exchange 5: the first surfaces and the demo fixes

**You** pasted Claude Code’s report on steps 1 and 2, with five screenshots.

*The screenshots:*

- **Cockpit at the start:** a dark page with a count in each corner (2 running, 0 waiting on others, 0 sent today, 0 closed today) and two MRS-4448 cards. One is the packing-list gross weight, 27,240.00 kg against 27,800.00 kg on the commercial invoice, draft B/L and 4 others, with Send, Edit first and I’ll call them. The other is the arrival-notice packages, 604 against 640 pallets, with Open document and Already corrected. Both say “Expires 13 Nov, 15:03”.
- **Cockpit after a choice:** only the weight card is left, with the MRS-4448 timeline open: case opened, both questions asked, and “Chosen: Already corrected (cockpit)”.
- **Confirm page:** the exact email to Ningbo Hardware Export Co., Ltd (docs@ningbo-hardware.example), subject “MRS-4448: correction needed”, with Send this message and Edit first, and the note “Sandbox is on: messages go only to the Owner’s own address.”
- **Simulator after the Send tap:** both cards, a “Send” reply, and the answer “Open the message to check it and send it from your mailbox: Check and send”. The text box reads “Questions by text arrive in Slice 3”.
- **Simulator after the cockpit choice:** only the weight card, with the same reply after Send.

*The email on the confirm page:*

```text
Hello Ningbo Hardware Export Co., Ltd,

On shipment MRS-4448 we found a problem on the documents you issued:

1. Gross weight on the Packing list does not match
   Packing list shows 27,240.00 against 27,800.00 kg on the Booking confirmation, Commercial invoice, Shipping instruction, Draft B/L, Arrival notice, Customs declaration (-2.0%, tolerance 0.5%).

Please send us a corrected document when you can.

Thank you,
Demo Forwarder W.L.L
```

*Claude Code’s report:*

Steps 1 and 2 are done, and both surfaces work. I committed the docs as you asked (1096b26) and deleted the root copy of the brief. The code is in the working tree, not committed yet.

**1. Built**

Unblock (step 1)

- A Docker stack per worktree: tools/dev/worktree-init.mjs and tools/dev/with-env.mjs. Compose ports now come from env variables, and loadEnv reads .env.local first. This worktree runs as marsa-wt1 (Postgres 5532, web 3010, API 4010). A checkout without .env.local keeps today's ports.
- Model id in the cassette key: packages/platform/src/llm/cassette.ts, factory.ts (llmModels()).
- Synthetic-only guard: run-corpus.ts refuses any non-synthetic folder outside cassette mode; Argus, qa and test-corpus are all refused. pnpm llm:record records only the synthetic shipments.
- Recording: 112 cassettes, covering all 8 synthetic shipments, in fixtures/llm-cassettes/. I didn't record on Opus: git history shows the Haiku default was deliberate, so I recorded on Haiku 5.5 and logged it as D-32.

Surfaces (step 2)

- Migration 0026\_agent\_cases.sql (with its rollback): agent\_case, agent\_decision and the agent\_prototype flag. RLS fails closed, both tables are in the isolation suite, and there's at most one open card per subject.
- packages/agent: card checks (20-character labels, two or three options, WORDING.md), a card builder that bundles findings per party, and cockpit queries ranked with the Today ranking.
- Choosing an option records the choice only. A Send tap from a chat just points you to the confirm page.
- API: apps/api/src/modules/agent/agent.controller.ts.
- Web: /cockpit (dark, keys 1–3, timeline), /cockpit/confirm/\[id\] (the signed-in confirm page) and /sim/whatsapp (development only).
- Demo data: pnpm seed:agent-demo \[--reset\], with contacts.json (.example addresses) and review-answers.json in the synthetic corpus folder.
- Docs: D-32 to D-41, PRE-DEPLOY items 28 and 29 (the two product bugs), and a section on worktrees in running-locally.md.

**2. Run it**

```text
pnpm setup:dev && pnpm seed:agent-demo --reset
pnpm dev            # web http://localhost:3010/cockpit and /sim/whatsapp (owner@marsa.local)
pnpm exec tsx tools/dev/cockpit-check.ts --base http://localhost:3010 --out /tmp/shots
```

For the demo: open the cockpit and the simulator side by side. A tap in one shows up in the other within 3 seconds. Send opens the confirm page with the exact message.

**3. Tests**

- Lint and module boundaries: pass.
- Typecheck: pass.
- Unit tests: 682 passed, 7 skipped. That includes 16 new card tests.
- DB tests: 289 passed. The 7 new ones cover: off by default, running twice adds nothing, a resolved problem withdraws its card, a changed draft replaces its card, no case for a retrospective shipment, a chat Send never records a choice, a changed draft is refused at confirm, expiry, and isolation between companies.
- no-auto-send still passes.
- cockpit-check: all 6 checks pass.
- The first test:db run on the brand-new database raced on migrations; reruns pass. That only happens on an empty database.

**4. Measured**

- Recording: 112 Haiku 5.5 calls, 525,499 input and 221,487 output tokens, about $0.16.
- MRS-4448: both planted problems found, 2 cards. One goes to the shipper with a ready draft; the other is the arrival notice, which is ours to correct. Sends: 0.
- MRS-4468: 0 problems, 0 cards, and the cockpit stays dark.
- Replay makes no network calls, and running the seed again adds nothing.
- Across all 8 shipments: without a reviewer, extraction finds about 4 of the 10 planted problems. It also flags one container check-digit error on every document that carries the number.

**5. Deviations**

- A reviewer pass before the cards. Haiku holds 7–8 of 14 documents per shipment for a person to confirm, mostly weights printed without a unit. So the seed first answers them through the product's own review step, using a hand-checked answers file. Confirming everything blindly raised a false consignee problem on the control, which is why the answers are checked against the printed documents. This is the biggest thing for the forwarder demo: in real use, that review work would land on the person before any card appears.
- The arrival-notice problem is an in-house card, because the product treats the arrival notice as our own document. So MRS-4448 shows one chase and one fix, not two chases.
- The fixtures aren't in git. contacts.json and review-answers.json sit in the synthetic corpus folder as you asked, and that folder is gitignored, so teammates need the data files.
- The Argus golden test can't be recorded any more. It stays failing until the golden gate moves to a synthetic shipment (noted in D-33).
- No cockpit link in the sidebar yet; open it by URL.

**6. Questions**

1. Is the reviewer pass acceptable for the forwarder demo, or should cards also cover held values? That would put cards on the control, so I'd need a rule for which held values count.
2. May I commit the code and cassettes now (112 files, 832 KB)?
3. Housekeeping: I removed the stray main-\* containers, but deleting the volumes main\_pgdata and main\_s3data and the network main\_default was blocked. They're empty, so you can remove them with ! docker volume rm main\_pgdata main\_s3data && docker network rm main\_default.

## Exchange 6: the holds pass

**You** pasted Claude Code’s report on the holds pass.

*Claude Code’s report:*

Steps 1 and 2 are both done and committed on agent-prototype; Slice 1 waits for your go. With no reviewer, 8 of 10 planted problems are found (up from 6), and values left for a person fell from 76 to 17. The control still raises 0 problem cards, but it does show 5 “check this reading” cards, which is the main thing to decide below. I reported step 1 earlier in this session.

Step 2 report: the holds pass

**1. Built**

- Unit from the page (product change): a bare weight or measurement takes its unit from the label beside it, a label the model cited with it, or its column heading (“Gross kg”).
- Second read (product change, off unless LLM\_SECOND\_READ\_MODEL is set): critical values held only because the model hedged are read again by Opus 5.5, without being shown the first answer. A value is accepted only when both readings agree and the second is verbatim in the blocks it cites. This adds a generic structured call to the model port, which Slice 1's planner can reuse.
- Held values and reconciliation (prototype only):
  - A held value that agrees with the other documents is accepted for checking; its hold reason stays in the audit trail.
  - One that disagrees, or that no other document carries, raises a “check this reading” card: Reading is right / Not on document / Open document. It never raises a problem card, so C4 still holds.
- One root cause, one finding: the check digit and HS-format rules now raise one finding per bad value, not one per document. Open findings also keep their evidence up to date as documents arrive (a general gap I found along the way).
- tools/scripts/holds-report.ts: replays all 8 shipments with no reviewer and scores them against the answer key.
- Docs: D-43 and D-44, plus the golden-shipment plan in the brief.

**2. Run it:** `LLM_SECOND_READ_MODEL=claude-opus-5-5 pnpm exec tsx tools/scripts/holds-report.ts`

**3. Tests:** lint passes; 703 unit tests and 295 DB tests pass. The new tests cover finding the unit, the second read (agree, disagree, not found, not verbatim, dates never re-read), the triage, reading cards and the collapse.

**4. Measured** (8 synthetic shipments, no reviewer)

| Measure | Before | (b) unit from page | (b)+(c) second read | (b)+(c)+(d) triage |
| --- | --- | --- | --- | --- |
| Held values | 76, on 59 of 113 docs | 76 | 24, on 21 docs | 17 left for a person |
| Planted problems found | 6 of 10 | 6 | 8 | 8 |
| Problem cards on MRS-4468 | 0 | 0 | 0 | 0 |

- Step (a), holds by reason: “model: likely” was on 73 of the 76 held values. Weights without a unit were 19 of them (25%), so missing units didn't dominate.
- Step (b) on its own frees no holds: every unit-missing weight was also hedged by the model. No re-recording was needed, since only post-processing changed.
- Step (c), cost: the second read accepted 52 of 67 eligible values. It used 74,735 input and 4,078 output tokens, about $0.38 for all 8 shipments, or about $0.05 per shipment. The Haiku first-read recording was about $0.16. 55 second reads are recorded as cassettes, and no existing cassette changed.
- Reading-check cards per shipment: MRS-4448: 0, 4453: 6, 4457: 1, 4459: 0, 4462: 1, 4465: 2, 4468: 5, 4471: 2.
- Check digit: it is one of the 10 planted problems (MRS-4459). It used to be 7 findings and 4 cards; it's now 1 finding and 1 card, to the shipper.

**5. Deviations**

- Two additions beyond your list:
  - Open findings now refresh their evidence. Without that, the collapsed finding kept only the first document it saw.
  - Cards gained a “Not on document” option. Many held values are misreads, and confirming or opening them doesn't fit.
- The cockpit read brings every running case up to date. That's prototype-only; Slice 1's outbox replaces it.
- Old per-document check-digit findings aren't migrated. Only development data has them.
- The demo seed still uses the reviewer answers. The second read isn't switched on for the demo.

**What's still wrong**

- One systematic misread. The customs data sheet's “Importer / exporter” and the quotation's “To:” are read as the consignee. That gives false problem cards on MRS-4459 and 4462, and most of the reading checks, including 3 of the control's 5.
- The HS-format rule flags valid 12-digit GCC codes on MRS-4471 (it expects 4, 6 or 8 digits).
- Two planted problems are still missed: the letter-of-credit latest shipment date (no rule exists for it) and the paraphrased goods description on MRS-4457.

**6. Questions before Slice 1**

1. Second read on by default? I'd switch it on for the prototype and the demo, at about $0.05 per shipment.
2. The control's 5 reading checks. Two are genuine (booking cut-offs whose day/month order is unclear); three are the consignee misread. I'd fix the consignee in the extraction field guide before Slice 1. That's a prompt change, so it means re-recording the Haiku cassettes (about $0.16).
3. 12-digit GCC HS codes: should the format rule accept them?
4. The synthetic golden shipment: build it now, or in Slice 1?

## Exchange 7: touching base

**You:**

> A lot of work is done, I need to touch base. What should I do

**Claude:** no reply was written. Claude started by checking whether Claude models are now available in AWS’s Gulf regions, as a possible way to settle D-08, and the conversation moved on before an answer came.

*Added in this export:* that search found Claude models offered in AWS’s UAE and Bahrain regions only through global cross-Region inference, which can route requests to regions anywhere in the world. On its own, that does not keep documents in the Gulf, so D-08 stays open. The pages are listed under Sources.

## Exchange 8: real WhatsApp, or Telegram

**You** (a voice message, transcribed):

> Okay, this particular implementation looks nice. Just to recap, what it does is it shows up a black screen, and on the black screen there's four corners, and in the four corners there's like respective details or like information that the user would want, like the total number of shipments or the document ID or whatever, etc. Any open requests, waiting on others, those kind of high level information, which is good. The approach is nice. It's kind of similar to the initial prompt that I had mentioned, but I'm still not convinced with respect to the user experience, because I feel like right now the current situation, it's a bit too plain. You know, it just looks like a black screen and like cards pop up with the dark cockpit analogy. That makes sense, but sometimes I feel like when a user is looking at this, they might feel out of touch, right? So they would want to make it a bit more hands-on. But the approach is nice, like based on whatever task it is, it takes us to the corresponding front-end page, which is already built out. So yes, that was sort of the idea on the interface. But this particular cockpit approach or this cockpit UI that has been currently created, I don't want to take it forward. It looks nice, but I just don't want to take it forward. What I would definitely want to take forward is the WhatsApp implementation. So I would want to know how much further can I develop the WhatsApp interaction, right? So I have a dedicated front end which can be used as a web app. Okay, makes sense. It's already working, and it's tried and tested. Everything has a purpose in the front end UI. But what I want to know is how much further can I develop this WhatsApp interaction, and how much can I test it out in real time, right? Can I connect it to my WhatsApp account right now and do the tests or run the specific commands or however it is, right? Or is it even possible to like set up a bot the main idea is, next paragraph, the main idea is the person interacting with this particular application has WhatsApp as the interface, right? Currently, however, the code has built out for showing the WhatsApp status. Perfect, makes sense. But how much further can I develop it, right? How much more information can be added? How much more access can this particular user have access to? Like, can they like forward a particular document, and like, can the code pick up the document from there itself? Can it integrate well with the current systems? That's what I want to know, and that's what I want to test out right now. Is it possible? Like, I don't want to recreate WhatsApp's UI, right? I don't want to make it fake. I want to make it the actual thing. I want to test it out with the actual WhatsApp. Me on my phone with WhatsApp, interact with it, and the system can be up and running on my local laptop, and it can do all the processes, etc., etc., right? So I can just forward a document onto WhatsApp through this bot's chat, and from there it can be taken, right? If WhatsApp is hard, is there any other alternative? Like, can I use Telegram? Is it easier to integrate with Telegram? What are my options?

## Sources

These are the pages cited during the conversation, from web search results at the time. They were not reopened for this export.

**Exchange 1: CargoWise and the market**

- [Forwarders trapped in CargoWise monopoly as new pricing hikes costs](https://theloadstar.com/forwarders-trapped-in-cargowise-monopoly-as-new-pricing-hikes-costs/), The Loadstar
- [First CargoWise invoices under the Value Pack model](https://theloadstar.com/?p=310833), The Loadstar
- [WiseTech CEO on CargoWise pricing](https://theloadstar.com/wisetech-ceo-on-cargowise-pricing-we-knew-this-would-be-disruptive/), The Loadstar
- [WiseTech strategy raises alarm over the future of the 3PL software ecosystem](https://theloadstar.com/wisetech-strategy-raises-alarm-over-future-of-3pl-software-ecosystem/), The Loadstar
- [Forwarders are rethinking CargoWise: what are their options?](https://theloadstar.com/forwarders-are-rethinking-cargowise-what-are-their-options/), The Loadstar
- [WiseTech Global acquires Shipamax](https://cargowise.com/news/wisetech-global-acquires-industry-leading-data-entry-automation-business-shipamax/), CargoWise
- [Logistaas launches an AI-powered document reader](https://aircargoupdate.com/?p=50308), Air Cargo Update
- [Best freight forwarding software for the Middle East](https://logistaas.com/?p=47648), Logistaas
- [CargoSharks, freight software for Gulf forwarders](https://contra.com/p/k3RQXQ66-cargo-sharks-freight-software-for-gulf-forwarders), Contra
- [WiseTech company report](https://strawman.com/reports/WTC/RobN), Strawman

**Exchange 2: harness engineering, Hermes Agent and WhatsApp’s rules**

- [Harness engineering: the critical infrastructure discipline for AI agents](https://buttondown.com/verified/archive/harness-engineering-the-critical-infrastructure)
- [Agentic harness engineering](https://kanerika.com/blogs/agentic-harness-engineering/), Kanerika
- [Harness engineering: the emerging playbook](https://futureagi.com/blog/harness-engineering/), Future AGI
- [Hermes Agent](https://kanerika.com/blogs/hermes-agent/), Kanerika
- [Hermes Agent](https://ai.g2.com/marketplace/tools/hermes-agent), G2
- [hermes-agent](https://dev.co/ai/frameworks/hermes-agent), DEV.co
- [Hermes Agent overview](https://hermes-ai.net/llms.txt), community site
- [Hermes Agent](https://hermes-agent.org/)
- [Nous Research raises $90M to bring Hermes to businesses](https://thenextweb.com/news/nous-research-90m-1-5bn-hermes-agent-wsj), The Next Web
- [Hermes WhatsApp setup (Baileys bridge)](https://hermesagent.org.cn/en/docs/user-guide/messaging/whatsapp)
- [Hermes WhatsApp Business Cloud API setup](https://hermes-agent.nousresearch.com/docs/zh-Hans/user-guide/messaging/whatsapp-cloud), Nous Research
- [WhatsApp changes its terms to bar general-purpose chatbots](https://www.pulse.bot/ai/news/whatsapp-changes-its-terms-to-bar-general-purpose-chatbots-from-its-platform-c44782fe-856b-446c-8584-cde2470fe1ae/), Pulse
- [Meta bans third-party general-purpose chatbots on WhatsApp](https://dataconomy.com/?p=80754), Dataconomy
- [Meta’s AI bot rule and WhatsApp automation](https://whapi.cloud/blog/meta-ai-bot-ban-whatsapp-automation-2026), Whapi

**Exchange 7: Claude in AWS’s Gulf regions (added in this export)**

- [Global cross-Region inference for Claude in the Middle East regions](https://aws.amazon.com/blogs/machine-learning/introducing-amazon-bedrock-global-cross-region-inference-for-anthropics-claude-models-in-the-middle-east-regions), AWS
- [Claude Haiku 4.5 on Amazon Bedrock: regional availability](https://docs.aws.eu/bedrock/latest/userguide/model-card-anthropic-claude-haiku-4-5.html), AWS
- [Claude Opus 4.7 on Amazon Bedrock: cross-Region routing](https://docs.aws.eu/bedrock/latest/userguide/model-card-anthropic-claude-opus-4-7.html), AWS

**Exchange 8: WhatsApp Cloud API and Telegram**

- [Cloud API: get started](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started/), Meta
- [Cloud API: get started](https://developers.secure.facebook.com/docs/whatsapp/cloud-api/get-started), Meta
- [Media](https://developers.secure.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media/), Meta
- [Groups API](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups.md), Meta
- [Bots FAQ](https://core.telegram.org/bots/faq.md), Telegram
- [Hermes WhatsApp Cloud API setup, temporary tokens](https://download.hermesedi.duckdns.org/.hermes/hermes-agent/website/docs/user-guide/messaging/whatsapp-cloud.md), mirror of the Hermes docs

**Claude:**

The report is good. Claude Code checked the repo instead of agreeing with the brief, and it caught a mistake of mine: the brief treated Argus as test data, but that corpus is built around a genuine bill of lading.

My verdict is go, with changes. Here’s where I’d add to its recommendations, then a reply you can paste back.

- **Record the synthetic corpus, not Argus.** D-08 is one reason. The other: cassettes get committed to git, while both corpora are deliberately kept out of it. Recording Argus would put real B/L data into the repo history. The synthetic corpus is the better test anyway, because its clean control shipment, MRS-4468, is exactly the “cockpit stays dark” case. Only change this if you have written permission from whoever the B/L belongs to.
- **Fix the cassette key before recording.** The key doesn’t include the model id, so after a model change the tests would silently replay the old model’s answers. Related: D-07 says extraction runs on Opus 5.5, but the code defaults to Haiku 5.5. One of them is wrong, and that affects every extraction, not just the prototype.
- **Test the gate without the model.** Claude Code’s main Slice 1 risk is fragile planner replay. Most of that goes away if gate and executor tests use hand-written planner outputs, and only a few end-to-end tests replay recorded calls.
- **Slice 0 found three bugs in today’s product:**
  - Reconcile requests may be dropped because the job reuses a fixed id.
  - Finding deadlines never refresh.
  - Extraction v2 does nothing under cassettes.
  - The first one would break “a corrected document closes the finding” in Slice 2, so it needs a test before then.
- **Keep the replacement tap.** Auto-accepting a “corrected” document from a reply thread is exactly what the fraud cases in the adversarial set exploit. Show a dry-run result on the card instead. The loop is still two taps: send, then accept.
- **Don’t amend D-29 for WhatsApp yet.** A WhatsApp tap can open a signed-in confirm page where the send happens. One extra tap is cheaper than defending “a WhatsApp message counts as the person” after a lost phone or a SIM swap.
- **Run timers without a cross-tenant claimer.** D-18 says the claimer’s scheduler role should be decided deliberately. The prototype shouldn’t make that decision by accident; poll inside each tenant’s own scope instead.
- **Agree migration numbers with the outlook-connector branch now.** It already has a 0025, and two branches using the same number will break the checksum runner on merge.

**On order:** Claude Code’s estimates add up to 26–34 focused days for all six slices. I’d stop after Slice 3 (16–21 days) and show your friend before building voice or the Meta connection.

Better still, build the cockpit and the simulator first, on decision cards seeded from one synthetic shipment, so a forwarder sees it in the first week. Claude Code has answered “can it be built”; “will they use it” is the open question, and it’s cheaper to test first. For that demo you can fake voice with a canned transcript, as long as you tell them it’s a mock-up.

One thing this prototype won’t tell you is how extraction copes with real phone photos. That’s still priority one in your project instructions, and it’s still blocked by D-08.

Here’s the reply, written as you. Edit decisions 6 and 9 if my defaults are wrong for you.

```text
Go, with the decisions and changes below. Log each decision in docs/reference/DECISIONS.md (prototype entries after D-31), update docs/archive/AGENT-PROTOTYPE.md to match (the repo copy is now the master), commit it and delete the root copy.

Decisions
1. Mail bodies: classify on arrival in the sync hook, while the body is in memory. Keep the label, any suspicions and a one-line summary. The summary may contain only numbers and dates that appear in the email. If classification fails, record unclear and raise a card telling the person to read the mail in their own mailbox. Treat the summary as outside content for the taint rule.
2. Impersonal wording: “Waiting for the corrected invoice”.
3. Planner on Opus 5.5 at medium effort, reply classifier on Haiku 5.5; measure both in Slice 1.
4. Speech-to-text: decide at Slice 4.
5. English for everything the product writes; voice input in any language.
6. Case owner: the shipment's creator.
7. Meta account: later.
8. Promotion: not during the prototype.
9. Recording: synthetic corpus only (not qa, which holds the KAPAS B/L). Do not send Argus to the model in any mode, live included. First confirm the synthetic corpus contains no real documents. Before recording, add the model id and prompt version to the cassette key. Record v1 extraction with the D-07 model (Opus 5.5), unless git history shows the Haiku default was deliberate; either way, add a DECISIONS entry so the log and the code agree.
10. Replacement: keep the tap. Before raising the card, dry-run reconciliation against the new version and show the result on the card.
11. Timers: yes to scheduled_action, for one agent-only kind whose handler can only write an agent_event. No cross-tenant claimer: poll inside each tenant's scope, reusing however the mail-sync loop visits tenants, and leave D-18's scheduler role for the real cadence engine. Tighten the no-auto-send test so it proves that handler can't reach a send path.
12. WhatsApp sends: no D-29 amendment. A tap in WhatsApp opens a signed-in confirm page, and the send happens there.
13. Yes: a compose project and a test database per worktree. Also number this branch's migrations after the outlook-connector branch's last one.

Changes to the plan
- Replace Argus in every acceptance criterion with one synthetic shipment that has planted errors. Add MRS-4468 as the control: zero cards on it, and the cockpit stays dark.
- Gate and executor tests use hand-written PlannerOutput fixtures, no model. Only a few end-to-end tests replay recorded planner calls, keyed on a versioned, canonical snapshot.
- Seed shipment_contact rows in the corpus fixture. Contacts stay never-alone for the agent.
- Before Slice 2, write a test for the reconcile job's fixed job id. If repeat requests are dropped, fix it in the product, not only for the prototype.
- Log as product bugs, outside the prototype: deadline_at is never refreshed; CassetteLlmProvider has no structureV2, which affects the PRE-DEPLOY item 25 evaluation.

Order
1. Unblock: per-worktree setup, the cassette-key change, the synthetic recording.
2. Surfaces first: the agent_case and agent_decision migration, then /cockpit and /sim/whatsapp reading decision cards seeded from one synthetic shipment, with no agent behind them yet. I'll show these to a forwarder.
3. Slices 1 to 3, wired to the real agent. Stop after Slice 3; Slices 4 and 5 wait for the forwarder's reaction.

Housekeeping: remove the stopped main-* containers once the per-worktree setup works, and delete the extra CORPUS-argus shipment from the dev tenant.

Report back in the brief's format after step 2.
```

**Claude:**

The surfaces look right. The cockpit is quiet, the confirm page shows the exact message and recipient with Sandbox on, and the control shipment stays dark. With a few wording fixes, it’s ready for your friend.

**The biggest risk is buried under “Deviations” in the report.**

- Haiku holds 7 or 8 of every 14 documents for a person to confirm. Without that review, only about 4 of the 10 planted problems show up.
- That’s on clean digital PDFs; real phone photos will likely be worse.
- The demo covers this with a hand-checked answers file. In real use, the person’s day would be mostly confirming values, which is exactly the data entry your friend’s colleagues avoid by not using CargoWise.

**So I’d give it its own pass before Slice 1:**

1. Find out why values are held. “Weights printed without a unit” sounds fixable in code.
2. Re-read only the held fields with the stronger model.
3. Only ask a person about readings that disagree with the other documents.

That third rule needs your sign-off, because it bends the control test a little. On MRS-4468, a misread consignee would show up as a “check this reading” card instead of nothing. I think that’s the right trade. A reading check says “we can’t read this”, not “someone made a mistake”, and the control must still get zero problem cards.

**What I’d fix before your friend sees it**

- **The chase email.** Your friend will judge the product by it, and right now it has four problems:
  - It refers to the shipment by your reference (MRS-4448), which means nothing to the shipper.
  - It cites the customs declaration and arrival notice, which a shipper never sees.
  - It quotes your internal tolerance.
  - It drops the unit on one of the numbers.
  - The reply below has a target version.
- **Cards that hide open problems.** “Already corrected” makes the card vanish while the problem stays open, because only reconciliation closes it (D-05). Card expiry has the same risk. A card should leave only when its problem closes or someone says it isn’t one.
- **Labels.**
  - The corner counts need nouns. “2 running” came from my brief’s wording, and it’s the wrong word.
  - The chat button says Send but opens a page.
  - “Slice 3” appears in the chat box.

**Use the demo as research too.** Four questions worth asking:

1. Would you send this email as it is? What would you change?
2. Who issues the arrival notice in your flow: you, or the line or its agent? The product assumes you.
3. When MARSA can’t read a value for certain, would you rather confirm it with one tap on your phone, or have someone at MARSA do it for you?
4. How do you chase a shipper today, and who does it?

The third question tests the done-for-you desk idea from earlier at no cost. Also tell your friend the review step exists; they’ll trust the rest more for it.

Before you remove those Docker volumes, take five seconds to check them: `docker run --rm -v main_pgdata:/v alpine du -sh /v` should show next to nothing. Do the same for `main_s3data`.

Here’s the reply for Claude Code:

```text
Good work. Answers first, then changes.

Your questions
1. Reviewer pass: fine for the demo, and I'll tell the forwarder it exists. It's the biggest risk to the whole idea, so it gets its own pass before Slice 1 (step 2 below).
2. Commit: yes, on a feature branch, in three commits (worktree tooling; cassette key and recording; agent surfaces). Before committing, grep the cassettes for API keys and auth headers. Move contacts.json and review-answers.json into a tracked fixtures/agent-demo/ folder, unless the corpus is gitignored for a reason that covers them too.
3. Volumes: I'll check they're empty and remove them myself.

Step 1: demo fixes (first; I'll show the forwarder after these)
- Card wording: name the odd document, the difference and the count, computed in code. Example: “MRS-4448 · Packing list gross weight is 560 kg below the other 6 documents (27,240.00 vs 27,800.00 kg).”
- Corners need nouns: “2 shipments”, “0 waiting on others”, “0 messages sent today”, “0 problems fixed today”.
- Don't show card expiry. Show the problem's deadline when code has one. An expired card is raised again, never hidden.
- A card leaves only when reconciliation closes its problem or a person marks it not an error. Replace “Already corrected” with Upload corrected / Open document / Not an error. Not an error records a false positive with a reason. “I'll call them” moves the problem to “waiting on others” and re-raises the card after 48 hours if it is still open.
- Chat and cockpit: label the send option “Check and send” and open the confirm page directly; drop the “Open the message…” bubble. (Slice 5 will need a URL button for this; check the Cloud API supports it.)
- Hide the chat text box until Slice 3. “Slice 3” must not appear in the UI.
- Draft email. This is the existing template, so fixing it fixes the product too. Target:

  Subject: Packing list {PL no.}: gross weight to correct (invoice {invoice no.})
  Hello,
  For invoice {invoice no.}, booking {booking no.}: the packing list shows a gross weight of 27,240.00 kg, while your commercial invoice and the booking confirmation show 27,800.00 kg.
  Please send a corrected packing list, or reply if 27,240.00 kg is the right weight.
  [Only when code has a deadline:] We need it before {deadline}.
  Thank you,
  {sender's name}
  Our ref: MRS-4448

  Rules: cite only documents the recipient issued or received (never the customs declaration or arrival notice to a shipper); their document numbers first, ours last; no tolerance or percentage; a unit on every number; document names in lower case mid-sentence.

Step 2: holds pass, before Slice 1
a. A table of held values across the 8 synthetic shipments, by field and reason.
b. If weights without a unit dominate: take the unit from the field's label or column heading when the cited block has none. Re-record.
c. Try re-reading only the held critical fields with Opus 5.5. Accept a value when both reads agree and it is verbatim in the cited block. Report holds and cost before and after.
d. For what's still held: a held value raises a “check this reading” card only if it disagrees with the other documents or no other document carries that field. A held value that matches the others is accepted for checking, and its hold reason stays on the timeline. Log this as a decision, since it changes how held values feed reconciliation (C4, D-04, D-09).
e. Report: planted problems found with no reviewer (now about 4 of 10), problem cards on MRS-4468 (must stay 0), and reading-check cards per shipment.

Also
- Container check digit: is it one of the 10 planted problems, and how many cards does it make? If one bad number on six documents makes six findings, collapse them into one: one root cause, one finding.
- Argus golden test: mark it skipped with a pointer to D-33 instead of leaving it red. Plan a synthetic golden shipment with the Argus planted problems and the WLL trap.
- The migration race on an empty database will hit CI, where every database starts empty. Run migrations once before the test workers start.

Report back after step 1 with screenshots, then after step 2. Wait for my go before Slice 1.
```

**Claude:**

The holds pass worked:

- Values left for a person fell from 76 to 17.
- With no reviewer, 8 of 10 planted problems are now found, up from 6.
- The second read costs about $0.05 a shipment.
- Both remaining misses need rules that don’t exist yet, so the pipeline now finds everything the current rules can catch.

**The table leaves out precision, though.** Under “What’s still wrong”, the report says the consignee misread produces false problem cards on MRS-4459 and 4462. Those are the cards that cost trust. That count belongs in every report from now on, with a target of zero.

**The consignee fix is less simple than a prompt change:**

- **The quotation shouldn’t produce any card.** D-20 says quotations are never reconciled, so its “To:” line should never reach a comparison. That’s a scope bug in the new triage, and it gets fixed in code.
- **The customs sheet might not be a misread.** On an import declaration, the importer normally is the consignee, and your field catalogue gives the customs declaration a consignee field. On an export declaration, the exporter is the shipper. So the field guide should map that box by the declaration’s direction. If the synthetic importer legitimately differs from the B/L consignee, as with a “to order” B/L, the fix belongs in the consignee rule, not in extraction.

**Switch the demo to no reviewer.** Showing the reading-check cards is more honest than a hand-checked answers file. They’re also exactly what your third question for your friend is about.

**One caveat for when you move to real documents.** On scans, both reads see the same OCR text, so they can agree on an OCR error. There, the independent check has to be the vision read of the page.

**One number to reconcile.** Claude Code’s step 1 report said about 4 of 10 problems were found without a reviewer; this report starts at 6. Get that straightened out before the numbers go in front of anyone.

The reply below answers its four questions:

```text
Good pass. The second read and the triage did what we needed. Answers first, then what to do before Slice 1.

Answers
1. Second read: on for the prototype and the demo. Keep it off by default in the product, and add a PRE-DEPLOY item to evaluate it on real documents first. On scans, both reads see the same OCR text and can agree on an OCR error, so there the second read should be the vision read of the page.
2. Consignee: yes, fix it before Slice 1 and re-record. Two things first.
   a. The quotation must never produce a card of any kind; D-20 says it is never reconciled. Make the triage follow the rules' own scope, so a reading check only exists for a value some rule actually compares. That also covers R1's exclusions (forwarder invoice and POD). This is a code fix, not a prompt change.
   b. Check what the customs data sheet is. On an import declaration the importer is normally the consignee, and the catalogue gives the customs declaration a consignee field. On an export declaration the exporter is the shipper. Map “Importer / exporter” by the declaration's direction, and to neither when the direction is unclear. If the synthetic sheet's importer legitimately differs from the B/L consignee (a “to order” B/L, for example), the fix belongs in R1, not in extraction. Tell me which it is.
3. HS codes: yes. D-03 already says national codes run to 8 or 12 digits, and SPEC §5.3 says digit count per jurisdiction. Use a per-jurisdiction length table, with GCC lengths from the tariff database. Where the table doesn't know the jurisdiction, return cannot_verify for the length (C6). Never raise a finding for a length the rule can't judge.
4. Golden shipment: now, before Slice 1, since Slice 1 touches the pipeline in four places. Make the holds report the gate: all 8 shipments, the exact expected findings, zero false problem cards, and the reading-check list pinned. Include the WLL trap.

Also
- Add “false problem cards, all shipments” to every report. 8 of 10 found is recall; the false cards on 4459 and 4462 are precision, and precision wins (C4). Target: 0.
- Your step 1 report said about 4 of 10 were found without a reviewer; this one starts at 6. Which is right, and what changed?
- Evidence refresh: confirm that a new document carrying the same bad value updates the finding and its card in place, with no new card and no re-notification.
- The two misses (the LC latest shipment date, and the paraphrased description on 4457) need rules we don't have. Log them for later; they are not in the prototype.
- Demo: switch it to no reviewer: second read on, triage on, no answers file.

Order: the fixes above, re-record, the golden gate, then the demo switch. Report with the full table, including the false-card column. Slice 1 waits for my go after the forwarder demo.
```

Have you shown the surfaces to your friend yet? Their answers should decide what Slice 1 leads with.

**Claude:**

Yes. You can test with real WhatsApp on your own phone, legitimately, with everything running on your laptop.

Meta gives every developer app a free test business number. It can send free messages to up to 5 recipient numbers, and you don’t pay for messages while you develop with these test assets. Your personal WhatsApp stays as it is; the bot is a new contact you chat with. The one extra piece is a tunnel, so Meta’s webhooks can reach your laptop.

Dropping the cockpit makes sense. Your web app already has the pages; WhatsApp becomes the front door, and its links open those pages.

**What the bot can do**

- **Take documents you forward** from any chat or group: PDFs, photos, Word and Excel files. Cloud API media messages can be up to 100 MB. The bot drops each one into the same upload pipeline the web app uses, so extraction, checks and drafts work unchanged.
- **Reply with what it found:** the document type, the shipment and any problem, with buttons and a link to the right web page.
- **Answer questions** about your shipments, and take voice notes.
- **See what you’d see in the web app**, because it acts as you. That also means whoever holds your phone can do what you can. That’s why sends to outside parties stay behind the signed-in confirm page.

**What it can’t do**

- It only sees what’s sent to it, never your other chats or groups. Forwarding is the bridge. Putting the bot inside groups needs an Official Business Account, and those groups are capped at 8 participants.
- The test number only reaches 5 verified numbers: you and a couple of colleagues. Real users need a real number and business verification later.
- Messages the bot starts outside a 24-hour window must use pre-approved templates. Within 24 hours of your last message, it can reply freely.
- It has to stay a freight bot, because Meta bars general-purpose assistants on its business API.

**Telegram is genuinely easier.** You create the bot with @BotFather, and it can fetch messages by long polling, so there’s no tunnel, no business account and no 24-hour window. Bots can download files of up to 20 MB, which covers most documents.

But your users are on WhatsApp. A Telegram test tells you whether the flow works, not whether they’ll use it. Since Meta’s test number is free, go straight to WhatsApp and keep Telegram as a fallback if Meta’s setup stalls.

Skip the unofficial route of running the bot on your own number: bridges like Baileys imitate WhatsApp Web and risk getting the number banned.

**Two things that would otherwise break the test**

- **Your phone must reach the web app**, or the “Check and send” link opens nothing. Either put the web app through the tunnel too, or use LAN mode; the repo already has `COOKIE_INSECURE_DEV` for phone testing on your network.
- **Forward synthetic documents only.** They pass through Meta’s servers and then the model API, and D-08 (data residency) is still open.

**Your part, in Meta’s dashboard** (about an hour, my estimate):

1. Create a Meta developer account and an app, and add the WhatsApp product. The test number appears.
2. In API Setup, add your phone as a recipient and verify it. Send the hello\_world template and reply to it from your phone.
3. Give Claude Code the phone number ID, the access token, the app secret and a verify token you choose, for `.env.local` only. The dashboard’s temporary token lasts 24 hours, so have Claude Code set up a long-lived one.
4. When Claude Code gives you the tunnel URL, paste it into Webhooks with your verify token, and subscribe to messages.

Here’s the brief for Claude Code:

```text
Change of direction: the cockpit goes, and real WhatsApp comes forward. This replaces Slice 3's simulator and pulls Slice 5 forward. Log it in DECISIONS.md and update the brief.

Remove
- The /cockpit and /sim/whatsapp pages. Keep agent_case, agent_decision, the card builder, the gate and the confirm page; WhatsApp uses all of them. Keep a fake PersonChannel adapter for tests only (no live network in tests).

Build: a whatsapp-cloud adapter on Meta's test number
1. Webhook: GET verification with my verify token. Check every POST against X-Hub-Signature-256 with the app secret before anything else. Public route (PUBLIC regex + @Public()); the tenant comes from person_channel, never from the payload.
2. person_channel: link my number (E.164) to my user, verified. A message from any other number gets no reply and one log line.
3. Persist the raw webhook envelope first (SPEC §5.1). Dedupe on (tenant, WhatsApp message id) and on file hash.
4. Intake: for a document or image, fetch the media URL (valid for 5 minutes; webhook media ids last 7 days), download the file and send it through the existing upload ingest with envelope “whatsapp”. Link it to a shipment by a reference in the caption, then by booking or B/L number; otherwise ask with a list message of my recent shipments plus “New shipment”. Once it's classified, reply with the document type, the shipment and any problems found.
5. Replies to me: text, reply buttons (3 at most, 20 characters), list messages, and URL buttons into the web app (confirm page, review page). The worker may message my own verified number. Anything to an outside party stays person-triggered from the signed-in confirm page (decision 12). Tighten no-auto-send to allow exactly that and nothing more.
6. 24-hour window: track my last inbound message. Outside the window, send only one utility template (“{n} items need you on {shipment}”) and hold everything else until I write.
7. Questions: answer “status MRS-4448” and free text about my shipments from the snapshot, through the guard. Decline anything off-topic in one line.
8. Voice notes: accept and acknowledge them. Transcription stays in Slice 4.

Make it reachable
- pnpm wa:tunnel: a cloudflared tunnel that exposes only the webhook path, plus the web app so the confirm link opens on my phone (or document LAN mode with COOKIE_INSECURE_DEV). Print the URL I paste into Meta.
- docs/guides/WHATSAPP-SETUP.md, in the style of GOOGLE-SETUP.md: the Meta steps, the long-lived token and the env variables. Secrets go in .env.local only.

Rules: synthetic documents only through the bot (D-08; media also sits on Meta's servers). Sandbox stays on.

Accept, from my phone
- Forward a synthetic packing list PDF: within a minute the bot replies with its type, its shipment and any problem card.
- Tap “Check and send”: the confirm page opens on my phone, and the send goes to Sandbox.
- “status MRS-4448” returns three lines with no number missing from the snapshot.
- A second number gets no reply. The same webhook delivered twice creates one document.

Report back in the brief's format. Ask me for the Meta values when you need them.
```
