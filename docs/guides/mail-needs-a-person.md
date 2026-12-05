---
screen: Mail that needs a person
path: /triage
who: Coordinators (and an Owner the Admin marked as also a coordinator). Cards from the common mailbox are the coordinators'; cards from a personal mailbox are that person's ONLY: no one else sees them, counts them, opens the mail or acts on them (not the Owner, a manager or the Admin). It is not in the left menu: open it from the amber banner on the RFQs board (which shows the same cards inline) or go to the address.
updated: 2026-12-04
---

# Mail that needs a person

Verified against the code on 2026-12-04.

## What this screen is for

Spot reads the mailboxes you connect. Some mail it cannot safely turn into an RFQ by itself. Those mails wait here as cards, each with the reason, so a person decides. Nothing here is dropped. The same cards also open inside the board's amber banner "N mails need a person".

## Who sees a card

| The card came from | Sees it | Make an RFQ / Not for us | Show mail |
| --- | --- | --- | --- |
| The common mailbox (or no mailbox) | Every coordinator | Every coordinator | Every coordinator |
| A person's own mailbox | That person only | That person only | That person only |

Anyone else does not see the card, it is not in their counts, and its address answers "not found". The banner and the badge count only the cards you can see. Aqeel counts the same way.

If a card waits for a decision longer than the company's unclaimed time (Policy, working hours), its person gets one alert for it, once (for a common-mailbox card, every coordinator). The alert names no sender, no subject and no colleague.

## What you can do here

1. **Read a card.** It shows who sent it (name and address), the subject, when it arrived, and the reason in plain words, for example:
   - "It looks like it came from inside the company, but the sender could not be checked, so it was not read."
   - "From inside the company, and it is not a request or a forward."
   - "Something went wrong while reading it, so a person should look at it."
   - "The sender could not be checked, so nothing was changed."
   - "It could belong to more than one RFQ, so it was left for a person."
   - "A forward, but no customer is named in it."
   - "It could not be read."
   - "It does not look like a request for a quotation."
   - "It is not clear what is being asked."
   Cards without a label come first, newest first. Cards labelled **Probably not an RFQ** sit at the bottom.
2. **Show mail.** Press **Show mail** to read the original from the mailbox right now: From, Subject, Date and the text. Press it again to close. The text is read live and is not kept. A very long mail is cut with "Shortened: open the mail in your mailbox to read the rest." If the mail was deleted you see "The mailbox no longer has this mail." Only mail from the common mailbox or from your own mailbox can be shown: the Owner sees a colleague's card but cannot open its mail.
3. **Make an RFQ from it.** Press **Make an RFQ from it** if it is a real request. Spot fetches the mail again, reads what it can (what it cannot read stays blank), makes the RFQ and opens it. The RFQ is yours ("assigned manually"). Because you decided, the usual sender check and noise rules do not apply. When the Owner does this on a card from a colleague's own mailbox, the RFQ is kept and is the Owner's; it is recorded in the audit log and on the RFQ's timeline, and the colleague gets one alert ("An RFQ was made from your mailbox"). If the mailbox no longer has the mail you see "...so an RFQ cannot be made from it. Use the New RFQ form."
4. **Not for us.** Press **Not for us** if it is not a request. The card goes away and the choice is recorded. The mail is not deleted from the mailbox. For 10 seconds a message at the bottom of the screen says "Marked as not for us." with an **Undo** button that brings the card back. Only the person who pressed it can undo it, and only within 10 minutes.
5. **See mail set aside earlier.** At the bottom of the page the link "Mail not read as RFQs (last 14 days)" opens the list of mail Spot judged not to be requests.

## What Spot never does here

- It never deletes or answers a mail.
- It never makes an RFQ from these mails by itself; you press the button.
- It does not keep the mail text. It is fetched from the mailbox each time and shown, not stored.
- It sends nothing.

## Things people ask

**What does "Probably not an RFQ" mean?** Spot's reader thinks the mail is something else and says what: a short answer to a question, rates from a freight partner, an invoice or a bill, an automatic reply, or other business mail. It is only a hint. The card stays so you can still make an RFQ from it.

**Why is mail from my own colleague here?** Spot cannot always prove who really sent mail that looks internal (mail read through IMAP, or mail arriving through a mail gateway). Such mail goes to a person instead of being read.

**Who can press these buttons?** On a common-mailbox card, any coordinator. On a card from a personal mailbox, that person only. See "Who sees a card".

**I pressed Not for us by mistake.** Press **Undo** in the message that appears for 10 seconds. After that the card cannot be brought back from the screen: use New RFQ to enter the request, or ask the sender to write again.

**The banner says a number but the page is empty.** Someone else may have just dealt with the cards. Reload.

**Will the customer be told anything?** No. Nothing is sent from here.

## Related screens

RFQs, Mail not read as RFQs, New RFQ, Mailboxes.

<!-- verified against: apps/web/app/(app)/triage/page.tsx, components/features/triage/TriageList.tsx, lib/rfq.ts (triageReason, MODEL_KIND_WORDS); apps/api/src/modules/triage/triage.controller.ts; docs/plans/SPOT-PLAN.md (Round 2 findings, classifier) -->
