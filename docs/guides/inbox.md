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

## What you can do here

1. **Choose a mailbox.** Under **Mailbox** pick your own mailbox or the common mailbox. You never see anyone else's.
2. **Choose a folder.** The folder list shows Inbox, Sent, Drafts, Archive and any others your provider has. The number beside a folder is your mailbox's own unread count. Drafts are listed to read only.
3. **Read the list.** Each row shows the sender (hover for the address), the subject, one line of the text, the time, a dot and bold type when it is unread, a flag when flagged and a paperclip when it has attachments. Use the arrow keys (or j and k) to move along the rows, and Enter to open one.
4. **Find mail.** Type in **Search this mailbox** and press Enter. Your mail provider does the search. **Clear search** brings the list back. **Show older mail** loads the next page. **Refresh** reads the list again.
5. **Read a conversation.** Press a row. The conversation shows every message of the thread, oldest first; older ones are folded, and pressing one opens it. Links open in a new tab and show their real address when you point at them.
6. **Pictures from the internet.** They are not loaded, so the sender cannot tell you opened the mail. Press **Show images** to load them for that message.
7. **Attachments.** Each shows its name and size. **View** shows a picture or a PDF; **Download** saves the file. Files are checked for malware first; if the check cannot be done, the file is not opened and the screen says so.
8. **Change a mail.** With a mail open press **Mark unread** (or **Mark as read**), **Flag** (or **Unflag**) or **Archive**. The list and the folder counts update without reloading.
9. **A meeting invitation** appears as an ordinary mail with a note to open it in Outlook. Spot has no calendar.

## When a mail becomes read

Only when you open it. Spot marks a mail read once, after you pressed it and its text was shown. Loading the page, scrolling, searching, switching folder or mailbox, refreshing, pointing at a row or moving along the rows with the keyboard never marks anything. If you press **Mark unread**, it stays unread until you open it again in a later visit. Spot never marks mail read in the common mailbox.

## What Spot never does here

- Nothing is sent from this screen. Reply, forward and new mail come in a later step.
- It never changes a mail by showing it, and never changes anything in the common mailbox.
- It never keeps your mail: nothing is stored, logged or saved in the browser.
- It does not group mail, and it does not read your mail for RFQs from this screen.

## Things people ask

**Why are the buttons greyed out?** The mailbox is connected read-only ("This mailbox is connected read-only."). You can read it here; the Admin or you can connect it with permission to change mail. The common mailbox is always read-only, because one person's click would change it for everyone.

**Why does the screen say my mailbox did not answer?** Your mail provider (Outlook, Gmail or the mail server) was not reachable. Nothing was lost; press **Try again** in a minute.

**Why is there no "To do" tab?** It comes with RFQ grouping in a later step. Today there is only **All**.

**Why did the unread number not change when I looked at the list?** Looking never marks mail. Open the mail, or press **Mark as read**.

**A mailbox says it needs connecting again.** Open **Mailboxes** and connect it again.

**Where did an archived mail go?** To your Archive folder, in your mailbox.

## Related screens

RFQs, Mailboxes, Mail that needs a person, Aqeel.

<!-- verified against: apps/web/app/(app)/inbox/page.tsx, components/features/inbox/{InboxView,Conversation,MailFrame}.tsx, lib/inbox.ts, lib/roles.ts, components/layout/Sidebar.tsx; apps/api/src/modules/inbox/inbox.controller.ts; docs/records/INBOX-READ-STATE.md -->
