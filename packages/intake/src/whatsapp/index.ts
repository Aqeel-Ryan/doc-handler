// The WhatsApp CUSTOMER LINE (round 4.3; decisions 27, 33, 67 to 70; docs/records/WHATSAPP-RECONCILE.md 4.3). Customers' chats come into the inbox: stored sealed, sorted by rules, shown in the one list.
// Nothing in this folder sends, claims, records an outcome or reaches a mail door (apps/api/test/no-auto-send.unit.test.ts walks every folder named "whatsapp"): a person's press does that, in the API.
export * from './keys.ts';
export * from './signature.ts';
export * from './payload.ts';
export * from './rules.ts';
export * from './store.ts';
export * from './process.ts';
export * from './chats.ts';
export * from './purge.ts';
export * from './transport.ts';
export * from './outgoing.ts';
export * from './media.ts';
export * from './account.ts';
export * from './stops.ts';
