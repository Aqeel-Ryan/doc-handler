import { proxySecretProblem } from './lib/proxy-secret';

/** Runs once when the web server starts: a production start without the proxy secret is refused with a clear message (the API refuses too: assertSafeAuthConfig). */
export function register() {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== 'nodejs') return;
  const problem = proxySecretProblem(process.env);
  if (problem) throw new Error(`Refusing to start in production: ${problem}`);
}
