import { createHandler } from '@chaeco/auto-router'
import { hasSession } from '../../../../session.js'

// Authentication is application middleware, not a router feature: this route
// attaches its own guard as the createHandler middleware chain. The same check
// is also installed globally in app.ts for the /api/admin and /api/users areas.
export default createHandler(
  async (ctx: any) => {
    ctx.res.body = { userId: ctx.req.params.userId, theme: 'dark', notifications: true }
  },
  { description: 'Notification settings of one user' },
  [async (ctx, next) => {
    if (!hasSession(ctx)) {
      ctx.res.status = 401
      ctx.res.body = { error: 'Unauthorized' }
      return
    }
    await next()
  }]
)
