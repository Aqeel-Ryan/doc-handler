import type { InboundFile, InboundMessage, Out, RawRequest, SendAuthority, SendResult, Verified, ChannelKind } from './types.ts';

/**
 * A channel adapter does transport and nothing else: verify an inbound request, turn it into InboundMessage[], send a reply, fetch a file.
 * Who the sender is, what they may see, and what to answer all happen above it (handle.ts), so every channel behaves the same.
 */
export interface ChannelAdapter {
  readonly kind: ChannelKind;
  /** Webhook channels: is this request really from the provider? */
  verify(req: RawRequest): Verified;
  /** The provider's one-time GET check when the webhook is set up (WhatsApp's verify token). */
  handshake?(query: Record<string, string | undefined>): { status: number; body: string };
  parse(body: unknown): InboundMessage[];
  /** Never throws: a failed send is reported in the result (and logged without the secret). */
  send(to: string, out: Out, authority: SendAuthority): Promise<SendResult>;
  fetchMedia?(file: InboundFile): Promise<{ bytes: Uint8Array; mimeType: string | null }>;
  /** Telegram: tell the app a button tap was received. */
  acknowledge?(msg: InboundMessage): Promise<void>;
}

/** What an adapter needs from the network, so tests can replace it. No test ever calls a live service. */
export interface HttpResponse { status: number; ok: boolean; json(): Promise<unknown>; text(): Promise<string>; bytes(): Promise<Uint8Array> }
export interface HttpTransport {
  request(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }): Promise<HttpResponse>;
}

export const fetchTransport: HttpTransport = {
  async request(url, init = {}) {
    const r = await fetch(url, { method: init.method ?? 'GET', headers: init.headers, body: init.body, signal: AbortSignal.timeout(init.timeoutMs ?? 10_000) });
    return { status: r.status, ok: r.ok, json: () => r.json(), text: () => r.text(), bytes: async () => new Uint8Array(await r.arrayBuffer()) };
  },
};

export const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
export const isPublicHttps = (u: string) => {
  try { const x = new URL(u); return x.protocol === 'https:' && !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(x.hostname) && !x.hostname.endsWith('.local'); } catch { return false; }
};
