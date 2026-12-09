/**
 * The page's Content-Security-Policy (MARSA-SEC-012). Everything the app loads comes from its own origin, so every directive except scripts is enforced strictly now:
 * connect, images, fonts, frames and styles are this site only, no plug-ins, nothing can be framed by another site, and a form posts only here.
 *
 * Scripts: Next.js puts small inline scripts in every page; they carry this request's random nonce, and the strict rule (only scripts with that nonce, plus what they load)
 * is ENFORCED by default since round 6.0 (security pass S3), with a report address. The old loose rule ('unsafe-inline' for scripts, reported strict) stays only as a rollback:
 * set CSP_SCRIPT_ENFORCE=0. No 'unsafe-eval' outside development.
 */
export function cspHeaders(nonce: string, o: { dev: boolean; enforceScripts: boolean; /** The inbox page only: a mail's https pictures may load, after the person pressed "Show images" (the frame's own policy still refuses them until then). */ mailImages?: boolean }): { enforced: string; reportOnly: string | null } {
  const rest = ["default-src 'self'", `img-src 'self' data: blob:${o.mailImages ? ' https:' : ''}`, "font-src 'self' data:", "style-src 'self' 'unsafe-inline'", "connect-src 'self'", "frame-src 'self'", "media-src 'self'", "worker-src 'self' blob:",
    "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"];
  const strict = `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${o.dev ? " 'unsafe-eval'" : ''}`;
  const loose = `script-src 'self' 'unsafe-inline'${o.dev ? " 'unsafe-eval'" : ''}`;
  return o.enforceScripts
    ? { enforced: [...rest, strict, 'report-uri /api/csp-report'].join('; '), reportOnly: null }
    : { enforced: [...rest, loose].join('; '), reportOnly: [...rest, strict, 'report-uri /api/csp-report'].join('; ') };
}
