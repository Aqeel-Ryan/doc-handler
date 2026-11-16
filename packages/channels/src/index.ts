// Chat channels for the agent prototype (docs/plans/AGENT-PROTOTYPE.md, D-46): the port, the simulator and WhatsApp Cloud API adapters, the webhook, storage.
export * from './types.ts';
export { WhatsAppCloud, toGraphPayload, whatsAppConfigFromEnv, type WhatsAppCloudConfig, type WhatsAppEnvConfig } from './whatsapp-cloud.ts';
export { validSignature, challengeAnswer, parseWebhook } from './webhook.ts';
export { SimChannel, simAddress } from './sim.ts';
export {
  addressHash, upsertPersonChannel, tenantForAddress, reachableChannel, channelForUser, recordInbound, recordOutbound, deliveredDecisions, lastCardSent, conversation,
  type PersonChannelRow, type ConversationRow,
} from './store.ts';
