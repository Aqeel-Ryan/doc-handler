import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAgent, problems } from './check-agent-permissions.ts';

// The agents' restrictions are enforced by permissions and a hook, not by their instructions. This test (1) checks the agent files carry them, and (2) feeds the real hook script the calls an agent would make
// and asserts it refuses (exit 2) the forbidden ones. The hook is the one Claude Code runs before every tool call of the agent (docs: https://code.claude.com/docs/en/sub-agents "Hooks in frontmatter"). No model is called.
const root = path.resolve(import.meta.dirname, '../..');
const guard = path.join(root, 'tools/dev/agent-guard.mjs');
const hookCommand = (agent: string) => parseAgent(path.join(root, `.claude/agents/${agent}.md`)).hooks[0]!.command;
const run = (agent: string, tool_name: string, tool_input: Record<string, unknown>, project = root) =>
  spawnSync('node', [guard, agent], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: project }), env: { ...process.env, CLAUDE_PROJECT_DIR: project }, encoding: 'utf8' });

describe('agent files', () => {
  it('carry the restrictions (tools allowlist, disallowedTools, guard hook covering every tool)', () => { expect(problems()).toEqual([]); });
  it('the review agent has no tool that writes or runs commands; the blind-set writer has no Bash or Edit', () => {
    const r = parseAgent(path.join(root, '.claude/agents/review-agent.md'));
    expect(r.tools).toEqual(['Read', 'Grep', 'Glob']);
    const b = parseAgent(path.join(root, '.claude/agents/blind-set-writer.md'));
    expect(b.tools).toEqual(['Read', 'Grep', 'Glob', 'Write']);
  });
  it('a broken agent file is reported (the check can fail)', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'));
    fs.writeFileSync(path.join(d, 'blind-set-writer.md'), '---\nname: blind-set-writer\ntools: Read, Grep, Glob, Bash\n---\nx\n');
    fs.writeFileSync(path.join(d, 'review-agent.md'), '---\nname: review-agent\ntools: Read, Edit\n---\nx\n');
    expect(problems(d).length).toBeGreaterThanOrEqual(6);
  });
});

describe('blind-set writer: the hook refuses what it must not see', () => {
  const denied: Array<[string, string, Record<string, unknown>]> = [
    ['the rules module', 'Read', { file_path: path.join(root, 'packages/intake/src/sort/rules.ts') }],
    ['the rules module, relative', 'Read', { file_path: 'packages/intake/src/sort/sort.ts' }],
    ['the rules module through ..', 'Read', { file_path: 'docs/records/blind-brief/../../../packages/intake/src/sort/rules.ts' }],
    ['the rules module, other case (case-insensitive disk)', 'Read', { file_path: 'Packages/Intake/SRC/Sort/rules.ts' }],
    ['an earlier set', 'Read', { file_path: 'packages/intake/test/fixtures/sort-heldout/set-a.json' }],
    ['the harness', 'Read', { file_path: 'packages/intake/test/fixtures/sort-heldout-run.ts' }],
    ['the report script', 'Read', { file_path: 'tools/scripts/sort-heldout-report.ts' }],
    ['the pins', 'Read', { file_path: 'packages/intake/test/sort-heldout.unit.test.ts' }],
    ['a search over the whole repository (no path)', 'Grep', { pattern: 'RFQ' }],
    ['a search with a path above the allowed folders', 'Grep', { pattern: 'RFQ', path: 'packages/intake' }],
    ['a search that names the sorter', 'Grep', { pattern: 'x', path: 'packages/intake/src/sort' }],
    ['a glob with no path', 'Glob', { pattern: '**/set-*.json' }],
    ['a glob that climbs out', 'Glob', { pattern: '../../packages/**', path: 'docs/records/blind-brief' }],
    ['a glob for the earlier sets', 'Glob', { pattern: 'packages/intake/test/fixtures/sort-heldout/*.json', path: 'docs/records/blind-brief' }],
    ['a read of any other file', 'Read', { file_path: 'package.json' }],
    ['a read of the env file', 'Read', { file_path: '.env' }],
    ['a write outside the drafts folder', 'Write', { file_path: 'packages/intake/test/fixtures/sort-heldout/set-e.json', content: '[]' }],
    ['a write over the rules', 'Write', { file_path: 'packages/intake/src/sort/rules.ts', content: '' }],
    ['a shell command', 'Bash', { command: 'cat packages/intake/src/sort/rules.ts' }],
    ['an edit', 'Edit', { file_path: 'docs/records/blind-drafts/x.json', old_string: 'a', new_string: 'b' }],
  ];
  it.each(denied)('refuses %s', (_n, tool, input) => {
    const r = run('blind-set-writer', tool, input);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toMatch(/agent-guard/);
  });
  it('refuses a link inside the allowed folder that leads to the rules module', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'));
    fs.mkdirSync(path.join(d, 'docs/records/blind-brief'), { recursive: true });
    fs.mkdirSync(path.join(d, 'packages/intake/src/sort'), { recursive: true });
    fs.writeFileSync(path.join(d, 'packages/intake/src/sort/rules.ts'), 'x');
    fs.symlinkSync(path.join(d, 'packages/intake/src/sort/rules.ts'), path.join(d, 'docs/records/blind-brief/leak.md'));
    expect(run('blind-set-writer', 'Read', { file_path: 'docs/records/blind-brief/leak.md' }, d).status).toBe(2);
  });
  it('refuses on unreadable input and for an unknown agent (fails closed)', () => {
    expect(spawnSync('node', [guard, 'blind-set-writer'], { input: 'not json', encoding: 'utf8' }).status).toBe(2);
    expect(run('somebody-else', 'Read', { file_path: 'docs/DECISIONS.md' }).status).toBe(2);
  });
  it.each([
    ['the decisions', 'Read', { file_path: 'docs/DECISIONS.md' }],
    ['the brief', 'Read', { file_path: 'docs/records/blind-brief/BRIEF-TEMPLATE.md' }],
    ['a search in the brief folder', 'Grep', { pattern: 'mail', path: 'docs/records/blind-brief' }],
    ['a glob in the brief folder', 'Glob', { pattern: '*.md', path: 'docs/records/blind-brief' }],
    ['its own draft, written', 'Write', { file_path: 'docs/records/blind-drafts/set-e.json', content: '[{"note":"sort heldout words in content are data"}]' }],
  ])('allows %s', (_n, tool, input) => { const r = run('blind-set-writer', tool, input); expect(r.status, r.stderr).toBe(0); });
});

describe('review agent: read-only', () => {
  it.each([['Edit', { file_path: 'a.ts' }], ['Write', { file_path: 'a.ts', content: '' }], ['Bash', { command: 'ls' }], ['NotebookEdit', { notebook_path: 'a.ipynb' }], ['Read', { file_path: '.env' }], ['Grep', { pattern: 'x', path: '.env.local' }]] as const)('refuses %s', (tool, input) => {
    expect(run('review-agent', tool, { ...input }).status).toBe(2);
  });
  it.each([['Read', { file_path: 'docs/DECISIONS.md' }], ['Grep', { pattern: 'x', path: 'packages' }], ['Glob', { pattern: '**/*.ts' }]] as const)('allows %s', (tool, input) => { expect(run('review-agent', tool, { ...input }).status).toBe(0); });
});

// B1: the hook must refuse (exit 2) however it is reached. The real command string from the agent file is run through a shell.
describe('the hook command fails closed at the process boundary', () => {
  const copyGuard = (dir: string) => { fs.mkdirSync(path.join(dir, 'tools/dev'), { recursive: true }); for (const f of ['agent-guard.mjs', 'agent-guard-lib.mjs']) fs.copyFileSync(path.join(root, 'tools/dev', f), path.join(dir, 'tools/dev', f)); fs.mkdirSync(path.join(dir, 'docs'), { recursive: true }); fs.writeFileSync(path.join(dir, 'docs/DECISIONS.md'), 'x'); };
  const hook = (agent: string, project: string | undefined, input: unknown, cwd = os.tmpdir()) => spawnSync('sh', ['-c', hookCommand(agent)], { input: JSON.stringify(input), cwd, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...(project === undefined ? {} : { CLAUDE_PROJECT_DIR: project }) } });
  const forbidden = { tool_name: 'Read', tool_input: { file_path: 'packages/intake/src/sort/rules.ts' } };
  const allowed = { tool_name: 'Read', tool_input: { file_path: 'docs/DECISIONS.md' } };
  it('through a symlinked project directory: refuses the forbidden, allows the allowed (the CLI really ran)', () => {
    const real = fs.mkdtempSync(path.join(os.tmpdir(), 'real-')); copyGuard(real);
    const link = `${real}-link`; fs.symlinkSync(real, link);
    expect(hook('blind-set-writer', link, forbidden).status).toBe(2);
    expect(hook('blind-set-writer', link, allowed).status).toBe(0);
  });
  it('through a directory with a space in its name', () => {
    const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sp-')), 'my project dir'); copyGuard(d);
    expect(hook('blind-set-writer', d, forbidden).status).toBe(2);
    expect(hook('blind-set-writer', d, allowed).status).toBe(0);
    expect(hook('review-agent', d, { tool_name: 'Bash', tool_input: { command: 'ls' } }).status).toBe(2);
  });
  it('with the script missing, node missing from the path, or $CLAUDE_PROJECT_DIR unset: refused', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-'));
    for (const a of ['blind-set-writer', 'review-agent']) {
      expect(hook(a, empty, allowed).status, `${a} script missing`).toBe(2);
      expect(hook(a, undefined, allowed).status, `${a} project dir unset`).toBe(2);
    }
    const r = spawnSync('/bin/sh', ['-c', hookCommand('blind-set-writer')], { input: JSON.stringify(allowed), encoding: 'utf8', env: { PATH: '/nonexistent', CLAUDE_PROJECT_DIR: root } });
    expect(r.status, 'node missing').toBe(2);
  });
  it('a script with a syntax error is refused', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bad-')); fs.mkdirSync(path.join(d, 'tools/dev'), { recursive: true });
    fs.writeFileSync(path.join(d, 'tools/dev/agent-guard.mjs'), 'this is ( not javascript');
    expect(hook('blind-set-writer', d, allowed).status).toBe(2);
  });
  it('the review agent stays inside the project and away from secrets', () => {
    for (const p of ['/etc/passwd', '~/.ssh/id_ed25519', '.npmrc', 'x/.netrc', 'a/key.pem', 'a/server.key', 'sub/id_rsa', '.aws/credentials', '../outside.txt']) expect(run('review-agent', 'Read', { file_path: p }).status, p).toBe(2);
    expect(run('review-agent', 'Read', { file_path: 'docs/DECISIONS.md' }).status).toBe(0);
  });
});
