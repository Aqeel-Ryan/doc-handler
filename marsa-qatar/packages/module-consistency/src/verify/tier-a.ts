import type {
  DocumentFieldView, DocumentVerifier, DocumentVerifierResult, ReferenceData, ShipmentContext,
  VerificationOutcome, Verifier,
} from '@marsa/kernel';

/**
 * Tier A verifiers (SPEC §5.3): deterministic, offline, free. Each returns cannot_verify when
 * its source cannot decide — in particular, a miss against an incomplete reference table.
 */

const now = () => new Date();
const out = (status: VerificationOutcome['status'], source: VerificationOutcome['source'], detail?: string, evidence?: unknown): VerificationOutcome =>
  ({ status, source, detail, evidence, checkedAt: now() });

// ── ISO 6346 ──────────────────────────────────────────────────────────────

const ISO6346_LETTERS: Record<string, number> = (() => {
  // A=10, skipping multiples of 11 (11, 22, 33)
  const map: Record<string, number> = {};
  let v = 10;
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (v % 11 === 0) v++;
    map[ch] = v++;
  }
  return map;
})();

export function iso6346CheckDigit(first10: string): number | null {
  if (!/^[A-Z]{4}\d{6}$/.test(first10)) return null;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = first10[i]!;
    const v = i < 4 ? ISO6346_LETTERS[c]! : Number(c);
    sum += v * 2 ** i;
  }
  return (sum % 11) % 10;
}

export const containerNumberVerifier: Verifier = {
  id: 'iso6346',
  field: 'container_no',
  async verify(value) {
    const v = value.toUpperCase().replace(/[\s\-./]/g, '');
    if (!/^[A-Z]{4}\d{7}$/.test(v)) return out('failed', 'offline_algorithm', `"${value}" is not 4 letters + 7 digits`);
    if (!/^[A-Z]{3}[UJZR]/.test(v)) return out('failed', 'offline_algorithm', `category letter "${v[3]}" is not U, J, Z or R`);
    const expected = iso6346CheckDigit(v.slice(0, 10));
    const actual = Number(v[10]);
    return expected === actual
      ? out('verified', 'offline_algorithm', `check digit ${actual} is correct`, { expected, actual })
      : out('failed', 'offline_algorithm', `check digit for ${v.slice(0, 10)} is ${expected}, document shows ${actual}`, { expected, actual });
  },
};

// ── IMO ───────────────────────────────────────────────────────────────────

export const imoVerifier: Verifier = {
  id: 'imo_check_digit',
  field: 'imo',
  async verify(value) {
    const d = value.replace(/^IMO\s*/i, '').replace(/\s/g, '');
    if (!/^\d{7}$/.test(d)) return out('failed', 'offline_algorithm', `"${value}" is not 7 digits`);
    let sum = 0;
    for (let i = 0; i < 6; i++) sum += Number(d[i]) * (7 - i);
    const expected = sum % 10;
    return expected === Number(d[6])
      ? out('verified', 'offline_algorithm', 'IMO check digit is correct')
      : out('failed', 'offline_algorithm', `IMO check digit should be ${expected}, document shows ${d[6]}`, { expected });
  },
};

// ── IBAN ──────────────────────────────────────────────────────────────────

/** Lengths for the countries this product deals with. Unknown country -> cannot_verify on length. */
const IBAN_LENGTH: Record<string, number> = {
  QA: 29, AE: 23, SA: 24, BH: 22, KW: 30, OM: 23, DE: 22, IT: 27, TR: 26, GB: 22, FR: 27, NL: 18, BE: 16, PK: 24,
};

export function ibanMod97(iban: string): number {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const n = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of n) rem = (rem * 10 + Number(digit)) % 97;
  }
  return rem;
}

export const ibanVerifier: Verifier = {
  id: 'iban_mod97',
  field: 'iban',
  async verify(value) {
    const v = value.toUpperCase().replace(/\s/g, '');
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(v)) return out('failed', 'offline_algorithm', `"${value}" is not IBAN-shaped`);
    const expectedLen = IBAN_LENGTH[v.slice(0, 2)];
    if (expectedLen !== undefined && v.length !== expectedLen) {
      return out('failed', 'offline_algorithm', `${v.slice(0, 2)} IBANs are ${expectedLen} characters, this is ${v.length}`);
    }
    if (ibanMod97(v) !== 1) return out('failed', 'offline_algorithm', 'IBAN checksum (mod 97) does not validate');
    return expectedLen === undefined
      ? out('verified', 'offline_algorithm', 'checksum valid; length not checked for this country')
      : out('verified', 'offline_algorithm', 'checksum and length valid');
  },
};

// ── Reference-table lookups ───────────────────────────────────────────────

export function unlocodeVerifier(ref: ReferenceData): Verifier {
  return {
    id: 'unlocode',
    field: 'unlocode',
    async verify(value) {
      const v = value.toUpperCase().replace(/\s/g, '');
      if (!/^[A-Z]{2}[A-Z2-9]{3}$/.test(v)) return out('failed', 'reference_table', `"${value}" is not UN/LOCODE-shaped`);
      if (ref.unlocode(v)) return out('verified', 'reference_table', `${v} is a listed location`);
      return ref.complete.unlocode
        ? out('failed', 'reference_table', `${v} is not in UN/LOCODE`)
        : out('cannot_verify', 'reference_table', `${v} is not in the loaded subset; full UN/LOCODE not loaded`);
    },
  };
}

/** Printed place names: resolvable -> verified with its code; otherwise cannot_verify (never failed). */
export function placeVerifier(ref: ReferenceData): Verifier {
  return {
    id: 'place_unlocode',
    field: 'place',
    async verify(value) {
      const p = ref.placeByName(value);
      return p
        ? out('verified', 'reference_table', `resolves to ${p.code}`, p)
        : out('cannot_verify', 'reference_table', `"${value}" not resolvable to a UN/LOCODE from the loaded table`);
    },
  };
}

export function scacVerifier(ref: ReferenceData): Verifier {
  return {
    id: 'scac',
    field: 'scac',
    async verify(value) {
      const v = value.toUpperCase().trim();
      if (!/^[A-Z]{2,4}$/.test(v)) return out('failed', 'reference_table', `"${value}" is not SCAC-shaped`);
      const hit = ref.scac(v);
      if (hit) return out('verified', 'reference_table', hit.name);
      return ref.complete.scac
        ? out('failed', 'reference_table', `${v} is not a registered SCAC`)
        : out('cannot_verify', 'reference_table', 'SCAC list is a partial seed (NMFTA register is licensed)');
    },
  };
}

export function currencyVerifier(ref: ReferenceData): Verifier {
  return {
    id: 'iso4217',
    field: 'currency',
    async verify(value) {
      const v = value.toUpperCase().trim();
      if (!/^[A-Z]{3}$/.test(v)) return out('failed', 'reference_table', `"${value}" is not a 3-letter code`);
      if (ref.currency(v)) return out('verified', 'reference_table', ref.currency(v)!.name);
      return ref.complete.currency
        ? out('failed', 'reference_table', `${v} is not an ISO 4217 code`)
        : out('cannot_verify', 'reference_table', `${v} not in the loaded currency subset`);
    },
  };
}

/** Digit count per jurisdiction. Validates format only — never whether it is the right code for the goods. */
const HS_DIGITS: Record<string, number[]> = {
  QA: [4, 6, 8, 12], // GCC Unified Tariff: 8-digit national, 12-digit statistical
  AE: [4, 6, 8, 12],
  SA: [4, 6, 8, 12],
  IN: [4, 6, 8],
  DEFAULT: [4, 6, 8, 10, 12],
};

export const hsFormatVerifier: Verifier = {
  id: 'hs_format',
  field: 'hs_code',
  async verify(value, ctx: ShipmentContext) {
    const d = value.replace(/[\s.-]/g, '');
    const allowed = HS_DIGITS[ctx.jurisdiction] ?? HS_DIGITS.DEFAULT!;
    if (!/^\d+$/.test(d)) return out('failed', 'offline_algorithm', `"${value}" contains non-digits`);
    if (!allowed.includes(d.length)) {
      return out('failed', 'offline_algorithm', `${d.length} digits; ${ctx.jurisdiction} accepts ${allowed.join('/')}`);
    }
    const chapter = Number(d.slice(0, 2));
    if (chapter < 1 || chapter > 97 || chapter === 77) return out('failed', 'offline_algorithm', `chapter ${d.slice(0, 2)} does not exist`);
    return out('verified', 'offline_algorithm', 'format valid (does not check the code is right for the goods)');
  },
};

export function fieldVerifiers(ref: ReferenceData): Verifier[] {
  return [
    containerNumberVerifier, imoVerifier, ibanVerifier, unlocodeVerifier(ref), placeVerifier(ref),
    scacVerifier(ref), currencyVerifier(ref), hsFormatVerifier,
  ];
}

// ── Cross-field verifiers (one document at a time) ────────────────────────

const num = (x: unknown): number | undefined => {
  const n = x as { t?: string; v?: unknown } | null;
  return n && n.t === 'number' && typeof n.v === 'number' ? n.v : undefined;
};
const date = (x: unknown): string | undefined => {
  const n = x as { t?: string; v?: unknown } | null;
  if (n?.t === 'date') return n.v as string;
  if (n?.t === 'datetime') return (n.v as { date: string }).date;
  return undefined;
};

export const dateSanityVerifier: DocumentVerifier = {
  id: 'date_sanity',
  async verify(doc, ctx) {
    const res: DocumentVerifierResult[] = [];
    const etd = doc.get('routing.etd');
    const eta = doc.get('routing.eta_pod');
    const etdD = date(etd?.norm);
    const etaD = date(eta?.norm);
    if (etd && eta && etdD && etaD) {
      res.push({
        fieldId: eta.id,
        outcome: etdD < etaD
          ? out('verified', 'offline_algorithm', `ETD ${etdD} before ETA ${etaD}`)
          : out('failed', 'offline_algorithm', `ETA ${etaD} is not after ETD ${etdD}`),
      });
    }
    for (const p of ['cutoffs.si', 'cutoffs.vgm', 'cutoffs.cargo']) {
      const c = doc.get(p);
      const cD = date(c?.norm);
      if (c && cD && etdD) {
        res.push({
          fieldId: c.id,
          outcome: cD <= etdD
            ? out('verified', 'offline_algorithm', `cut-off ${cD} on or before ETD ${etdD}`)
            : out('failed', 'offline_algorithm', `cut-off ${cD} is after ETD ${etdD}`),
        });
      }
    }
    const horizon = new Date(ctx.now);
    horizon.setUTCFullYear(horizon.getUTCFullYear() + 2);
    const limit = horizon.toISOString().slice(0, 10);
    for (const f of doc.list('')) {
      const d = date(f.norm);
      if (d && d > limit) res.push({ fieldId: f.id, outcome: out('failed', 'offline_algorithm', `${d} is more than 2 years out`) });
    }
    return res;
  },
};

/** Density outside 20–3000 kg/CBM is implausible for general cargo (heavy steel sits near 2500). */
const DENSITY_MIN = 20;
const DENSITY_MAX = 3000;

export const weightPlausibilityVerifier: DocumentVerifier = {
  id: 'weight_plausibility',
  async verify(doc) {
    const res: DocumentVerifierResult[] = [];
    const gross = doc.get('cargo.gross_weight_kg');
    const net = doc.get('cargo.net_weight_kg');
    const vol = doc.get('cargo.volume_cbm');
    const vgm = doc.get('cargo.vgm_kg');
    const tare = doc.get('cargo.tare_kg');
    const g = num(gross?.norm);
    const n = num(net?.norm);
    const v = num(vol?.norm);
    if (gross && g !== undefined && n !== undefined) {
      res.push({
        fieldId: gross.id,
        outcome: g >= n ? out('verified', 'offline_algorithm', `gross ${g} ≥ net ${n}`) : out('failed', 'offline_algorithm', `gross ${g} kg is less than net ${n} kg`),
      });
    }
    if (gross && g !== undefined && v !== undefined && v > 0) {
      const density = g / v;
      res.push({
        fieldId: gross.id,
        outcome: density >= DENSITY_MIN && density <= DENSITY_MAX
          ? out('verified', 'offline_algorithm', `density ${density.toFixed(0)} kg/CBM`, { density })
          : out('failed', 'offline_algorithm', `density ${density.toFixed(0)} kg/CBM is outside ${DENSITY_MIN}–${DENSITY_MAX}`, { density }),
      });
    }
    const vg = num(vgm?.norm);
    const t = num(tare?.norm);
    if (vgm && vg !== undefined && t !== undefined) {
      res.push({
        fieldId: vgm.id,
        outcome: vg >= t ? out('verified', 'offline_algorithm', `VGM ${vg} ≥ tare ${t}`) : out('failed', 'offline_algorithm', `VGM ${vg} kg is below tare ${t} kg`),
      });
    }
    return res;
  },
};

const money = (x: number) => Math.round(x * 100);

export const arithmeticVerifier: DocumentVerifier = {
  id: 'arithmetic',
  async verify(doc) {
    const res: DocumentVerifierResult[] = [];
    for (const [linesPath, totalPath] of [['commercial.lines', 'commercial.total_amount'], ['charges.lines', 'charges.total_amount']] as const) {
      const total = doc.get(totalPath);
      const t = num(total?.norm);
      const amounts = doc.list(linesPath).filter((f) => /\.amount$/.test(f.path)).map((f) => num(f.norm));
      if (total && t !== undefined && amounts.length > 0) {
        if (amounts.some((a) => a === undefined)) {
          res.push({ fieldId: total.id, outcome: out('cannot_verify', 'offline_algorithm', 'one or more line amounts could not be read') });
        } else {
          const sum = amounts.reduce<number>((s, a) => s + money(a!), 0);
          res.push({
            fieldId: total.id,
            outcome: sum === money(t)
              ? out('verified', 'offline_algorithm', `total equals the sum of ${amounts.length} lines`)
              : out('failed', 'offline_algorithm', `lines sum to ${(sum / 100).toFixed(2)}, total shows ${t.toFixed(2)}`, { sum: sum / 100, total: t }),
          });
        }
      }
      // line amount = qty × unit price
      const lines = new Map<string, { qty?: number; price?: number; amount?: number; amountId?: string }>();
      for (const f of doc.list(linesPath)) {
        const m = f.path.match(/^(.*\[\d+\])\.(quantity|unit_price|amount)$/);
        if (!m) continue;
        const l = lines.get(m[1]!) ?? {};
        if (m[2] === 'quantity') l.qty = num(f.norm);
        if (m[2] === 'unit_price') l.price = num(f.norm);
        if (m[2] === 'amount') { l.amount = num(f.norm); l.amountId = f.id; }
        lines.set(m[1]!, l);
      }
      for (const [, l] of lines) {
        if (l.qty === undefined || l.price === undefined || l.amount === undefined || !l.amountId) continue;
        const expected = money(l.qty * l.price);
        res.push({
          fieldId: l.amountId,
          outcome: expected === money(l.amount)
            ? out('verified', 'offline_algorithm', `${l.qty} × ${l.price} = ${l.amount}`)
            : out('failed', 'offline_algorithm', `${l.qty} × ${l.price} = ${(expected / 100).toFixed(2)}, line shows ${l.amount}`),
        });
      }
    }
    return res;
  },
};

export const documentVerifiers: DocumentVerifier[] = [dateSanityVerifier, weightPlausibilityVerifier, arithmeticVerifier];

export type { DocumentFieldView };
