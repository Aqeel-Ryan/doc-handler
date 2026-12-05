# The browser-test runner (e2e/run.ts): ports, cleanup, and how it is tested

`pnpm test:browser` builds the web app, makes a fresh database (`spot_e2e`, or `E2E_DB`), seeds it, starts the API, the worker (with its test inbox), the web app and a second API and web for the first-sign-in spec, runs Playwright, and stops everything. The pipeline (`pnpm pipeline`) runs it as its last step.

## Ports

Defaults: API 4110, web 3110; the worker's test inbox at API+7 (4117); the first-sign-in stack at +30 (4140, 3140). Other ports: `E2E_API_PORT`, `E2E_WEB_PORT` (everything else follows).

At the very start (before the database is touched) the runner checks that every one of these ports is free. If one is not, it stops at once with a plain message that names the port and the process that holds it. It never stops a process it did not start; stop it yourself (`lsof -nP -iTCP:<port> -sTCP:LISTEN`), or choose other ports.

## It leaves nothing behind

- Every process it starts (build steps, servers, Playwright) has its own process group, so one signal reaches `pnpm`, the server under it, and Playwright's browsers.
- A normal end, a failing run, an exception, and SIGINT, SIGTERM and SIGHUP all stop every group (SIGTERM, a few seconds' grace, then SIGKILL).
- SIGKILL cannot be caught. A small watchdog process (started detached) watches the runner's pid and, when it is gone, stops the recorded groups the same way. It leaves when the runner has cleaned up.
- The record is `e2e/.run-state.json` (pid, group and start time of every child). If even the watchdog was killed, the next start stops only the recorded processes that are still alive with the same start time and the `E2E_*` environment they were started with.
- Killing only a wrapper (`pnpm`, `tsx`) does not kill the runner itself: stop the runner (SIGTERM is forwarded by both).

## Testing it

`bash tools/dev/test-e2e-cleanup.sh` (or with one case: `held`, `normal`, `SIGTERM`, `SIGKILL`) starts the runner on spare ports 4125/3125 (and 4155/3155, inbox 4132; not 4190, a port that `fetch` refuses), with its own database `spot_e2e_cleanup`, waits for the API, ends the runner, and asserts within 15 seconds that the ports are free and that no process of that run (an `E2E_FAKE_*` variable with the run's own ports in its environment) is left. `held` checks that a second runner on a held port stops at once and leaves the holder alone. It needs the Spot containers and an existing web build (`E2E_SKIP_BUILD=1` is set by the script). `E2E_HOLD_FOR_TEST=1` (stay up) or `=exit` (leave when the stack is up) are test hooks of the runner and are not for normal use.

## The fake mail provider (inbox specs)

With `E2E_FAKE_MAIL=1` (and never in production) the API's inbox routes read a seeded mailbox held in the API process's memory (`apps/api/src/modules/inbox/fake-inbox.ts`): Sara (manage tier), Omar (read tier) and the common mailbox, with a thread, attachments, a remote-image mail, an Arabic mail, a script-payload mail and a meeting invitation. `GET /__e2e/inbox/state` lists every mail's read state and every change asked of the provider (the read-once evidence); `POST /__e2e/inbox/reset` restores the seed; `POST /__e2e/inbox/down {"on":true}` makes the provider fail. Those routes exist only on this stack and answer 404 otherwise.
