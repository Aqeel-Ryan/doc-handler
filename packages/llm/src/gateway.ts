import { hasPlaceholderShape, type JsonReader, type JsonTask } from '@spot/kernel';
import { GATEWAY_MINT, markShielded } from './raw/brand.ts';
import { ClaudeJsonReader, type ClaudeJsonReaderOptions } from './raw/claude-json.ts';
import type { Dictionary } from './shield/dictionary.ts';
import { restoreDeep } from './shield/restore.ts';
import { ALL_RULES, shieldText, type ShieldClass, type ShieldRule } from './shield/shield.ts';
import { currentTenant, requireUsageSink } from './usage.ts';

/**
 * The one gateway for every model call (decision 28; docs/plans/NAME-SHIELD.md section 2). Every reader in the product, the recording scripts, the evals and the replay
 * tests get a ShieldedReader from createGateway (or jsonReaderFromEnv, which calls it); the raw reader under it is not exported and cannot be made elsewhere (raw/brand.ts).
 *
 * One call: (1) the company's dictionary is loaded for the tenant in context (runWithUsage); (2) the task's TEXT is shielded (the instructions and the schema are ours; the
 * images and documents of a vision call go as they are: third-batch ruling "images stay as they are"); (3) the raw reader is asked with the shielded task, so the cassette key
 * is the hash of the SHIELDED text and a recording never holds a name; (4) every string of the answer is restored to the written form; (5) a placeholder the call did not
 * issue means the answer is not used. The mapping lives in this call only and is dropped in `finally`.
 *
 * Fails closed: no company in context (for a source that needs one), no dictionary, a dictionary or shield error, or a mail that already holds a placeholder-shaped word
 * (NAME-SHIELD-RECONCILE N4): the model is NOT asked, `failures` goes up and null is returned, so the caller reads it as a failed call (the rules read the mail; an unread
 * enquiry becomes a Possible RFQ through needsPerson('processing_failed'); a mood read shows nothing; Aqeel answers without the model). Never "not an RFQ".
 * Logs counts and reasons only: never the text, the shielded text, the mapping or a name (section 8.3).
 */
export interface DictionarySource {
  /** The dictionary of the company in context. Throws ShieldRefused when it cannot be had (no company, no dictionary). */
  load(tenantId: string | null): Promise<Dictionary>;
}
export type RefusalReason = 'no_tenant' | 'no_dictionary' | 'placeholder_in_text' | 'shield_error' | 'leak';
export class ShieldRefused extends Error { constructor(readonly reason: RefusalReason) { super(`name shield refused the call (${reason})`); this.name = 'ShieldRefused'; } }

/** A dictionary given whole (the fixture dictionary of the tests, evals and recording scripts): it needs no company in context. */
export const fixedDictionary = (d: Dictionary): DictionarySource => ({ load: async () => d });
/** No dictionary at all: every call is refused (fail closed). What the product gets when it was started without a database. */
export const noDictionary: DictionarySource = { load: async () => { throw new ShieldRefused('no_dictionary'); } };

export interface GatewayOptions extends ClaudeJsonReaderOptions {
  dictionary: DictionarySource;
  /**
   * Which rules shield. Default: all of them. ['none'] (with an empty dictionary) is the UNSHIELDED reader for test code only, to compare shielded with unshielded reading
   * (NAME-SHIELD.md 2.3); tools/dev/check-boundaries.mjs refuses that option anywhere outside a test/ folder.
   */
  rules?: readonly ShieldRule[];
}

export interface ShieldStats {
  calls: number;
  refused: Record<RefusalReason, number>;
  /** Placeholders issued, per class, over all calls (counts only). */
  shielded: Partial<Record<ShieldClass, number>>;
}

export class ShieldedReader implements JsonReader {
  readonly id: string;
  private own = 0;
  readonly stats: ShieldStats = { calls: 0, refused: { no_tenant: 0, no_dictionary: 0, placeholder_in_text: 0, shield_error: 0, leak: 0 }, shielded: {} };
  private readonly rules: readonly ShieldRule[];

  constructor(private readonly raw: ClaudeJsonReader, private readonly source: DictionarySource, rules: readonly ShieldRule[] | undefined) {
    this.rules = rules ?? ALL_RULES;
    this.id = raw.id;
  }

  /** Calls that failed: the raw reader's (API errors) plus the calls the shield refused or whose answer leaked. */
  get failures(): number { return this.own + (this.raw.failures ?? 0); }
  /** What the raw reader used, from the API's own report (replays add nothing). */
  get usage(): ClaudeJsonReader['usage'] { return this.raw.usage; }
  get unshielded(): boolean { return this.rules.includes('none'); }

  private refuse(task: JsonTask, reason: RefusalReason): null {
    this.own++;
    this.stats.refused[reason]++;
    console.error(`[shield] ${task.name}: the model was not asked (${reason}). The rules read this one.`);
    return null;
  }

  /** The shielded form of a task, or why there is none. Deterministic: the same task and dictionary give the same text (and the same cassette key). */
  async shield(task: JsonTask): Promise<{ task: JsonTask; mapping: Map<string, string>; counts: Partial<Record<ShieldClass, number>> } | { refused: RefusalReason }> {
    if (this.unshielded) return { task, mapping: new Map(), counts: {} };
    let dict: Dictionary;
    try { dict = await this.source.load(currentTenant()); } catch (e) { return { refused: e instanceof ShieldRefused ? e.reason : 'no_dictionary' }; }
    if (hasPlaceholderShape(task.text)) return { refused: 'placeholder_in_text' };
    try {
      const s = shieldText(task.text, dict, this.rules);
      return { task: { ...task, text: s.text }, mapping: s.mapping, counts: s.counts };
    } catch { return { refused: 'shield_error' }; }
  }

  /** The cassette this task would be answered from (null when the shield refuses it): what the replay tests and evals use to tell "recorded" from "pending re-record". */
  async cassetteFileOf(task: JsonTask): Promise<string | null> {
    const s = await this.shield(task);
    return 'refused' in s ? null : this.raw.cassetteFileOf(markShielded(s.task));
  }

  async readJson(task: JsonTask): Promise<unknown | null> {
    requireUsageSink();   // refused before anything else, as the raw reader does
    this.stats.calls++;
    const s = await this.shield(task);
    if ('refused' in s) return this.refuse(task, s.refused);
    try {
      for (const [k, n] of Object.entries(s.counts)) this.stats.shielded[k as ShieldClass] = (this.stats.shielded[k as ShieldClass] ?? 0) + n;
      const answer = await this.raw.readJson(markShielded(s.task));   // a missing cassette in replay still throws (CassetteMissing): a setup mistake, not a model opinion
      if (answer === null || this.unshielded) return answer;
      const r = restoreDeep(answer, s.mapping);
      return r.ok ? r.value : this.refuse(task, 'leak');
    } finally {
      s.mapping.clear();
    }
  }
}

/** The one public way to a model reader. */
export function createGateway(o: GatewayOptions): ShieldedReader {
  const { dictionary, rules, ...raw } = o;
  return new ShieldedReader(new ClaudeJsonReader(raw, GATEWAY_MINT), dictionary, rules);
}
