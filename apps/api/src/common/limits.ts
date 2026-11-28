/**
 * The sign-in and sign-up limits. In production (NODE_ENV=production) they are fixed: 20 sign-in attempts per 10 minutes and 5 sign-ups per hour from one address, and the
 * environment variables that relax them are ignored. Everywhere else (tests, the end-to-end stack, a developer's machine) the variables may raise them so a suite is not locked out.
 */
export const SIGNIN_LIMIT_PRODUCTION = 20;
export const REGISTER_LIMIT_PRODUCTION = 5;
const isProduction = (env: NodeJS.ProcessEnv) => env.NODE_ENV === 'production';
const num = (v: string | undefined, fallback: number) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) && n > 0 ? n : fallback; };
export const signInLimitPer10Min = (env: NodeJS.ProcessEnv = process.env) => (isProduction(env) ? SIGNIN_LIMIT_PRODUCTION : num(env.SIGNIN_LIMIT_PER_10_MIN, SIGNIN_LIMIT_PRODUCTION));
export const registerLimitPerHour = (env: NodeJS.ProcessEnv = process.env) => (isProduction(env) ? REGISTER_LIMIT_PRODUCTION : num(env.REGISTER_LIMIT_PER_HOUR, REGISTER_LIMIT_PRODUCTION));
