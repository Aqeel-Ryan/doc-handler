---
type: guide
status: current
summary: "The AI decision trail: one record per suggestion a model (or a rule standing in for one) made to a person, what it rested on, how sure it was, and what the person decided."
known-issues:
  - "Tariff code suggestions are made by the tariff match (a rule), not a model: their record says source 'rules' and carries no model id. The same table takes a model's suggestion when one is added."
  - "A value read by a model is recorded per field; a cached extraction (the same file read before) has no model call to link, so its records carry the model but no recording or usage id."
  - "The job page shows tariff codes, Arabic translations, document types, status readings and mail readings; the values read from documents are in the table and not listed on the page (there are dozens per document)."
aliases: ["AI trail"]
tags: [marsa/customs, marsa/ai]
---
# The AI decision trail

Table `ai_suggestion` (migration 0128), code in `packages/kernel/src/ai-trail.ts` (records and decisions) and `ai-trace.ts` (what a model call leaves behind).

| Kind | Made where | Decided where |
|---|---|---|
| `tariff_code` | saving a declaration's lines (the customer's instruction or history, else the tariff match's top three) | confirming the code: accepted, or overridden **with a reason (refused without one)** |
| `arabic_translation` | the translation of an invoice line (the model, recorded) | confirming the Arabic text: accepted as it stands, or edited |
| `document_classification` | the pipeline, for every document (the model when the title rules are unsure, else the rules) | a person setting the type: accepted if the same, else overridden |
| `extraction_value` | every value the model read from a document, with page, blocks and certainty | the reviewer confirming (accepted) or correcting (edited) the value |
| `status_reading` | a carrier's status mail read into a proposed port event | confirming the event (accepted) or dismissing it (overridden) |
| `reply_classification` | what a customer's mail or reply to a quotation was taken to mean | applied by the system (decided by `system:auto-apply`), or a person recording the outcome |

Each record keeps: the model id, the prompt version, references to what it read (ids, pages, blocks; never the content again), the answer, the certainty, the recording (cassette) the answer was replayed from, the `llm_usage` rows of the call, and then the decision, who, when and why. Nothing is deleted or changed after the suggestion; only the decision is added.

Shown: on the job page ("AI decision trail": "Suggested by a rule, confirmed by Sara"), at `GET /jobs/:id/ai-trail` (Core), and in the customer audit pack (the table, CSV and PDF).
