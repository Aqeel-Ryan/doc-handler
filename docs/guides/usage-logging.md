---
type: guide
status: current
summary: "Every model call is recorded (company, task, model, tokens, cost) by the LLM port itself: a call with no usage sink installed is refused, and a test fails if any code reaches the SDK outside the port."
known-issues:
  - "Cost uses the built-in Haiku 5.5 and Sonnet 5.5 prices (docs/guides/model-routing.md, D-54) or the LLM_PRICES override; a model with no price has cost null."
  - "A call made with no company in context (an eval, a script, the local Telegram poller) is recorded in MARSA_USAGE_LOG, not in llm_usage."
  - "Task names are the operation names the port already uses (classify, structure <type>, vision <type>, generate <purpose>, the JSON task names). Per-company cost is on the operator screen Model cost (docs/guides/model-routing.md)."
---
# Usage logging

`packages/platform/src/llm/usage.ts`. Every Anthropic or Vertex client is built by `anthropicClient` and its `fetch` is wrapped by `usageFetch`: a request to a model is refused (`UsageSinkMissing`) unless a sink is installed, and each answer is recorded before the caller sees it: company (from `runWithUsage`, set per API request, per worker job and per mailbox hook), task (`tracked`), model (the answer's own), tokens, cost, status. The API and worker install the database sink at start-up (`installUsageSink`, table `llm_usage`, one company's rows visible to that company only, migration 0091); scripts install the file sink. A sink that fails fails the call. `apps/api/test/llm-usage.unit.test.ts` fails if any file outside `packages/platform/src/llm` imports an Anthropic SDK, builds a client, or calls `messages.create`.
