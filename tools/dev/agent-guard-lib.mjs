// The decision of the PreToolUse hook for project subagents (the process wrapper is agent-guard.mjs, which has no condition around its main block) (.claude/agents/*.md frontmatter). Reads the hook JSON on stdin; exit 2 blocks the tool call (stderr is shown to the agent), exit 0 allows.
// Path-level denial cannot be set per subagent with permission rules (permissions are inherited from the session), so it is enforced here, as a hook in the agent's own frontmatter.
// It FAILS CLOSED: bad input, an unknown agent name, or any error blocks the call.
//   node tools/dev/agent-guard.mjs blind-set-writer     default-deny: only the brief, the decisions and its own drafts folder are readable; the sorter, the earlier sets and the report are explicitly denied; it may write only in its drafts folder
//   node tools/dev/agent-guard.mjs review-agent         read-only: reads anything except secrets (.env, keys); no write tool at all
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

