import { ForcePatternTracker, resolveAuth, type LogFn } from './auth-resolver'
import type { AppLike, RouteConfig, RouteInfo } from './handler'
import { routeDedupeKey, type RouteOrderable } from './route-order'

interface RegistrationOptions {
  prefix?: string
  defaultRequiresAuth: boolean
  forcePublic?: string[]
  forceProtected?: string[]
  logging: boolean
  onLog?: LogFn
}

// Pending framework promises coordinate overlapping plugin installs. They are not registrations.
const pendingByApp = new WeakMap<AppLike<object>, Map<string, Promise<unknown>>>()

export function createRegistration(app: AppLike<object>, options: RegistrationOptions) {
  const routes = app.$routes ??= { publicRoutes: [], protectedRoutes: [], all: [] }
  const keys = app.$registeredRoutes ??= new Set<string>()
  const pending = pendingByApp.get(app) ?? new Map<string, Promise<unknown>>()
  pendingByApp.set(app, pending)
  const tracker = new ForcePatternTracker()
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
    const key = routeDedupeKey(method, path)
    while (pending.has(key)) {
      try {
        await pending.get(key)
      } catch {
        // A rejected attempt leaves the key available for this candidate.
      }
    }
    if (skipDuplicate(route, key)) return
    const { requiresAuth, matchedPublicPattern, matchedProtectedPattern } = resolveAuth({
      ...options, routePath: path, method, routeMeta: meta,
    })

    // The framework is the commit boundary. Don't reserve the key or report an
    // auth match, a route or a success line if it rejects this candidate.
    try {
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
    const entry = { method: method.toUpperCase(), path }
    const info: RouteInfo = { ...entry, requiresAuth }
    if (meta) info.meta = meta
    routes.all.push(info)
    const group = requiresAuth ? routes.protectedRoutes : routes.publicRoutes
    group.push(entry)

    tracker.addMatch(matchedPublicPattern, matchedProtectedPattern)
    if (meta?.requiresAuth !== undefined) {
      if (matchedProtectedPattern) tracker.addOverride(path, matchedProtectedPattern, 'forceProtected')
      else if (matchedPublicPattern) tracker.addOverride(path, matchedPublicPattern, 'forcePublic')
    } else if (matchedPublicPattern && matchedProtectedPattern) {
      tracker.addConflict(path, matchedPublicPattern, matchedProtectedPattern)
    }
    log('info', `✅ ${entry.method.padEnd(7)} ${path}${requiresAuth ? ' 🔒' : ''}`)
  }

  function summarize() {
    tracker.logWarnings(log, options.forcePublic, options.forceProtected)
    log('info', '📋 Registered routes:')
    if (!routes.all.length) {
      log('warn', '⚠️  No routes registered!')
    } else {
      log('info', `   Total: ${routes.all.length}`)
      log('info', `   Public: ${routes.publicRoutes.length}`)
      log('info', `   Protected: ${routes.protectedRoutes.length}`)
    }
  }

  return { log, register, skipDuplicate, summarize }
}
