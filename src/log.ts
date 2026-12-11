/**
 * Shared log sink signature.
 *
 * Route discovery (`scan-controllers`) and route registration
 * (`route-registration`) both report progress through this callback, and the
 * `onLog` option on every public entry point accepts it directly.
 */
export type LogFn = (level: 'info' | 'warn' | 'error', message: string) => void
