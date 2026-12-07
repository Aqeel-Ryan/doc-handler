// Sentences shared by every instruction sent to a model (round 3.3, PROMPT-AUDIT F4 and the name shield's P1). A prompt is built from these at load time; the built text is what is versioned
// in prompts/<id>/v<N>.md, so changing a sentence here changes every prompt that holds it (a new version of each, and a re-recording). Pure: no imports.

/**
 * P1 (decision 28, name shielding): names, addresses and numbers reach the model as placeholders that say whose they are and nothing else (`<KIND>[_<WHAT>]_<n>`, kernel
 * placeholder.ts; NAME-SHIELD.md 16), and the gateway restores only the placeholders it issued. The model is told what the kinds mean, to copy them exactly and never to make one.
 */
export const PLACEHOLDER_SENTENCE = 'Names, email addresses, phone numbers and web domains may appear as placeholders such as CUSTOMER_1, CUSTOMER_PERSON_1, PARTNER_EMAIL_2, COLLEAGUE_1, OWN_COMPANY_1 or OUTSIDE_EMAIL_1. The first word says whose it is: CUSTOMER is a customer, PARTNER a freight partner, COLLEAGUE or OWN_COMPANY our own company and its staff, OUTSIDE anyone else. Copy a placeholder exactly as written (same letters, underscores and number) wherever you copy the text it stands in, and never make up a placeholder that is not in the text.';
