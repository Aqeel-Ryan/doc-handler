---
screen: Alerts
path: /alerts
who: Owner and coordinators. Everyone sees only their own alerts.
updated: 2026-12-13
---

# Alerts

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

Spot writes an alert when something needs you: a new RFQ for you, mail on one of your RFQs, a partner answering, a draft waiting for review, and so on. The bell at the top of the left menu shows how many you have not read. The Alerts page lists them, newest first.

## What you can do here

1. **See how many are unread.** The bell shows a number when there are unread alerts. It checks again every minute and whenever you come back to the window.
2. **Read your alerts.** Open the bell. That is the read: nothing else to press. The page lists the alerts you have not seen yet; the next time you open it they are gone and only newer ones show. Each alert has an icon, a name for its kind (New RFQ for you, RFQ nobody has taken, New mail on your RFQ, A partner answered, Needs a person to read, Draft ready to review, Partner has not answered, Sanctions, Mail still waiting for a person, A colleague replied, Your weekly LCL list is ready, Your access period is ending), a line of text with the RFQ reference, and the time.
3. **Open the RFQ.** An alert about an RFQ has **Open the RFQ**. 
4. **See older alerts.** The page shows the newest 30 unread. Press **Show older alerts** for more.

**Sanctions (the named reviewers only).** A possible match waiting for review, and a confirmed match, are told to the people the Owner named as sanctions reviewers. The Owner gets no sanctions alert.

**A colleague replied.** When the reply to a question you asked a colleague (see the guide "The RFQ pane") arrives on its mail thread, you get one alert, "A colleague replied" with the line "{reference}: a colleague replied. Enter the answer on the RFQ." Open the RFQ and enter the answer under **Ask a colleague** in the RFQ pane. Spot does not read the colleague's mail.

**Your weekly LCL list is ready.** When Spot has prepared your weekly list (see the guide "My weekly LCL list"), you get one alert, "Your weekly LCL list for {date} is ready. Open it as a draft in your mailbox." Its button **Open my weekly list** opens the page My weekly LCL list. It is not about an RFQ, so it has no **Open the RFQ** button.

**Your access period is ending.** For the Owner and the Admin only: 14 days, 7 days and 1 day before the company's access end date, one alert says when access ends and that afterwards people can still look at their RFQs and export their data for 30 days (see the guide "The operator console"). It is about the company, not an RFQ, so it has no **Open the RFQ** button.

**A mail that could not be read.** When Spot could not read a mail at all (reading it failed), one plain alert goes to the mailbox's person (for the common mailbox, every coordinator). It names no sender or subject. The button on the alert opens the Inbox with the chip **RFQ mail** on. A mail that only looks like a request raises no alert: it is a small mark in the Inbox list.

## What Spot never does here

An alert holds a reference and a short line. It never holds a document, a customer's name or an address. Nothing is sent from this screen.

## Things people ask

**Do I see my colleagues' alerts?** No. You see only your own, and the Owner sees only the Owner's.

**An alert's link says the RFQ cannot be found.** The alert is yours but the RFQ is no longer one you can see (for example it was passed on and you may now only read it, or its person left and it is unassigned). The text of the alert stays; the link answers "not found" as usual.

**There is nothing here.** "Nothing new. When something needs you, it shows up here." Alerts appear as mail arrives and as RFQs are assigned.

**Are the alert lines in Arabic?** The kind and the usual sentences are shown in Arabic. A line the app does not know how to translate (a sanctions line with extra words, for example) is shown as it was written, in English.

## Related screens

Inbox, The RFQ pane, The RFQ page, Possible RFQ, The operator console.

<!-- verified against: packages/intake/src/service/colleague.ts, packages/outcome/src/service/lcl-digest.ts, apps/api/src/modules/alerts/alerts.controller.ts, apps/web/app/(app)/alerts/page.tsx, components/features/alerts/AlertsView.tsx, components/layout/AlertBell.tsx, lib/alerts.ts -->
