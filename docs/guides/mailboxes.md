---
screen: Mailboxes
path: /mailboxes
who: The Admin and coordinators. A coordinator connects and runs their own personal mailbox. Only the Admin connects the common mailbox and sees the list of all mailboxes (address and status, never their mail). The Owner and a manager do not open it.
updated: 2026-12-04
---

# Mailboxes

Verified against the code on 2026-12-04.

## What this screen is for

Spot reads the mailboxes you connect, so a request that arrives in one becomes an RFQ (or a card under "Mail that needs a person"). It does not read anything until you press **Start reading**. A mailbox can be the company's common mailbox (read only) or a coordinator's personal mailbox.

## What is read, kept and seen

The screen states this above the connect buttons.

- **Read:** after Start reading, new mail (and older mail only as far back as you chose): sender, subject, text, attachments. Where AI reading is switched on, text and attachments may be sent to Anthropic's Claude to be read.
- **Kept:** sender, subject, time and outcome with a short reason. The rule: the full text of customer mail is not stored; short sentences that support a value are (300 characters at most each), on the RFQ, with the details read from the mail. A freight partner's reply to a price request is kept with its text and files.
- **Common mailbox:** the coordinators see its cards and its "Not read as RFQs" rows. The Admin sees only that it exists and its status.
- **Personal mailbox:** its cards and its "Not read as RFQs" rows belong to its person ONLY: nobody else sees them, counts them, opens the mail or acts on them (not a colleague, the Owner, a manager or the Admin). A card waiting past the unclaimed time alerts its person once (for the common mailbox, every coordinator). An RFQ made from a mail is seen like any other RFQ.

## What you can do here

1. **See what is connected.** "Connected mailboxes" lists Address (and Google, Microsoft or IMAP), Kind ("Common, read only" or "Personal"), Status (Connected, Paused, Needs reconnecting, Disconnected) and Whose.
2. **Connect your own mailbox.** Under "Connect your own mailbox" press **Connect Google** or **Connect Microsoft**. You sign in at the provider and come back. Or open **Connect another mailbox (IMAP)**, fill **Mailbox address**, **Login name (if it is not the address)**, **Password or app password**, **Incoming server**, **Port** (993 to start with) and **Encryption** (SSL/TLS or STARTTLS), and optionally the **Outgoing server**, its port and encryption, then press **Connect mailbox**. Spot tests the connection first. You can have only one personal mailbox. While one is connected, the text says so and **Connect Google** / **Connect Microsoft** answer "You already have a mailbox connected. Disconnect it first." instead of sending you away; to fix a mailbox that needs it, reconnect the same address. Requests that arrive in your own mailbox become RFQs assigned to you.
3. **Connect the common mailbox (Admin only).** Under "Common mailbox" connect it the same way. It needs no outgoing server. It is only read, never used to send. The address set under Integrations is shown there for reference.
4. **Start reading (your own mailbox; the common one: the Admin).** Only the person whose mailbox it is starts reading it and chooses the look-back. The Admin can pause or disconnect a colleague's mailbox but never start it: on that row the Admin sees "Spot is not reading this mailbox. Only {name} can start reading it." The common mailbox is started by the Admin. On a connected mailbox that is not yet read, you see "Spot is not reading this mailbox yet. Start reading and mail that arrives from now on becomes RFQs, or a card for a person. Mail older than your choice below is never read..." Choose **Also read older mail** if you want:
   - **No, only mail that arrives from now** (the default)
   - **Mail of the last day**
   - **Mail of the last 3 days**
   - **Mail of the last 7 days**
   Then press **Start reading**. Old mail follows every normal rule, and nothing is sent. The 14 days of the "Mail not read as RFQs" list count from when Spot took the mail in, so mail read from the past starts its 14 days when it is read; the screen says so. Afterwards the row says "Spot is reading new mail in this mailbox."
5. **Pause or resume.** Press **Pause** to stop reading for now, **Resume** to carry on. Resuming starts reading again, so on a colleague's paused mailbox the Admin sees "Only {name} can resume it." instead of **Resume**.
6. **Disconnect.** Press **Disconnect** and confirm. The stored sign-in is erased and sending is switched off. Google is told to revoke the grant; with Microsoft or IMAP you also remove the app's access in the provider's own settings.
7. **Sending permission (your own mailbox only).** **Allow sending from this mailbox** / **Stop allowing sending**. It says whether Spot may send from it "only when you press send". Sending is not built yet.
8. **Fix "Needs reconnecting".** Connect the same address again.

## What Spot never does here

- It never reads a mailbox before you press Start reading, and never reads mail older than the look-back you chose (none, 1, 3 or 7 days).
- It never sends from the common mailbox. It never sends anything from this screen.
- It never lets a coordinator see, pause or disconnect another person's mailbox. The Admin can pause or disconnect it, but never start or resume it, and never sees its mail, its cards or its rows.
- It never lets someone else switch sending on for your mailbox; only you can.

## Things people ask

**Why does mail from my own colleagues go to a person?** IMAP does not tell Spot who really sent a mail, so inside mail read through IMAP always needs a person. The same happens when your company ticked "Our mail arrives through a mail gateway" under Integrations.

**Can I connect two personal mailboxes?** No. One connected personal mailbox per person: the screen says so ("You can have one personal mailbox. To use a different one, disconnect this one first. To fix this one, reconnect it.") and a second one is refused with "You already have a mailbox connected. Disconnect it first." Connecting the same address again simply reconnects it.

**Can there be two common mailboxes?** No: "The company already has a common mailbox. Disconnect it first."

**I pressed Start reading and nothing happened.** New mail is read as it arrives. Old mail is read only if you chose a look-back.

**Does Spot reply to customers from here?** No. It reads only.

**Why can I not see the common mailbox?** Only the Owner connects it, and a coordinator sees only their own mailboxes. A coordinator sees "No common mailbox is connected yet. The Owner connects it." when there is none.

## Related screens

System set-up, Mail that needs a person, Mail not read as RFQs, RFQs, Team.

<!-- verified against: apps/web/app/(app)/mailboxes/page.tsx, components/features/mailboxes/MailboxesView.tsx; apps/api/src/modules/mailbox/mailbox.controller.ts; packages/mail/src/mailboxes.ts (assertMayConnect, findExisting, startReading, pauseMailbox, setAllowSend, disconnectMailbox); docs/plans/SPOT-PLAN.md (decisions, third batch) -->
