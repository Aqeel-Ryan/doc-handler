/**
 * Where the browser reports a Content-Security-Policy violation (MARSA-SEC-012). Public (the browser sends no session), tiny and write-only: the report is cut to 4 KB and written to the
 * log as one line, nothing is stored and nothing is answered but 204. Read the lines before turning CSP_SCRIPT_ENFORCE on.
 */
export async function POST(req: Request) {
  const text = (await req.text().catch(() => '')).slice(0, 4096);
  try { const r = (JSON.parse(text) as { 'csp-report'?: Record<string, unknown> })['csp-report'] ?? {}; console.warn(JSON.stringify({ csp_violation: { directive: r['violated-directive'], blocked: r['blocked-uri'], page: r['document-uri'], source: r['source-file'] } }).slice(0, 600)); }
  catch { /* not a report: ignored */ }
  return new Response(null, { status: 204 });
}
