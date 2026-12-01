import { createPool, type Db } from '@marsa/db';
import type { NoticeMailer } from '@marsa/mail/notice';
import type { Deps } from '@marsa/module-consistency';
import { eraseDueTrials, sendModuleWarnings, sendTrialWarnings } from '@marsa/module-workflow';

/**
 * The trial's life in the worker (docs/guides/trials.md): the two warning emails (the last trial day, and 48 hours before erasure) are always sent when a mailer exists; the ERASURE is behind
 * TRIAL_ERASE_ENABLED=on (off by default) and uses the OWNER database connection, DATABASE_OWNER_URL, which must come from a secret (never a file in the image). With the flag off no data is
 * ever erased by the worker, and the scheduled script (pnpm trials:erase) is the alternative.
 */
export interface TrialIo { mailer: NoticeMailer | null; owner?: Db | null; env?: NodeJS.ProcessEnv }

export async function trialLifecycle(deps: Deps, io: TrialIo, now = new Date(), log: (m: string) => void = console.log): Promise<string[]> {
  const env = io.env ?? process.env;
  const out: string[] = [];
  const mail = io.mailer ? (to: string, subject: string, text: string) => io.mailer!.send({ to, subject, text }) : null;
  const w = await sendTrialWarnings(deps.db, now, mail, Math.max(0, Number(env.TRIAL_ERASE_GRACE_HOURS ?? 168)));
  if (w.lastDay || w.erasure || w.failed) out.push(`trial warnings: ${w.lastDay} last-day, ${w.erasure} before erasure${w.failed ? `, ${w.failed} not sent` : ''}`);
  const mw = await sendModuleWarnings(deps.db, now, mail, Math.max(0, Number(env.TRIAL_ERASE_GRACE_HOURS ?? 168)));
  if (mw.trial_3d || mw.trial_1d || mw.trial_ended || mw.grace_ending || mw.failed) out.push(`module warnings: ${mw.trial_3d} at 3 days, ${mw.trial_1d} at 1 day, ${mw.trial_ended} ended, ${mw.grace_ending} before switch-off${mw.failed ? `, ${mw.failed} not sent` : ''}`);
  if (env.TRIAL_ERASE_ENABLED !== 'on') return out;
  const ownerUrl = env.DATABASE_OWNER_URL;
  const owner = io.owner ?? (ownerUrl ? createPool(ownerUrl) : null);
  if (!owner) { log('[trials] erasure is on but DATABASE_OWNER_URL is not set: nothing erased'); return out; }
  try {
    const res = await eraseDueTrials({ app: deps.db, owner, now, graceHours: Math.max(0, Number(env.TRIAL_ERASE_GRACE_HOURS ?? 168)), purgeObject: (k) => deps.store.purge(k), mail, log });
    const done = res.filter((r) => r.erased).length;
    if (res.length) out.push(`trial erasure: ${done} erased, ${res.length - done} not`);
  } finally { if (!io.owner) await owner.end().catch(() => undefined); }
  return out;
}
