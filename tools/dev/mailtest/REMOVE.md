---
type: guide
status: current
summary: "How to remove the local mail test module: folder, package.json lines, Docker volumes."
aliases: ["Remove mail test"]
tags: [marsa/tools, marsa/mail]
---
# Removing the mail test module

1. Delete the folder `tools/dev/mailtest/`.
2. Delete the `mailtest:*` lines from the root `package.json` (`mailtest:up`, `down`, `status`, `reset`, `credentials`, `dev`, `send`, `seed`, `recreate-mailbox`, `check`).

Nothing else. The module changes nothing in `apps/`, `packages/`, the main `docker-compose.yml`, `.env` or `.env.example`.

Or revert the commit "Add removable local mail test module" (`git revert <hash>`). It also contains the [[docs/archive/BUILD-PROGRESS]] entry, which the revert removes as well.

Optional clean-up of Docker leftovers (the module's containers and data). Run this **before** step 1:

    docker compose -p marsa-mailtest -f tools/dev/mailtest/docker-compose.mailtest.yml down -v

`-v` deletes the test mail and accounts. The generated certificates and passwords live in `tools/dev/mailtest/.generated/` and go with the folder.
