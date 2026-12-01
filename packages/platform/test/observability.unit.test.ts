import { describe, expect, it } from 'vitest';
import { consoleObservability, currentContext, noopObservability, withContext } from '../src/observability.ts';

const lines = () => { const out: Array<Record<string, unknown>> = []; return { out, o: consoleObservability({ write: (l) => out.push(JSON.parse(l)), now: () => new Date('2026-11-21T10:00:00Z') }) }; };

describe('observability behind an interface', () => {
  it('a log line is one JSON object with the time, the level and the request and tenant ids of the context it was made in', async () => {
    const { out, o } = lines();
    withContext({ requestId: 'r-1', tenantId: 't-1' }, () => o.log('info', 'document read', { fields: 12 }));
    o.log('warn', 'outside any context');
    expect(out[0]).toEqual({ t: '2026-11-21T10:00:00.000Z', kind: 'log', level: 'info', severity: 'INFO', requestId: 'r-1', tenantId: 't-1', message: 'document read', fields: 12 });
    expect(out[1]).not.toHaveProperty('requestId');
  });
  it('every line carries a Cloud Logging severity (warn is WARNING, an error span or captured error is ERROR)', async () => {
    const { out, o } = lines();
    o.log('warn', 'w'); o.metric('m', 1); o.captureError(new Error('e')); await o.span('s', async () => { throw new Error('x'); }).catch(() => {});
    expect(out.map((l) => l.severity)).toEqual(['WARNING', 'INFO', 'ERROR', 'ERROR']);
  });
  it('the context follows async work and nests; it does not leak out', async () => {
    const { out, o } = lines();
    await withContext({ requestId: 'r-2' }, async () => { await Promise.resolve(); await withContext({ tenantId: 't-2' }, async () => { await new Promise((r) => setTimeout(r, 1)); o.log('info', 'x'); }); });
    expect(out[0]).toMatchObject({ requestId: 'r-2', tenantId: 't-2' });
    expect(currentContext()).toEqual({});
  });
  it('keys that could carry a secret or a person\'s content are never written', () => {
    const { out, o } = lines();
    o.log('info', 'login', { password: 'hunter2', email: 'a@b.test', apiKey: 'sk-x', Authorization: 'Bearer y', body: 'the mail text', status: 'ok', n: 3 });
    expect(JSON.stringify(out[0])).not.toMatch(/hunter2|a@b\.test|sk-x|Bearer|mail text/);
    expect(out[0]).toMatchObject({ status: 'ok', n: 3, password: '[redacted]', email: '[redacted]' });
  });
  it('a span returns the value and records its outcome; a failing span records the error and rethrows it', async () => {
    const { out, o } = lines();
    expect(await o.span('extract', async () => 7, { type: 'invoice' })).toBe(7);
    await expect(o.span('extract', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(out[0]).toMatchObject({ kind: 'span', name: 'extract', ok: true, type: 'invoice' });
    expect(out[1]).toMatchObject({ kind: 'span', ok: false, level: 'error', error: { name: 'Error', message: 'boom' } });
  });
  it('metrics and captured errors are lines of their own kind; the level filter drops what is below it; noop does nothing', async () => {
    const out: string[] = [];
    const o = consoleObservability({ write: (l) => out.push(l), min: 'warn' });
    o.log('info', 'dropped'); o.metric('queue.depth', 4, { queue: 'extract' }); o.captureError(new TypeError('bad'), { job: 'extract' });
    const kinds = out.map((l) => JSON.parse(l).kind);
    expect(kinds).toEqual(['error']); // a metric is info level: below the filter
    const n = noopObservability; n.log('error', 'x'); n.metric('m', 1); n.captureError(new Error('e'));
    expect(await n.span('s', async () => 'ok')).toBe('ok');
  });
});
