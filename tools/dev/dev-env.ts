/** Development-only switches. Tests blank every one before each file, so a developer's shell cannot change a result. */
export const DEV_ONLY_ENV = ['COOKIE_INSECURE_DEV', 'HOST'] as const;
