/**
 * What the automation needs from a language model, as one small interface: free text in, an object matching a JSON schema out.
 * Every reader that uses it has a rules-based answer too, so a missing, failed or refusing model changes nothing about what a rule can read.
 * Implemented by @spot/llm (Claude, with record and replay); readers in @spot/intake only see this interface.
 */
export type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
/** A page image or document sent to the model before the text (multimodal tasks only; text-only tasks leave both out). */
export interface JsonTaskImage { mediaType: ImageMediaType; data: Uint8Array }
export interface JsonTaskDocument { mediaType: 'application/pdf'; data: Uint8Array }
export interface JsonTask { name: string; instructions: string; schema: Record<string, unknown>; text: string; maxTokens?: number; images?: JsonTaskImage[]; documents?: JsonTaskDocument[] }
export interface JsonReader {
  readonly id: string;
  /** An object matching the schema, or null when the model declined or answered badly. Never throws for a bad answer. */
  readJson(task: JsonTask): Promise<unknown | null>;
  /** Calls that FAILED (an API error). A failure is not the model's opinion: callers must not treat it as one (a failed call never decides "this is not an enquiry"). */
  failures?: number;
}
