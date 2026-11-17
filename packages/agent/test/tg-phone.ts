/**
 * The Telegram side of the walk-through harness (TELEGRAM T7): a fake phone that turns the fixture cases' messages into
 * real Telegram updates, which the real parser (parseTelegramUpdate) reads back. So the cases written once for WhatsApp
 * run through Telegram's ids, button packing and update shapes. Not a test file itself. Nothing here sends anywhere.
 */
import { createHash } from 'node:crypto';
import { packButtonId, parseTelegramUpdate, type InboundMessage, type TgUpdate } from '@marsa/channels';

/** A Telegram message id from any provider id: "<chat>:<n>" keeps its n; anything else (a wamid) hashes to a stable one. */
export function tgMessageId(providerId: string): number {
  const m = /^-?\d+:(\d+)$/.exec(providerId);
  if (m) return Number(m[1]);
  return (parseInt(createHash('sha1').update(providerId).digest('hex').slice(0, 8), 16) % 2_000_000_000) + 1;
}

const BOT = { id: 999, is_bot: true, first_name: 'MARSA' };

/** The Telegram update a person's client would send for one message the fixtures describe. */
export function toTelegramUpdate(m: InboundMessage): TgUpdate {
  const userId = Number(m.from.replace(/^\+/, ''));
  const user = { id: userId, is_bot: false, first_name: 'Sample' };
  const chat = { id: userId, type: 'private', first_name: 'Sample' };
  const base = { message_id: tgMessageId(m.providerMessageId), from: user, chat, date: Math.floor(m.at.getTime() / 1000) };
  const c = m.content;
  const update_id = tgMessageId(`update:${m.providerMessageId}`);
  if (c.type === 'button') {
    const data = packButtonId(c.id);
    return {
      update_id,
      callback_query: {
        id: m.providerMessageId, from: user, data,
        message: { message_id: m.replyTo ? tgMessageId(m.replyTo) : 1, from: BOT, chat, date: base.date, text: 'card', reply_markup: { inline_keyboard: [[{ text: c.title, callback_data: data }]] } },
      },
    };
  }
  const reply = m.replyTo ? { reply_to_message: { message_id: tgMessageId(m.replyTo) } } : {};
  if (c.type === 'text') return { update_id, message: { ...base, text: c.text, ...reply } };
  if (c.type === 'file') {
    const caption = c.caption ? { caption: c.caption } : {};
    // A document keeps its name; a nameless picture is a Telegram photo.
    if (c.filename) return { update_id, message: { ...base, ...reply, ...caption, document: { file_id: c.mediaId, file_unique_id: c.mediaId, file_name: c.filename, ...(c.mimeType ? { mime_type: c.mimeType } : {}) } } };
    return { update_id, message: { ...base, ...reply, ...caption, photo: [{ file_id: c.mediaId, file_unique_id: c.mediaId, width: 1280, height: 720 }] } };
  }
  if (c.type === 'audio') return { update_id, message: { ...base, ...reply, voice: { file_id: c.mediaId, file_unique_id: c.mediaId, ...(c.mimeType ? { mime_type: c.mimeType } : {}) } } };
  return { update_id, message: { ...base, ...reply, sticker: { file_id: 'sticker', file_unique_id: 'sticker', type: 'regular' } } };
}

/** Messages from the fixtures as the Telegram parser reads them. A message the parser drops (a group, a bot) is dropped. */
export function viaTelegram(msgs: InboundMessage[]): InboundMessage[] {
  return msgs.flatMap((m) => {
    const parsed = parseTelegramUpdate(toTelegramUpdate(m), m.at);
    return parsed ? [parsed] : [];
  });
}
