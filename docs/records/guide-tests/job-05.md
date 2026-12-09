# Job 5: won, booking and hand-over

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

**Your job.** Ahmed Saleh of Al Noor Trading asks for one 40-foot high-cube container of ceramic tiles from Shanghai to Hamad. Do the job as a plain request: get it into work, ask Seaway Lines, compare, set the price and send the quotation. THEN Ahmed phones you and says yes, he accepts the price. Your job in the second part: record that the customer accepted, then do the booking with the partner and prepare the hand-over for your operations and accounts colleagues. The shipper is Foshan Example Ceramics Co and the consignee is Al Noor Trading, Doha (the notify party is the same as the consignee). You are done when the booking confirmation has been sent to Seaway Lines and you have opened the hand-over documents for operations and for accounts.

**Things that happen in the world, at the moments below.** You cannot make them happen by yourself on the screens; you make them happen with the `world` command given, exactly as written, at the moment stated (not earlier).

1. When you are ready: the customer's mail arrives now. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world mail-in ahmed@alnoor-trading.test "Tiles to Hamad [job-05]" "Dear team,\nPlease quote 1 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 18 tons. FOB.\nRegards,\nAhmed Saleh"`

2. Only AFTER you have sent the request to Seaway Lines: Seaway Lines answers now. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world partner-reply "Seaway Lines" "Dear colleague,\nOur rate is USD 1,200 per 40HC, direct service, port to port.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei"`

3. Only AFTER the screens or the guides tell you to wait for the partner after the booking confirmation went out: Seaway Lines confirms the booking by mail. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world partner-reply "Seaway Lines" "Dear colleague,\nBooking confirmed. Sailing 20 December. Booking number SEA-48213.\nRegards, Wei"`

**Counting clicks.** Run `reset-clicks` right after you have recorded that the customer accepted (that is the start of the won steps). Report the count from there to the hand-over documents being made, and also the clicks of the first part (run `clicks` just before you reset).

**What DONE means.** The RFQ is won, a booking confirmation was sent to Seaway Lines, and the hand-over documents for operations and for accounts were opened.

**Report.** When the job's goal is reached, or you are stuck, stop and write your report in the form your instructions give (JOB, RESULT, WHERE I GOT STUCK, CLICKS, THE GUIDE SENTENCE THAT MISLED ME OR WAS MISSING, WHAT THE SCREEN SAID THAT I DID NOT UNDERSTAND, WHAT I DID, STEP BY STEP). The job name for your report is: Job 5: won, booking and hand-over.

---

## Part 2: for the main session only (never paste)

- Start: `pnpm exec tsx tools/dev/gui-driver.ts job job-05` (a fresh browser, count 0, a new record) before briefing the agent.
- After the agent reports: `pnpm exec tsx tools/dev/gui-driver.ts verify job-05` (the world check below), then `pnpm exec tsx tools/dev/gui-driver.ts record` is the file `<scratch>/guide-runs/job-05.json`.
- Verify command: `verify job-05` (it checks the observable end state in the driver's world: database, the fake door's outbox, the Meta stand-in).
- Notes: The partner protection document is the Admin's switch (off in this stack), so the tester should not be asked for it. If the tester reaches a step that needs the Owner or the Admin, that is a finding about who does what.
