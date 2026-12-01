import { MODULES, type ModuleName } from '@marsa/kernel';

/**
 * Which modules a company may switch on when it registers itself (POST /auth/register is public).
 * REGISTER_MODULES: a comma list of module names; unset means `sales` (the first product); `all` means every module; `none` closes self-sign-up (the owner creates companies).
 * Unknown names are ignored. A list with no valid name closes sign-up too, so a typo never opens more than was meant.
 * The owner console and the database always have every module available: this limits only the public form.
 */
export function registerableModules(env: NodeJS.ProcessEnv = process.env): ModuleName[] {
  const raw = (env.REGISTER_MODULES ?? 'sales').trim().toLowerCase();
  if (raw === 'all') return [...MODULES];
  if (raw === 'none' || raw === '') return [];
  return raw.split(',').map((s) => s.trim()).filter((s): s is ModuleName => (MODULES as readonly string[]).includes(s));
}

export type RegisterModulesResult = { ok: true; modules: ModuleName[] } | { ok: false; reason: 'closed' | 'not_open'; message: string };

/** The modules a sign-up gets: what it asked for if all are open, else all that are open; or why it is refused. */
export function modulesForSignUp(asked: readonly ModuleName[] | undefined, env: NodeJS.ProcessEnv = process.env): RegisterModulesResult {
  const open = registerableModules(env);
  if (open.length === 0) return { ok: false, reason: 'closed', message: 'Sign-up is closed. Ask the MARSA team to set up your company.' };
  if (!asked) return { ok: true, modules: open };
  if (asked.some((m) => !open.includes(m))) return { ok: false, reason: 'not_open', message: 'Some of those modules are not open for sign-up yet.' };
  return { ok: true, modules: [...asked] };
}
