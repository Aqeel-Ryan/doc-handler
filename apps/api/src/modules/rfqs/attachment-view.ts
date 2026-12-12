import { mailGate } from '../../common/mail-access.ts';
import { fetchOriginal as realFetch } from '@spot/mail';
import { sniff } from '@spot/vision';
import type { Deps } from '../../common/deps.ts';
import { Coded } from '../../common/errors.ts';
import { fakeMailEnabled, fakeMailFetch } from './fake-mail.ts';

/**
 * One attachment of a customer's mail, to look at beside the values read from it. The mail is fetched from its mailbox now and the bytes stay in memory for this one answer:
 * nothing is written to the database, the object store or a file. Only a picture or a PDF, as the BYTES say (never HTML or SVG), size-capped and malware-scanned first.
 */
export const ATTACHMENT_MAX_BYTES = 15 * 1024 * 1024;
const VIEWABLE: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };

const gone = () => new Coded(404, 'mail_gone', 'The attachment could not be fetched: open it in your mailbox.');

export async function loadMailAttachment(deps: Deps, mailboxId: string, providerId: string, filename: string): Promise<{ bytes: Uint8Array; mime: string }> {
  await mailGate(deps, mailboxId);   // decision 74
  const fetchMail = deps.fetchOriginal ?? (fakeMailEnabled() ? fakeMailFetch : realFetch);
  const item = await fetchMail(deps.db, mailboxId, providerId).catch(() => null);
  const a = item?.attachments.find((x) => x.filename === filename);
  if (!a) throw gone();
  const tooLarge = () => new Coded(413, 'too_large', 'The attachment is too large to show here: open it in your mailbox.');
  if (a.size > ATTACHMENT_MAX_BYTES) throw tooLarge();
  const bytes = await a.bytes().catch(() => null);
  if (!bytes) throw gone();
  if (bytes.length > ATTACHMENT_MAX_BYTES) throw tooLarge();
  const mime = VIEWABLE[sniff(bytes) ?? ''];
  if (!mime) throw new Coded(415, 'not_viewable', 'Only a picture or a PDF can be shown here: open it in your mailbox.');
  const scan = await deps.scanner?.scan(bytes).catch(() => null);
  if (!scan) throw new Coded(503, 'scan_unavailable', 'The attachment could not be checked for malware, so it is not shown: open it in your mailbox.');
  if (!scan.clean) throw new Coded(422, 'refused_malware', 'The malware scan refused this attachment, so it is not shown.');
  return { bytes, mime };
}
