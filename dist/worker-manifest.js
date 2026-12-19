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
/** Check if a value is a RouteConfig object created by createHandler(). */
function isRouteConfig(obj) {
    return !!(obj &&
        typeof obj === 'object' &&
        'handler' in obj &&
        typeof obj.handler === 'function' &&
        obj.__routeConfigBrand === true);
}

/** Ordering and identity for resolved paths. Never rewrite the path passed to a handler. */
function compareStrings(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}
function pathSegments(path) {
    return path.split('/').filter(Boolean);
}
/** URL serializes Unicode and spaces; compare segment values without turning encoded slashes into separators. */
function workerLiteral(value) {
    if (/^[a-zA-Z0-9._~!-]+$/.test(value))
        return value;
    try {
        return encodeURIComponent(decodeURIComponent(value));
    }
    catch {
        return value;
    }
}
/** Worker treats every colon-leading segment as one parameter and skips empty segments. */
function workerRouteKey(method, segments) {
    return method.toUpperCase() + ' /' + segments.map(s => s.startsWith(':') ? ':' : workerLiteral(s)).join('/');
}
function compareSegments(a, b) {
    let literalOrder = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const aParam = a[i].startsWith(':');
        const bParam = b[i].startsWith(':');
        if (aParam !== bParam)
            return aParam ? 1 : -1;
        // Two parameters match the same segment: compare the NEXT segment,
        // not their names (e.g. /:z/settings must precede /:a/:page).
        if (!aParam && !literalOrder)
            literalOrder = compareStrings(a[i], b[i]);
    }
    return a.length - b.length || literalOrder;
}

function matchRoute(patternSegments, requestSegments) {
    if (patternSegments.length !== requestSegments.length)
        return null;
    const params = {};
    for (let i = 0; i < patternSegments.length; i++) {
        const patternSegment = patternSegments[i];
        const valueSegment = requestSegments[i];
        if (patternSegment.startsWith(':')) {
            // decodeURIComponent can throw URIError on malformed sequences
            // Return null (no match) instead of crashing the entire request
            try {
                params[patternSegment.slice(1)] = decodeURIComponent(valueSegment);
            }
            catch {
                return null;
            }
        }
        else if (patternSegment !== valueSegment) {
            return null;
        }
    }
    return { params };
}
function createWorkerRouter(options) {
    const { routes, notFound, onError } = options;
    const seen = new Map();
    // Keep the first declaration for each shape without mutating the caller's list.
    const resolved = routes.flatMap(route => {
        const segments = pathSegments(route.pattern).map(s => s.startsWith(':') ? s : workerLiteral(s));
        const key = workerRouteKey(route.method, segments);
        const kept = seen.get(key);
        if (kept) {
            if (options.onDuplicate)
                options.onDuplicate(kept, route);
            else
                console.warn(`Duplicate route skipped: ${key} (kept ${kept.pattern}, skipped ${route.pattern})`);
            return [];
        }
        seen.set(key, route);
        let handler = route.handler;
        let middlewares = route.middlewares;
        if (isRouteConfig(handler)) {
            // createHandler middlewares run before route-level middlewares
            middlewares = (handler.middlewares ?? []).concat(route.middlewares ?? []);
            handler = handler.handler;
        }
        if (options.validateHandlers) {
            const label = route.method.toUpperCase() + ' ' + route.pattern;
            if (typeof handler !== 'function')
                throw new TypeError('Handler for ' + label + ' is not a function');
            if (middlewares !== undefined && (!Array.isArray(middlewares) || middlewares.some(m => typeof m !== 'function'))) {
                throw new TypeError('Invalid middleware chain for ' + label);
            }
        }
        return [{ segments, method: route.method.toUpperCase(), handler, middlewares }];
    }).sort((a, b) => compareSegments(a.segments, b.segments));
    function handleError(err, req, env, ctx) {
        if (onError)
            return onError(err, req, env, ctx);
        return new Response('Internal Server Error', { status: 500 });
    }
    return {
        async fetch(req, env, ctx) {
            const url = new URL(req.url);
            const pathname = url.pathname;
            const segments = pathSegments(pathname).map(workerLiteral);
            const method = req.method.toUpperCase();
            let matched = null;
            for (const route of resolved) {
                if (route.method !== method)
                    continue;
                const result = matchRoute(route.segments, segments);
                if (result) {
                    matched = { handler: route.handler, middlewares: route.middlewares, params: result.params };
                    break;
                }
            }
            if (!matched) {
                if (!notFound)
                    return new Response('Not Found', { status: 404 });
                try {
                    // Await here so sync throws and rejected fallback promises share the same boundary.
                    return await notFound(req, env, ctx);
                }
                catch (err) {
                    return handleError(err, req, env, ctx);
                }
            }
            const routeCtx = {
                req,
                env,
                ctx,
                params: matched.params,
                res: { status: 200, headers: {}, body: null },
            };
            let result;
            try {
                // Runtime validation: handler must be a function
                if (typeof matched.handler !== 'function') {
                    throw new TypeError(`Handler for ${req.method} ${pathname} is not a function (got ${typeof matched.handler})`);
                }
                const middlewares = matched.middlewares ?? [];
                for (const middleware of middlewares) {
                    if (typeof middleware !== 'function') {
                        throw new TypeError(`Middleware for ${req.method} ${pathname} is not a function (got ${typeof middleware})`);
                    }
                }
                // Koa-style chain: each middleware receives (ctx, next); the last next
                // invokes the route handler. A short-circuiting middleware (no next call)
                // stops the chain without the handler.
                const dispatch = async (i) => {
                    if (i === middlewares.length) {
                        return matched.handler(routeCtx);
                    }
                    const middleware = middlewares[i];
                    let called = false;
                    let downstream;
                    const value = await middleware(routeCtx, async () => {
                        if (called)
                            throw new Error('next() called multiple times');
                        called = true;
                        downstream = await dispatch(i + 1);
                        return downstream;
                    });
                    // Await-only middleware forwards its child's value; explicit null chooses ctx.res.
                    return value === undefined ? downstream : value;
                };
                result = await dispatch(0);
                if (result instanceof Response)
                    return result;
                if (result !== undefined && result !== null) {
                    let jsonString;
                    try {
                        jsonString = JSON.stringify(result);
                        // A top-level value can disappear via toJSON without throwing.
                        if (jsonString === undefined)
                            throw new TypeError('No JSON representation');
                    }
                    catch (stringifyErr) {
                        throw new TypeError(`Failed to serialize response as JSON: ${stringifyErr instanceof Error ? stringifyErr.message : String(stringifyErr)}`);
                    }
                    const headers = routeCtx.res.headers;
                    // Fetch combines differently cased object keys, so spreading a default can produce two media types.
                    const hasType = Object.keys(headers).some(name => name.toLowerCase() === 'content-type');
                    return new Response(jsonString, {
                        status: routeCtx.res.status,
                        headers: hasType ? headers : { ...headers, 'Content-Type': 'application/json' },
                    });
                }
                return new Response(routeCtx.res.body, {
                    status: routeCtx.res.status,
                    headers: routeCtx.res.headers,
                });
            }
            catch (err) {
                return handleError(err, req, env, ctx);
            }
        },
    };
}

export { createWorkerRouter };
//# sourceMappingURL=worker-manifest.js.map
