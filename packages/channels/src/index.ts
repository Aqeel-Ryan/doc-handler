// Chat channels for the agent prototype (docs/plans/AGENT-PROTOTYPE.md, D-46): the port, the simulator and WhatsApp Cloud API adapters, the webhook, storage.
export * from './types.ts';
export { WhatsAppCloud, toGraphPayload, graphBase, whatsAppConfigFromEnv, type WhatsAppCloudConfig, type WhatsAppEnvConfig } from './whatsapp-cloud.ts';
export { WhatsAppMedia, allowedMediaUrl, sha256Matches, MAX_MEDIA_BYTES, type WhatsAppMediaConfig } from './whatsapp-media.ts';
export {
  TelegramBot, toTelegramRequest, telegramProblems, publicHttpsUrl, telegramBase, telegramConfigFromEnv, TG_TEXT_MAX, TG_CAPTION_MAX, TG_PHOTO_MAX_BYTES,
  type TelegramBotConfig, type TelegramRequest, type TelegramEnvConfig,
} from './telegram-bot.ts';
export {
  parseTelegramUpdate, startToken, isStart, isClear, callbackQueryId, type TgUpdate, type TgMessage,
} from './telegram-updates.ts';
export { TelegramMedia, allowedTelegramFileUrl, TELEGRAM_MEDIA_MAX_BYTES, type TelegramMediaConfig } from './telegram-media.ts';
export { packButtonId, unpackButtonId, messageProviderId, callbackProviderId, CALLBACK_DATA_MAX_BYTES, TELEGRAM_ADDRESS, clearBatches, DELETE_BATCH, CLEAR_MAX_MESSAGES, CLEAR_LOOKBACK } from './telegram-ids.ts';
export { validSignature, challengeAnswer, parseWebhook } from './webhook.ts';
export { SimChannel, simAddress, simInbound, SimMedia, putSimMedia, simMediaKey, type SimMediaStore } from './sim.ts';
export {
  BATCH_WINDOW_MS, canMove, batchKeyFor, holdProblems, holdFile, intakeById, latestIntake, batchFiles, sameFileOnChannel, unfiledFiles, fileIntake, markUnfiled,
  rejectIntake, unfiledView, type IntakeState, type ChatIntakeRow, type HoldInput, type UnfiledView,
} from './intake.ts';
export {
  addressHash, upsertPersonChannel, tenantForAddress, reachableChannel, channelForUser, recordInbound, recordOutbound, deliveredDecisions, lastCardSent, conversation, clearChannel, SINCE_CLEARED, CLEAR_WINDOW_MS,
  cardImageOnChannel, channelsOfUser, issueLinkToken, claimLinkToken, hashLinkToken, LINK_TOKEN, LINK_TOKEN_TTL_MS, type ClaimResult,
  type PersonChannelRow, type ConversationRow,
} from './store.ts';
