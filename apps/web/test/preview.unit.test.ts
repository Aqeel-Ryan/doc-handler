import { describe, expect, it } from 'vitest';
import { DEADLINE_LABEL } from '../lib/format';
import { previewKind, previewProblem } from '../lib/preview';

describe('what the Review screen can show', () => {
  it('PDFs and browser images are shown; TIFF and others are not', () => {
    expect(previewKind('application/pdf')).toBe('pdf');
    expect(previewKind('image/png')).toBe('image');
    expect(previewKind('image/jpeg')).toBe('image');
    expect(previewKind('image/tiff')).toBe('unsupported');
    expect(previewKind('application/zip')).toBe('unsupported');
  });
  it('a missing type falls back to the file name, and to PDF when there is nothing to go on', () => {
    expect(previewKind(null, 'scan.JPG')).toBe('image');
    expect(previewKind('', 'invoice.pdf')).toBe('pdf');
    expect(previewKind(undefined, null)).toBe('pdf');
    expect(previewKind(undefined, 'x.tif')).toBe('unsupported');
  });
});

describe('when a preview cannot be shown, the words say why', () => {
  it('a file that is not in storage', () => {
    expect(previewProblem('pdf', 'MissingPDFException', 'Missing PDF "http://localhost:3000/api/proxy/documents/x/file".')).toMatch(/stored file .* could not be found/);
    expect(previewProblem('image', '404')).toMatch(/could not be found/);
  });
  it('a damaged, protected or forbidden file', () => {
    expect(previewProblem('pdf', 'InvalidPDFException', 'Invalid PDF structure.')).toMatch(/not a valid PDF, or it is damaged/);
    expect(previewProblem('pdf', 'PasswordException', 'No password given')).toMatch(/password protected/);
    expect(previewProblem('pdf', '403')).toMatch(/may not open this file/);
  });
  it('a kind of file a browser cannot show', () => {
    expect(previewProblem('unsupported', null, null, 'image/tiff')).toBe('TIFF files cannot be shown in the browser.');
  });
  it('never exposes a raw address or exception text', () => {
    for (const m of [previewProblem('pdf', 'MissingPDFException', 'Missing PDF "http://localhost:3000/x"'), previewProblem('pdf', 'Weird', 'at Object.eval (webpack://x)')]) expect(m).not.toMatch(/http|webpack|Exception/);
  });
});

describe('the cut-off and arrival labels follow the same wording', () => {
  it('spelled out where the field label is', () => {
    expect(DEADLINE_LABEL.eta_pod).toBe('ETA at port of discharge');
    expect(DEADLINE_LABEL.eta_final).toBe('ETA at final destination');
    expect(DEADLINE_LABEL.doc_cutoff).toBe('Documentation cut-off');
  });
});
