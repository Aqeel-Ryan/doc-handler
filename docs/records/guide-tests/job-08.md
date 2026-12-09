# Job 8: ask a colleague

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

**Your job.** Ahmed Saleh of Al Noor Trading asks for one 40-foot high-cube container of ceramic tiles from Shanghai to Hamad. Before you ask any partner for a rate, you want your colleague Omar Coordinator (omar@e2e.test) to tell you whether there is space on the sailing and what the cut-off is. Your job: get the request into work, ask Omar the question the way the product lets you (his answer will come by ordinary mail), and when his answer comes, put it on the RFQ. You are done when Omar's answer is entered on the RFQ.

**Things that happen in the world, at the moments below.** You cannot make them happen by yourself on the screens; you make them happen with the `world` command given, exactly as written, at the moment stated (not earlier).

1. When you are ready: the customer's mail arrives now. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world mail-in ahmed@alnoor-trading.test "Tiles to Hamad [job-08]" "Dear team,\nPlease quote 1 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 18 tons. FOB.\nRegards,\nAhmed Saleh"`

2. Only AFTER you have sent your question to Omar from the screen: Omar answers by mail now. Run exactly:

   `pnpm exec tsx tools/dev/gui-driver.ts world colleague-answer omar "Yes, there is space until Thursday. The cut-off is Wednesday noon."`

**Counting clicks.** Run `reset-clicks` at the moment you have the RFQ open on the screen. Report the count from there to Omar's answer being entered.

**What DONE means.** A question was sent to Omar, he answered, and the answer is entered on the RFQ.

**Report.** When the job's goal is reached, or you are stuck, stop and write your report in the form your instructions give (JOB, RESULT, WHERE I GOT STUCK, CLICKS, THE GUIDE SENTENCE THAT MISLED ME OR WAS MISSING, WHAT THE SCREEN SAID THAT I DID NOT UNDERSTAND, WHAT I DID, STEP BY STEP). The job name for your report is: Job 8: ask a colleague.

---

## Part 2: for the main session only (never paste)

- Start: `pnpm exec tsx tools/dev/gui-driver.ts job job-08` (a fresh browser, count 0, a new record) before briefing the agent.
- After the agent reports: `pnpm exec tsx tools/dev/gui-driver.ts verify job-08` (the world check below), then `pnpm exec tsx tools/dev/gui-driver.ts record` is the file `<scratch>/guide-runs/job-08.json`.
- Verify command: `verify job-08` (it checks the observable end state in the driver's world: database, the fake door's outbox, the Meta stand-in).
- Notes: The colleague's mail is never read by the product: the coordinator types the answer (decision 48).
