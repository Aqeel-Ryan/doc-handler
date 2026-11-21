#!/usr/bin/env node
// Scans the files git tracks for things that look like a secret (CI: .github/workflows/security.yml; locally: node tools/dev/secret-scan.mjs).
// It is a tripwire, not a vault: patterns for the credentials this project could hold (Anthropic and other API keys, cloud keys, private keys, a password in a connection URL, a long
// assignment to a secret-named variable). A hit fails the run. A line that is meant to look like one (a test value) carries the comment `secret-scan:allow`. Exits 1 on any hit.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

export const RULES = [
  { id: 'anthropic-key', re: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  { id: 'openai-style-key', re: /\bsk-[A-Za-z0-9]{32,}\b/ },
  { id: 'aws-access-key', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'google-oauth-secret', re: /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'github-token', re: /\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{30,}\b/ },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{20,}\b/ },
  { id: 'telegram-bot-token', re: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/ },
  { id: 'private-key', re: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----/ },
  { id: 'password-in-url', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:(?!\/\/)[^\s@/'"]{6,}@(?!localhost|127\.0\.0\.1|postgres|redis|[A-Za-z0-9.-]*example)[A-Za-z0-9.-]+\.[a-z]{2,}/i },
  { id: 'secret-assignment', re: /\b[A-Z0-9_]*(SECRET|PASSWORD|API_KEY|PRIVATE_KEY|ACCESS_KEY|MFA_KEY|MAIL_KEY|TOKEN)[A-Z0-9_]*\s*[=:]\s*['"]?(?![\s'"$<{(])[A-Za-z0-9+/_=-]{24,}['"]?\s*$/ },
];
const SKIP_FILE = /(^|\/)(pnpm-lock\.yaml|\.env\.example|\.env\.test\.example)$|\.(png|jpe?g|gif|webp|pdf|xlsx|tiff?|woff2?|ico|bundle|gz|zip|jsonl)$|^fixtures\/(llm-cassettes|ocr-cassettes|sorter-cassettes|status-mail-cassettes|alex-cassettes)/;

/** The rule ids that match a line, or []. */
export function scanLine(line) {
  if (line.includes('secret-scan:allow') || line.length > 2000) return [];
  return RULES.filter((r) => r.re.test(line)).map((r) => r.id);
}
export function scanText(file, text) {
  const hits = [];
  text.split('\n').forEach((line, i) => { for (const id of scanLine(line)) hits.push({ file, line: i + 1, rule: id }); });
  return hits;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter((f) => f && !SKIP_FILE.test(f) && fs.existsSync(f));
  const hits = [];
  for (const f of files) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (text.includes('\u0000')) continue;
    hits.push(...scanText(f, text));
  }
  // Values are never printed: file, line and the rule are enough to find it.
  for (const h of hits) console.error(`secret-scan: ${h.file}:${h.line} looks like ${h.rule}`);
  console.log(`secret-scan: ${files.length} files, ${hits.length} hit(s)`);
  process.exit(hits.length ? 1 : 0);
}
