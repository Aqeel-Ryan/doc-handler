/** Ask-once choices as the API gives them (GET /me/choices/pending): the words come from the server's fixed list in both languages. */
export interface ChoiceOptionText { value: string; label: { en: string; ar: string }; line: { en: string; ar: string } }
export interface PendingChoice { key: string; n: number; question: { en: string; ar: string }; options: ChoiceOptionText[] }
export interface MyChoice extends PendingChoice { value: string }
export interface PendingAnswer { choices: PendingChoice[]; values: Record<string, string> }
/** The keys a screen asks about, by place (the same names as packages/kernel/src/choices.ts). */
export const ASK_ON_REPLY = ['footer_on_replies'] as const;
export const ASK_ON_COMMON_REPLY = ['cc_common', 'footer_on_replies'] as const;
export const ASK_ON_QUOTATION = ['quotation_routing'] as const;
