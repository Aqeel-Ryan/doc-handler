import { describe, expect, it } from 'vitest';
import { proxySecretProblem } from '../lib/proxy-secret';

describe('the web service refuses a production start without the proxy secret', () => {
  it('production needs INTERNAL_PROXY_SECRET of 24 characters or more; development is untouched', () => {
    expect(proxySecretProblem({ NODE_ENV: 'production' })).toMatch(/INTERNAL_PROXY_SECRET/);
    expect(proxySecretProblem({ NODE_ENV: 'production', INTERNAL_PROXY_SECRET: 'too-short' })).toMatch(/INTERNAL_PROXY_SECRET/);
    expect(proxySecretProblem({ NODE_ENV: 'production', INTERNAL_PROXY_SECRET: 'a-shared-secret-of-24-chars!' })).toBeNull();
    expect(proxySecretProblem({ NODE_ENV: 'development' })).toBeNull();
    expect(proxySecretProblem({})).toBeNull();
  });
});
