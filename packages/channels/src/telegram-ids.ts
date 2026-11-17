/**
 * Telegram ids (docs/TELEGRAM-PLAN.md, contracts). Pure.
 *
 * Provider ids: a message's id is unique only within its chat, so the adapter makes every one unique across chats:
 * `<chat_id>:<message_id>` for a message, `cb:<callback_query.id>` for a button tap.
 *
 * Button data: Telegram's callback_data is at most 64 bytes, and the chat's button ids hold UUIDs (36 bytes each).
 * Every canonical lower-case UUID in an id is packed to `~` plus its 16 bytes in base64url (23 characters) and
 * unpacked on the way back, with no storage. The longest id the chat builds, the intake row
 * (intake:batch:<uuid>:<uuid|later>), packs to 60 bytes.
 */
import { ChannelError } from './types.ts';

export const CALLBACK_DATA_MAX_BYTES = 64;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const PACKED = /~([A-Za-z0-9_-]{22})/g;

const pack = (uuid: string) => `~${Buffer.from(uuid.replace(/-/g, ''), 'hex').toString('base64url')}`;
function unpack(b64: string): string {
  const h = Buffer.from(b64, 'base64url').toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The callback_data for a button id. Throws a ChannelError when the id cannot be carried (a `~`, or over 64 bytes). */
export function packButtonId(id: string): string {
  if (id.includes('~')) throw new ChannelError(`button id "${id}" holds a "~", which Telegram packing reserves`);
  const packed = id.replace(UUID, pack);
  const bytes = Buffer.byteLength(packed, 'utf8');
  if (bytes > CALLBACK_DATA_MAX_BYTES) throw new ChannelError(`button id "${id}" packs to ${bytes} bytes; Telegram allows ${CALLBACK_DATA_MAX_BYTES}`);
  return packed;
}

/** The chat's button id for the callback_data a tap brought back. */
export const unpackButtonId = (data: string): string => data.replace(PACKED, (_m, b64: string) => unpack(b64));

/** The provider id of a message: unique across chats. */
export const messageProviderId = (chatId: number | string, messageId: number | string) => `${chatId}:${messageId}`;
/** The provider id of a button tap. */
export const callbackProviderId = (callbackQueryId: string) => `cb:${callbackQueryId}`;

/** A Telegram user id as the registry holds it: decimal digits (plan: Address). */
export const TELEGRAM_ADDRESS = /^[1-9][0-9]{0,19}$/;

/** deleteMessages takes at most this many ids per call. */
export const DELETE_BATCH = 100;
/** A /clear never deletes more than this many messages (20 calls). */
export const CLEAR_MAX_MESSAGES = 2000;
/** Ids tried before the oldest logged message: what came before the log (the /start, the link confirmation). */
export const CLEAR_LOOKBACK = 20;

/**
 * The message ids /clear deletes in one private chat, in batches for deleteMessages. Message ids in a private chat
 * count up with time, so everything from the oldest logged message still inside the delete window up to the /clear
 * itself is deleted, including what the log never held. The CLEAR_LOOKBACK ids before that go first, in a batch of
 * their own, since they may be too old to delete. Ids from other chats and button taps are left out. Pure.
 */
export function clearBatches(chatId: string, loggedProviderIds: string[], clearMessageId: number): number[][] {
  const mine = loggedProviderIds
    .map((p) => /^(-?\d+):(\d+)$/.exec(p))
    .filter((m): m is RegExpExecArray => !!m && m[1] === chatId)
    .map((m) => Number(m[2]))
    .filter((n) => Number.isSafeInteger(n) && n > 0 && n <= clearMessageId);
  const floor = Math.max(clearMessageId - CLEAR_MAX_MESSAGES + 1, 1);
  const from = Math.max(mine.length ? Math.min(...mine) : clearMessageId, floor);
  const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);
  const out: number[][] = [];
  const back = range(Math.max(from - CLEAR_LOOKBACK, floor), from - 1);
  if (back.length) out.push(back);
  for (let start = from; start <= clearMessageId; start += DELETE_BATCH) out.push(range(start, Math.min(start + DELETE_BATCH - 1, clearMessageId)));
  return out;
}
