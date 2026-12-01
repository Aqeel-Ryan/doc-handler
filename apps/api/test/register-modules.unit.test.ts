import { describe, expect, it } from 'vitest';
import { modulesForSignUp, registerableModules } from '../src/modules/auth/register-modules.ts';

const env = (v?: string) => ({ REGISTER_MODULES: v }) as NodeJS.ProcessEnv;

describe('who may sign up for what', () => {
  it('unset means Sales only', () => { expect(registerableModules(env())).toEqual(['sales']); });
  it('all opens every module; none (or empty) closes sign-up', () => {
    expect(registerableModules(env('all'))).toHaveLength(5);
    expect(registerableModules(env('none'))).toEqual([]);
    expect(registerableModules(env(''))).toEqual([]);
  });
  it('a list keeps the valid names; a list with no valid name closes sign-up rather than opening everything', () => {
    expect(registerableModules(env('sales, customs'))).toEqual(['sales', 'customs']);
    expect(registerableModules(env('slaes'))).toEqual([]);
  });
  it('asking for nothing gives what is open; asking for something that is open is kept', () => {
    expect(modulesForSignUp(undefined, env())).toEqual({ ok: true, modules: ['sales'] });
    expect(modulesForSignUp(['sales'], env())).toEqual({ ok: true, modules: ['sales'] });
  });
  it('asking for a module that is not open is refused, naming the reason', () => {
    expect(modulesForSignUp(['sales', 'customs'], env())).toMatchObject({ ok: false, reason: 'not_open' });
  });
  it('a closed sign-up refuses everyone', () => {
    expect(modulesForSignUp(undefined, env('none'))).toMatchObject({ ok: false, reason: 'closed' });
    expect(modulesForSignUp(['sales'], env('none'))).toMatchObject({ ok: false, reason: 'closed' });
  });
});
