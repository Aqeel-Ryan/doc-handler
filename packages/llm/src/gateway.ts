import { hasPlaceholderShape, localImageStep, noteOcrSpelled, type JsonReader, type JsonTask, type LocalImageStep } from '@spot/kernel';
import { GATEWAY_MINT, markShielded } from './raw/brand.ts';
import { ClaudeJsonReader, type ClaudeJsonReaderOptions } from './raw/claude-json.ts';
import type { Dictionary } from './shield/dictionary.ts';
import { restoreDeep } from './shield/restore.ts';
import { ALL_RULES, shieldText, type ShieldClass, type ShieldRule } from './shield/shield.ts';
import { currentTenant, requireUsageSink, runWithUsage } from './usage.ts';
import { passedLocalStep, shieldWithImages, type BlackedOut, type LabelFits } from './local-read.ts';

/**
 * The one gateway for every model call (decision 28; docs/plans/NAME-SHIELD.md section 2). Every reader in the product, the recording scripts, the evals and the replay
 * tests get a ShieldedReader from createGateway (or jsonReaderFromEnv, which calls it); the raw reader under it is not exported and cannot be made elsewhere (raw/brand.ts).
 *
 * One call: (1) the company's dictionary is loaded for the tenant in context (runWithUsage); (2) the task's TEXT is shielded (the instructions and the schema are ours);
 * (2b) round 4.1, decision 70 (replaces the third-batch ruling "images stay as they are"): every IMAGE goes through the LOCAL READING STEP first (local-read.ts: OCR on our own server, the
 * shield's own finders on its text, every found name, address and phone blacked out in the image), and the gateway sends no image that did not come out of that step (passedLocalStep); a PDF is
 * never sent whole (a `documents` entry is refused: its text pages go as shielded text and its image-only pages as images, both made by @spot/vision); no step installed, or the step failing, means
 * the call is refused (fail closed: the image is NOT sent). The kinds and counts blacked out go on the call's usage row (llm_usage.blacked_out), never the text;
 * (3) the raw reader is asked with the shielded task, so the cassette key is the hash of the SHIELDED text and of the BLACKED-OUT image bytes, and a recording never holds a name;
 * (4) every string of the answer is restored to the written form; (5) a placeholder the call did not
 * issue means the answer is not used. The mapping lives in this call only and is dropped in `finally`.
 *
 * Round 7.5: a SAMPLE company never calls the model: the product's dictionary source refuses it (reason 'sample_company'), so the model is not asked and the rules read the mail.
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
export type RefusalReason = 'no_tenant' | 'no_dictionary' | 'placeholder_in_text' | 'shield_error' | 'leak' | 'pdf_document' | 'no_local_step' | 'local_read_failed' | 'image_not_local' | 'sample_company';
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
  /** Round 4.1: the local image step to use (a test's own); default the one installed (@spot/vision installs Tesseract). */
  localStep?: LocalImageStep;
  /**
   * Round 4.1: 'as-is' sends images (and PDF documents) as they were sent before decision 70, with no local step: ONLY for the measurement of what the step costs (tools/scripts/local-read-measure.ts,
   * through packages/llm/test/images-as-is.ts, synthetic images only). tools/dev/check-boundaries.mjs refuses it anywhere outside a test/ folder, as it refuses the rule 'none'.
   */
  images?: 'local-step' | 'as-is';
}

export interface ShieldStats {
  calls: number;
  refused: Record<RefusalReason, number>;
  /** Placeholders issued, per class, over all calls (counts only). */
  shielded: Partial<Record<ShieldClass, number>>;
  /** Round 4.1: items blacked out in images, per class, over all calls (counts only). */
  blackedOut: Partial<Record<ShieldClass, number>>;
}

export class ShieldedReader implements JsonReader {
  readonly id: string;
  private own = 0;
  readonly stats: ShieldStats = { calls: 0, refused: { no_tenant: 0, no_dictionary: 0, placeholder_in_text: 0, shield_error: 0, leak: 0, pdf_document: 0, no_local_step: 0, local_read_failed: 0, image_not_local: 0, sample_company: 0 }, shielded: {}, blackedOut: {} };
  private readonly rules: readonly ShieldRule[];
  private readonly imagesAsIs: boolean;

  constructor(private readonly raw: ClaudeJsonReader, private readonly source: DictionarySource, rules: readonly ShieldRule[] | undefined, private readonly step?: LocalImageStep, images?: 'local-step' | 'as-is') {
    this.rules = rules ?? ALL_RULES;
    this.imagesAsIs = images === 'as-is';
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
  async shield(task: JsonTask): Promise<{ task: JsonTask; mapping: Map<string, string>; counts: Partial<Record<ShieldClass, number>>; blackedOut: BlackedOut | null; /** round 4.1: how the placeholders were fitted in their boxes (counts) */ fits?: LabelFits; /** round 4.1: names restored from the OCR's own spelling */ ocrSpelled?: Set<string>; /** round 4.1: placeholders whose box was cut around a protected word */ partlyVisible?: Set<string> } | { refused: RefusalReason }> {
    if (this.unshielded) return { task, mapping: new Map(), counts: {}, blackedOut: null };
    let dict: Dictionary;
    try { dict = await this.source.load(currentTenant()); } catch (e) { return { refused: e instanceof ShieldRefused ? e.reason : 'no_dictionary' }; }
    if (hasPlaceholderShape(task.text)) return { refused: 'placeholder_in_text' };
    // round 4.1 (decision 70): a PDF is never sent whole; images through the local reading step, shielded TOGETHER with the text (one mapping: the same name, the same placeholder)
    if (!this.imagesAsIs && task.documents?.length) return { refused: 'pdf_document' };
    if (this.imagesAsIs || !task.images?.length) {
      try {
        const s = shieldText(task.text, dict, this.rules);
        return { task: { ...task, text: s.text }, mapping: s.mapping, counts: s.counts, blackedOut: null };
      } catch { return { refused: 'shield_error' }; }
    }
    const step = this.step ?? localImageStep();
    if (!step) return { refused: 'no_local_step' };
    try {
      const local = await shieldWithImages(task.text, task.images, dict, this.rules, step);
      if (local === 'placeholder_in_image') return { refused: 'placeholder_in_text' };
      return { task: { ...task, text: local.text, images: local.images }, mapping: local.mapping, counts: local.counts, blackedOut: local.blackedOut, fits: local.fits, ocrSpelled: local.ocrSpelled, partlyVisible: local.partlyVisible };
    } catch (e) { return { refused: e instanceof Error && e.name === 'ShieldError' ? 'shield_error' : 'local_read_failed' }; }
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
      // the last check before anything leaves: every image came out of the local step (round 4.1)
      if (!this.unshielded && !this.imagesAsIs && (s.task.documents?.length || !(s.task.images ?? []).every(passedLocalStep))) return this.refuse(task, 'image_not_local');
      for (const [k, n] of Object.entries(s.counts)) this.stats.shielded[k as ShieldClass] = (this.stats.shielded[k as ShieldClass] ?? 0) + n;
      for (const [k, n] of Object.entries(s.blackedOut ?? {})) this.stats.blackedOut[k as ShieldClass] = (this.stats.blackedOut[k as ShieldClass] ?? 0) + n;
      // a missing cassette in replay still throws (CassetteMissing): a setup mistake, not a model opinion. The usage row gets the kinds and counts blacked out (null for a call with no image).
      const answer = await runWithUsage({ blackedOut: s.blackedOut }, () => this.raw.readJson(markShielded(s.task)));
      if (answer === null || this.unshielded) return answer;
      const r = restoreDeep(answer, s.mapping);
      if (!r.ok) return this.refuse(task, 'leak');
      if (s.ocrSpelled?.size) noteOcrSpelled(r.value, s.ocrSpelled);   // round 4.1, the owner's ruling: names restored from the local reader's own spelling
      return r.value;
    } finally {
      s.mapping.clear();
    }
  }
}

/** The one public way to a model reader. */
export function createGateway(o: GatewayOptions): ShieldedReader {
  const { dictionary, rules, localStep, images, ...raw } = o;
  return new ShieldedReader(new ClaudeJsonReader(raw, GATEWAY_MINT), dictionary, rules, localStep, images);
}
