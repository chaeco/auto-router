import type { AppLike, RouteInfo } from './handler'
import { routeDedupeKey } from './route-order'

type RequiredRoute = Pick<RouteInfo, 'method' | 'path'>

/** Validate configuration up front, before any host registrations can take effect. */
export function requiredRouteKeys(routes?: readonly RequiredRoute[]): string[] {
  if (routes === undefined) return []
  if (!Array.isArray(routes)) throw new TypeError('requiredRoutes must be an array of method/path entries')
  return routes.map(route => {
    if (!route || typeof route.method !== 'string' || !route.method.trim() ||
        typeof route.path !== 'string' || !route.path.startsWith('/')) {
      throw new TypeError('requiredRoutes entries need a method and absolute path')
    }
    return routeDedupeKey(route.method.trim(), route.path)
  })
}

/** Check accepted registrations after fallback candidates and all prefixes have been tried. */
export function assertRequiredRoutes(app: AppLike<object>, keys: readonly string[]) {
  const missing = [...new Set(keys)].filter(key => !app.$registeredRoutes?.has(key))
  if (missing.length) throw new Error('Missing required route(s): ' + missing.join(', '))
}
