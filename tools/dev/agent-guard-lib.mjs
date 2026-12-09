// The decision of the PreToolUse hook for project subagents (the process wrapper is agent-guard.mjs, which has no condition around its main block) (.claude/agents/*.md frontmatter). Reads the hook JSON on stdin; exit 2 blocks the tool call (stderr is shown to the agent), exit 0 allows.
// Path-level denial cannot be set per subagent with permission rules (permissions are inherited from the session), so it is enforced here, as a hook in the agent's own frontmatter.
// It FAILS CLOSED: bad input, an unknown agent name, or any error blocks the call.
//   node tools/dev/agent-guard.mjs blind-set-writer     default-deny: only the brief, the decisions and its own drafts folder are readable; the sorter, the earlier sets and the report are explicitly denied; it may write only in its drafts folder
//   node tools/dev/agent-guard.mjs review-agent         read-only: reads anything except secrets (.env, keys); no write tool at all
//   node tools/dev/agent-guard.mjs guide-tester         Read and Glob only inside docs/guides/ and tools/dev/guide-tester-files/; Bash only for the exact client commands of tools/dev/gui-driver.ts (parsed, no shell syntax); nothing is written
import fs from 'node:fs';
import path from 'node:path';

/** Paths (relative to the project root, lower case, "/" separators) a blind-set writer must never touch. A prefix covers everything under it and files that start with it. */
export const BLIND_DENY = [
  'packages/intake/src/sort',                          // the rules module
  'packages/intake/test/fixtures/sort-heldout',        // earlier blind sets A-D, the harness (sort-heldout-run.ts, -places.ts)
  'packages/intake/test/sort-heldout.unit.test.ts',    // the pins
  'packages/intake/test/sort.unit.test.ts',            // the rules' own cases
  'tools/scripts/sort-heldout-report.ts',              // the report script
  'docs/records/sorter-heldout.md',                    // the record of the earlier runs
  'docs/records/blind-published',                      // sets moved here after they are pinned
];
export const BLIND_READ_ALLOW = ['docs/decisions.md', 'docs/records/blind-brief', 'docs/records/blind-drafts'];
export const BLIND_WRITE_ALLOW = ['docs/records/blind-drafts'];
const SECRET = /(^|\/)(\.env[^/]*|\.npmrc|\.netrc|[^/]*\.pem|[^/]*\.key|id_[^/]*|credentials[^/]*)$|(^|\/)\.(ssh|aws|gnupg)(\/|$)/i;

const lower = (p) => p.toLowerCase();
function real(p) {
  // Resolve symbolic links of the longest existing part (a link cannot lead out of the allowed folders).
  let cur = p; const rest = [];
  while (!fs.existsSync(cur) && path.dirname(cur) !== cur) { rest.unshift(path.basename(cur)); cur = path.dirname(cur); }
  try { return path.join(fs.realpathSync(cur), ...rest); } catch { return p; }
}
export function rel(project, p) {
  const abs = real(path.resolve(project, p.startsWith('~') ? `/nonexistent-home/${p.slice(1)}` : p));
  const base = real(project);
  return lower(path.relative(base, abs).split(path.sep).join('/'));
}
const under = (r, prefix) => r === prefix || r.startsWith(`${prefix}/`) || (r.startsWith(prefix) && path.posix.dirname(r) === path.posix.dirname(prefix));   // a prefix also covers sibling files that start with it (sort-heldout-run.ts)
const strings = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out); return out; };
const PATH_KEYS = ['file_path', 'path', 'notebook_path'];

// ------------------------------------------------------------------------------------------------ the guide tester (round 5.4)
export const GUIDE_READ_ALLOW = ['docs/guides', 'tools/dev/guide-tester-files'];
/** The driver's commands a tester may run (the main session's `serve`, `job`, `verify`, `record`, `status`, `stop` and `world state` are not among them). Mirrors TESTER_COMMANDS and TESTER_WORLD in tools/dev/gui-driver.ts (a unit test compares them). */
export const GUIDE_COMMANDS = ['open', 'look', 'click', 'type', 'choose', 'press', 'upload', 'clicks', 'reset-clicks', 'shot', 'as', 'world'];
export const GUIDE_WORLD = ['mail-in', 'partner-reply', 'customer-reply', 'colleague-answer', 'whatsapp-in', 'whatsapp-phone', 'whatsapp-tap', 'files'];
const GUIDE_PREFIX = ['pnpm', 'exec', 'tsx', 'tools/dev/gui-driver.ts'];
const GUIDE_FLAG = /^--(to|name)=[A-Za-z0-9 ._-]{0,60}$/;

/**
 * Parses a shell command line the way the guard needs it: ONLY words, "double quoted" strings and 'single quoted' strings. Anything that is shell syntax (a pipe, a redirect, `;`, `&`, a substitution, a variable, a glob,
 * a backslash other than the two characters \n inside quotes, a newline, a comment, a history mark) is refused rather than interpreted. Returns { tokens } or { error }.
 */
export function parseSimpleCommand(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim()) return { error: 'empty command' };
  if (cmd.length > 4000) return { error: 'the command is too long' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(cmd)) return { error: 'a command may not hold a newline or a control character' };
  const tokens = [];
  let i = 0;
  while (i < cmd.length) {
    const ch = cmd[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    let tok = '';
    let started = false;
    while (i < cmd.length && cmd[i] !== ' ' && cmd[i] !== '\t') {
      const c = cmd[i];
      if (c === '"') {
        i++; started = true;
        for (;;) {
          if (i >= cmd.length) return { error: 'an opening quote is never closed' };
          const d = cmd[i];
          if (d === '"') { i++; break; }
          if (d === '\\') { if (cmd[i + 1] === 'n') { tok += '\\n'; i += 2; continue; } return { error: 'a backslash is not allowed (only \\n inside quotes)' }; }
          if (d === '$' || d === '`' || d === '!') return { error: `"${d}" is not allowed in a command (no substitution, no variable)` };
          tok += d; i++;
        }
      } else if (c === "'") {
        i++; started = true;
        for (;;) {
          if (i >= cmd.length) return { error: 'an opening quote is never closed' };
          const d = cmd[i];
          if (d === "'") { i++; break; }
          tok += d; i++;
        }
      } else if (/[A-Za-z0-9_./:@+=,%-]/.test(c)) { tok += c; i++; started = true; }
      else return { error: `"${c}" is shell syntax: only the driver's own commands may be run, with plain words` };
    }
    if (started) tokens.push(tok);
  }
  return { tokens };
}

/** The decision for a guide tester's Bash call: exactly `pnpm exec tsx tools/dev/gui-driver.ts <tester command> <plain arguments>`. */
export function decideGuideBash(ti) {
  if (ti.run_in_background === true) return { allow: false, reason: 'the driver may not be run in the background' };
  if (ti.dangerouslyDisableSandbox === true) return { allow: false, reason: 'the sandbox may not be switched off' };
  const p = parseSimpleCommand(ti.command);
  if (p.error) return { allow: false, reason: `Bash is only for the driver's commands: ${p.error}` };
  const t = p.tokens;
  for (let k = 0; k < GUIDE_PREFIX.length; k++) if (t[k] !== GUIDE_PREFIX[k]) return { allow: false, reason: 'the only command you may run is: pnpm exec tsx tools/dev/gui-driver.ts <command> ...' };
  const sub = t[GUIDE_PREFIX.length];
  if (!sub || !GUIDE_COMMANDS.includes(sub)) return { allow: false, reason: `"${sub ?? ''}" is not a command you may run (yours: ${GUIDE_COMMANDS.join(', ')})` };
  const args = t.slice(GUIDE_PREFIX.length + 1);
  if (sub === 'world' && !GUIDE_WORLD.includes(args[0] ?? '')) return { allow: false, reason: `world "${args[0] ?? ''}" is not a command you may run (yours: ${GUIDE_WORLD.join(', ')})` };
  for (const a of args) {
    if (/(^|[\\/])\.\.([\\/]|$)/.test(a)) return { allow: false, reason: 'no parent folders in an argument' };
    if (a.startsWith('=')) return { allow: false, reason: 'an argument may not start with =' };
    if (a.startsWith('-') && !GUIDE_FLAG.test(a)) return { allow: false, reason: `the option "${a}" is not allowed` };
    if (/^(~|\/(etc|Users|private|var|tmp|home|root|usr|bin|opt)\b)/.test(a) && sub !== 'open') return { allow: false, reason: 'no file paths: use the names of the files in your file box' };
  }
  if (sub === 'open' && /^\/(etc|Users|private|var|tmp|home|root|usr|bin|opt)\b/.test(args[0] ?? '')) return { allow: false, reason: 'open takes a screen of the app, not a file' };
  return { allow: true };
}

function decideGuide(tool, ti, project) {
  if (!['Read', 'Glob', 'Bash'].includes(tool)) return { allow: false, reason: `${tool} is not available to the guide tester (Read, Glob and Bash only)` };
  if (tool === 'Bash') return decideGuideBash(ti);
  const paths = PATH_KEYS.map((k) => ti[k]).filter((v) => typeof v === 'string' && v.length);
  const pattern = typeof ti.pattern === 'string' ? ti.pattern : '';
  if (tool === 'Glob') {
    if (/(^|[\\/])\.\.([\\/]|$)|^[\\/~]|^[A-Za-z]:/.test(pattern) || /\.\.|[{}]/.test(pattern)) return { allow: false, reason: 'a pattern may not leave its folder' };
    if (!paths.length) return { allow: false, reason: `Glob needs an explicit path: ${GUIDE_READ_ALLOW.join(' or ')}` };
  }
  if (tool === 'Read' && !paths.length) return { allow: false, reason: `Read needs a file path inside ${GUIDE_READ_ALLOW.join(' or ')}` };
  for (const p of paths) {
    const r = rel(project, p);
    if (r.startsWith('..') || path.isAbsolute(r)) return { allow: false, reason: `outside the project: ${p}` };
    if (SECRET.test(r)) return { allow: false, reason: 'secrets are never read' };
    if (!GUIDE_READ_ALLOW.some((a) => r === a || r.startsWith(`${a}/`))) return { allow: false, reason: `${r} is not in what you may read (${GUIDE_READ_ALLOW.join(', ')})` };
  }
  return { allow: true };
}

/** Pure decision. Returns { allow: boolean, reason?: string }. */
export function decide(agent, input, project) {
  const tool = input?.tool_name, ti = input?.tool_input;
  if (typeof tool !== 'string' || !ti || typeof ti !== 'object') return { allow: false, reason: 'unreadable hook input' };
  const paths = PATH_KEYS.map((k) => ti[k]).filter((v) => typeof v === 'string' && v.length);
  const patterns = [ti.pattern, ti.glob].filter((v) => typeof v === 'string');
  if (agent === 'review-agent') {
    if (!['Read', 'Grep', 'Glob'].includes(tool)) return { allow: false, reason: `the review agent is read-only: ${tool} is not allowed` };
    for (const s of [...paths, ...patterns]) if (SECRET.test(s.replace(/\\/g, '/'))) return { allow: false, reason: 'secrets are never read' };
    for (const p of paths) {   // read-only, and only inside the project (a link that leads out is resolved first)
      const r = rel(project, p);
      if (r.startsWith('..') || path.isAbsolute(r)) return { allow: false, reason: `outside the project: ${p}` };
      if (SECRET.test(r)) return { allow: false, reason: 'secrets are never read' };
    }
    return { allow: true };
  }
  if (agent === 'guide-tester') return decideGuide(tool, ti, project);
  if (agent !== 'blind-set-writer') return { allow: false, reason: `unknown agent "${agent}"` };
  if (!['Read', 'Grep', 'Glob', 'Write'].includes(tool)) return { allow: false, reason: `${tool} is not available to the blind-set writer` };
  // patterns must stay inside their folder: no parent steps, no absolute path, no home
  for (const s of patterns) if (/(^|[\\/])\.\.([\\/]|$)|^[\\/~]|^[A-Za-z]:/.test(s)) return { allow: false, reason: 'a pattern may not leave its folder' };
  const { content: _c, new_string: _n, old_string: _o, ...args } = ti;   // what a Write puts in a file is not an address
  for (const s of strings(args)) { const l = lower(s.replace(/\\/g, '/')); for (const d of [...BLIND_DENY, 'sort-heldout']) if (l.includes(d)) return { allow: false, reason: `blocked: "${d}" is outside what a blind-set writer may see` }; }
  const allowed = tool === 'Write' ? BLIND_WRITE_ALLOW : BLIND_READ_ALLOW;
  // Grep and Glob search the current folder when no path is given: that would be the whole repository, so a path is required.
  if (!paths.length) return { allow: false, reason: `${tool} needs an explicit path inside the allowed folders: ${allowed.join(', ')}` };
  for (const p of paths) {
    const r = rel(project, p);
    if (r.startsWith('..') || path.isAbsolute(r)) return { allow: false, reason: `outside the project: ${p}` };
    for (const d of BLIND_DENY) if (under(r, d)) return { allow: false, reason: `blocked: ${d}` };
    if (!allowed.some((a) => r === a || r.startsWith(`${a}/`))) return { allow: false, reason: `${r} is not in the allowed folders (${allowed.join(', ')})` };
  }
  return { allow: true };
}

