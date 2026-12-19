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
type RouteHandler<TCtx = any, TRes = void> = [
    TRes
] extends [void] ? (ctx: TCtx) => Promise<any> | any : (req: TCtx, res: TRes) => Promise<any> | any;
/**
 * Route-level middleware type
 *
 * Follows the Koa-style `(ctx, next)` signature that Hoa uses for middleware,
 * so framework middleware like `@hoajs/zod`'s `zodValidator()` can be attached
 * to a single route via `createHandler`'s third argument.
 */
type RouteMiddleware<TCtx = any> = (ctx: TCtx, next: () => Promise<any> | any) => Promise<any> | any;
/**
 * Route metadata interface
 * Free-form metadata attached to a route via createHandler and carried through
 * to the routes registry. The router never interprets it — authentication and
 * authorization are the application's own middleware concern.
 */
interface RouteMeta {
    /** Route description */
    description?: string;
    /** Other custom metadata */
    [key: string]: unknown;
}
type DeclaredMeta<TMeta extends object> = TMeta & Pick<RouteMeta, 'description'>;
/** Route information interface */
interface RouteInfo<TMeta extends object = RouteMeta> {
    method: string;
    path: string;
    /** Route metadata provided via createHandler (summary, tags, description, etc.) */
    meta?: DeclaredMeta<TMeta>;
}
/** Application routes registry interface */
interface AppRoutesRegistry<TMeta extends object = RouteMeta> {
    /** Every registered route, in registration order. */
    all: RouteInfo<TMeta>[];
}
/** Minimal application interface that auto-router attaches to. */
interface AppLike<TMeta extends object = RouteMeta> {
    $routes?: AppRoutesRegistry<TMeta>;
    $registeredRoutes?: Set<string>;
    [method: string]: unknown;
}
/**
 * Route handler configuration interface
 * Only supports return value of createHandler function
 */
interface RouteConfig<TCtx = any, TRes = void, TMeta extends object = RouteMeta> {
    handler: RouteHandler<TCtx, TRes>;
    meta?: DeclaredMeta<TMeta>;
    /** Route-level middleware chain, registered before the handler */
    middlewares?: RouteMiddleware<TCtx>[];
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
declare function createHandler<TCtx = any, TRes = void, TMeta extends object = RouteMeta>(handler: RouteHandler<TCtx, TRes>, meta?: DeclaredMeta<TMeta>, middlewares?: RouteMiddleware<TCtx>[]): RouteConfig<TCtx, TRes, TMeta>;
/** Check if a value is a RouteConfig object created by createHandler(). */
declare function isRouteConfig(obj: unknown): obj is RouteConfig;

/**
 * Shared log sink signature.
 *
 * Route discovery (`scan-controllers`) and route registration
 * (`route-registration`) both report progress through this callback, and the
 * `onLog` option on every public entry point accepts it directly.
 */
type LogFn = (level: 'info' | 'warn' | 'error', message: string) => void;

/**
 * Ignore-pattern helpers shared by the auto-router scanner and the
 * worker-manifest builder.
 *
 * Patterns are matched against each directory entry's basename — a file or
 * folder name. Each pattern can target files, folders, or both (`type`), so
 * `{ pattern: '^__', type: 'dir' }` skips `__`-prefixed folders at any depth
 * without touching `__`-prefixed files. A bare string / RegExp is shorthand
 * for `type: 'both'`.
 */
type IgnoreTarget = 'file' | 'dir' | 'both';
interface IgnorePatternEntry {
    /** Regex source string or RegExp instance, matched against the entry name. */
    pattern: string | RegExp;
    /** Which entry kinds this pattern applies to. Defaults to 'both'. */
    type?: IgnoreTarget;
}
type IgnorePattern = string | RegExp | IgnorePatternEntry;

/**
 * Single auto-router configuration options.
 *
 * The router only registers routes: it never decides which routes are public
 * or protected. Authentication and authorization belong to your own (global or
 * route-level) middleware.
 */
interface AutoRouterOptions {
    dir?: string;
    prefix?: string | string[];
    strict?: boolean;
    logging?: boolean;
    ignore?: IgnorePattern[];
    requiredRoutes?: readonly {
        method: string;
        path: string;
    }[];
    onLog?: LogFn;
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
declare function autoRouter(options?: AutoRouterOptions | AutoRouterOptions[]): (app: AppLike<object>) => Promise<void>;

/** Static route entry — callers statically import handlers and declare method/path. */
interface StaticRoute {
    /** HTTP method, e.g. 'get', 'post', 'put', 'delete', 'patch'. */
    method: string;
    /** Full route path, e.g. '/api/v1/auth/login'. */
    path: string;
    /** Route handler function or createHandler return value. */
    handler: unknown;
}
/** staticAutoRouter configuration. */
interface StaticAutoRouterOptions {
    /** Static route list. */
    routes: StaticRoute[];
    /** Whether to print registration logs. */
    logging?: boolean;
    /** Required shapes, checked after all candidates are tried. */
    requiredRoutes?: readonly {
        method: string;
        path: string;
    }[];
    /** Custom log sink. */
    onLog?: LogFn;
}
/** Static router plugin for runtimes without filesystem access. */
declare function staticAutoRouter(options: StaticAutoRouterOptions): (app: AppLike<object>) => Promise<void>;

export { autoRouter, createHandler, isRouteConfig, staticAutoRouter };
export type { AppLike, AppRoutesRegistry, AutoRouterOptions, IgnorePattern, IgnorePatternEntry, IgnoreTarget, RouteConfig, RouteHandler, RouteInfo, RouteMeta, RouteMiddleware, StaticAutoRouterOptions, StaticRoute };
