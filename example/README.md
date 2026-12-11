# Hoa Auto Router Example

Node 示例使用 Hoa 0.4 + `@hoajs/router`（Node 20+）；Worker 示例使用独立的 Fetch 控制器。安装包的消费冒烟会编译并请求同一个 Worker 控制器。

## 项目结构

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
├── package.json
├── tsconfig.json
└── README.md
```

## 安装与运行

从仓库根目录执行：

```bash
npm ci
npm run build
cd example
npm ci
```

### 基本示例

```bash
# 开发模式
npm run dev

# 或构建后运行
npm run build
npm start
node check.mjs
```

### 多层级配置示例

一次 `autoRouter([admin, auth])` 会在同一批内一起排序，再安装 users 是另一批，不会重排已注册路由。先 `await` 注册完成，再读取路由表。

查看 [multi-level-example.ts](./multi-level-example.ts) 获取完整示例。

## API 端点

`npm start` 加载编译后的应用，不监听端口。`node check.mjs` 检查必需路由，并通过 `app.fetch` 验收：匿名访问 `GET /api/users/42/settings` 返回 401，携带临时会话返回 200，正文含 `userId: "42"`；匿名访问 `GET /api/users` 返回 200。settings 的认证由应用中间件执行（app.ts 的全局守卫 + 控制器里的路由级中间件），路由本身只负责注册。

## 控制器文件命名规则

- `get-users.ts` → `GET /api/users`
- `post-login.ts` → `POST /api/login`
- `get-[id].ts` → `GET /api/:id`

每个控制器文件必须导出默认的异步函数或使用 `createHandler` 包装的对象。

## 使用插件

```typescript
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

const app = new Hoa().extend(router()) as Hoa & AppLike
await autoRouter({ dir: './controllers', prefix: '/api' })(app)
```

## 特性演示

### 1. 基本路由

- 文件名以 HTTP 方法开头：`get-users.ts` → `GET /api/users`
- 嵌套目录：`admin/get-dashboard.ts` → `GET /api/admin/dashboard`

### 2. 动态参数

- `get-[id].ts` → `GET /api/:id`
- `get-[userId]-[postId].ts` → `GET /api/:userId/:postId`
- `get-[userId]-posts.ts` → `GET /api/:userId/posts`
- 动态目录：`users/[userId]/posts/get.ts` → `GET /api/users/:userId/posts`

### 3. 认证与鉴权（由应用中间件执行）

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
不再触发任何分类或警告。

### 4. 多层级配置

- 合并式配置（推荐）：一个 `autoRouter` 配置多个目录
- 分离式配置：多个 `autoRouter` 实例

### 5. 日志管理

- 控制是否输出日志
- 自定义日志回调，集成到自己的日志系统
- 默认显示路由注册信息（不再有权限标记）

### 6. Cloudflare Workers 支持

本示例包含生成的 `worker-routes.ts` 清单文件，展示了如何为 Cloudflare Workers 生成路由配置：

```bash
# 生成 Workers 清单
npx auto-router-build-manifest ./controllers ./worker-routes.ts --prefix /api
```

生成的清单包含 14 个路由，涵盖所有控制器文件：

```typescript
// worker-routes.ts（自动生成）
import type { WorkerManifestRoute } from '@chaeco/auto-router/worker-manifest'
import handler_get_users from './controllers/get-users'
import handler_get_id from './controllers/get-[id]'
// ... 更多导入

export const routes: WorkerManifestRoute[] = [
  { pattern: '/api/:id', method: 'DELETE', handler: handler_delete_id },
  { pattern: '/api/:id', method: 'GET', handler: handler_get_id },
  { pattern: '/api/:id', method: 'PUT', handler: handler_put_id },
  // ... 按 pattern 和 method 排序的路由
]
```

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

### 7. 参数校验

auto-router **不提供参数校验** — 所有路由参数都是字符串，需在 handler 内自行校验。

实际示例参考：
- 路径参数校验：`controllers/post-login.ts`
- 请求体校验：`controllers/users/[userId]/posts/post.ts`

#### 路径参数校验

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

#### 请求体校验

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

#### 推荐：zod schema 校验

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

#### 路由参数 zod 校验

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

#### 推荐：路由级中间件校验（`@hoajs/zod`）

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
