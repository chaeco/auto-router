import { fileURLToPath } from 'node:url'
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'
import { hasSession } from './session.js'

const app = new Hoa().extend(router()) as Hoa & AppLike

// The router only registers routes; authentication is this application's own
// middleware. Hoa runs middleware in registration order and every route is
// itself a middleware, so a guard installed before autoRouter() runs ahead of
// every route handler.
//
// This demo guards whole path areas. A real app can compare ctx.req.routePath
// instead, read state populated by an earlier authentication middleware, or
// invert the rule into an allowlist. `check.mjs` mints EXAMPLE_SETTINGS_SESSION
// for one run.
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

await autoRouter({
  dir: fileURLToPath(new URL('./controllers', import.meta.url)),
  prefix: '/api',
})(app)

export default app
