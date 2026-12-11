# @chaeco/auto-router

[English](./README.md) · **简体中文** · [文档](https://chaeco.github.io/auto-router/docs.html) · [官网](https://chaeco.github.io/auto-router/)

[![npm version](https://badge.fury.io/js/%40chaeco%2Fauto-router.svg)](https://badge.fury.io/js/%40chaeco%2Fauto-router)
[![codecov](https://codecov.io/gh/chaeco/auto-router/branch/main/graph/badge.svg)](https://codecov.io/gh/chaeco/auto-router)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen)](https://nodejs.org/)

在 Node 宿主上按文件注册路由，或为 Fetch Worker 生成静态清单。三入口共享命名规则，不转换框架中间件。

## 特性

- 🚀 基于文件结构的零配置自动路由
- 📁 支持嵌套目录结构和自动路径构建
- ⚡ `[param]` 动态参数语法 — 单参数和多参数路由
- 🔒 内置权限元数据（`requiresAuth`），支持精细的 `forcePublic` / `forceProtected` 覆盖
- 🔍 内置文件名、参数和重复路由校验
- 📝 完全 TypeScript 类型安全 — `RouteHandler<TCtx, TRes>` 泛型，无框架耦合
- 🛡️ 跨实例重复路由检测（通过共享 `app.$registeredRoutes`）
- 🎛️ Prefix 数组支持 — 同一控制器目录注册到多个前缀
- 🧩 合并式多配置支持 — 一次调用配置多个目录
- 📢 通过 `onLog` 回调自定义日志输出
- 🙈 通过 `ignore` 按名称正则跳过文件/文件夹 — 如 `^__` 忽略 `__` 开头的条目
- 🌐 `staticAutoRouter` 支持无文件系统的运行时（边缘函数、打包应用）
- ☁️ **Cloudflare Workers 支持** — 构建时清单生成 + 零依赖 `createWorkerRouter`

## 三入口行为契约

| 行为 | 动态 `autoRouter` | `staticAutoRouter` | `createWorkerRouter` |
|---|---|---|---|
| 安装 | 扫描文件、并发导入，再按序注册。一次调用中的配置数组和前缀属于**同一批**。 | 对传入的一组路由排序，再向宿主注册。 | 创建路由器时解析并排序一份清单。 |
| 匹配 | 同批有交集的路径，在第一个不同的位置让静态段先于参数段注册。实际分派由宿主负责。 | 排序规则相同；两个 Node 入口都不会重排宿主已有路由。 | 同样的逐段优先级；静态文本区分大小写，方法名不区分。忽略空段，尾斜杠和连续斜杠在**匹配、去重**时等价。 |
| 参数与重复项 | 保留参数名。方法与路径形状相同，保留同一 app 上首个注册成功者；通过 `onLog` 报告跳过项。 | 同左，独立安装也共享去重状态。斜杠和大小写匹配由宿主决定。 | 保留首个声明（在验证处理器之前）。构造时报告原路径和跳过路径；`onDuplicate(kept, skipped)` 可收集诊断或抛错。 |
| 中间件与错误 | 将 `...middlewares, handler` 传给宿主。无效导出记录错误并跳过；缺少默认导出或值为 null/undefined 时兼容旧版静默跳过；被 ignore 的文件不执行。 | 同样调用宿主；无效处理器记录错误并跳过。两个 Node 入口遇到宿主拒绝注册都单独报错，不登记成功。 | 包装器中间件先于清单中间件。匹配到无效处理器/中间件或执行抛错走 `onError`（默认 500）；未命中走 `notFound`（默认 404）。 |
| 元数据与认证 | 注册后在 `app.$routes.all[i].meta` 读作者声明；`requiresAuth` 是计算出的分类。 | 同左；注册不会验证凭据。 | 无路由表、认证分类和请求时的 `ctx.meta`。执行策略请用应用中间件，或在定义处理器时通过闭包传入。 |

**按能力看框架兼容。** Node 20+ 上用真实 Hoa 0.4 + `@hoajs/router` 0.3 验证请求、嵌套 `(ctx, next)`、解码后的 `ctx.req.params` 与宿主错误传播。Express 5 实测的是普通 `(req, res)`、`req.params` 和原生错误处理。库不转换 Express 的 `(req, res, next)`、Koa 路由中间件或 Fastify hooks；Koa 需要路由器，其他宿主或适配器需满足实际调用签名。Worker 的参数在 `ctx.params`，测试使用标准 Fetch API，并非所有厂商线上环境。

**注册边界：** 先 `await autoRouter(options)(app)` 或 `await staticAutoRouter(options)(app)`，再服务请求或读取路由表。独立安装保留宿主顺序：在按注册顺序分派的宿主，先装的 `/items/:id` 仍可能抢先匹配后装的 `/items/featured`。需要一起排序时应合并配置。

**在 CI 检查重复：** `auto-router-build-manifest ... --fail-on-duplicate` 在写入前以非零状态退出，并指出两个源文件。不传该参数则警告并保留首个发现的候选项；CLI 检查命名和形状，不执行处理器以验证导出。

---

## 安装

```bash
npm install @chaeco/auto-router
```

### AI 工具 Skills

本包内含 Claude Code 和 OpenAI Codex 的 AI agent skill。安装后执行一次：

```bash
npx auto-router-init-skills
```

这会将 skill 文件复制到项目的 `.claude/skills/auto-router/` 和 `.codex/skills/auto-router/`。此后 AI 工具在创建路由时会自动遵守文件命名、导出方式、权限规则和最佳实践。

---

## 目录

- [快速开始](#快速开始)
- [文件命名规则](#文件命名规则)
  - [基本格式](#基本格式)
  - [单参数](#单参数)
  - [多参数](#多参数)
  - [动态目录名](#动态目录名)
  - [扁平文件 vs 目录嵌套的选择](#扁平文件-vs-目录嵌套的选择)
  - [路由转换规则（参考）](#路由转换规则参考)
- [导出方式](#导出方式)
  - [方式 1：纯函数](#方式-1纯函数)
  - [方式 2：createHandler 包装](#方式-2createhandler-包装)
  - [方式 3：createHandler + 路由级中间件](#方式-3createhandler--路由级中间件)
  - [严格模式](#严格模式)
- [权限与认证](#权限与认证)
  - [配置模式](#配置模式)
  - [forcePublic / forceProtected](#forcepublic--forceprotected)
  - [规则格式](#规则格式)
  - [优先级链](#优先级链)
  - [冲突解决](#冲突解决)
  - [未命中规则的警告](#未命中规则的警告)
- [配置](#配置)
  - [单配置](#单配置)
  - [Prefix 数组](#prefix-数组)
  - [合并式配置（数组）](#合并式配置数组)
  - [多次调用](#多次调用)
  - [无前缀](#无前缀)
- [路由注册表](#路由注册表)
- [API 文档生成](#api-文档生成)
  - [OpenAPI / Swagger](#openapi--swagger)
  - [Postman Collection](#postman-collection)
  - [Tags / 分组](#tags--分组)
- [参数校验](#参数校验)
- [类型安全](#类型安全)
- [日志](#日志)
- [忽略](#忽略)
- [验证规则](#验证规则)
- [最佳实践](#最佳实践)
- [无文件系统访问的运行时](#无文件系统访问的运行时)
  - [staticAutoRouter](#staticautorouter)
  - [Cloudflare Workers](#cloudflare-workers)
- [API 参考](#api-参考)
  - [autoRouter(options)](#autorouteroptions)
  - [staticAutoRouter(options)](#staticautorouteroptions)
  - [createWorkerRouter(options)](#createworkerrouteroptions)
  - [createHandler(handler, meta?, middlewares?)](#createhandlerhandler-meta-middlewares)
  - [isRouteConfig(obj)](#isrouteconfigobj)
  - [导出类型](#导出类型)
- [许可证](#许可证)

---

## 快速开始

```typescript
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

const app = new Hoa().extend(router()) as Hoa & AppLike
await autoRouter({ dir: './controllers', prefix: '/api' })(app)
export default app
```

给定以下文件结构：

```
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

无需手动调用 `app.get(...)`。每个 `.ts` 文件即为一个路由。

---

## 文件命名规则

每个路由文件名编码了 **HTTP 方法**和 **URL 结构**。auto-router 解析文件名并将其转换为框架路由注册。

### 基本格式

| 文件名 | 注册为 |
|--------|--------|
| `get.ts` | `GET /api`（在根目录时，路由为目录路径） |
| `post.ts` | `POST /api` |
| `admin/get.ts` | `GET /api/admin` |
| `users/post.ts` | `POST /api/users` |
| `get-users.ts` | `GET /api/users` |
| `post-login.ts` | `POST /api/login` |

**规则：** 文件名为 `{method}.ts` 时，以**目录路径**作为路由。文件名为 `{method}-{name}.ts` 时，将 `name` 追加到目录路径后。

### 单参数

用方括号 `[]` 包裹参数名，会被转换为 Express 风格的 `:param` 路径段。**参数名保留原始大小写**：`[userId]` 注册为 `:userId`，可通过 `ctx.params.userId` 读取。

同一次安装中，从左到右逐段比较，静态段优先于参数段。例如 `/users/settings` 同时匹配 `/users/:id` 和 `/:group/settings` 时，前者优先。控制器并发导入，导入完成的先后不影响注册顺序。

| 文件名 | 注册为 |
|--------|--------|
| `get-[id].ts` | `GET /api/:id` |
| `delete-[id].ts` | `DELETE /api/:id` |
| `get-[userId].ts` | `GET /api/:userId` |
| `post-[type].ts` | `POST /api/:type` |

### 多参数

文件名中的多个 `[param]` 段用 `-` 分隔。每个 `-` 在两个段之间转换为 URL 中的 `/`。

| 文件名 | 注册为 | 模式 |
|--------|--------|------|
| `get-[userId]-posts.ts` | `GET /api/:userId/posts` | 参数 + 静态 |
| `get-users-[id].ts` | `GET /api/users/:id` | 静态 + 参数 |
| `get-[userId]-[postId].ts` | `GET /api/:userId/:postId` | 参数 + 参数 |
| `put-[userId]-profile.ts` | `PUT /api/:userId/profile` | 参数 + 静态 |
| `get-[org]-settings-[key].ts` | `GET /api/:org/settings/:key` | 参数 + 静态 + 参数 |
| `get-[a]-[b]-[c].ts` | `GET /api/:a/:b/:c` | 三个连续参数 |

### 动态目录名

目录名也可以包含 `[param]` 方括号。这是表达超过两层嵌套资源层级的推荐方式。

| 文件路径 | 注册为 |
|----------|--------|
| `users/[userId]/get.ts` | `GET /api/users/:userId` |
| `users/[userId]/posts/get.ts` | `GET /api/users/:userId/posts` |
| `users/[userId]/posts/[postId]/get.ts` | `GET /api/users/:userId/posts/:postId` |
| `users/[userId]/posts/get-[id].ts` | `GET /api/users/:userId/posts/:id` |

动态目录和文件级参数可以自然组合——递归扫描时先处理目录参数，再处理文件名参数。

### 扁平文件 vs 目录嵌套的选择

`GET /api/users/:userId/posts/:postId/comments/:commentId` 可以用两种方式表达：

| 方式 | 文件路径 | 评价 |
|------|----------|------|
| 扁平文件 | `get-users-[userId]-posts-[postId]-comments-[commentId].ts` | ❌ 60+ 字符，不可读 |
| 目录嵌套 | `users/[userId]/posts/[postId]/comments/get-[commentId].ts` | ✅ 每段短小清晰 |

**经验法则：**

- **≤ 3 个路径段**（方法 + 2 个连字符）：扁平文件即可 —— `get-[userId]-posts.ts`
- **> 3 个路径段**：使用目录嵌套 —— `users/[userId]/posts/get-[id].ts`
- **资源层级**天然映射到目录树 —— `users/`、`posts/`、`comments/` 是目录树，不是文件名前缀

### 路由转换规则（参考）

文件名中的 `routeName`（`method-` 之后的部分）经过三步正则转换：

| 步骤 | 模式 | 替换为 | 效果 |
|------|------|--------|------|
| 1 | `[param]` | `:param` | 方括号 → 冒号前缀 |
| 2 | `-:` | `/:` | 连字符+冒号 → 斜杠+冒号 |
| 3 | `:param-` | `:param/` | 冒号段+连字符 → 冒号段+斜杠 |

**实际转换效果：**

| 示例 `routeName` | 第 1 步 | 第 2 步 | 第 3 步 | 结果 |
|-----------------|---------|---------|---------|------|
| `users` | `users` | `users` | `users` | `users`（无参数，保持原样） |
| `user-info` | `user-info` | `user-info` | `user-info` | `user-info`（静态文字中的 `-`，不变） |
| `[id]` | `:id` | `:id` | `:id` | `:id` |
| `[userId]-posts` | `:userId-posts` | `:userId-posts` | `:userId/posts` | `:userId/posts` |
| `users-[id]` | `users-:id` | `users/:id` | `users/:id` | `users/:id` |
| `[a]-[b]` | `:a-:b` | `:a/:b` | `:a/:b` | `:a/:b` |
| `[org]-settings-[key]` | `:org-settings-:key` | `:org/settings-:key` | `:org/settings/:key` | `:org/settings/:key` |

**核心规则：** `-` 仅当**紧邻动态参数（`:`）时**才会被转换为 `/`。纯静态文字内部的 `-`（如 `user-info`、`my-api-v2`）保持不变。不需要对静态 `-` 做任何额外处理。

### 参数名校验

参数名仅允许 **ASCII 字母、数字、下划线**（`[A-Za-z0-9_]`）。去重依据是 HTTP 方法与路径形状，不是参数名：`get-[id].ts` 和 `get-[user_id].ts` 匹配相同的 URL，只保留首个成功注册的处理函数。`post-[id].ts` 的方法不同，可以并存。以下写法会被拒绝，跳过文件并打印错误日志：

| 非法写法 | 原因 |
|----------|------|
| `get-[].ts` | 空参数 |
| `get-[a][b].ts` | 相邻参数必须用 `-` 分隔，应为 `get-[a]-[b].ts` |
| `get-[id.ts` / `get-id].ts` | 括号不配对 |
| `get-[user-id].ts` | 参数名含连字符，应为 `get-user-[id].ts` 或 `get-[userId].ts` |
| `get-[v1.2].ts` | 参数名含点号 |
| `get-[用户名].ts` | 参数名含非 ASCII 字符 |
| `get-users-.ts` / `get--users.ts` | 路由名以 `-` 开头或结尾（边界处为空段） |
| `GET-users.ts` | HTTP 方法前缀必须小写（会给出明确提示） |

目录名同样遵循该校验，且参数必须**独占整个目录段**——`[userId]/` 合法，`users[id]/`、`[a][b]/` 不合法。

> 注：`staticAutoRouter` 的 `path` 应直接使用 Express 风格 `:param`（如 `'/api/users/:id'`），文件名的 `[param]` 语法是文件命名约定，不适用于静态路由声明。

---

## 导出方式

### 方式 1：纯函数

最简单的形式。路由继承全局 `defaultRequiresAuth` 设置。

```typescript
// controllers/get-users.ts
export default async (ctx) => {
  ctx.res.body = { users: [] }
}
```

### 方式 2：createHandler 包装

需要为单个路由设置元数据时使用（权限、描述、自定义字段）。

```typescript
import { createHandler } from '@chaeco/auto-router'

// 受保护的路由
export default createHandler(
  async (ctx) => {
    ctx.res.body = { success: true, data: { userId: ctx.currentUser?.id } }
  },
  { requiresAuth: true, description: '获取当前用户信息' }
)

// 公开路由（覆盖全局 defaultRequiresAuth: true）
export default createHandler(
  async (ctx) => {
    ctx.res.body = { success: true }
  },
  { requiresAuth: false }
)
```

`meta` 对象接受 `requiresAuth`、`description` 及任意 `[key: string]: any` 自定义字段。

### 方式 3：createHandler + 路由级中间件

`createHandler` 还接受第三个可选参数 —— Koa/Hoa 风格中间件数组 `(ctx, next) => ...`，会在路由 handler **之前**执行。这是接入框架校验中间件（如 `@hoajs/zod`）的槽位：

```typescript
import { z, zodValidator } from '@hoajs/zod'
import { createHandler } from '@chaeco/auto-router'

const LoginSchema = z.object({
  username: z.string().min(1, 'username is required'),
  password: z.string().min(1, 'password is required'),
})

export default createHandler(
  async (ctx) => {
    // ctx.req.body 已经被 zodValidator 校验并解析
    ctx.res.body = { success: true }
  },
  { description: '用户登录' },
  [zodValidator({ body: LoginSchema })]
)
```

Node 将原中间件传给宿主，不转换签名；Worker 运行自己的 `(ctx, next)` 链。只在上下文一致时复用同一个中间件。

### 严格模式

| 设置 | 纯函数 | `createHandler()` | 普通 `{ handler, meta }` |
|------|:---:|:---:|:---:|
| `strict: true`（默认） | ✅ | ✅ | ❌ 拒绝 |
| `strict: false` | ✅ | ✅ | ⚠️ 接受但警告 |

**严格模式默认开启。** 它强制代码库中导出风格的一致性。仅在渐进式迁移或向下兼容时使用非严格模式。

```typescript
// 严格模式（默认）—— 拒绝普通对象
autoRouter({ dir: './controllers', strict: true })

// 非严格模式 —— 接受普通对象但显示警告
autoRouter({ dir: './controllers', strict: false })
```

---

## 权限与认证

### 迁移应用元数据，不改变访问分类

缺省或空 `meta` 表示**作者没有声明元数据**，不表示公开。最终分组看
`route.requiresAuth`。只有显式的 `meta.requiresAuth` 才能覆盖 force 规则，其他字段不能。
插件不验证 token，也不在请求上下文注入策略。访问控制由应用对已匹配路由执行，
不要把实际请求 URL 与含参数占位符的注册路径直接比较。

例如迁移时保留 `defaultRequiresAuth: true`、`forcePublic: ['/health', '/staff']`
和 `forceProtected: ['/staff', '/signup']`：

| 路由 | 旧声明 → 新声明 | 分组：迁移前 → 迁移后 |
|---|---|---|
| /health | 无 meta → 无 meta | 公开 → 公开（forcePublic） |
| /staff | 无 meta → `{ audit: 'staff' }` | 受保护 → 受保护（两者均匹配，protected 胜出） |
| /signup | `{ requiresAuth: false }` → `{ access: 'public', requiresAuth: false }` | 公开 → 公开（显式覆盖） |
| /inherited | 无 meta → 无 meta | 受保护 → 受保护（默认值） |

`access`、`audit` 是应用字段，不是内置策略。将来若移出认证分类，应将默认值、force 规则、
显式覆盖和消费两个分组的代码一起迁移，并先比较迁移前后的实际分组。本版不移除这些能力。


### 配置模式

**黑名单模式**（默认公开）：只标记需要保护的路由。

```typescript
autoRouter({ dir: './controllers', defaultRequiresAuth: false })
```

```typescript
// 只有这个路由需要显式标记
export default createHandler(async (ctx) => { ... }, { requiresAuth: true })
```

**白名单模式**（默认保护）：只标记需要公开的路由。

```typescript
autoRouter({ dir: './controllers', defaultRequiresAuth: true })
```

```typescript
// 只有这个路由需要显式标记为公开
export default createHandler(async (ctx) => { ... }, { requiresAuth: false })
```

### forcePublic / forceProtected

批量权限覆盖，一次性对大量路由生效，**不依赖 `defaultRequiresAuth` 的值**。

```typescript
autoRouter({
  dir: './controllers',
  prefix: '/api',
  defaultRequiresAuth: true,         // 全局默认受保护
  forcePublic: [
    '/api/auth/login',               // 登录始终公开
    '/api/auth/register',            // 注册始终公开
    '/api/public/*',                 // /api/public/ 下的所有路由公开
  ],
  forceProtected: [
    '/api/admin/*',                  // /api/admin/ 下的所有路由受保护
    'POST /api/users',               // 只有 POST /api/users 受保护；GET 仍公开
  ],
})
```

### 规则格式

| 格式 | 示例 | 匹配范围 |
|------|------|----------|
| 精确路径（带 prefix） | `'/api/users'` | `/api/users` 上的所有方法 |
| 精确路径（不带 prefix） | `'/users'` | 当 prefix 为 `/api` 时同上 |
| 通配符 | `'/api/admin/*'` | `/api/admin/foo`、`/api/admin/foo/bar` 等所有方法 — **不匹配** `/api/admin` 本身 |
| 方法 + 精确路径 | `'POST /api/users'` | 仅 POST `/api/users`；GET 不受影响 |
| 方法 + 通配符 | `'DELETE /api/admin/*'` | 仅 `/api/admin/` 下的 DELETE |

**通配符注意：** `/*` 有意只匹配子路径，不匹配基路径。如需同时覆盖基路径，额外添加精确匹配：

```typescript
forceProtected: [
  '/api/admin',       // 覆盖 /api/admin 本身
  '/api/admin/*',     // 覆盖 /api/admin/users、/api/admin/settings 等
]
```

### 优先级链

```
显式 meta.requiresAuth  >  forceProtected / forcePublic  >  defaultRequiresAuth
```

1. **显式 meta 最优先。** 如果路由使用 `createHandler(fn, { requiresAuth: true })`，任何 `forcePublic` 规则都无法覆盖它。
2. **force 规则覆盖全局默认。** `forceProtected` 规则可在 `defaultRequiresAuth: false` 时将路由提升为受保护。
3. **默认值作为兜底。** 无显式 meta 且无 force 规则命中时，使用 `defaultRequiresAuth`。

### 冲突解决

同一路由同时匹配 `forcePublic` 和 `forceProtected` 时：

- `forceProtected` 优先（更安全）
- 输出警告日志标识冲突

当 `forcePublic` 或 `forceProtected` 规则命中了一个有**显式 `createHandler` meta** 的路由时：

- 显式 meta 优先
- 输出警告：该 force 规则"无效（has no effect）"

### 未命中规则的警告

所有路由加载完成后，auto-router 检查每条 `forcePublic` / `forceProtected` 规则是否至少命中了一个已注册路由。未命中的规则会输出警告——用于检测拼写错误和过期配置：

```
⚠️  forcePublic 规则 "/api/nonexistent-route" 未命中任何已注册路由
   （请检查是否有拼写错误或配置已过期）
```

---

## 配置

### 单配置

```typescript
app.extend(
  autoRouter({
    dir: './controllers',
    prefix: '/api',
    defaultRequiresAuth: false,
  })
)
```

### Prefix 数组

将同一控制器目录注册到多个前缀——适用于 API 版本管理或语言前缀。

```typescript
app.extend(
  autoRouter({
    dir: './controllers',
    prefix: ['/api', '/v1', '/v2'],
  })
)

// 每个路由文件被注册 3 次：
// get-users.ts → GET /api/users、GET /v1/users、GET /v2/users
```

### 合并式配置（数组）

向 `autoRouter()` 传入配置数组，在单次调用中配置多个目录。每项可有独立的 `dir`、`prefix`、`defaultRequiresAuth`、`forcePublic`、`forceProtected`、`strict`、`logging` 和 `onLog`。

```typescript
app.extend(
  autoRouter([
    {
      dir: './controllers/admin',
      prefix: '/api/admin',
      defaultRequiresAuth: true,
    },
    {
      dir: './controllers/public',
      prefix: '/api/public',
      defaultRequiresAuth: false,
    },
    {
      dir: './controllers/v2',
      prefix: ['/api/v2', '/v2'],
    },
  ])
)
```

### 多次调用

也可以多次调用 `autoRouter`。路由累积在 `app.$routes` 中，重复检测通过 `app.$registeredRoutes` 跨所有调用生效。

```typescript
app.extend(autoRouter({ dir: './controllers/admin', prefix: '/api/admin' }))
app.extend(autoRouter({ dir: './controllers/client', prefix: '/api/client' }))
```

### 无前缀

传入 `''`（空字符串）以注册不带前缀的路由：

```typescript
autoRouter({ dir: './controllers', prefix: '' })
// get-users.ts → GET /users
// get-[id].ts  → GET /:id
```

---

## 路由注册表

加载完成后，`app.$routes` 包含所有已注册路由的元数据：

```typescript
app.$routes.all             // RouteInfo[]         — 所有已注册路由
app.$routes.publicRoutes    // { method, path }[]  — 公开路由
app.$routes.protectedRoutes // { method, path }[]  — 受保护路由
```

`RouteInfo` 包含 `method`、`path`、`requiresAuth` 和 `meta`（若通过 `createHandler` 传入则为其 `RouteMeta`）。

注册表用于启动时读取分类。对参数化路由的认证应绑定到已匹配路由的中间件，而不是拿原始 URL 查表。

---

## API 文档生成

`app.$routes.all` 提供完整的路由清单，可用于生成 OpenAPI 规范、Postman 集合或其他 API 文档格式。遍历注册表并将每个 `RouteInfo` 映射到目标格式即可。

### OpenAPI / Swagger

```typescript
import { autoRouter } from '@chaeco/auto-router'

app.extend(autoRouter({ dir: './controllers', prefix: '/api' }))

// app.listen() 后或 await app.ready()
const spec = {
  openapi: '3.0.0',
  info: { title: 'My API', version: '1.0.0' },
  paths: {},
}

for (const route of app.$routes.all) {
  const path = route.path.replace(/:/g, '{').replace(/\{([^}]+)\}/g, '{$1}')
  if (!spec.paths[path]) spec.paths[path] = {}

  const operation: Record<string, any> = {
    summary: route.meta?.description ?? route.path,
    responses: { default: { description: 'Default response' } },
  }
  if (route.requiresAuth === true) operation.security = [{ bearerAuth: [] }]
  if (route.meta?.tags) operation.tags = route.meta.tags

  spec.paths[path][route.method.toLowerCase()] = operation
}
```

### Postman Collection

```typescript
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
      auth: route.requiresAuth ? { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] } : undefined,
    },
  })
}
```

### Tags / 分组

通过 `createHandler` 的 meta 添加 tags，便于文档分组：

```typescript
export default createHandler(
  async (ctx) => { ctx.body = { users: [] } },
  { description: 'List all users', tags: ['Users', 'CRUD'] }
)
```

---

## 类型安全

`createHandler<Ctx, Res, Meta>` 的第三个类型参数可选。不指定泛型时按作者的字段推断；需要限制策略取值时传入应用接口。`AppLike<Meta>`、`AppRoutesRegistry<Meta>` 和 `RouteInfo<Meta>` 在读取时保留这些类型，不要求应用接口声明字符串索引签名。

`RouteHandler<TCtx, TRes>` 是条件泛型，适配不同框架：

### 单 context 处理器（例如 Hoa）

```typescript
import { createHandler } from '@chaeco/auto-router'
import type { RouteHandler } from '@chaeco/auto-router'

type MyContext = { body: any; params: Record<string, string> }

export default createHandler<MyContext>(
  async (ctx) => {
    ctx.body = { success: true }   // ctx 类型为 MyContext
  },
  { requiresAuth: true }
)
```

### 双参数框架（Express）

```typescript
import type { Request, Response } from 'express'

export default createHandler<Request, Response>(
  async (req, res) => {
    res.json({ success: true })    // req: Request, res: Response
  },
  { requiresAuth: true }
)
```

`RouteMeta` 支持自定义扩展：

```typescript
export default createHandler(
  async (ctx) => { ... },
  {
    requiresAuth: true,
    description: '获取用户信息',
    rateLimit: 100,            // 自定义字段
    roles: ['admin', 'user'],  // 自定义字段
  }
)
```

---

## 参数校验

auto-router **不提供参数校验** — 所有路由参数都是字符串，需在 handler 内自行校验。

#### 路径参数校验

```typescript
// controllers/users/[userId]/posts/get-[id].ts
export default createHandler(async (ctx: any) => {
  const { userId, id } = ctx.params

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
  const paramsResult = ParamsSchema.safeParse(ctx.params)
  if (!paramsResult.success) {
    ctx.res.status = 400
    ctx.res.body = { error: 'Invalid URL parameters', details: paramsResult.error.flatten() }
    return
  }

  const { userId, id } = paramsResult.data
  // userId and id are now strings matching /^\d+$/
})
```

---

## 日志

### 默认：所有级别输出到控制台

```typescript
autoRouter({ dir: './controllers' })
// info → console.log、warn → console.warn、error → console.error
```

### 自定义日志接收器

设置 `onLog` 后，控制台输出被完全替代——回调函数处理所有日志级别。

```typescript
autoRouter({
  dir: './controllers',
  onLog: (level, message) => {
    myLogger[level](message)
  },
})
```

### 静默模式

```typescript
autoRouter({ dir: './controllers', logging: false })
// 无控制台输出（info、warn 和 error 全部抑制）
```

### 静默但捕获错误

```typescript
autoRouter({
  dir: './controllers',
  logging: false,
  onLog: (level, message) => {
    if (level === 'error') errorTracker.capture(message)
  },
})
```

---

## 忽略

通过正则匹配条目**名称**，在扫描时跳过文件或文件夹——适用于排除辅助文件、草稿控制器或 `__` 开头的脚手架目录，避免它们被当作路由。

```typescript
autoRouter({
  dir: './controllers',
  ignore: ['^__'], // 忽略所有名称以 `__` 开头的文件或文件夹
})
```

模式支持正则字符串、`RegExp` 实例或 `{ pattern, type }` 对象，匹配每个条目的**名称（basename）**。默认每个模式对文件和文件夹**都生效**；可通过 `type` 限定范围：

```typescript
ignore: [
  '^__',                                      // 简写——文件和文件夹
  { pattern: '^_internal', type: 'dir' },     // 仅文件夹
  { pattern: '-draft', type: 'file' },        // 仅文件
]
```

`type` 取值 `'file' | 'dir' | 'both'`（默认 `'both'`）。因为 `^__` 匹配的是文件夹名本身，所以 `__` 开头的文件夹在**任意层级**都会被跳过——命中的文件夹整体跳过，其内部内容一并忽略。文件模式匹配**完整文件名**——含 method 前缀和扩展名——因此 `get-draft.ts` 匹配 `-draft`，而不是 `^draft`。

```
controllers/
  get-users.ts        → GET /api/users
  __helpers.ts        → 被忽略（匹配 ^__）
  __internal/
    get-secret.ts     → 被忽略——文件夹匹配 ^__，整棵子树跳过
  users/
    __draft/
      post-draft.ts   → 被忽略——任意层级的 __ 文件夹都被跳过
```

被忽略的条目在**校验之前**就被跳过，因此不会产生 "Skip file" 错误日志。非法正则或 `type` 在插件创建时抛错：

```typescript
autoRouter({ dir: './controllers', ignore: ['['] })
// ❌ 错误:Invalid ignore pattern at index 0 ("["): Unterminated character class
autoRouter({ dir: './controllers', ignore: [{ pattern: '^__', type: 'folder' }] })
// ❌ 错误:Invalid ignore type at index 0 ("folder"): expected "file", "dir" or "both"
```

> Cloudflare Workers 的 `auto-router-build-manifest` CLI 支持可重复的 `--ignore <正则>` 参数（始终对文件和文件夹生效）。

---

## 验证规则

auto-router 在扫描时校验每个文件，**跳过**无效文件（记录错误）而不中止。目录中的其余文件继续被扫描。

| 规则 | 有效示例 | 无效示例 |
|------|----------|----------|
| 文件名以 HTTP 方法开头 | `get-users.ts` | `users-get.ts` |
| 参数使用方括号语法 | `[userId]` | `:userId` |
| 不允许空括号 | `[id]` | `[]` |
| 只允许默认导出 | `export default async ...` | `export const foo = 1` + default |
| 导出必须是函数或 `createHandler()` 结果 | `async (ctx) => {}` | `export default 42` |
| 目录名不能是 HTTP 方法 | `controllers/users/` | `controllers/get/` ⚠️ |
| 跨实例无重复路由 | — | 两个文件映射到 `GET /api/users` |
| `.d.ts` 文件被忽略 | — | `types.d.ts` 静默跳过 |

---

## 最佳实践

### 推荐做法 ✅

- **使用目录嵌套**表达资源层级 — `users/[userId]/posts/get.ts` 优于 `get-users-[userId]-posts.ts`
- **使用 `[dirName]` 动态目录**处理父资源参数 — 保持文件名短小
- 路由权限与全局默认不同时，**使用 `createHandler()`** 显式标注
- 管理后台/敏感区域**使用 `forceProtected`** — 一条规则覆盖全部路由
- 认证/登录/文档区域**使用 `forcePublic`** — 显式声明、可审计
- 公开 API 选择**黑名单模式**（`defaultRequiresAuth: false`）
- 内部/管理 API 选择**白名单模式**（`defaultRequiresAuth: true`）
- **保持 handler 精简** — 委托给 service 层
- 使用 **`strict: true`**（默认值）— 强制一致的导出风格

### 不推荐做法 ❌

- **不要**将深层资源树压扁为长文件名 — 3 个以上连字符 → 改用目录
- **不要**在路由文件中放复杂业务逻辑 — 它们是入口，不是业务层
- **不要**在同一目录混用导出风格 — 选择一种并用 `strict: true` 强制执行
- **不要**重构控制器目录后忘记更新 `forcePublic`/`forceProtected` 规则
- **不要**在配置的 `dir` 之外创建控制器文件 — 它们不会被扫描

---

## 无文件系统访问的运行时

标准 `autoRouter` 依赖 `fs` + 动态 `import()`，这在边缘运行时（Cloudflare Workers、Deno Deploy 等）和打包后的 Node.js 应用中不可用。提供两种解决方案：

### staticAutoRouter

手动导入 handler 并以数据形式声明路由——适用于任意打包工具。

```typescript
import { staticAutoRouter } from '@chaeco/auto-router'

// 静态导入 — 适用于任意打包工具（esbuild、webpack、rolldown 等）
import getUsers from './controllers/get-users'
import getUserById from './controllers/get-[id]'
import postLogin from './controllers/post-login'

app.extend(
  staticAutoRouter({
    routes: [
      { method: 'get',  path: '/api/users',  handler: getUsers },
      { method: 'get',  path: '/api/:id',    handler: getUserById },
      { method: 'post', path: '/api/login',  handler: postLogin },
    ],
    defaultRequiresAuth: false,
    forcePublic: ['/api/login'],
  })
)
```

`staticAutoRouter` 支持与 `autoRouter` 相同的权限选项：`defaultRequiresAuth`、`forcePublic`、`forceProtected`、`logging` 和 `onLog`。路由校验（重复检测、权限解析、注册表填充）完全一致。

### Cloudflare Workers

Cloudflare Workers 需要不同的方式：它们使用 Web Platform 的 `fetch(request, env, ctx)` 签名，而非框架中间件。使用**构建时 CLI** + **`createWorkerRouter`** 来支持 Workers。

#### 步骤 1：构建时生成清单

CLI 扫描控制器目录，生成包含导入和路由定义的静态 TypeScript 文件：

```bash
npx auto-router-build-manifest ./controllers ./worker-routes.ts --prefix /api
```

生成 `worker-routes.ts`：

```typescript
// AUTO-GENERATED by @chaeco/auto-router build-manifest
import type { WorkerManifestRoute } from '@chaeco/auto-router/worker-manifest'
import handler_get_users from './controllers/get-users'
import handler_get_id from './controllers/get-[id]'
import handler_post_login from './controllers/post-login'

export const routes: WorkerManifestRoute[] = [
  { pattern: '/api/:id', method: 'GET', handler: handler_get_id },
  { pattern: '/api/login', method: 'POST', handler: handler_post_login },
  { pattern: '/api/users', method: 'GET', handler: handler_get_users },
]
```

#### 步骤 2：在 Worker 中使用 `createWorkerRouter`

```typescript
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'
import { routes } from './worker-routes'

interface Env {
  DATABASE_URL: string
  KV: KVNamespace
}

const router = createWorkerRouter<Env>({
  routes,
  notFound: (req, env, ctx) => new Response('Not Found', { status: 404 }),
  onError: (err, req, env, ctx) => {
    console.error('Handler error:', err)
    return new Response('Internal Server Error', { status: 500 })
  }
})

export default {
  fetch: router.fetch
}
```

#### Workers 的 Handler 签名

Workers handler 接收单个 `WorkerRouteContext` 参数（不是 Express 的 `req, res`）：

```typescript
import type { WorkerRouteContext } from '@chaeco/auto-router/worker-manifest'

// controllers/get-users.ts
export default async (ctx: WorkerRouteContext<Env>) => {
  const users = await ctx.env.KV.get('users')
  return { users: JSON.parse(users || '[]') }
}

// controllers/get-[id].ts
export default async (ctx: WorkerRouteContext<Env>) => {
  const { id } = ctx.params
  return { id, user: await fetchUser(id) }
}

// controllers/post-login.ts
export default async (ctx: WorkerRouteContext<Env>) => {
  const body = await ctx.req.json()
  const token = await createToken(body.email, ctx.env.DATABASE_URL)
  return new Response(JSON.stringify({ token }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}
```

**Context 结构：**

```typescript
interface WorkerRouteContext<TEnv = unknown, TCtx = ExecutionContext> {
  req: Request                          // Web Platform Request
  env: TEnv                             // Worker 环境绑定（KV、D1、secrets）
  ctx: TCtx                             // ExecutionContext (waitUntil、passThroughOnException)
  params: Record<string, string>        // 路由参数（:id、:userId 等，保留原始大小写）
  res: {                                // 响应构建器（最终结果为空时使用其正文）
    status: number
    headers: Record<string, string>
    body: string | ArrayBuffer | ReadableStream | null
  }
}
```

**中间件返回值：** 每层最多调用一次 `next()`，必须 `await` 或 `return`。第二次调用拒绝，不会再次执行下游。不调用会短路。仅 `await next()` 会透传下游结果；显式返回值优先（包括 `false` 或 `0`）。`Response` 原样返回，不合并 `ctx.res`；其他非空值使用最终的状态和响应头序列化为 JSON。显式返回 `null` 或整条链无返回值，则使用最终的 `ctx.res`（包括正文）。

**响应处理：**

Handler 可以通过三种方式返回数据（按顺序检查）：

1. **直接返回 `Response`** → 原样使用
2. **返回任意非 null/undefined 值** → 自动序列化为 JSON
3. **返回 `undefined`** → 序列化 `ctx.res` 构建器

```typescript
// 方式 1：直接返回 Response（完全控制）
export default async (ctx) => {
  return new Response('Hello', { status: 200, headers: { 'X-Custom': 'value' } })
}

// 方式 2：返回普通对象（自动转 JSON）
export default async (ctx) => {
  return { users: ['Alice', 'Bob'] }  // → JSON 响应，Content-Type: application/json
}

// 方式 3：修改 ctx.res（底层方式）
export default async (ctx) => {
  ctx.res.status = 201
  ctx.res.headers['X-Custom'] = 'value'
  ctx.res.body = 'Created'
  // 返回 undefined 触发 ctx.res 序列化
}
```

#### CLI 选项

```bash
npx auto-router-build-manifest <controllersDir> <outputFile> [options]
```

| 选项 | 默认值 | 说明 |
|------|--------|------|
| `--prefix` | `/api` | 路由前缀 |
| `--ext` | `ts` | 要扫描的文件扩展名（`ts` 或 `js`） |
| `--ignore` | — | 可重复；按名称正则忽略文件或目录 |
| `--fail-on-duplicate` | 关闭 | 发现同形路由时报错，不写文件 |

**示例：**

```bash
# 默认：扫描 .ts 文件，前缀 /api
npx auto-router-build-manifest ./controllers ./worker-routes.ts

# 自定义前缀
npx auto-router-build-manifest ./controllers ./routes.ts --prefix /v1

# 扫描 .js 文件而非 .ts
npx auto-router-build-manifest ./controllers ./routes.js --prefix /api --ext js
```

#### Workers 中的权限

**`createWorkerRouter` 不集成权限解析**（`defaultRequiresAuth`、`forcePublic`、`forceProtected`）。Workers 的权限是应用层逻辑——handler 直接接收 `env`（包含 secrets/KV/D1），因此在 handler 内部或通过包装器实现权限逻辑：

```typescript
// 包装器模式实现权限
function requireAuth<TEnv>(
  handler: (ctx: WorkerRouteContext<TEnv>) => Promise<any>
) {
  return async (ctx: WorkerRouteContext<TEnv>) => {
    const token = ctx.req.headers.get('Authorization')?.replace('Bearer ', '')
    if (!token || !(await verifyToken(token, ctx.env))) {
      return new Response('Unauthorized', { status: 401 })
    }
    return handler(ctx)
  }
}

// 使用
export default requireAuth(async (ctx) => {
  return { secret: 'data' }
})
```

#### 为什么不在 Workers 中使用 `staticAutoRouter`？

`staticAutoRouter` 设计用于**框架中间件**（Hono、Koa、Express），这些框架使用 `app.get(path, handler)` 注册。Workers 使用 Web Platform 标准定义的 **`fetch(req, env, ctx)` 签名**——没有中间件栈，没有 `app` 对象。`createWorkerRouter` 匹配此签名，并提供针对 Workers 执行模型优化的零依赖路由。

#### 性能特征

匹配按顺序线性扫描，构造清单与请求分派分开。见[可复现的实测基线](docs/benchmarks.md)：分别测 Node 扫描/注册与 Worker 首条、末条和未命中，不设通用路由数上限。

#### 部署示例

完整 Workers 项目结构：

```
my-worker/
├── src/
│   ├── index.ts              # Worker 入口
│   ├── worker-routes.ts      # 生成的清单（gitignore 或提交）
│   └── controllers/
│       ├── get-users.ts
│       ├── get-[id].ts
│       └── post-login.ts
├── wrangler.toml
├── package.json
└── tsconfig.json
```

**wrangler.toml：**

```toml
name = "my-api"
main = "src/index.ts"
compatibility_date = "2024-01-01"

[build]
command = "npm run build"

# 环境变量（secrets 通过 `wrangler secret put` 设置）
[vars]
ENVIRONMENT = "production"

# KV、D1、R2 绑定（按需）
[[kv_namespaces]]
binding = "CACHE"
id = "your-kv-namespace-id"
```

**package.json scripts：**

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
    "wrangler": "^3.60.0",
    "typescript": "^5.5.0"
  },
  "dependencies": {
    "@chaeco/auto-router": "^0.2.0"
  }
}
```

**src/index.ts：**

```typescript
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'
import { routes } from './worker-routes'

export interface Env {
  CACHE: KVNamespace
  DATABASE_URL: string
}

const router = createWorkerRouter<Env>({
  routes,
  notFound: (req) => new Response(`Not Found: ${new URL(req.url).pathname}`, { status: 404 }),
  onError: (err, req) => {
    console.error('Request failed:', err)
    return new Response('Internal Server Error', { status: 500 })
  }
})

export default {
  fetch: router.fetch
}
```

**部署流程：**

```bash
# 1. 生成路由清单
npm run build:routes

# 2. 本地测试
npm run dev
# → http://localhost:8787

# 3. 部署到生产环境
npm run deploy
# → https://my-api.your-subdomain.workers.dev
```

**文件变更时自动重新生成清单：**

为开发环境添加 `watch` 脚本：

```json
{
  "scripts": {
    "watch:routes": "nodemon --watch src/controllers -e ts --exec 'npm run build:routes'",
    "dev:watch": "concurrently \"npm run watch:routes\" \"wrangler dev\""
  }
}
```

---

## API 参考

### `autoRouter(options)`

工厂函数。返回异步插件函数 `(app) => Promise<void>`，用于 `app.extend()`。

**选项：**

| 选项 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `dir` | `string` | `'./controllers'` | 控制器目录路径 |
| `prefix` | `string \| string[]` | `'/api'` | 路由前缀；传 `''` 表示无前缀 |
| `defaultRequiresAuth` | `boolean` | `false` | 全局默认权限 |
| `forcePublic` | `string[]` | — | 始终公开的路由规则 |
| `forceProtected` | `string[]` | — | 始终受保护的路由规则 |
| `strict` | `boolean` | `true` | 严格导出校验 |
| `logging` | `boolean` | `true` | 控制台日志输出 |
| `onLog` | `(level, message) => void` | — | 自定义日志接收器 |

`options` 也可以是上述配置的**数组**，用于合并式多配置。

### `staticAutoRouter(options)`

适用于无文件系统访问权限的运行时。接收静态导入的路由，而非扫描目录。

**选项：**

| 选项 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `routes` | `StaticRoute[]` | **必填** | `{ method, path, handler }` 数组 |
| `defaultRequiresAuth` | `boolean` | `false` | 全局默认权限 |
| `forcePublic` | `string[]` | — | 始终公开的路由规则 |
| `forceProtected` | `string[]` | — | 始终受保护的路由规则 |
| `logging` | `boolean` | `true` | 控制台日志输出 |
| `onLog` | `(level, message) => void` | — | 自定义日志接收器 |

**`StaticRoute`：**

```typescript
interface StaticRoute {
  method: string    // 'get'、'post'、'put'、'delete'、'patch'
  path: string      // '/api/users'、'/api/:id'
  handler: any      // async function 或 createHandler() 结果
}
```

### `createWorkerRouter(options)`

适用于 Cloudflare Workers 和其他使用 Web Platform `fetch(request, env, ctx)` 的运行时。返回带有 `fetch` 方法的路由器。

**选项：**

| 选项 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `routes` | `WorkerManifestRoute[]` | **必填** | 路由数组（来自生成的清单） |
| `onDuplicate` | `(kept, skipped) => void` | 警告 | 构造时调用，可抛错以拒绝清单 |
| `notFound` | `(req, env, ctx) => Response \| Promise<Response>` | `404 'Not Found'` | 自定义 404 处理器 |
| `onError` | `(err, req, env, ctx) => Response \| Promise<Response>` | `500 'Internal Server Error'` | 自定义错误处理器 |

**`WorkerManifestRoute`：**

```typescript
interface WorkerManifestRoute<TEnv = unknown, TCtx = ExecutionContext> {
  pattern: string   // Express 风格路径：'/api/users/:id'
  method: string    // 'GET'、'POST' 等
  handler: unknown  // 路由 handler 函数或 createHandler 结果
  middlewares?: RouteMiddleware<WorkerRouteContext<TEnv, TCtx>>[]
}
```

**`WorkerRouteContext`：**

```typescript
interface WorkerRouteContext<TEnv = unknown, TCtx = ExecutionContext> {
  req: Request
  env: TEnv
  ctx: TCtx
  params: Record<string, string>
  res: {
    status: number
    headers: Record<string, string>
    body: string | ArrayBuffer | ReadableStream | null
  }
}
```

**清单生成 CLI：**

```bash
npx auto-router-build-manifest <controllersDir> <outputFile> [--prefix /api] [--ext ts] [--ignore <regex>]... [--fail-on-duplicate]
```

完整用法见 [Cloudflare Workers](#cloudflare-workers) 章节。

### `createHandler(handler, meta?, middlewares?)`

```typescript
createHandler<TCtx = any, TRes = void, TMeta extends object = RouteMeta>(
  handler: RouteHandler<TCtx, TRes>,
  meta?: TMeta & Pick<RouteMeta, 'requiresAuth' | 'description'>,
  middlewares?: RouteMiddleware<TCtx>[]
): RouteConfig<TCtx, TRes, TMeta>
```

为 handler 函数附加元数据。空对象 `{}` 的 meta 会被归一化为 `undefined`，空数组 `[]` 的 middlewares 会被归一化为 `undefined`。

**`RouteMeta` 字段：**

| 字段 | 类型 | 说明 |
|------|------|------|
| `requiresAuth` | `boolean` | 兼容分类标记，不执行认证 |
| `description` | `string` | 路由描述 |
| `[key: string]` | `unknown` | 任意自定义元数据 |

**`RouteMiddleware`：**

```typescript
type RouteMiddleware<TCtx = any> =
  (ctx: TCtx, next: () => Promise<any> | any) => Promise<any> | any
```

Koa/Hoa 风格路由级中间件，注册在 handler 之前 —— 见[方式 3](#方式-3createhandler--路由级中间件)。

### `isRouteConfig(obj)`

```typescript
isRouteConfig(obj: any): obj is RouteConfig
```

若 `obj` 由 `createHandler()` 创建则返回 `true`。用于类型窄化。

### 导出类型

```typescript
export type { RouteHandler, RouteMeta, RouteConfig, RouteInfo, AppRoutesRegistry } from '@chaeco/auto-router'
export type { StaticRoute, StaticAutoRouterOptions } from '@chaeco/auto-router'
export type { WorkerManifestRoute, WorkerRouteContext, WorkerRouterOptions } from '@chaeco/auto-router/worker-manifest'
```

---

## 许可证

MIT — 详见 [LICENSE](LICENSE)。
