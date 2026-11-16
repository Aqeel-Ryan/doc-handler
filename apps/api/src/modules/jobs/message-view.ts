import { jobMessageHash, type JobMessageRow } from '@marsa/module-workflow';

/** A job message as the screens get it: the text, and the hash of exactly that text, which Send must present. */
export const jobMessageView = (m: JobMessageRow) => ({ ...m, content_hash: jobMessageHash(m) });
