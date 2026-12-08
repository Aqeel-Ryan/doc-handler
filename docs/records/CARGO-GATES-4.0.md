# Cargo gates, round 4.0 (batch 4, the cargo part)

8 Dec 2026. The owner's order, verbatim: "For each of the 8 blind mails not treated as an enquiry, say which gate turned it away and whether a coordinator would call it an RFQ. Fix with general rules. If the sorter changes, run its pinned sets. The model is asked for cargo facts on every RFQ mail, also when the rules read the mail completely. Dangerous-goods and temperature flags follow the same rule as the others: shown when model and rules agree, to the person when they differ. Report the product-level figure again (it was 50 of 81)."

Set: `fixtures/cargo-blind/cargo-facts-blind-30.json` (30 synthetic English mails, written blind). Product path: `readEnquiry` with the replay reader, as `cargo-facts-product` (`evals/cargo.eval.ts`) scores it. No live model call was made; every figure below is a replay.

## 1. The 8 mails: which gate turned each away

"Gate" is the gate on the product path the eval measures (`readEnquiry`). In the running product the **sorter** (decision 32) comes first: its verdict is in its own column (sender unknown, common mailbox / sender a known customer), so the table also says what the sorter does with the mail. The sorter was **not changed** in this round.

| mail | what it says (short) | gate before 4.0 | the reason, in its words | sorter (unknown / known customer) | a coordinator would call it an RFQ? | after 4.0 |
|---|---|---|---|---|---|---|
| cb12 | IBC "containers" of acid, IMO class 8, Rotterdam to Santos, each 1.2 x 1.0 x 1.2 m | the rules' `looksLikeEnquiry` | "no shipping words, or automatic or bulk mail" (its only shipping noun was the plural "containers"; the list had only "container") | possible / rfq | **Yes.** A lane and dangerous cargo described to a forwarder: the only reason to write is to have it moved. No "quote", but nothing else is asked of us | read (G1, G2); 2/2 facts right |
| cb13 | "we need to move frozen beef from Buenos Aires to Rotterdam, each piece around 35kg" | the rules' `looksLikeEnquiry` | same ("move", "frozen", "piece" are not in its list) | rfq / rfq | **Yes.** An outright request to move cargo on a named lane | read (G2: "frozen"); 2/2 |
| cb17 | "FW: aerosol shipment. Hi, can you handle this?" and the shipper's UN1950 cartons | the model's `is_enquiry` (false) | "the model read it as not a request to move cargo" | rfq / rfq | **Yes.** A shipper's request passed on with "can you handle this?"; the lane is missing, so the coordinator asks for it | read (G3, with the check flag); 4/4 |
| cb18 | "crates for export, each crate is 120 cm long ... not stackable. Temperature is ambient" | the rules' `looksLikeEnquiry`; asked, the model says no too | "no shipping words, or automatic or bulk mail"; the model: not a request | ordinary / ordinary | **Probably yes, weakly.** Cargo "for export" with a full spec, but no destination and no ask: a coordinator would reply "to where?". It can also be the spec for a quote already under discussion | **still not read**: it passes the gate now (G2), the model says no and the mail has no ask, so the model's "no" stands (0/4) |
| cb21 | "the pallets are Class A quality ... flammable liquid, IMO class 3, UN1993 ... No stacking" | the model's `is_enquiry` (false) | "the model read it as not a request to move cargo" | ordinary / rfq | **No, not a new RFQ on its own.** "The pallets" points to a shipment already under discussion; no lane, no ask. It belongs on that RFQ (a person links it, or asks which shipment) | **still not read** (no ask: the model's "no" stands); 0/4 |
| cb24 | two battery types, UN 2794 class 8 and UN 3481 class 9, each pack 50 x 40 x 30 cm, "Please advise." | the rules' `looksLikeEnquiry` | "no shipping words, or automatic or bulk mail" | rfq / rfq | **Yes.** Dangerous cargo described and "please advise": the customer wants our offer; the lane is missing | read (G2); 4/4 |
| cb25 | "sending fuel samples, UN1203 class 3, in drums, each drum 200 kg. Keep below 30C. Need delivery by 15/05/2026" | the rules' `looksLikeEnquiry` | "no shipping words, or automatic or bulk mail" | ordinary / ordinary | **Yes.** A shipment to be moved, with a delivery date; the lane is missing | read (G2); 3/3 |
| cb28 | "samples classified IMO class 6.1, UN 2810 ... Stackable: NO. Transport chilled please." | the rules' `looksLikeEnquiry` | "no shipping words, or automatic or bulk mail" | ordinary / ordinary | **Yes.** "Transport chilled please": an outright request; the lane is missing | read (G2); 5/5 |

So: 6 were turned away by the rules' gate (cb12, cb13, cb18, cb24, cb25, cb28) and 2 by the model (cb17, cb21); cb18 is refused by the model too once it passes the gate. A coordinator would call 6 of the 8 an RFQ, cb18 probably (weakly), and cb21 not on its own.

**The sorter, for the record (not changed; a finding for the owner).** In the running product a mail reaches `readEnquiry` only when the sorter settles it as an RFQ (or a person presses "Make an RFQ from it"). With an unknown sender in the common mailbox the sorter settles 3 of the 8 (cb13, cb17, cb24), makes cb12 a Possible RFQ, and files cb18, cb21, cb25 and cb28 as ordinary mail (never read); a known customer's mail gets cb12 and cb21 settled too, but cb18, cb25 and cb28 stay ordinary (no ask the sorter knows, no shipping word, no route; cargo figures in the body alone do not count). The eval measures `readEnquiry` only, so the 71 below is not what an unknown sender's mail gets end to end. Proposal, listed and not built (W9): let the sorter count a stated cargo fact (G2) as a sign of a request in the body. It changes which mail the model reads (decision 32) and must be run against the four pinned sets first.

## 2. The general rules (and the mails that motivated each)

- **G1, the gate's nouns** (`KEYWORDS`, `packages/intake/src/read/enquiry-rules.ts`): the plural and plain nouns of moving cargo count like the singular: containers, shipments, quotes, quotations, enquiries, inquiries, cargo, consignment(s). The sorter's shipping words already had them. Motivated by **cb12** ("IBC containers"); cb12 passes by G2 as well.
- **G2, a stated cargo fact passes the gate** (`statesCargoFact` in `looksLikeEnquiry`): when the cargo-fact rules (`readCargoFacts`, decision 49) read at least one of the five facts (a piece's size or weight, stackable, a UN number or a dangerous-goods class or word, a temperature), the mail is worth reading closely even with no shipping word. A fact the rules are unsure of (negated) does not count. The exclusions still win (no-reply sender, newsletter and auto-reply words, offers and bills without an ask). Whether the mail IS a request stays with the model (`is_enquiry`) and, before it, the sorter. Motivated by **cb13, cb18, cb24, cb25, cb28** (and cb12).
- **G3, a request on its face is not turned away by the model's "no"** (`asksToMoveCargo` in `packages/intake/src/read/enquiry.ts`): a NEW mail (the subject is not a reply: "Re:", "AW:", "SV:", "Antw:", "رد:") that asks us outright to quote or to move the cargo ("please quote", "quote us for", "can you handle / ship / move / arrange / help", "we need to ship / move / send", "send us your rate", "your best rate") AND describes the shipment (a route the rules read, or a stated cargo fact, G2) is read as an enquiry although the model said no. It carries a flag for the person, `check_enquiry` ("The model did not read this mail as a request to move cargo, but it asks us ... check that it is one"), and confidence `unsure`. The bare nouns "quote", "enquiry" and "RFQ" are not an ask here ("your shipping enquiry about containers", "Your questions on RFQ-2026-0042"), and an ask with only "see the attached" stays the classifier's card as before. Motivated by **cb17** alone. It deliberately does not take cb21 (no ask) or cb18 (no ask).

No rule was written on a single mail's wording beyond these classes; the tests use other sentences of the same classes (`packages/intake/test/enquiry.unit.test.ts`).

## 3. The sorter's pinned sets

The sorter was not changed. `pnpm evals`: sorter-set-a 40/40, b 40/40, c 39/40, d 38/40 (limits 40/40/39/38): all at their limits. The enquiry eval stays 82/82.

## 4. The model on every RFQ mail

`readEnquiry` (`packages/intake/src/read/enquiry.ts`): after the gate, when a reader is given, the enquiry request (`askModel('enquiry', ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText(mail), ...)`) is made on **every** mail; before 4.0 it was skipped when the rules read the lane completely (`complete(rules)`). On such a mail:
- the lane stays the rules' own reading (`readBy: 'rules'`, no model value fills anything): the model's answer is used for the five cargo facts (`mergeCargoFacts`) and the two flags (`mergeCargoFlags`) only;
- the model's "not an enquiry" does not turn it away (the rules read it completely: as before 4.0);
- a failed call: the rules' read stands, `modelFailed: true`, and every cargo fact and both flags go to the person (one reading).

The request is the same text the recordings are keyed on, so the existing cassettes answer it. Decision 32 holds: `readEnquiry` is reached only for mail the sorter settled as an RFQ, or that a person chose to read.

**Recordings needed** (dry passes, `REPORT_ONLY=1`, no key, no call):
- `tools/scripts/record-cases.ts` (fixtures/mail-cases, 82 cases): **0 calls**. The script already asks the model about every case directly, complete or not, so the about 41 customer cases the rules read completely (now asked in the product flow) already have their cassettes; the mail-cases replay test passes with no missing cassette.
- `tools/scripts/record-cargo-blind.ts` (30 blind mails): **0 calls caused by 4.0** (the script asks for all 30; cb15, the one mail the rules read completely, and the six mails G1/G2 now let through all replay). The dry pass run at the end of this round shows **1 pending (cb25)**: its cassette key moved because of the name-shield work in progress in `packages/llm/src/shield` (another helper, same working tree; cb25 holds two local phone numbers), not because of this round. With the committed shield it replays.

In production this adds one enquiry call (Haiku) per RFQ mail the rules read completely: about USD 0.00025 each by the usage logs.

## 5. The dangerous-goods and temperature flags

`mergeCargoFlags` (`packages/intake/src/read/cargo-merge.ts`), called in `assemble`: the rules' flag (`enquiryFlags`) is one reading, the model's grounded dangerous-goods or temperature fact (`groundModelCargo`) the other.
- both read it: the flag is shown as before, and the RFQ's dangerous-goods or reefer mark (`rfq.dangerous_goods`, `rfq.reefer`) is set from it;
- only one read it, or the model was not asked, failed or gave no usable cargo part: NOT shown as a flag; a check flag `check_dangerous_goods` / `check_reefer` says which reading found it ("Only the rules found dangerous goods in this mail (“UN 1950”); the model's reading did not. Check it, and mark the RFQ as dangerous goods if it is: until then the partner requests do not say so.", or "Only the model found ... (UN 3480, class 9); the rules did not ..."), and the mark stays off until a person sets it. The text names the rules' matched word or the model's values, never the customer's sentence.

On the blind set (product path): 9 dangerous-goods and 10 reefer flags shown, **0 shown where the mail does not state it**; 3 dangerous-goods and 3 temperature checks for the person. Before 4.0 the rules alone showed 5 wrong flags on these mails (dangerous goods on cb06 "not hazardous - no dangerous goods", cb11 "No DG", cb29 "It is not DG"; reefer on cb29 "not temperature controlled" and cb30 "no reefer needed"): all five are now checks, not flags. cb19 ("between 36 and 46 F", which the rules' reefer pattern does not read) is now a check from the model's reading; before it had no flag at all.

## 6. The figures (replay, `pnpm evals`, no `--accept`)

| eval | before (3.3) | after 4.0 |
|---|---|---|
| **cargo-facts-product** (what the product shows) | 50/81 | **71/81**, 0 shown wrong (51 shown, 20 to a person); 0 mails read by the rules alone; not read: 2 (cb18, cb21, by the model) |
| cargo-facts-merged (the model's reading merged with the rules) | 77/81 | 77/81 |
| cargo-facts-blind (rules only) | 57/81 | 57/81 |
| enquiry | 82/82 | 82/82 |
| sorter A / B / C / D | 40 / 40 / 39 / 38 | same |

Where the 21 came from: G1 and G2 +16 (cb12 2, cb13 2, cb24 4, cb25 3, cb28 5), G3 +4 (cb17), the model on every mail +1 (cb15: its piece weight, which the rules miss, now goes to the person with the model's right reading). Still missed (10): cb18 and cb21 (8 facts, the model's "no"), cb20 stackable and cb26 temperature (the merge, unchanged).

The run at the end of the round, with the shield work of another helper in the tree, shows cargo-facts-product with **1 pending re-record (cb25)**: see section 4. The floor `PINNED_PRODUCT` stays 50: raising it is the main session's accept.

## 7. Tests

`packages/intake/test/enquiry.unit.test.ts` (G1; G2 with negatives and the exclusions; G3 with a reply, the bare nouns, a description without an ask, and an ask with only an attachment; the model asked on a complete mail, its lane ignored, the cargo fact agreed; a failed call on a complete mail; the flags rules-only and agreed), `packages/intake/test/cargo-merge.unit.test.ts` (`mergeCargoFlags`: agree, rules only, model only, no second reading, neither; the whole read sets the mark only when both agree).
