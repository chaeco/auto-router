// POST /api/auth/refresh — public auth endpoint: not under a guarded prefix,
// so the application middleware in app.ts lets anonymous callers through.
export default async (ctx: any) => {
  ctx.res.body = { success: true, token: 'refreshed-jwt-token' }
}
