import type { AppLike, RouteConfig, RouteHandler } from './handler'
import { validateRouteName } from './parse-route'
import { compareRouteOrder } from './route-order'
import { createRegistration } from './route-registration'

/** Static route entry — callers statically import handlers and declare method/path. */
export interface StaticRoute {
  /** HTTP method, e.g. 'get', 'post', 'put', 'delete', 'patch'. */
  method: string
  /** Full route path, e.g. '/api/v1/auth/login'. */
  path: string
  /** Route handler function or createHandler return value. */
  handler: unknown
}

/** staticAutoRouter configuration. */
export interface StaticAutoRouterOptions {
  /** Static route list. */
  routes: StaticRoute[]
  /** Global default auth requirement. */
  defaultRequiresAuth?: boolean
  /** Routes forced public. */
  forcePublic?: string[]
  /** Routes forced protected. */
  forceProtected?: string[]
  /** Whether to print registration logs. */
  logging?: boolean
  /** Custom log sink. */
  onLog?: (level: 'info' | 'warn' | 'error', message: string) => void
}

/** Static router plugin for runtimes without filesystem access. */
export function staticAutoRouter(options: StaticAutoRouterOptions) {
  const { routes, defaultRequiresAuth = false, logging = true } = options

  return async function (app: AppLike<object>) {
    if (!app) {
      throw new Error('Static auto-router plugin requires an application instance')
    }

    const { log, register, summarize } = createRegistration(app, { ...options, defaultRequiresAuth, logging })
    log('info', `🔄 Loading ${routes.length} static routes`)

    for (const route of [...routes].sort(compareRouteOrder)) {
      const { path: routePath, handler } = route
      // Reject routes whose path uses the file-name [param] syntax — static routes
      // must be written in Express-style `:param` form directly.
      if (routePath.includes('[') || routePath.includes(']')) {
        try {
          validateRouteName(routePath)
        } catch (err) {
          log('error', `❌ Skip route ${routePath}: ${err instanceof Error ? err.message : String(err)}`)
          continue
        }
        log(
          'error',
          `❌ Skip route ${routePath}: use Express-style :param (e.g. '/users/:id') — file-name [param] syntax is not valid in static routes`
        )
        continue
      }

      let config: RouteConfig
      if (handler == null) {
        log('error', `❌ Skip route ${routePath}: handler is null/undefined`)
        continue
      } else if (typeof handler === 'function') {
        config = { handler: handler as RouteHandler }
      } else if (typeof handler === 'object' && 'handler' in handler && typeof handler.handler === 'function') {
        // Static routes also accept unbranded { handler, meta, middlewares } objects.
        config = handler as RouteConfig
      } else {
        log('error', `❌ Skip route ${routePath}: invalid handler type (expected function or createHandler result)`)
        continue
      }

      try {
        await register(route, config)
      } catch (err) {
        log('error', `❌ Skip route ${routePath}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    summarize()
  }
}