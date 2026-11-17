// Chat channels for the agent prototype (docs/AGENT-PROTOTYPE.md, D-46): the port, the simulator and WhatsApp Cloud API adapters, the webhook, storage.
export * from './types.ts';
export { WhatsAppCloud, toGraphPayload, graphBase, whatsAppConfigFromEnv, type WhatsAppCloudConfig, type WhatsAppEnvConfig } from './whatsapp-cloud.ts';
export { WhatsAppMedia, allowedMediaUrl, sha256Matches, MAX_MEDIA_BYTES, type WhatsAppMediaConfig } from './whatsapp-media.ts';
export { validSignature, challengeAnswer, parseWebhook } from './webhook.ts';
export { SimChannel, simAddress, simInbound, SimMedia, putSimMedia, simMediaKey, type SimMediaStore } from './sim.ts';
export {
  BATCH_WINDOW_MS, canMove, batchKeyFor, holdProblems, holdFile, intakeById, latestIntake, batchFiles, sameFileOnChannel, unfiledFiles, fileIntake, markUnfiled,
  rejectIntake, unfiledView, type IntakeState, type ChatIntakeRow, type HoldInput, type UnfiledView,
} from './intake.ts';
export {
  addressHash, upsertPersonChannel, tenantForAddress, reachableChannel, channelForUser, recordInbound, recordOutbound, deliveredDecisions, lastCardSent, conversation,
  cardImageOnChannel, channelsOfUser,
  type PersonChannelRow, type ConversationRow,
} from './store.ts';
