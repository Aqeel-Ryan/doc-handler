---
screen: Inbox
path: /inbox
who: Coordinators, and an Owner the Admin marked as also a coordinator. Each sees their own mailbox and the company's common mailbox, nothing else. A manager, a plain Owner and the Admin have no inbox.
updated: 2026-12-05
---

# Inbox

Verified against the code on 2026-12-05.

## What this screen is for

This is where a coordinator lands after signing in. It shows your mail exactly as it is in your mailbox, newest first, so you can read and handle it without leaving Spot. Spot asks your mail provider each time you look and keeps nothing: no subject, sender or text is stored, and closing the page forgets it all. The RFQs board is one click away in the left menu under **RFQs**.

Mail that belongs to an RFQ is bunched: one row per RFQ. Ordinary mail is never grouped. A panel on the right, **What Aqeel found**, shows only for RFQ mail and for a Possible RFQ.

## What you can do here

1. **Choose a mailbox.** Under **Mailbox** pick your own mailbox or the common mailbox. You never see anyone else's.
2. **Choose a folder.** The folder list shows Inbox, Sent, Drafts, Archive and any others your provider has. The number beside a folder is your mailbox's own unread count. Drafts are listed to read only.
3. **Read the list.** Each row shows the sender (hover for the address), the subject, one line of the text, the time, a dot and bold type when it is unread, a flag when flagged and a paperclip when it has attachments. Use the arrow keys (or j and k) to move along the rows, and Enter to open one.
3b. **Bunches.** All the mail of one RFQ is one row: the newest mail's sender, subject and one line of text, how many of its mails are in the list, and a chip with the RFQ's reference, who wrote the newest mail (Customer, Partner, Colleague or Sent by us) and the RFQ's state. The row stands where its newest mail stands, so RFQ rows and ordinary rows are mixed by time. Press the row to read the whole conversation of the RFQ, oldest first, across its threads and mailboxes. A mail of the RFQ that is in a colleague's mailbox is only said to exist ("a mail in Omar's mailbox is part of this RFQ"): you see no sender, subject or text of it. A mail the mailbox no longer has says so.
3c. **To do and All.** **To do** lists only RFQ work waiting on you, one row per RFQ with what waits (read a reply, check the request, review a price, send a draft) and one button for the next step, which opens the RFQ page at that section. Its number is how many RFQs wait. A line there says how many Possible RFQs there are and opens the list with the filter **Possible RFQs** on (a filter, not a group). **All** is the folder's mail.
3d. **What Aqeel found.** Choosing an RFQ row, or a mail with the Possible RFQ mark, opens a panel: the reference, the route with country flags, the RFQ's state, the eight fields (customer, shipper, consignee, mode, route, Incoterm, cargo, ready date) each marked as from the mail, typed, confirmed or missing, what is still missing, who is waiting on whom (for example the customer for two days, or two partners), who is in the mail (customer, a new person copied in, partner, colleague), what changed since you last looked, the customer's habits when they are clear, and one next-step button. When the customer's own words show urgency, a reminder or unhappiness, a small label shows with their sentence. Only you see it. Ordinary mail has no panel. Choosing a row asks for the panel once; pointing at a row never does.
4. **Find mail.** Type in **Search this mailbox** and press Enter. Your mail provider does the search. **Clear search** brings the list back. **Show older mail** loads the next page. **Refresh** reads the list again.
5. **Read a conversation.** Press a row. The conversation shows every message of the thread, oldest first; older ones are folded, and pressing one opens it. Links open in a new tab and show their real address when you point at them.
6. **Pictures from the internet.** They are not loaded, so the sender cannot tell you opened the mail. Press **Show images** to load them for that message.
7. **Attachments.** Each shows its name and size. **View** shows a picture or a PDF; **Download** saves the file. Files are checked for malware first; if the check cannot be done, the file is not opened and the screen says so.
8. **Change a mail.** With a mail open press **Mark unread** (or **Mark as read**), **Flag** (or **Unflag**) or **Archive**. The list and the folder counts update without reloading.
9. **A meeting invitation** appears as an ordinary mail. For Microsoft 365 mail, **Open in Outlook** in the message header opens that mail in Outlook on the web; Gmail and other mail have no such link, so there only the note shows. Spot has no calendar.
10. **New mail.** While the page is open and visible, Spot asks your provider every minute whether anything arrived, and once when you come back to the window (never while the window is hidden). New mail never pushes the list around: a button **N new mails** appears above the list and the folder's unread number goes up at once. Press the button and the new mails go on top, unread, and the list moves to the top. Checking never marks anything read.

## When a mail becomes read

Only when you open it. Spot marks a mail read once, after you pressed it and its text was shown. Loading the page, scrolling, searching, switching folder or mailbox, refreshing, pointing at a row or moving along the rows with the keyboard never marks anything. If you press **Mark unread**, it stays unread until you open it again in a later visit. Spot never marks mail read in the common mailbox.

## What Spot never does here

- Nothing is sent from this screen. Reply, forward and new mail come in a later step.
- It never changes a mail by showing it, and never changes anything in the common mailbox.
- It never keeps your mail: nothing is stored, logged or saved in the browser.
- It groups only the mail of one RFQ, and never other mail. It does not read your mail for RFQs from this screen: the sorting is done by simple rules.

## Things people ask

**Why are the buttons greyed out?** The mailbox is connected read-only ("This mailbox is connected read-only."). You can read it here; the Admin or you can connect it with permission to change mail. The common mailbox is always read-only, because one person's click would change it for everyone.

**Why does the screen say my mailbox did not answer?** Your mail provider (Outlook, Gmail or the mail server) was not reachable. Nothing was lost; press **Try again** in a minute.

**What is the number on the To do tab?** How many RFQs wait on you. It does not count mail.

**Why did a new mail not appear by itself?** So the list does not move while you read. Press the **N new mails** button.

**Why did the unread number not change when I looked at the list?** Looking never marks mail. Open the mail, or press **Mark as read**.

**A mailbox says it needs connecting again.** Open **Mailboxes** and connect it again.

**Where did an archived mail go?** To your Archive folder, in your mailbox.

## Related screens

RFQs, Mailboxes, Possible RFQ, Aqeel.

<!-- verified against: apps/web/app/(app)/inbox/page.tsx, components/features/inbox/{InboxView,Conversation,MailFrame,RfqPanel,TriageBanner}.tsx, lib/inbox.ts, lib/roles.ts, components/layout/Sidebar.tsx; apps/api/src/modules/inbox/inbox.controller.ts; docs/records/INBOX-READ-STATE.md -->
