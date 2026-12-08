// The WhatsApp STAFF LINE (round 4.4; decision 67; docs/records/WHATSAPP-RECONCILE.md 4.4): a coordinator or a Manager links their own number with a one-time code; the line copies the alerts they switched
// on (ALERTS-QUIET: only while someone waits on them), answers their questions through Aqeel (in the API) and shows confirm buttons that the person presses. It never writes to a customer.
// Separate from the customer line (../whatsapp): it shares only the sealing keys, the signature check, Meta's payload reader and the message shape (apps/api/test/no-auto-send.unit.test.ts).
export * from './templates.ts';
export * from './rules.ts';
export * from './identity.ts';
export * from './events.ts';
export * from './press.ts';
export * from './door.ts';
export * from './graph.ts';
export * from './dispatch.ts';
export * from './ask.ts';
