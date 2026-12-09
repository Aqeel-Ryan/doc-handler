# Job 9: an RFQ arriving on WhatsApp

Brief for the guide tester (round 5.4). Two parts: what the tester is told (the main session pastes ONLY part 1 into the agent's prompt, after the line "Your job:") and what only the main session sees (part 2).

---

## Part 1: for the tester (paste this, nothing else)

You are working one job as a new coordinator. Read the guides you need first (docs/guides/README.md lists them), then work the job through the screens.

People and logins (you sign in with the `as` command; it is the only way in):
- You: Sara Coordinator, `as sara@e2e.test e2e-coordinator-password-1`. Everything in this job you do as Sara.
- Omar Coordinator, omar@e2e.test: a colleague in your company (you do not sign in as him).
- Mina Manager, mina@e2e.test, and Olivia Owner, owner@e2e.test: your manager and the owner of the company (you do not need them unless a guide says a step is theirs; then say so and stop).
Regular customer: Al Noor Trading, contact Ahmed Saleh, ahmed@alnoor-trading.test.
Partners you buy freight from: Seaway Lines (full containers, contact Wei Rates), Consol Express (part containers, contact Lin Quotes), Skyline Air Cargo (air freight, contact Mei Sales).
Customers write to the company's shared request mailbox, rfq@e2e.test, which you and your colleagues work from the Inbox. Your own mailbox is sara@e2e.test. Your company's usual markup is already set.

Your file box: run `world files` to see it. You may also Read the files in tools/dev/guide-tester-files/ to see what is in them.

**Your job.** Rana, a buyer at Al Noor Trading, writes to your company's WhatsApp number (her number is 97455510001) with a request for two 40-foot high-cube containers of ceramic tiles from Shanghai to Hamad. Your job: find her chat, make sure the request is in work against the right customer (Al Noor Trading, contact Rana), answer her in the chat while the window is open, ask Seaway Lines, compare, set the price and send the quotation to her on WhatsApp. You are done when the quotation has been sent on WhatsApp. At the end run `world whatsapp-phone 97455510001` and tell what her phone shows.

**Things that happen in the world, at the moments below.** You cannot make them happen by yourself on the screens; you make them happen with the `world` command given, exactly as written, at the moment stated (not earlier).

1. When you are ready: Rana writes on WhatsApp now. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world whatsapp-in 97455510001 "Hello, please quote 2 x 40HC from Shanghai to Hamad, ceramic tiles, ready 20 December" --name=Rana`

2. Only AFTER you have sent the request to Seaway Lines from the screen: Seaway Lines answers by mail now. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world partner-reply "Seaway Lines" "Dear colleague,\nOur rate is USD 1,200 per 40HC, direct service, port to port.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei"`

3. Only AFTER the quotation has been sent on WhatsApp: Rana taps Accept on her phone. Run exactly, and say what the screens show afterwards:

   `pnpm exec tsx tools/dev/gui-driver.ts world whatsapp-tap 97455510001 Accept`

**Counting clicks.** Run `reset-clicks` at the moment you have her chat open on the screen. Report the count from there to the quotation being sent.

**What DONE means.** The quotation is sent on WhatsApp to Rana (a PDF with Accept and Ask a question on her phone).

**Report.** When the job's goal is reached, or you are stuck, stop and write your report in the form your instructions give (JOB, RESULT, WHERE I GOT STUCK, CLICKS, THE GUIDE SENTENCE THAT MISLED ME OR WAS MISSING, WHAT THE SCREEN SAID THAT I DID NOT UNDERSTAND, WHAT I DID, STEP BY STEP). The job name for your report is: Job 9: an RFQ arriving on WhatsApp.

---

## Part 2: for the main session only (never paste)

- Start: `pnpm exec tsx tools/dev/gui-driver.ts job job-09` (a fresh browser, count 0, a new record) before briefing the agent.
- After the agent reports: `pnpm exec tsx tools/dev/gui-driver.ts verify job-09` (the world check below), then `pnpm exec tsx tools/dev/gui-driver.ts record` is the file `<scratch>/guide-runs/job-09.json`.
- Verify command: `verify job-09` (it checks the observable end state in the driver's world: database, the fake door's outbox, the Meta stand-in).
- Notes: The guides barely mention WhatsApp (system.md: 'WhatsApp comes later'; new-rfq.md: the paste box). Expect the guides to be silent: record exactly which sentence misled or which guide is missing.
