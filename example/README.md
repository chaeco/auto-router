# Hoa Auto Router Example

本示例使用工作区内的 `@chaeco/auto-router` 0.5.0，不从 npm 下载路由器。Node 示例使用 Hoa 0.4 + `@hoajs/router`（Node 20+）；Worker 示例使用独立的 Fetch 控制器。安装包的消费冒烟会编译并请求同一个 Worker 控制器。

[安装与运行](#安装与运行) · [API 端点](#api-端点) · [命名规则](#控制器文件命名规则) · [特性演示](#特性演示)

<details>
<summary><strong>示例架构图 · Hoa 应用与独立的 Fetch 控制器</strong></summary>

```mermaid
flowchart TB
  NodeFiles["controllers/"] --> Auto["autoRouter 注册到 Hoa"]
  Auto --> App["Hoa 路由：/api"]
  Check["check.mjs"] -->|app.fetch| Guard["应用守卫"]
  Guard -->|拒绝| Denied["401"]
  Guard -->|通过| App
  App --> Data["路由中间件和处理函数"]
  WorkerFiles["worker-controllers/"] --> CLI["npm run manifest"]
  CLI --> Manifest["worker-routes.ts"]
  Manifest --> Fetch["createWorkerRouter 处理 Fetch 请求"]
```

**Hoa 示例**在应用层检查会话。`check.mjs` 直接调用编译后的应用，分别验证公开列表和受保护的设置、管理接口（`app.ts:19–32`、`check.mjs:18–28`）。

**Worker 示例**使用另一组控制器。生成的清单只包含 `GET /sample/hello/:userId`；打包验收用同一个 Worker 控制器验证响应（`worker-routes.ts:5–10`、`../fixtures/consumer/check.mjs:18–19`）。

</details>

## 项目结构

<details>
<summary>查看应用、控制器、Worker 和验收脚本的目录树</summary>

```text
example/
├── app.ts                   # 基本应用文件（含应用自己的鉴权中间件）
├── session.ts               # 示例会话校验 helper，供 app.ts 与控制器复用
├── multi-level-example.ts   # 多层级配置示例
├── worker-controllers/      # Fetch 原生控制器，不依赖 Hoa 上下文
├── worker-routes.ts         # Cloudflare Workers 生成的清单文件（示例）
├── controllers/             # 控制器目录
│   ├── get-users.ts         # GET /api/users
│   ├── post-login.ts        # POST /api/login
│   ├── get-[id].ts          # GET /api/:id
│   ├── get-[userId]-[postId].ts  # GET /api/:userId/:postId
│   ├── get-[userId]-posts.ts     # GET /api/:userId/posts
│   ├── put-[id].ts          # PUT /api/:id
│   ├── delete-[id].ts       # DELETE /api/:id
│   ├── admin/
│   │   ├── get-dashboard.ts # GET /api/admin/dashboard
│   │   └── get-users.ts     # GET /api/admin/users
│   ├── auth/
│   │   └── post-refresh.ts  # POST /api/auth/refresh
│   └── users/
│       └── [userId]/
│           ├── posts/
│           │   ├── get.ts           # GET /api/users/:userId/posts
│           │   ├── post.ts          # POST /api/users/:userId/posts
│           │   └── get-[id].ts      # GET /api/users/:userId/posts/:id
│           └── settings/
│               └── get.ts           # GET /api/users/:userId/settings
├── check.mjs                # 编译后验收：必需路由、401/200 行为
├── package.json             # dev / build / start / manifest 脚本
├── tsconfig.json
└── README.md
```

</details>

## 安装与运行

<details open>
<summary>准备本地依赖并验证编译结果</summary>

从仓库根目录执行：

```bash
npm ci
npm run build
npm ci --prefix example
npm run build --prefix example
node example/check.mjs
```

### 基本示例

<details>
<summary>开发入口、构建和编译后检查</summary>

```bash
cd example
# 开发模式
npm run dev

# 或构建后运行
npm run build
npm start
node check.mjs
```

</details>

### 多层级配置示例

<details>
<summary>比较批量注册与多次独立注册</summary>

一次 `autoRouter([admin, auth])` 会在同一批内一起排序，再安装 users 是另一批，不会重排已注册路由。先 `await` 注册完成，再读取路由表。

查看 [multi-level-example.ts](./multi-level-example.ts) 获取完整示例。

</details>

</details>

## API 端点

<details>
<summary>核对公开请求、匿名请求与带会话请求的响应</summary>

`npm start` 加载编译后的应用，不监听端口。`node check.mjs` 检查必需路由，并通过 `app.fetch` 验收：匿名访问 `GET /api/users/42/settings` 返回 401，携带临时会话返回 200，正文含 `userId: "42"`；匿名访问 `GET /api/users` 返回 200。settings 的认证由应用中间件执行（app.ts 的全局守卫 + 控制器里的路由级中间件），路由本身只负责注册。

</details>

## 控制器文件命名规则

<details>
<summary>按文件名推导 HTTP 方法和请求路径</summary>

- `get-users.ts` → `GET /api/users`
- `post-login.ts` → `POST /api/login`
- `get-[id].ts` → `GET /api/:id`

每个控制器文件必须导出默认的异步函数或使用 `createHandler` 包装的对象。

</details>

## 使用插件

<details>
<summary>在 Hoa 中挂载并等待路由注册</summary>

```typescript
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

const app = new Hoa().extend(router()) as Hoa & AppLike
await autoRouter({ dir: './controllers', prefix: '/api' })(app)
```

</details>

## 特性演示

<details>
<summary>按场景查看路由、认证、日志和参数校验</summary>

### 1. 基本路由

<details>
<summary>从普通文件到嵌套目录</summary>

- 文件名以 HTTP 方法开头：`get-users.ts` → `GET /api/users`
- 嵌套目录：`admin/get-dashboard.ts` → `GET /api/admin/dashboard`

</details>

### 2. 动态参数

<details>
<summary>在文件名和目录名中声明路径参数</summary>

- `get-[id].ts` → `GET /api/:id`
- `get-[userId]-[postId].ts` → `GET /api/:userId/:postId`
- `get-[userId]-posts.ts` → `GET /api/:userId/posts`
- 动态目录：`users/[userId]/posts/get.ts` → `GET /api/users/:userId/posts`

</details>

### 3. 认证与鉴权（由应用中间件执行）

<details>
<summary>组合全局守卫和路由中间件</summary>

auto-router 只负责把控制器文件注册到宿主上，**不判断任何路由是否需要认证**。
认证/鉴权都是应用自己的中间件：

```typescript
// app.ts —— 全局守卫：路由注册之前安装，Hoa 按注册顺序执行，
// 因此它先于每个路由 handler 运行
const PROTECTED_PREFIXES = ['/api/admin/', '/api/users/']
app.use(async (ctx, next) => {
  const guarded = PROTECTED_PREFIXES.some(prefix => ctx.req.pathname.startsWith(prefix))
  if (guarded && !hasSession(ctx)) {
    ctx.res.status = 401
    ctx.res.body = { error: 'Unauthorized' }
    return
  }
  await next()
})
await autoRouter({ dir: './controllers', prefix: '/api' })(app)
```

```typescript
// controllers/users/[userId]/settings/get.ts —— 单条路由的守卫：createHandler 第三参数
export default createHandler(handler, { description: 'Notification settings' }, [
  async (ctx, next) => {
    if (!hasSession(ctx)) { ctx.res.status = 401; return }
    await next()
  },
])
```

示例里两处都读 `EXAMPLE_SETTINGS_SESSION`（见 [session.ts](./session.ts)）：匿名访问返回 401，带
`Authorization: Bearer <session>` 返回 200。`createHandler` 的 meta 只是透传的元数据，
不会触发路由分类。旧字段 `meta.requiresAuth` 只会产生一次迁移警告，不会执行鉴权（`../src/removed-auth.ts:45–50`）。

</details>

### 4. 多层级配置

<details>
<summary>比较合并式与分离式配置</summary>

- 合并式配置（推荐）：一个 `autoRouter` 配置多个目录
- 分离式配置：多个 `autoRouter` 实例

</details>

### 5. 日志管理

<details>
<summary>控制输出并接入自定义日志回调</summary>

- 控制是否输出日志
- 自定义日志回调，集成到自己的日志系统
- 默认显示路由注册信息（不再有权限标记）

</details>

### 6. Cloudflare Workers 支持

<details>
<summary>生成 Worker 清单并接入 fetch</summary>

本示例包含一份生成的 `worker-routes.ts` 清单。它由 `example/package.json` 的 `manifest` 脚本生成，扫描的是 `worker-controllers/`，与 Node 示例的 `controllers/` 无关：

```bash
# 生成 Workers 清单（在 example/ 目录下）
npm run manifest
# 等价于：npx auto-router-build-manifest ./worker-controllers ./worker-routes.ts --prefix /sample --fail-on-duplicate
```

样例仓库中提交的清单只包含 `worker-controllers/` 里的一个控制器，内容是：

```typescript
// worker-routes.ts（自动生成，请勿手改）
// AUTO-GENERATED by @chaeco/auto-router build-worker-manifest
import type { WorkerManifestRoute } from '@chaeco/auto-router/worker-manifest'
import handler_get_hello_userId from "./worker-controllers/get-hello-[userId]"

export const routes: WorkerManifestRoute[] = [
  { pattern: "/sample/hello/:userId", method: "GET", handler: handler_get_hello_userId },
]
```

条目按 `compareRouteOrder` 排序（静态段优先，再比方法名），导入别名是文件路径中非字母数字字符替换成 `_` 的结果。把 `controllers/` 也交给 CLI 时，清单会同时包含两套控制器，但要确认它们的路径前缀不冲突。

在 Worker 中使用：

```typescript
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'
import { routes } from './worker-routes'

const router = createWorkerRouter({ routes })

export default {
  fetch: router.fetch
}
```

完整 Workers 用法见主 README 的 [Cloudflare Workers](../README.md#cloudflare-workers) 章节。

</details>

### 7. 参数校验

<details>
<summary>选择手动校验、Zod 或路由级中间件</summary>

auto-router **不提供参数校验** — 所有路由参数都是字符串，需在 handler 内自行校验。

实际示例参考：
- 路径参数校验：`controllers/users/[userId]/posts/get-[id].ts`
- 请求体校验：`controllers/users/[userId]/posts/post.ts` 与 `controllers/post-login.ts`（zod）

#### 路径参数校验

<details>
<summary>检查路径参数是否存在且格式有效</summary>

```typescript
// controllers/users/[userId]/posts/get-[id].ts
export default createHandler(async (ctx: any) => {
  const { userId, id } = ctx.req.params

  // 1. 检查参数存在
  if (!userId || !id) {
    ctx.res.status = 400
    ctx.res.body = { error: 'Missing required parameters' }
    return
  }

  // 2. 类型转换与校验
  const userIdNum = Number(userId)
  const postIdNum = Number(id)

  if (isNaN(userIdNum) || isNaN(postIdNum) || userIdNum <= 0 || postIdNum <= 0) {
    ctx.res.status = 400
    ctx.res.body = { error: 'Invalid parameter format', details: 'must be positive integers' }
    return
  }

  // proceed with userIdNum and postIdNum
})
```

</details>

#### 请求体校验

<details>
<summary>收集缺失字段和类型错误</summary>

```typescript
// POST /api/users/:userId/posts — 创建帖子
export default createHandler(async (ctx: any) => {
  const body = ctx.req?.body ?? {}

  const errors: string[] = []
  if (!body.title || typeof body.title !== 'string' || body.title.trim() === '') {
    errors.push('title is required and must be a non-empty string')
  }
  if (body.content !== undefined && typeof body.content !== 'string') {
    errors.push('content must be a string if provided')
  }

  if (errors.length > 0) {
    ctx.res.status = 400
    ctx.res.body = { error: 'Validation failed', details: errors }
    return
  }

  // proceed with body.title
})
```

</details>

#### 推荐：zod schema 校验

<details>
<summary>为创建帖子定义请求体结构</summary>

```typescript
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

  const { title, content } = result.data
  // proceed...
})
```

</details>

#### 路由参数 zod 校验

<details>
<summary>用同一份结构约束动态路径参数</summary>

```typescript
import { z } from 'zod'

const ParamsSchema = z.object({
  userId: z.string().regex(/^\d+$/, 'userId must be numeric'),
  id: z.string().regex(/^\d+$/, 'id must be numeric'),
})

export default createHandler(async (ctx: any) => {
  const paramsResult = ParamsSchema.safeParse(ctx.req.params)
  if (!paramsResult.success) {
    ctx.res.status = 400
    ctx.res.body = { error: 'Invalid URL parameters', details: paramsResult.error.flatten() }
    return
  }

  const { userId, id } = paramsResult.data
  // userId and id are now strings matching /^\d+$/
})
```

</details>

#### 推荐：路由级中间件校验（`@hoajs/zod`）

<details>
<summary>在处理登录请求前运行校验器</summary>

在 Hoa 上可以通过 `createHandler` 的第三参数直接挂载 `@hoajs/zod` 中间件，
校验在 handler 之前执行，失败自动返回 400：

```typescript
import { z, zodValidator } from '@hoajs/zod'
import { createHandler } from '@chaeco/auto-router'

const LoginSchema = z.object({
  username: z.string().min(1, 'username is required'),
  password: z.string().min(1, 'password is required'),
})

export default createHandler(
  async (ctx: any) => {
    // ctx.req.body 已被 zodValidator 校验并解析
    const { username, password } = ctx.req.body
    ctx.res.body = { success: true, username }
  },
  { description: 'User login with zod middleware validation' },
  [zodValidator({ body: LoginSchema })]
)
```

Node 按 `app[method](path, ...middlewares, handler)` 透传；这里只验证了 Hoa 签名，不会将该验证器转换成 Express 中间件或 Worker 控制器。

</details>

</details>

</details>
