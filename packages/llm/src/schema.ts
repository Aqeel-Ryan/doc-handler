/**
 * The API limits a request to a small number of OPTIONAL fields across the whole schema (a property not listed in `required`, or a union with null counts). A schema over the limit is rejected
 * with a 400, which would look like "the model had nothing to say". The enquiry schema must stay within it; optionalFieldCount lets a test say so.
 * Every field the product reads should be required and nullable instead (a value or null), which is also what the model does best.
 */
export const MAX_OPTIONAL_FIELDS = 24;

export function optionalFieldCount(schema: unknown): number {
  let n = 0;
  const walk = (s: unknown): void => {
    if (Array.isArray(s)) { s.forEach(walk); return; }
    if (!s || typeof s !== 'object') return;
    const o = s as Record<string, unknown>;
    const props = o.properties;
    if (props && typeof props === 'object') {
      const required = new Set(Array.isArray(o.required) ? (o.required as string[]) : []);
      for (const k of Object.keys(props)) if (!required.has(k)) n++;
    }
    for (const v of Object.values(o)) walk(v);
  };
  walk(schema);
  return n;
}
