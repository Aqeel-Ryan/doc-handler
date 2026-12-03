# The lost commit (3 Dec 2026): what is known

**What happened.** While committing Round 1 in seven groups, the fourth commit ("Access", object `c9f635b`) vanished: `git commit` for the fifth group failed with "could not parse HEAD / bad object HEAD", and `main` pointed at an object that no longer existed. No file was lost (the working tree was intact); `main` was moved back to the last good commit (`30d6510`) and commits 4 to 7 were redone.

**Evidence, no guesses**
- (a) Concurrent git processes. No agent ran git: the only `git` command in all agent transcripts is one `git status` by the web agent, which the harness denied. No other git process was running (checked with `ps`). Not ruled out: git's own detached background maintenance (below).
- (b) iCloud. `~/Documents` is a plain directory on this Mac; Finder's "Desktop & Documents in iCloud Drive" preferences are off (`FXICloudDriveDesktop` and `FXICloudDriveDocuments` both 0); `~/Library/Mobile Documents/com~apple~CloudDocs/` has no `Documents` or `Desktop` folder; no extended attributes on the folder. `.git` holds no file whose name ends in " 2". **The folder is not iCloud-synced.**
- (c) Reflog. Before I cleaned it, `.git/logs/HEAD` listed four commits, the fourth being `c9f635b`: the commit had been created and `HEAD` updated, so the object existed, and was gone afterwards. (I then ran `git reflog expire --expire=now --all` to clear the dangling entry: that removed the reflog as evidence. My mistake; the four hashes above were printed before.)
- Timing: all pack files of the repository (five packs, a multi-pack-index and two "cruft" packs with `.mtimes`) have the modification time 05:43:52, the same second as commits 1 to 3. Those structures are written only by git's maintenance (repack), never by `git commit`. The repository had no `gc.auto` or `maintenance` setting then (Apple Git 2.54.0 runs maintenance automatically, detached, after a commit).
- Reproduction attempts (14 scratch repositories, same sequence, with and without a concurrent `git status` loop): no commit was lost. They did show maintenance repacking within seconds of the commits, `fsck` errors that cleared once it finished, and `index.lock` collisions with a concurrent reader.

**Conclusion.** Not proven. The strongest explanation is a race between git's automatic background maintenance (repack, started by an earlier commit) and the next commit in my script; it fits the timing and nothing else in the evidence. It was not reproduced.

**Done about it.** `gc.auto = 0` and `maintenance.auto = false` in this repository's config; only the main session runs git, one command at a time; `git fsck` is clean; no remote exists (nothing is pushed anywhere); `pnpm backup` writes a verified bundle after every round.
