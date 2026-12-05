import type { JsonReader, JsonTask } from '@spot/kernel';

/**
 * The FAKE model of Aqeel for the browser tests: with E2E_FAKE_AQEEL=1 (and NODE_ENV not production) a handful of fixed sentences are planned into tool calls, so a confirm card can be
 * shown with no model call. Every check on the plan (ids from the question, permissions, cards) runs as with a real model. Only e2e/run.ts sets the switch.
 */
export const fakeAqeelEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_AQEEL === '1' && env.NODE_ENV !== 'production';

export function fakeAqeelReader(): JsonReader {
  const call = (tool: string, args: Record<string, string> = {}) => ({ calls: [{ tool, args: Object.entries(args).map(([name, value]) => ({ name, value })) }], none: '' });
  return {
    id: 'fake-aqeel', failures: 0,
    async readJson(task: JsonTask) {
      // a canned polish: the person's note with a courtesy opening, which passes the real check. Asked only while company_setting.aqeel_polish_enabled is on (default off)
      if (task.name === 'aqeel-polish') return { text: `${task.text.startsWith('Language: ar') ? 'نرجو التكرم بالعلم:' : 'Kindly note:'} ${task.text.split('Note:\n').pop()}` };
      if (task.name !== 'aqeel-plan') return null;   // the stored facts are shown as they are
      const q = task.text.split('Question:\n').pop() ?? '';
      const ref = /RFQ-\d{4}-\d{4,}/i.exec(q)?.[0] ?? '';
      if (q.includes('[pasted text,')) return call('prepare_rfq_from_text');
      const to = /^pass \S+ to (.+)$/i.exec(q.trim())?.[1];
      if (to) return call('propose_pass_on', { ref, to_user: to });
      const note = /^follow up on \S+: (.+)$/i.exec(q.trim())?.[1];
      if (note) return call('prepare_partner_followup', { ref, note });
      if (/^send the draft on /i.test(q)) return call('propose_send', { ref });
      return null;
    },
  };
}
