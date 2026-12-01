import type { ReadEnquiry } from '@marsa/module-workflow';

/** What a case expects of the enquiry reader. A key with null means "must NOT be stated". Pieces are compared by quantity and sizes (a piece weight only when the case gives one). */
export interface Expect {
  mode?: string; origin_port?: string; destination_port?: string; urgency?: 'urgent' | null; weight_kg?: number; pallet_count?: number; container_count?: number;
  pieces?: Array<{ qty: number; length_cm: number; width_cm: number; height_cm: number; weight_kg?: number | null }>;
}

/** One point per expected field: hit when the reader got it. */
export function scoreEnquiry(e: ReadEnquiry | null, want: Expect): { hit: number; total: number; missed: string[] } {
  const missed: string[] = [];
  let total = 0;
  const check = (name: string, ok: boolean) => { total++; if (!ok) missed.push(name); };
  const got = (e ?? {}) as Partial<ReadEnquiry>;
  for (const k of ['mode', 'origin_port', 'destination_port', 'pallet_count', 'container_count'] as const) if (want[k] !== undefined) check(k, got[k] === want[k]);
  if (want.weight_kg !== undefined) check('weight_kg', Math.abs(Number(got.weight_kg ?? -1) - want.weight_kg) < 0.5);
  if ('urgency' in want) check('urgency', (got.urgency ?? null) === want.urgency);
  if (want.pieces) {
    const have = got.pieces ?? [];
    check('pieces', have.length === want.pieces.length && want.pieces.every((p, i) => {
      const h = have[i]; if (!h) return false;
      const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
      return h.qty === p.qty && near(h.length_cm, p.length_cm) && near(h.width_cm, p.width_cm) && near(h.height_cm, p.height_cm) && (p.weight_kg == null || near(h.weight_kg ?? -1, p.weight_kg));
    }));
  }
  return { hit: total - missed.length, total, missed };
}
