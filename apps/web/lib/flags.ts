/** A country's flag from its two-letter code ("NL" → 🇳🇱); empty when there is no valid code. */
export const flagOf = (cc: string | null | undefined): string => (cc && /^[A-Za-z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '');
