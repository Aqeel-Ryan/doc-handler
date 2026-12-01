---
type: guide
status: current
summary: "How a booking is made from an email, how the client is matched, what is missing, and how it is pushed (native, file, REST, CargoWise). Phase 4, first cut."
known-issues:
  - "Packing-list lines are read into a booking only when a packing list has been read on its shipment file; there is no screen button yet (POST /bookings/:id/packing-list exists)."
  - "CargoWise needs the customer's XML message template (docs/reference/EXTERNAL_DEPENDENCIES.md); without it the adapter refuses."
tags: [marsa/bookings]
---
# Bookings

## The flow

1. **Start.** From an Inbox item of kind *booking request* or *rate request* press **Start a booking**, or press **New booking** on `/bookings`. The booking and its shipment file are made together (native mode); references are `BK-26-00001`.
2. **Read.** The route, cargo, Incoterm and dates come from the mail by the same reader the Sales flow uses (rules, and the model when `LLM_MODE=live`). Shipper, consignee and notify party come from labelled lines (`Consignee: ...`, `المرسل إليه: ...`); CR and tax numbers and "460 cartons" from the text. A value that is not stated stays empty.
3. **Client.** The client is looked up in the client master: a CR or tax number that is the client's own settles it; a known address of that client settles it unless the mail names another company; anything else (a similar name, a mail domain) is a candidate and a person chooses, or creates the client from the details. Choosing remembers the sender's address, so the next mail matches by itself.
4. **What is missing.** Each gap is listed with whose answer it is. What the client owes becomes one drafted email (numbered questions); what a person owes (which client it is) is a task. **I sent it** moves the booking to *Waiting on client*; a reply that fills the gaps makes it *Ready to book*.
5. **Book.** Owner, Manager and Operations press **Book it**. That press is the approval, recorded against the exact content shown; if the booking changed meanwhile it is refused and must be read again.

## Where it goes

`/bookings/tms-settings` (Owner, Manager, Operations) chooses the adapter for the company:

| Adapter | What it does | Needs |
|---|---|---|
| `native` (default) | MARSA is the system of record: the booking is booked and its file is what the rest of MARSA works on | nothing |
| `file` | A JSON and a CSV of the booking are made for a TMS that imports files | nothing |
| `rest` | POSTs the booking as JSON to `url` with an `Idempotency-Key`; https and a public address only | `url`, and `secret_env` naming an environment variable |
| `cargowise` | POSTs the XML message in `template` to `url` with Basic authentication | `url`, `username_env`, `password_env`, and the customer's XML message (see [[docs/reference/EXTERNAL_DEPENDENCIES]]) |

Secrets are never stored in the database: a setting names an environment variable (`TMS_API_KEY`), and a value that looks like a secret is refused. Logs hide the headers. A push is tried three times with a short backoff on the one approval; if it still fails it is dead-lettered, the booking shows **Sync failed**, and a person presses **Retry** (a new approval). The same content is never pushed twice.

## Who sees a booking

A booking on a shipment file follows that file's scope (participants; coordinators through their managers). One with no file is for Owner, Manager, Operations and its assignee. Counts and lists go through the same rule.

## Related

[[docs/plans/PROGRESS]] (Phase 4), [[docs/guides/channels]], [[docs/reference/DECISIONS]].
