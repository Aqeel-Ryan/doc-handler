import type { JobItem } from './types';

type Piece = NonNullable<JobItem['pieces']>[number];
/** One line per size: "3 x 120 x 80 x 100 cm" or "3 x 120 x 80 x 100 cm, 150 kg each" (quantity, length, width, height in cm, the weight of one piece). Null when a line cannot be read. */
export function parsePieceLines(text: string): Piece[] | null {
  const out: Piece[] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = /^(\d{1,5})\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(?:cm)?\s*(?:,\s*(\d+(?:\.\d+)?)\s*kg(?:\s*each)?)?$/i.exec(line);
    if (!m) return null;
    out.push({ qty: +m[1]!, length_cm: +m[2]!, width_cm: +m[3]!, height_cm: +m[4]!, weight_kg: m[5] ? +m[5] : null });
  }
  return out;
}
