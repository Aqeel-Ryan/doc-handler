// Checks that the project agents in .claude/agents/*.md carry the restrictions the working rules (W3, blind sets) depend on.
//   pnpm exec tsx tools/dev/check-agent-permissions.ts        prints the problems (none = exit 0)
// The unit test tools/dev/agent-permissions.unit.test.ts runs this, and also feeds real hook inputs to tools/dev/agent-guard.mjs and asserts the refusals (no model call).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '../..');
export interface Agent { name: string; tools: string[]; disallowed: string[]; hooks: Array<{ matcher: string; command: string }>; raw: Record<string, string> }

const list = (v: string | undefined): string[] => (v ?? '').replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
/** The frontmatter of an agent file (the fields this check needs; the hooks block is the one nested structure used). */
export function parseAgent(file: string): Agent {
  const text = fs.readFileSync(file, 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) throw new Error(`${file}: no frontmatter`);
  const raw: Record<string, string> = {};
  const hooks: Agent['hooks'] = [];
  let matcher = '';
  for (const line of m[1]!.split('\n')) {
    const mm = /^\s+- matcher:\s*"(.*)"\s*$/.exec(line); if (mm) { matcher = mm[1]!; continue; }
    const cm = /^\s+command:\s*"(.*)"\s*$/.exec(line); if (cm) { hooks.push({ matcher, command: cm[1]!.replace(/\\"/g, '"') }); continue; }
    const kv = /^([A-Za-z]+):\s*(.*)$/.exec(line); if (kv) raw[kv[1]!] = kv[2]!;
  }
  return { name: raw.name ?? '', tools: list(raw.tools), disallowed: list(raw.disallowedTools), hooks, raw };
}

export function problems(dir = path.join(root, '.claude/agents')): string[] {
  const out: string[] = [];
  const get = (n: string): Agent | null => { const f = path.join(dir, `${n}.md`); return fs.existsSync(f) ? parseAgent(f) : null; };
  const guardOk = (a: Agent, who: string) => {
    // the hook must run the guard for this agent and turn ANY failure of the command (node or script missing, syntax error, unset $CLAUDE_PROJECT_DIR) into exit 2
    const h = a.hooks.find((x) => x.command.includes('tools/dev/agent-guard.mjs"') && new RegExp(`agent-guard\\.mjs" ${who} \\|\\| exit 2$`).test(x.command.trim()));
    if (!h) { out.push(`${a.name}: no PreToolUse hook of the form: node ".../tools/dev/agent-guard.mjs" ${who} || exit 2`); return; }
    for (const t of a.tools) if (!new RegExp(`\\b${t}\\b`).test(h.matcher)) out.push(`${a.name}: the hook matcher "${h.matcher}" does not cover the tool ${t}`);
  };
  const review = get('review-agent');
  if (!review) out.push('review-agent.md is missing');
  else {
    for (const bad of ['Edit', 'Write', 'NotebookEdit', 'Bash']) { if (review.tools.includes(bad)) out.push(`review-agent: tools lists ${bad}`); if (!review.disallowed.includes(bad)) out.push(`review-agent: disallowedTools does not list ${bad}`); }
    if (!review.tools.length) out.push('review-agent: tools must be an explicit allowlist (not inherited)');
    guardOk(review, 'review-agent');
  }
  const blind = get('blind-set-writer');
  if (!blind) out.push('blind-set-writer.md is missing');
  else {
    if (!blind.tools.length) out.push('blind-set-writer: tools must be an explicit allowlist');
    for (const bad of ['Bash', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Agent']) { if (blind.tools.includes(bad)) out.push(`blind-set-writer: tools lists ${bad}`); }
    for (const must of ['Bash', 'Edit', 'NotebookEdit']) if (!blind.disallowed.includes(must)) out.push(`blind-set-writer: disallowedTools does not list ${must}`);
    guardOk(blind, 'blind-set-writer');
    if (blind.hooks.some((h) => !fs.existsSync(path.join(root, 'tools/dev/agent-guard.mjs')) && h.command.includes('agent-guard'))) out.push('agent-guard.mjs is missing');
  }
  const tester = get('guide-tester');
  if (!tester) out.push('guide-tester.md is missing');
  else {
    if (tester.tools.join(',') !== 'Read,Glob,Bash') out.push(`guide-tester: tools must be exactly Read, Glob, Bash (found: ${tester.tools.join(', ') || 'none'})`);
    for (const must of ['Write', 'Edit', 'NotebookEdit', 'Grep', 'WebFetch', 'WebSearch', 'Agent']) if (!tester.disallowed.includes(must)) out.push(`guide-tester: disallowedTools does not list ${must}`);
    guardOk(tester, 'guide-tester');
  }
  return out;
}

// main module, also when reached through a symlink or a path with a space
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const p = problems();
  if (p.length) { console.error(`agent permissions: ${p.length} problem(s)\n  ${p.join('\n  ')}`); process.exit(1); }
  console.log('agent permissions: ok');
}
