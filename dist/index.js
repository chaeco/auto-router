import { resolve, join } from 'path';
import { pathToFileURL } from 'url';
import { realpathSync, readdirSync, statSync } from 'fs';

/** Ordering and identity for resolved paths. Never rewrite the path passed to a handler. */
function routeDedupeKey(method, path) {
    // Keep literals (including case and any suffix after a parameter name) intact.
    return `${method.toUpperCase()} ${path.replace(/(^|\/):[A-Za-z0-9_]+/g, '$1:')}`;
}
function compareStrings(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}
function pathSegments(path) {
    return path.split('/').filter(Boolean);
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
// Equal shapes retain declaration order (or the scanner's deterministic traversal order).
function compareRouteOrder(a, b) {
    return compareSegments(pathSegments(a.path), pathSegments(b.path))
        || compareStrings(a.method.toUpperCase(), b.method.toUpperCase());
}

/** Shared HTTP method constants. */
const HTTP_METHODS = ['get', 'post', 'put', 'delete', 'patch', 'head', 'options'];

/**
 * Route-name validation and conversion.
 *
 * Parameter names keep their original casing — `[userId]` registers as
 * `:userId` and `ctx.params.userId` reads the same way a hand-written
 * Express route would. Registration keys are derived separately from the
 * route shape; parsing must not change the handler's parameter names.
 */
// Route-name grammar: the route name is a `-`-joined sequence of static
// text segments and `[param]` tokens, alternating. Static text may contain
// hyphens (as literal `-` joins and inside static names like `user-info`)
// but never brackets; params are single non-empty `[param]` tokens.
const SEGMENT = '([^\\[\\]]+|\\[[^\\[\\]]+\\])';
const ROUTE_NAME_PATTERN = new RegExp(`^${SEGMENT}(-${SEGMENT})*$`);
// A directory segment is either pure static text or a single whole-segment
// `[param]` — a param must span the entire segment, never glue to static text.
const DIR_PARAM_PATTERN = /^\[[^\[\]\s]+\]$/;
// ASCII-only content for parameter names — `\w` in JS would otherwise let
// `[用户名]` slip through, so params must stay ASCII-safe in file names.
const ASCII_PARAM = /^[A-Za-z0-9_]+$/;
/** Extract every `[param]` token's content, or empty if the name has none. */
function paramTokens(name) {
    return (name.match(/\[([^\[\]]+)\]/g) ?? []).map((token) => token.slice(1, -1));
}
/**
 * Validate a route-name fragment (everything after `method-` in a file name).
 * Throws on malformed `[param]` syntax.
 */
function validateRouteName(rawName) {
    if (rawName.includes('[]')) {
        throw new Error('Empty parameters not allowed [], use [id] instead of []');
    }
    // A leading or trailing dash means an empty path segment at the boundary —
    // almost always a typo (`users-` intended as `users/[id]`, or `-a` as `a`).
    if (rawName.startsWith('-') || rawName.endsWith('-')) {
        throw new Error(`Invalid route name "${rawName}": must not start or end with "-" — use [id] for a dynamic segment`);
    }
    if (!rawName.includes('[') && !rawName.includes(']')) {
        return;
    }
    if (!ROUTE_NAME_PATTERN.test(rawName)) {
        throw new Error(`Invalid parameter syntax in "${rawName}": params ([id]) and static text must alternate, joined by "-"`);
    }
    for (const name of paramTokens(rawName)) {
        if (!ASCII_PARAM.test(name)) {
            throw new Error(`Invalid parameter name "${name}" in "${rawName}": only ASCII letters, digits and underscore allowed`);
        }
    }
}
/**
 * Validate a directory segment (single path segment, at most one `[param]`).
 * Throws on malformed bracket syntax or empty brackets.
 */
function validateDirectorySegment(segment) {
    if (!segment.includes('[') && !segment.includes(']')) {
        return;
    }
    if (DIR_PARAM_PATTERN.test(segment)) {
        const name = segment.slice(1, -1);
        if (!ASCII_PARAM.test(name)) {
            throw new Error(`Invalid parameter name "${name}" in directory "${segment}": only ASCII letters, digits and underscore allowed`);
        }
        return;
    }
    const paramContent = segment.slice(segment.indexOf('[') + 1, segment.indexOf(']'));
    if (paramContent.includes(' ') || paramContent === '') {
        throw new Error(`Invalid parameter syntax in directory "${segment}": a parameter must be a single [id] segment without spaces`);
    }
    throw new Error(`Invalid parameter syntax in directory "${segment}": a parameter must be a single [id] segment`);
}
/**
 * Convert a route name fragment (everything after `method-` in a file name)
 * to an Express-style path segment using three ordered regex passes.
 *
 * Pass order matters: step 2 must precede step 3 to avoid mis-converting
 * adjacent params like `[a]-[b]`.
 */
function parseRouteName(rawName) {
    validateRouteName(rawName);
    return rawName
        .replace(/\[([A-Za-z0-9_]+)\]/g, ':$1')
        .replace(/-:/g, '/:')
        .replace(/:([A-Za-z0-9_]+)-/g, ':$1/');
}
/**
 * Convert a directory segment that may contain `[param]` brackets to
 * an Express-style `:param` segment. Only the bracket substitution applies —
 * no hyphen-to-slash logic since directory names are single segments.
 */
function parseDirectorySegment(segment) {
    validateDirectorySegment(segment);
    return segment.replace(/\[([A-Za-z0-9_]+)\]/g, ':$1');
}

/**
 * Shared file-name and directory-name validation for auto-router.
 */
/**
 * Validate a route file name.
 *
 * Accepts:
 * - Exact HTTP method (e.g. `get.ts`, `post.ts`)
 * - Method-prefixed with dash (e.g. `get-users.ts`, `post-[id].ts`)
 * Rejects:
 * - Wrong-cased method prefix (e.g. `GET-users.ts`, `Post-users.ts`)
 * - Malformed [param] syntax (e.g. `get-[].ts`, `get-[a][b].ts`)
 * - Unknown file names
 */
function validateFileName(fileName) {
    const nameWithoutExt = fileName.replace(/\.(ts|js)$/, '');
    if (HTTP_METHODS.includes(nameWithoutExt)) {
        return { valid: true, method: nameWithoutExt };
    }
    let matchedMethod;
    for (const method of HTTP_METHODS) {
        if (nameWithoutExt.startsWith(method + '-')) {
            matchedMethod = method;
            break;
        }
    }
    if (!matchedMethod) {
        const wrongCasedMethod = HTTP_METHODS.find(method => nameWithoutExt.toLowerCase().startsWith(method + '-'));
        if (wrongCasedMethod) {
            return {
                valid: false,
                error: `File name uses "${nameWithoutExt.slice(0, wrongCasedMethod.length)}" — HTTP method prefix must be lowercase, e.g. "${wrongCasedMethod}-..."`,
            };
        }
        return {
            valid: false,
            error: `File name must be a valid HTTP method or start with method- (${HTTP_METHODS.join('|')})`,
        };
    }
    const routeName = nameWithoutExt === matchedMethod ? '' : nameWithoutExt.substring(matchedMethod.length + 1);
    if (routeName) {
        try {
            validateRouteName(routeName);
        }
        catch (err) {
            return {
                valid: false,
                error: err instanceof Error ? err.message : String(err),
            };
        }
    }
    return { valid: true, method: matchedMethod };
}
/** Check whether a directory name is an HTTP method keyword (case-insensitive). */
function isHttpMethodKeyword(name) {
    return HTTP_METHODS.includes(name.toLowerCase());
}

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
function describe(entry) {
    if (typeof entry === 'string')
        return entry;
    if (entry instanceof RegExp)
        return entry.toString();
    return typeof entry.pattern === 'string' ? entry.pattern : String(entry.pattern);
}
/**
 * Compile user-provided ignore patterns into `CompiledIgnorePattern` instances.
 * Throws with a clear message (index + source) when a pattern is not a string /
 * RegExp, its `type` is invalid, or a string is not valid regex.
 */
function compileIgnorePatterns(patterns) {
    if (!patterns || patterns.length === 0)
        return [];
    return patterns.map((raw, index) => {
        let pattern;
        let target;
        if (typeof raw === 'string' || raw instanceof RegExp) {
            pattern = raw;
            target = 'both';
        }
        else {
            // Runtime JS can pass anything; give a clear error instead of a confusing
            // TypeError (e.g. `null`) or a silent no-op before the pattern check.
            if (!raw || typeof raw !== 'object') {
                throw new Error(`Invalid ignore entry at index ${index}: expected a string, RegExp, or { pattern, type } object`);
            }
            pattern = raw.pattern;
            target = raw.type ?? 'both';
        }
        if (typeof pattern !== 'string' && !(pattern instanceof RegExp)) {
            throw new Error(`Invalid ignore entry at index ${index}: "pattern" must be a string or RegExp`);
        }
        if (target !== 'file' && target !== 'dir' && target !== 'both') {
            throw new Error(`Invalid ignore type at index ${index}: "${String(target)}" — expected "file", "dir" or "both"`);
        }
        if (typeof pattern === 'string') {
            try {
                pattern = new RegExp(pattern);
            }
            catch (err) {
                throw new Error(`Invalid ignore pattern at index ${index} ("${describe(raw)}"): ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        return { regex: pattern, target };
    });
}
/**
 * Returns true when `entryName` matches any ignore pattern that applies to the
 * entry kind (`isDirectory`). `lastIndex` is reset first so a `/g`- or
 * `/y`-flagged pattern supplied by the caller cannot carry state between calls
 * and produce alternating results.
 */
function isIgnored(entryName, isDirectory, patterns) {
    for (const { regex, target } of patterns) {
        const applies = target === 'both' || (target === 'file' && !isDirectory) || (target === 'dir' && isDirectory);
        if (!applies)
            continue;
        regex.lastIndex = 0;
        if (regex.test(entryName))
            return true;
    }
    return false;
}

function matchesExtension(name, extensions) {
    if (extensions === 'both') {
        return (name.endsWith('.ts') && !name.endsWith('.d.ts')) || name.endsWith('.js');
    }
    return name.endsWith(`.${extensions}`) && !name.endsWith('.d.ts');
}
/**
 * Scan in depth-first name order so equivalent route candidates have a stable
 * tie-breaker even on filesystems with unspecified directory enumeration order.
 */
function scanControllerFiles(rootDir, options) {
    const routes = [];
    const root = resolve(rootDir);
    const realRoot = realpathSync(root);
    const ancestors = new Set([realRoot]);
    function scanDirectory(dirPath, basePath, realDir) {
        // Dirent types avoid one stat() per entry. Symlinks are the only entries
        // that still stat: the previous implementation used statSync (which
        // follows links), so a link to a directory is scanned as a directory and
        // a link to a file is treated as a file. Broken links fail the stat and
        // are skipped exactly as before.
        const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => compareStrings(a.name, b.name));
        for (const entry of entries) {
            const name = entry.name;
            const entryPath = join(dirPath, name);
            let kind = entry;
            if (entry.isSymbolicLink()) {
                try {
                    kind = statSync(entryPath);
                }
                catch (err) {
                    options.onStatError?.(entryPath, err);
                    continue;
                }
            }
            const isDirectory = kind.isDirectory();
            // Skip ignored entries before validation — a matched folder is skipped
            // whole (no recursion), a matched file silently (no error log). The
            // entry's kind decides which patterns apply (file / dir / both).
            if (isIgnored(name, isDirectory, options.ignore))
                continue;
            if (isDirectory) {
                if (isHttpMethodKeyword(name)) {
                    options.onMethodKeywordDirectory?.(name);
                }
                let dirSegment;
                try {
                    dirSegment = parseDirectorySegment(name);
                }
                catch (err) {
                    options.onInvalidDirectory?.(entryPath, err);
                    continue;
                }
                try {
                    const target = entry.isSymbolicLink() ? realpathSync(entryPath) : join(realDir, name);
                    if (ancestors.has(target)) {
                        options.onReadError?.(entryPath, new Error('symlink cycle'));
                        continue;
                    }
                    ancestors.add(target);
                    try {
                        scanDirectory(entryPath, `${basePath}/${dirSegment}`, target);
                    }
                    finally {
                        // Two sibling aliases to the same target are distinct route mounts.
                        ancestors.delete(target);
                    }
                }
                catch (err) {
                    options.onReadError?.(entryPath, err);
                }
                continue;
            }
            if (!kind.isFile() || !matchesExtension(name, options.extensions))
                continue;
            const validation = validateFileName(name);
            if (!validation.valid) {
                options.onInvalidFile?.(entryPath, validation.error ?? 'Invalid file name');
                continue;
            }
            const method = validation.method;
            const leaf = parseRouteName(name.replace(/\.(ts|js)$/, '').slice(method.length + 1));
            const fullPath = leaf ? `${basePath}/${leaf}` : basePath;
            routes.push({ method, filePath: entryPath, routePath: fullPath });
        }
    }
    scanDirectory(root, '', realRoot);
    return routes;
}
function discoverRoutes(dir, { prefix, ignore, ext = 'both', log }) {
    function report(level, message, err) {
        log?.(level, message);
        log?.(level, `   ${level === 'warn' ? '⚠️ ' : '❌'} ${err instanceof Error ? err.message : String(err)}`);
    }
    return scanControllerFiles(dir, {
        ignore, extensions: ext,
        onMethodKeywordDirectory: name => log?.('warn', `⚠️  Warning: Directory name "${name}" is an HTTP method keyword, consider renaming`),
        onInvalidDirectory: (path, err) => report('error', `❌ Skip directory: ${path}`, err),
        onInvalidFile: (path, err) => report('error', `❌ Skip file: ${path}`, err),
        onReadError: (path, err) => report('warn', `⚠️  Skip directory (scan failed): ${path}`, err),
        onStatError: (path, err) => report('warn', `⚠️  Skip entry (stat failed): ${path}`, err),
    }).map(({ method, routePath, filePath }) => ({
        method, path: (prefix + routePath).replace(/\/+/g, '/'), filePath,
    }));
}

/**
 * Create a route configuration with optional metadata and middleware.
 *
 * Supports three usage patterns:
 * 1. Pure function (recommended for most routes):
 *    export default async (ctx) => { ctx.body = { success: true } }
 *
 * 2. createHandler wrapper (for routes that need metadata):
 *    export default createHandler(async (ctx) => { ... }, { requiresAuth: true })
 *
 * 3. createHandler with route-level middlewares (e.g. @hoajs/zod):
 *    export default createHandler(async (ctx) => { ... }, { requiresAuth: true }, [zodValidator(...)])
 */
function createHandler(handler, meta, middlewares) {
    const config = {
        handler,
        // Normalize empty object {} to undefined so callers can safely use `if (config.meta)`
        meta: (meta && Object.keys(meta).length > 0) ? meta : undefined,
        // Normalize empty array [] to undefined so callers can safely use `if (config.middlewares)`
        middlewares: (middlewares && middlewares.length > 0) ? middlewares : undefined,
        __routeConfigBrand: true,
    };
    return config;
}
/** Check if a value is a RouteConfig object created by createHandler(). */
function isRouteConfig(obj) {
    return !!(obj &&
        typeof obj === 'object' &&
        'handler' in obj &&
        typeof obj.handler === 'function' &&
        obj.__routeConfigBrand === true);
}

/**
 * Match a route against a filter pattern.
 *
 * Pattern formats:
 * - Path only (matches all methods): '/api/users', '/api/admin/*'
 * - Method + path (matches specific method): 'GET /api/users', 'POST /api/auth/login'
 *
 * Path matching rules:
 * - Exact match (with or without prefix): '/users' matches '/api/users'
 * - Wildcard suffix: '/api/admin/*' matches '/api/admin/foo' and '/api/admin/foo/bar' but NOT '/api/admin' itself
 */
const HTTP_METHODS_UPPER = HTTP_METHODS.map(m => m.toUpperCase());
function matchesFilter(routePath, routeMethod, pattern, prefix) {
    let patternMethod;
    let pathPattern = pattern;
    const spaceIndex = pattern.indexOf(' ');
    if (spaceIndex !== -1) {
        const maybeMethod = pattern.slice(0, spaceIndex).toUpperCase();
        if (HTTP_METHODS_UPPER.includes(maybeMethod)) {
            patternMethod = maybeMethod;
            pathPattern = pattern.slice(spaceIndex + 1);
        }
    }
    if (patternMethod && patternMethod !== routeMethod.toUpperCase()) {
        return false;
    }
    const isWildcard = pathPattern.endsWith('/*');
    const basePattern = isWildcard ? pathPattern.slice(0, -2) : pathPattern;
    const candidatePaths = [routePath];
    if (prefix && routePath.startsWith(prefix)) {
        const stripped = routePath.slice(prefix.length) || '/';
        candidatePaths.push(stripped);
    }
    for (const candidate of candidatePaths) {
        if (isWildcard) {
            if (candidate.startsWith(basePattern + '/')) {
                return true;
            }
        }
        else {
            if (candidate === basePattern) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Shared auth resolution and force-pattern tracking for auto-router.
 */
/**
 * Resolve the `requiresAuth` state for a single route.
 *
 * Priority: explicit meta > forceProtected > forcePublic > defaultRequiresAuth
 */
function resolveAuth(options) {
    const { routePath, method, routeMeta, defaultRequiresAuth, forcePublic, forceProtected, prefix } = options;
    const matchedPublicPattern = forcePublic?.find(pattern => matchesFilter(routePath, method, pattern, prefix));
    const matchedProtectedPattern = forceProtected?.find(pattern => matchesFilter(routePath, method, pattern, prefix));
    if (routeMeta?.requiresAuth !== undefined) {
        return { requiresAuth: routeMeta.requiresAuth, matchedPublicPattern, matchedProtectedPattern };
    }
    if (matchedProtectedPattern) {
        return { requiresAuth: true, matchedPublicPattern, matchedProtectedPattern };
    }
    if (matchedPublicPattern) {
        return { requiresAuth: false, matchedPublicPattern, matchedProtectedPattern };
    }
    return { requiresAuth: defaultRequiresAuth, matchedPublicPattern, matchedProtectedPattern };
}
/**
 * Track forcePublic/forceProtected pattern matches, conflicts, and overrides,
 * then emit structured warnings at the end of route registration.
 */
class ForcePatternTracker {
    constructor() {
        this.matchedForcePublicPatterns = new Set();
        this.matchedForceProtectedPatterns = new Set();
        this.overriddenByMeta = [];
        this.conflictRoutes = [];
    }
    /** Record a forcePublic/forceProtected pattern match. */
    addMatch(publicPattern, protectedPattern) {
        if (publicPattern)
            this.matchedForcePublicPatterns.add(publicPattern);
        if (protectedPattern)
            this.matchedForceProtectedPatterns.add(protectedPattern);
    }
    /** Record a conflict where both forcePublic and forceProtected matched the same route. */
    addConflict(route, publicPattern, protectedPattern) {
        this.conflictRoutes.push({ route, publicPattern, protectedPattern });
    }
    /** Record an override where explicit createHandler meta overrode a force pattern. */
    addOverride(route, pattern, type) {
        this.overriddenByMeta.push({ route, pattern, type });
    }
    /** Emit warnings for conflicts, overrides, and unmatched patterns. */
    logWarnings(log, forcePublic, forceProtected) {
        for (const { route, publicPattern, protectedPattern } of this.conflictRoutes) {
            log('warn', `⚠️  Route "${route}" matched both forcePublic ("${publicPattern}") and forceProtected ("${protectedPattern}") — forceProtected wins`);
        }
        for (const { route, pattern, type } of this.overriddenByMeta) {
            log('warn', `⚠️  ${type} pattern "${pattern}" matched "${route}" but has no effect — route has explicit createHandler meta`);
        }
        if (forcePublic) {
            for (const pattern of forcePublic) {
                if (!this.matchedForcePublicPatterns.has(pattern)) {
                    log('warn', `⚠️  forcePublic pattern "${pattern}" did not match any registered route (check for typos or outdated config)`);
                }
            }
        }
        if (forceProtected) {
            for (const pattern of forceProtected) {
                if (!this.matchedForceProtectedPatterns.has(pattern)) {
                    log('warn', `⚠️  forceProtected pattern "${pattern}" did not match any registered route (check for typos or outdated config)`);
                }
            }
        }
    }
}

// Pending framework promises coordinate overlapping plugin installs. They are not registrations.
const pendingByApp = new WeakMap();
function createRegistration(app, options) {
    const routes = app.$routes ?? (app.$routes = { publicRoutes: [], protectedRoutes: [], all: [] });
    const keys = app.$registeredRoutes ?? (app.$registeredRoutes = new Set());
    const pending = pendingByApp.get(app) ?? new Map();
    pendingByApp.set(app, pending);
    const tracker = new ForcePatternTracker();
    const log = options.onLog ?? ((level, message) => {
        if (options.logging)
            console[level === 'info' ? 'log' : level](message);
    });
    function skipDuplicate(route, key = routeDedupeKey(route.method, route.path)) {
        if (!keys.has(key))
            return false;
        if (route.filePath)
            log('error', `❌ Skip file: ${route.filePath}`);
        log('error', `❌ Duplicate route: ${key} — skipped`);
        return true;
    }
    async function register(route, { handler, meta, middlewares }) {
        const { path, method } = route;
        const key = routeDedupeKey(method, path);
        while (pending.has(key)) {
            try {
                await pending.get(key);
            }
            catch {
                // A rejected attempt leaves the key available for this candidate.
            }
        }
        if (skipDuplicate(route, key))
            return;
        const { requiresAuth, matchedPublicPattern, matchedProtectedPattern } = resolveAuth({
            ...options, routePath: path, method, routeMeta: meta,
        });
        // The framework is the commit boundary. Don't reserve the key or report an
        // auth match, a route or a success line if it rejects this candidate.
        try {
            const result = app[method.toLowerCase()](path, ...(middlewares ?? []), handler);
            // Some frameworks return the (thenable) app itself, not a registration promise.
            if (result !== app && typeof result?.then === 'function') {
                const accepted = Promise.resolve(result);
                pending.set(key, accepted);
                try {
                    await accepted;
                }
                finally {
                    pending.delete(key);
                }
            }
        }
        catch (err) {
            const source = route.filePath ? ` (${route.filePath})` : '';
            log('error', `❌ Framework rejected ${method.toUpperCase()} ${path}${source}: ${err instanceof Error ? err.message : String(err)}`);
            return;
        }
        keys.add(key);
        const entry = { method: method.toUpperCase(), path };
        const info = { ...entry, requiresAuth };
        if (meta)
            info.meta = meta;
        routes.all.push(info);
        const group = requiresAuth ? routes.protectedRoutes : routes.publicRoutes;
        group.push(entry);
        tracker.addMatch(matchedPublicPattern, matchedProtectedPattern);
        if (meta?.requiresAuth !== undefined) {
            if (matchedProtectedPattern)
                tracker.addOverride(path, matchedProtectedPattern, 'forceProtected');
            else if (matchedPublicPattern)
                tracker.addOverride(path, matchedPublicPattern, 'forcePublic');
        }
        else if (matchedPublicPattern && matchedProtectedPattern) {
            tracker.addConflict(path, matchedPublicPattern, matchedProtectedPattern);
        }
        log('info', `✅ ${entry.method.padEnd(7)} ${path}${requiresAuth ? ' 🔒' : ''}`);
    }
    function summarize() {
        tracker.logWarnings(log, options.forcePublic, options.forceProtected);
        log('info', '📋 Registered routes:');
        if (!routes.all.length) {
            log('warn', '⚠️  No routes registered!');
        }
        else {
            log('info', `   Total: ${routes.all.length}`);
            log('info', `   Public: ${routes.publicRoutes.length}`);
            log('info', `   Protected: ${routes.protectedRoutes.length}`);
        }
    }
    return { log, register, skipDuplicate, summarize };
}

function readController(module, strict, filePath, log) {
    const handler = module.default;
    if (handler == null)
        return;
    if (!handler) {
        throw new Error(`Default export is a falsy non-null value (${JSON.stringify(handler)}), expected a function or createHandler result`);
    }
    if (strict && typeof handler !== 'function' && !isRouteConfig(handler)) {
        throw new Error(`In strict mode, only functions or createHandler results are allowed (got ${typeof handler})`);
    }
    const namedExports = Object.keys(module).filter(key => key !== 'default');
    if (namedExports.length) {
        throw new Error(`File can only have default export, named exports are not allowed: ${namedExports.join(', ')}`);
    }
    if (isRouteConfig(handler))
        return handler;
    if (typeof handler === 'function')
        return { handler: handler };
    if (typeof handler === 'object') {
        if (!('handler' in handler) || typeof handler.handler !== 'function')
            throw new Error('Exported object must contain handler function');
        log('warn', `⚠️  Warning: ${filePath}`);
        log('warn', '   ⚠️  Detected non-recommended export method (non-strict mode)');
        return handler;
    }
    throw new Error(`Unsupported export type: ${typeof handler}`);
}
function importController(filePath) {
    return import(pathToFileURL(filePath).href);
}
async function loadRoutes(app, configs) {
    const registrations = [];
    const candidates = [];
    for (const config of configs) {
        const registration = createRegistration(app, config);
        const { log } = registration;
        log('info', `🔄 Scanning controller directory: ${config.dir}`);
        try {
            for (const route of discoverRoutes(config.dir, { prefix: config.prefix, ignore: config.ignore, log })) {
                candidates.push({ ...route, registration, strict: config.strict });
            }
            registrations.push(registration);
        }
        catch (err) {
            log('error', `❌ Failed to scan directory: ${resolve(config.dir)}`);
            log('error', `   ❌ ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    candidates.sort(compareRouteOrder);
    // Preload independent shapes concurrently. Don't execute duplicate modules
    // for their side effects; keep them as fallbacks if an earlier candidate fails.
    const scheduled = new Set(app.$registeredRoutes);
    const imports = await Promise.allSettled(candidates.map(route => {
        const key = routeDedupeKey(route.method, route.path);
        if (scheduled.has(key))
            return undefined;
        scheduled.add(key);
        return importController(route.filePath);
    }));
    for (const [i, route] of candidates.entries()) {
        const { registration, strict, filePath } = route;
        if (registration.skipDuplicate(route))
            continue;
        try {
            const result = imports[i];
            if (result.status === 'rejected')
                throw result.reason;
            const module = result.value ?? await importController(filePath);
            const config = readController(module, strict, filePath, registration.log);
            if (config)
                await registration.register(route, config);
        }
        catch (err) {
            registration.log('error', `❌ Failed to load route: ${filePath}`);
            registration.log('error', `   ❌ ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    for (const registration of registrations)
        registration.summarize();
}

/**
 * Auto router plugin - factory function
 *
 * Supports both single configuration and merged configuration (array)
 *
 * Options:
 *   - dir: Controller directory path (default: './controllers')
 *   - prefix: API route prefix, supports string or array (default: '/api')
 *   - defaultRequiresAuth: Global default permission requirement (default: false)
 *     false: All interfaces are public by default, unless explicitly set requiresAuth: true
 *     true: All interfaces are protected by default, unless explicitly set requiresAuth: false
 *   - forcePublic: Routes always treated as public, regardless of defaultRequiresAuth
 *     Supports exact paths (with or without prefix) and wildcard suffix /*
 *     Priority: createHandler explicit meta > forceProtected/forcePublic > defaultRequiresAuth
 *   - forceProtected: Routes always treated as protected, regardless of defaultRequiresAuth
 *     Same pattern rules as forcePublic
 *     When a route matches both forcePublic and forceProtected, forceProtected wins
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
 *     { dir: './controllers/admin', prefix: '/api/admin', defaultRequiresAuth: false },
 *     { dir: './controllers/client', prefix: '/api/client', defaultRequiresAuth: true }
 *   ]))
 */
function autoRouter(options = {}) {
    const optionsArray = Array.isArray(options) ? options : [options];
    const expandedOptionsArray = [];
    for (const config of optionsArray) {
        // Compile once per config — shared by every prefix the config expands into.
        const ignore = compileIgnorePatterns(config.ignore);
        const prefixes = Array.isArray(config.prefix)
            ? config.prefix
            : [config.prefix !== undefined ? config.prefix : '/api'];
        for (const prefix of prefixes) {
            const normalizedPrefix = prefix.length > 1 && prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
            expandedOptionsArray.push({
                dir: config.dir || './controllers',
                prefix: normalizedPrefix,
                defaultRequiresAuth: config.defaultRequiresAuth ?? false,
                strict: config.strict ?? true,
                logging: config.logging ?? true,
                forcePublic: config.forcePublic,
                forceProtected: config.forceProtected,
                ignore,
                onLog: config.onLog,
            });
        }
    }
    return async function (app) {
        if (!app) {
            throw new Error('Auto-router plugin requires an application instance');
        }
        await loadRoutes(app, expandedOptionsArray);
    };
}

/** Static router plugin for runtimes without filesystem access. */
function staticAutoRouter(options) {
    const { routes, defaultRequiresAuth = false, logging = true } = options;
    return async function (app) {
        if (!app) {
            throw new Error('Static auto-router plugin requires an application instance');
        }
        const { log, register, summarize } = createRegistration(app, { ...options, defaultRequiresAuth, logging });
        log('info', `🔄 Loading ${routes.length} static routes`);
        for (const route of [...routes].sort(compareRouteOrder)) {
            const { path: routePath, handler } = route;
            // Reject routes whose path uses the file-name [param] syntax — static routes
            // must be written in Express-style `:param` form directly.
            if (routePath.includes('[') || routePath.includes(']')) {
                try {
                    validateRouteName(routePath);
                }
                catch (err) {
                    log('error', `❌ Skip route ${routePath}: ${err instanceof Error ? err.message : String(err)}`);
                    continue;
                }
                log('error', `❌ Skip route ${routePath}: use Express-style :param (e.g. '/users/:id') — file-name [param] syntax is not valid in static routes`);
                continue;
            }
            let config;
            if (handler == null) {
                log('error', `❌ Skip route ${routePath}: handler is null/undefined`);
                continue;
            }
            else if (typeof handler === 'function') {
                config = { handler: handler };
            }
            else if (typeof handler === 'object' && 'handler' in handler && typeof handler.handler === 'function') {
                // Static routes also accept unbranded { handler, meta, middlewares } objects.
                config = handler;
            }
            else {
                log('error', `❌ Skip route ${routePath}: invalid handler type (expected function or createHandler result)`);
                continue;
            }
            try {
                await register(route, config);
            }
            catch (err) {
                log('error', `❌ Skip route ${routePath}: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        summarize();
    };
}

export { autoRouter, createHandler, isRouteConfig, staticAutoRouter };
//# sourceMappingURL=index.js.map
