// Every instruction string sent to a model, by id. The code stays the source of the text (cassettes are keyed on it); prompts/<id>/v<N>.md holds the same exact text, and a unit test fails if they differ.
// To change a prompt on purpose: change the code, run `pnpm prompts:export` (it writes the next version file and the manifest), then re-record.
import { ANSWER_INSTRUCTIONS as CUSTOMER_ANSWER } from '../../packages/answers/src/read/reader.ts';
import { ANSWER_INSTRUCTIONS as AQEEL_ANSWER, guideAnswerInstructions } from '../../packages/aqeel/src/present.ts';
import { PLAN_INSTRUCTIONS } from '../../packages/aqeel/src/plan.ts';
import { POLISH_INSTRUCTIONS } from '../../packages/aqeel/src/polish.ts';
import { ENQUIRY_INSTRUCTIONS } from '../../packages/intake/src/read/enquiry.ts';
import { CLASSIFY_INSTRUCTIONS } from '../../packages/intake/src/read/classify.ts';
import { PLAIN_REQUEST_INSTRUCTIONS } from '../../packages/intake/src/read/plain-request.ts';
import { MOOD_INSTRUCTIONS } from '../../packages/signals/src/read/mood.ts';
import { QUOTE_INSTRUCTIONS } from '../../packages/sourcing/src/quote/model.ts';
import { VISION_QUOTE_INSTRUCTIONS, VISION_QUOTE_SECOND_INSTRUCTIONS } from '../../packages/vision/src/model.ts';
import { VISION_ENQUIRY_INSTRUCTIONS, VISION_ENQUIRY_SECOND_INSTRUCTIONS } from '../../packages/vision/src/enquiry.ts';
import { PREFLIGHT_INSTRUCTIONS, PREFLIGHT_TASK } from '../scripts/lib/preflight-task.ts';

export interface PromptEntry { id: string; task: string; what: string; text: string }
export const PROMPTS: PromptEntry[] = [
  { id: 'enquiry', task: 'enquiry', what: 'reads a customer mail as an enquiry (route, cargo, dates)', text: ENQUIRY_INSTRUCTIONS },
  { id: 'mail-classify', task: 'mail-classify', what: 'says what kind of mail an unclear mail is', text: CLASSIFY_INSTRUCTIONS },
  { id: 'plain-request', task: 'plain-request', what: 'reads a colleague\'s pasted request for a quotation', text: PLAIN_REQUEST_INSTRUCTIONS },
  { id: 'customer-answer', task: 'customer-answer', what: 'reads a customer\'s reply to a quotation (intent and values)', text: CUSTOMER_ANSWER },
  { id: 'mood-read', task: 'mood-read', what: 'labels the customer\'s own words (urgent, reminder, unhappy)', text: MOOD_INSTRUCTIONS },
  { id: 'partner-quote', task: 'partner-quote', what: 'reads a freight partner\'s reply to a rate request', text: QUOTE_INSTRUCTIONS },
  { id: 'vision-read-quote', task: 'vision-read', what: 'reads pictures of a partner\'s rate reply', text: VISION_QUOTE_INSTRUCTIONS },
  { id: 'vision-read-enquiry', task: 'vision-read', what: 'reads pictures of a customer\'s request for a quote', text: VISION_ENQUIRY_INSTRUCTIONS },
  { id: 'vision-read-quote-second', task: 'vision-read-second', what: 'the second, independent reading of a partner\'s rate picture (round 4.0): compared with the first, never picked', text: VISION_QUOTE_SECOND_INSTRUCTIONS },
  { id: 'vision-read-enquiry-second', task: 'vision-read-second', what: 'the second, independent reading of a customer\'s request picture (round 4.0): compared with the first, never picked', text: VISION_ENQUIRY_SECOND_INSTRUCTIONS },
  { id: 'aqeel-plan', task: 'aqeel-plan', what: 'Aqeel planner: picks tools from the frozen catalogue', text: PLAN_INSTRUCTIONS },
  { id: 'aqeel-answer', task: 'aqeel-answer', what: 'Aqeel writes the answer from tool results', text: AQEEL_ANSWER },
  { id: 'aqeel-answer-guide', task: 'aqeel-answer', what: 'the same, with the guide-names addendum (used when guide passages are present)', text: guideAnswerInstructions() },
  { id: 'aqeel-polish', task: 'aqeel-polish', what: 'Aqeel rewrites a note into a paragraph', text: POLISH_INSTRUCTIONS },
  { id: 'preflight', task: PREFLIGHT_TASK, what: 'the recording run\'s pre-flight: one synthetic connection check before any recording (tools/scripts/preflight.ts; never recorded)', text: PREFLIGHT_INSTRUCTIONS },
];
