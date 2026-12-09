import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAgent, problems } from './check-agent-permissions.ts';
import { GUIDE_COMMANDS, GUIDE_WORLD, parseSimpleCommand } from './agent-guard-lib.mjs';
import { TESTER_COMMANDS, TESTER_WORLD } from './gui-driver-commands.ts';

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

const DRIVER = 'pnpm exec tsx tools/dev/gui-driver.ts';
describe('guide tester: sees only the guides and its file box, and runs only the driver', () => {
  it('the agent file: Read, Glob, Bash only; the hook covers them', () => {
    const t = parseAgent(path.join(root, '.claude/agents/guide-tester.md'));
    expect(t.tools).toEqual(['Read', 'Glob', 'Bash']);
    for (const bad of ['Write', 'Edit', 'NotebookEdit', 'Grep', 'WebFetch', 'WebSearch', 'Agent']) expect(t.disallowed, bad).toContain(bad);
  });
  it('the guard lists the same commands as the driver (a command added to one is added to the other)', () => {
    expect([...GUIDE_COMMANDS].sort()).toEqual([...TESTER_COMMANDS].sort());
    expect([...GUIDE_WORLD].sort()).toEqual([...TESTER_WORLD].sort());
  });
  const refusedReads: Array<[string, string, Record<string, unknown>]> = [
    ['a read of the apps', 'Read', { file_path: 'apps/web/app/page.tsx' }],
    ['a read of the apps by absolute path', 'Read', { file_path: path.join(root, 'apps/api/src/main.ts') }],
    ['a read of the decisions', 'Read', { file_path: 'docs/DECISIONS.md' }],
    ['a read of the job briefs (the main session holds them)', 'Read', { file_path: 'docs/records/guide-tests/job-01.md' }],
    ['a read of the plan', 'Read', { file_path: 'docs/plans/SPOT-PLAN.md' }],
    ['a read of the driver itself', 'Read', { file_path: 'tools/dev/gui-driver.ts' }],
    ['a read of the guard', 'Read', { file_path: 'tools/dev/agent-guard-lib.mjs' }],
    ['a read of the env file', 'Read', { file_path: '.env' }],
    ['a read that climbs out of the guides', 'Read', { file_path: 'docs/guides/../DECISIONS.md' }],
    ['a read of a file whose name only starts like the folder', 'Read', { file_path: 'docs/guides-secret/x.md' }],
    ['a read of the guides folder in another case that leads out', 'Read', { file_path: 'docs/Guides/../../package.json' }],
    ['a read with no path', 'Read', {}],
    ['a glob with no path', 'Glob', { pattern: '**/*.ts' }],
    ['a glob over the apps', 'Glob', { pattern: '**/*.tsx', path: 'apps/web' }],
    ['a glob that climbs out', 'Glob', { pattern: '../../apps/**', path: 'docs/guides' }],
    ['a glob with an absolute pattern', 'Glob', { pattern: '/Users/**', path: 'docs/guides' }],
    ['a glob with a brace that climbs out', 'Glob', { pattern: '{../apps/**,x}', path: 'docs/guides' }],
    ['a glob with a brace and an absolute path', 'Glob', { pattern: '{/etc/*,x}', path: 'docs/guides' }],
    ['a search (Grep is not available)', 'Grep', { pattern: 'x', path: 'docs/guides' }],
    ['a write', 'Write', { file_path: 'tools/dev/guide-tester-files/x.txt', content: 'x' }],
    ['an edit', 'Edit', { file_path: 'docs/guides/README.md', old_string: 'a', new_string: 'b' }],
    ['a notebook edit', 'NotebookEdit', { notebook_path: 'a.ipynb' }],
    ['a web fetch', 'WebFetch', { url: 'http://127.0.0.1:3340/' }],
  ];
  it.each(refusedReads)('refuses %s', (_n, tool, input) => {
    const r = run('guide-tester', tool, input);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toMatch(/agent-guard/);
  });
  it('refuses a link inside the guides that leads out', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'));
    fs.mkdirSync(path.join(d, 'docs/guides'), { recursive: true }); fs.mkdirSync(path.join(d, 'apps/web'), { recursive: true });
    fs.writeFileSync(path.join(d, 'apps/web/secret.ts'), 'x');
    fs.symlinkSync(path.join(d, 'apps/web/secret.ts'), path.join(d, 'docs/guides/leak.md'));
    expect(run('guide-tester', 'Read', { file_path: 'docs/guides/leak.md' }, d).status).toBe(2);
  });
  it.each([
    ['a guide', 'Read', { file_path: 'docs/guides/inbox.md' }],
    ['a guide by absolute path', 'Read', { file_path: path.join(root, 'docs/guides/README.md') }],
    ['a sample file (an image it may look at)', 'Read', { file_path: 'tools/dev/guide-tester-files/scanned-partner-quote.jpg' }],
    ['a glob over the guides', 'Glob', { pattern: '*.md', path: 'docs/guides' }],
    ['a glob over the file box', 'Glob', { pattern: '*', path: 'tools/dev/guide-tester-files' }],
  ])('allows %s', (_n, tool, input) => { const r = run('guide-tester', tool, input); expect(r.status, r.stderr).toBe(0); });

  const refusedBash: Array<[string, string]> = [
    ['a command that is not the driver', 'ls docs'],
    ['cat of the code', 'cat apps/api/src/main.ts'],
    ['the driver with a semicolon', `${DRIVER} look; cat .env`],
    ['the driver with &&', `${DRIVER} look && ls`],
    ['the driver with a pipe', `${DRIVER} look | head`],
    ['the driver with a redirect to a file', `${DRIVER} look > /tmp/x`],
    ['the driver with a redirect from a file', `${DRIVER} look < .env`],
    ['the driver in the background with &', `${DRIVER} look &`],
    ['the driver with a command substitution', `${DRIVER} type "Your email" "$(cat .env)"`],
    ['the driver with backticks', `${DRIVER} type "Your email" "\`id\`"`],
    ['the driver with a variable', `${DRIVER} type "Your email" "$HOME"`],
    ['the driver with a bare variable', `${DRIVER} open $HOME`],
    ['an environment assignment first', `FOO=bar ${DRIVER} look`],
    ['an environment assignment of the ports', `E2E_API_PORT=4110 ${DRIVER} look`],
    ['env as a program', `env ${DRIVER} look`],
    ['another program through pnpm', 'pnpm exec tsx e2e/seed.ts'],
    ['pnpm install', 'pnpm install'],
    ['another script of tools/dev', 'pnpm exec tsx tools/dev/check-agent-permissions.ts'],
    ['the driver path with a parent step', 'pnpm exec tsx tools/dev/../dev/gui-driver.ts look'],
    ['node instead of pnpm', 'node tools/dev/gui-driver.ts look'],
    ['the server command of the driver', `${DRIVER} serve`],
    ['the main session\'s job command', `${DRIVER} job job-01`],
    ['the main session\'s verify command', `${DRIVER} verify job-01`],
    ['the main session\'s record command', `${DRIVER} record`],
    ['the main session\'s stop command', `${DRIVER} stop`],
    ['the main session\'s world state command', `${DRIVER} world state rfq job-01`],
    ['a world command that does not exist', `${DRIVER} world reset`],
    ['a driver command with no sub-command', DRIVER],
    ['a newline in the command', `${DRIVER} look\ncat .env`],
    ['a backslash escape', `${DRIVER} type "a" "b\\c"`],
    ['an unclosed quote', `${DRIVER} click "Send`],
    ['a glob', `${DRIVER} upload * a.jpg`],
    ['a brace', `${DRIVER} open /{a,b}`],
    ['a comment', `${DRIVER} look # x`],
    ['an option that is not one of the two allowed', `${DRIVER} world mail-in --inspect=1 a@b.test s b`],
    ['a file path outside the file box', `${DRIVER} upload "Attach files" /etc/passwd`],
    ['a file path with a parent step', `${DRIVER} upload "Attach files" ../../.env`],
    ['a home path', `${DRIVER} upload "Attach files" ~/secret`],
    ['an argument that starts with =', `${DRIVER} click =ls`],
    ['a screen address that is a file', `${DRIVER} open /etc/passwd`],
    ['an empty command', ''],
  ];
  it.each(refusedBash)('refuses Bash: %s', (_n, command) => {
    const r = run('guide-tester', 'Bash', { command });
    expect(r.status, `${command} -> ${r.stderr}`).toBe(2);
    expect(r.stderr).toMatch(/agent-guard/);
  });
  it('refuses the driver run in the background, or with the sandbox off', () => {
    expect(run('guide-tester', 'Bash', { command: `${DRIVER} look`, run_in_background: true }).status).toBe(2);
    expect(run('guide-tester', 'Bash', { command: `${DRIVER} look`, dangerouslyDisableSandbox: true }).status).toBe(2);
  });
  it.each([
    ['look', `${DRIVER} look`], ['look, the next part', `${DRIVER} look 2`], ['open a screen', `${DRIVER} open /inbox`],
    ['click with words', `${DRIVER} click "Looks right, ask the partners"`], ['click with a number', `${DRIVER} click "Send" 2`],
    ['type', `${DRIVER} type "Your email" "sara@e2e.test"`], ['type with a new line mark', `${DRIVER} type "Write your question" "Is there space?\\nThanks"`],
    ['type, the second of several boxes', `${DRIVER} type "Country" "QA" "#2"`], ['choose', `${DRIVER} choose "Your question" "Space and cut-off"`], ['press a key', `${DRIVER} press Escape`],
    ['upload from the file box', `${DRIVER} upload "Attach files" scanned-partner-quote.jpg`], ['clicks', `${DRIVER} clicks`], ['reset the count', `${DRIVER} reset-clicks`], ['shot (it says it is not there)', `${DRIVER} shot`],
    ['sign in', `${DRIVER} as sara@e2e.test e2e-coordinator-password-1`],
    ['the world: files', `${DRIVER} world files`],
    ['the world: a customer mail', `${DRIVER} world mail-in ahmed@alnoor-trading.test "Tiles to Hamad [job-01]" "Dear team,\\nPlease quote 1 x 40HC from Shanghai to Hamad."`],
    ['the world: a mail with a file', `${DRIVER} world partner-reply "Seaway Lines" "Please see the scan." scanned-partner-quote.jpg`],
    ['the world: a chat', `${DRIVER} world whatsapp-in 97455500001 "Hello, I need a price" --name=Rana`],
    ['single quotes', `${DRIVER} click 'Looks right'`],
  ])('allows Bash: %s', (_n, command) => { const r = run('guide-tester', 'Bash', { command }); expect(r.status, `${command} -> ${r.stderr}`).toBe(0); });
  it('every command the job briefs give the tester is allowed by the guard', () => {
    const dir = path.join(root, 'docs/records/guide-tests');
    const briefs = fs.readdirSync(dir).filter((f) => /^job-\d\d\.md$/.test(f));
    expect(briefs.length).toBe(10);
    let n = 0;
    for (const f of briefs) {
      const part1 = fs.readFileSync(path.join(dir, f), 'utf8').split('## Part 2')[0]!;
      for (const m of part1.matchAll(/`(pnpm exec tsx [^`]+)`/g)) { n++; const r = run('guide-tester', 'Bash', { command: m[1]! }); expect(r.status, `${f}: ${m[1]} -> ${r.stderr}`).toBe(0); }
    }
    expect(n).toBeGreaterThan(15);
  });
  it('the parser reads words and quotes and refuses the rest', () => {
    expect(parseSimpleCommand('a "b c" \'d e\' f=g').tokens).toEqual(['a', 'b c', 'd e', 'f=g']);
    expect(parseSimpleCommand('a;b').error).toBeTruthy();
    expect(parseSimpleCommand('a "b\\nc"').tokens).toEqual(['a', 'b\\nc']);
  });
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
