#!/usr/bin/env node
// Makes the commit set for copying this repo's work into another checkout (the doc-handler one). Nothing is committed, pushed or sent.
//   node tools/dev/push-set.mjs [<base commit>] [<out folder>]
// base defaults to 51a6cb6 (the commit the Phase 1 work started from); out defaults to ~/Desktop/marsa-push.
// Writes: commits.txt, changes.txt, copy-these.txt, delete-these.txt, patches/ (git format-patch), apply-to-checkout.sh.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const base = process.argv[2] ?? '51a6cb6';
const out = path.resolve((process.argv[3] ?? path.join(os.homedir(), 'Desktop/marsa-push')).replace(/^~/, os.homedir()));
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'patches'), { recursive: true });
const w = (f, s) => fs.writeFileSync(path.join(out, f), s);
w('commits.txt', git('log', '--format=%h %s', `${base}..HEAD`));
w('changes.txt', git('diff', '--name-status', `${base}..HEAD`));
const names = (filter) => git('diff', '--name-only', `--diff-filter=${filter}`, `${base}..HEAD`);
w('copy-these.txt', names('ACMR'));
w('delete-these.txt', names('D'));
git('format-patch', '-q', `${base}..HEAD`, '-o', path.join(out, 'patches'));
w('apply-to-checkout.sh', `#!/bin/bash
# Copies this work into another checkout. Nothing is committed or pushed.
#   bash apply-to-checkout.sh /path/to/other/checkout          (dry run)
#   bash apply-to-checkout.sh /path/to/other/checkout --do
set -euo pipefail
SRC=${JSON.stringify(root)}
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="\${1:?path to the other checkout}"
[ -d "$DEST/.git" ] || { echo "$DEST is not a git checkout"; exit 1; }
echo "copying $(wc -l < "$HERE/copy-these.txt") files, deleting $(wc -l < "$HERE/delete-these.txt")"
if [ "\${2:-}" != "--do" ]; then echo "(dry run: add --do)"; rsync -avn --files-from="$HERE/copy-these.txt" "$SRC/" "$DEST/" | tail -5; exit 0; fi
rsync -a --files-from="$HERE/copy-these.txt" "$SRC/" "$DEST/"
while read -r f; do rm -rf "$DEST/$f"; done < "$HERE/delete-these.txt"
echo "done. Review with: git -C \\"$DEST\\" status"
`);
fs.chmodSync(path.join(out, 'apply-to-checkout.sh'), 0o755);
console.log(`${git('rev-list', '--count', `${base}..HEAD`).trim()} commits since ${base}; ${fs.readFileSync(path.join(out, 'copy-these.txt'), 'utf8').split('\n').filter(Boolean).length} files to copy, ${fs.readFileSync(path.join(out, 'delete-these.txt'), 'utf8').split('\n').filter(Boolean).length} to delete.\nWritten to ${out}`);
