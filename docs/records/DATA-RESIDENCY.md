---
type: record
status: current
summary: "Decision D-08 (where customer documents may be processed by a model): the options, where processing happens, what a customer can be told, and what in-country processing needs. Each fact marked verified or unverified."
known-issues:
  - "Whether Claude Haiku 5.5 (MARSA's default model) is served on each Vertex endpoint is unverified; check Model Garden for each model before choosing."
  - "Structured output (the output_config JSON schema MARSA uses) on Vertex is unverified; the Vertex provider has not made a live call."
tags: [marsa/decisions, marsa/security]
---
# Data residency for model processing (D-08)

Written 20 Nov 2026. **Verified** = read from the source named, on that date. **Unverified** = from memory, an old page, or conflicting sources: check before telling a customer.

## What is decided today

- Real customer documents and mail are **never sent to a model** ([[docs/reference/DECISIONS]] D-08, D-33). Only local OCR runs on them. Synthetic documents are sent freely.
- The direct Anthropic API is the default. A **Vertex AI provider exists, switched off**: set `LLM_PROVIDER=vertex` (see `packages/platform/src/llm/vertex.ts`). Nothing in MARSA changes the default until you decide ([[docs/END-CHECKLIST]], section "Decide before the first pilot").
- The recorded cassettes are keyed by MARSA's model name, not by provider, so tests and recordings are the same on either.

## The options

| Option | Where processing happens | What you can tell a customer | Status of the facts |
|---|---|---|---|
| **A. Direct Anthropic API** (today) | Anthropic's infrastructure. Which countries is **unverified**: ask Anthropic for the data-processing terms and whether a geography can be pinned for your account | "Documents are processed by Anthropic under a commercial agreement." Nothing about country until the terms are read | Unverified |
| **B. Vertex AI, `global` endpoint** (`VERTEX_ENDPOINT=global`) | Google routes each request to any region with capacity. Google says it does **not** guarantee a location | Same as A: no location promise. Contract is with Google Cloud | Verified (Google and Anthropic docs, 20 Nov 2026) |
| **C. Vertex AI, multi-region `eu` or `us`** (`VERTEX_ENDPOINT=eu`) | Any region inside the EU (or the US) | "Processed inside the European Union." Not in Qatar or the GCC | Verified (Anthropic's Vertex page; Google's multi-region announcement). Whether the announcement's "preview" has become general availability: sources conflict |
| **D. Vertex AI, one region** (`VERTEX_ENDPOINT=europe-west1`, `us-east5`, ...) | The named region only | "Processed in Belgium" (europe-west1), and so on | Verified that regional endpoints exist and keep processing in the region. Per Google's docs, regional endpoints serve Sonnet 4.6 **and earlier** models only: newer models need global or multi-region |
| **E. Vertex AI in `me-central1` (Doha)** | Doha | "Processed in Qatar" | **Unverified and probably not available for the models MARSA uses.** Google's location table lists Doha but its cells could not be read, and the Sonnet 4.6 model card lists us-east5, europe-west1, asia-southeast1 and global only. Check Model Garden |
| **F. A self-hosted model in `me-central1`** | Your own project in Doha; nothing leaves it | "Processed in Qatar, on infrastructure only we operate" | Not built. See below |

Pricing on Vertex (verified, Anthropic's Vertex page): multi-region and regional endpoints cost about 10% more than global. An older Google post said they were the same: treat the newer page as current. Provisioned throughput needs a regional endpoint.

## What the Vertex provider does and does not do

Verified in the SDK source (`@anthropic-ai/vertex-sdk` 1.1.3): `global` uses `aiplatform.googleapis.com`; `us` and `eu` use `aiplatform.us.rep.googleapis.com` and `aiplatform.eu.rep.googleapis.com`; any other value is a region `<region>-aiplatform.googleapis.com`. The SDK rewrites the messages call (including the `beta` path MARSA uses) into Vertex's `rawPredict` call and drops the `beta` marker. Tested without any network: configuration, endpoints, model-name mapping (`packages/platform/test/vertex.unit.test.ts`).

Not verified: a live call. Whether Vertex accepts the JSON-schema structured output MARSA asks for (`output_config`), and Vertex's model ids for Haiku 5.5 and Sonnet 5.5 (set `VERTEX_MODEL_MAP` once known). The provider needs a Google project, Vertex access to the Claude models enabled in Model Garden, and Application Default Credentials. **First live test, before any customer data:** synthetic documents only, one extraction, compare with the recorded Anthropic answer.

## What a customer who needs in-country processing would require

Only option F meets "inside Qatar". In outline (a project, not a switch):

1. An open-weights or licensed model that can read the documents well enough, tested on the same accuracy gate ([[docs/EVAL_REPORT]], [[docs/records/PARITY-EVAL]]). Not Claude: Anthropic's models are not available to self-host (unverified; ask Anthropic).
2. GPU capacity in `me-central1` (availability and quota: unverified) behind a private endpoint, no public address, in the customer's or MARSA's own project.
3. A provider behind the same `LlmProvider` port (the Vertex provider shows the shape), measured on the gate before use, with the OCR already local.
4. A written statement of the accuracy difference: a smaller self-hosted model will probably read worse on scans and Arabic (unverified; measure).

Until then, an in-country customer gets the **local-OCR-only** mode that exists today: documents are read by the local OCR, fields are typed or confirmed by a person, and no model sees the document.

## Sources (20 Nov 2026)

- Claude on Vertex AI, Anthropic docs: https://platform.claude.com/docs/en/build-with-claude/claude-on-vertex-ai
- Multi-region endpoints for Claude on Vertex AI, Google Cloud blog: https://cloud.google.com/blog/products/ai-machine-learning/multi-region-endpoints-for-claude-available-on-vertex-ai
- Global endpoint for Claude on Vertex AI, Google Cloud blog: https://cloud.google.com/blog/products/ai-machine-learning/global-endpoint-for-claude-models-generally-available-on-vertex-ai
- Vertex AI locations: https://docs.cloud.google.com/vertex-ai/docs/general/locations
- Claude Sonnet 4.6 on Google Cloud (model card): https://docs.cloud.google.com/vertex-ai/generative-ai/docs/partner-models/claude/sonnet-4-6
