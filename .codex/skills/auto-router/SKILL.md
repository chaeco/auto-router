---
name: auto-router
description: File-based automatic router for Node.js frameworks. Use when creating routes, controllers, or API endpoints in projects using @chaeco/auto-router. Handles file naming ([method]-[route].ts), dynamic params ([param] syntax), createHandler exports and metadata pass-through, and nested directory routing. Routing only — authentication stays in application middleware.
---

# Auto Router

File-based automatic routing: name a file → get a route. No manual registration. In 0.5.0, set `requiredRoutes` on the Node plugin when a missing method/path must stop startup; otherwise registration remains best effort. Workers can set `validateHandlers: true` to check selected handlers during construction.

## Quick start

```typescript
// controllers/get-users.ts
export default async (ctx) => {
  ctx.res.body = { users: [] }
}
// → GET /api/users
```

## Core rules

### File naming → route

| File | Route |
|------|-------|
| `get.ts` | `GET /api` (directory path) |
| `get-users.ts` | `GET /api/users` |
| `post-login.ts` | `POST /api/login` |
| `get-[id].ts` | `GET /api/:id` |
| `get-[userId]-posts.ts` | `GET /api/:userId/posts` |
| `get-[userId]-[postId].ts` | `GET /api/:userId/:postId` |
| `users/[userId]/posts/get.ts` | `GET /api/users/:userId/posts` |
| `users/[userId]/posts/get-[id].ts` | `GET /api/users/:userId/posts/:id` |

**Rule of thumb:** ≤3 path segments → flat file. >3 segments → nested directories. **Param names keep their casing** (`[userId]` → `:userId`, `ctx.params.userId`); routes with the same method and path shape are duplicates, regardless of parameter names. See [REFERENCE.md](REFERENCE.md) for the full conversion algorithm.

### Exports — three forms

```typescript
// Form 1: Pure function (no metadata)
export default async (ctx) => { ... }

// Form 2: createHandler (custom metadata, passed through untouched)
import { createHandler } from '@chaeco/auto-router'
export default createHandler(async (ctx) => { ... }, { description: 'List users', audit: true })

// Form 3: createHandler + route-level middlewares (e.g. @hoajs/zod)
import { z, zodValidator } from '@hoajs/zod'
export default createHandler(
  async (ctx) => { ... },
  { description: 'Login' },
  [zodValidator({ body: z.object({ username: z.string() }) })]
)
```

### Auth — the application's job

The router only registers routes. It never decides which routes are public or protected, and it has no auth options:

```typescript
app.extend(autoRouter({ dir: './controllers', prefix: '/api' }))
```

Authentication is plain application middleware. Install a guard before registering routes (Node runs middleware in registration order, and each route is itself a middleware), or attach it to one route through `createHandler`'s third argument:

```typescript
app.use(async (ctx, next) => {
  if (!ctx.state.user) { ctx.res.status = 401; return }
  await next()
})
await autoRouter({ dir: './controllers' })(app)
```

`meta` is inert data: `app.$routes.all[].meta` carries whatever you declared, and nothing in the router reads it. Use it for descriptions, tags, audit flags — enforcement must live in middleware.

### Runtime contract

- Sort literals before parameters **within one install**, including merged configs. Separate installs do not move existing host routes. Await the plugin before serving.
- `app.$routes.all` is the only registry: `{ method, path, meta? }` per registered route. Metadata is passed through verbatim; it is never classified or enforced.
- Worker: await or return `next()` at most once. Await-only forwards the downstream value, an explicit return overrides it, and a nullish final result uses `ctx.res`. An explicit Response is returned intact.
- Worker ignores empty path segments for matching and duplicate checks. `onDuplicate(kept, skipped)` reports hand-written collisions; the CLI's `--fail-on-duplicate` makes generated collisions fail CI.

## Workflows

### Adding a new GET endpoint

1. Create file: `controllers/get-{name}.ts`
2. Export a pure async function (add `createHandler(fn, meta)` only when you need metadata)

### Adding a POST endpoint with url params

1. Use nested dirs if >2 params: `controllers/{resource}/[id]/{action}/post.ts`
2. Or flat file: `controllers/post-{resource}-[id]-{action}.ts`
3. Export with `createHandler(fn, { description: '...' }, [middlewares])` when the route needs metadata or its own middleware

### Guarding a route

1. Global guard: `app.use(guard)` **before** `await autoRouter(...)(app)`
2. Per-route guard: `createHandler(fn, meta, [guard])` — the router passes middlewares straight to `app[method](path, ...middlewares, handler)`

### Bootstrapping router config

```typescript
app.extend(autoRouter({
  dir: './controllers',
  prefix: ['/api', '/v1'],   // multi-prefix if needed
  ignore: ['^__'],           // skip __-prefixed files/folders (regex on entry name)
}))
```

## Guardrails

- ❌ NEVER export plain objects `{ handler, meta }` — use `createHandler()` instead
- ❌ NEVER use `:param` directly in file names — use `[param]` brackets
- ❌ NEVER use empty brackets `[]` — must be `[name]`
- ❌ NEVER use named exports alongside `export default` — only default export allowed
- ❌ NEVER flatten deep resource trees into long file names — use nested directories
- Static hyphens stay literal (`get-user-info.ts` → `/user-info`). Use directories for `/user/info`; hyphens next to parameters separate segments.

See [REFERENCE.md](REFERENCE.md) for complete rules, [EXAMPLES.md](EXAMPLES.md) for scenario-driven examples.
