# Guide test protocol: the blind end-to-end run (round 5.4)

The owner's order: a fresh agent that has seen no code, given only the user guides, works ten jobs through the screens against the fake mail and WhatsApp. For each job: done or stuck, where, clicks, and which guide sentence misled it. Fix what is a product or guide fault and say what was left. This file is how the main session runs it. The tooling:

| What | File |
| --- | --- |
| The driver (one persistent browser, its own e2e stack, the world commands, the record, verify) | `tools/dev/gui-driver.ts` (commands list: `tools/dev/gui-driver-commands.ts`) |
| The stack's seed (a small company: Sara, Omar, Mina, the Owner, the Admin; Al Noor Trading; three partners; four Possible RFQ marks) | `e2e/guide-seed.ts` (run by `e2e/run.ts` through `E2E_SEED`) |
| The tester's file box (synthetic files) | `tools/dev/guide-tester-files/` (made by `tools/dev/guide-files-make.ts`) |
| The tester agent | `.claude/agents/guide-tester.md` (tools Read, Glob, Bash; hook `agent-guard.mjs guide-tester`) |
| The guard's rules | `tools/dev/agent-guard-lib.mjs` (`decideGuide`, `decideGuideBash`, `parseSimpleCommand`); tests in `tools/dev/agent-permissions.unit.test.ts` |
| The ten briefs | `docs/records/guide-tests/job-01.md` to `job-10.md` |
| The per-job records (for the main session only) | `/private/tmp/claude-501/s/032577127290/scratchpad/guide-runs/<job>.json` (`GUIDE_RUNS_DIR` changes the folder) |

## The tester's walls (hook, not text)

The guard (`node tools/dev/agent-guard.mjs guide-tester`, before every tool call of the agent, fails closed):

- Tools: Read, Glob, Bash only. Grep, Write, Edit, NotebookEdit, the web tools and sub-agents are refused.
- Read and Glob: only inside `docs/guides/` and `tools/dev/guide-tester-files/` (links are resolved first; `..`, absolute paths elsewhere, `.env` and keys are refused; Glob needs an explicit path). So `apps/`, `docs/DECISIONS.md`, `docs/records/` (the briefs and this file) and `tools/dev/gui-driver.ts` are unreadable.
- Bash: the command is PARSED, not matched. It must be exactly `pnpm exec tsx tools/dev/gui-driver.ts <command> <arguments>` where the arguments are plain words, "double quoted" strings (`\n` allowed inside quotes) or 'single quoted' strings. Refused: `;`, `&`, `&&`, `|`, `<`, `>`, parentheses, braces, globs, `$`, backticks, `!`, `#`, `~`, any other backslash, a newline, an unclosed quote, a first word other than `pnpm`, an environment assignment, another program or script, `..` in an argument, a file path, an option other than `--to=` and `--name=`, an argument starting with `=`, background runs and a switched-off sandbox.
- The driver commands allowed: `open look click type choose press upload clicks reset-clicks shot as world` and, under `world`, `mail-in partner-reply customer-reply colleague-answer whatsapp-in whatsapp-phone whatsapp-tap files`. Refused to the tester: `serve job verify record status stop` and `world state` (they are the main session's).
- A unit test checks the guard lists the same commands as the driver, and that every command in the briefs' part 1 passes the guard.
- Stated limits: the hook is skipped when hooks are switched off (`disableAllHooks`, `allowManagedHooksOnly`) or the folder is not trusted (check `tools/dev/check-agent-permissions.ts`); the main session could paste forbidden text into the prompt (paste part 1 of a brief only); the agent shares the machine's network, but its Bash cannot run anything but the driver.

## What the tester is shown

`look` prints the accessibility tree as text (headings, buttons, links, boxes with their labels and values, table rows, messages), the current address with every id masked, and nothing else: no HTML, no ids, no test ids, no data-attributes, no class names, no links' targets. Every failure is one plain sentence (the full error goes only to the record). The pressed buttons are named by their visible words; an ambiguous name is answered with the candidates (role, name, the text around it) and a number to add. A dialog is confirmed with OK and said so; a new window (a PDF preview) is closed and said so; a download is named. No screenshots (`shot` says so).

## Running a job

One job at a time (one browser). Each job uses its own subject token `[job-NN]` so `verify` finds its RFQ.

1. The infrastructure is up (`pnpm infra:up`: Postgres 5442, Redis 6389, S3 4576) and `apps/web/.next` holds a current build (`pnpm --filter @spot/web build`; the driver reuses it, `GUIDE_BUILD=1` builds). Nothing else may hold the ports. Start the driver (foreground process; run it in the background of the main session):

   `E2E_API_PORT=4340 E2E_WEB_PORT=3340 E2E_DB=spot_e2e_g54 E2E_REDIS_DB=12 pnpm exec tsx tools/dev/gui-driver.ts serve`

   About 90 seconds to "GUI DRIVER UP". It starts the stack from `e2e/run.ts` (held up; its own process record and logs under the runs folder, so another e2e run side by side is not swept), the guide seed, connects the WhatsApp customer line as the Admin does and starts one Chrome. The control port is the API port + 9 (4349). The seed's passwords are in each brief.
2. Start the job (main session, not the agent): `pnpm exec tsx tools/dev/gui-driver.ts job job-NN`. This gives a fresh browser (nobody signed in), the click count 0 and a new record file.
3. Launch the tester: Agent tool, `subagent_type: guide-tester`, prompt = part 1 of `docs/records/guide-tests/job-NN.md` (everything above "Part 2"), nothing more. The agent's fixed report form is in its file.
4. When it reports: `pnpm exec tsx tools/dev/gui-driver.ts verify job-NN` (the observable end state in the world: database, the fake door's outbox, the Meta stand-in). `world state rfq <reference or [job-NN]>` prints everything the world holds for an RFQ (lanes, quotations, partner prices, outcome, booking, timeline, mails sent); `world state outbox` lists every mail the fake door sent.
5. Record in the round's report, per job: done or stuck (the agent's word AND the verify's: a mismatch is itself a finding), where, the clicks (the agent's, the driver's `clicks` in the record, and the page-side count `pageClicks` kept beside each click for cross-checking), the guide sentence that misled it (quote), what the screen said that it did not understand. The record file holds every command and its result with times.
6. Triage each finding as a product fault, a guide fault, or a stack artefact (the e2e stack's fake readers, the fake mailbox, the seed). Fix the first two inside the order, log the rest in `docs/records/REVIEW-LATER.md`, and say what was left.
7. When all ten are done: `pnpm exec tsx tools/dev/gui-driver.ts stop` (closes the browser, stops the stack, DROPS the scratch database). Check `lsof -nP -iTCP:4340 -iTCP:3340 -sTCP:LISTEN` is empty.

For a clean slate between jobs, restart the driver (the database and the fake mailbox are rebuilt); otherwise earlier jobs' RFQs stay in the lists (they are real RFQs of other jobs and the tester may meet them).

## The click count (W8)

The driver counts every press, tick, choice, list choice and attached file the tester makes (and a Space or Enter pressed on a focused button, link or tick box). It does not count `open` (navigation by URL), typing, `look`, or sign-in. The list shows the page each click was on. The brief says where to `reset-clicks`, so the count is on the basis of `e2e/specs/click-count.spec.ts`: from the RFQ opened to the quotation's Send, claim included (the claim press is counted until it is truly gone; "Looks right" claims, so a separate Claim press is a finding). The tester opens an RFQ by pressing its mail row, which the reset leaves out. The in-page listener of that spec is also installed, so each record entry holds `pageClicks` to cross-check (the page-side list counts from the browser session's start and is not reset by `reset-clicks`; each click in the record carries the page's own name for it as `inPage`).

## What the driver cannot do (known limits)

- No screenshots, no layout, colour or focus checks: it reads the accessibility tree, so what only shows visually (an icon, a colour) is not seen; a control without an accessible name cannot be found by words.
- Attachments: a mail arriving with a file reaches the real intake with the file, but the fake mailbox holds no attachment for the mail list (its rows show no paper-clip), and a partner's scan is read by the stack's canned reader (USD 1,150, 24 days: the sample image says the same), not by a model. A real model's reading of an image is outside this run.
- The mail list is the fake provider's: it holds its own old mails (a Possible RFQ trap set, bulletins, Arabic mails) besides the jobs' mails. The partner requests and quotations leave through the fake door and are never delivered; `world partner-reply` and `customer-reply` answer the LAST mail sent to that address, inside its thread.
- WhatsApp: the customer line is connected by the driver (the Admin's screens are not part of the run); templates, 24-hour window and the quotation's PDF and buttons are the real code against the Meta stand-in; the tester cannot see the phone except through `world whatsapp-phone`. The guides barely mention WhatsApp, so expect job 9 to be stuck or lost on the guide side first.
- The ask-once questions (footer, routing, language, "Passed on by me") are NOT pre-answered as the browser suite does: the tester meets them as a new user would, so the clicks can exceed the click-count spec's by those answers. Say so when comparing.
- Only English. One signed-in person at a time (`as` replaces the session). Two-step sign-in is waived by the stack. The stack's rate limits are scaled up.
- A command that waits on something slow (a worker poll, the 60-second check) may answer "did not respond in time": the tester can look again.
- The driver does not call a model. No `.env` is read; the stack runs on the e2e test keys of `e2e/run.ts`.

## Cleanup

`stop` drops `spot_e2e_g54` and stops the stack. The runs folder keeps the records (`.stack.log`, `.stack-logs/` and `.stack-state.json` are the stack's own and can be removed).
