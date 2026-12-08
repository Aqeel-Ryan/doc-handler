/**
 * Drives the Meta stand-in (./server.ts) over HTTP, from a db test or a browser spec. Test-only. Every call goes to the stand-in's /__standin/* control paths; nothing here talks to Meta or to MARSA itself
 * (the stand-in posts the signed webhooks to MARSA). The template words loaded by `submitted` are the ones the order fixed (docs/records/WHATSAPP-TEMPLATES.md), passed in by the caller.
 */
export interface LineConfig { phoneNumberId: string; wabaId: string; token: string; appSecret: string; webhookUrl: string | null; verifyToken?: string | null; displayPhone?: string; verifiedName?: string; quality?: string; tier?: string }
export interface TemplateConfig { wabaId: string; name: string; language?: string; category?: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION'; status?: 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED' | 'DISABLED'; quality?: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN'; body?: string; header?: 'DOCUMENT' | null; buttons?: string[]; notify?: boolean }
export interface Inbound { phoneNumberId: string; from: string; profileName?: string; type?: 'text' | 'image' | 'document' | 'voice' | 'audio' | 'button' | 'interactive' | 'edit' | 'revoke'; text?: string; caption?: string; file?: 'photo' | 'pdf' | 'voice' | { base64: string; mime: string; filename?: string }; context?: string; buttonId?: string; payload?: string; title?: string; original?: string; wamid?: string; at?: number; mediaId?: string }
export interface Sent { wamid: string; phoneNumberId: string; to: string; type: 'text' | 'interactive' | 'template'; text: string | null; buttons: Array<{ id: string; title: string }>; document: { mediaId: string; filename: string; sha256: string | null } | null; template: { name: string; language: string; category: string; params: string[]; payloads: string[] } | null; failed: number | null }

export function standin(url: string) {
  const post = async <T = Record<string, any>>(p: string, body: unknown): Promise<T> => {
    const r = await fetch(`${url}/__standin/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const t = await r.text();
    if (!r.ok) throw new Error(`stand-in ${p}: ${r.status} ${t}`);
    return JSON.parse(t) as T;
  };
  const get = async <T>(p: string): Promise<T> => (await (await fetch(`${url}/__standin/${p}`)).json()) as T;
  return {
    url,
    /** A line as Meta holds it; with a webhook address and a verify token, Meta's handshake is made at once ('ok' when MARSA answered the challenge). */
    line: (c: LineConfig) => post<{ ok: true; handshake: string | null }>('lines', c),
    /** Templates created or changed on the account; each change is sent to MARSA as Meta's webhook (unless notify: false). */
    templates: (t: TemplateConfig | TemplateConfig[]) => post<{ ok: true; webhooks: Array<{ status: number; body: string }> }>('templates', Array.isArray(t) ? { templates: t } : t),
    /** The number's quality, tier or display name changes at Meta (read by the next sync). */
    number: (c: { phoneNumberId: string; quality?: string; tier?: string; verifiedName?: string }) => post('number', c),
    /** A message to the line (a customer's, or a staff member's own phone), posted to MARSA signed; it opens the 24-hour window. */
    inbound: (m: Inbound) => post<{ wamid: string; mediaId: string | null; webhook: { status: number; body: string } }>('inbound', m),
    /** A delivery status of a message MARSA sent. */
    status: (wamid: string, status: 'sent' | 'delivered' | 'read' | 'failed', error?: { code: number; title: string }) => post<{ webhook: { status: number; body: string } }>('status', { wamid, status, error }),
    /** An account event (a restriction by default). */
    account: (phoneNumberId: string, event = 'ACCOUNT_RESTRICTION', restriction?: string) => post<{ webhook: { status: number; body: string } }>('account', { phoneNumberId, event, restriction }),
    /** Sets when a number last wrote (the 24-hour window), without a message. */
    window: (phoneNumberId: string, from: string, at: number) => post('window', { phoneNumberId, from, at }),
    /** What MARSA sent through the Graph API, oldest first. */
    outbox: async (f: { to?: string; phoneNumberId?: string } = {}) => (await get<{ messages: Sent[] }>(`outbox?${new URLSearchParams(Object.entries(f).filter(([, v]) => v) as Array<[string, string]>)}`)).messages,
    webhooks: async () => (await get<{ webhooks: Array<{ phoneNumberId: string; field: string; status: number }> }>('webhooks')).webhooks,
    reset: () => post('reset', {}),
  };
}
export type StandinClient = ReturnType<typeof standin>;

/** The template list the order fixed, as `templates()` takes it: every one submitted as Utility in English (decision 52), with its document header and quick replies. */
export function submitted(wabaId: string, words: Record<string, { body: string; header?: string | null; buttons?: readonly string[]; button?: string | null }>, o: { status?: TemplateConfig['status']; quality?: TemplateConfig['quality']; notify?: boolean } = {}): TemplateConfig[] {
  return Object.entries(words).map(([name, w]) => ({
    wabaId, name, language: 'en', category: 'UTILITY', status: o.status ?? 'APPROVED', quality: o.quality ?? 'GREEN', body: w.body, header: w.header === 'document' ? 'DOCUMENT' : null,
    buttons: [...(w.buttons ?? (w.button ? [w.button] : []))], notify: o.notify ?? true,
  }));
}
