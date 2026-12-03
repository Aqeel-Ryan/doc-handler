---
screen: Language switch
path: the menu on your name at the bottom of the left menu (any signed-in page); also /account
who: Everyone signed in. It is not on the sign-in page.
updated: 2026-12-03
---

# Language switch

Verified against the code on 2026-12-03.

## What this screen is for

MARSA Spot works in English and in Arabic. The switch changes the language of the whole screen. In Arabic the page also turns right to left.

## What you can do here

1. **Switch from the menu.** Press your name at the bottom of the left menu (on a narrow screen, press **Menu** first). The list shows **Account**, a language button and **Sign out**. The language button is labelled with the other language: it reads **العربية** while you use English, and **English** while you use Arabic. Press it and the page reloads in that language.
2. **Switch from Account.** On the Account screen choose **Language** and press **Save**.

The choice is remembered on this browser for a year, and saved on your account too, so what Spot writes for you follows it.

## What Spot never does here

- It does not translate customers' names, references, place names or the text of mails and drafts; those stay as written.
- It does not change the language of a draft to a customer or a partner. Each draft has its own **Language** box (English or العربية); the customer's own language setting on the Customers screen decides the first language of Spot's questions draft; a partner has a "They write in" language.
- It does not offer a language switch on the sign-in page.

## Things people ask

**Why is something still in English after I switched to Arabic?** Mail text, customer names and anything a person typed stay as they were written. Some Spot-written text also stays in English in the Arabic screens: error messages from the server, the flags, assumptions and questions Spot reads out of mail, some reasons on mail cards and the details of timeline entries.

**Does my choice affect colleagues?** No, it is yours only.

**Why does it look reversed in Arabic?** Arabic reads right to left, so the screen mirrors itself.

**Where is the switch on a phone?** Press **Menu** at the top, then your name at the bottom of the opened menu.

**Does switching language change a draft I am editing?** No. Use the draft's own Language box.

**Is Arabic as complete as English?** Every fixed screen text has an Arabic entry, but that Arabic is AI-written and has not been reviewed by a native speaker, and the English-only items listed above remain (see docs/LATER-ARABIC.md).

## Related screens

Account, Sign in, Customers, Partners.

<!-- verified against: components/layout/Sidebar.tsx (UserMenu), components/features/account/AccountView.tsx, app/layout.tsx, lib/api.ts (lang cookie), lib/tr.ts, components/features/rfqs/Drafts.tsx; docs/plans/AQEEL.md (Arabic review item) -->
