# Auto Router — Reference

## Route conversion algorithm

The `routeName` (everything after `method-` in the file name) goes through three regex passes:

```
Step 1: [param]       → :param        bracket → Express-style param
Step 2: -:/           → /:            dash-before-colon → slash-before-colon
Step 3: :param-/      → :param/       colon-segment before dash → slash after
```

Then `basePath + '/' + routeName` is assembled and `//` collapsed to `/`.

### Algorithm walkthrough

| File name | routeName | Step 1 | Step 2 | Step 3 | Route |
|-----------|-----------|--------|--------|--------|-------|
| `get-users.ts` | `users` | `users` | `users` | `users` | `/api/users` |
| `get-[id].ts` | `[id]` | `:id` | `:id` | `:id` | `/api/:id` |
| `get-[userId]-posts.ts` | `[userId]-posts` | `:userId-posts` | `:userId-posts` | `:userId/posts` | `/api/:userId/posts` |
| `get-users-[id].ts` | `users-[id]` | `users-:id` | `users/:id` | `users/:id` | `/api/users/:id` |
| `get-[a]-[b].ts` | `[a]-[b]` | `:a-:b` | `:a/:b` | `:a/:b` | `/api/:a/:b` |
| `get-[a]-[b]-[c].ts` | `[a]-[b]-[c]` | `:a-:b-:c` | `:a/:b-:c` | `:a/:b/:c` | `/api/:a/:b/:c` |
| `get-[org]-settings-[key].ts` | `[org]-settings-[key]` | `:org-settings-:key` | `:org/settings-:key` | `:org/settings/:key` | `/api/:org/settings/:key` |

### Base path construction

```
basePath = directory nesting relative to the configured dir
fullPath  = basePath ? basePath + '/' + routeName : '/' + routeName
```

| File path (relative to dir) | basePath | routeName | fullPath |
|------------------------------|----------|-----------|----------|
| `get-users.ts` | `""` | `users` | `/users` |
| `users/get.ts` | `/users` | `""` (method-only) | `/users` |
| `users/posts/get-[id].ts` | `/users/posts` | `:id` | `/users/posts/:id` |
| `users/[userId]/get.ts` | `/users/:userId` | `""` | `/users/:userId` |

### `-` is adjacent to `[param]` becomes `/`

A hyphen `-` is only converted to `/` when it is adjacent to a dynamic parameter. Hyphens within purely static text (e.g. `user-info`, `my-api-v2`) are preserved as-is. There is no escape mechanism needed.

**Parameter names keep their original casing** — `[userId]` registers as `:userId`, and the host's params keys match how the route was written. For a given HTTP method, duplicate detection ignores parameter names: `[id]`, `[UserID]` and `[user_id]` in the same position have the same route shape. Only the winning handler’s parameter spelling is used.

## Validation rules

### File name validation (`validateFileName`)

| Check | Valid | Invalid |
|-------|-------|---------|
| Starts with `{method}-` or exactly `{method}` — prefix must be **lowercase** | `get-users.ts`, `get.ts` | `users-get.ts`, `GET-users.ts` (rejected with a lowercase hint) |
| Param syntax — brackets paired, params `-`-separated, ASCII name (`[A-Za-z0-9_]`) | `[id]`, `[a]-[b]`, `[userId]-posts` | `[]`, `[a][b]`, `[id`, `id]`, `[user-id]`, `[用户名]` |
| Route name must not start or end with `-` (empty boundary segment) | `get-users.ts`, `get-[id].ts` | `get-users-.ts`, `get--users.ts` |
| Only `.ts`, `.js` files (excluding `.d.ts`) | `get-users.ts` | `types.d.ts` |

### Export validation (strict mode)

| Check | Allowed | Rejected |
|-------|---------|----------|
| Pure async function | `export default async (ctx) => {}` | — |
| createHandler result | `export default createHandler(fn, meta)` | — |
| Plain object with handler | — | `export default { handler, meta }` |
| Non-function types | — | `export default 42`, `export default "str"` |
| Named exports | — | `export const foo = 1` alongside default |
| Falsy non-null default | — | `export default false`, `export default 0` |
| Null/undefined default | silently skipped | `export default null` |

### Directory validation

- Directory names that match HTTP methods (`get`, `post`, `put`, `delete`, `patch`, `head`, `options`) produce a **warning** but are not blocked
- Directory `[param]` segments must span the whole segment (`[userId]/` valid; `users[id]/`, `[a][b]/` rejected) and follow the same ASCII-name rule
- Unreadable directories (permission denied) are **skipped** with a warning; sibling files continue scanning
- Broken symlinks are **skipped** with a warning

### Ignore patterns

`ignore` is an array of patterns — regex strings, `RegExp` instances, or `{ pattern, type }` objects — matched against each entry's **basename** (a file or folder name). Each pattern applies to **files, folders, or both** via `type` (`'file' | 'dir' | 'both'`, default `'both'`; a bare string / RegExp means both). A matched entry is skipped **before validation** (the entry's kind comes from stat, so the target check is accurate):

- A matched **folder** is skipped whole (contents included, no recursion)
- A matched **file** is skipped silently (no "Skip file" error log)
- File patterns match the **full file name** — method prefix + extension — e.g. `-draft` matches `get-draft.ts`
- `^__` ignores `__`-prefixed files and folders at **any depth**; `{ pattern: '^__', type: 'dir' }` ignores only folders
- Invalid regexes or `type` values throw at plugin creation (fail-fast)
- The `auto-router-build-manifest` CLI supports the same via a repeatable `--ignore <regex>` flag (applies to both; typed/RegExp entries aren't round-tripped in the regenerate command)

## Auth resolution flow

```
For each route:
  1. Extract routeMeta from createHandler (if used), otherwise undefined
  2. Extract middlewares from createHandler (if used) — registered before the handler
  3. Check forcePublic patterns  → matchedPublicPattern
  4. Check forceProtected patterns → matchedProtectedPattern
  5. Resolve:
     a. routeMeta.requiresAuth defined? → use it (explicit wins)
     b. matchedProtectedPattern? → requiresAuth: true
     c. matchedPublicPattern?  → requiresAuth: false
     d. Otherwise → defaultRequiresAuth
```

### Pattern matching (`matchesFilter`)

```
Pattern: "GET /api/users"
  → method: "GET", pathPattern: "/api/users"

Pattern: "/api/users"
  → method: undefined (all methods), pathPattern: "/api/users"

Pattern: "/api/admin/*"
  → method: undefined, pathPattern: "/api/admin/*", isWildcard: true
  → matches /api/admin/foo, /api/admin/foo/bar
  → does NOT match /api/admin itself

Pattern: "/users"  (without prefix)
  → tries candidatePaths: ["/api/users", "/users"]
  → both are checked against the pattern
```

### Post-load warnings

After all routes are loaded, the auto-router checks:

1. **Conflict warnings** — routes matching both `forcePublic` and `forceProtected`
2. **Override warnings** — force patterns overridden by explicit `createHandler` meta
3. **Unused pattern warnings** — `forcePublic`/`forceProtected` patterns that matched zero routes

## Error handling during scan

| Error | Behavior |
|-------|----------|
| statSync fails (broken symlink, permission) | Skip entry, log warning, continue |
| Directory unreadable | Skip directory, log warning, continue scanning siblings |
| Module import throws | Log error, skip route, continue |
| Duplicate route | Log error, skip route (first registration wins), continue |

**Key principle:** A single bad file never aborts the entire scan.

## Configuration expansion

When `options` is an array, each entry is expanded independently:

```
autoRouter([A, B]) → [expand(A), expand(B)]

expand({ prefix: ['/api', '/v1'] }) → [{prefix:'/api'}, {prefix:'/v1'}]
expand({ prefix: '/api' })           → [{prefix:'/api'}]
expand({})                           → [{prefix:'/api'}]  (default)
```

Prefix normalization: trailing slash removed unless bare `"/"`.

## Route registration lifecycle

```
1. Initialize per-app registry and duplicate keys.
2. Discover candidates across this call's configurations; skip ignored entries before validation.
3. Sort by segment specificity, import independent shapes concurrently.
4. For each candidate in order: validate export, resolve auth classification, register
   app[method](path, ...middlewares, handler). Commit registry and key only on success.
5. Report duplicate skips, host rejections, unused patterns and summary.
   A later install never re-sorts routes already on the host.
```

## API documentation generation

`app.$routes.all` exposes a complete route manifest for generating OpenAPI specs, Postman collections, or other API documentation formats.

### Route manifest structure

```typescript
interface RouteInfo {
  method: string          // uppercase, e.g. 'GET'
  path: string            // '/api/users/:id'
  requiresAuth?: boolean
  meta?: RouteMeta        // authored fields only; missing does not determine auth
}
```

### OpenAPI generation pattern

```typescript
const spec = { openapi: '3.0.0', info: { title: 'API', version: '1.0.0' }, paths: {} }

for (const route of app.$routes.all) {
  const path = route.path.replace(/:/g, '{')
  if (!spec.paths[path]) spec.paths[path] = {}
  spec.paths[path][route.method.toLowerCase()] = {
    summary: route.meta?.description ?? route.path,
    responses: { default: { description: 'OK' } },
    ...(route.requiresAuth ? { security: [{ bearerAuth: [] }] } : {}),
  }
}
```

### Postman collection pattern

```typescript
const collection = {
  info: { name: 'API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  item: app.$routes.all.map(route => ({
    name: route.meta?.description ?? route.path,
    request: {
      method: route.method.toUpperCase(),
      url: { raw: `{{baseUrl}}${route.path}`, path: route.path.split('/').filter(Boolean) },
    },
  })),
}
```

### Extending with custom metadata

Add `tags`, `operationId`, or other OpenAPI-compatible fields via `createHandler`:

```typescript
export default createHandler(
  async (ctx) => { ctx.body = { users: [] } },
  { description: 'List users', tags: ['Users'], operationId: 'listUsers' }
)
```

## Type reference

```typescript
// From '@chaeco/auto-router'
createHandler<TCtx, TRes, TMeta>(handler, meta?, middlewares?): RouteConfig<TCtx, TRes, TMeta>
isRouteConfig(obj): obj is RouteConfig

type IgnoreTarget = 'file' | 'dir' | 'both'                     // for `ignore` entry `type`
type IgnorePatternEntry = { pattern: string | RegExp; type?: IgnoreTarget }
type IgnorePattern = string | RegExp | IgnorePatternEntry        // for the `ignore` option

type RouteHandler<TCtx, TRes>  // conditional: single-ctx vs dual-param
type RouteMiddleware<TCtx>  // (ctx, next) => Promise<any> | any — Koa/Hoa-style
type RouteMeta { requiresAuth?, description?, [key: string]: unknown }
type RouteConfig<TCtx, TRes, TMeta> { handler, meta?, middlewares? }
type RouteInfo<TMeta> { method, path, requiresAuth?, meta? }
type AppRoutesRegistry<TMeta> { publicRoutes, protectedRoutes, all }

type StaticRoute { method, path, handler }
type StaticAutoRouterOptions { routes, ...auth options }

// From '@chaeco/auto-router/worker-manifest'
createWorkerRouter(options): { fetch }
type WorkerRouteContext<TEnv, TCtx> { req, env, ctx, params, res }
type WorkerManifestRoute<TEnv, TCtx> { pattern, method, handler, middlewares? }
```
