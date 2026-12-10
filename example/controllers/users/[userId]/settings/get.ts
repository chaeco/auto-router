import { createHandler } from '@chaeco/auto-router'
// Application middleware, not a router auth feature. The demo session is injected at startup.
export default createHandler(async (ctx: any) => {
  ctx.res.body = { userId: ctx.req.params.userId, theme: 'dark', notifications: true }
}, { requiresAuth: true }, [async (ctx, next) => {
  const session = process.env.EXAMPLE_SETTINGS_SESSION
  if (!session || ctx.req.get('authorization') !== 'Bearer ' + session) {
    ctx.res.status = 401
    return
  }
  await next()
}])
