import { autoRouter, createHandler, staticAutoRouter } from '@chaeco/auto-router'
import type { AppLike, AppRoutesRegistry, RouteConfig, RouteInfo } from '@chaeco/auto-router'
import type { WorkerManifestRoute, WorkerRouteContext } from '@chaeco/auto-router/worker-manifest'

type Ctx = { id: string }
type Res = { send(text: string): void }
interface Policy { access: 'public' | 'member'; audit: boolean }
type IsAny<T> = 0 extends (1 & T) ? true : false

const inferred = createHandler((ctx: Ctx) => ctx.id, { audit: { enabled: true } })
const audit = inferred.meta!.audit.enabled
const bool: boolean = audit
const notAny: IsAny<typeof audit> = false
// @ts-expect-error inferred audit is not a string
const badRead: string = audit

const legacy: RouteConfig<Ctx, Res> = createHandler<Ctx, Res>((req, res) => res.send(req.id), { requiresAuth: true })
const typed = createHandler<Ctx, void, Policy>(ctx => ctx.id, { access: 'member', audit: true, description: 'profile' })
// @ts-expect-error application policy, not an arbitrary string
createHandler<Ctx, void, Policy>(ctx => ctx.id, { access: 'memebr', audit: true })
// @ts-expect-error compatibility fields retain their types
createHandler(ctx => ctx, { requiresAuth: 'yes' })

declare const registry: AppRoutesRegistry<Policy>
declare const app: AppLike<Policy>
const route: RouteInfo<Policy> = registry.all[0]
const access: Policy['access'] | undefined = route.meta?.access
const flag: boolean | undefined = app.$routes?.all[0].meta?.audit
// @ts-expect-error no undeclared business field on a typed registry
route.meta?.roles
autoRouter({ logging: false })(app)
staticAutoRouter({ routes: [{ method: 'get', path: '/', handler: typed }] })(app)

const worker: WorkerManifestRoute<{ message: string }> = {
  method: 'GET', pattern: '/', handler: (ctx: WorkerRouteContext<{ message: string }>) => ctx.env.message,
}
