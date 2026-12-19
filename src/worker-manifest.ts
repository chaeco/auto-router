import { isRouteConfig, type RouteMiddleware } from './handler'
import { compareSegments, pathSegments, workerLiteral, workerRouteKey } from './route-order'

// Keep the Fetch entry independent of vendor-specific types. Supply TCtx
// explicitly when a handler needs a platform execution context.
type ExecutionContext = unknown

export interface WorkerRouteContext<TEnv = unknown, TCtx = ExecutionContext> {
  req: Request
  env: TEnv
  ctx: TCtx
  params: Record<string, string>
  res: {
    status: number
    headers: Record<string, string>
    body: string | ArrayBuffer | ReadableStream | null
  }
}

export interface WorkerManifestRoute<TEnv = unknown, TCtx = ExecutionContext> {
  /** Express-style path pattern, e.g. '/api/users/:id' */
  pattern: string
  /** HTTP method, e.g. 'GET', 'POST' */
  method: string
  /** Route handler function or createHandler result */
  handler: unknown
  /** Route-level middleware chain, run before the handler */
  middlewares?: RouteMiddleware<WorkerRouteContext<TEnv, TCtx>>[]
}

export interface WorkerRouterOptions<TEnv = unknown, TCtx = ExecutionContext> {
  routes: WorkerManifestRoute<TEnv, TCtx>[]
  /** Called once per skipped declaration at construction. Throw to reject duplicate manifests. */
  onDuplicate?: (kept: WorkerManifestRoute<TEnv, TCtx>, skipped: WorkerManifestRoute<TEnv, TCtx>) => void
  /** Reject an invalid selected handler or middleware at construction rather than first request. */
  validateHandlers?: boolean
  notFound?: (req: Request, env: TEnv, ctx: TCtx) => Response | Promise<Response>
  onError?: (err: unknown, req: Request, env: TEnv, ctx: TCtx) => Response | Promise<Response>
}

type MatchResult = { params: Record<string, string> } | null

function matchRoute(patternSegments: string[], requestSegments: string[]): MatchResult {
  if (patternSegments.length !== requestSegments.length) return null

  const params: Record<string, string> = {}
  for (let i = 0; i < patternSegments.length; i++) {
    const patternSegment = patternSegments[i]
    const valueSegment = requestSegments[i]
    if (patternSegment.startsWith(':')) {
      // decodeURIComponent can throw URIError on malformed sequences
      // Return null (no match) instead of crashing the entire request
      try {
        params[patternSegment.slice(1)] = decodeURIComponent(valueSegment)
      } catch {
        return null
      }
    } else if (patternSegment !== valueSegment) {
      return null
    }
  }
  return { params }
}

export function createWorkerRouter<TEnv = unknown, TCtx = ExecutionContext>(
  options: WorkerRouterOptions<TEnv, TCtx>
): { fetch: (req: Request, env: TEnv, ctx: TCtx) => Promise<Response> } {
  const { routes, notFound, onError } = options

  const seen = new Map<string, WorkerManifestRoute<TEnv, TCtx>>()
  // Keep the first declaration for each shape without mutating the caller's list.
  const resolved = routes.flatMap(route => {
    const segments = pathSegments(route.pattern).map(s => s.startsWith(':') ? s : workerLiteral(s))
    const key = workerRouteKey(route.method, segments)
    const kept = seen.get(key)
    if (kept) {
      if (options.onDuplicate) options.onDuplicate(kept, route)
      else console.warn(`Duplicate route skipped: ${key} (kept ${kept.pattern}, skipped ${route.pattern})`)
      return []
    }
    seen.set(key, route)
    let handler = route.handler
    let middlewares = route.middlewares
    if (isRouteConfig(handler)) {
      // createHandler middlewares run before route-level middlewares
      middlewares = (handler.middlewares ?? []).concat(route.middlewares ?? [])
      handler = handler.handler
    }
    if (options.validateHandlers) {
      const label = route.method.toUpperCase() + ' ' + route.pattern
      if (typeof handler !== 'function') throw new TypeError('Handler for ' + label + ' is not a function')
      if (middlewares !== undefined && (!Array.isArray(middlewares) || middlewares.some(m => typeof m !== 'function'))) {
        throw new TypeError('Invalid middleware chain for ' + label)
      }
    }
    return [{ segments, method: route.method.toUpperCase(), handler, middlewares }]
  }).sort((a, b) => compareSegments(a.segments, b.segments))

  function handleError(err: unknown, req: Request, env: TEnv, ctx: TCtx) {
    if (onError) return onError(err, req, env, ctx)
    return new Response('Internal Server Error', { status: 500 })
  }

  return {
    async fetch(req: Request, env: TEnv, ctx: TCtx): Promise<Response> {
      const url = new URL(req.url)
      const pathname = url.pathname
      const segments = pathSegments(pathname).map(workerLiteral)
      const method = req.method.toUpperCase()

      let matched: { handler: unknown; middlewares?: RouteMiddleware<WorkerRouteContext<TEnv, TCtx>>[]; params: Record<string, string> } | null = null
      for (const route of resolved) {
        if (route.method !== method) continue
        const result = matchRoute(route.segments, segments)
        if (result) {
          matched = { handler: route.handler, middlewares: route.middlewares, params: result.params }
          break
        }
      }

      if (!matched) {
        if (!notFound) return new Response('Not Found', { status: 404 })
        try {
          // Await here so sync throws and rejected fallback promises share the same boundary.
          return await notFound(req, env, ctx)
        } catch (err) {
          return handleError(err, req, env, ctx)
        }
      }

      const routeCtx: WorkerRouteContext<TEnv, TCtx> = {
        req,
        env,
        ctx,
        params: matched.params,
        res: { status: 200, headers: {}, body: null },
      }

      let result: unknown
      try {
        // Runtime validation: handler must be a function
        if (typeof matched.handler !== 'function') {
          throw new TypeError(`Handler for ${req.method} ${pathname} is not a function (got ${typeof matched.handler})`)
        }

        const middlewares = matched.middlewares ?? []
        for (const middleware of middlewares) {
          if (typeof middleware !== 'function') {
            throw new TypeError(`Middleware for ${req.method} ${pathname} is not a function (got ${typeof middleware})`)
          }
        }

        // Koa-style chain: each middleware receives (ctx, next); the last next
        // invokes the route handler. A short-circuiting middleware (no next call)
        // stops the chain without the handler.
        const dispatch = async (i: number): Promise<unknown> => {
          if (i === middlewares.length) {
            return (matched.handler as (ctx: WorkerRouteContext<TEnv, TCtx>) => unknown)(routeCtx)
          }
          const middleware = middlewares[i]
          let called = false
          let downstream: unknown
          const value = await middleware(routeCtx, async () => {
            if (called) throw new Error('next() called multiple times')
            called = true
            downstream = await dispatch(i + 1)
            return downstream
          })
          // Await-only middleware forwards its child's value; explicit null chooses ctx.res.
          return value === undefined ? downstream : value
        }
        result = await dispatch(0)

        if (result instanceof Response) return result

        if (result !== undefined && result !== null) {
          let jsonString: string
          try {
            jsonString = JSON.stringify(result)
            // A top-level value can disappear via toJSON without throwing.
            if (jsonString === undefined) throw new TypeError('No JSON representation')
          } catch (stringifyErr) {
            throw new TypeError(`Failed to serialize response as JSON: ${stringifyErr instanceof Error ? stringifyErr.message : String(stringifyErr)}`)
          }
          const headers = routeCtx.res.headers
          // Fetch combines differently cased object keys, so spreading a default can produce two media types.
          const hasType = Object.keys(headers).some(name => name.toLowerCase() === 'content-type')
          return new Response(jsonString, {
            status: routeCtx.res.status,
            headers: hasType ? headers : { ...headers, 'Content-Type': 'application/json' },
          })
        }

        return new Response(routeCtx.res.body, {
          status: routeCtx.res.status,
          headers: routeCtx.res.headers,
        })
      } catch (err) {
        return handleError(err, req, env, ctx)
      }
    },
  }
}