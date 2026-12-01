/**
 * The modules the public sign-up form offers. The same rule as the API (apps/api/src/modules/auth/register-modules.ts), which is what enforces it:
 * REGISTER_MODULES is a comma list; unset means sales; `all` means every module; `none` closes self-sign-up.
 */
const ALL = ['sales', 'ops_docs', 'customs', 'transport', 'accounts'];
export function registerableModules(env: Record<string, string | undefined> = process.env): string[] {
  const raw = (env.REGISTER_MODULES ?? 'sales').trim().toLowerCase();
  if (raw === 'all') return ALL;
  if (raw === 'none' || raw === '') return [];
  return raw.split(',').map((s) => s.trim()).filter((s) => ALL.includes(s));
}
