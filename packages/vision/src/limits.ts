/**
 * What one mail may send to the model as page images. At most 5 images or 10 PDF pages a mail; an image (or a scanned PDF) over 5 MB is not sent
 * (the API takes up to about 10 MB of base64: 5 MB raw leaves room). Extra files are listed as "not read: over the limit", never silently dropped.
 */
export const VISION_LIMITS = { maxImages: 5, maxPages: 10, maxFileBytes: 5 * 1024 * 1024 } as const;
/** The task name every image call is logged under (llm_usage) and routed by (Sonnet, LLM_VISION_MODEL). */
export const VISION_READ_TASK = 'vision-read';
/**
 * The SECOND, independent reading of the same image (docs/plans/LEARNING.md 3.7 "Two readings: check", round 4.0): its own task name, so it is logged, routed (Sonnet, LLM_VISION_MODEL) and capped on its own,
 * and its recorded answers are keyed apart from the first reading's.
 */
export const VISION_SECOND_TASK = 'vision-read-second';
