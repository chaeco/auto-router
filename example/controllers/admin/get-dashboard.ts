// GET /api/admin/dashboard — admin area; app.ts guards /api/admin/ before routing.
import { createHandler } from '@chaeco/auto-router'

export default createHandler(
  async (ctx: any) => {
    ctx.res.body = {
      stats: { totalUsers: 1024, activeUsers: 567 },
      system: { status: 'healthy', uptime: '7d 12h' },
    }
  },
  { description: 'Admin dashboard', audit: true }
)
