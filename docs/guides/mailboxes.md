---
screen: Mailboxes
path: /mailboxes
who: The Admin and coordinators. A coordinator connects and runs their own personal mailbox. Only the Admin connects the common mailbox and sees the list of all mailboxes (address and status, never their mail). The Owner and a manager do not open it.
updated: 2026-12-13
---

# Mailboxes

Verified against the code on 2026-12-13 (round 7.4; the common-mailbox lines).

## What this screen is for

Spot reads the mailboxes you connect, so a request that arrives in one becomes an RFQ (or stays in your Inbox with a Possible RFQ mark). It does not read anything until you press **Start reading**. A mailbox can be the company's common mailbox (read only) or a coordinator's personal mailbox.

## What is read, kept and seen

The screen states this above the connect buttons.

- **Read:** after Start reading, new mail (and older mail only as far back as you chose): sender, subject, text, attachments. Where AI reading is switched on, text and attachments may be sent to Anthropic's Claude to be read.
- **Kept:** sender, subject, time and outcome with a short reason. The rule: the full text of customer mail is not stored; short sentences that support a value are (300 characters at most each), on the RFQ, with the details read from the mail. A freight partner's reply to a price request is kept with its text and files.
- **Common mailbox:** it is read only and shared. Spot reads it for RFQs, and the coordinators work the RFQs made from it (one nobody has yet is under **Needs me** in the Inbox and on the page **RFQs**). The Inbox opens your own mailbox and has no switch to the common one. The Admin sees only that it exists and its status.
- **Personal mailbox:** its mail and its marks belong to its person ONLY: nobody else sees them, counts them, opens the mail or acts on them (not a colleague, the Owner, a manager or the Admin). A mail Spot could not read alerts its person once (for the common mailbox, every coordinator). An RFQ made from a mail is seen like any other RFQ.

## What you can do here

1. **See what is connected.** "Connected mailboxes" lists Address (and Google, Microsoft or IMAP), Kind ("Common, read only" or "Personal"), Status (Connected, Paused, Needs reconnecting, Disconnected) and Whose.
2. **Connect your own mailbox.** Under "Connect your own mailbox" press **Connect Google** or **Connect Microsoft**. You sign in at the provider and come back. Or open **Connect another mailbox (IMAP)**, fill **Mailbox address**, **Login name (if it is not the address)**, **Password or app password**, **Incoming server**, **Port** (993 to start with) and **Encryption** (SSL/TLS or STARTTLS), and optionally the **Outgoing server**, its port and encryption, then press **Connect mailbox**. Spot tests the connection first. You can have only one personal mailbox. While one is connected, the text says so and **Connect Google** / **Connect Microsoft** answer "You already have a mailbox connected. Disconnect it first." instead of sending you away; to fix a mailbox that needs it, reconnect the same address. Requests that arrive in your own mailbox become RFQs assigned to you.
3. **Connect the common mailbox (Admin only).** Under "Common mailbox" connect it the same way. It needs no outgoing server. It is only read, never used to send. The address set under Integrations is shown there for reference.
4. **Start reading (your own mailbox; the common one: the Admin).** Only the person whose mailbox it is starts reading it and chooses the look-back. The Admin can pause or disconnect a colleague's mailbox but never start it: on that row the Admin sees "Spot is not reading this mailbox. Only {name} can start reading it." The common mailbox is started by the Admin. On a connected mailbox that is not yet read, you see "Spot is not reading this mailbox yet. Start reading and mail that arrives from now on becomes RFQs, or a Possible RFQ for you to look at. Mail older than your choice below is never read..." Choose **Also read older mail** if you want:
   - **No, only mail that arrives from now** (the default)
   - **Mail of the last day**
   - **Mail of the last 3 days**
   - **Mail of the last 7 days**
   Then press **Start reading**. Old mail follows every normal rule, and nothing is sent. MARSA reads mail from the last 1, 3 or 7 days when you press Start reading. A Possible RFQ keeps its mark for 14 days from when MARSA took the mail in, so mail read from the past starts its 14 days when it is read; the screen says so. Afterwards the row says "Spot is reading new mail in this mailbox."
5. **Pause or resume.** Press **Pause** to stop reading for now, **Resume** to carry on. Resuming starts reading again, so on a colleague's paused mailbox the Admin sees "Only {name} can resume it." instead of **Resume**.
6. **Disconnect.** Press **Disconnect** and confirm. The stored sign-in is erased and sending is switched off. Google is told to revoke the grant; with Microsoft or IMAP you also remove the app's access in the provider's own settings.
7. **Sending permission (your own mailbox only).** **Allow sending from this mailbox** / **Stop allowing sending**. It says whether Spot may send from it "only when you press send". 
8. **Fix "Needs reconnecting".** Connect the same address again.

## What Spot never does here

- It never reads a mailbox before you press Start reading, and never reads mail older than the look-back you chose (none, 1, 3 or 7 days).
- It never sends from the common mailbox. It never sends anything from this screen.
- It never lets a coordinator see, pause or disconnect another person's mailbox. The Admin can pause or disconnect it, but never start or resume it, and never sees its mail.
- It never lets someone else switch sending on for your mailbox; only you can.

## Things people ask

**Why does mail from my own colleagues go to a person?** IMAP does not tell Spot who really sent a mail, so inside mail read through IMAP always needs a person. The same happens when your company ticked "Our mail arrives through a mail gateway" under Integrations.

**Can I connect two personal mailboxes?** No. One connected personal mailbox per person: the screen says so ("You can have one personal mailbox. To use a different one, disconnect this one first. To fix this one, reconnect it.") and a second one is refused with "You already have a mailbox connected. Disconnect it first." Connecting the same address again simply reconnects it.

**Can there be two common mailboxes?** No: "The company already has a common mailbox. Disconnect it first."

**I pressed Start reading and nothing happened.** New mail is read as it arrives. Old mail is read only if you chose a look-back.

**Does Spot reply to customers from here?** Not from this page. After you allow managing mail you write and send from the Inbox, only when you press Send.

**Why can I not see the common mailbox?** Only the Admin connects it, and a coordinator sees only their own mailboxes here.

**What does Spot read, keep and show?** The first time you press a Connect button (Google, Microsoft or the IMAP form) a notice called What Spot reads, keeps and shows opens: what it reads, what it keeps, who sees the common mailbox and who sees your own. Press Accept to go on; Cancel connects nothing and the notice comes again next time. After Accept it is not shown again on that browser.

## Related screens

System set-up, Inbox, Possible RFQ, Team.

<!-- verified against: apps/web/app/(app)/mailboxes/page.tsx, components/features/mailboxes/MailboxesView.tsx; apps/api/src/modules/mailbox/mailbox.controller.ts; packages/mail/src/mailboxes.ts (assertMayConnect, findExisting, startReading, pauseMailbox, setAllowSend, disconnectMailbox); docs/plans/SPOT-PLAN.md (decisions, third batch) -->


## Allow managing mail

A connected personal mailbox starts read-only. On your own mailbox's row press **Allow MARSA to manage this mailbox**. The screen says what MARSA can then do (mark mail read or unread, flag and archive when you ask, save drafts, send the mail you write when you press Send) and what it never does (send anything without your click, store your mail, change the common mailbox). Then:

- **Microsoft 365** and **Google**: you go to the provider's own page and come back; the Mailboxes page tells you whether it worked ("MARSA may now manage your mailbox"), whether your company blocked the write permission (the mailbox stays read-only: ask whoever runs your email, then try again) or that the sign-in did not finish. Gmail is internal-only for now: it works for your company's own Google accounts.
- **IMAP**: tick "I allow MARSA to change this mailbox when I ask it to" and press the button. If the mailbox has no outgoing mail server, MARSA can change mail but not send from it.
- **Stop allowing** takes it back at once. The Admin sees the status only ("Only the mailbox's person can allow this") and no buttons; the common mailbox is read-only for everyone and never offers it.

The inbox also says, once, that MARSA does not mark mail as read until you allow it, with the same action.
