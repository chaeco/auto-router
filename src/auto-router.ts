import { loadRoutes, type LoadRoutesOptions } from './load-routes'
import type { AppLike } from './handler'
import { assertRequiredRoutes, requiredRouteKeys } from './required-routes'
import type { LogFn } from './log'
import { compileIgnorePatterns, type IgnorePattern } from './ignore'
import { assertNoRemovedAuthOptions } from './removed-auth'

/**
 * Single auto-router configuration options.
 *
 * The router only registers routes: it never decides which routes are public
 * or protected. Authentication and authorization belong to your own (global or
 * route-level) middleware.
 */
export interface AutoRouterOptions {
  dir?: string
  prefix?: string | string[]
  strict?: boolean
  logging?: boolean
  ignore?: IgnorePattern[]
  requiredRoutes?: readonly { method: string; path: string }[]
  onLog?: LogFn
}

/**
 * Auto router plugin - factory function
 *
 * Supports both single configuration and merged configuration (array)
 *
 * Options:
 *   - dir: Controller directory path (default: './controllers')
 *   - prefix: API route prefix, supports string or array (default: '/api')
 *   - strict: Strict mode (default: true)
 *     true: Only allow pure function and createHandler export methods
 *     false: Allow ordinary object { handler, meta } export method, but will show warning
 *   - logging: Whether to output route registration logs (default: true)
 *   - ignore: File/folder names to skip during scanning, matched as regex
 *     patterns against each entry's basename (e.g. '^__' skips `__`-prefixed
 *     files AND folders at any depth). Accepts regex strings, RegExp instances,
 *     or { pattern, type: 'file' | 'dir' | 'both' } objects to scope a pattern
 *     to files, folders, or both (a bare string / RegExp means both).
 *   - onLog: Custom logging callback for integration with own logging systems
 *
 * Usage:
 *   // Single configuration
 *   app.extend(autoRouter({ dir: './controllers' }))
 *
 *   // Multiple prefixes
 *   app.extend(autoRouter({ dir: './controllers', prefix: ['/api', '/v1'] }))
 *
 *   // Merged configuration
 *   app.extend(autoRouter([
 *     { dir: './controllers/admin', prefix: '/api/admin' },
 *     { dir: './controllers/client', prefix: '/api/client' }
 *   ]))
 */
export function autoRouter(
  options: AutoRouterOptions | AutoRouterOptions[] = {}
): (app: AppLike<object>) => Promise<void> {
  const optionsArray = Array.isArray(options) ? options : [options]

  const required = optionsArray.flatMap(config => requiredRouteKeys(config.requiredRoutes))
  const expandedOptionsArray: LoadRoutesOptions[] = []

  for (const [index, config] of optionsArray.entries()) {
    // Fail fast instead of silently dropping a removed auth promise.
    assertNoRemovedAuthOptions(config, Array.isArray(options) ? `autoRouter() config[${index}]` : 'autoRouter() options')
    // Compile once per config — shared by every prefix the config expands into.
    // Keep prefix order here; loadRoutes decides priority across the whole batch.
    const ignore = compileIgnorePatterns(config.ignore)
    const prefixes = Array.isArray(config.prefix)
      ? config.prefix
      : [config.prefix !== undefined ? config.prefix : '/api']

    for (const prefix of prefixes) {
      const normalizedPrefix = prefix.length > 1 && prefix.endsWith('/') ? prefix.slice(0, -1) : prefix
      expandedOptionsArray.push({
        dir: config.dir || './controllers',
        prefix: normalizedPrefix,
        strict: config.strict ?? true,
        logging: config.logging ?? true,
        ignore,
        onLog: config.onLog,
      })
    }
  }

  return async function (app: AppLike<object>) {
    if (!app) {
      throw new Error('Auto-router plugin requires an application instance')
    }

    await loadRoutes(app, expandedOptionsArray)
    assertRequiredRoutes(app, required)
  }
}
