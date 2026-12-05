/**
 * The plain sentences the footer routes answer with (step 3c part 2). Each has an Arabic entry in apps/web/lib/ar-strings.ts and is listed in apps/web/lib/server-strings.ts (the parity test keeps them together).
 * They never carry the footer's own text.
 */
export const FOOTER_TEXT = {
  logoType: 'Only a PNG or JPEG picture can be used as the logo.',
  logoTooBig: 'The logo is larger than 150 KB. Make it smaller, then add it again.',
  logoPixels: 'The logo is larger than 600 by 200 pixels. Make it smaller, then add it again.',
  logoBad: 'That picture could not be read. Use a PNG or JPEG file.',
  logoEmpty: 'The picture is empty.',
  scanUnavailable: 'The logo could not be checked for malware, so it was not kept. Try again in a few minutes.',
  scanRefused: 'The malware scan refused this picture, so it was not kept.',
  tooManyLines: 'A footer has 12 lines at most.',
  htmlTooBig: 'The footer is longer than 20 KB once cleaned. Shorten it, then try again.',
  htmlTooLong: 'That footer is too long to read. Paste a shorter one.',
  htmlEmpty: 'Paste your HTML footer, or choose to write the lines.',
  nothingToSave: 'There is nothing to change.',
  unavailable: 'Your footer’s logo could not be read from file storage, so the mail was not started. Try again in a few minutes.',
  noStorage: 'File storage is not set up, so a logo cannot be kept yet.',
} as const;
export const FOOTER_TEXTS: string[] = Object.values(FOOTER_TEXT);
