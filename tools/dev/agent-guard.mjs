#!/usr/bin/env node
// PreToolUse hook for project subagents (.claude/agents/*.md frontmatter): reads the hook JSON on stdin; exit 2 blocks the tool call, exit 0 allows.
// The CLI is UNCONDITIONAL (no "run only if main module" test, which fails when the script is reached through a symlink or a path with a space and would then exit 0 = allow).
// It FAILS CLOSED: bad input, an unknown agent name, a failed import or any error blocks the call. The agent files also wrap the command in `|| exit 2`, so a missing node, a missing script or an unset $CLAUDE_PROJECT_DIR blocks too.
//   node tools/dev/agent-guard.mjs blind-set-writer | review-agent | guide-tester     (the rules are in agent-guard-lib.mjs)
import fs from 'node:fs';

try {
  const { decide } = await import('./agent-guard-lib.mjs');
  const agent = process.argv[2] ?? '';
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const project = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const d = decide(agent, input, project);
  if (!d.allow) { console.error(`agent-guard (${agent}): ${d.reason}`); process.exit(2); }
  process.exit(0);
} catch (e) { console.error(`agent-guard: ${e instanceof Error ? e.message : e} (blocked: fails closed)`); process.exit(2); }
