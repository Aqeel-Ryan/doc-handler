// Urgency and mood from the customer's own words (decision 37 item 3): the ONE place outside packages/signals that calls readMood. The intake (packages/intake) knows only the `MoodHook` type and imports
// nothing of the reader; this file builds the hook the worker hands it. A customer mail linked to an RFQ is read in memory (the text as the provider gave it: readMood strips quoted history itself) and what
// comes back is saved by saveMood against the rfq_mail_ref id. Nothing here sends or changes a mailbox. A failed or empty reading changes nothing and never breaks the intake (the intake also runs the hook in a savepoint).
import type { JsonReader, JsonTask } from '@spot/kernel';
import type { MoodHook } from '@spot/intake/service';
import { hasUsageSink, recordUsage } from '@spot/llm';
import { readMood, type MoodLanguage } from '@spot/signals';
import { saveMood } from '@spot/signals/service';

/**
 * A company's cap on mood readings: 200 an hour (each is one short call on the small tier). It is counted in the EXISTING model usage log (`llm_usage`, written by `packages/llm/src/usage.ts` for every
 * call the reader makes, task 'mood-read', live, replayed or failed): the number of such rows for this company in the last hour. There is no other counter. At the cap nothing is read, no label is shown
 * and the mail is NOT kept for later (no queue, no retry, no backlog): a mail that arrives after the hour is read as usual, the ones that met the cap never are.
 */
export const MOOD_MAX_PER_HOUR = (env: NodeJS.ProcessEnv = process.env): number => Math.max(0, Math.floor(Number(env.MOOD_MAX_PER_HOUR ?? 200)) || 200);

/** A hint for the model only: the mail's script. */
export function languageHint(text: string): MoodLanguage {
  const ar = (text.match(/[؀-ۿ]/g) ?? []).length, la = (text.match(/[A-Za-z]/g) ?? []).length;
  return !ar && !la ? null : ar > la * 2 ? 'ar' : la > ar * 2 ? 'en' : 'both';
}

export function moodHook(reader: JsonReader | null, env: NodeJS.ProcessEnv = process.env): MoodHook | undefined {
  if (!reader) return undefined;
  return async (tx, input) => {
    const recent = Number((await tx.query(`SELECT count(*)::int AS n FROM llm_usage WHERE task = 'mood-read' AND at > now() - interval '1 hour'`)).rows[0]?.n ?? 0);   // row-level security: this company's rows only
    if (recent >= MOOD_MAX_PER_HOUR(env)) return;   // the company's cap: nothing is read, nothing is shown, nothing is kept for later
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
      // like the real reader, every read is written to the usage log (no model, so a replay: cost 0), which is what the cap counts
      if (hasUsageSink()) await recordUsage({ task: 'mood-read', model: 'fake-mood', status: 'replayed', input: 0, output: 0 });
      // the mail is inside <email> tags (mood-read v2 on, round 3.3); the older "Email:" line is read too
      const mail = /<email>\n?([\s\S]*?)\n?<\/email>/.exec(task.text)?.[1] ?? task.text.split('\nEmail:\n')[1] ?? '';
      const sentence = mail.split(/(?<=[.!?؟])\s+|\n+/).map((s) => s.trim()).find((s) => /\burgent\b|عاجل/i.test(s));
      return { labels: sentence ? [{ kind: 'urgent', sentence, reminder_count: 0 }] : [] };
    },
  };
}
