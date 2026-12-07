/**
 * The web service's half of the trusted source (docs/records/LOCKOUT-PROPOSAL.md): in production it refuses to start without INTERNAL_PROXY_SECRET (24 characters or more, the same value as in the API),
 * because without it the proxy cannot vouch for the visitor's address and every sign-in count would merge. Returns the problem, or null.
 */
export function proxySecretProblem(env: Record<string, string | undefined>): string | null {
  if ((env.NODE_ENV ?? '').trim().toLowerCase() !== 'production') return null;
  return (env.INTERNAL_PROXY_SECRET ?? '').trim().length >= 24 ? null : 'INTERNAL_PROXY_SECRET must be set (at least 24 characters, the same value in the API and the web service): without it every visitor counts as the proxy and the sign-in limits merge.';
}
