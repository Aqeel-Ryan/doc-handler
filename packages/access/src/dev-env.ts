/**
 * Variables that exist only for development, and must never reach a test or production. A production start refuses the first three (`assertSafeAuthConfig`); the test runner
 * (tools/dev/vitest.setup.ts) overrides every one before each test file, so a variable exported in the developer's shell cannot change a result; a test fails if one is still set.
 *   COOKIE_INSECURE_DEV        sign-in cookies without `Secure`, to work over plain http on a LAN address
 *   ALLOW_DEV_PASSWORD_RESET   a removed shortcut; refused in production
 *   API_TOKENS                 a removed shortcut (bearer tokens from the environment); refused in production
 *   MAIL_DEBUG                 mailbox errors printed with stack traces
 * A test that needs one sets it for itself and puts it back; the next test file starts clean again.
 */
export const DEV_ONLY_ENV = ['COOKIE_INSECURE_DEV', 'ALLOW_DEV_PASSWORD_RESET', 'API_TOKENS', 'MAIL_DEBUG'] as const;

/** The dev-only variables that are set (to anything but the empty string) in `env`. */
export function devOnlyLeaks(env: NodeJS.ProcessEnv = process.env): string[] {
  return DEV_ONLY_ENV.filter((k) => (env[k] ?? '') !== '');
}
