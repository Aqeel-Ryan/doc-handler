import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Decision 77: a coordinator's margins (the personal default and the remembered margin per customer and lane) are nobody else's to see. The Owner's dataset download writes every column classed
// export, so these columns are classed "never".
const classes = JSON.parse(fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../dictionary/export-classes.json'), 'utf8')) as { classes: Record<string, string> };
const cls = classes.classes;

describe('the coordinator margins never leave in a dataset export', () => {
  it('app_user.default_margin_pct and every customer_margin column are classed never', () => {
    const keys = Object.keys(cls).filter((k) => k === 'app_user.default_margin_pct' || k.startsWith('customer_margin.'));
    expect(keys.length).toBeGreaterThanOrEqual(10);
    for (const k of keys) expect(cls[k], k).toBe('never');
  });
});
