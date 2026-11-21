import { describe, expect, it } from 'vitest';
import { logPath } from '../src/app.module.ts';

describe('the request log line never carries an id or a token', () => {
  it('collapses uuids, long tokens and long numbers; drops the query string', () => {
    expect(logPath('/jobs/9f2c1a3e-1b2c-4d5e-8f90-123456789abc/quotes?token=abc')).toBe('/jobs/:id/quotes');
    expect(logPath('/auth/accept/Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA')).toBe('/auth/accept/:token');
    expect(logPath('/shipments/MRS-4471')).toBe('/shipments/MRS-4471');
    expect(logPath('/mail/message/1234567')).toBe('/mail/message/:n');
    expect(logPath('/health')).toBe('/health');
  });
});
