// GET /api/admin/users — admin: list all users. `roles` is application metadata
// carried through the registry; enforcement lives in app.ts, not in the router.
import { createHandler } from '@chaeco/auto-router'

export default createHandler(
  async (ctx: any) => {
    ctx.res.body = {
      users: [
        { id: 1, name: 'Alice', role: 'admin' },
        { id: 2, name: 'Bob', role: 'user' },
      ],
    }
  },
  { description: 'List every user', roles: ['admin'] }
)
