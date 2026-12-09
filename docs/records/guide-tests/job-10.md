# Job 10: a Possible RFQ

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

**Your job.** In your own mailbox (sara@e2e.test, the Inbox opens on it) some mails carry a small mark saying they may be a request for a price. Look at them. Two of them matter today: (1) the mail from New Buyer with the subject "Quotation request 1x40HC Shanghai to Hamad (make en)" is a real request: make an RFQ from it. (2) the mail from Maybe Buyer with the subject "Rate request 1x20GP Shanghai to Hamad (not for us en)" is not for your company (you do not serve this person): mark it as not for us. Leave the other marked mails alone. You are done when the first mail is an RFQ in work (you can see its steps) and the second no longer carries the mark.

**Things that happen in the world, at the moments below.** You cannot make them happen by yourself on the screens; you make them happen with the `world` command given, exactly as written, at the moment stated (not earlier).

(none: nothing arrives in this job)

**Counting clicks.** Run `reset-clicks` after you have signed in and are looking at the Inbox. Report the count to the end of the two actions.

**What DONE means.** An RFQ exists from the 'make en' mail; the 'not for us en' mail is dismissed for Sara and did not become an RFQ.

**Report.** When the job's goal is reached, or you are stuck, stop and write your report in the form your instructions give (JOB, RESULT, WHERE I GOT STUCK, CLICKS, THE GUIDE SENTENCE THAT MISLED ME OR WAS MISSING, WHAT THE SCREEN SAID THAT I DID NOT UNDERSTAND, WHAT I DID, STEP BY STEP). The job name for your report is: Job 10: a Possible RFQ.

---

## Part 2: for the main session only (never paste)

- Start: `pnpm exec tsx tools/dev/gui-driver.ts job job-10` (a fresh browser, count 0, a new record) before briefing the agent.
- After the agent reports: `pnpm exec tsx tools/dev/gui-driver.ts verify job-10` (the world check below), then `pnpm exec tsx tools/dev/gui-driver.ts record` is the file `<scratch>/guide-runs/job-10.json`.
- Verify command: `verify job-10` (it checks the observable end state in the driver's world: database, the fake door's outbox, the Meta stand-in).
- Notes: No world event: the mails are in the fake mailbox (apps/api/src/modules/inbox/fake-inbox.ts). Check also that the marked mails are found without the tester guessing a filter name the guides do not give.
