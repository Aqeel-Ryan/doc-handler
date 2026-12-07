---
screen: Inbox
path: /inbox /inbox/compose /inbox/read
who: Coordinators, and an Owner the Admin marked as also a coordinator. Each sees their own mailbox and the company's common mailbox, nothing else. A manager, a plain Owner and the Admin have no inbox.
updated: 2026-12-08
---

# Inbox

Verified against the code on 2026-12-07.

## What this screen is for

This is where a coordinator lands after signing in. It shows your mail exactly as it is in your mailbox, newest first, so you can read and handle it without leaving Spot. Spot asks your mail provider each time you look and keeps nothing: no subject, sender or text is stored, and closing the page forgets it all. The RFQs board is one click away in the left menu under **RFQs**.

Mail that belongs to an RFQ is bunched: one row per RFQ. Ordinary mail is never grouped. A panel on the right, **What Aqeel found**, shows only for RFQ mail and for a Possible RFQ.

## What you can do here

1. **Choose a mailbox.** Under **Mailbox** pick your own mailbox or the common mailbox. You never see anyone else's.
2. **Choose a folder.** The folder list shows Inbox, Sent, Drafts, Archive and any others your provider has. The number beside a folder is your mailbox's own unread count. Drafts are listed to read only.
3. **Read the list.** Each row shows the sender (hover for the address), the subject, one line of the text, the time, a dot and bold type when it is unread, a flag when flagged and a paperclip when it has attachments. Use the arrow keys (or j and k) to move along the rows, and Enter to open one.
3b. **Bunches.** All the mail of one RFQ is one row: the newest mail's sender, subject and one line of text, how many of its mails are in the list, and a chip with the RFQ's reference, who wrote the newest mail (Customer, Partner, Colleague or Sent by us) and the RFQ's state. When you have asked a colleague a question about the RFQ (see the guide "The RFQ page"), one more chip says **Waiting on a colleague** until the colleague's reply arrives, then "A colleague replied: enter the answer" until you have entered it. The row stands where its newest mail stands, so RFQ rows and ordinary rows are mixed by time. Press the row to read the whole conversation of the RFQ, oldest first, across its threads and mailboxes. A mail of the RFQ that is in a colleague's mailbox is only said to exist ("a mail in Omar's mailbox is part of this RFQ"): you see no sender, subject or text of it. A mail the mailbox no longer has says so.
3c. **To do and All.** **To do** lists only RFQ work waiting on you, one row per RFQ with what waits (read a reply, check the request, review a price, send a draft, an approval that was declined, **Waiting on a colleague** for a question you sent and "A colleague replied: enter the answer" for a reply you have not entered yet) and one button for the next step, which opens the RFQ page at that section. Its number is how many RFQs wait. A line there says how many Possible RFQs there are and opens the list with the filter **Possible RFQs** on (a filter, not a group). **All** is the folder's mail.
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

<!-- verified against: apps/web/app/(app)/inbox/page.tsx, components/features/inbox/{InboxView,Conversation,MailFrame,RfqPanel,TriageBanner,ComposeEditor,RfqMailEditor}.tsx, lib/compose.ts, lib/inbox.ts, lib/roles.ts, components/layout/Sidebar.tsx; apps/api/src/modules/inbox/inbox.controller.ts; docs/records/INBOX-READ-STATE.md -->


## Writing mail

In the list header press **New mail**; on a mail press **Reply**, **Reply all** or **Forward**. The middle pane becomes the editor (on a narrow screen it is a full-screen dialog) and the right panel goes away while you write. Spot decides the way for each mail:

- **Ordinary mail** opens the plain editor: **From** (your own mailbox), **To**, **Cc**, **Add Bcc**, **Subject**, the text with bold, italic, lists and a link, and **Add files** (or drop them; 20 MB a file, 25 MB together). Your footer is already in the text. Spot saves the draft in your mailbox's Drafts folder about two seconds after you stop typing and says **Saved**; if it cannot, it says **Could not save: your text is still here**. Above **Send** you see who it goes to and the subject. **Send** is your click, once: pressing it twice sends once, and there is no keyboard shortcut for it. **Discard** deletes the draft after you confirm; **Open in drafts** leaves it there; **Escape** asks whether to keep the draft or discard it. A draft from the **Drafts** folder opens in the same editor.
- **A mail that belongs to an RFQ** opens the RFQ's draft editor with the note "This mail belongs to RFQ {reference}: it is sent from the RFQ with all its checks." It is saved and sent through the RFQ, with its sanctions, approval and address checks; your footer shows read-only (use **Use my current footer** if you changed it). A forward of it cannot go to a freight partner.
- **Which mailbox sends.** Always your own. For mail in the common mailbox your reply goes from your own mailbox with the common address already in Cc, and the editor says so. Without your own connected mailbox, Spot says so and links to **Mailboxes**.
- **Before you allow managing mail**, Reply and the others explain "Allow MARSA to manage this mailbox to write mail from here." and offer the consent; nothing fails. Opening a mail leaves it unread, and the inbox says why once.
- **First time, no footer.** The editor offers **Set up your footer** once.
- If your mailbox does not answer when you press Send, nothing is lost: the draft stays in Drafts and a second press sends it once. Only the mail text, subject and addresses on your screen and in your own Drafts folder exist: Spot keeps none of it in the browser.

## Working like your usual mail (round 3.1)

- Panes: drag the border between the folders, the mail list and the reading area, or move it with the arrow keys. The View menu hides the folder pane, puts the reading pane on the right or at the bottom, sets the density (Roomy, Cozy, Compact) and turns the keyboard keys on or off. This browser keeps your layout.
- The mail list: Filter shows All, Unread, Flagged, To me or Has files; Sort orders by date, sender, subject or size. Tick several mails (or Ctrl+click, Shift+click, Shift+arrows) and use the bar above the list: Mark read, Mark unread, Flag, Archive, Delete or Move to. Right-click a mail (or press Shift+F10) for the same actions and Reply. Drag mail onto a folder to move it. After Archive, Delete or Move, Undo puts it back for a few seconds. Selecting, moving or deleting a mail never marks it read.
- Delete moves mail to Deleted Items; nothing is deleted for good from MARSA.
- Folders: right-click a folder for New subfolder, Rename, Delete (your own folders only) and Favorites.
- Search: Alt+Q goes to the search box; the filters button adds From, To, Subject, dates, Has files and All folders. Esc leaves the search.
- New windows: Open in a new window on a draft moves the draft to its own window (/inbox/compose); Shift+Enter, or the button on a message, opens a mail in its own window (/inbox/read). Opening it there counts as opening the mail.
- Writing: the To, Cc and Bcc boxes suggest up to five addresses of your colleagues, customers and partners. Ctrl+B, Ctrl+I, Ctrl+U and Ctrl+K format; Ctrl+Enter sends (you still read the summary first). Download all saves every file of a mail at once.
- Keys: N new mail; R reply; Shift+R reply all; Shift+F forward; E archive; Delete; Q mark read; U mark unread; Insert flag. Shift+? lists every key.

