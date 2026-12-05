import { extractText } from '@spot/filetext';

/** The text layer of an attachment (PDF, Word, Excel). A file with no text, or a type Spot cannot open yet, counts as unreadable (`scanned`): the picture reader takes those. Shared by the worker's intake and the "Make an RFQ from it" route. */
export const readAttachmentText = async (a: { filename: string; mime: string; bytes: Uint8Array }): Promise<{ text: string; scanned: boolean }> => {
  const r = await extractText(a);
  return { text: r.text, scanned: r.scanned || !r.text.trim() };
};
