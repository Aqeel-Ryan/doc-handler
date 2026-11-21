import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs tool without types
import { scanLine, scanText } from '../../../tools/dev/secret-scan.mjs';

describe('the secret tripwire (CI: security.yml)', () => {
  const fake = (...p: string[]) => p.join('');   // assembled so this file does not itself look like a secret
  it('finds the credentials this project could hold', () => {
    expect(scanLine(`const k = '${fake('sk-', 'ant-', 'api03-', 'A'.repeat(40))}'`)).toContain('anthropic-key');
    expect(scanLine(`aws ${fake('AKIA', 'ABCDEFGHIJKLMNOP')}`)).toContain('aws-access-key');
    expect(scanLine(fake('-----BEGIN ', 'PRIVATE KEY-----'))).toContain('private-key');
    expect(scanLine(`token ${fake('123456789', ':AA', 'B'.repeat(33))}`)).toContain('telegram-bot-token');
    expect(scanLine(`DATABASE_URL=${fake('postgres://', 'admin', ':', 'hunter22xyz', '@db.prod-host.net/marsa')}`)).toContain('password-in-url');
    expect(scanLine(`MFA_KEY=${'Zx9'.repeat(12)}`)).toContain('secret-assignment');
  });
  it('leaves ordinary code, local dev URLs, placeholders and marked test values alone', () => {
    for (const l of ['const password = await hash(input);', 'DATABASE_URL=postgres://marsa_app:marsa_app@localhost:5432/marsa', 'SYSTEM_MAIL_URL=smtps://user:password@smtp.example.com:465', 'MFA_KEY=<generate with openssl rand -base64 32>', 'ANTHROPIC_API_KEY=', 'const token = req.headers.authorization;',
      `${fake('sk-', 'ant-', 'x'.repeat(30))} // secret-scan:allow`]) expect(scanLine(l), l).toEqual([]);
  });
  it('reports file and line, never the value', () => {
    const hits = scanText('a.ts', `ok\n${fake('ghp_', 'a'.repeat(36))}\n`);
    expect(hits).toEqual([{ file: 'a.ts', line: 2, rule: 'github-token' }]);
    expect(JSON.stringify(hits)).not.toMatch(/aaaa/);
  });
});
