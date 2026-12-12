# The inbox never changes what you have read

For coordinators and for whoever sets MARSA up. (The screen itself is described in the guide "Inbox"; this is what is true underneath.)

- **Reading does not mark anything read.** When MARSA lists your mail, opens a message, shows a conversation or an attachment, or reads new mail to look for RFQs, the mail stays unread in Outlook, Gmail or your mail program, exactly as it was. MARSA asks your mail provider each time and keeps no copy.
- **A mail becomes read only when you open it in MARSA's inbox or press "Mark as read".** The same goes for "Mark as unread", "Flag", "Unflag" and "Archive": each is a button you press, never something MARSA does by itself.
- **The first mail shown by itself is not opened.** On a wide screen the newest mail shows in the reading area when you open the Inbox. That is a preview: it stays unread until you press it or press **Mark as read**.
- **Pictures in a mail load when the mail is opened**, as in Outlook, so a sender can see that the mail was opened. That is not the same as reading it in MARSA: it changes nothing in your mailbox, and the pictures never go to the model.
- **Those buttons need the permission to manage the mailbox.** A mailbox connected for reading only shows them switched off, and the answer is "This mailbox is connected read-only." The Admin chooses how a mailbox is connected (docs/plans/INBOX.md, section 7). The company's common mailbox is always read-only: it is shared, so one person's click must not change it for everyone.
- **If your mail provider is down**, the inbox says so ("Your mailbox did not answer ... Nothing was lost: try again in a minute"). The mail is still in your mailbox.
- **For the Admin and IT:** `docs/records/INBOX-READ-STATE.md` lists exactly which calls MARSA makes to Microsoft 365, Gmail and IMAP servers, with and without the manage permission, and the tests that prove it. Settings you may meet: `INBOX_DEADLINE_MS` (the longest one request may take, default 25000), `GMAIL_TIMEOUT_MS` (default 20000), `GRAPH_TIMEOUT_MS`, `GRAPH_RETRIES`.
