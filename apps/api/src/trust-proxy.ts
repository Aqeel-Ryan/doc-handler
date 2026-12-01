/**
 * How many proxy hops the API trusts when it works out the client address (rate limits count per address; sessions record it).
 * Default 'loopback': the web server next to the API on one machine (local and compose).
 * On Cloud Run set TRUST_PROXY=2: the browser reaches the web service through Google's front end, and the web service reaches the API through it again,
 * so the API sees `client, web-egress` appended by the front end; trusting two hops leaves the client. Anything the browser put in X-Forwarded-For sits further left and is ignored.
 * A number is a hop count; anything else is passed to Express as is (an address list or 'loopback'). 0 trusts nothing. Re-check on the first staging deploy (docs/DEPLOYMENT.md, Phase 2).
 */
export function trustProxySetting(raw: string | undefined): number | string {
  const v = raw?.trim();
  if (!v) return 'loopback';
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}
