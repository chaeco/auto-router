# @chaeco/auto-router

Turn controller files into HTTP routes. With the default prefix, `get-users.ts` becomes `GET /api/users`. Register on a Node host at startup, or build a manifest for a Fetch Worker.

[![npm version](https://badge.fury.io/js/%40chaeco%2Fauto-router.svg)](https://badge.fury.io/js/%40chaeco%2Fauto-router)
[![codecov](https://codecov.io/gh/chaeco/auto-router/branch/main/graph/badge.svg)](https://codecov.io/gh/chaeco/auto-router)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen)](https://nodejs.org/)

[Install](#install) · [Quick start](#quick-start) · [API](#api) · [Behavior](#behavior) · [Workers](#cloudflare-workers) · [Errors](#errors)

<details>
<summary><strong>Architecture · Node registration and Worker dispatch</strong></summary>

```mermaid
flowchart TB
  Files["Controller files"] --> Auto["autoRouter: scan, sort and import"]
  Routes["Explicit route list"] --> Static["staticAutoRouter: sort"]
  Auto --> Host["Register on the Node host"]
  Static --> Host
  Host -->|accepted| Registry["app.$routes.all"]
  Files --> CLI["Build: manifest CLI"]
  CLI --> Manifest["Generated route module"]
  Manifest --> Worker["createWorkerRouter: match Fetch requests"]
```

**Node** hands routes to the host. Only accepted registrations enter the registry (`src/load-routes.ts:70–89`, `src/static-router.ts:42–78`, `src/route-registration.ts:45–72`).

**Workers** use a module generated at build time. The Worker matches incoming requests itself, without scanning files at runtime (`src/build-worker-manifest.ts:47–66`, `src/worker-manifest.ts:65–114`).

</details>

**[English](./README.md) · [简体中文](./README-zh.md) · [CHANGELOG](./CHANGELOG.md) · [llms.txt](./llms.txt) · [AGENTS.md](./AGENTS.md)**

## Install

<details open>
<summary>Node.js 18+ · ESM · no runtime dependencies</summary>

```bash
npm install @chaeco/auto-router
```

<details>
<summary>Host requirements, types and optional agent skills</summary>

| Requirement | Value | Source |
|---|---|---|
| Node.js | `>=18.0.0` | `package.json` → `engines.node` |
| Module format | ESM only — `"type": "module"`, `exports` has an `import` condition and no `require` condition | `package.json` |
| Runtime dependencies | none (Node built-ins plus Fetch API globals) | `package.json` has no `dependencies` field |
| Type definitions | `dist/index.d.ts`, `dist/worker-manifest.d.ts` — bundled, no `@types` package needed | `package.json` → `types`, `exports` |
| Host | any object exposing `app[method](path, ...middlewares, handler)` | `src/route-registration.ts:52` |

Optional: the package ships agent skills for Claude Code and OpenAI Codex. After installing, run this once and the skill files are copied into `.claude/skills/auto-router/` and `.codex/skills/auto-router/`:

```bash
npx auto-router-init-skills
```

</details>

</details>

## Quick start

<details open>
<summary>Try a route locally, without a server</summary>

Save as `demo.mjs`, then run `node demo.mjs`. The Fetch router handles the request in memory (`src/worker-manifest.ts:65–114`).

```js
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'

const router = createWorkerRouter({
  routes: [{ method: 'GET', pattern: '/users/:id', handler: ctx => ({ id: ctx.params.id }) }],
})
const response = await router.fetch(new Request('https://example.test/users/42'), {}, {})
console.log(await response.text()) // {"id":"42"}
```

<details>
<summary>From a controller directory to the first Hoa routes</summary>

For file-based registration on Hoa, install `hoa` and `@hoajs/router` as well. See the [compiled example](./example/README.md).

```ts
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

const app = new Hoa().extend(router()) as Hoa & AppLike
await autoRouter({ dir: './controllers', prefix: '/api' })(app)
export default app
```

Given this directory:

```text
controllers/
  get-users.ts                                      → GET /api/users
  get-[id].ts                                       → GET /api/:id
  post-login.ts                                     → POST /api/login
  get-[userId]-posts.ts                             → GET /api/:userId/posts
  get-[userId]-[postId].ts                          → GET /api/:userId/:postId
  users/
    [userId]/
      posts/
        get.ts                                      → GET /api/users/:userId/posts
        get-[id].ts                                 → GET /api/users/:userId/posts/:id
      settings/
        get.ts                                      → GET /api/users/:userId/settings
  admin/
    get-dashboard.ts                                → GET /api/admin/dashboard
```

Two calls that explain most of the model:

```ts
/* controllers/get-users.ts — a plain function is a complete route */
export default async (ctx) => {
  ctx.res.body = { users: [] }          // Hoa writes the response body here
}

/* controllers/get-[id].ts — the parameter keeps its declared name */
export default async (ctx) => {
  ctx.res.body = { id: ctx.req.params.id }
}
```

| Step | What happens | Source |
|---|---|---|
| 1 | The plugin scans `dir` depth-first, entries sorted by name, and keeps `.ts` (except `.d.ts`) and `.js` files whose name starts with a lowercase HTTP method | `src/scan-controllers.ts:44`, `:70` |
| 2 | Each file name becomes a path; the configured `prefix` is prepended | `src/scan-controllers.ts:133`, `:170` |
| 3 | All candidates of one batch are sorted by segment priority | `src/load-routes.ts:70`, `src/route-order.ts:46` |
| 4 | Modules are imported concurrently, then registered in that sorted order | `src/load-routes.ts:74`, `:81` |
| 5 | A registration that the host accepts is appended to `app.$routes.all` | `src/route-registration.ts:69` |

Await the plugin (`await autoRouter(options)(app)`) before serving requests or reading the registry.

</details>

</details>

## API

<details>
<summary>Five public functions, their options and return types</summary>

Public surface of the package. `dist/index.d.ts` declares exactly `autoRouter`, `createHandler`, `isRouteConfig`, `staticAutoRouter` plus types; the `@chaeco/auto-router/worker-manifest` subpath declares `createWorkerRouter` plus types. The manifest CLI is a `bin`, not an import — its contract is in [Behavior](#build-time-manifest-cli).

### `autoRouter(options?) => (app) => Promise<void>`

<details>
<summary>Scan controller directories and register one batch</summary>

| Param | Type | Required | Default | Description |
|---|---|---|---|---|
| `options` | `AutoRouterOptions \| AutoRouterOptions[]` | No | `{}` | One config, or an array of configs that form one batch |

`AutoRouterOptions` fields:

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `dir` | `string` | No | `'./controllers'` | Controller directory, resolved against `process.cwd()` |
| `prefix` | `string \| string[]` | No | `'/api'` | Prepended to every discovered path; `''` registers without a prefix; an array registers each route once per entry |
| `strict` | `boolean` | No | `true` | `true` accepts only a plain function or a `createHandler` result; `false` also accepts a plain `{ handler }` object, with a warning |
| `logging` | `boolean` | No | `true` | Console output when no `onLog` is given |
| `ignore` | `IgnorePattern[]` | No | `[]` | Regex patterns matched against entry basenames — see [Ignore rules](#ignore-rules) |
| `requiredRoutes` | `readonly { method: string; path: string }[]` | No | `[]` | Required absolute method/path shapes. A missing shape rejects installation after all candidates. Accepted routes are not rolled back. |
| `onLog` | `(level: 'info' \| 'warn' \| 'error', message: string) => void` | No | — | Custom log sink; when present it replaces console output entirely |

**Returns** `(app: AppLike) => Promise<void>` — a plugin. The promise settles after every route of the batch has been imported, sorted and registered on `app`.

Mount it either way: call it with the host (`await autoRouter(options)(app)`) or hand the returned plugin to a host that owns mounting (`app.extend(autoRouter(options))`, the Hoa form). Both reach the same code path, since `extend` only calls the plugin with the app.


**Throws** — at factory call time for an invalid `ignore` entry (`src/ignore.ts:52`, `:61`, `:64`, `:70`) and for a removed auth option (`src/removed-auth.ts:32`); at plugin call time when `app` is missing (`src/auto-router.ts:90`). A missing or unreadable directory by itself does **not** throw when no required route is missing: it is logged as `❌ Failed to scan directory: <absolute path>` and the plugin resolves (`src/load-routes.ts:64`).

```ts
import { autoRouter } from '@chaeco/auto-router'

// One directory
await autoRouter({ dir: './controllers' })(app)

// Same controllers under three prefixes: get-users.ts → /api/users, /v1/users, /v2/users
await autoRouter({ dir: './controllers', prefix: ['/api', '/v1', '/v2'] })(app)

// One batch, three directories, each entry with its own options
await autoRouter([
  { dir: './controllers/admin', prefix: '/api/admin', strict: true },
  { dir: './controllers/public', prefix: '/api/public', ignore: ['^__'] },
  { dir: './controllers/v2', prefix: ['/api/v2', '/v2'] },
])(app)

// No prefix: get-users.ts → /users
await autoRouter({ dir: './controllers', prefix: '' })(app)
```

Independent calls are independent batches; see [Configuration forms and batching](#configuration-forms-and-batching).

</details>

### `staticAutoRouter(options) => (app) => Promise<void>`

<details>
<summary>Register an explicit list of routes on a host</summary>

| Param | Type | Required | Default | Description |
|---|---|---|---|---|
| `options` | `StaticAutoRouterOptions` | Yes | — | Route list and logging options; no directory is scanned |

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `routes` | `StaticRoute[]` | Yes | — | `{ method, path, handler }` entries, statically imported |
| `logging` | `boolean` | No | `true` | Console output when no `onLog` is given |
| `requiredRoutes` | `readonly { method: string; path: string }[]` | No | `[]` | Required absolute method/path shapes. A missing shape rejects installation after all candidates. Accepted routes are not rolled back. |
| `onLog` | `(level, message) => void` | No | — | Custom log sink |

`StaticRoute` fields:

| Field | Type | Required | Description |
|---|---|---|---|
| `method` | `string` | Yes | HTTP method such as `'get'` or `'GET'`; uppercased during registration |
| `path` | `string` | Yes | Full path in Express form, e.g. `'/api/users/:id'`. A path containing `[` or `]` is skipped with an error |
| `handler` | `unknown` | Yes | Function or `createHandler` result; a plain `{ handler, meta, middlewares }` object is also accepted here, unlike strict `autoRouter` |

**Returns** `(app: AppLike) => Promise<void>` — a plugin that sorts a copy of `routes` with the same comparator the scanner uses, then registers each entry.

**Throws** — at factory call time for a removed auth option (`src/removed-auth.ts:32`); at plugin call time when `app` is missing (`src/static-router.ts:39`). Invalid entries are logged and skipped; unmet `requiredRoutes` reject the installation (`src/static-router.ts:49`, `:64`, `:73`).

```ts
import { staticAutoRouter } from '@chaeco/auto-router'
import getUsers from './controllers/get-users'
import getUserById from './controllers/get-[id]'
import postLogin from './controllers/post-login'

await staticAutoRouter({
  routes: [
    { method: 'get', path: '/api/users', handler: getUsers },
    { method: 'get', path: '/api/:id', handler: getUserById },
    { method: 'post', path: '/api/login', handler: postLogin },
  ],
  logging: false,
})(app)
// registration order: /api/users, /api/login, /api/:id  (literal segments first)
```

</details>

### `createHandler(handler, meta?, middlewares?) => RouteConfig`

<details>
<summary>Combine a handler, metadata and middleware</summary>

| Param | Type | Required | Default | Description |
|---|---|---|---|---|
| `handler` | `RouteHandler<TCtx, TRes>` | Yes | — | `(ctx) => any`, or `(req, res) => any` when the second generic is not `void` |
| `meta` | `TMeta & Pick<RouteMeta, 'description'>` | No | — | Metadata carried through to `app.$routes.all[i].meta`; `{}` normalizes to `undefined` |
| `middlewares` | `RouteMiddleware<TCtx>[]` | No | — | `(ctx, next)` chain registered before the handler; `[]` normalizes to `undefined` |

**Returns** `RouteConfig<TCtx, TRes, TMeta>` — `{ handler, meta?, middlewares?, __routeConfigBrand: true }`. The brand is what `isRouteConfig` checks and what strict mode accepts.

**Throws** — nothing. Invalid arguments surface later: a non-function `handler` is rejected when the route is registered (`src/load-routes.ts:38`), and a non-function middleware is rejected by `createWorkerRouter` at request time by default (or at construction with `validateHandlers`).

```ts
import { createHandler } from '@chaeco/auto-router'
import { requireAdmin } from './middleware/require-admin'

// controllers/get-products.ts
export default createHandler(
  async (ctx) => { ctx.res.body = { products: [] } },
  { description: 'List products', tags: ['Catalog'] },
)

// controllers/post-products.ts
export default createHandler(
  async (ctx) => { ctx.res.body = await db.products.create(ctx.req.body) },
  { description: 'Create a product' },
  [requireAdmin],
)
```

`RouteMeta` fields:

| Field | Type | Required | Description |
|---|---|---|---|
| `description` | `string` | No | Human-readable description, read by doc generators |
| `[key: string]` | `unknown` | No | Any custom field — `tags`, `roles`, `audit`; the router never reads it |

`RouteMiddleware`:

| Shape | Description |
|---|---|
| `(ctx: TCtx, next: () => Promise<any> \| any) => Promise<any> \| any` | Koa/Hoa-style middleware. Node passes it to the host unchanged; the Worker entry runs its own `(ctx, next)` chain |

</details>

### `isRouteConfig(obj) => boolean`

<details>
<summary>Recognize a configuration returned by createHandler</summary>

| Param | Type | Required | Default | Description |
|---|---|---|---|---|
| `obj` | `unknown` | Yes | — | Value to test |

**Returns** `boolean` — `true` only for an object with a function `handler` **and** `__routeConfigBrand === true`, i.e. a value produced by `createHandler` (`src/handler.ts:109`). A hand-written `{ handler }` object returns `false`.

**Throws** — nothing.

```ts
import { createHandler, isRouteConfig } from '@chaeco/auto-router'

const wrapped = createHandler(async (ctx) => { ctx.res.body = 'ok' })
isRouteConfig(wrapped)                  // true
isRouteConfig({ handler: () => 'ok' })  // false — no brand
```

</details>

### `createWorkerRouter(options) => { fetch }`

<details>
<summary>Match Fetch requests against a manifest</summary>

| Param | Type | Required | Default | Description |
|---|---|---|---|---|
| `options` | `WorkerRouterOptions` | Yes | — | Manifest routes plus not-found and error handlers |

Subpath export: `import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'`.

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `routes` | `WorkerManifestRoute[]` | Yes | — | Declarations, usually the generated manifest; sorted and deduplicated at construction |
| `validateHandlers` | `boolean` | No | `false` | Reject non-callable selected handlers or middleware at construction. The default retains request-time errors. |
| `onDuplicate` | `(kept, skipped) => void` | No | `console.warn` per skipped declaration | Called once per skipped duplicate at construction; throwing here rejects the whole manifest |
| `notFound` | `(req, env, ctx) => Response \| Promise<Response>` | No | `new Response('Not Found', { status: 404 })` | Called when no declaration matches |
| `onError` | `(err, req, env, ctx) => Response \| Promise<Response>` | No | `new Response('Internal Server Error', { status: 500 })` | Handles invalid handlers or middleware, repeated `next()`, JSON serialization failures and errors thrown or rejected by a handler, middleware or `notFound` |

`WorkerManifestRoute` fields:

| Field | Type | Required | Description |
|---|---|---|---|
| `pattern` | `string` | Yes | Express-form path such as `'/api/users/:id'` |
| `method` | `string` | Yes | Uppercased during construction and compared with `req.method` |
| `handler` | `unknown` | Yes | Function or `createHandler` result; unwrapped at construction |
| `middlewares` | `RouteMiddleware<WorkerRouteContext>[]` | No | Extra chain; `createHandler` middlewares run first |

`WorkerRouteContext` fields:

| Field | Type | Description |
|---|---|---|
| `req` | `Request` | Web Platform request |
| `env` | `TEnv` | Worker bindings (KV, D1, secrets) |
| `ctx` | `TCtx` | Execution context (`waitUntil`, `passThroughOnException`) |
| `params` | `Record<string, string>` | Decoded path parameters, declared name preserved |
| `res` | `{ status: number; headers: Record<string, string>; body: string \| ArrayBuffer \| ReadableStream \| null }` | Response builder, used when the chain produces no value |

**Returns** `{ fetch: (req: Request, env: TEnv, ctx: TCtx) => Promise<Response> }`.

**Throws** — nothing at construction by default unless your `onDuplicate` throws; `validateHandlers: true` also rejects invalid selected handlers and middleware; request-time failures go to `onError` (`src/worker-manifest.ts:199`).

```ts
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'
import { routes } from './worker-routes'

interface Env { CACHE: KVNamespace; DATABASE_URL: string }

const router = createWorkerRouter<Env>({
  routes,
  notFound: (req) => new Response(`Not Found: ${new URL(req.url).pathname}`, { status: 404 }),
  onError: (err) => {
    console.error('Request failed:', err)
    return new Response('Internal Server Error', { status: 500 })
  },
})

export default { fetch: router.fetch }
```

Response handling, checked in this order:

| Step | Chain result | Response |
|---|---|---|
| 1 | `Response` instance | Returned untouched; `ctx.res` is not merged |
| 2 | Any other non-`null`, non-`undefined` value | JSON body with the final `ctx.res.status` and `ctx.res.headers`, `Content-Type: application/json` unless already set (case-insensitive). A value with no JSON representation goes to `onError` (`src/worker-manifest.ts:177–190`) |
| 3 | `undefined` or `null` | `ctx.res.body` with `ctx.res.status` and `ctx.res.headers` |

</details>

</details>

## Behavior

<details>
<summary>Discovery, dispatch, middleware and Workers</summary>

The entries share path rules, not framework middleware APIs. The router registers routes and never decides which of them are public or protected; authentication belongs to application middleware.

### Entry-point contract

<details>
<summary>Compare the two Node plugins with the Worker router</summary>

| Behavior | Dynamic `autoRouter` | `staticAutoRouter` | `createWorkerRouter` |
|---|---|---|---|
| Installation | Discover files, import concurrently, then register in sorted order. A config array and its prefixes are **one batch**. | Sort one supplied array and register on the host. | Resolve and sort one manifest at construction. |
| Matching | For overlapping paths in a batch, register the literal segment before the parameter at the first differing position. The host dispatches. | Same registration rule. Neither plugin reorders routes already on the host. | Same segment priority; case-sensitive literals, case-insensitive method names. Empty segments (including trailing or repeated slashes) affect neither matching nor identity. |
| Parameters and duplicates | Keep parameter spelling. Same method plus shape: the first successful registration on the app wins; skips are reported through `onLog`. | Same, including across installs on the same app. The host decides slash and case matching. | First declaration wins, before handler validation. Both patterns are reported at construction; supply `onDuplicate(kept, skipped)` to collect or throw. |
| Middleware and errors | Pass `...middlewares, handler` to the host. An invalid export is logged and skipped (a nullish default is a legacy silent skip); ignored files are never evaluated. | Same host call. An invalid handler is logged and skipped. A host rejection in either Node entry is reported without recording success. | `createHandler` middlewares run before manifest middleware. An invalid matched handler or middleware, and any unhandled execution error, go to `onError` (default 500); a miss goes to `notFound` (default 404). |
| Metadata | After registration: author-supplied `app.$routes.all[i].meta`. The router never interprets it. | Same. | No registry and no request-time `meta`. Supply application middleware, or close over a policy when defining the handler. |

**Host compatibility is capability-specific.** Tests use Hoa 0.4 plus `@hoajs/router` 0.3 on Node 20+ for real requests, nested `(ctx, next)` middleware, decoded `ctx.req.params` and host error propagation. Express 5 is tested with a plain `(req, res)` handler, `req.params` and native error handling. There is no translation to or from Express `(req, res, next)`, Koa router middleware, or Fastify hooks. Koa needs a router; other hosts or adapters must implement the registration signature they use. Workers expose `ctx.params` and are tested against the standard Fetch API, not every vendor runtime.

**Registration boundary.** Await `autoRouter(options)(app)` or `staticAutoRouter(options)(app)` before serving or reading the registry. Independent installs keep host order: on a first-match host, an earlier `/items/:id` can still take a later `/items/featured`. Use one merged config when those paths must be sorted together.

**Duplicate checks in CI.** `auto-router-build-manifest … --fail-on-duplicate` exits nonzero before writing output, naming both source files. Without the flag the CLI warns and keeps the first discovered candidate. It compares file names and shapes; it does not import controllers.

</details>

### Controller discovery

<details>
<summary>Traversal, extensions and skipped files</summary>

| Aspect | Behavior | Source |
|---|---|---|
| Traversal | Depth-first; sibling entries sorted with a byte comparison on the name, so filesystem enumeration order cannot change the result | `src/scan-controllers.ts:70`, `src/route-order.ts:7` |
| Accepted extensions | `both` (the runtime default): `.ts` except `.d.ts`, plus `.js`. A `.d.ts` file is skipped without a log line | `src/scan-controllers.ts:44` |
| Prefix join | `(prefix + routePath).replace(/\/+/g, '/')`, so a doubled slash from a prefix collision collapses | `src/scan-controllers.ts:171` |
| Symlinks | A link is `stat`ed and treated as its target: a link to a directory is scanned, a link to a file is a route. A broken link is warned about and skipped | `src/scan-controllers.ts:77`, `:80` |
| Symlink cycles | A target already on the current recursion path is skipped with `⚠️  Skip directory (scan failed): … symlink cycle`; two sibling aliases to one target both mount | `src/scan-controllers.ts:107`, `:116` |
| Unreadable subdirectory | Warned about and skipped; the rest of the tree is still scanned | `src/scan-controllers.ts:118` |
| Root directory unreadable | Logged once as `❌ Failed to scan directory: <absolute path>`; the plugin still resolves | `src/load-routes.ts:64` |
| Directory named like a method | `controllers/get/` triggers `⚠️  Warning: Directory name "get" is an HTTP method keyword, consider renaming` and is scanned anyway | `src/scan-controllers.ts:93` |
| Invalid file or directory name | Logged as `❌ Skip file: …` or `❌ Skip directory: …`; scanning continues | `src/scan-controllers.ts:126`, `:99` |

</details>

### File-system routing rules

<details>
<summary>Translate file and directory names into HTTP routes</summary>

The whole convention in one table. `prefix` is `/api` and `dir` is `./controllers` throughout.

| Rule | Example path | Matched URL | Priority | Exception |
|---|---|---|---|---|
| A file named exactly `{method}.ts` uses the **directory path** as the route | `get.ts` | `GET /api` | Shape only | At the root the route is the prefix alone |
| The same rule inside a directory | `admin/get.ts` | `GET /api/admin` | Shape only | — |
| `{method}-{name}.ts` appends `/{name}` to the directory path | `get-users.ts` | `GET /api/users` | Shape only | `get-.ts` (empty name) is accepted and behaves like `get.ts` |
| Nested directories build the path, one segment per directory | `users/[userId]/posts/get.ts` | `GET /api/users/:userId/posts` | Shape only | A directory segment must be static text or exactly one whole `[param]` |
| `[param]` in the file name becomes `:param` | `get-[id].ts` | `GET /api/:id` | Parameter | The name is kept verbatim; only `[A-Za-z0-9_]` is allowed |
| A `-` between a param and anything becomes `/` | `get-[userId]-posts.ts` | `GET /api/:userId/posts` | Parameter | A `-` inside static text stays literal: `get-user-info.ts` → `/api/user-info` |
| Several params in one file name alternate with `-` | `get-[a]-[b]-[c].ts` | `GET /api/:a/:b/:c` | Parameter | Adjacent brackets without `-` are rejected: `get-[a][b].ts` |
| A literal segment beats a parameter at the first differing position | `get-users.ts` + `get-[id].ts` | `/api/users` wins for `GET /api/users` | Literal first | The comparison is per segment from the left; later segments cannot outrank an earlier difference |
| A shorter path beats a longer one when every shared segment ties | `get.ts` + `get-[id].ts` | `/api` is registered before `/api/:id` | Shorter first | Only reached when no literal-vs-parameter difference exists |
| The method name breaks a remaining tie | `delete-[id].ts` + `get-[id].ts` | `DELETE /api/:id` registers before `GET /api/:id` | Method A→Z | Both are separate routes; with equal shapes the file order does not decide |
| Any other tie keeps scan order | `get-[a].ts` + `get-[b].ts` | `/api/:a` and `/api/:b` — duplicate shapes | Scan order (file name A→Z) | The second one is a duplicate and is skipped |
| Only `{method}` prefixes and method-only names are accepted | `get-users.ts` | `GET /api/users` | — | `users-get.ts`, `GET-users.ts` and `index.ts` are skipped with a logged error |
| Prefix `''` registers without a prefix | `get-users.ts` | `GET /users` | Shape only | A prefix `'/'` collapses to the same result through the slash join |
| Prefix array registers each route once per entry | `get-users.ts` with `prefix: ['/api', '/v1']` | `GET /api/users`, `GET /v1/users` | Shape only | Each prefix is its own expanded config in the same batch |

There is **no** built-in rule for `_` or `__` prefixes, `index.ts`, or colocated helpers. Such files are ordinary controller candidates unless an `ignore` pattern removes them — see [Ignore rules](#ignore-rules). A file whose name does not start with a lowercase HTTP method is skipped with a logged error, so `helpers.ts` never becomes a route.

</details>

### Parameter capture

<details>
<summary>Read and decode values from dynamic segments</summary>

| Syntax | Example file | Matched URL | `ctx.params` | Boundary |
|---|---|---|---|---|
| One file-level param | `get-[id].ts` | `GET /api/:id` | Node: host-provided (`ctx.req.params` on Hoa); Worker: `{ id: '<decoded>' }` | Exactly one non-empty segment; an empty segment does not match in the Worker entry |
| Param plus static tail | `get-[userId]-posts.ts` | `GET /api/:userId/posts` | `{ userId }` | The tail is a literal; a request without it does not match |
| Two params | `get-[userId]-[postId].ts` | `GET /api/:userId/:postId` | `{ userId, postId }` | Segment count must match exactly |
| Directory param | `users/[userId]/get.ts` | `GET /api/users/:userId` | `{ userId }` | The param must span the whole directory segment |
| Param plus directory params | `users/[userId]/posts/get-[id].ts` | `GET /api/users/:userId/posts/:id` | `{ userId, id }` | Directory params come first, file params follow |
| Casing | `get-[userId].ts` | `GET /api/:userId` | key is `userId`, not `userid` | The declared spelling reaches the handler untouched |
| Percent-encoding | `get-[id].ts` with `GET /api/Jane%20Doe` | `GET /api/:id` | Worker: `{ id: 'Jane Doe' }` | The Worker entry decodes each value; a malformed sequence makes that candidate not match and the next one is tried |
| Duplicate spellings | `get-[id].ts` + `get-[user_id].ts` | both `GET /api/:id` shape | first successful registration keeps its own name | Identity ignores parameter names — see [Duplicate routes](#duplicate-routes) |

</details>

### Optional segments

<details>
<summary>When to declare separate routes</summary>

| Syntax | Example file | Matched URL | `ctx.params` | Boundary |
|---|---|---|---|---|
| none | none | — | — | **Not supported.** The file-name grammar has no optional marker (`src/parse-route.ts:14`), and both matchers compare whole segment counts (`src/route-order.ts:26`, `src/worker-manifest.ts:44`). `get-[id?].ts` fails parameter-name validation and is skipped (`src/parse-route.ts:23`); `[id?]/` as a directory fails `src/parse-route.ts:19`. Express-style `'/api/users/:id?'` can be declared in `staticAutoRouter` and is then interpreted by the host, never by this package |

To express "with or without an optional trailing segment", declare two routes (`get-users.ts` and `GET /api/users/:id`) or a param route that tolerates a sentinel value.

</details>

### Wildcards

<details>
<summary>What a star means in a file name</summary>

| Syntax | Example file | Matched URL | `ctx.params` | Boundary |
|---|---|---|---|---|
| none | none | — | — | **Not supported.** A `*` in a file name is not validated (`src/parse-route.ts:47` returns early when the name has no brackets) and passes through as a literal segment, so `get-*.ts` registers `/api/*`; the Hoa router decides what that means, while the Worker entry compares `*` literally against the request segment (`src/worker-manifest.ts:58`). Splat or catch-all behaviour must come from the host |

</details>

### Route-name conversion

<details>
<summary>How brackets and hyphens become path segments</summary>

A file name is split into the method and the route name (everything after `method-`). The route name is then converted with three ordered regex passes (`src/parse-route.ts:103`).

| Step | Pattern | Replaced with | Effect |
|---|---|---|---|
| 1 | `\[([A-Za-z0-9_]+)\]` | `:$1` | Bracket token becomes a colon parameter |
| 2 | `-:` | `/:` | Dash before a parameter becomes a segment break |
| 3 | `:([A-Za-z0-9_]+)-` | `:$1/` | Parameter before a dash becomes a segment break |

| Route name | After step 1 | After step 2 | After step 3 | Result |
|---|---|---|---|---|
| `users` | `users` | `users` | `users` | `users` |
| `user-info` | `user-info` | `user-info` | `user-info` | `user-info` — static hyphen kept |
| `[id]` | `:id` | `:id` | `:id` | `:id` |
| `[userId]-posts` | `:userId-posts` | `:userId-posts` | `:userId/posts` | `:userId/posts` |
| `users-[id]` | `users-:id` | `users/:id` | `users/:id` | `users/:id` |
| `[a]-[b]` | `:a-:b` | `:a/:b` | `:a/:b` | `:a/:b` |
| `[org]-settings-[key]` | `:org-settings-:key` | `:org/settings-:key` | `:org/settings/:key` | `:org/settings/:key` |

Step 2 must run before step 3: `[a]-[b]` clears the `-:` in step 2, so step 3 has nothing left to split. A `-` is converted only when a parameter is on one side; `my-api-v2.ts` keeps both hyphens.

</details>

### Registration order and priority

<details>
<summary>Which overlapping route comes first</summary>

Candidates of one batch are sorted before any registration happens, so import completion order cannot influence it (`src/load-routes.ts:70`). The comparator lives in `src/route-order.ts`.

| Comparison step | Rule | Source |
|---|---|---|
| 1 | Walk the segments left to right. At the first position where one path has a parameter and the other has a literal, the literal path wins | `src/route-order.ts:28` |
| 2 | Where both have parameters at that position, compare the **next** segment instead of the parameter names | `src/route-order.ts:33` |
| 3 | Among shared literal positions, the first difference decides the order | `src/route-order.ts:34` |
| 4 | If all shared segments tie, the shorter path comes first | `src/route-order.ts:36` |
| 5 | If the paths are identical in shape, the uppercase method string decides (`DELETE` < `GET` < `PATCH` < `POST` < `PUT`) | `src/route-order.ts:48` |
| 6 | Anything still equal keeps the incoming order — the scan order for `autoRouter`, the caller's order for `staticAutoRouter` | `src/route-order.ts:45` |

Worked example — file names on the left, resulting registration order on the right:

| Files in `./controllers` | Registered order |
|---|---|
| `get-users.ts` | 1. `GET /api/users` |
| `get-users-[userId].ts` | 2. `GET /api/users/:userId` |
| `get-[id].ts` | 3. `GET /api/:id` |
| `get-[group]-settings.ts` | 4. `GET /api/:group/settings` |

`GET /api/users/settings` matches both 2 and 4; the literal `users` at position 2 wins, so 2 handles it with `{ userId: 'settings' }`. `GET /api/teams/settings` matches only 4. This priority is a registration rule, not a matcher: a first-match host only benefits when the sorted list reaches it, which is why one merged config is the way to sort two directories together.

</details>

### Duplicate routes

<details>
<summary>How method and path shape determine identity</summary>

| Entry | Identity key | Consequence | Source |
|---|---|---|---|
| Node (`autoRouter`, `staticAutoRouter`) | `routeDedupeKey(method, path)` — method uppercased, every `:param` replaced by `:`, so `GET /api/:id` and `GET /api/:userId` share `GET /api/:` | The first candidate the host accepts is recorded in `app.$registeredRoutes`; later candidates log `❌ Duplicate route: <KEY> — skipped` and are not imported twice | `src/route-order.ts:2`, `src/route-registration.ts:23` |
| Node, failed registration | The key is only added after the host accepts the route | A throwing or rejecting host call leaves the key free, so the next same-shape candidate gets its turn; nothing is recorded for the failure | `src/route-registration.ts:44`, `:69` |
| Node, cross-install | The same `app.$registeredRoutes` set is shared by every plugin installed on one app | A second `autoRouter` or `staticAutoRouter` call cannot register a shape that is already taken | `src/route-registration.ts:16` |
| Worker manifest CLI | `workerRouteKey(method, segments)` — method uppercased, every colon-leading segment replaced by `:`, empty segments dropped | Warns `⚠️  Duplicate route skipped: <KEY> (first <file>, duplicate <file>)` and keeps the first sorted candidate; `--fail-on-duplicate` turns that into an error before the file is written | `src/route-order.ts:22`, `src/build-worker-manifest.ts:69` |
| `createWorkerRouter` | The same `workerRouteKey` over the manifest | Keeps the first declaration, calls `onDuplicate(kept, skipped)` or warns; `method` and shape decide, so `/api/:id` and `/api/:slug` collide | `src/worker-manifest.ts:74` |

Parameter names are not part of identity: `get-[id].ts` and `get-[user_id].ts` match the same URLs, so only the first registered handler is kept (`post-[id].ts` is a different method and can coexist).

</details>

### Export shapes and strict mode

<details>
<summary>Allowed default exports, warnings and rejected modules</summary>

| Export shape | Example | `strict: true` (default) | `strict: false` |
|---|---|---|---|
| Plain function | `export default async (ctx) => { … }` | Accepted | Accepted |
| `createHandler` result | `export default createHandler(fn, meta, middlewares)` | Accepted | Accepted |
| Plain object with a `handler` function | `export default { handler: fn, meta }` | **Rejected** — `In strict mode, only functions or createHandler results are allowed` | Accepted with a warning |

Additional rules that apply in both modes:

| Rule | Message | Source |
|---|---|---|
| Only a default export is allowed | `File can only have default export, named exports are not allowed: <names>` | `src/load-routes.ts:32` |
| A falsy default other than `null`/`undefined` is an error | `Default export is a falsy non-null value (0), expected a function or createHandler result` | `src/load-routes.ts:24` |
| `null`/`undefined` default is skipped silently (legacy behavior) | no message | `src/load-routes.ts:22` |
| An object without a function `handler` is an error | `Exported object must contain handler function` | `src/load-routes.ts:38` |
| Any other type is an error | `Unsupported export type: number` | `src/load-routes.ts:43` |

```ts
// Strict mode (default): a plain object is rejected
await autoRouter({ dir: './controllers', strict: true })(app)

// Non-strict: accepted, with one warning per file
await autoRouter({ dir: './controllers', strict: false })(app)
```

</details>

### Route registry

<details>
<summary>Inspect accepted routes and reuse their metadata</summary>

`app.$routes` is created on first registration (`src/route-registration.ts:15`):

```ts
app.$routes.all   // RouteInfo[] — every accepted route, in registration order
```

| Field | Type | Description |
|---|---|---|
| `method` | `string` | Uppercase HTTP method |
| `path` | `string` | Registered path, exactly as passed to the host |
| `meta` | object \| `undefined` | The `meta` given to `createHandler`, verbatim |

The registry records what was registered. It carries no access decision, so bind authorization to the matched route in middleware rather than to a registry read.

#### OpenAPI / Swagger

<details>
<summary>Generate an API description from registered routes</summary>

```ts
const spec = { openapi: '3.0.0', info: { title: 'My API', version: '1.0.0' }, paths: {} }

for (const route of app.$routes.all) {
  const path = route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}')   // /api/:id → /api/{id}
  spec.paths[path] ??= {}
  const operation = {
    summary: route.meta?.description ?? route.path,
    responses: { default: { description: 'Default response' } },
  }
  if (route.meta?.tags) operation.tags = route.meta.tags
  spec.paths[path][route.method.toLowerCase()] = operation
}
```

Earlier revisions of this file showed `route.path.replace(/:/g, '{').replace(/\{([^}]+)\}/g, '{$1}')`, which turns `/api/:id` into `/api/{id` — an unterminated brace. The single regex above is the working form.

</details>

#### Postman collection

<details>
<summary>Turn the registry into a collection of requests</summary>

```ts
const collection = {
  info: { name: 'My API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  item: [],
}

for (const route of app.$routes.all) {
  collection.item.push({
    name: route.meta?.description ?? route.path,
    request: {
      method: route.method.toUpperCase(),
      url: { raw: `{{baseUrl}}${route.path}`, path: route.path.split('/').filter(Boolean) },
    },
  })
}
```

</details>

#### Tags and grouping

<details>
<summary>Organize endpoints by metadata</summary>

```ts
export default createHandler(
  async (ctx) => { ctx.res.body = { users: [] } },
  { description: 'List all users', tags: ['Users', 'CRUD'] },
)
```

</details>

</details>

### Ignore rules

<details>
<summary>Skip files or directories before validation</summary>

`ignore` skips files and directories by matching their **basename** against regex patterns, before any name validation runs (`src/scan-controllers.ts:90`).

```ts
await autoRouter({
  dir: './controllers',
  ignore: [
    '^__',                                   // shorthand: files AND directories
    { pattern: '^_internal', type: 'dir' },  // directories only
    { pattern: '-draft', type: 'file' },     // files only
  ],
})(app)
```

| Pattern form | Type | Applies to | Notes |
|---|---|---|---|
| `'^__'` | `string` | both | Compiled with `new RegExp(pattern)`; an invalid source throws at factory call time |
| `/^__/` | `RegExp` | both | Used as given; a `/g` or `/y` flag is reset before each test, so results cannot alternate |
| `{ pattern, type }` | `IgnorePatternEntry` | `'file'`, `'dir'` or `'both'` | `type` defaults to `'both'`; any other value throws |

```text
controllers/
  get-users.ts        → GET /api/users
  __helpers.ts        → ignored (matches ^__)
  __internal/
    get-secret.ts     → ignored — the directory matches ^__, the whole subtree is skipped
  users/
    __draft/
      post-draft.ts   → ignored — the directory matches ^__ at any depth
```

| Property | Behavior | Source |
|---|---|---|
| Match target | The entry basename — for a file, the full name including method prefix and extension, so `-draft` matches `get-draft.ts` while `^draft` does not | `src/ignore.ts:85` |
| Scope | `type` decides whether a pattern is tested against files, directories or both; a matched directory is skipped whole, with no recursion | `src/scan-controllers.ts:90` |
| Timing | Before validation and before import, so an ignored file produces no "Skip file" error and is never evaluated | `src/scan-controllers.ts:90` |
| Compilation | Once per config, shared by every prefix that config expands into | `src/auto-router.ts:71` |
| CLI | `--ignore <regex>` is repeatable and always applies to files and directories; a structured entry that is not `type: 'both'` cannot be expressed there, so the regenerated hint keeps only the plain ones | `src/build-worker-manifest.ts:35`, `:124` |

Invalid input throws when the plugin is created, not on scan:

```ts
autoRouter({ dir: './controllers', ignore: ['['] })
// Error: Invalid ignore pattern at index 0 ("["): Unterminated character class

autoRouter({ dir: './controllers', ignore: [{ pattern: '^__', type: 'folder' }] })
// Error: Invalid ignore type at index 0 ("folder") — expected "file", "dir" or "both"
```

</details>

### Logging

<details>
<summary>Route diagnostic messages to a custom sink</summary>

| Level | Default sink | Example message |
|---|---|---|
| `info` | `console.log` | `🔄 Scanning controller directory: ./controllers`, `✅ GET /api/users`, `📋 Registered routes:`, `   Total: 3` |
| `warn` | `console.warn` | `⚠️  No routes registered!`, `⚠️  Warning: Directory name "get" is an HTTP method keyword, consider renaming` |
| `error` | `console.error` | `❌ Skip file: <path>`, `❌ Duplicate route: GET /api/: — skipped`, `❌ Failed to load route: <path>` |

| Configuration | Effect | Source |
|---|---|---|
| `logging: true` (default) | All three levels go to the console | `src/route-registration.ts:19` |
| `logging: false` | Console output is suppressed entirely | same |
| `onLog: (level, message) => void` | The callback replaces the console sink for every level, whether or not `logging` is set | same |
| `logging: false` with `onLog` | Only your callback runs — the way to capture errors while staying quiet | same |

```ts
await autoRouter({
  dir: './controllers',
  logging: false,
  onLog: (level, message) => {
    if (level === 'error') errorTracker.capture(message)
  },
})(app)
```

</details>

### Validation rules

<details>
<summary>Valid names, invalid exports and exceptions</summary>

Every rule below is checked while scanning. A violation is logged and that entry skipped; scanning continues (`src/scan-controllers.ts:127`).

| Rule | Valid | Invalid |
|---|---|---|
| File name starts with a lowercase HTTP method | `get-users.ts` | `users-get.ts`, `GET-users.ts` |
| Parameters use brackets | `[userId]` | `:userId` as documented syntax — though see the exceptions table below |
| No empty brackets | `[id]` | `[]` |
| Parameter names are ASCII word characters | `[user_id]` | `[user-id]`, `[v1.2]`, `[用户名]` |
| Params and static text alternate, joined by `-` | `[a]-[b]` | `[a][b]` |
| No leading or trailing `-` in the route name | `users-[id]` | `get-users-.ts`, `get--users.ts` |
| Directory params span the whole segment | `[userId]/` | `users[id]/`, `[a][b]/` |
| Only a default export | `export default async …` | `export const foo = 1` next to a default export |
| Export is a function or a `createHandler` result | `async (ctx) => {}` | `export default 42` |
| Directory names are not HTTP methods | `controllers/users/` | `controllers/get/` — warning only, still scanned |
| No duplicate method plus shape | — | Two files mapping to `GET /api/users` |
| `.d.ts` files are never routes | — | `types.d.ts` is skipped without a message |
| Non-method files are never routes | `get-users.ts` | `helpers.ts` is skipped as an invalid file name |

Known exceptions, verified against `src/`:

| Input | Result | Source |
|---|---|---|
| `get-.ts` | Accepted; behaves exactly like `get.ts` (the empty route name skips validation) | `src/validation.ts:53`, `src/scan-controllers.ts:133` |
| `get-:id.ts` | Accepted; `:` is not validated, so the path is `/api/:id` — the host then treats it as a parameter. Needs a filesystem that allows `:` in a name; Windows rejects the file | `src/parse-route.ts:47` |
| `get-*.ts` | Accepted; `*` becomes a literal segment `/api/*`. Needs a filesystem that allows `*` in a name; Windows rejects the file | same |
| `get-.js` inside a directory that has an `index.js` | `index.js` is skipped as an invalid file name; no directory-index rule exists | `src/validation.ts:49` |
| A file with a nullish default export | Skipped silently, no error | `src/load-routes.ts:22` |

</details>

### Authentication is application middleware

<details>
<summary>Enforce access in the host or on a single route</summary>

The router only registers routes. It has no auth model: no global default, no bulk pattern override, and no auth field on a registered route.

| Consequence | Detail |
|---|---|
| `meta` is inert | Whatever you pass to `createHandler` lands on `app.$routes.all[i].meta` verbatim — descriptions, tags, roles, audit flags. An absent or empty `meta` means the author supplied none |
| Enforcement is yours | Guard routes with application middleware: globally with `app.use(...)` before `await autoRouter(...)(app)`, or per route through `createHandler`'s third argument |

#### Global guard

<details>
<summary>Check access before registered handlers run</summary>

Hoa (and Koa-style hosts) run middleware in registration order, and every route is itself a middleware, so a guard installed before `autoRouter()` runs first:

```ts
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

</details>

#### Per-route guard

<details>
<summary>Attach middleware through createHandler</summary>

`createHandler(fn, meta, middlewares)` passes `middlewares` straight to `app[method](path, ...middlewares, handler)`, so only that route carries a guard:

```ts
import { createHandler } from '@chaeco/auto-router'
import { requireAdmin } from './middleware/require-admin'

export default createHandler(
  async (ctx) => { ctx.res.body = await db.products.create(ctx.req.body) },
  { description: 'Create a product' },
  [requireAdmin],
)
```

</details>

#### Choosing which routes are guarded

<details>
<summary>Choose a policy for paths and request context</summary>

Middleware sees a concrete request, not a discovered file. Match on `ctx.req.routePath` (set by the host router), on a path prefix, or on the directory you mounted. Hosts with a different signature (Express, Fastify) attach their own middleware the same way: `app[method](path, ...middlewares, handler)`.

</details>

#### Migrating from router-level classification

<details>
<summary>Replace removed auth options with application policy</summary>

0.4.0 removed every auth option and auth field from the router; the [CHANGELOG](./CHANGELOG.md) lists the exact APIs and the migration. In short: move the policy into middleware, then read `app.$routes.all` instead of the removed public/protected lists. Routes are sorted and registered exactly as before.

| Removed in 0.4.0 | Replacement |
|---|---|
| `defaultRequiresAuth`, `forcePublic`, `forceProtected` | Install a guard with `app.use(...)` before registering, or pass middleware to `createHandler` |
| `meta.requiresAuth` and the `Pick<RouteMeta, 'requiresAuth'>` types | Declare your own field, e.g. `{ access: 'member' }`, and read it from the registry |
| `app.$routes.publicRoutes` / `protectedRoutes` | Filter `app.$routes.all` by your own metadata |

Since 0.4.1 a config that still passes a removed auth option throws at startup instead of being silently ignored, so a dropped guard cannot look like a working one. Metadata that still sets `requiresAuth` warns once per process; the value stays as inert data (`src/removed-auth.ts`).

</details>

</details>

### Parameter and body validation in handlers

<details>
<summary>Check incoming data and return useful errors</summary>

The package does not validate request data. Every path parameter is a string, and the body is whatever the host parsed.

| Input | Where it comes from | Guidance |
|---|---|---|
| Path parameters | Host (`ctx.req.params` on Hoa) or `ctx.params` on Workers | Check presence and range inside the handler |
| Request body | Host parsing, e.g. `ctx.req.body` | Validate shape before use, or install validation middleware |

```ts
// controllers/users/[userId]/posts/get-[id].ts
export default createHandler(async (ctx: any) => {
  const { userId, id } = ctx.req.params

  const userIdNum = Number(userId)
  const postIdNum = Number(id)
  if (!Number.isInteger(userIdNum) || !Number.isInteger(postIdNum) || userIdNum <= 0 || postIdNum <= 0) {
    ctx.res.status = 400
    ctx.res.body = { error: 'Invalid parameter format', details: 'must be positive integers' }
    return
  }
  ctx.res.body = { userId: userIdNum, postId: postIdNum }
})
```

```ts
// Body validation with zod inside the handler
import { z } from 'zod'

const PostSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().optional(),
})

export default createHandler(async (ctx: any) => {
  const result = PostSchema.safeParse(ctx.req?.body ?? {})
  if (!result.success) {
    ctx.res.status = 400
    ctx.res.body = { error: 'Validation failed', details: result.error.flatten() }
    return
  }
  ctx.res.body = result.data
})
```

```ts
// Validation as route-level middleware (@hoajs/zod), run before the handler
import { z, zodValidator } from '@hoajs/zod'
import { createHandler } from '@chaeco/auto-router'

const LoginSchema = z.object({
  username: z.string().min(1, 'username is required'),
  otp: z.string().length(6, 'otp must be 6 digits'),
})

export default createHandler(
  async (ctx: any) => {
    ctx.res.body = { success: true, username: ctx.req.body.username }
  },
  { description: 'User login' },
  [zodValidator({ body: LoginSchema })],
)
```

</details>

### Type safety

<details>
<summary>Type handler contexts and metadata</summary>

`createHandler<TCtx, TRes, TMeta>` has three optional generics: the context, the response object (leave it `void` for a single-argument handler), and the metadata type.

| Generic | Default | Effect |
|---|---|---|
| `TCtx` | `any` | Type of the first handler argument |
| `TRes` | `void` | When it is not `void`, the handler takes `(req, res)` instead of `(ctx)` |
| `TMeta` | `RouteMeta` | Metadata type; inference keeps custom fields, and `AppLike<Meta>`, `AppRoutesRegistry<Meta>` and `RouteInfo<Meta>` preserve them on reads without requiring an index signature |

```ts
// Single-context handler (Hoa)
type MyContext = { body: unknown; params: Record<string, string> }

export default createHandler<MyContext>(
  async (ctx) => { ctx.body = { success: true } },
  { description: 'Hoa context handler' },
)
```

```ts
// Dual-parameter handler (Express)
import type { Request, Response } from 'express'

export default createHandler<Request, Response>(
  async (req, res) => { res.json({ success: true }) },
  { description: 'Express handler' },
)
```

```ts
// Custom metadata fields survive into app.$routes.all[i].meta
export default createHandler(
  async (ctx) => { ctx.res.body = { ok: true } },
  { description: 'Get user profile', rateLimit: 100, roles: ['admin', 'user'] },
)
```

`RouteHandler<TCtx, TRes>` is a conditional type: `(ctx) => any` when `TRes` is `void`, `(req, res) => any` otherwise.

</details>

### Runtimes without filesystem access

<details>
<summary>Choose between host registration and Fetch dispatch</summary>

`autoRouter` needs `fs` plus dynamic `import()`, which edge runtimes and some bundled builds do not provide. Two entries cover that.

#### staticAutoRouter

<details>
<summary>Supply routes and import their handlers directly</summary>

Import handlers yourself and declare the routes as data; any bundler can follow it.

```ts
import { staticAutoRouter } from '@chaeco/auto-router'
import getUsers from './controllers/get-users'
import getUserById from './controllers/get-[id]'
import postLogin from './controllers/post-login'

await staticAutoRouter({
  routes: [
    { method: 'get', path: '/api/users', handler: getUsers },
    { method: 'get', path: '/api/:id', handler: getUserById },
    { method: 'post', path: '/api/login', handler: postLogin },
  ],
  logging: false,
})(app)
```

It keeps `logging` and `onLog`; route validation, duplicate detection and registry population behave as they do for `autoRouter`. Paths must be written in Express form — a bracketed `'/api/[id]'` is rejected with `use Express-style :param` (`src/static-router.ts:56`).

</details>

#### Why not `staticAutoRouter` for Workers

<details>
<summary>Compare framework callbacks with a Fetch entry point</summary>

`staticAutoRouter` targets framework middleware hosts, which register through `app.get(path, handler)`. Workers expose `fetch(request, env, ctx)` from the Web Platform standard — no middleware stack, no `app` object. `createWorkerRouter` matches that signature.

</details>

</details>

### Build-time manifest CLI

<details>
<summary>Generator arguments, defaults and output</summary>

Signature: `auto-router-build-manifest <controllersDir> <outputFile> [options]`. Build-time generator for the Worker manifest (`bin`: `auto-router-build-manifest`, `src/build-worker-manifest.ts`).

| Param | Type | Required | Default | Description |
|---|---|---|---|---|
| `<controllersDir>` | `string` (positional) | Yes | — | Directory to scan with the same scanner the runtime plugin uses |
| `<outputFile>` | `string` (positional) | Yes | — | Manifest path; parent directories are created |
| `--prefix` | `string` | No | `'/api'` | Prefix for discovered paths. With `--prefix ''`, a top-level `get.ts` maps to `/` (`src/scan-controllers.ts:171`) |
| `--ext` | `string` | No | `'ts'` | File extension to accept; see the extension table below |
| `--ignore` | `string` | No | — | Repeatable basename regex, always applied to files and directories |
| `--fail-on-duplicate` | flag | No | off | Throw before writing output when two files share a method and path shape |

| `--ext` value | Files accepted | Source |
|---|---|---|
| `ts` (default) | `*.ts` except `*.d.ts` | `src/scan-controllers.ts:44` |
| `js` | `*.js` | same |
| another non-empty suffix | `*.<value>` except `*.d.ts`. For example, `--ext route.mjs` maps `get-users.route.mjs` to `/api/users` | `src/validation.ts:24–25` |
| `both` | `*.ts` except `*.d.ts`, plus `*.js` — the runtime plugin's default, not the CLI default | `src/scan-controllers.ts:45`, `src/scan-controllers.ts:157` |

**Returns** — writes a TypeScript file and prints `✅ Generated: <absolute path>`.

**Throws** — specify exactly two positionals. Missing flag values and unknown options are rejected before writing. Scan and strict duplicate failures print `❌ Error: …`; all failures exit with status 1 (`src/build-worker-manifest.ts:115–135`, `:153–162`).

```bash
npx auto-router-build-manifest ./controllers ./worker-routes.ts --prefix /api
cat ./worker-routes.ts
```

```ts
// AUTO-GENERATED by @chaeco/auto-router build-worker-manifest
// Do not edit manually.
// Regenerate: npx auto-router-build-manifest ./controllers ./worker-routes.ts --prefix /api

import type { WorkerManifestRoute } from '@chaeco/auto-router/worker-manifest'
import handler_get_users from "./controllers/get-users"
import handler_post_login from "./controllers/post-login"
import handler_get_id from "./controllers/get-[id]"

export const routes: WorkerManifestRoute[] = [
  { pattern: "/api/login", method: "POST", handler: handler_post_login },
  { pattern: "/api/users", method: "GET", handler: handler_get_users },
  { pattern: "/api/:id", method: "GET", handler: handler_get_id },
]
```

Entries are emitted in the same sorted order the runtime uses, the import alias is the file path with every non-alphanumeric character replaced by `_`, and each import is written without an extension so a bundler can resolve it.

</details>

### Cloudflare Workers

<details>
<summary>From build-time imports to a deployed Fetch handler</summary>

Cloudflare Workers use the `fetch(request, env, ctx)` signature rather than framework middleware, so the route list is generated at build time and consumed by `createWorkerRouter`.

#### Step 1: generate the manifest at build time

<details>
<summary>Turn a controller directory into an importable module</summary>

```bash
npx auto-router-build-manifest ./controllers ./worker-routes.ts --prefix /api
```

This scans the directory with the same scanner the Node plugin uses and writes imports plus route entries; see [the CLI contract](#build-time-manifest-cli) for options and exit codes.

</details>

#### Step 2: use `createWorkerRouter` in the Worker

<details>
<summary>Connect the generated routes to fetch</summary>

```ts
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'
import { routes } from './worker-routes'

interface Env {
  DATABASE_URL: string
  KV: KVNamespace
}

const router = createWorkerRouter<Env>({
  routes,
  notFound: () => new Response('Not Found', { status: 404 }),
  onError: (err) => {
    console.error('Handler error:', err)
    return new Response('Internal Server Error', { status: 500 })
  },
})

export default { fetch: router.fetch }
```

</details>

#### Handler signature

<details>
<summary>Read request context and return a response</summary>

A Worker handler receives one `WorkerRouteContext`, not `(req, res)`:

```ts
import type { WorkerRouteContext } from '@chaeco/auto-router/worker-manifest'

export default async (ctx: WorkerRouteContext<Env>) => {
  const { id } = ctx.params
  return { id, user: await fetchUser(id) }        // plain object → JSON response
}

export default async (ctx: WorkerRouteContext<Env>) => {
  const language = ctx.req.headers.get('Accept-Language')
  return new Response(JSON.stringify({ language }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}
```

**Middleware results.** Call `next()` at most once per layer and await or return it; a second call rejects without repeating downstream work. Not calling it short-circuits the chain. Awaiting without returning forwards the downstream result, while an explicit return wins (including `false` or `0`). A `Response` is used intact, without merging `ctx.res`. Other non-null values use the final status and headers with a JSON body. An explicit `null`, or a chain that produces no value, selects the final `ctx.res` including its body.

</details>

#### Auth in Workers

<details>
<summary>Apply guards in the request pipeline</summary>

`createWorkerRouter` has no auth model. Handlers receive `env` with secrets, KV and D1, so access control belongs in application code — inside the handler or in a wrapping function:

```ts
function requireAuth<TEnv>(handler: (ctx: WorkerRouteContext<TEnv>) => Promise<unknown>) {
  return async (ctx: WorkerRouteContext<TEnv>) => {
    const token = ctx.req.headers.get('Authorization')?.replace('Bearer ', '')
    if (!token || !(await verifyToken(token, ctx.env))) {
      return new Response('Unauthorized', { status: 401 })
    }
    return handler(ctx)
  }
}

export default requireAuth(async (ctx) => ({ secret: 'data' }))
```

</details>

#### Performance characteristics

<details>
<summary>Costs at construction and per request</summary>

Matching scans the sorted manifest linearly, and the first match does not traverse the remaining declarations. The [reproducible baseline](./docs/benchmarks.md) covers Node discovery and registration plus Worker first, last and missed dispatch with its test conditions; route count alone is not a latency budget.

</details>

#### Deployment example

<details>
<summary>Build and deploy with Wrangler</summary>

```text
my-worker/
├── src/
│   ├── index.ts              # Worker entry
│   ├── worker-routes.ts      # Generated manifest (commit it or ignore it)
│   └── controllers/
│       ├── get-users.ts
│       ├── get-[id].ts
│       └── post-login.ts
├── wrangler.toml
├── package.json
└── tsconfig.json
```

`wrangler.toml`:

```toml
name = "my-api"
main = "src/index.ts"
compatibility_date = "2024-01-01"

[build]
command = "npm run build"

[vars]
ENVIRONMENT = "production"

[[kv_namespaces]]
binding = "CACHE"
id = "your-kv-namespace-id"
```

```json
{
  "scripts": {
    "build:routes": "auto-router-build-manifest ./src/controllers ./src/worker-routes.ts --prefix /api",
    "build": "npm run build:routes && tsc",
    "dev": "npm run build:routes && wrangler dev",
    "deploy": "npm run build && wrangler deploy"
  },
  "devDependencies": {
    "@cloudflare/workers-types": "^4.20240806.0",
    "typescript": "^5.5.0",
    "wrangler": "^3.60.0"
  },
  "dependencies": {
    "@chaeco/auto-router": "^0.5.0"
  }
}
```

```bash
npm run build:routes   # 1. regenerate the manifest
npm run dev            # 2. test locally at http://localhost:8787
npm run deploy         # 3. publish
```

To regenerate on file changes, add a watcher:

```json
{
  "scripts": {
    "watch:routes": "nodemon --watch src/controllers -e ts --exec 'npm run build:routes'",
    "dev:watch": "concurrently \"npm run watch:routes\" \"wrangler dev\""
  }
}
```

</details>

</details>

### Configuration forms and batching

<details>
<summary>When multiple directories share a registration order</summary>

| Form | Call | Batch semantics |
|---|---|---|
| Single config | `autoRouter({ dir, prefix })` | One batch: every route of that directory sorted together |
| Prefix array | `autoRouter({ dir, prefix: ['/api', '/v1'] })` | One batch. Each prefix becomes its own expanded config, and the ignore patterns are compiled once for all of them |
| Merged array | `autoRouter([cfgA, cfgB])` | One batch across every entry and every prefix — this is how two directories are sorted together |
| Multiple calls | `autoRouter(cfgA)(app)` then `autoRouter(cfgB)(app)` | Two batches; the host keeps its own order, so a route from batch A can shadow one from batch B |
| Config array entry without `dir` | `autoRouter([{ prefix: '/internal' }])` | Falls back to `'./controllers'` like the single form |
| Prefix `''` | `autoRouter({ dir, prefix: '' })` | Routes are registered without a prefix |

Each expanded config gets `dir: './controllers'`, `prefix: '/api'`, `strict: true`, `logging: true` when the corresponding field is absent (`src/auto-router.ts:77`). A prefix longer than one character loses one trailing slash before expansion (`src/auto-router.ts:76`).

</details>

### Best practices

<details>
<summary>Practical guidelines for organizing controllers</summary>

| Do | Instead of |
|---|---|
| Use nested directories for resource hierarchies: `users/[userId]/posts/get.ts` | `get-users-[userId]-posts.ts` |
| Use `[dirName]` dynamic directories for parent-resource parameters | Long file names carrying every parameter |
| Use `createHandler` when a route needs metadata or its own middleware | Wrapping the handler ad hoc inside the file |
| Keep access rules in middleware — `app.use()` for a default, `createHandler`'s third argument for one route | Reading `app.$routes.all` at request time to decide access |
| Keep handler logic thin and delegate to services | Business logic in route files |
| Keep `strict: true` (the default) and one export style per directory | Mixing styles, which non-strict mode only tolerates |

| Avoid | Reason |
|---|---|
| Flattening a deep tree into one long file name | Past three hyphens the name stops being readable; use directories |
| Creating controller files outside the configured `dir` | They are never scanned |
| Forgetting to update middleware path rules when controllers move | Middleware matches concrete request paths, not files |
| Editing `dist/` or `worker-routes.ts` by hand | `dist/` comes from `npm run build`; the manifest comes from the CLI |

</details>

</details>

## Errors

<details>
<summary>Match an error message to its cause and remedy</summary>

Every message below is copied from `src/`. Scan-time problems are logged and the entry skipped; configuration problems throw when the plugin is created.

| Code / message | When it is raised | How to handle |
|---|---|---|
| `Auto-router plugin requires an application instance` | `autoRouter(options)()` called without an app — `src/auto-router.ts:90` | Throws at plugin call time |
| `Static auto-router plugin requires an application instance` | `staticAutoRouter(options)()` called without an app — `src/static-router.ts:39` | Throws at plugin call time |
| `autoRouter() options: "defaultRequiresAuth" was removed in 0.4.0. …` | A config still passes `defaultRequiresAuth`, `forcePublic` or `forceProtected`; the label names `config[i]` for merged configs — `src/removed-auth.ts:32` | Throws at factory call time |
| `Invalid ignore entry at index 0: expected a string, RegExp, or { pattern, type } object` | An `ignore` entry is `null`, a number or another non-object — `src/ignore.ts:52` | Throws at factory call time |
| `Invalid ignore entry at index 0: "pattern" must be a string or RegExp` | An `ignore` entry object has a bad `pattern` — `src/ignore.ts:61` | Throws at factory call time |
| `Invalid ignore type at index 0: "folder" — expected "file", "dir" or "both"` | `type` is outside the union — `src/ignore.ts:64` | Throws at factory call time |
| `Invalid ignore pattern at index 0 ("["): Unterminated character class` | A string pattern is not a valid regex — `src/ignore.ts:70` | Throws at factory call time |
| `File name must be a valid HTTP method or start with method- (get\|post\|put\|delete\|patch\|head\|options)` | A file name starts with no known method, e.g. `users-get.ts` or `helpers.ts` — `src/validation.ts:49` | Logged as `❌ Skip file: <path>`, file skipped |
| `File name uses "GET" — HTTP method prefix must be lowercase, e.g. "get-…"` | A wrong-cased method prefix, e.g. `GET-users.ts` — `src/validation.ts:44` | Logged as `❌ Skip file: <path>`, file skipped |
| `Empty parameters not allowed [], use [id] instead of []` | `get-[].ts` — `src/parse-route.ts:36` | Logged as `❌ Skip file: <path>`, file skipped |
| `Invalid route name "users-": must not start or end with "-" — use [id] for a dynamic segment` | `get-users-.ts`, `get--users.ts` — `src/parse-route.ts:42` | Logged as `❌ Skip file: <path>`, file skipped |
| `Invalid parameter syntax in "a][b": params ([id]) and static text must alternate, joined by "-"` | `get-[a][b].ts`, `get-[id.ts` — `src/parse-route.ts:52` | Logged as `❌ Skip file: <path>`, file skipped |
| `Invalid parameter name "user-id" in "user-id": only ASCII letters, digits and underscore allowed` | `get-[user-id].ts`, `get-[v1.2].ts`, `get-[用户名].ts` — `src/parse-route.ts:59` | Logged as `❌ Skip file: <path>`, file skipped |
| `Invalid parameter name "id" in directory "users[id]": only ASCII letters, digits and underscore allowed` | A directory with a partial bracket and a non-ASCII or otherwise invalid name — `src/parse-route.ts:78` | Logged as `❌ Skip directory: <path>`, subtree skipped |
| `Invalid parameter syntax in directory "[a b]": a parameter must be a single [id] segment without spaces` | A directory param containing a space, or `[]` — `src/parse-route.ts:87` | Logged as `❌ Skip directory: <path>`, subtree skipped |
| `Invalid parameter syntax in directory "users[id]": a parameter must be a single [id] segment` | A directory that mixes static text and brackets, or has two tokens — `src/parse-route.ts:91` | Logged as `❌ Skip directory: <path>`, subtree skipped |
| `In strict mode, only functions or createHandler results are allowed (got object)` | `strict: true` and the default export is a plain object — `src/load-routes.ts:27` | Logged as `❌ Failed to load route: <path>`, route skipped |
| `File can only have default export, named exports are not allowed: foo, bar` | A controller also exports named bindings — `src/load-routes.ts:32` | Logged as `❌ Failed to load route: <path>`, route skipped |
| `Default export is a falsy non-null value (0), expected a function or createHandler result` | `export default 0`, `export default ''`, `export default false` — `src/load-routes.ts:24` | Logged as `❌ Failed to load route: <path>`, route skipped |
| `Exported object must contain handler function` | Non-strict mode with `export default { meta }` — `src/load-routes.ts:38` | Logged as `❌ Failed to load route: <path>`, route skipped |
| `Unsupported export type: number` | Any other default export type, e.g. `export default 42` — `src/load-routes.ts:43` | Logged as `❌ Failed to load route: <path>`, route skipped |
| `❌ Failed to load route: <path>` followed by `   ❌ <cause>` | Any import or read failure, including a module that throws while evaluating — `src/load-routes.ts:91` | Both lines logged; route skipped |
| `❌ Failed to scan directory: <absolute path>` | `dir` does not exist or is unreadable — `src/load-routes.ts:65` | Logged; the plugin resolves |
| `❌ Duplicate route: GET /api/: — skipped` | A second file maps to the same method and shape — `src/route-registration.ts:26` | Logged, candidate skipped; the earlier registration stays |
| `❌ Framework rejected GET /api/:id (<file>): <message>` | The host's registration call threw or rejected — `src/route-registration.ts:65` | Logged; nothing recorded, so a later same-shape candidate can still register |
| `Handler for GET /api/users is not a function (got object)` | Worker manifest entry whose handler is not callable — `src/worker-manifest.ts:143` | Thrown inside `fetch`, routed to `onError`, default 500 |
| `Middleware for GET /api/users is not a function (got string)` | Worker middleware entry that is not callable — `src/worker-manifest.ts:149` | Routed to `onError` |
| `next() called multiple times` | Worker middleware calls `next()` twice — `src/worker-manifest.ts:164` | Routed to `onError` |
| `Failed to serialize response as JSON: Converting circular structure to JSON` | Worker handler returns a value `JSON.stringify` rejects — `src/worker-manifest.ts:183` | Routed to `onError` |
| `Usage: auto-router-build-manifest <controllersDir> <outputFile> [--prefix /api] [--ext ts] [--ignore <regex>]... [--fail-on-duplicate]` | Not exactly two positional arguments — `src/build-worker-manifest.ts:134` | Printed, exit code 1 |
| `Error: unknown option --…` | Unknown long option (`src/build-worker-manifest.ts:126`) | Check spelling; exit code 1, no output written |
| `Error: --ext requires a value` | Missing extension or prefix value (`src/build-worker-manifest.ts:119`) | Supply a value for the indicated option |
| `Error: --ignore requires a regex pattern` | `--ignore` with no value — `src/build-worker-manifest.ts:119` | Printed, exit code 1 |
| `Duplicate route: GET /api/: (first <file>, duplicate <file>)` | `--fail-on-duplicate` and two files share a method and shape — `src/build-worker-manifest.ts:71` | Printed as `❌ Error: …`, exit code 1, no output written |
| `Failed to scan directory: <message>` | The CLI cannot read `<controllersDir>` — `src/build-worker-manifest.ts:58` | Printed as `❌ Error: …`, exit code 1 |

Two failures are non-blocking by design: a directory named like an HTTP method only warns, and a `meta.requiresAuth` flag only warns once per process (`src/removed-auth.ts:44`).

</details>

## Compatibility

<details>
<summary>Runtime versions, hosts and supported environments</summary>

| Item | Value | Notes |
|---|---|---|
| Node.js | `>=18.0.0`; CI runs the suites on 18, 20 and Windows with 20 | `package.json` → `engines`, `.github/workflows/ci.yml` |
| Module format | ESM only. `import` works; `require('@chaeco/auto-router')` does not, because `exports` has no `require` condition | `package.json` → `exports` |
| Runtime dependencies | None. Node built-ins (`fs`, `path`, `url`) are external in the Node bundle; the Worker bundle uses Fetch globals only | `package.json`, `rollup.config.mjs` |
| TypeScript | Declarations ship in `dist/`; `strict` and `@ts-expect-error` cases are covered by the packaged-consumer check | `npm run typecheck`, `npm run test:package` |
| Tested hosts | Hoa 0.4 with `@hoajs/router` 0.3 on Node 20+; Express 5 with a plain `(req, res)` handler | `src/__tests__/entry-contract.test.ts`, `src/__tests__/express-host.test.ts` |
| Host requirement | An object with `app[method](path, ...middlewares, handler)`; the plugin writes `app.$routes` and `app.$registeredRoutes` | `src/route-registration.ts:52`, `src/handler.ts:62` |
| Not translated | Express `(req, res, next)`, Koa router middleware, Fastify hooks; Koa needs a router of its own | `src/__tests__/express-host.test.ts` |
| Workers runtime | Any runtime exposing `Request`, `Response`, `URL` and the `fetch(req, env, ctx)` handler shape; `@cloudflare/workers-types` is optional and only used by consumers | `src/worker-manifest.ts:4` |
| Worker limitations | No filesystem, no build-time scanning at runtime, no request-time registry, no `ctx.meta`, no optional segments or wildcards | see [Behavior](#behavior) |
| Bundlers | `staticAutoRouter` and the generated manifest work with esbuild, webpack and rollup/rolldown because both are plain imports | `example/README.md` |
| Deliberately out of scope | Route-level caching, tracing, body parsing, validation, auth classification | CHANGELOG 0.4.0 |

</details>

## Docs

<details>
<summary>References, examples, benchmarks and project links</summary>

| File | Contents |
|---|---|
| [README.md](README.md) | This file — install, quick start, the public API, behavior rules, error messages and compatibility for both entries. |
| [README-zh.md](README-zh.md) | Chinese edition of this README; same headings, code blocks and tables. |
| [CHANGELOG.md](CHANGELOG.md) | Version history; 0.4.0 records the removed auth options and the migration. |
| [AGENTS.md](AGENTS.md) | Rules for changes to code, public contracts, generated files and tests. |
| [llms.txt](llms.txt) | Machine-readable summary: quick facts, a minimal example, one line per public export and the hard constraints. |
| [llms-full.txt](llms-full.txt) | `llms.txt`, this README and `docs/benchmarks.md` concatenated by `npm run docs:llms`. |
| [docs/benchmarks.md](docs/benchmarks.md) | Routing baseline with the conditions to reproduce each row for Node discovery and Worker dispatch at 10, 100 and 1,000 routes. |
| [example/README.md](example/README.md) | Runnable Hoa and Worker example: directory layout, controllers and the generated manifest. |
| [Docs site](https://chaeco.github.io/auto-router/docs.html) | Hosted HTML documentation from `docs/index.html`; `npm run build:docs` injects the version badge. |
| [Website](https://chaeco.github.io/auto-router/) | Project landing page from `website/index.html`. |

</details>

## License

<details>
<summary>MIT terms and license file</summary>

MIT — see [LICENSE](./LICENSE).

</details>
