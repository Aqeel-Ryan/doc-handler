import type { Db } from '@spot/db';
import { fetchOriginal as realFetch, type MailItem } from '@spot/mail';

/**
 * The FAKE mail fetch for the browser tests: with E2E_FAKE_MAIL=1 (and NODE_ENV not production) a mail whose provider id starts "e2e-" is answered from here, so no mailbox is contacted:
 * "e2e-gone..." is a mail the mailbox no longer has; any other holds one tiny picture named request-scan.jpg. Registered only by this switch; nothing else sets it (e2e/run.ts does).
 */
export const fakeMailEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_MAIL === '1' && env.NODE_ENV !== 'production';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export async function fakeMailFetch(db: Db, mailboxId: string, providerId: string): Promise<MailItem | null> {
  if (!providerId.startsWith('e2e-')) return realFetch(db, mailboxId, providerId);
  if (providerId.startsWith('e2e-gone')) return null;
  return { attachments: [{ filename: 'request-scan.jpg', mime: 'image/jpeg', size: PNG.length, inline: false, bytes: async () => PNG }] } as unknown as MailItem;
}
