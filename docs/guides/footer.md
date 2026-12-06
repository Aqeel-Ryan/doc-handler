---
screen: My footer
path: /account/footer
who: Coordinators, and an Owner the Admin marked as also a coordinator. Each person sets up and changes only their own footer. The Admin, a manager and an Owner who is not also a coordinator have no footer page.
updated: 2026-12-05
---

# My footer

Verified against the code on 2026-12-05.

## What this screen is for

Your email footer: your details, your company's details and a logo, added under every mail you write in Spot. You set it up here yourself, and only you can change it: not the Owner, not the Admin, not a manager. The Owner's email templates (the wording of the emails Spot drafts) are separate and are not changed by your footer. You open the page from "Settings" in the left menu (**My footer**) or from the Account page.

## What you can do here

1. **Write the lines.** Choose **Write the lines**. Type one line in each box: for example your name, your role, your phone, and your company's name and details. Empty boxes are left out. Press **Add a footer line** for more (12 lines at most, 200 characters each) and **Remove line** to take one away. Press **Save**.
2. **Add your logo.** Under "Your logo" press **Add a logo** and choose a PNG, JPEG, WebP or GIF picture of up to 5 MB. Spot shrinks it to fit 600 by 200 pixels and 150 KB and saves it again, so nothing hidden in the file (a location, a camera name) is kept. An SVG or anything that is not a picture is refused with a plain message. The picture travels inside your mail; it is never a link to the web. **Change the logo** replaces it and **Remove the logo** takes it away.
3. **Use the HTML footer you already use.** Choose **Use my own HTML footer**, paste the HTML into **Your HTML footer** (or choose a .html file), and look at the list under it: Spot cleans it and tells you what it removed, for example "Pictures from the web removed: 2" and "Tracking links cleaned to the plain address: 1". Scripts, forms, frames, pictures from the web, tracking pixels and tracking links are taken out; a picture inside the HTML (PNG or JPEG within the limits) becomes your logo. The cleaned footer is at most 20 KB. Press **Save**.
4. **Look before you save.** "What the reader gets" shows your footer under a sample message twice, as an English mail (left to right) and as an Arabic mail (right to left), and shows the plain-text part. Nothing is saved until you press **Save**.
5. **Remove your footer.** Press **Remove footer** and confirm. Mails you write after that carry none.

## What Spot never does here

- It sends nothing. The footer is part of a draft; you still press Send.
- It never lets anyone else read or change your footer.
- It never puts a picture from the web in your mail.

## Things people ask

**Where does my footer appear?** On every mail you write in Spot: a new mail, a reply, a reply to all, a forward, and the drafts Spot makes for you on an RFQ (the quotation, the questions for the customer, the requests and reminders to partners). In a mail from your own mailbox it is part of the draft, so you can see and edit it there; delete it from one mail if you want that mail without it.

**I changed my footer. What happens to drafts I already have?** A draft on an RFQ keeps the footer it was made with. When you press Send on it, Spot says "Your footer changed after this draft was made. Read the draft again, then send." Open the draft, press the button to read it again with your current footer, check it, and send.

**Does the partner see my footer?** Yes, it is part of the mail. It holds your details and your company's. Spot still checks that no partner mail names the customer, and that check covers the footer too: if your footer names a customer, the mail to the partner is refused until you change it.

**Why was my logo refused?** It must be a PNG or JPEG, no larger than 150 KB and 600 by 200 pixels, and it must pass the security check. Spot reads the file itself, not its name.

**Why did Spot say it cannot read my logo?** The logo is kept in Spot's private file storage. When storage is not answering, a mail with a logo is not started or sent; nothing is lost. Try again in a few minutes.

## Related screens

Account, Inbox, Mailboxes.

<!-- verified against: apps/web/app/(app)/account/footer/page.tsx, components/features/account/FooterView.tsx, lib/footer.ts; apps/api/src/modules/footer/footer.controller.ts; packages/mail/src/footer-html.ts, compose/footer.ts; packages/kernel/src/footer.ts; packages/quoting/src/send/prepare.ts -->
