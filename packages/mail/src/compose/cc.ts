import { choiceValue, type ChoiceContext } from '@spot/kernel';

/**
 * The common mailbox in Cc of a reply (DECISIONS 4, 30; the owner's ruling of step 3c): a reply to mail that sits in the common mailbox is sent from the person's OWN mailbox (the common one never sends),
 * and the common mailbox's address is in Cc by default so the repository keeps the thread. Since step 3d this is the person's saved answer to ask-once choice 5 (packages/kernel/src/choices.ts);
 * COMMON_CC_DEFAULT is only what it was before the choice existed, and is what applies until the person has answered.
 */
export const COMMON_CC_DEFAULT = true;
export async function ccCommonByDefault(userId: string, ctx: ChoiceContext = {}): Promise<boolean> {
  return (await choiceValue(ctx, userId, 'cc_common')) === 'yes';
}
