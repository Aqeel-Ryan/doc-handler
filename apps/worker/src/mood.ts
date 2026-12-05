// Urgency and mood from the customer's own words (decision 37 item 3): the ONE place outside packages/signals that calls readMood. The intake (packages/intake) knows only the `MoodHook` type and imports
// nothing of the reader; this file builds the hook the worker hands it. A customer mail linked to an RFQ is read in memory (the text as the provider gave it: readMood strips quoted history itself) and what
// comes back is saved by saveMood against the rfq_mail_ref id. Nothing here sends or changes a mailbox. A failed or empty reading changes nothing and never breaks the intake (the intake also runs the hook in a savepoint).
import type { JsonReader, JsonTask } from '@spot/kernel';
import type { MoodHook } from '@spot/intake/service';
import { readMood, type MoodLanguage } from '@spot/signals';
import { saveMood } from '@spot/signals/service';

/** A company's cap on mood readings (each is one short call on the small tier). A reading that saved nothing is not counted: the cap is on what was read in the last hour. */
export const MOOD_MAX_PER_HOUR = (env: NodeJS.ProcessEnv = process.env): number => Math.max(0, Math.floor(Number(env.MOOD_MAX_PER_HOUR ?? 200)) || 200);

/** A hint for the model only: the mail's script. */
export function languageHint(text: string): MoodLanguage {
  const ar = (text.match(/[؀-ۿ]/g) ?? []).length, la = (text.match(/[A-Za-z]/g) ?? []).length;
  return !ar && !la ? null : ar > la * 2 ? 'ar' : la > ar * 2 ? 'en' : 'both';
}

export function moodHook(reader: JsonReader | null, env: NodeJS.ProcessEnv = process.env): MoodHook | undefined {
  if (!reader) return undefined;
  return async (tx, input) => {
    const recent = Number((await tx.query(`SELECT count(DISTINCT mail_ref)::int AS n FROM rfq_signal WHERE created_at > now() - interval '1 hour'`)).rows[0]?.n ?? 0);
    if (recent >= MOOD_MAX_PER_HOUR(env)) return;   // the company's cap: nothing is read, nothing is shown
    const read = await readMood(reader, { rfqId: input.rfqId, mailText: input.mailText, language: languageHint(input.mailText), earlierCustomerMails: input.earlierCustomerMails }).catch(() => null);
    if (!read) return;   // null = nothing known: nothing is saved, nothing is shown
    await saveMood(tx, { rfqId: input.rfqId, mailRef: input.mailRef, read });
  };
}

/**
 * The browser tests' MOOD READER (apps/worker, only with E2E_FAKE_MOOD=1 and NODE_ENV not production; e2e/run.ts sets it): no model is called. It answers ONLY the mood task, with a fixed rule: the first
 * sentence of the mail that holds "urgent" or "عاجل" is an urgent label, copied from the mail as the real checks require; a mail with no such sentence is calm. Every check after it (grounding,
 * price words, one label per kind) still runs on its answer.
 */
export const fakeMoodEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_MOOD === '1' && env.NODE_ENV !== 'production';
export function fakeMoodReader(): JsonReader {
  return {
    id: 'fake-mood', failures: 0,
    async readJson(task: JsonTask) {
      if (task.name !== 'mood-read') return null;
      const mail = task.text.split('\nEmail:\n')[1] ?? '';
      const sentence = mail.split(/(?<=[.!?؟])\s+|\n+/).map((s) => s.trim()).find((s) => /\burgent\b|عاجل/i.test(s));
      return { labels: sentence ? [{ kind: 'urgent', sentence, reminder_count: 0 }] : [] };
    },
  };
}
