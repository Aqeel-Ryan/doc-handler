// The pure parts of `pnpm wa:tunnel` (tools/scripts/wa-tunnel.ts): which requests the webhook proxy lets through,
// reading the public URL from cloudflared's output, what each probe result means, and the printout. No package
// imports, so the web app's tsconfig can check the test (apps/web/test/tunnel.unit.test.ts).

/** The API's WhatsApp webhook route: @Controller('webhooks/whatsapp') in apps/api/src/modules/whatsapp, GET and POST. */
export const WEBHOOK_PATH = '/webhooks/whatsapp';

/** Meta's webhook POSTs are small JSON (media is fetched separately), so anything bigger is refused. */
export const MAX_WEBHOOK_BYTES = 1_000_000;

/**
 * Whether the public webhook tunnel may pass this request to the API: only Meta's verification GET and its POSTs
 * on the one webhook path. Everything else on the API (sign-in, shipments, the simulator) stays off the internet.
 */
export function webhookAllowed(method: string | undefined, rawUrl: string | undefined): boolean {
  if (method !== 'GET' && method !== 'POST') return false;
  if (!rawUrl || !rawUrl.startsWith('/')) return false;
  let pathname: string;
  try {
    pathname = new URL(rawUrl, 'http://proxy.invalid').pathname;
  } catch {
    return false;
  }
  // Compare the path exactly as sent: no trailing slash, no encoded or dot segments that a router might fold.
  const sent = rawUrl.split('?')[0]!.split('#')[0]!;
  return sent === WEBHOOK_PATH && pathname === WEBHOOK_PATH;
}

/**
 * cloudflared prints the quick tunnel's address once it is up, inside a box on stderr. Its own service
 * (https://api.trycloudflare.com/tunnel, named in errors) is not a tunnel address.
 */
export function quickTunnelUrl(output: string): string | null {
  return /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com(?![\w./-])/i.exec(output)?.[0]?.toLowerCase() ?? null;
}

export type Verdict = { level: 'pass' | 'warn' | 'FAIL'; text: string };

/** The webhook verification GET sent with a deliberately wrong token, through the public URL. */
export function webhookProbe(status: number | null): Verdict {
  if (status === 403) return { level: 'pass', text: 'Meta can reach the webhook, and WhatsApp is configured (a wrong verify token is refused)' };
  if (status === 404) return { level: 'warn', text: 'Meta can reach the webhook, but the API has no WhatsApp settings yet: put the WHATSAPP_* values in .env.local and restart pnpm dev' };
  if (status === 200) return { level: 'FAIL', text: 'the webhook answered 200 to a wrong verify token: something other than the MARSA API is listening on PORT' };
  if (status === null) return { level: 'FAIL', text: 'the webhook tunnel does not answer yet: wait a minute and open the callback URL in a browser' };
  return { level: 'FAIL', text: `the webhook answered ${status}: see Troubleshooting in docs/WHATSAPP-SETUP.md` };
}

/** Any other API path through the webhook tunnel: the proxy must refuse it. */
export function closedProbe(status: number | null): Verdict {
  if (status === 404) return { level: 'pass', text: 'only the webhook path is public (other API paths answer 404)' };
  if (status === null) return { level: 'FAIL', text: 'the webhook tunnel does not answer yet' };
  return { level: 'FAIL', text: `another API path answered ${status} through the webhook tunnel: stop the tunnel (Ctrl+C)` };
}

/** The sign-in page through the web tunnel: what the phone opens from a "Check and send" link. */
export function webProbe(status: number | null): Verdict {
  if (status === 200) return { level: 'pass', text: 'the web app opens through its tunnel (sign-in page)' };
  if (status === null) return { level: 'FAIL', text: 'the web tunnel does not answer yet: wait a minute and open the web URL on your phone' };
  return { level: 'FAIL', text: `the web app answered ${status} through its tunnel` };
}

/** What the person copies: the callback URL for Meta and the two .env.local lines for the web address. */
export function summary(hookBase: string, webBase: string): string[] {
  return [
    'WhatsApp tunnel is up. Keep this window open; Ctrl+C stops both tunnels.',
    '',
    `  Meta callback URL   ${hookBase}${WEBHOOK_PATH}`,
    `  Web app             ${webBase}`,
    '',
    'Set these two lines in .env.local (replace the existing WEB_ORIGIN line), then restart pnpm dev:',
    `  WEB_ORIGIN=${webBase}`,
    `  TRUSTED_ORIGINS=${webBase}`,
    '',
    'These addresses change every time the tunnel starts: paste the callback URL into Meta again each time.',
  ];
}

export const verdictLine = (v: Verdict) => `  ${v.level.padEnd(4)}  ${v.text}`;
