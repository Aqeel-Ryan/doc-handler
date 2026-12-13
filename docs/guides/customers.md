---
screen: Customers
path: /customers (a customer's page is /customers/<id>)
who: Coordinators read customers and contacts and add customers; the Owner reads them to set standing payment terms and changes nothing else. Only the customer's account owner changes it; a customer with no account owner (or whose account owner has left) can be changed by any coordinator until one is set. The account owner may hand it to another coordinator; a coordinator can take a customer that has none. A manager and the Admin do not open it.
updated: 2026-12-13
---

# Customers

Verified against the code on 2026-12-08.

## What this screen is for

The companies you quote, and the people to write to at each. An RFQ points at a customer and a contact. A customer can have an account owner: a new RFQ from that customer goes to that person when the mail does not already say who should have it.

## What you can do here

1. **Find a customer.** Type in **Search customers** and press Enter. It searches company names and contact names or emails. The list shows Name, Country, Language, Account owner and Contacts. It holds at most 200 customers (50 when you search).
2. **Add a customer.** Press **New customer**. Fill **Company name**, **Country (two letters)** (for example QA, optional), **Language to write in** (English or العربية), and under **Contacts** the **Contact name**, **Email** and **Phone** of each person (**Add another contact** for more). Press **Save the customer**. A contact row with no name is ignored.
3. **Open a customer.** Press the name. The page has **Details**, **Contacts** and, for a coordinator, **Margins**.
4. **Change details (the account owner, or any coordinator while nobody owns it).** Change **Company name**, **Country (two letters)** or **Language to write in** and press **Save**. Every change is recorded in the audit log. If someone else owns the customer you see its details as plain text and "Only {name} (the account owner) and the Owner can change this customer.", with no Save and no Add contact. The server refuses the change too: "Only this customer’s account owner and the Owner can change it."
5. **Set the account owner.** On a customer with no account owner, a coordinator presses **Make me the account owner**; from then on only they change it. The account owner may choose another coordinator (or Nobody) in **Account owner** and press **Save**. The Owner does not set the account owner.
6. **Payment terms (only while the company has switched payment terms on in Settings).** The customer's page then has a **Payment terms** card: **Terms**, **Credit days**, **Credit limit**, **Currency of the limit**, **Note** and **Review date**, all optional. The Owner edits it (standing terms are the Owner's) and presses **Save payment terms**; a coordinator reads it. The note and the limit are for you only: they never appear on a quotation or an email. While the switch is off the card and these fields are not shown at all. See [payment-terms.md](payment-terms.md).
7. **Add a contact (whoever may change the customer).** In **Contacts** fill **Contact name**, **Email**, **Phone** and press **Add contact**. You see "Added".
8. **See, change or remove your margins for this customer (coordinators).** The **Margins** card lists the margins on cost you last quoted this customer, one for each lane (from, to and mode), with when each was set. When you send a quotation, Spot remembers its margin here. On the next quotation for this customer, after the partners reply, it is suggested again (**Suggested margin**); you still confirm it. Type another number in **Margin on cost (%)** and press **Save** (the card then says **Typed by you**), or press **Remove**. You see only your own margins; another coordinator, a manager, the Owner and the Admin do not see them. See [margins.md](margins.md).

## What Spot never does here

- It does not delete customers or contacts; there is no delete button.
- It does not send anything. Nothing on this screen is a mail.
- It does not merge two customers for you. A customer with the same name as an existing one is refused: "A customer with that name already exists."
- It does not let a coordinator change a customer someone else owns, change the account owner (except taking an unowned customer for themselves), or set payment terms.
- When an RFQ is made for an existing customer from a new sender address, that sender is added as a contact as part of making the RFQ (anyone may do it), and it is recorded. Renaming the customer from an RFQ ("Confirm the customer name" with a new name) follows the rule above; confirming the name as it is does not.

## Things people ask

**Why can't I find the customer I just typed on New RFQ?** A new customer typed there is created only when you also give a contact email. Without an email the RFQ is held and you pick or add the customer afterward. Add it here first.

**What happens when mail comes from a company we don't know?** Spot makes the customer from the mail by itself, so you do not have to add it here first. In the RFQ pane, on the step **Check the request**, you see **Customer name: {name}** with **Confirm** and **Edit** beside it, and under it where the name came from (for example taken from the email address) (or taken from the sender's name, or read from the mail). Partner requests can go ahead, but a quotation cannot be drafted until you press **Confirm** (or **Edit** and type the name). The customer then shows in this list with its first contact. You only need this screen first when you want to pick a customer by hand (**Pick the customer**), or to add a contact with a **Phone** number so that a WhatsApp chat from that number is recognised (see "WhatsApp customer chat").

**Who gets a new RFQ when the customer has an account owner?** The account owner, unless the mail names a coordinator or arrived in a coordinator's own mailbox. Order: named in the mail, the mailbox it arrived in, the account owner, then the Owner's assignment rules.

**Can I change a contact's email?** Not here. You can add a contact; editing or removing one is not available.

**What does "Language to write in" do?** It is the language Spot writes drafts to this customer in.

**Why does my search find a customer by a person's name?** Search covers contact names and emails too.

**What does "Possible duplicate of ..." under a name mean?** Spot noticed another customer with nearly the same name (for example "ABC Trading" and "ABC Trading LLC"), or contacts at the same company domain, and marks it for you to judge. Nothing is merged or changed. Press **Not a duplicate** when they are two different companies: the answer is recorded and the pair is not marked again.

## Related screens

New RFQ, The RFQ pane, Policy, Team.

<!-- verified against: apps/web/app/(app)/customers/page.tsx, customers/[id]/page.tsx, components/features/customers/CustomersView.tsx, CustomerView.tsx; apps/api/src/modules/customers/customers.controller.ts; packages/intake/src/service/assignment.ts -->
