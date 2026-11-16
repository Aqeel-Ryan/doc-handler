---
type: guide
status: current
summary: "Connect Zoho or any IMAP mailbox with an app password; what MARSA can see; details for the IT person."
known-issues:
  - "Says Microsoft 365 / Outlook is not supported; Outlook now connects through Graph (docs/guides/MICROSOFT-SETUP), just not over IMAP"
aliases: ["Zoho setup", "IMAP setup"]
tags: [marsa/setup, marsa/mail]
---
# Connecting a Zoho mailbox (or another IMAP mailbox) to MARSA

For the person connecting their own mailbox, and for a company's IT person who wants to know what MARSA can and cannot do. About 5 minutes.

MARSA connects with an **app password**: a separate password made only for MARSA, which you can delete at any time without changing your normal password. MARSA does not support Microsoft 365 / Outlook this way, because Microsoft does not accept passwords for this; drop those emails onto the shipment as files for now. A Google mailbox uses "Connect Google" instead (see [[docs/guides/GOOGLE-SETUP]]).

## 1. In Zoho: turn on IMAP

1. Sign in to Zoho Mail and open **Settings** (the gear).
2. Go to **Mail Accounts** and click your email address.
3. In the **IMAP** section, tick **IMAP Access**. Leave the other IMAP options as they are.
4. Save.

In a company (organisation) account, the administrator's email policy must allow IMAP. If MARSA later says "Ask your administrator to allow IMAP", the administrator opens the Zoho Mail Admin Console and allows IMAP access in the email policy for your account.

Zoho notes that IMAP is not available to newly signed-up users of its free plan.

## 2. In Zoho: create an app password

You need one if you use two-factor sign-in, or if you sign in to Zoho with Google, Apple or your company's login (SAML). It is the safer choice anyway.

1. Sign in to **Zoho Accounts** (accounts.zoho.com).
2. In the menu on the left, open **Security**, then **App Passwords**.
3. Click **Generate New Password**, name it `MARSA`, and click **Generate**.
4. Copy the password. Zoho shows it **only once**. Enter it in MARSA without spaces.

## 3. In MARSA: connect

1. Sign in to MARSA. Open **Account** (your name, bottom left) → **Your email** → **Connect Zoho or another mailbox**.
2. Type your email address. MARSA looks up where your mail is hosted and picks the matching choice:
   - **Zoho: personal or free organisation** (addresses ending in zoho.com, and free organisation accounts): IMAP `imap.zoho.com`, port 993, SSL/TLS; SMTP `smtp.zoho.com`, port 465 SSL/TLS (or 587 STARTTLS).
   - **Zoho: paid organisation (custom domain)**: IMAP `imappro.zoho.com`, port 993, SSL/TLS; SMTP `smtppro.zoho.com`, port 465 SSL/TLS (or 587 STARTTLS).
   - **Zoho: another region** (your account is in Zoho's EU, India, Australia, Japan, Canada, Saudi or China data centre): copy the server names from Zoho: Settings → Mail Accounts → your address → **Server Configuration Details**.
   - **Another mail host**: MARSA tries to fill in the servers from your provider's published settings. Check them against your provider's help pages.
   Every value can be changed. The username is usually your full email address.
3. Paste the app password and press **Test connection**. MARSA signs in, opens your inbox read-only, and signs out. Nothing is saved if the test fails.
4. The next screen is a **dry run**: what MARSA *would* link from the last 14 days. Nothing is stored.
5. Press **Start**. By default MARSA reads only mail that arrives from now on. You can choose to include the last 14 days instead.

### If Test connection does not work

| MARSA says | What to do |
|---|---|
| Check your app password. If it is right, ask your administrator to allow IMAP | Create a new app password and paste it again, without spaces. In a company account, ask the administrator to allow IMAP |
| IMAP is turned off for this mailbox | Step 1 above |
| The mail server's security certificate could not be verified | The server name is wrong (for example a region mismatch). Copy it again from Server Configuration Details |
| MARSA could not reach the mail server | Check the server name and port. If they are right, try again later |
| This mailbox is on Microsoft 365 / on Google | Not connected this way (see the top of this page) |

## 4. Sending (optional, separate step)

MARSA can only read until you allow sending. On **Account → Your email**, press **Allow MARSA to send from this mailbox**. MARSA checks that the SMTP server accepts the app password and sends nothing.

After that, a message is sent only when a person opens it, reads exactly what will be sent on **Check before sending**, and presses **Send now**. MARSA never sends by itself. While the company is in **Sandbox** (the default), every message goes to the Owner's own address with "[SANDBOX]" in the subject, never to a customer.

**Save a copy in Sent** (on by default): MARSA puts a copy of each message it sent in your Sent folder, so you can see it in Zoho. Some mail servers already save a copy of everything sent through them. If you see each MARSA message twice in Sent, turn this off on the Account page.

## 5. What MARSA can and cannot see

MARSA **can**:
- read the mail in your **inbox** (not other folders) from the moment you press Start (or the last 14 days, if you chose that);
- for a mail that mentions one of your shipments (its reference, booking, B/L or container number) or answers a message sent through MARSA, keep the sender, recipients, date, subject, message id, the reference that matched, and the list of attachments; attach its PDF and image attachments to that shipment;
- send a message from your address, only after you allowed sending and only when a person presses Send now.

MARSA **cannot and does not**:
- keep the text of any mail (it is read in memory to look for references and then dropped);
- keep anything about mail that matches no shipment (only a one-way fingerprint of its message id, so it can show your "Unmatched mail" list live);
- mark mail as read, flag, move, delete, or change anything in your mailbox. It opens folders read-only and refuses every other command before it reaches the server. The only thing it ever adds is the copy in Sent described above;
- see your normal Zoho password, or show your app password to anyone (it is stored encrypted and never sent back to the browser).

Mails that link to a shipment are visible to everyone in your company who can see that shipment. You are added to every shipment one of your mails links to.

## 6. Pausing, disconnecting and revoking

- **Pause reading** / **Pause sending** on the Account page stop MARSA at once. The Owner can pause anyone's mailbox from Settings → Connected mailboxes.
- **Disconnect** deletes the app password from MARSA. Mail already linked to shipments stays there.
- To revoke MARSA's access completely, also delete the app password in Zoho: Zoho Accounts → Security → App Passwords → delete "MARSA". MARSA then cannot sign in even if it still had the password.
- If you change or delete the app password while still connected, MARSA shows **Reconnect needed** and stops reading. Press **Change settings or app password** and paste the new one.

## For the IT person: technical details

- Protocols: IMAP (RFC 9051/3501 subset) and SMTP submission, TLS only: implicit TLS (993 / 465) or STARTTLS (143 / 587; refused if the server does not offer it). TLS 1.2 or newer. The server certificate is always checked against the server name; there is no "accept anyway".
- IMAP commands MARSA sends: CAPABILITY, STARTTLS, LOGIN, LIST, EXAMINE (never SELECT), STATUS, UID SEARCH, UID FETCH with BODY.PEEK (never BODY[], so nothing is marked read), NOOP, LOGOUT, and APPEND to the Sent folder only after sending was allowed. Anything else is refused inside MARSA before it is sent.
- Polling: every 2 minutes per mailbox, one short connection; it backs off (1 to 60 minutes) when the server has a problem and asks a person to reconnect after 5 failures in a row, or at once for a wrong password, IMAP turned off or a certificate problem.
- Sending: at most 20 messages per hour per mailbox. Each message has a Message-ID from MARSA, From is the mailbox address, follow-ups carry In-Reply-To / References.
- MARSA connects only to servers on the internet: in production, server names that resolve to private, loopback, link-local or cloud-metadata addresses are refused, and only the standard mail ports are accepted (993, 143, 465, 587, 2525).
- The app password is encrypted at rest (AES-256-GCM) with a key held by the MARSA operator.
