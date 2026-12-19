import type { LogFn } from './log'
import type { AppLike, RouteConfig, RouteInfo } from './handler'
import { routeDedupeKey, type RouteOrderable } from './route-order'
import { warnIfRemovedAuthMeta } from './removed-auth'

interface RegistrationOptions {
  logging: boolean
  onLog?: LogFn
}

// Pending framework promises coordinate overlapping plugin installs. They are not registrations.
const pendingByApp = new WeakMap<AppLike<object>, Map<string, Promise<unknown>>>()

export function createRegistration(app: AppLike<object>, options: RegistrationOptions) {
  const routes = app.$routes ??= { all: [] }
  const keys = app.$registeredRoutes ??= new Set<string>()
  const pending = pendingByApp.get(app) ?? new Map<string, Promise<unknown>>()
  pendingByApp.set(app, pending)
  const log: LogFn = options.onLog ?? ((level, message) => {
    if (options.logging) console[level === 'info' ? 'log' : level](message)
  })

  function skipDuplicate(route: RouteOrderable, key = routeDedupeKey(route.method, route.path)) {
    if (!keys.has(key)) return false
    if (route.filePath) log('error', `❌ Skip file: ${route.filePath}`)
    log('error', `❌ Duplicate route: ${key} — skipped`)
    return true
  }

  async function register(route: RouteOrderable, { handler, meta, middlewares }: RouteConfig) {
    const { path, method } = route
    // Metadata is user data and passes through untouched; warn once that the old
    // built-in auth flag is no longer read, so nobody assumes it still guards.
    warnIfRemovedAuthMeta(meta, `${method.toUpperCase()} ${path}`)
    const key = routeDedupeKey(method, path)
    while (pending.has(key)) {
      try {
        await pending.get(key)
      } catch {
        // A rejected attempt leaves the key available for this candidate.
      }
    }
    if (skipDuplicate(route, key)) return

    // The framework is the commit boundary. Don't reserve the key or report a
    // route or a success line if it rejects this candidate.
    try {
      if (typeof handler !== 'function' || (middlewares !== undefined &&
          (!Array.isArray(middlewares) || middlewares.some(m => typeof m !== 'function')))) {
        throw new TypeError('Expected callable route handler and middleware functions')
      }
      const result = (app as Record<string, Function>)[method.toLowerCase()](path, ...(middlewares ?? []), handler)
      // Some frameworks return the (thenable) app itself, not a registration promise.
      if (result !== app && typeof result?.then === 'function') {
        const accepted = Promise.resolve(result)
        pending.set(key, accepted)
        try {
          await accepted
        } finally {
          pending.delete(key)
        }
      }
    } catch (err) {
      const source = route.filePath ? ` (${route.filePath})` : ''
      log('error', `❌ Framework rejected ${method.toUpperCase()} ${path}${source}: ${err instanceof Error ? err.message : String(err)}`)
      return
    }

    keys.add(key)
    const info: RouteInfo = { method: method.toUpperCase(), path }
    if (meta) info.meta = meta
    routes.all.push(info)
    log('info', `✅ ${info.method.padEnd(7)} ${path}`)
  }

  function summarize() {
    log('info', '📋 Registered routes:')
    if (!routes.all.length) {
      log('warn', '⚠️  No routes registered!')
    } else {
      log('info', `   Total: ${routes.all.length}`)
    }
  }

  return { log, register, skipDuplicate, summarize }
}
