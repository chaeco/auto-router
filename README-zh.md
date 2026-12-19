# @chaeco/auto-router

把控制器文件直接映射为 HTTP 路由。默认前缀下，`get-users.ts` 对应 `GET /api/users`。Node 项目启动时注册路由，Fetch Worker 项目构建时生成清单。

[![npm version](https://badge.fury.io/js/%40chaeco%2Fauto-router.svg)](https://badge.fury.io/js/%40chaeco%2Fauto-router)
[![codecov](https://codecov.io/gh/chaeco/auto-router/branch/main/graph/badge.svg)](https://codecov.io/gh/chaeco/auto-router)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen)](https://nodejs.org/)

[安装](#安装) · [快速开始](#快速开始) · [API](#api) · [行为](#行为) · [Workers](#cloudflare-workers) · [错误](#错误)

<details>
<summary><strong>架构图 · Node 路由注册与 Worker 请求分发</strong></summary>

```mermaid
flowchart TB
  Files["控制器文件"] --> Auto["autoRouter：扫描、排序并导入"]
  Routes["显式路由表"] --> Static["staticAutoRouter：排序"]
  Auto --> Host["向 Node 宿主注册"]
  Static --> Host
  Host -->|注册成功| Registry["app.$routes.all"]
  Files --> CLI["构建时：清单生成 CLI"]
  CLI --> Manifest["生成的路由模块"]
  Manifest --> Worker["createWorkerRouter：匹配 Fetch 请求"]
```

**Node** 将路由交给宿主框架，只有宿主接受的路由才写入注册表（`src/load-routes.ts:70–89`、`src/static-router.ts:42–78`、`src/route-registration.ts:45–72`）。

**Worker** 使用构建时生成的路由模块，自行匹配请求，运行时不扫描文件（`src/build-worker-manifest.ts:47–66`、`src/worker-manifest.ts:65–114`）。

</details>

**[English](./README.md) · [简体中文](./README-zh.md) · [更新日志](./CHANGELOG.md) · [llms.txt](./llms.txt) · [AGENTS.md](./AGENTS.md)**

## 安装

<details open>
<summary>Node.js 18+ · ESM · 零运行时依赖</summary>

```bash
npm install @chaeco/auto-router
```

<details>
<summary>宿主要求、类型和可选技能</summary>

| 要求 | 取值 | 依据 |
|---|---|---|
| Node.js | `>=18.0.0` | `package.json` → `engines.node` |
| 模块格式 | 仅 ESM —— `"type": "module"`，`exports` 只提供 `import` 条件，没有 `require` | `package.json` |
| 运行时依赖 | 无（只用 Node 内置模块与 Fetch API 全局对象） | `package.json` 没有 `dependencies` 字段 |
| 类型声明 | `dist/index.d.ts`、`dist/worker-manifest.d.ts` —— 已随包提供，无需额外安装 `@types` | `package.json` → `types`、`exports` |
| 宿主 | 任意暴露 `app[method](path, ...middlewares, handler)` 的对象 | `src/route-registration.ts:52` |

可选：包内附带 Claude Code 与 OpenAI Codex 的 agent skill。安装后执行一次，文件会被复制到 `.claude/skills/auto-router/` 和 `.codex/skills/auto-router/`：

```bash
npx auto-router-init-skills
```

</details>

</details>

## 快速开始

<details open>
<summary>在本地验证一条路由，无需启动服务器</summary>

保存为 `demo.mjs`，运行 `node demo.mjs`。Fetch 路由器在内存中处理请求（`src/worker-manifest.ts:65–114`）。

```js
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'

const router = createWorkerRouter({
  routes: [{ method: 'GET', pattern: '/users/:id', handler: ctx => ({ id: ctx.params.id }) }],
})
const response = await router.fetch(new Request('https://example.test/users/42'), {}, {})
console.log(await response.text()) // {"id":"42"}
```

<details>
<summary>从控制器目录到第一组 Hoa 路由</summary>

要在 Hoa 中按文件注册，另装 `hoa` 和 `@hoajs/router`。可直接运行[编译示例](./example/README.md)。

```ts
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

const app = new Hoa().extend(router()) as Hoa & AppLike
await autoRouter({ dir: './controllers', prefix: '/api' })(app)
export default app
```

给定以下目录：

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

两段代码解释了大部分模型：

```ts
/* controllers/get-users.ts —— 普通函数就是一个完整路由 */
export default async (ctx) => {
  ctx.res.body = { users: [] }          // Hoa 在这里写响应体
}

/* controllers/get-[id].ts —— 参数名保持声明时的拼写 */
export default async (ctx) => {
  ctx.res.body = { id: ctx.req.params.id }
}
```

| 步骤 | 发生了什么 | 依据 |
|---|---|---|
| 1 | 插件按深度优先扫描 `dir`，同级条目按名称排序，只保留文件名以小写 HTTP 方法开头的 `.ts`（`.d.ts` 除外）与 `.js` 文件 | `src/scan-controllers.ts:44`、`:70` |
| 2 | 每个文件名转换成路径，配置的 `prefix` 前置拼接 | `src/scan-controllers.ts:133`、`:170` |
| 3 | 同一批次的所有候选按段优先级排序 | `src/load-routes.ts:70`、`src/route-order.ts:46` |
| 4 | 模块并发导入，然后按上述排序结果依次注册 | `src/load-routes.ts:74`、`:81` |
| 5 | 宿主接受的注册被追加到 `app.$routes.all` | `src/route-registration.ts:69` |

先 `await autoRouter(options)(app)`，再提供请求服务或读取路由表。

</details>

</details>

## API

<details>
<summary>5 个公开函数的参数、选项和返回类型</summary>

包的公开接口。`dist/index.d.ts` 精确声明了 `autoRouter`、`createHandler`、`isRouteConfig`、`staticAutoRouter` 及类型；子路径 `@chaeco/auto-router/worker-manifest` 声明 `createWorkerRouter` 及类型。清单 CLI 是 `bin`，不是可导入模块 —— 其契约见[行为](#构建时清单-cli)。

### `autoRouter(options?) => (app) => Promise<void>`

<details>
<summary>扫描控制器目录，按批次注册路由</summary>

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `options` | `AutoRouterOptions \| AutoRouterOptions[]` | 否 | `{}` | 单份配置，或构成一个批次的配置数组 |

`AutoRouterOptions` 字段：

| 字段 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `dir` | `string` | 否 | `'./controllers'` | 控制器目录，相对 `process.cwd()` 解析 |
| `prefix` | `string \| string[]` | 否 | `'/api'` | 前置到每个发现路径；`''` 表示不带前缀；数组表示每个条目各注册一次 |
| `strict` | `boolean` | 否 | `true` | `true` 只接受普通函数或 `createHandler` 结果；`false` 也接受普通 `{ handler }` 对象，但会警告 |
| `logging` | `boolean` | 否 | `true` | 未提供 `onLog` 时的控制台输出开关 |
| `ignore` | `IgnorePattern[]` | 否 | `[]` | 匹配条目 basename 的正则模式 —— 见[忽略规则](#忽略规则) |
| `requiredRoutes` | `readonly { method: string; path: string }[]` | 否 | `[]` | 需要宿主实际接受的绝对路径与方法；回退后仍缺失则安装失败，已注册路由不回滚。 |
| `onLog` | `(level: 'info' \| 'warn' \| 'error', message: string) => void` | 否 | — | 自定义日志接收器；提供后完全替代控制台输出 |

**返回** `(app: AppLike) => Promise<void>` —— 插件函数。Promise 在该批次所有路由导入、排序并注册完成后 resolve。

两种挂载方式等价：直接把 host 传进去（`await autoRouter(options)(app)`），或把返回的插件交给负责挂载的框架（`app.extend(autoRouter(options))`，Hoa 的写法）。`extend` 内部也只是用 app 调用这个插件，走的是同一条路径。


**抛出** —— 调用工厂时：非法的 `ignore` 条目（`src/ignore.ts:52`、`:61`、`:64`、`:70`）、已删除的认证选项（`src/removed-auth.ts:32`）；调用插件时：缺少 `app`（`src/auto-router.ts:90`）。未缺少必需路由时，目录不存在或不可读本身**不会**抛出：只记录 `❌ Failed to scan directory: <绝对路径>`，插件照常 resolve（`src/load-routes.ts:64`）。

```ts
import { autoRouter } from '@chaeco/auto-router'

// 单目录
await autoRouter({ dir: './controllers' })(app)

// 同一批控制器注册到三个前缀：get-users.ts → /api/users、/v1/users、/v2/users
await autoRouter({ dir: './controllers', prefix: ['/api', '/v1', '/v2'] })(app)

// 一个批次、三个目录，每项有各自的选项
await autoRouter([
  { dir: './controllers/admin', prefix: '/api/admin', strict: true },
  { dir: './controllers/public', prefix: '/api/public', ignore: ['^__'] },
  { dir: './controllers/v2', prefix: ['/api/v2', '/v2'] },
])(app)

// 无前缀：get-users.ts → /users
await autoRouter({ dir: './controllers', prefix: '' })(app)
```

独立调用属于独立批次，见[配置形式与批次](#配置形式与批次)。

</details>

### `staticAutoRouter(options) => (app) => Promise<void>`

<details>
<summary>用手写路由表注册到宿主框架</summary>

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `options` | `StaticAutoRouterOptions` | 是 | — | 路由列表与日志选项；不扫描目录 |

| 字段 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `routes` | `StaticRoute[]` | 是 | — | `{ method, path, handler }` 条目，handler 由调用方静态导入 |
| `logging` | `boolean` | 否 | `true` | 未提供 `onLog` 时的控制台输出开关 |
| `requiredRoutes` | `readonly { method: string; path: string }[]` | 否 | `[]` | 需要宿主实际接受的绝对路径与方法；回退后仍缺失则安装失败，已注册路由不回滚。 |
| `onLog` | `(level, message) => void` | 否 | — | 自定义日志接收器 |

`StaticRoute` 字段：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `method` | `string` | 是 | HTTP 方法，如 `'get'` 或 `'GET'`；注册时统一转大写 |
| `path` | `string` | 是 | Express 形式的完整路径，如 `'/api/users/:id'`。含 `[` 或 `]` 的路径会被记录错误并跳过 |
| `handler` | `unknown` | 是 | 函数或 `createHandler` 结果；普通 `{ handler, meta, middlewares }` 对象在此处也被接受，与严格模式的 `autoRouter` 不同 |

**返回** `(app: AppLike) => Promise<void>` —— 插件函数：用与扫描器相同的比较器对 `routes` 的副本排序，然后逐条注册。

**抛出** —— 调用工厂时：已删除的认证选项（`src/removed-auth.ts:32`）；调用插件时：缺少 `app`（`src/static-router.ts:39`）。无效条目记录并跳过；若最终缺少 `requiredRoutes` 中的路由，插件会拒绝安装（`src/static-router.ts:49`、`:64`、`:73`）。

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
// 注册顺序：/api/users、/api/login、/api/:id（静态段优先）
```

</details>

### `createHandler(handler, meta?, middlewares?) => RouteConfig`

<details>
<summary>组合处理函数、元数据和中间件</summary>

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `handler` | `RouteHandler<TCtx, TRes>` | 是 | — | `(ctx) => any`；当第二个泛型不是 `void` 时为 `(req, res) => any` |
| `meta` | `TMeta & Pick<RouteMeta, 'description'>` | 否 | — | 透传到 `app.$routes.all[i].meta` 的元数据；`{}` 归一化为 `undefined` |
| `middlewares` | `RouteMiddleware<TCtx>[]` | 否 | — | 注册在 handler 之前的 `(ctx, next)` 链；`[]` 归一化为 `undefined` |

**返回** `RouteConfig<TCtx, TRes, TMeta>` —— `{ handler, meta?, middlewares?, __routeConfigBrand: true }`。这个 brand 就是 `isRouteConfig` 检查的标记，也是严格模式接受的依据。

**抛出** —— 不抛出。非法参数在后续阶段暴露：非函数 `handler` 在注册时被拒绝（`src/load-routes.ts:38`），非函数中间件由 `createWorkerRouter` 默认在请求时拒绝，启用 `validateHandlers` 后则在构造时拒绝。

```ts
import { createHandler } from '@chaeco/auto-router'
import { requireAdmin } from './middleware/require-admin'

// controllers/get-products.ts —— 只带元数据
export default createHandler(
  async (ctx) => { ctx.res.body = { products: [] } },
  { description: 'List products', tags: ['Catalog'] },
)

// controllers/post-products.ts —— 元数据 + 单路由守卫
export default createHandler(
  async (ctx) => { ctx.res.body = await db.products.create(ctx.req.body) },
  { description: 'Create a product' },
  [requireAdmin],
)
```

`RouteMeta` 字段：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `description` | `string` | 否 | 人类可读描述，文档生成器会读取 |
| `[key: string]` | `unknown` | 否 | 任意自定义字段 —— `tags`、`roles`、`audit`；路由器从不读取 |

`RouteMiddleware`：

| 形态 | 说明 |
|---|---|
| `(ctx: TCtx, next: () => Promise<any> \| any) => Promise<any> \| any` | Koa/Hoa 风格中间件。Node 入口原样传给宿主；Worker 入口运行自己的 `(ctx, next)` 链 |

</details>

### `isRouteConfig(obj) => boolean`

<details>
<summary>识别 createHandler 生成的配置</summary>

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `obj` | `unknown` | 是 | — | 待判断的值 |

**返回** `boolean` —— 仅当对象具有函数型 `handler` **并且** `__routeConfigBrand === true` 时才为 `true`，即由 `createHandler` 产生（`src/handler.ts:109`）。手写的 `{ handler }` 对象返回 `false`。

**抛出** —— 不抛出。

```ts
import { createHandler, isRouteConfig } from '@chaeco/auto-router'

const wrapped = createHandler(async (ctx) => { ctx.res.body = 'ok' })
isRouteConfig(wrapped)                  // true
isRouteConfig({ handler: () => 'ok' })  // false —— 没有 brand
```

</details>

### `createWorkerRouter(options) => { fetch }`

<details>
<summary>用清单匹配 Fetch 请求</summary>

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `options` | `WorkerRouterOptions` | 是 | — | 清单路由与未命中、错误处理器 |

子路径导出：`import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'`。

| 字段 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `routes` | `WorkerManifestRoute[]` | 是 | — | 路由声明，通常来自生成的清单；构造时排序并去重 |
| `validateHandlers` | `boolean` | 否 | `false` | 在构造阶段拒绝不可调用的已选处理器或中间件。默认保持请求时报告错误。 |
| `onDuplicate` | `(kept, skipped) => void` | 否 | 每条被跳过的重复项 `console.warn` | 构造时对每个被跳过的重复项调用一次；在此抛错会拒绝整份清单 |
| `notFound` | `(req, env, ctx) => Response \| Promise<Response>` | 否 | `new Response('Not Found', { status: 404 })` | 无声明匹配时调用 |
| `onError` | `(err, req, env, ctx) => Response \| Promise<Response>` | 否 | `new Response('Internal Server Error', { status: 500 })` | 处理非函数 handler 或中间件、重复调用 `next()`、JSON 序列化失败，以及 handler、中间件或 `notFound` 抛错或返回被拒绝的 Promise |

`WorkerManifestRoute` 字段：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `pattern` | `string` | 是 | Express 形式路径，如 `'/api/users/:id'` |
| `method` | `string` | 是 | 构造时转大写，与 `req.method` 比较 |
| `handler` | `unknown` | 是 | 函数或 `createHandler` 结果；构造时拆包 |
| `middlewares` | `RouteMiddleware<WorkerRouteContext>[]` | 否 | 追加的中间件链；`createHandler` 的中间件先执行 |

`WorkerRouteContext` 字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `req` | `Request` | Web Platform 请求对象 |
| `env` | `TEnv` | Worker 绑定（KV、D1、secrets） |
| `ctx` | `TCtx` | 执行上下文（`waitUntil`、`passThroughOnException`） |
| `params` | `Record<string, string>` | 已解码的路径参数，保留声明名 |
| `res` | `{ status: number; headers: Record<string, string>; body: string \| ArrayBuffer \| ReadableStream \| null }` | 响应构建器；链上没有返回值时使用 |

**返回** `{ fetch: (req: Request, env: TEnv, ctx: TCtx) => Promise<Response> }`。

**抛出** —— 默认只有 `onDuplicate` 可在构造时抛错；启用 `validateHandlers` 也会在此时拒绝无效处理器或中间件；请求期失败走 `onError`（`src/worker-manifest.ts:199`）。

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

响应处理，按以下顺序检查：

| 步骤 | 链上的结果 | 实际响应 |
|---|---|---|
| 1 | `Response` 实例 | 原样返回；不合并 `ctx.res` |
| 2 | 其他任何非 `null`、非 `undefined` 值 | JSON 正文，使用最终的 `ctx.res.status` 与 `ctx.res.headers`；未显式设置时为 `Content-Type: application/json`（忽略字段名大小写）。无法表示为 JSON 的值交给 `onError`（`src/worker-manifest.ts:177–190`） |
| 3 | `undefined` 或 `null` | `ctx.res.body`，配 `ctx.res.status` 与 `ctx.res.headers` |

</details>

</details>

## 行为

<details>
<summary>从路由发现到分发、中间件和 Workers</summary>

三个入口共享同一条路径规则，但不转换框架中间件 API。路由器只注册路由，从不判断哪些路由是公开或受保护的；认证属于应用自己的中间件。

### 入口契约

<details>
<summary>对比两种 Node 插件与 Worker 路由器</summary>

| 行为 | 动态 `autoRouter` | `staticAutoRouter` | `createWorkerRouter` |
|---|---|---|---|
| 安装 | 扫描文件、并发导入，再按排序注册。一次调用中的配置数组与其前缀属于**同一批**。 | 对传入数组排序后向宿主注册。 | 构造时解析并排序一份清单。 |
| 匹配 | 同批有交集的路径，在第一个不同位置让静态段先于参数段注册。分派由宿主负责。 | 排序规则相同；两个 Node 入口都不重排宿主上已有的路由。 | 同样的逐段优先级；静态文本区分大小写，方法名不区分大小写。空段（含尾斜杠与连续斜杠）既不影响匹配也不影响去重身份。 |
| 参数与重复 | 保留参数名。方法 + 形状相同则同一 app 上首个注册成功者胜出；跳过项通过 `onLog` 报告。 | 同左，独立安装之间也共享去重状态。斜杠与大小写匹配由宿主决定。 | 首个声明胜出，且在处理器校验之前决定。构造时报告保留与跳过两个路径；提供 `onDuplicate(kept, skipped)` 可收集或抛错。 |
| 中间件与错误 | 把 `...middlewares, handler` 传给宿主。无效导出记录日志并跳过（默认导出为 null/undefined 时是旧版静默跳过）；被忽略的文件不会被执行。 | 同样的宿主调用。无效处理器记录日志并跳过。两个 Node 入口遇到宿主拒绝注册都会单独报错，不登记成功。 | `createHandler` 中间件先于清单中间件运行。匹配到无效 handler 或中间件、以及任何未捕获的执行错误都走 `onError`（默认 500）；未命中走 `notFound`（默认 404）。 |
| 元数据 | 注册后由作者提供：`app.$routes.all[i].meta`。路由器从不解释它。 | 同左。 | 没有注册表，也没有请求期 `meta`。请用应用中间件，或在定义 handler 时通过闭包带入策略。 |

**按能力看框架兼容。** Node 20+ 上用真实 Hoa 0.4 加 `@hoajs/router` 0.3 验证请求、嵌套 `(ctx, next)` 中间件、解码后的 `ctx.req.params` 与宿主错误传播。Express 5 实测的是普通 `(req, res)` 处理器、`req.params` 和原生错误处理。库不转换 Express 的 `(req, res, next)`、Koa 路由中间件或 Fastify hooks；Koa 需要路由器，其他宿主或适配器必须自行实现其使用的注册签名。Worker 暴露 `ctx.params`，测试使用标准 Fetch API，并非所有厂商运行时。

**注册边界。** 先 `await autoRouter(options)(app)` 或 `await staticAutoRouter(options)(app)`，再提供请求服务或读取路由表。独立安装保留宿主顺序：在按注册顺序分派的宿主上，先装的 `/items/:id` 仍可能抢走后装的 `/items/featured`。需要这些路径一起排序时使用合并配置。

**CI 中的重复检查。** `auto-router-build-manifest … --fail-on-duplicate` 在写文件之前以非零状态退出，并指出两个源文件。不传该参数时，CLI 警告并保留首个发现的候选。它比较文件名与形状，不导入控制器。

</details>

### 控制器发现

<details>
<summary>遍历顺序、扩展名与跳过规则</summary>

| 方面 | 行为 | 依据 |
|---|---|---|
| 遍历 | 深度优先；同级条目按名称做字节比较排序，因此文件系统枚举顺序无法改变结果 | `src/scan-controllers.ts:70`、`src/route-order.ts:7` |
| 接受的扩展名 | `both`（运行时默认）：`.ts`（`.d.ts` 除外）加 `.js`。`.d.ts` 文件被静默跳过 | `src/scan-controllers.ts:44` |
| 前缀拼接 | `(prefix + routePath).replace(/\/+/g, '/')`，前缀重叠产生的双斜杠会被合并 | `src/scan-controllers.ts:171` |
| 符号链接 | 链接会被 `stat` 并按目标处理：指向目录的链接按目录扫描，指向文件的链接成为一个路由。断链警告后跳过 | `src/scan-controllers.ts:77`、`:80` |
| 符号链接环 | 目标已在当前递归路径上时跳过，并输出 `⚠️  Skip directory (scan failed): … symlink cycle`；两个同级别名指向同一目标会各自挂载 | `src/scan-controllers.ts:107`、`:116` |
| 不可读子目录 | 警告后跳过，树的其余部分继续扫描 | `src/scan-controllers.ts:118` |
| 根目录不可读 | 记录一次 `❌ Failed to scan directory: <绝对路径>`，插件仍然 resolve | `src/load-routes.ts:64` |
| 目录名与方法同名 | `controllers/get/` 触发 `⚠️  Warning: Directory name "get" is an HTTP method keyword, consider renaming`，仍会照常扫描 | `src/scan-controllers.ts:93` |
| 文件名或目录名非法 | 记录 `❌ Skip file: …` 或 `❌ Skip directory: …`，继续扫描 | `src/scan-controllers.ts:126`、`:99` |

</details>

### 文件系统路由规则

<details>
<summary>按文件名和目录名推导方法与路径</summary>

整条约定放在一张表里。下文的 `prefix` 为 `/api`，`dir` 为 `./controllers`。

| 规则 | 示例路径 | 匹配的 URL | 优先级 | 例外 |
|---|---|---|---|---|
| 文件名为 `{method}.ts` 时，路由是**目录路径** | `get.ts` | `GET /api` | 只决定形状 | 在根目录时路由就是前缀本身 |
| 同一条规则在子目录中 | `admin/get.ts` | `GET /api/admin` | 只决定形状 | — |
| `{method}-{name}.ts` 把 `/{name}` 追加到目录路径 | `get-users.ts` | `GET /api/users` | 只决定形状 | `get-.ts`（空名称）被接受，行为等同 `get.ts` |
| 目录嵌套逐段构成路径 | `users/[userId]/posts/get.ts` | `GET /api/users/:userId/posts` | 只决定形状 | 目录段必须是静态文本或恰好一个完整 `[param]` |
| 文件名中的 `[param]` 变成 `:param` | `get-[id].ts` | `GET /api/:id` | 参数 | 名称原样保留，只允许 `[A-Za-z0-9_]` |
| 参数与任意内容之间的 `-` 变成 `/` | `get-[userId]-posts.ts` | `GET /api/:userId/posts` | 参数 | 静态文本内部的 `-` 保持字面：`get-user-info.ts` → `/api/user-info` |
| 一个文件名中的多个参数用 `-` 交替分隔 | `get-[a]-[b]-[c].ts` | `GET /api/:a/:b/:c` | 参数 | 相邻括号缺少 `-` 会被拒绝：`get-[a][b].ts` |
| 第一个不同位置上静态段优先于参数段 | `get-users.ts` 与 `get-[id].ts` | `GET /api/users` 由前者处理 | 静态优先 | 比较从左往右逐段进行，后面的段无法推翻更早的差异 |
| 所有共享段都相同时，较短路径优先 | `get.ts` 与 `get-[id].ts` | `/api` 先于 `/api/:id` 注册 | 短路径优先 | 仅在不存在静态与参数差异时才会走到这一步 |
| 仍然并列时由方法名决定 | `delete-[id].ts` 与 `get-[id].ts` | `DELETE /api/:id` 先于 `GET /api/:id` | 方法名字母序 | 二者是不同路由；形状相同时文件顺序不起作用 |
| 其余并列保持扫描顺序 | `get-[a].ts` 与 `get-[b].ts` | `/api/:a` 与 `/api/:b` —— 形状重复 | 扫描顺序（文件名 A→Z） | 后者属于重复路由，被跳过 |
| 只接受 `{method}` 前缀与方法名本身 | `get-users.ts` | `GET /api/users` | — | `users-get.ts`、`GET-users.ts`、`index.ts` 记录错误并跳过 |
| `prefix: ''` 不带前缀注册 | `get-users.ts` | `GET /users` | 只决定形状 | 前缀 `'/'` 经斜杠合并后得到相同结果 |
| 前缀数组为每个条目各注册一次 | `get-users.ts` 配 `prefix: ['/api', '/v1']` | `GET /api/users`、`GET /v1/users` | 只决定形状 | 每个前缀在同一批次内展开为独立配置 |

**没有**针对 `_`、`__` 前缀、`index.ts` 或同目录辅助文件的内置规则。这类文件都是普通候选，除非用 `ignore` 模式排除 —— 见[忽略规则](#忽略规则)。文件名不以小写 HTTP 方法开头时会被记录错误并跳过，所以 `helpers.ts` 永远不会成为路由。

</details>

### 参数捕获

<details>
<summary>提取和解码动态路径参数</summary>

| 语法 | 示例文件 | 匹配的 URL | `ctx.params` 结果 | 边界 |
|---|---|---|---|---|
| 一个文件级参数 | `get-[id].ts` | `GET /api/:id` | Node：由宿主提供（Hoa 上为 `ctx.req.params`）；Worker：`{ id: '<已解码>' }` | 恰好一个非空段；Worker 入口中空段不匹配 |
| 参数加静态尾段 | `get-[userId]-posts.ts` | `GET /api/:userId/posts` | `{ userId }` | 尾段是字面量；缺少它则不匹配 |
| 两个参数 | `get-[userId]-[postId].ts` | `GET /api/:userId/:postId` | `{ userId, postId }` | 段数必须完全一致 |
| 目录参数 | `users/[userId]/get.ts` | `GET /api/users/:userId` | `{ userId }` | 参数必须占满整个目录段 |
| 目录参数加文件参数 | `users/[userId]/posts/get-[id].ts` | `GET /api/users/:userId/posts/:id` | `{ userId, id }` | 目录参数在前，文件参数在后 |
| 大小写 | `get-[userId].ts` | `GET /api/:userId` | 键为 `userId`，不是 `userid` | 声明的拼写原样传给 handler |
| 百分号编码 | `get-[id].ts` 请求 `GET /api/Jane%20Doe` | `GET /api/:id` | Worker：`{ id: 'Jane Doe' }` | Worker 逐值解码；编码非法时该候选不匹配并尝试下一个 |
| 参数名不同、形状相同 | `get-[id].ts` 与 `get-[user_id].ts` | 同为 `GET /api/:id` 形状 | 首个注册成功者保留自己的参数名 | 去重身份忽略参数名 —— 见[重复路由](#重复路由) |

</details>

### 可选段

<details>
<summary>何时需要分别声明两条路由</summary>

| 语法 | 示例文件 | 匹配的 URL | `ctx.params` 结果 | 边界 |
|---|---|---|---|---|
| 无 | 无 | — | — | **不支持。** 文件名语法没有可选标记（`src/parse-route.ts:14`），两个匹配器都比较完整段数（`src/route-order.ts:26`、`src/worker-manifest.ts:44`）。`get-[id?].ts` 在参数名校验处失败并被跳过（`src/parse-route.ts:23`）；目录形式 `[id?]/` 在 `src/parse-route.ts:19` 就失败。Express 风格 `'/api/users/:id?'` 可以在 `staticAutoRouter` 中声明，此时由宿主解释，本包不解释 |

要表达“可选尾段”，请声明两条路由（`get-users.ts` 与 `GET /api/users/:id`），或让参数路由容忍某个哨兵值。

</details>

### 通配符

<details>
<summary>文件名中的星号如何解释</summary>

| 语法 | 示例文件 | 匹配的 URL | `ctx.params` 结果 | 边界 |
|---|---|---|---|---|
| 无 | 无 | — | — | **不支持。** 文件名里的 `*` 不参与校验（`src/parse-route.ts:47` 在无括号时直接返回）并作为字面段透传，因此 `get-*.ts` 注册 `/api/*`；Hoa 路由器自行决定其含义，而 Worker 入口把 `*` 当作字面量与请求段比较（`src/worker-manifest.ts:58`）。splat 或 catch-all 行为必须来自宿主 |

</details>

### 路由名转换

<details>
<summary>方括号和连字符如何映射为路径段</summary>

文件名被拆成方法与路由名（`method-` 之后的部分），然后用三步有序正则转换（`src/parse-route.ts:103`）。

| 步骤 | 模式 | 替换为 | 效果 |
|---|---|---|---|
| 1 | `\[([A-Za-z0-9_]+)\]` | `:$1` | 括号 token 变成冒号参数 |
| 2 | `-:` | `/:` | 参数前的连字符变成段分隔 |
| 3 | `:([A-Za-z0-9_]+)-` | `:$1/` | 参数后的连字符变成段分隔 |

| 示例路由名 | 第 1 步后 | 第 2 步后 | 第 3 步后 | 结果 |
|---|---|---|---|---|
| `users` | `users` | `users` | `users` | `users` |
| `user-info` | `user-info` | `user-info` | `user-info` | `user-info` —— 静态连字符保留 |
| `[id]` | `:id` | `:id` | `:id` | `:id` |
| `[userId]-posts` | `:userId-posts` | `:userId-posts` | `:userId/posts` | `:userId/posts` |
| `users-[id]` | `users-:id` | `users/:id` | `users/:id` | `users/:id` |
| `[a]-[b]` | `:a-:b` | `:a/:b` | `:a/:b` | `:a/:b` |
| `[org]-settings-[key]` | `:org-settings-:key` | `:org/settings-:key` | `:org/settings/:key` | `:org/settings/:key` |

第 2 步必须先于第 3 步：`[a]-[b]` 在第 2 步就消掉了 `-:`，第 3 步已无内容可拆。`-` 只在某一侧是参数时才转换，`my-api-v2.ts` 两个连字符都保留。

</details>

### 注册顺序与优先级

<details>
<summary>多条路由都能匹配时的先后次序</summary>

同一批候选在注册之前就完成排序，因此导入完成顺序无法影响结果（`src/load-routes.ts:70`）。比较器实现见 `src/route-order.ts`。

| 比较步骤 | 规则 | 依据 |
|---|---|---|
| 1 | 从左到右逐段走查。在第一个“一侧是参数、另一侧是静态”的位置，静态路径胜出 | `src/route-order.ts:28` |
| 2 | 若该位置两边都是参数，则改为比较**下一段**，而不是参数名 | `src/route-order.ts:33` |
| 3 | 在共享的静态位置上，第一个差异决定顺序 | `src/route-order.ts:34` |
| 4 | 若所有共享段都并列，较短路径在前 | `src/route-order.ts:36` |
| 5 | 若两条路径形状完全一致，由大写方法字符串决定（`DELETE` < `GET` < `PATCH` < `POST` < `PUT`） | `src/route-order.ts:48` |
| 6 | 仍然相等时保留传入顺序 —— `autoRouter` 是扫描顺序，`staticAutoRouter` 是调用方顺序 | `src/route-order.ts:45` |

实例：左侧是 `./controllers` 中的文件，右侧是最终注册顺序：

| 文件 | 注册顺序 |
|---|---|
| `get-users.ts` | 1. `GET /api/users` |
| `get-users-[userId].ts` | 2. `GET /api/users/:userId` |
| `get-[id].ts` | 3. `GET /api/:id` |
| `get-[group]-settings.ts` | 4. `GET /api/:group/settings` |

`GET /api/users/settings` 同时匹配 2 和 4；第 2 段上的静态 `users` 胜出，因此由 2 处理，参数为 `{ userId: 'settings' }`。`GET /api/teams/settings` 只匹配 4。该优先级是注册规则而不是匹配器：按首匹配分派的宿主只有在收到已排序列表时才受益，这也是要把两个目录一起排序时必须合并配置的原因。

</details>

### 重复路由

<details>
<summary>按请求方法和路径形状判断重复</summary>

| 入口 | 身份键 | 后果 | 依据 |
|---|---|---|---|
| Node（`autoRouter`、`staticAutoRouter`） | `routeDedupeKey(method, path)` —— 方法转大写，每个 `:param` 替换为 `:`，因此 `GET /api/:id` 与 `GET /api/:userId` 同为 `GET /api/:` | 宿主接受的第一个候选被写入 `app.$registeredRoutes`；后续候选记录 `❌ Duplicate route: <KEY> — skipped`，且不会被重复导入 | `src/route-order.ts:2`、`src/route-registration.ts:23` |
| Node，注册失败 | 只有在宿主接受之后才写入键 | 宿主抛错或拒绝时该键仍空闲，同形状的下一个候选获得机会，失败本身不记录 | `src/route-registration.ts:44`、`:69` |
| Node，跨安装 | 同一个 app 上的所有插件共享 `app.$registeredRoutes` | 第二次 `autoRouter` 或 `staticAutoRouter` 调用无法注册已被占用的形状 | `src/route-registration.ts:16` |
| Worker 清单 CLI | `workerRouteKey(method, segments)` —— 方法转大写，所有冒号开头的段替换为 `:`，空段丢弃 | 警告 `⚠️  Duplicate route skipped: <KEY> (first <file>, duplicate <file>)` 并保留排序后的首个候选；`--fail-on-duplicate` 在写文件前把警告变成错误 | `src/route-order.ts:22`、`src/build-worker-manifest.ts:69` |
| `createWorkerRouter` | 清单上使用同一个 `workerRouteKey` | 保留首个声明，调用 `onDuplicate(kept, skipped)` 或警告；`method` 与形状决定身份，因此 `/api/:id` 与 `/api/:slug` 冲突 | `src/worker-manifest.ts:74` |

参数名不参与身份判断：`get-[id].ts` 与 `get-[user_id].ts` 匹配相同 URL，只保留首个注册成功的处理器（`post-[id].ts` 方法不同，可以并存）。

</details>

### 导出形式与严格模式

<details>
<summary>可接受的默认导出、警告与拒绝条件</summary>

| 导出形式 | 示例 | `strict: true`（默认） | `strict: false` |
|---|---|---|---|
| 普通函数 | `export default async (ctx) => { … }` | 接受 | 接受 |
| `createHandler` 结果 | `export default createHandler(fn, meta, middlewares)` | 接受 | 接受 |
| 带 `handler` 函数的普通对象 | `export default { handler: fn, meta }` | **拒绝** —— `In strict mode, only functions or createHandler results are allowed` | 接受但警告 |

两种模式下都适用的额外规则：

| 规则 | 消息 | 依据 |
|---|---|---|
| 只允许默认导出 | `File can only have default export, named exports are not allowed: <names>` | `src/load-routes.ts:32` |
| 值为假的非空默认导出是错误 | `Default export is a falsy non-null value (0), expected a function or createHandler result` | `src/load-routes.ts:24` |
| `null` 或 `undefined` 默认导出被静默跳过（旧行为） | 无消息 | `src/load-routes.ts:22` |
| 对象缺少函数型 `handler` 是错误 | `Exported object must contain handler function` | `src/load-routes.ts:38` |
| 其他类型是错误 | `Unsupported export type: number` | `src/load-routes.ts:43` |

```ts
// 严格模式（默认）：拒绝普通对象
await autoRouter({ dir: './controllers', strict: true })(app)

// 非严格模式：接受，每个文件警告一次
await autoRouter({ dir: './controllers', strict: false })(app)
```

</details>

### 路由注册表

<details>
<summary>查看注册结果并复用元数据</summary>

`app.$routes` 在首次注册时创建（`src/route-registration.ts:15`）：

```ts
app.$routes.all   // RouteInfo[] —— 所有被接受的路由，按注册顺序
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `method` | `string` | 大写 HTTP 方法 |
| `path` | `string` | 注册路径，与传给宿主的完全一致 |
| `meta` | 对象或 `undefined` | 传给 `createHandler` 的 `meta`，原样保留 |

注册表只记录已注册了什么，不含任何访问决策，因此认证应绑定在中间件匹配到的路由上，而不是靠读注册表判断。

#### OpenAPI / Swagger

<details>
<summary>根据已注册路由生成接口描述</summary>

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

本文件早前的版本写作 `route.path.replace(/:/g, '{').replace(/\{([^}]+)\}/g, '{$1}')`，会把 `/api/:id` 变成 `/api/{id` —— 花括号未闭合。上面这条单正则才是可用写法。

</details>

#### Postman Collection

<details>
<summary>将注册表转换为请求集合</summary>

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

#### Tags 与分组

<details>
<summary>按元数据归类接口</summary>

```ts
export default createHandler(
  async (ctx) => { ctx.res.body = { users: [] } },
  { description: 'List all users', tags: ['Users', 'CRUD'] },
)
```

</details>

</details>

### 忽略规则

<details>
<summary>校验前按规则跳过文件或目录</summary>

`ignore` 通过把条目的 **basename** 与正则匹配来跳过文件与目录，且发生在任何名称校验之前（`src/scan-controllers.ts:90`）。

```ts
await autoRouter({
  dir: './controllers',
  ignore: [
    '^__',                                   // 简写：文件和目录
    { pattern: '^_internal', type: 'dir' },  // 仅目录
    { pattern: '-draft', type: 'file' },     // 仅文件
  ],
})(app)
```

| 模式形式 | 类型 | 生效对象 | 说明 |
|---|---|---|---|
| `'^__'` | `string` | 两者 | 用 `new RegExp(pattern)` 编译；非法源在工厂调用时抛错 |
| `/^__/` | `RegExp` | 两者 | 原样使用；`/g`、`/y` 标志在每次测试前重置，结果不会交替 |
| `{ pattern, type }` | `IgnorePatternEntry` | `'file'`、`'dir'` 或 `'both'` | `type` 默认 `'both'`；其他取值抛错 |

```text
controllers/
  get-users.ts        → GET /api/users
  __helpers.ts        → 被忽略（匹配 ^__）
  __internal/
    get-secret.ts     → 被忽略 —— 目录匹配 ^__，整棵子树跳过
  users/
    __draft/
      post-draft.ts   → 被忽略 —— 任意层级的 __ 目录都跳过
```

| 特性 | 行为 | 依据 |
|---|---|---|
| 匹配目标 | 条目 basename —— 对文件是含方法前缀与扩展名的完整名称，因此 `-draft` 能匹配 `get-draft.ts`，而 `^draft` 不能 | `src/ignore.ts:85` |
| 作用范围 | `type` 决定模式作用于文件、目录还是两者；命中的目录整体跳过，不再递归 | `src/scan-controllers.ts:90` |
| 时机 | 在校验与导入之前，因此被忽略的文件既不会产生“Skip file”错误，也永远不会被执行 | `src/scan-controllers.ts:90` |
| 编译 | 每份配置编译一次，供该配置展开的所有前缀共享 | `src/auto-router.ts:71` |
| CLI | `--ignore <regex>` 可重复，始终对文件和目录生效；无法表达 `type` 不是 `'both'` 的结构化条目，所以重新生成的提示只保留普通条目 | `src/build-worker-manifest.ts:35`、`:124` |

非法输入在创建插件时抛出，而不是在扫描时：

```ts
autoRouter({ dir: './controllers', ignore: ['['] })
// Error: Invalid ignore pattern at index 0 ("["): Unterminated character class

autoRouter({ dir: './controllers', ignore: [{ pattern: '^__', type: 'folder' }] })
// Error: Invalid ignore type at index 0 ("folder") —— expected "file", "dir" or "both"
```

</details>

### 日志

<details>
<summary>把注册日志交给自定义回调</summary>

| 级别 | 默认接收器 | 消息示例 |
|---|---|---|
| `info` | `console.log` | `🔄 Scanning controller directory: ./controllers`、`✅ GET /api/users`、`📋 Registered routes:`、`   Total: 3` |
| `warn` | `console.warn` | `⚠️  No routes registered!`、`⚠️  Warning: Directory name "get" is an HTTP method keyword, consider renaming` |
| `error` | `console.error` | `❌ Skip file: <path>`、`❌ Duplicate route: GET /api/: — skipped`、`❌ Failed to load route: <path>` |

| 配置 | 效果 | 依据 |
|---|---|---|
| `logging: true`（默认） | 三个级别都输出到控制台 | `src/route-registration.ts:19` |
| `logging: false` | 完全抑制控制台输出 | 同上 |
| `onLog: (level, message) => void` | 该回调替代控制台接收器，无论是否设置 `logging` | 同上 |
| `logging: false` 加 `onLog` | 只运行你的回调 —— 安静运行同时捕获错误的方式 | 同上 |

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

### 验证规则

<details>
<summary>合法命名、无效导出与例外情况</summary>

下列规则在扫描时逐条检查。违反规则会记录日志并跳过该条目，扫描继续（`src/scan-controllers.ts:127`）。

| 规则 | 有效示例 | 无效示例 |
|---|---|---|
| 文件名以小写 HTTP 方法开头 | `get-users.ts` | `users-get.ts`、`GET-users.ts` |
| 参数使用方括号 | `[userId]` | 文档语法之外的 `:userId` —— 见下方例外表 |
| 不允许空括号 | `[id]` | `[]` |
| 参数名是 ASCII 词字符 | `[user_id]` | `[user-id]`、`[v1.2]`、`[用户名]` |
| 参数与静态文本用 `-` 交替分隔 | `[a]-[b]` | `[a][b]` |
| 路由名不以 `-` 开头或结尾 | `users-[id]` | `get-users-.ts`、`get--users.ts` |
| 目录参数占满整个段 | `[userId]/` | `users[id]/`、`[a][b]/` |
| 只允许默认导出 | `export default async …` | `export const foo = 1` 与默认导出并存 |
| 导出是函数或 `createHandler` 结果 | `async (ctx) => {}` | `export default 42` |
| 目录名不是 HTTP 方法 | `controllers/users/` | `controllers/get/` —— 仅警告，仍会扫描 |
| 无重复的方法加形状 | — | 两个文件都映射到 `GET /api/users` |
| `.d.ts` 文件永不成为路由 | — | `types.d.ts` 无消息跳过 |
| 非方法文件永不成为路由 | `get-users.ts` | `helpers.ts` 作为非法文件名跳过 |

已核对 `src/` 的已知例外：

| 输入 | 结果 | 依据 |
|---|---|---|
| `get-.ts` | 被接受；行为与 `get.ts` 完全一致（空路由名跳过校验） | `src/validation.ts:53`、`src/scan-controllers.ts:133` |
| `get-:id.ts` | 被接受；`:` 不参与校验，路径为 `/api/:id` —— 随后宿主会把它当参数处理。需要文件系统允许名称含 `:`；Windows 上无法创建该文件 | `src/parse-route.ts:47` |
| `get-*.ts` | 被接受；`*` 成为字面段 `/api/*`。需要文件系统允许名称含 `*`；Windows 上无法创建该文件 | 同上 |
| 目录中的 `index.js` | 作为非法文件名跳过；没有目录索引规则 | `src/validation.ts:49` |
| 默认导出为 null/undefined 的文件 | 静默跳过，无错误 | `src/load-routes.ts:22` |

</details>

### 认证由应用中间件执行

<details>
<summary>在宿主框架或单条路由上控制访问</summary>

路由器只注册路由。它没有认证模型：没有全局默认、没有批量模式覆盖，注册结果里也没有认证字段。

| 推论 | 细节 |
|---|---|
| `meta` 是惰性数据 | 传给 `createHandler` 的内容原样落到 `app.$routes.all[i].meta` —— 描述、标签、角色、审计标记皆可。缺省或空 `meta` 只表示作者没有声明 |
| 约束由你执行 | 用应用中间件守住路由：全局用 `app.use(...)`（在 `await autoRouter(...)(app)` 之前安装），单条路由用 `createHandler` 的第三参数 |

#### 全局守卫

<details>
<summary>在路由处理函数之前检查访问权限</summary>

Hoa（以及 Koa 类宿主）按注册顺序执行中间件，而每条路由本身就是一个中间件，因此在 `autoRouter()` 之前安装的守卫最先运行：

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

#### 单路由守卫

<details>
<summary>通过 createHandler 挂载中间件</summary>

`createHandler(fn, meta, middlewares)` 会把 `middlewares` 原样传给 `app[method](path, ...middlewares, handler)`，因此只有该路由带着守卫：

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

#### 怎么决定哪些路由被守住

<details>
<summary>按路径和请求上下文选择策略</summary>

中间件看到的是具体请求，不是扫描到的文件。可以按 `ctx.req.routePath`（宿主路由设置的）、路径前缀、或挂载的目录来判断。签名不同的宿主（Express、Fastify）同样用 `app[method](path, ...middlewares, handler)` 挂载自己的中间件。

</details>

#### 从路由级分类迁移

<details>
<summary>用应用层策略替代已移除的认证选项</summary>

0.4.0 移除了路由器的全部认证选项与认证字段；[CHANGELOG](./CHANGELOG.md) 列出了具体 API 与迁移步骤。简而言之：把策略搬进中间件，然后改用 `app.$routes.all` 读取路由表，不再有公开与受保护分组。路由的排序与注册行为与之前完全一致。

| 0.4.0 移除的内容 | 替代方式 |
|---|---|
| `defaultRequiresAuth`、`forcePublic`、`forceProtected` | 注册前用 `app.use(...)` 安装守卫，或把中间件传给 `createHandler` |
| `meta.requiresAuth` 与 `Pick<RouteMeta, 'requiresAuth'>` 类型 | 声明你自己的字段，如 `{ access: 'member' }`，从注册表读取 |
| `app.$routes.publicRoutes` 与 `protectedRoutes` | 按自己的元数据过滤 `app.$routes.all` |

0.4.1 起，配置里若仍传已删除的认证选项会在启动时直接抛错，而不是静默忽略，所以丢掉的守卫不会看起来仍在生效。元数据里仍写 `requiresAuth` 时每个进程警告一次，值作为普通数据保留（`src/removed-auth.ts`）。

</details>

</details>

### Handler 内的参数与请求体校验

<details>
<summary>检查输入并返回明确的错误</summary>

本包不校验请求数据。每个路径参数都是字符串，请求体是宿主解析出的内容。

| 输入 | 来源 | 建议 |
|---|---|---|
| 路径参数 | 宿主（Hoa 上为 `ctx.req.params`）或 Worker 上的 `ctx.params` | 在 handler 内检查存在性与取值范围 |
| 请求体 | 宿主解析结果，如 `ctx.req.body` | 使用前校验结构，或安装校验中间件 |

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
// handler 内用 zod 校验请求体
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
// 用路由级中间件校验（@hoajs/zod），在 handler 之前执行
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

### 类型安全

<details>
<summary>声明处理函数上下文与元数据类型</summary>

`createHandler<TCtx, TRes, TMeta>` 有三个可选泛型：上下文、响应对象（单参数 handler 保持 `void`）与元数据类型。

| 泛型 | 默认值 | 作用 |
|---|---|---|
| `TCtx` | `any` | handler 第一个参数的类型 |
| `TRes` | `void` | 不是 `void` 时，handler 形态变为 `(req, res)` 而不是 `(ctx)` |
| `TMeta` | `RouteMeta` | 元数据类型；推断保留自定义字段，`AppLike<Meta>`、`AppRoutesRegistry<Meta>`、`RouteInfo<Meta>` 在读取时保留这些类型，且不要求索引签名 |

```ts
// 单 context handler（Hoa）
type MyContext = { body: unknown; params: Record<string, string> }

export default createHandler<MyContext>(
  async (ctx) => { ctx.body = { success: true } },
  { description: 'Hoa context handler' },
)
```

```ts
// 双参数 handler（Express）
import type { Request, Response } from 'express'

export default createHandler<Request, Response>(
  async (req, res) => { res.json({ success: true }) },
  { description: 'Express handler' },
)
```

```ts
// 自定义元数据字段会保留到 app.$routes.all[i].meta
export default createHandler(
  async (ctx) => { ctx.res.body = { ok: true } },
  { description: 'Get user profile', rateLimit: 100, roles: ['admin', 'user'] },
)
```

`RouteHandler<TCtx, TRes>` 是条件类型：`TRes` 为 `void` 时是 `(ctx) => any`，否则是 `(req, res) => any`。

</details>

### 无文件系统访问的运行时

<details>
<summary>选择宿主注册或 Fetch 分发</summary>

`autoRouter` 需要 `fs` 与动态 `import()`，边缘运行时和部分打包构建不提供这些能力。两个入口覆盖该场景。

#### staticAutoRouter

<details>
<summary>显式导入处理函数并配置路径</summary>

自行导入 handler，并把路由声明为数据；任意打包工具都能跟进。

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

它保留 `logging` 与 `onLog`；路由校验、重复检测与注册表填充与 `autoRouter` 行为一致。路径必须写成 Express 形式 —— 带方括号的 `'/api/[id]'` 会被拒绝并提示 `use Express-style :param`（`src/static-router.ts:56`）。

</details>

#### 为什么 Workers 不用 staticAutoRouter

<details>
<summary>对比框架回调和 Fetch 入口</summary>

`staticAutoRouter` 面向通过 `app.get(path, handler)` 注册的框架中间件宿主。Workers 暴露的是 Web Platform 标准的 `fetch(request, env, ctx)` —— 没有中间件栈，也没有 `app` 对象。`createWorkerRouter` 匹配该签名。

</details>

</details>

### 构建时清单 CLI

<details>
<summary>生成器参数、默认值与输出</summary>

签名：`auto-router-build-manifest <controllersDir> <outputFile> [options]`。Worker 清单的构建时生成器（`bin`：`auto-router-build-manifest`，实现见 `src/build-worker-manifest.ts`）。

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `<controllersDir>` | `string`（位置参数） | 是 | — | 要扫描的目录，使用与运行时插件相同的扫描器 |
| `<outputFile>` | `string`（位置参数） | 是 | — | 清单路径；父目录会自动创建 |
| `--prefix` | `string` | 否 | `'/api'` | 前置到每个路径。使用 `--prefix ''` 时，顶层的 `get.ts` 映射为 `/`（`src/scan-controllers.ts:171`） |
| `--ext` | `string` | 否 | `'ts'` | 接受的文件扩展名；见下方扩展名表 |
| `--ignore` | `string` | 否 | — | 可重复的 basename 正则，始终对文件和目录生效 |
| `--fail-on-duplicate` | 开关 | 否 | 关闭 | 两个文件共享同一方法与路径形状时，在写文件之前抛错 |

| `--ext` 取值 | 接受的文件 | 依据 |
|---|---|---|
| `ts`（默认） | `*.ts`，`*.d.ts` 除外 | `src/scan-controllers.ts:44` |
| `js` | `*.js` | 同上 |
| 其他非空后缀 | `*.<该值>`，`*.d.ts` 除外。例如 `--ext route.mjs` 将 `get-users.route.mjs` 映射到 `/api/users` | `src/validation.ts:24–25` |
| `both` | `*.ts`（`*.d.ts` 除外）加 `*.js` —— 运行时插件的默认值，不是 CLI 的默认值 | `src/scan-controllers.ts:45`、`src/scan-controllers.ts:157` |

**返回** —— 写入一个 TypeScript 文件，并打印 `✅ Generated: <绝对路径>`。

**抛出**：位置参数必须恰好两个。缺少选项值或出现未知选项时不会写入文件。扫描失败和严格模式下的重复路由会打印 `❌ Error: …`；所有失败均以状态 1 退出（`src/build-worker-manifest.ts:115–135`、`:153–162`）。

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

条目按与运行时相同的排序顺序输出，导入别名是文件路径中所有非字母数字字符替换成 `_` 的结果，导入语句不写扩展名，交给打包工具解析。

</details>

### Cloudflare Workers

<details>
<summary>从构建时导入到部署 Fetch 处理函数</summary>

Cloudflare Workers 使用 `fetch(request, env, ctx)` 签名而不是框架中间件，因此路由列表在构建时生成，由 `createWorkerRouter` 消费。

#### 步骤 1：构建时生成清单

<details>
<summary>将控制器目录转换成可导入模块</summary>

```bash
npx auto-router-build-manifest ./controllers ./worker-routes.ts --prefix /api
```

它用与 Node 插件相同的扫描器扫描目录，并写出导入语句与路由条目；选项与退出码见 [CLI 契约](#构建时清单-cli)。

</details>

#### 步骤 2：在 Worker 中使用 createWorkerRouter

<details>
<summary>让 fetch 使用生成的路由清单</summary>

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

#### Handler 签名

<details>
<summary>读取请求上下文并返回响应</summary>

Worker handler 接收单个 `WorkerRouteContext`，不是 `(req, res)`：

```ts
import type { WorkerRouteContext } from '@chaeco/auto-router/worker-manifest'

export default async (ctx: WorkerRouteContext<Env>) => {
  const { id } = ctx.params
  return { id, user: await fetchUser(id) }        // 普通对象 → JSON 响应
}

export default async (ctx: WorkerRouteContext<Env>) => {
  const language = ctx.req.headers.get('Accept-Language')
  return new Response(JSON.stringify({ language }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}
```

**中间件返回值。** 每层最多调用一次 `next()`，必须 `await` 或 `return` 它；第二次调用会拒绝且不重复执行下游。不调用会短路整条链。仅 `await` 而不 `return` 会透传下游结果，显式返回值优先（包括 `false` 或 `0`）。`Response` 原样使用，不与 `ctx.res` 合并。其他非空值使用最终状态与响应头，正文为 JSON。显式 `null`，或整条链没有产生值，则使用最终的 `ctx.res`（含正文）。

</details>

#### Workers 中的权限

<details>
<summary>在请求处理链中执行访问检查</summary>

`createWorkerRouter` 没有认证模型。handler 直接拿到含 secrets、KV、D1 的 `env`，访问控制属于应用代码 —— handler 内部或包装函数中：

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

#### 性能特征

<details>
<summary>初始化和单次请求的开销</summary>

匹配对排序后的清单做线性扫描，首个匹配不会遍历剩余声明。[可复现的实测基线](./docs/benchmarks.md)覆盖 Node 扫描与注册，以及 Worker 的首次、末次与未命中分派及其测试条件；路由数量本身不是延迟预算。

</details>

#### 部署示例

<details>
<summary>使用 Wrangler 构建和部署</summary>

```text
my-worker/
├── src/
│   ├── index.ts              # Worker 入口
│   ├── worker-routes.ts      # 生成的清单（提交或忽略）
│   └── controllers/
│       ├── get-users.ts
│       ├── get-[id].ts
│       └── post-login.ts
├── wrangler.toml
├── package.json
└── tsconfig.json
```

`wrangler.toml`：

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
npm run build:routes   # 1. 重新生成清单
npm run dev            # 2. 在本地 http://localhost:8787 测试
npm run deploy         # 3. 发布
```

文件变更时自动重新生成，添加 watcher：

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

### 配置形式与批次

<details>
<summary>多个目录何时能一起排序</summary>

| 形式 | 调用 | 批次语义 |
|---|---|---|
| 单配置 | `autoRouter({ dir, prefix })` | 一个批次：该目录的所有路由一起排序 |
| 前缀数组 | `autoRouter({ dir, prefix: ['/api', '/v1'] })` | 一个批次。每个前缀展开为独立配置，`ignore` 模式只编译一次供它们共享 |
| 合并数组 | `autoRouter([cfgA, cfgB])` | 跨所有条目与所有前缀的一个批次 —— 这是把两个目录一起排序的方式 |
| 多次调用 | `autoRouter(cfgA)(app)` 后 `autoRouter(cfgB)(app)` | 两个批次；宿主保留自身顺序，因此 A 批次的路由可能遮蔽 B 批次中的路由 |
| 数组条目缺少 `dir` | `autoRouter([{ prefix: '/internal' }])` | 与单配置一样回退到 `'./controllers'` |
| 前缀 `''` | `autoRouter({ dir, prefix: '' })` | 路由不带前缀注册 |

展开后的每份配置在字段缺省时取 `dir: './controllers'`、`prefix: '/api'`、`strict: true`、`logging: true`（`src/auto-router.ts:77`）。长度大于 1 的前缀在展开前会去掉一个结尾斜杠（`src/auto-router.ts:76`）。

</details>

### 最佳实践

<details>
<summary>组织控制器的实用建议</summary>

| 推荐 | 而不是 |
|---|---|
| 用目录嵌套表达资源层级：`users/[userId]/posts/get.ts` | `get-users-[userId]-posts.ts` |
| 用 `[dirName]` 动态目录承载父资源参数 | 把每个参数都塞进文件名的长文件 |
| 路由需要元数据或自己的中间件时用 `createHandler` | 在文件里临时包一层处理器 |
| 把访问规则放进中间件 —— 默认用 `app.use()`，单条路由用 `createHandler` 第三参数 | 在请求期读取 `app.$routes.all` 判断访问 |
| handler 保持轻薄，业务逻辑交给 service 层 | 在路由文件中写业务逻辑 |
| 保持 `strict: true`（默认）并在同一目录只用一种导出风格 | 混用风格，非严格模式只是容忍它 |

| 避免 | 原因 |
|---|---|
| 把深层资源树压平成超长文件名 | 超过三个连字符后名称不再可读，应改用目录 |
| 在配置的 `dir` 之外创建控制器文件 | 它们永远不会被扫描 |
| 控制器移动后忘记更新中间件路径规则 | 中间件匹配具体请求路径，不是文件 |
| 手改 `dist/` 或 `worker-routes.ts` | `dist/` 来自 `npm run build`，清单来自 CLI |

</details>

</details>

## 错误

<details>
<summary>按报错查找原因和处理办法</summary>

以下消息全部取自 `src/`。扫描期问题记录日志并跳过该条目；配置问题在创建插件时抛出。

| 报错 / 消息 | 触发条件 | 处理方式 |
|---|---|---|
| `Auto-router plugin requires an application instance` | 调用 `autoRouter(options)()` 时没有传 app —— `src/auto-router.ts:90` | 调用插件时抛出 |
| `Static auto-router plugin requires an application instance` | 调用 `staticAutoRouter(options)()` 时没有传 app —— `src/static-router.ts:39` | 调用插件时抛出 |
| `autoRouter() options: "defaultRequiresAuth" was removed in 0.4.0. …` | 配置中仍传 `defaultRequiresAuth`、`forcePublic` 或 `forceProtected`；合并配置时标签为 `config[i]` —— `src/removed-auth.ts:32` | 调用工厂时抛出 |
| `Invalid ignore entry at index 0: expected a string, RegExp, or { pattern, type } object` | `ignore` 条目是 `null`、数字或其他非对象 —— `src/ignore.ts:52` | 调用工厂时抛出 |
| `Invalid ignore entry at index 0: "pattern" must be a string or RegExp` | 条目对象的 `pattern` 类型非法 —— `src/ignore.ts:61` | 调用工厂时抛出 |
| `Invalid ignore type at index 0: "folder" — expected "file", "dir" or "both"` | `type` 超出联合类型 —— `src/ignore.ts:64` | 调用工厂时抛出 |
| `Invalid ignore pattern at index 0 ("["): Unterminated character class` | 字符串模式不是合法正则 —— `src/ignore.ts:70` | 调用工厂时抛出 |
| `File name must be a valid HTTP method or start with method- (get\|post\|put\|delete\|patch\|head\|options)` | 文件名不以已知方法开头，如 `users-get.ts`、`helpers.ts` —— `src/validation.ts:49` | 记录 `❌ Skip file: <path>`，文件跳过 |
| `File name uses "GET" — HTTP method prefix must be lowercase, e.g. "get-…"` | 方法前缀大小写错误，如 `GET-users.ts` —— `src/validation.ts:44` | 记录 `❌ Skip file: <path>`，文件跳过 |
| `Empty parameters not allowed [], use [id] instead of []` | `get-[].ts` —— `src/parse-route.ts:36` | 记录 `❌ Skip file: <path>`，文件跳过 |
| `Invalid route name "users-": must not start or end with "-" — use [id] for a dynamic segment` | `get-users-.ts`、`get--users.ts` —— `src/parse-route.ts:42` | 记录 `❌ Skip file: <path>`，文件跳过 |
| `Invalid parameter syntax in "a][b": params ([id]) and static text must alternate, joined by "-"` | `get-[a][b].ts`、`get-[id.ts` —— `src/parse-route.ts:52` | 记录 `❌ Skip file: <path>`，文件跳过 |
| `Invalid parameter name "user-id" in "user-id": only ASCII letters, digits and underscore allowed` | `get-[user-id].ts`、`get-[v1.2].ts`、`get-[用户名].ts` —— `src/parse-route.ts:59` | 记录 `❌ Skip file: <path>`，文件跳过 |
| `Invalid parameter name "id" in directory "users[id]": only ASCII letters, digits and underscore allowed` | 目录中括号只覆盖一部分，且名称非法或非 ASCII —— `src/parse-route.ts:78` | 记录 `❌ Skip directory: <path>`，子树跳过 |
| `Invalid parameter syntax in directory "[a b]": a parameter must be a single [id] segment without spaces` | 目录参数含空格，或为 `[]` —— `src/parse-route.ts:87` | 记录 `❌ Skip directory: <path>`，子树跳过 |
| `Invalid parameter syntax in directory "users[id]": a parameter must be a single [id] segment` | 目录混合静态文本与括号，或含两个 token —— `src/parse-route.ts:91` | 记录 `❌ Skip directory: <path>`，子树跳过 |
| `In strict mode, only functions or createHandler results are allowed (got object)` | `strict: true` 且默认导出是普通对象 —— `src/load-routes.ts:27` | 记录 `❌ Failed to load route: <path>`，路由跳过 |
| `File can only have default export, named exports are not allowed: foo, bar` | 控制器同时导出具名绑定 —— `src/load-routes.ts:32` | 记录 `❌ Failed to load route: <path>`，路由跳过 |
| `Default export is a falsy non-null value (0), expected a function or createHandler result` | `export default 0`、`export default ''`、`export default false` —— `src/load-routes.ts:24` | 记录 `❌ Failed to load route: <path>`，路由跳过 |
| `Exported object must contain handler function` | 非严格模式下 `export default { meta }` —— `src/load-routes.ts:38` | 记录 `❌ Failed to load route: <path>`，路由跳过 |
| `Unsupported export type: number` | 其他默认导出类型，如 `export default 42` —— `src/load-routes.ts:43` | 记录 `❌ Failed to load route: <path>`，路由跳过 |
| `❌ Failed to load route: <path>` 后跟 `   ❌ <原因>` | 导入或读取失败，包括模块求值时抛错 —— `src/load-routes.ts:91` | 两行都记录，路由跳过 |
| `❌ Failed to scan directory: <绝对路径>` | `dir` 不存在或不可读 —— `src/load-routes.ts:65` | 记录日志，插件仍 resolve |
| `❌ Duplicate route: GET /api/: — skipped` | 第二个文件映射到相同方法与形状 —— `src/route-registration.ts:26` | 记录日志并跳过该候选，先前注册保留 |
| `❌ Framework rejected GET /api/:id (<file>): <message>` | 宿主的注册调用抛错或拒绝 —— `src/route-registration.ts:65` | 记录日志，不登记成功，因此同形状的后续候选仍可注册 |
| `Handler for GET /api/users is not a function (got object)` | Worker 清单条目的 handler 不可调用 —— `src/worker-manifest.ts:143` | 在 `fetch` 内抛出，转交 `onError`，默认 500 |
| `Middleware for GET /api/users is not a function (got string)` | Worker 中间件条目不可调用 —— `src/worker-manifest.ts:149` | 转交 `onError` |
| `next() called multiple times` | Worker 中间件调用了两次 `next()` —— `src/worker-manifest.ts:164` | 转交 `onError` |
| `Failed to serialize response as JSON: Converting circular structure to JSON` | Worker handler 返回 `JSON.stringify` 无法处理的值 —— `src/worker-manifest.ts:183` | 转交 `onError` |
| `Usage: auto-router-build-manifest <controllersDir> <outputFile> [--prefix /api] [--ext ts] [--ignore <regex>]... [--fail-on-duplicate]` | 位置参数并非两个 —— `src/build-worker-manifest.ts:134` | 打印后以状态 1 退出 |
| `Error: unknown option --…` | 未知长选项（`src/build-worker-manifest.ts:126`） | 检查拼写；状态 1 退出，不写文件 |
| `Error: --ext requires a value` | 扩展名或前缀缺少取值（`src/build-worker-manifest.ts:119`） | 为对应选项补充值 |
| `Error: --ignore requires a regex pattern` | `--ignore` 没有取值 —— `src/build-worker-manifest.ts:119` | 打印后以状态 1 退出 |
| `Duplicate route: GET /api/: (first <file>, duplicate <file>)` | 带 `--fail-on-duplicate` 且两个文件共享方法与形状 —— `src/build-worker-manifest.ts:71` | 打印 `❌ Error: …`，状态 1，不写文件 |
| `Failed to scan directory: <message>` | CLI 无法读取 `<controllersDir>` —— `src/build-worker-manifest.ts:58` | 打印 `❌ Error: …`，状态 1 |

有两种失败按设计不阻塞：目录名与 HTTP 方法同名只警告，`meta.requiresAuth` 每个进程只警告一次（`src/removed-auth.ts:44`）。

</details>

## 兼容性

<details>
<summary>运行时版本、宿主框架和适配范围</summary>

| 项目 | 取值 | 说明 |
|---|---|---|
| Node.js | `>=18.0.0`；CI 在 18、20 与 Windows（20）上运行测试 | `package.json` → `engines`、`.github/workflows/ci.yml` |
| 模块格式 | 仅 ESM。`import` 可用；`require('@chaeco/auto-router')` 不可用，因为 `exports` 没有 `require` 条件 | `package.json` → `exports` |
| 运行时依赖 | 无。Node 打进包的 `fs`、`path`、`url` 为外部依赖；Worker 包只用 Fetch 全局对象 | `package.json`、`rollup.config.mjs` |
| TypeScript | 类型声明随 `dist/` 发布；`strict` 与 `@ts-expect-error` 用例由打包消费测试覆盖 | `npm run typecheck`、`npm run test:package` |
| 实测宿主 | Node 20+ 上的 Hoa 0.4 加 `@hoajs/router` 0.3；Express 5 的普通 `(req, res)` 处理器 | `src/__tests__/entry-contract.test.ts`、`src/__tests__/express-host.test.ts` |
| 宿主要求 | 具有 `app[method](path, ...middlewares, handler)` 的对象；插件会写入 `app.$routes` 与 `app.$registeredRoutes` | `src/route-registration.ts:52`、`src/handler.ts:62` |
| 不做转换 | Express 的 `(req, res, next)`、Koa 路由中间件、Fastify hooks；Koa 需要自带路由器 | `src/__tests__/express-host.test.ts` |
| Workers 运行时 | 任意暴露 `Request`、`Response`、`URL` 与 `fetch(req, env, ctx)` 处理器形态的运行时；`@cloudflare/workers-types` 可选，仅由使用方引入 | `src/worker-manifest.ts:4` |
| Worker 限制 | 无文件系统、运行时不再扫描、没有请求期注册表、没有 `ctx.meta`、不支持可选段与通配符 | 见[行为](#行为) |
| 打包工具 | `staticAutoRouter` 与生成的清单都是普通导入，可与 esbuild、webpack、rollup/rolldown 配合 | `example/README.md` |
| 不在范围内 | 路由级缓存、链路追踪、请求体解析、参数校验、认证分类 | CHANGELOG 0.4.0 |

</details>

## 文档

<details>
<summary>参考文档、示例、基准和项目链接</summary>

| 文件 | 内容 |
|---|---|
| [README.md](README.md) | 英文主文档 —— 安装、快速开始、公开 API、行为规则、错误消息与两个入口的兼容性。 |
| [README-zh.md](README-zh.md) | 本文件，中文版 README；标题、代码块与表格与英文版一一对应。 |
| [CHANGELOG.md](CHANGELOG.md) | 版本历史；0.4.0 记录了被移除的认证选项与迁移方式。 |
| [AGENTS.md](AGENTS.md) | 代码、公开契约、产物和测试的维护规则。 |
| [llms.txt](llms.txt) | 机器可读摘要：关键事实、最小示例、每个公开导出一行、硬性约束。 |
| [llms-full.txt](llms-full.txt) | 由 `npm run docs:llms` 把 `llms.txt`、本 README 与 `docs/benchmarks.md` 拼接生成。 |
| [docs/benchmarks.md](docs/benchmarks.md) | 路由基线：10、100、1000 条路由下 Node 发现与 Worker 分派的复现条件。 |
| [example/README.md](example/README.md) | 可运行的 Hoa 与 Worker 示例：目录结构、控制器与生成的清单。 |
| [在线文档](https://chaeco.github.io/auto-router/docs.html) | 由 `docs/index.html` 发布的 HTML 文档；`npm run build:docs` 注入版本徽章。 |
| [官网](https://chaeco.github.io/auto-router/) | 由 `website/index.html` 发布的项目主页。 |

</details>

## 许可证

<details>
<summary>MIT 条款及许可证文件</summary>

MIT —— 详见 [LICENSE](./LICENSE)。

</details>
