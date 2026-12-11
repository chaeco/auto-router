/**
 * Route handler type
 *
 * Supports both single-context and dual-parameter frameworks via two generic params.
 *
 * - Single-context (default, TRes = void): (ctx: TCtx) => any
 *   For single-context handlers (e.g. Hoa). Middleware compatibility is host-specific.
 * - Dual-parameter (TRes provided): (req: TCtx, res: TRes) => any
 *  适用于：Express 等 (req, res) 双参数框架
 *
 * @example Hoa / Koa style:    RouteHandler<HoaContext>
 * @example Express style:      RouteHandler<express.Request, express.Response>
 * @example Request/reply:      RouteHandler<FastifyRequest, FastifyReply>
 * @example Generic (any):      RouteHandler  (default TCtx = any, TRes = void)
 */
export type RouteHandler<TCtx = any, TRes = void> =
  [TRes] extends [void]
  ? (ctx: TCtx) => Promise<any> | any
  : (req: TCtx, res: TRes) => Promise<any> | any

/**
 * Route-level middleware type
 *
 * Follows the Koa-style `(ctx, next)` signature that Hoa uses for middleware,
 * so framework middleware like `@hoajs/zod`'s `zodValidator()` can be attached
 * to a single route via `createHandler`'s third argument.
 */
export type RouteMiddleware<TCtx = any> = (ctx: TCtx, next: () => Promise<any> | any) => Promise<any> | any

/**
 * Route metadata interface
 * Free-form metadata attached to a route via createHandler and carried through
 * to the routes registry. The router never interprets it — authentication and
 * authorization are the application's own middleware concern.
 */
export interface RouteMeta {
  /** Route description */
  description?: string

  /** Other custom metadata */
  [key: string]: unknown
}

// Keep the compatibility fields identical on declaration and registry reads.
type DeclaredMeta<TMeta extends object> = TMeta & Pick<RouteMeta, 'description'>

/** Route information interface */
export interface RouteInfo<TMeta extends object = RouteMeta> {
  method: string
  path: string
  /** Route metadata provided via createHandler (summary, tags, description, etc.) */
  meta?: DeclaredMeta<TMeta>
}

/** Application routes registry interface */
export interface AppRoutesRegistry<TMeta extends object = RouteMeta> {
  /** Every registered route, in registration order. */
  all: RouteInfo<TMeta>[]
}

/** Minimal application interface that auto-router attaches to. */
export interface AppLike<TMeta extends object = RouteMeta> {
  $routes?: AppRoutesRegistry<TMeta>
  $registeredRoutes?: Set<string>
  [method: string]: unknown
}

/**
 * Route handler configuration interface
 * Only supports return value of createHandler function
 */
export interface RouteConfig<TCtx = any, TRes = void, TMeta extends object = RouteMeta> {
  handler: RouteHandler<TCtx, TRes>
  meta?: DeclaredMeta<TMeta>
  /** Route-level middleware chain, registered before the handler */
  middlewares?: RouteMiddleware<TCtx>[]
}

/**
 * Create a route configuration with optional metadata and middleware.
 *
 * Supports three usage patterns:
 * 1. Pure function (recommended for most routes):
 *    export default async (ctx) => { ctx.body = { success: true } }
 *
 * 2. createHandler wrapper (for routes that need metadata):
 *    export default createHandler(async (ctx) => { ... }, { description: 'List users' })
 *
 * 3. createHandler with route-level middlewares (e.g. an auth guard or @hoajs/zod):
 *    export default createHandler(async (ctx) => { ... }, { description: 'Admin' }, [authGuard])
 */
export function createHandler<TCtx = any, TRes = void, TMeta extends object = RouteMeta>(
  handler: RouteHandler<TCtx, TRes>,
  meta?: DeclaredMeta<TMeta>,
  middlewares?: RouteMiddleware<TCtx>[]
): RouteConfig<TCtx, TRes, TMeta> {
  const config: RouteConfig<TCtx, TRes, TMeta> & { __routeConfigBrand: true } = {
    handler,
    // Normalize empty object {} to undefined so callers can safely use `if (config.meta)`
    meta: (meta && Object.keys(meta).length > 0) ? meta : undefined,
    // Normalize empty array [] to undefined so callers can safely use `if (config.middlewares)`
    middlewares: (middlewares && middlewares.length > 0) ? middlewares : undefined,
    __routeConfigBrand: true,
  }
  return config
}

/** Check if a value is a RouteConfig object created by createHandler(). */
export function isRouteConfig(obj: unknown): obj is RouteConfig {
  return !!(
    obj &&
    typeof obj === 'object' &&
    'handler' in obj &&
    typeof (obj as Record<string, unknown>).handler === 'function' &&
    (obj as Record<string, unknown>).__routeConfigBrand === true
  )
}
