import { extractText } from '@spot/filetext';

/** The text layer of an attachment (PDF, Word, Excel). A file with no text, or a type Spot cannot open yet, counts as unreadable (`scanned`): the picture reader takes those. Shared by the worker's intake and the "Make an RFQ from it" route. */
export const readAttachmentText = async (a: { filename: string; mime: string; bytes: Uint8Array }): Promise<{ text: string; scanned: boolean }> => {
  const r = await extractText(a);
  // round 5.1b: a PDF with a page that goes as an image (a table not rebuilt with confidence, or a page with no text) counts as unreadable here too, so the picture reader takes the file
  return { text: r.text, scanned: r.scanned || !r.text.trim() || !!r.imagePages?.length };
};
