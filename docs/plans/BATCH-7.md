# Batch 7 (owner's order, 12 Dec 2026)

Saved word for word from the owner's message. Working rules: CLAUDE.md including W13 and W14. Money cap: USD 2.00. No blind sets, no fresh-agent walk-throughs, no full pipeline, no recording run. For each round: run only the tests for what you changed, and add the owner's hand-check list to docs/records/HAND-CHECKS-BATCH-7.md. Use the review agent only on rounds 7.1 and 7.2.

The owner reworded decisions 23, 30, 40 and 63 in docs/DECISIONS.md on 12 Dec to match what he built. Read them before you start. What he built on 12 Dec stays as it is; change none of it.

## ROUND 7.0 — Tidy up
- Commit the uncommitted work: W13 and W14 in CLAUDE.md, the design pass for Admin, Manager and Owner, DESIGN-ROLES.md and the unit-economics files.
- Possible RFQ tag: confirm on screen that mail the sorter is unsure about still carries the "Possible RFQ" tag, in the full list and under the "RFQ mail" filter. If it does not, restore the tag only; leave the chip named "RFQ mail".
- Report only, do not build: how a person today opens an ordinary (non-RFQ) mail that arrived only in the common mailbox, now that the mailbox drop-down is gone. One paragraph and the options.
- Fix the records: the commit and REVIEW-LATER row that call the pictures ruling "decision 66" (it is the step-3a paragraph); the stale "(No rows yet.)" line; the CSP line in SECURITY-PASS.md; map decisions 73 to 75 in DECISIONS-TESTS.md as they are built.
- The enquiry schema wording for ready_date and needed_by changed without re-recording. Say whether replay still matches. If not, re-record that one task only, inside the cap.

## ROUND 7.1 — Operator console and access period (decisions 73, 74)
- First report what exists: how a company is created today and how an Admin's or Owner's password is reset.
- An operator signs in on a separate page, with two-step sign-in required. The operator belongs to no company.
- The operator can: add a company (name, country, the Admin's email address, access start and end dates); extend, suspend and end access; see a list of companies.
- For each company the operator sees health figures only: number of users, mailboxes connected, RFQ counts, last activity, model spend. Never RFQs, mail, prices, customers, partners or documents.
- Build it so it cannot be otherwise: the operator reads company data only through fixed functions that return counts. Add a structural test that no operator route can return a company's content. Run the access walk for the operator's routes only.
- Every operator action is recorded and cannot be changed or deleted by the application role.
- Access period: reminders to the company's Owner and Admin 14, 7 and 1 days before the end. On the end date MARSA stops reading that company's mailboxes at once. For 30 days after, its people can sign in, see their RFQs and export their data, but cannot create or send anything. After that the account is closed. A suspended company behaves like an ended one until the operator lifts it.
- Mail is never touched by any of this: it lives in the company's own mailbox.
- Use the new design language.

## ROUND 7.2 — System email, sign-up link, forgot password (decision 75)
- A small system sender for MARSA's own account mail only, configured from .env, with a fake in tests. It never sends RFQ mail and never carries company data: the mail holds a link and one plain sentence.
- Adding a company emails its Admin a one-time sign-up link (valid 7 days). The Admin sets a password and two-step sign-in. Invitations to the Owner, coordinators and managers are emailed the same way. A link registers exactly the address it was sent to.
- "Forgot password" on the sign-in page, for every role: it emails a one-time link (valid 30 minutes) and answers the same way whether or not the address is registered. Rate limited.
- A password reset never removes two-step sign-in.
- Report what exists today for a lost two-step device. If nothing does, build one-time recovery codes shown at set-up. An Admin can reset a coordinator's or manager's two-step sign-in. The operator can trigger a fresh sign-up link for a company's Admin, sent to the registered address, without seeing the link or setting a password.
- Add to END-CHECKLIST.md: the sending account and domain set-up for the system sender.
- Tests for this part only: an expired or used link is refused; a link cannot be used for another address; the reset flow leaks nothing about which addresses exist; the sign-in lockout still holds.

## ROUND 7.3 — Close the gaps in the onboarding interview and reefers
- Onboarding: a person who holds both the Admin and the Owner permissions gets both sets of questions.
- Reefers: fields on the request for ventilation, humidity and "power needed on the road leg", all optional.
- Shared-container (LCL) request with a temperature: a plain note that chilled shared containers are uncommon, with "Ask a colleague" beside it. No advice on what to do.
- A reefer, flat rack or open top named in a mail is read correctly by the model reader as well as the rules reader. If this needs a prompt change, re-record that task only, inside the cap, and confirm no money figure changed.

## ROUND 7.4 — Guides
Aqeel answers from the guides, so they must match the product. Bring every guide listed as out of date in section 7 of docs/records/CHANGES-SINCE-BATCH-5.md up to date with the 12 Dec build, and write the missing ones: the set-up questions, the RFQs page, reefer fields and capability marks, the operator console, sign-up and forgot password. Update FIRST-DAY.md, which now starts with the operator adding the company. Words only; change no screen.

## ROUND 7.5 — Security sheet and sample mode
- docs/SECURITY-SHEET.md: two pages in plain words on what MARSA reads, what it stores, what reaches the AI model, how names are hidden and the stated limit of that, that pictures in a mail load when it is opened, where data is kept, what the operator can and cannot see, and how a company leaves. Facts only, each true of the code today, each with the file that proves it.
- A sample mode with made-up RFQs, so a prospect can try the flow before connecting a mailbox. No real mail is read in it, and it is clearly marked as sample data.

## END OF BATCH 7
- No full pipeline and no full access walk.
- Update docs/FINAL.md and END-CHECKLIST.md.
- docs/records/rounds/BATCH-7.md: per round, what was built, what was left, what you decided without the owner, and the hand-check list. Then stop.

---

## Added by the owner in the same message (12 Dec, about the build as it stands)
1. The "Check the request" button does nothing: remove it.
2. "Details and timeline" takes the person to a page that is not the same page as going to the RFQ manually from the RFQs page, and leaving the RFQ page after that is not possible.
3. The RFQ page: the contents do not fit the page correctly (a screenshot of RFQ-2026-0001 shows the page's cards cut off at the right and the content not using the width).
