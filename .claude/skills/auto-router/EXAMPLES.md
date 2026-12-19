# Auto Router — Examples

To make the health route mandatory at startup in 0.5.0:

```ts
await autoRouter({ dir: './controllers', requiredRoutes: [{ method: 'GET', path: '/api/health' }] })(app)
```

Only start serving requests after installation succeeds.

## Scenario 1: Simple CRUD

```
controllers/
  get-users.ts         → GET    /api/users
  get-[id].ts          → GET    /api/:id
  post-users.ts        → POST   /api/users
  put-[id].ts          → PUT    /api/:id
  delete-[id].ts       → DELETE /api/:id
```

```typescript
// controllers/get-users.ts
export default async (ctx) => {
  ctx.res.body = await db.users.findMany()
}

// controllers/get-[id].ts
export default async (ctx) => {
  ctx.res.body = await db.users.findById(ctx.params.id)
}

// controllers/post-users.ts
export default async (ctx) => {
  ctx.res.body = await db.users.create(ctx.req.body)
}
```

No route is annotated. The router registers all four and never asks who may call them.

## Scenario 2: Resource hierarchy with nested directories

Goal: `GET /api/users/:userId/posts/:postId/comments`

```
controllers/
  users/
    [userId]/
      posts/
        [postId]/
          comments/
            get.ts       → GET /api/users/:userId/posts/:postId/comments
            post.ts      → POST /api/users/:userId/posts/:postId/comments
```

```typescript
// controllers/users/[userId]/posts/[postId]/comments/get.ts
export default async (ctx) => {
  const { userId, postId } = ctx.params
  ctx.res.body = await db.comments.findByPost({ userId, postId })
}
```

Each directory segment is short. The hierarchy is self-documenting.

## Scenario 3: Mixed flat + nested

Goal:
```
GET    /api/orgs/:orgId
GET    /api/orgs/:orgId/members
POST   /api/orgs/:orgId/members
DELETE /api/orgs/:orgId/members/:userId
```

```
controllers/
  orgs/
    get-[orgId].ts                    → GET    /api/orgs/:orgId
    [orgId]/
      members/
        get.ts                        → GET    /api/orgs/:orgId/members
        post.ts                       → POST   /api/orgs/:orgId/members
        delete-[userId].ts            → DELETE /api/orgs/:orgId/members/:userId
```

The top-level `get-[orgId].ts` is flat (≤3 segments). The `members` subtree uses directories for deeper nesting.

## Scenario 4: Auth — a global guard in front of every route

Authentication is application middleware, not a router option. Hoa runs middleware in registration order and each route is itself a middleware, so a guard installed **before** `autoRouter()` runs first:

```typescript
// app.ts
app.use(async (ctx, next) => {
  const session = await readSession(ctx.req.get('authorization'))
  if (!session) {
    ctx.res.status = 401
    ctx.res.body = { error: 'Unauthorized' }
    return
  }
  ctx.state.session = session
  await next()
})

await autoRouter({ dir: './controllers', prefix: '/api' })(app)
```

```typescript
// controllers/auth/post-login.ts — no annotation needed; the guard above can
// branch on ctx.req.routePath when a few routes must stay anonymous.
export default async (ctx) => {
  ctx.res.body = { token: jwt.sign({ userId: ctx.user.id }) }
}
```

## Scenario 5: Auth — per-route guards

Goal:
```
GET    /api/products          → anyone
POST   /api/products          → admin only
PUT    /api/products/:id      → admin only
DELETE /api/products/:id      → admin only
```

Route-level middleware is the application's own code too — `createHandler`'s third argument is passed straight to `app[method](path, ...middlewares, handler)`, so only those three routes carry a guard:

```typescript
// controllers/post-products.ts
import { createHandler } from '@chaeco/auto-router'
import { requireAdmin } from '../middleware/require-admin.js'

export default createHandler(
  async (ctx) => {
    ctx.res.body = await db.products.create(ctx.req.body)
  },
  { description: 'Create a product' },
  [requireAdmin]
)
```

```typescript
// controllers/get-products.ts — untouched, no guard, no metadata
export default async (ctx) => {
  ctx.res.body = await db.products.findMany()
}
```

## Scenario 6: Metadata is inert — use it to drive your own policy

`createHandler` metadata is recorded verbatim on `app.$routes.all[].meta` and never interpreted. Keep the decision in middleware and let metadata describe the route:

```typescript
// controllers/users/get-settings.ts
import { createHandler } from '@chaeco/auto-router'
import { requireSession } from '../middleware/require-session.js'

export default createHandler(
  async (ctx) => {
    ctx.res.body = { settings: ctx.state.session.settings }
  },
  { description: 'Current user settings', tags: ['Users'], audit: true },
  [requireSession]
)
```

The same data can drive an OpenAPI spec, an audit report or the guard itself — but the guard is code you own, not a flag the router reads.

## Scenario 7: Multi-prefix with versioning

```typescript
app.extend(autoRouter({
  dir: './controllers/v2',
  prefix: ['/api/v2', '/api/latest'],
}))
```

```
controllers/v2/
  get-users.ts  → GET /api/v2/users, GET /api/latest/users
  get-[id].ts   → GET /api/v2/:id,   GET /api/latest/:id
```

Same handler, two URL prefixes. No code duplication.

## Scenario 8: Merged multi-configuration

```typescript
app.extend(autoRouter([
  {
    dir: './controllers/admin',
    prefix: '/api/admin',
  },
  {
    dir: './controllers/public',
    prefix: '/api',
    ignore: ['^__'],
  },
  {
    dir: './controllers/webhooks',
    prefix: '/api/webhooks',
  },
]))
```

Three independent controller directories in one call, sorted together before anything is registered. Auth policy for `/api/admin` lives in your middleware (e.g. a guard mounted before this call that matches the prefix), not in the config.

## Scenario 9: No prefix (root-level API)

```typescript
app.extend(autoRouter({ dir: './controllers', prefix: '' }))
```

```
controllers/
  get-users.ts   → GET /users
  get-[id].ts    → GET /:id
  post-login.ts  → POST /login
```

## Scenario 10: CreateHandler with custom metadata

```typescript
import { createHandler } from '@chaeco/auto-router'

export default createHandler(
  async (ctx) => {
    const { userId } = ctx.params
    ctx.res.body = await db.users.findById(userId)
  },
  {
    description: 'Get user by ID',
    tags: ['Users'],
    rateLimit: 100,                                  // custom
    roles: ['admin', 'support'],                     // custom — data only, not enforced
    audit: true,                                     // custom
  }
)
```

Custom meta fields are accessible via `app.$routes.all[i].meta` after loading.

## Scenario 11: Cloudflare Workers (static manifest)

Build step (Node.js):
```bash
npx tsx node_modules/@chaeco/auto-router/dist/build-worker-manifest.js \
  ./controllers \
  ./dist/worker-routes.ts
```

Worker code:
```typescript
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'
import { routes } from './worker-routes'

const router = createWorkerRouter({
  routes,
  notFound: (ctx) => {
    ctx.res.status = 404
    ctx.res.body = { error: 'Not Found' }
  },
  onError: (err, req) => new Response('Internal Server Error', { status: 500 }),
})

export default { fetch: (req, env, ctx) => router.fetch(req, env, ctx) }
```

## Scenario 12: Logging — custom sink

```typescript
import pino from 'pino'
const logger = pino()

app.extend(autoRouter({
  dir: './controllers',
  onLog: (level, message) => {
    logger[level](message)  // info → logger.info, warn → logger.warn, error → logger.error
  },
}))
```

## Scenario 13: Parameter validation with zod

auto-router does not validate route parameters — all `[param]` values are strings. Validate and coerce them in your handler, or use zod for schema-based validation.

### Option A: validate in the handler (no framework dependency)

```typescript
import { z } from 'zod'
import { createHandler } from '@chaeco/auto-router'

// Path param validation
const ParamsSchema = z.object({
  userId: z.string().regex(/^\d+$/, 'userId must be numeric'),
  id: z.string().regex(/^\d+$/, 'id must be numeric'),
})

// Request body validation
const PostSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().optional(),
})

// controllers/users/[userId]/posts/get-[id].ts — path param validation
export default createHandler(
  async (ctx) => {
    const result = ParamsSchema.safeParse(ctx.params)
    if (!result.success) {
      ctx.res.status = 400
      ctx.res.body = { error: 'Invalid parameters', details: result.error.flatten() }
      return
    }
    const { userId, id } = result.data
    ctx.res.body = { userId, postId: id }
  },
  { description: 'Get post by ID', tags: ['Posts'] }
)

// controllers/users/[userId]/posts/post.ts — body validation
export default createHandler(
  async (ctx) => {
    const result = PostSchema.safeParse(ctx.req?.body ?? {})
    if (!result.success) {
      ctx.res.status = 400
      ctx.res.body = { error: 'Validation failed', details: result.error.flatten() }
      return
    }
    const { title, content } = result.data
    ctx.res.status = 201
    ctx.res.body = { id: Date.now(), title, content }
  },
  { description: 'Create post', tags: ['Posts'] }
)
```

### Option B: route-level middleware via `createHandler` third arg (`@hoajs/zod`)

On Hoa, attach `@hoajs/zod`'s middleware directly to the route. It runs before the
handler; a validation failure short-circuits with a 400 and the handler never runs.

```typescript
import { z, zodValidator } from '@hoajs/zod'
import { createHandler } from '@chaeco/auto-router'

const PostSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().optional(),
})

// controllers/users/[userId]/posts/post.ts — body validation as middleware
export default createHandler(
  async (ctx) => {
    // ctx.req.body is already validated & coerced
    ctx.res.status = 201
    ctx.res.body = { id: Date.now(), ...ctx.req.body }
  },
  { description: 'Create post', tags: ['Posts'] },
  [zodValidator({ body: PostSchema })]
)
```

This validator example targets Hoa's context. Worker also takes `(ctx, next)`
but exposes a Fetch Request, not Hoa's parsed request; Express has its own signature.
A Worker middleware that only does `await next()` preserves a downstream Response.
Use your own middleware for authentication; metadata alone never enforces it.

## Scenario 14: Ignore — skip files/folders by regex

Keep scaffolding, helpers, or drafts out of the router without deleting them. Patterns
match each entry's **basename**; `type` scopes a pattern to files, folders, or both.

```typescript
// autoRouter config
app.extend(autoRouter({
  dir: './controllers',
  ignore: [
    '^__',                                   // files AND folders named `__*`
    { pattern: '^_internal', type: 'dir' },  // folders only — skips whole subtree
    { pattern: '-draft', type: 'file' },     // files only — matches get-draft.ts
  ],
}))
```

```
controllers/
  get-users.ts          → GET /api/users        (registered)
  get-draft.ts          → ignored — matches '-draft' (file)
  __helpers.ts          → ignored — matches '^__'   (file)
  _internal/
    get-secret.ts       → ignored — folder matches '^_internal', subtree skipped
  __tests__/
    get-fixture.ts      → ignored — folder matches '^__' at any depth
```

Ignored entries are skipped before validation, so they never produce "Skip file"
errors. A bare string / RegExp means both; invalid regexes or `type` values throw
at plugin creation.

