/**
 * Meta's webhook body, read into plain events (WHATSAPP-INBOX 4.5 and 10). Each update is read ON ITS OWN: one that does not fit is skipped and counted, never the whole batch. A body may carry up to
 * 1,000 updates; anything over that is not read. Only the line's own phone number id is accepted (another number's updates are ignored).
 * Shapes [verified on Meta's pages, 5 Dec 2026]: messages (text, image, document, audio with `voice`, video, sticker, location, contacts, button, interactive button_reply, reaction), statuses, contacts with the
 * profile name. Edits and deletions ("revoke") are read defensively from `edit` / `revoke` objects naming the original message [unverified: the exact shape is checked against the stand-in in round 4.5].
 */
export type WaKind = 'text' | 'image' | 'document' | 'audio' | 'voice' | 'video' | 'sticker' | 'location' | 'contacts' | 'button' | 'interactive' | 'template' | 'reaction' | 'unsupported';
export interface WaInbound {
  type: 'message'; phoneNumberId: string; from: string | null; bsuid: string | null; profileName: string | null; wamid: string; at: Date; kind: WaKind;
  /** The text, or a photo's or document's caption, or the title of a tapped button. */
  text: string | null;
  /** A photo, document, voice note, video or sticker: Meta's id of the file (downloaded once by the worker), the declared type and size. */
  media: { id: string | null; mime: string | null; size: number | null } | null;
  /** The message this one replies to (our message, for a tapped button). */
  replyTo: string | null;
  /** The id of a tapped button (our own id: quote:<id>:<version>:<hash>:accept|ask). */
  buttonId: string | null;
}
export interface WaStatus { type: 'status'; phoneNumberId: string; wamid: string; status: 'sent' | 'delivered' | 'read' | 'failed'; at: Date; error: string | null }
export interface WaChange { type: 'edit' | 'revoke'; phoneNumberId: string; wamid: string; at: Date; text: string | null }
/** A template's state at Meta: its status, its category (only as Meta reports it, never assumed) or its quality rating; each event carries one or more of them. */
export interface WaTemplateUpdate { type: 'template'; name: string; language: string; status?: 'approved' | 'pending' | 'rejected' | 'paused' | 'disabled'; category?: 'utility' | 'marketing' | 'authentication' | null; quality?: 'green' | 'yellow' | 'red' | 'unknown' }
export interface WaAccountUpdate { type: 'account'; restricted: boolean }
export type WaEvent = WaInbound | WaStatus | WaChange | WaTemplateUpdate | WaAccountUpdate;
export interface Parsed { events: WaEvent[]; skipped: number }

export const MAX_UPDATES = 1000;
const s = (v: unknown, max = 4096): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);
const id = (v: unknown): string | null => { const x = s(v, 200); return x && /^[A-Za-z0-9=+/._:-]{1,200}$/.test(x) ? x : null; };
const digits = (v: unknown): string | null => { const x = s(v, 30); return x && /^\+?\d{6,20}$/.test(x) ? x.replace(/^\+/, '') : null; };
const when = (v: unknown): Date | null => { const n = Number(v); return Number.isFinite(n) && n > 1e9 && n < 1e11 ? new Date(n * 1000) : null; };
const obj = (v: unknown): Record<string, any> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const KINDS = new Set(['text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'contacts', 'button', 'interactive', 'reaction']);

function message(m: Record<string, any>, phoneNumberId: string, contacts: Map<string, { name: string | null; bsuid: string | null }>): WaEvent | null {
  const wamid = id(m.id), at = when(m.timestamp);
  if (!wamid || !at) return null;
  const type = s(m.type, 40) ?? 'unsupported';
  if (type === 'edit' || type === 'revoke') {
    const e = obj(m[type]) ?? {};
    const orig = id(e.original_message_id ?? e.message_id ?? obj(m.context)?.id);
    if (!orig) return null;
    return { type, phoneNumberId, wamid: orig, at, text: type === 'edit' ? s(obj(obj(e.message)?.text)?.body ?? obj(e.text)?.body) : null };
  }
  const from = digits(m.from);
  const bsuid = id(m.user_id ?? m.from_user_id);
  if (!from && !bsuid) return null;
  const who = contacts.get(from ?? '') ?? contacts.get(bsuid ?? '') ?? { name: null, bsuid: null };
  const kind: WaKind = !KINDS.has(type) ? 'unsupported' : type === 'audio' && obj(m.audio)?.voice === true ? 'voice' : (type as WaKind);
  let text: string | null = null, buttonId: string | null = null, media: WaInbound['media'] = null;
  switch (type) {
    case 'text': text = s(obj(m.text)?.body); break;
    case 'image': case 'document': case 'video': case 'audio': case 'sticker': {
      const o = obj(m[type]) ?? {};
      text = s(o.caption);
      media = { id: id(o.id), mime: s(o.mime_type, 100)?.split(';')[0]!.trim().toLowerCase() ?? null, size: Number.isFinite(Number(o.file_size)) ? Number(o.file_size) : null };
      break;
    }
    case 'button': { const b = obj(m.button) ?? {}; text = s(b.text, 200); buttonId = id(b.payload); break; }
    case 'interactive': {
      const i = obj(m.interactive) ?? {};
      const r = obj(i.button_reply) ?? obj(i.list_reply);
      if (r) { text = s(r.title, 200); buttonId = id(r.id); }
      break;
    }
    case 'location': { const l = obj(m.location) ?? {}; text = [s(l.name, 200), s(l.address, 400)].filter(Boolean).join(', ') || null; break; }
    default: break;
  }
  return { type: 'message', phoneNumberId, from, bsuid: who.bsuid ?? bsuid, profileName: who.name, wamid, at, kind, text, media, replyTo: id(obj(m.context)?.id), buttonId };
}

const STATUS = new Set(['sent', 'delivered', 'read', 'failed']);
const TEMPLATE_STATUS: Record<string, WaTemplateUpdate['status']> = { APPROVED: 'approved', PENDING: 'pending', REJECTED: 'rejected', PAUSED: 'paused', DISABLED: 'disabled', FLAGGED: 'paused', IN_APPEAL: 'pending' };

/** The events of one webhook body for the line `phoneNumberId`. */
export function parseWebhook(body: unknown, phoneNumberId: string): Parsed {
  const out: WaEvent[] = [];
  let skipped = 0, n = 0;
  const root = obj(body);
  if (!root || root.object !== 'whatsapp_business_account') return { events: [], skipped: 1 };
  for (const entry of arr(root.entry)) {
    for (const change of arr(obj(entry)?.changes)) {
      if (++n > MAX_UPDATES) { skipped++; continue; }
      try {
        const c = obj(change);
        const field = s(c?.field, 80);
        const v = obj(c?.value) ?? {};
        if (field === 'messages') {
          const pid = s(obj(v.metadata)?.phone_number_id, 40);
          if (pid !== phoneNumberId) { skipped++; continue; }   // another number's update: ignored
          const contacts = new Map<string, { name: string | null; bsuid: string | null }>();
          for (const k of arr(v.contacts)) { const o = obj(k); const w = digits(o?.wa_id) ?? id(o?.user_id); if (w) contacts.set(w, { name: s(obj(o?.profile)?.name, 200), bsuid: id(o?.user_id) }); }
          for (const m of arr(v.messages)) { const e = obj(m) ? message(obj(m)!, pid, contacts) : null; if (e) out.push(e); else skipped++; }
          for (const st of arr(v.statuses)) {
            const o = obj(st);
            const wamid = id(o?.id), at = when(o?.timestamp), status = s(o?.status, 20);
            if (!wamid || !at || !status || !STATUS.has(status)) { skipped++; continue; }
            const err = obj(arr(o?.errors)[0]);   // Meta's error code is a NUMBER (131047); found against the round 4.5 stand-in (it was dropped when only a string was read)
            out.push({ type: 'status', phoneNumberId: pid, wamid, at, status: status as WaStatus['status'], error: err ? `${typeof err.code === 'number' && Number.isInteger(err.code) ? String(err.code) : (s(err.code, 12) ?? '')} ${s(err.title, 120) ?? ''}`.trim().slice(0, 200) || null : null });
          }
        } else if (field === 'message_template_status_update' || field === 'template_category_update' || field === 'message_template_quality_update') {
          // K1 (WHATSAPP-TEMPLATES): the status, the category Meta gives (a re-classification) and the quality rating, each read as Meta reports it
          const name = s(v.message_template_name, 64), language = s(v.message_template_language, 10);
          if (!name || !/^[a-z0-9_]{1,64}$/.test(name) || !language) { skipped++; continue; }
          const catOf = (x: unknown) => { const c = String(x ?? '').toLowerCase(); return c === 'utility' || c === 'marketing' || c === 'authentication' ? c : null; };
          if (field === 'message_template_status_update') {
            const st = TEMPLATE_STATUS[String(v.event ?? '').toUpperCase()];
            if (!st) { skipped++; continue; }
            const cat = catOf(v.message_template_category);
            out.push({ type: 'template', name, language, status: st, ...(cat ? { category: cat } : {}) });
          } else if (field === 'template_category_update') {
            const cat = catOf(v.new_category ?? v.category);
            if (!cat) { skipped++; continue; }
            out.push({ type: 'template', name, language, category: cat });
          } else {
            const q = String(v.new_quality_score ?? v.quality_score ?? '').toLowerCase();
            if (!['green', 'yellow', 'red', 'unknown'].includes(q)) { skipped++; continue; }
            out.push({ type: 'template', name, language, quality: q as 'green' | 'yellow' | 'red' | 'unknown' });
          }
        } else if (field === 'account_update') {
          const ev = String(v.event ?? '').toUpperCase();
          out.push({ type: 'account', restricted: /RESTRICT|DISABLE|BAN|VIOLATION|FLAGGED/.test(ev) });
        } else skipped++;
      } catch { skipped++; }
    }
  }
  return { events: out, skipped };
}
