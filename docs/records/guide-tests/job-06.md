# Job 6: an LCL RFQ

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

**Your job.** Ahmed Saleh of Al Noor Trading needs a price for a part-container shipment (LCL): 6 cubic metres, 1,800 kg, 20 cartons of ceramic tiles from Shanghai to Hamad. Your job: get the request into work, ask the right partner for an LCL rate (not a full container partner), compare, set the price and send the quotation to Ahmed. You are done when the screen says the quotation has been sent.

**Things that happen in the world, at the moments below.** You cannot make them happen by yourself on the screens; you make them happen with the `world` command given, exactly as written, at the moment stated (not earlier).

1. When you are ready: the customer's mail arrives now. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world mail-in ahmed@alnoor-trading.test "LCL tiles to Hamad [job-06]" "Dear team,\nPlease quote LCL (part container) from Shanghai to Hamad.\nCargo: 20 cartons of ceramic tiles, 6 cbm, 1,800 kg gross. FOB. Ready 20 December.\nRegards,\nAhmed Saleh"`

2. Only AFTER you have sent the request to the LCL partner from the screen: the partner answers now. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world partner-reply "Consol Express" "Dear colleague,\nLCL rate Shanghai to Hamad: USD 55 per cbm, minimum 1 cbm, port to port, transit time 32 days, valid until 31 December 2099.\nRegards, Lin"`

**Counting clicks.** Run `reset-clicks` at the moment you have the RFQ open on the screen and are about to do its first step. Report the count from there to the quotation being sent.

**What DONE means.** The quotation is sent and the RFQ is a part-container (LCL) one.

**Report.** When the job's goal is reached, or you are stuck, stop and write your report in the form your instructions give (JOB, RESULT, WHERE I GOT STUCK, CLICKS, THE GUIDE SENTENCE THAT MISLED ME OR WAS MISSING, WHAT THE SCREEN SAID THAT I DID NOT UNDERSTAND, WHAT I DID, STEP BY STEP). The job name for your report is: Job 6: an LCL RFQ.

---

## Part 2: for the main session only (never paste)

- Start: `pnpm exec tsx tools/dev/gui-driver.ts job job-06` (a fresh browser, count 0, a new record) before briefing the agent.
- After the agent reports: `pnpm exec tsx tools/dev/gui-driver.ts verify job-06` (the world check below), then `pnpm exec tsx tools/dev/gui-driver.ts record` is the file `<scratch>/guide-runs/job-06.json`.
- Verify command: `verify job-06` (it checks the observable end state in the driver's world: database, the fake door's outbox, the Meta stand-in).
- Notes: Look for: which partner is ticked to ask (Consol Express expected); how the per-cbm price becomes a total; the weight/volume basis (chargeable volume).
