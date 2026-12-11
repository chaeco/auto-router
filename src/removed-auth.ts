/**
 * Guards for authentication options that were removed in 0.4.0.
 *
 * TypeScript users get a compile error, but plain-JS configs would otherwise be
 * accepted and silently ignored — an application that still believes its admin
 * routes are protected would run with nothing guarding them. These checks make
 * that impossible:
 *
 * - removed *config* keys fail fast (they were an explicit promise of protection)
 * - a removed `meta.requiresAuth` flag warns once (meta is user data, so
 *   rejecting it would break unrelated custom fields)
 */

const REMOVED_CONFIG_KEYS = ['defaultRequiresAuth', 'forcePublic', 'forceProtected'] as const

const MIGRATION_HINT =
  "The router only registers routes since 0.4.0 — it no longer classifies routes as public or protected, " +
  "and this option no longer guards anything. Install your own middleware instead " +
  "(e.g. `app.use(guard)` before `autoRouter()`), or attach a guard per route with " +
  "`createHandler(fn, meta, [guard])`. See the 0.4.0 Breaking section in CHANGELOG.md."

/**
 * Throw when a config object still carries a removed auth option.
 *
 * @param config A user-supplied `autoRouter` / `staticAutoRouter` options object.
 * @param where Where the config was read, used in the error message.
 */
export function assertNoRemovedAuthOptions(config: unknown, where: string): void {
  if (!config || typeof config !== 'object') return
  const present = REMOVED_CONFIG_KEYS.filter(key => Object.prototype.hasOwnProperty.call(config, key))
  if (present.length === 0) return
  throw new Error(
    `${where}: ${present.map(key => `"${key}"`).join(', ')} ${present.length === 1 ? 'was' : 'were'} removed in 0.4.0. ${MIGRATION_HINT}`
  )
}

let warnedAboutMeta = false

/**
 * Warn once per process when route metadata still declares the removed
 * `requiresAuth` flag. The value is passed through untouched — it is simply not
 * read by the router any more.
 */
export function warnIfRemovedAuthMeta(meta: object | undefined, routeLabel?: string): void {
  if (warnedAboutMeta || !meta || !Object.prototype.hasOwnProperty.call(meta, 'requiresAuth')) return
  warnedAboutMeta = true
  console.warn(
    `⚠️  ${routeLabel ? routeLabel + ': ' : ''}route meta declares "requiresAuth", which the router stopped reading in 0.4.0. ` +
    `Nothing is enforced by it. ${MIGRATION_HINT}`
  )
}

/** Test-only hook so the once-per-process warning can be re-armed. */
export function resetRemovedAuthWarning(): void {
  warnedAboutMeta = false
}
