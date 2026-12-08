// The webhook address shown to the Admin (W3 4.5): WA_WEBHOOK_BASE; outside production only, API_URL stands in; in production no address without WA_WEBHOOK_BASE (the screen says why).
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { webhookBase } from '../src/modules/settings/whatsapp-line.controller.ts';

describe('webhookBase', () => {
  it('takes WA_WEBHOOK_BASE (trailing slashes cut) in every mode', () => {
    expect(webhookBase({ NODE_ENV: 'production', WA_WEBHOOK_BASE: 'https://api.example.com/', API_URL: 'http://10.0.0.5:4110' } as NodeJS.ProcessEnv)).toBe('https://api.example.com');
    expect(webhookBase({ NODE_ENV: 'test', WA_WEBHOOK_BASE: 'https://api.example.com' } as NodeJS.ProcessEnv)).toBe('https://api.example.com');
  });
  it('in production only an https address', () => {
    expect(webhookBase({ NODE_ENV: 'production', WA_WEBHOOK_BASE: 'http://api.example.com' } as NodeJS.ProcessEnv)).toBeNull();
    expect(webhookBase({ NODE_ENV: 'production', WA_WEBHOOK_BASE: 'api.example.com' } as NodeJS.ProcessEnv)).toBeNull();
    expect(webhookBase({ NODE_ENV: 'test', WA_WEBHOOK_BASE: 'http://127.0.0.1:4110' } as NodeJS.ProcessEnv)).toBe('http://127.0.0.1:4110');
  });
  it('never falls back to API_URL in production: no address', () => {
    expect(webhookBase({ NODE_ENV: 'production', API_URL: 'http://10.0.0.5:4110' } as NodeJS.ProcessEnv)).toBeNull();
  });
  it('outside production, API_URL stands in', () => {
    expect(webhookBase({ NODE_ENV: 'test', API_URL: 'http://127.0.0.1:4110' } as NodeJS.ProcessEnv)).toBe('http://127.0.0.1:4110');
    expect(webhookBase({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBeNull();
  });
});
