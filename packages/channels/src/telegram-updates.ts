/**
 * Telegram updates to the chat's InboundMessage (docs/TELEGRAM-PLAN.md, T4). Pure.
 *
 * Only a person writing to the bot in a private chat is a message: bots, groups, channels and updates without a sender
 * are dropped (null). Ids are `<chat_id>:<message_id>` (unique across chats), a tap is `cb:<callback_query.id>`, and a
 * quoted reply or a tap carries the id of the message it was made on.
 */
import { callbackProviderId, messageProviderId, unpackButtonId } from './telegram-ids.ts';
import type { InboundContent, InboundMessage } from './types.ts';

interface TgUser { id?: number; is_bot?: boolean }
interface TgChat { id?: number; type?: string }
interface TgPhotoSize { file_id?: string; file_unique_id?: string; width?: number; height?: number; file_size?: number }
interface TgButton { text?: string; callback_data?: string }
export interface TgMessage {
  message_id?: number; date?: number; from?: TgUser; chat?: TgChat; text?: string; caption?: string;
  reply_to_message?: { message_id?: number };
  document?: { file_id?: string; file_unique_id?: string; file_name?: string; mime_type?: string; file_size?: number };
  photo?: TgPhotoSize[];
  voice?: { file_id?: string; file_unique_id?: string; mime_type?: string };
  audio?: { file_id?: string; file_unique_id?: string; mime_type?: string };
  reply_markup?: { inline_keyboard?: TgButton[][] };
  [k: string]: unknown;
}
export interface TgUpdate {
  update_id?: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  callback_query?: { id?: string; from?: TgUser; data?: string; message?: TgMessage };
  [k: string]: unknown;
}

const isUserId = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
/** What a person sends that is not text, a file or a voice note, by the key Telegram uses for it. */
const OTHER_KINDS = ['sticker', 'contact', 'location', 'venue', 'video', 'video_note', 'animation', 'poll', 'dice', 'game'];

/** "/status MRS-4448" and "/status@marsa_bot MRS-4448" are the chat's "status MRS-4448". Other text is left alone. */
const normaliseCommand = (t: string) => t.replace(/^\/status(?:@\w+)?(?=\s|$)/i, 'status');

/** The largest size of a photo: Telegram sends several. */
function largest(sizes: TgPhotoSize[]): TgPhotoSize | null {
  const ok = sizes.filter((s) => str(s.file_id));
  return ok.sort((a, b) => (b.file_size ?? (b.width ?? 0) * (b.height ?? 0)) - (a.file_size ?? (a.width ?? 0) * (a.height ?? 0)))[0] ?? null;
}

function contentOf(m: TgMessage): InboundContent {
  if (str(m.text)) return { type: 'text', text: normaliseCommand(m.text!) };
  const caption = str(m.caption);
  if (m.document && str(m.document.file_id)) {
    const d = m.document;
    return { type: 'file', mediaId: d.file_id!, filename: str(d.file_name), mimeType: str(d.mime_type), caption };
  }
  if (Array.isArray(m.photo) && m.photo.length) {
    const p = largest(m.photo);
    if (p) return { type: 'file', mediaId: p.file_id!, filename: `photo-${str(p.file_unique_id) ?? p.file_id!.slice(0, 16)}.jpg`, mimeType: 'image/jpeg', caption };
  }
  const audio = m.voice ?? m.audio;
  if (audio && str(audio.file_id)) return { type: 'audio', mediaId: audio.file_id!, mimeType: str(audio.mime_type) };
  return { type: 'other', providerType: OTHER_KINDS.find((k) => k in m) ?? 'unknown' };
}

/** The message as a chat message from a person in a private chat, or null when it is not one. */
function privateMessage(m: TgMessage | undefined): { chat: number; from: number; id: number } | null {
  if (!m || m.chat?.type !== 'private' || !isUserId(m.chat.id) || !isUserId(m.from?.id) || m.from?.is_bot) return null;
  if (typeof m.message_id !== 'number') return null;
  return { chat: m.chat.id, from: m.from.id, id: m.message_id };
}

/**
 * One update as a chat message, or null when there is none to handle. `now` stands in for the time of a button tap,
 * which Telegram does not date.
 */
export function parseTelegramUpdate(update: TgUpdate, now: Date = new Date()): InboundMessage | null {
  const cb = update.callback_query;
  if (cb) {
    // The message a tap is made on is the bot's own card, so only its chat is checked: private, and the person's own.
    const cm = cb.message;
    const id = str(cb.id), data = str(cb.data);
    if (!cm || cm.chat?.type !== 'private' || !isUserId(cm.chat.id) || typeof cm.message_id !== 'number') return null;
    if (!id || !data || !isUserId(cb.from?.id) || cb.from.is_bot || cb.from.id !== cm.chat.id) return null;
    const p = { chat: cm.chat.id, id: cm.message_id };
    const unpacked = unpackButtonId(data);
    // The card's own button text, so the chat can show what was tapped.
    const title = cb.message?.reply_markup?.inline_keyboard?.flat().find((b) => b.callback_data === data)?.text ?? '';
    return {
      kind: 'telegram', from: String(cb.from.id), providerMessageId: callbackProviderId(id), at: now,
      replyTo: messageProviderId(p.chat, p.id), content: { type: 'button', id: unpacked, title },
    };
  }
  const edited = !update.message && !!update.edited_message;
  const m = update.message ?? update.edited_message;
  const p = privateMessage(m);
  if (!m || !p) return null;
  return {
    kind: 'telegram', from: String(p.from), providerMessageId: messageProviderId(p.chat, p.id),
    at: typeof m.date === 'number' ? new Date(m.date * 1000) : now,
    replyTo: typeof m.reply_to_message?.message_id === 'number' ? messageProviderId(p.chat, m.reply_to_message.message_id) : null,
    content: edited ? { type: 'other', providerType: 'edited_message' } : contentOf(m),
  };
}

/** `/start <token>`: the deep-link payload, or null for anything else. A bare /start has no token (null). */
export function startToken(update: TgUpdate): string | null {
  const m = update.message;
  if (!privateMessage(m) || !str(m!.text)) return null;
  const match = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{1,64})\s*$/.exec(m!.text!);
  return match ? match[1]! : null;
}

/** True for any /start (with or without a token): the poll loop answers it itself, never the chat. */
export const isStart = (update: TgUpdate) => !!update.message && /^\/start(?:@\w+)?(?:\s|$)/.test(update.message.text ?? '') && !!privateMessage(update.message);

/** The callback query id of a tap (to be answered straight away), or null. */
export const callbackQueryId = (update: TgUpdate): string | null => str(update.callback_query?.id);

/** True for /clear in a private chat: the poll loop handles it itself (it wipes the chat window and resets the card state). */
export const isClear = (update: TgUpdate) => !!update.message && /^\/clear(?:@\w+)?\s*$/i.test(update.message.text ?? '') && !!privateMessage(update.message);
