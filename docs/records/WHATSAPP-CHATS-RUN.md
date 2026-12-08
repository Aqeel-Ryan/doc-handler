# WhatsApp chat recording run, 2026-12-08

The 20 synthetic English chats (fixtures/whatsapp-chats/chats.json) through readEnquiry as the customer line reads them (messages joined with a newline, no sender, no subject), date line 2026-12-08: the request evals/whatsapp.eval.ts replays.
Live calls: 17 answered, 0 refused/failed (cap 30, counting both); cost from the usage log USD 0.004168 (cap 0.05). Tokens: 1350 in, 5798 out.
Chats with no reading yet: 0. Scored units (enquiry or not, truth fields, names and phones hidden) in the chats read: 104/119. Names or phones that would reach the model: 2.

| chat | kind | reading | fields right | shown to the model (must be none) |
|---|---|---|---|---|
| wa01 | single | read | 8/8 | none |
| wa02 | fragments | read | 7/7 | none |
| wa03 | single | read | 5/6 | none |
| wa04 | single | read | 6/6 | none |
| wa05 | single | read | 6/6 | none |
| wa06 | fragments+shield | read | 6/7 | none |
| wa07 | single+shield | read | 6/6 | Khalid, Mansour |
| wa08 | not-rfq | rules (no model asked) | 1/1 | none |
| wa09 | not-rfq fragments | rules (no model asked) | 1/1 | none |
| wa10 | not-rfq shipping words | read | 1/1 | none |
| wa11 | single reefer | read | 6/6 | none |
| wa12 | single dangerous goods | read | 8/8 | none |
| wa13 | fragments with a correction | read | 4/6 | none |
| wa14 | single air | read | 7/7 | none |
| wa15 | fragments road part load | read | 6/6 | none |
| wa16 | single terse | read | 5/5 | none |
| wa17 | single EXW | rules (no model asked) | 0/9 | none |
| wa18 | single+shield phone | read | 5/5 | none |
| wa19 | not-rfq with a reference | read | 1/1 | none |
| wa20 | fragments | read | 8/8 | none |

## Misses
- **wa03** dest: expected "QADOH"
- **wa06** origin: expected "CNSGH"
- **wa07** SHOWN TO THE MODEL: "Khalid"
- **wa07** SHOWN TO THE MODEL: "Mansour"
- **wa13** origin: expected "CNSGH"
- **wa13** count: expected 2
- **wa17** enquiry: expected true
- **wa17** mode: expected "FCL"
- **wa17** origin: expected "INBOM"
- **wa17** dest: expected "QAHMD"
- **wa17** containerType: expected "20GP"
- **wa17** count: expected 1
- **wa17** kg: expected 15000
- **wa17** readyDate: expected "2027-01-03"
- **wa17** incoterm: expected "EXW"

## Refused or failed API calls
- none
