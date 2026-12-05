/**
 * The common mailbox in Cc of a reply (DECISIONS 4, 30; the owner's ruling of step 3c): a reply to mail that sits in the common mailbox is sent from the person's OWN mailbox (the common one never sends),
 * and the common mailbox's address is in Cc by default so the repository keeps the thread. Until the ask-once choice 5 ("put the common mailbox in Cc by default, or not", built in step 3d) exists
 * this is a constant behind one function; step 3d replaces the BODY of `ccCommonByDefault` with the person's saved answer and nothing else changes.
 */
export const COMMON_CC_DEFAULT = true;
export async function ccCommonByDefault(_userId: string): Promise<boolean> {
  return COMMON_CC_DEFAULT;
}
