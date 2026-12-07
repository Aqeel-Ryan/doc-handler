# OUTLOOK-PARITY: Outlook on the web beside MARSA's inbox (decision 59)

Written 8 Dec 2026, round 3.1 (batch 3), before the gaps were closed. Decision 59: the inbox, reading, replying, forwarding and attachments look and behave like Outlook (the same layout, behaviour and shortcuts), **not** Microsoft's icons, colours or branding; only the right pane is MARSA's. Decision 35 bounds it: mail only (no calendar, mail rules, categories, contact sync, offline use or shared calendars). Decisions 13, 31 and 42 hold throughout: ordinary mail is untouched and nothing about it is stored; reading never changes read state; the user may do any mail action.

**Sources.** Microsoft's own pages (support.microsoft.com), read 8 Dec 2026 through a fetching tool that summarises, so the Outlook column is a close paraphrase, not a quotation. Where the page has no "Web" tab the "New Outlook" tab was read (it runs the same web app), marked *(new Outlook)*; pages written for an older Outlook on the web are marked *(older page)*. `[unverified]` marks what no Microsoft page confirmed. The MARSA column is what the code did **before** round 3.1 (`apps/web/components/features/inbox/*`, `apps/api/src/modules/inbox/*`, `packages/mail/src/inbox/*`); the last column says what round 3.1 built.

Main pages:
- Keyboard shortcuts (Web section): https://support.microsoft.com/en-us/office/keyboard-shortcuts-for-outlook-3cdeb221-7ae5-4c1d-8c1d-9e63216c1efd
- Message list layout: https://support.microsoft.com/en-us/outlook/mail/change-how-the-message-list-is-displayed-in-outlook
- Look of the mailbox (density, reading pane): https://support.microsoft.com/en-us/outlook/change-the-look-of-your-mailbox-in-outlook-com-and-outlook-on-the-web

## 1. The three panes and their resizing

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| Folder pane, message list, reading pane; the reading pane on the **Right** (default), **Bottom**, or off (**Fill screen** / **Popout only**) | [layout](https://support.microsoft.com/en-us/outlook/mail/change-how-the-message-list-is-displayed-in-outlook), [reading pane](https://support.microsoft.com/en-us/outlook/use-and-configure-the-reading-pane-to-preview-messages-in-outlook) *(new Outlook)*, [older page](https://support.microsoft.com/en-us/outlook/mail-in-outlook-web-app) | Fixed grid: folders 210 px, list 300 to 380 px, reading area; right only | Built: reading pane Right (default) or Bottom from the View menu; "off" not built (the RFQ pane needs the reading area; see the gaps) |
| The folder pane can be shown or hidden | [get help](https://support.microsoft.com/en-us/outlook/get-help-with-outlook-com) | Not built | Built (View menu and a toggle) |
| Dragging the border between panes to resize | `[unverified]`: no Microsoft page found; the live app allows it | Not built | Built: separators move by mouse and by arrows, kept in this browser (layout only) |
| After a move or delete: open the next item, the previous one, or return to the list | [layout](https://support.microsoft.com/en-us/outlook/mail/change-how-the-message-list-is-displayed-in-outlook) | The reading area empties | The next mail is focused, never opened (decision 31: opening marks read); a known difference |
| Message list shows the sender first or the subject first | same | Sender first | Unchanged: sender first (subject first not built; see the gaps) |

## 2. The mail list

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| **Filter**: All, Unread, Flagged, To me, Has files, Mentions me, Has calendar invites | [get help](https://support.microsoft.com/en-us/outlook/get-help-with-outlook-com), [sort](https://support.microsoft.com/en-us/outlook/mail/sort-email-messages-in-outlook) | Only "Possible RFQs"; tabs To do / All | Built: All, Unread, Flagged, To me, Has files (Mentions me and calendar invites: outside decision 35 or not applicable) |
| **Sort**: Date, Category, From, Size, Importance, Subject (categories are outside decision 35) | same | Mailbox order, newest first; no sort | Built: Date, From, Subject, Size, either direction; where the provider cannot sort, the loaded mail is sorted and the list says so |
| **Density**: Roomy, Cozy, Compact (preview text in each) | [look](https://support.microsoft.com/en-us/outlook/change-the-look-of-your-mailbox-in-outlook-com-and-outlook-on-the-web) | One density | Built: Roomy, Cozy (default), Compact |
| **Multi-select**: a checkbox on hover; Ctrl+click adds; Shift+click a range; Shift+Up/Down extends | [recover deleted items](https://support.microsoft.com/en-us/outlook/mail/recover-and-restore-deleted-items-in-outlook), keyboard page | Single selection | Built: checkbox, Ctrl+click, Shift+click, Shift+Up/Down, select all, a bulk bar |
| **Right-click menu**: Mark as read / unread, Archive, Move / Copy to folder, Delete, Flag (Snooze and Create rule are outside decision 35) | [organize](https://support.microsoft.com/en-us/outlook/officeweb/organize-your-inbox), [move](https://support.microsoft.com/en-us/outlook/mail/move-or-copy-an-item-to-another-folder-in-outlook) | No context menu | Built: Reply, Reply all, Forward, Mark read/unread, Flag, Archive, Delete, Move to, Make an RFQ from it; Shift+F10 and the menu key |
| Hover actions on a row (delete, flag) | [older page](https://support.microsoft.com/en-us/outlook/mail-in-outlook-web-app), [customize actions](https://support.microsoft.com/en-us/outlook/customize-actions-on-your-messages-in-outlook-com) | None | Built: Flag and Delete |
| Focused / Other tabs | [focused](https://support.microsoft.com/en-us/outlook/mail/focused-inbox-for-outlook) | Not built: decision 30 (one list in the mailbox's own order); not a gap to close | Not built, by decision 30 |

## 3. The reading pane and conversation view

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| Messages grouped by conversation (default), by branches, or not grouped | [conversations](https://support.microsoft.com/en-us/outlook/mail/view-email-messages-by-conversation-in-outlook) | A thread opens as one conversation; RFQ mail bunched per RFQ (decision 30) | Unchanged |
| Newest on top or on the bottom | [mail settings](https://support.microsoft.com/en-us/outlook/mail-settings) *(older page)* | Oldest first; the opened and the newest expanded, older folded | Built: "Newest on top" choice, kept in this browser |
| Mark as read when selected, after N seconds, or never automatically | [mail settings](https://support.microsoft.com/en-us/outlook/mail-settings) *(older page)* | Only when the body of the opened mail is shown (decision 31); no other option, by decision | Unchanged, by decision 31 |

## 4. Reply, reply all and forward; pop-out; drafts

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| Reply / Reply all / Forward at the top right of the message; the reply is written inline in the reading pane; history hidden behind "Show message history"; Forward adds "FW:" and the attachments | [reply and forward](https://support.microsoft.com/en-us/outlook/create-reply-to-or-forward-email-messages-in-outlook-on-the-web), [older page](https://support.microsoft.com/en-us/outlook/mail-in-outlook-web-app) | Built inline: the editor replaces the conversation; Forward copies the files | Built before; "Show message history" (history hidden) not built (see the gaps) |
| Pop a draft out ("Open in new window"); Shift+Enter opens the selected mail in a new window | [older page](https://support.microsoft.com/en-us/outlook/mail-in-outlook-web-app), keyboard page | Not built | Built: a draft or a mail opens in its own window (Shift+Enter for a mail); one draft, never two |
| Drafts saved automatically (every 30 seconds); Discard | [drafts](https://support.microsoft.com/en-us/outlook/mail/save-an-outlook-message-as-a-eml-file-a-pdf-file-or-as-a-draft) | Saved 2 s after typing stops; Discard; Esc asks keep or discard | Unchanged |

## 5. New mail

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| New (N); To, Cc, Bcc; subject; Insert > Attach file; Send (Ctrl+Enter) | [new mail](https://support.microsoft.com/en-us/outlook/mail/create-an-email-message-in-outlook) | Built, except Ctrl+Enter (left out on purpose so nothing goes by a stray key) | Built: N; Ctrl/Cmd+Enter sends (a person pressing a key; decision 59) |
| Address suggestions: up to five matching names from contacts and people mailed before | [suggested recipients](https://support.microsoft.com/en-us/outlook/mail/manage-suggested-recipients-in-the-to-cc-and-bcc-fields-in-outlook) *(new Outlook)* | Not built | Built: up to five, from company users, customer contacts and partners only (no ordinary mail, nothing stored, no contact sync) |
| Formatting: Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+K, Ctrl+Z, Ctrl+Y | keyboard page | Bold, italic, lists, link buttons | Built: Ctrl/Cmd+B, I, U, K, Z, Y |
| Signature added to new mail and to replies and forwards | [signature](https://support.microsoft.com/en-us/outlook/mail/how-to-add-and-change-an-email-signature-in-outlook) | The user's footer (decision 36; ask-once choice 9) | Unchanged (decision 36) |

## 6. Attachments

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| Attach from the computer; drag and drop with a "Drop files here" hint | [attach](https://support.microsoft.com/en-us/outlook/mail/add-pictures-or-attach-files-to-emails-in-outlook) | Built (an outline while dragging) | Unchanged (built) |
| Inline pictures (Insert > Pictures) | same | Received inline pictures shown; inserting one is not built | Not built (see the gaps) |
| A received attachment: Preview, Download, **Download all** | [received attachments](https://support.microsoft.com/en-us/outlook/mail/open-save-and-edit-attachments-received-in-outlook) | View (PDF and pictures) and Download one; no Download all | Built: Download all (one zip, every file malware-scanned) |

## 7. Search

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| A search box at the top (Alt+Q); people suggested while typing; Enter searches; Esc leaves the search | [search](https://support.microsoft.com/en-us/outlook/search-mail-and-people-in-outlook-on-the-web), keyboard page | A box in the list; current folder only | Built: Alt+Q focuses it; Esc leaves the search |
| Filters: folder, From, To, Subject, Keywords, date range, has attachments | same | Not built | Built: From, To, Subject, dates, Has files, This folder / All folders |
| All folders by default | [archive](https://support.microsoft.com/en-us/outlook/mail/archive-in-outlook-for-windows) *(a page for Outlook for Windows; no web page found)* | The current folder only | This folder by default (the scope is one click); IMAP searches one folder only |

## 8. Folders

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| Inbox, Junk Email, Drafts, Sent Items, Deleted Items, Archive | [folders](https://support.microsoft.com/en-us/office/working-with-message-folders-in-outlook-on-the-web-ae0f10d6-54e7-4f29-acd3-78cdc3fdcb9f) | The provider's folders with unread counts | Unchanged; Favorites at the top (Inbox, Sent, Deleted by default) |
| Create, rename, delete folders (default folders cannot be renamed or deleted) | [create](https://support.microsoft.com/en-us/outlook/mail/create-a-folder-or-subfolder-in-outlook), [folders](https://support.microsoft.com/en-us/office/working-with-message-folders-in-outlook-on-the-web-ae0f10d6-54e7-4f29-acd3-78cdc3fdcb9f) | Not built | Built for the person's own folders; default folders refused; IMAP deletes only an empty folder |
| Move a mail: drag it onto a folder, or Move to | [move](https://support.microsoft.com/en-us/outlook/mail/move-or-copy-an-item-to-another-folder-in-outlook) | Not built | Built: drag rows onto a folder, or Move to; Undo |
| Favorites | [favorites](https://support.microsoft.com/en-us/outlook/mail/use-favorites-in-outlook) | Not built | Built (kept in this browser, no folder names stored) |

## 9. Flags, read and unread, archive, delete, undo

| Outlook on the web | Source | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| Flag / Unflag (Insert) | [organize](https://support.microsoft.com/en-us/outlook/officeweb/organize-your-inbox), keyboard page | Built (button) | Built: Insert |
| Mark as read / unread (Q or Ctrl+Q, U or Ctrl+U) | same | Built (button) | Built: Q or Ctrl+Q, U or Ctrl+U |
| Archive (E), with an Undo pop-up | [archive](https://support.microsoft.com/en-us/outlook/mail/archive-in-outlook-for-windows), [sweep](https://support.microsoft.com/en-us/outlook/organize-your-inbox-with-archive-sweep-and-other-tools-in-outlook-on-the-web) | Built (button); no Undo | Built: E, with Undo |
| Delete moves to Deleted Items; Shift+Delete deletes for good | [recover deleted items](https://support.microsoft.com/en-us/outlook/mail/recover-and-restore-deleted-items-in-outlook), keyboard page | Not built | Built: Delete moves to Deleted Items, with Undo; Shift+Delete (for good) not built (see the gaps) |

## 10. Keyboard shortcuts (the "Outlook" set, the default)

From the Web section of the [keyboard page](https://support.microsoft.com/en-us/office/keyboard-shortcuts-for-outlook-3cdeb221-7ae5-4c1d-8c1d-9e63216c1efd). The user may pick another set or turn them off; Shift+? shows the list.

| Key | Action | MARSA before 3.1 | After 3.1 |
|---|---|---|---|
| N | New mail | - | Built |
| R or Ctrl+R | Reply | - | Built |
| Shift+R or Ctrl+Shift+R | Reply all | - | Built |
| Shift+F or Ctrl+Shift+F | Forward | - | Built |
| Ctrl+Enter | Send | - (by choice, see 5) | Built (in the editor) |
| E | Archive | - | Built |
| Delete / Shift+Delete | Delete / delete for good | - | Delete built; Shift+Delete not |
| Q or Ctrl+Q / U or Ctrl+U | Mark read / unread | - | Built |
| Insert | Flag | - | Built |
| Alt+Q | Search | - | Built |
| Esc | Leave the search; close a new message | Close the editor (asks keep or discard) | Built |
| Shift+Up / Shift+Down | Extend the selection | - | Built |
| Home or Ctrl+Home | First mail | - | Built (and End) |
| Shift+Enter | Open in a new window | - | Built |
| Up / Down | Move in the list | Up/Down and j/k (focus only, never marks read) | Built (never opens, never marks read) |
| Ctrl+B / I / U / K, Ctrl+Z / Y | Formatting in the editor | Buttons; browser defaults for B and I | Built |

## Gaps not closed in round 3.1 (also in `docs/records/REVIEW-LATER.md`)
- **Reading pane off / Fill screen / Popout only:** not built: the reading area is where the RFQ pane (decision 60) widens; a mail opens in its own window with Shift+Enter instead.
- **After a move or delete, open the next item:** not built on purpose: opening a mail marks it read, and MARSA never opens a mail for the user (decision 31). The next mail is focused instead.
- **Show message history (the quoted history hidden in a reply):** not built: the providers' quote markup differs and a hidden part of an editable body can be deleted or kept by accident.
- **Delete for good (Shift+Delete) and Empty Deleted Items:** not built: deleting for good cannot be undone; the order of this batch asks for mail actions within decision 35 and Delete moves to Deleted Items; Gmail's permanent delete needs a wider permission than MARSA asks for.
- **Subject first in the list, Snooze, Pin, Sweep, Create rule, categories, Mentions, calendar invites, Focused:** outside decision 35 (rules, categories, calendar) or decision 30 (one list), or not asked.
- **Copy to folder** (the right-click Move / Copy): only Move is built; a copy of a mail is a second mail in the mailbox, not asked for here.
- **Inserting a picture into the body:** not built (attachments are built); for a later round.
- **Pane resizing:** Microsoft's pages do not describe it; built to match the live product.
- **Provider limits:** Gmail cannot sort (the loaded mail is sorted); IMAP searches one folder at a time and deletes only empty folders; Microsoft 365 cannot filter and search at once (the loaded mail is filtered).
- **Download all** refuses a mail with more than 50 files (it says so) instead of zipping part of them.
- **Pop-out windows** carry the provider's message or draft id in their address (no subject, address or text): it may appear in the browser history and in the web server's request log, as the ids already did in the API paths.
