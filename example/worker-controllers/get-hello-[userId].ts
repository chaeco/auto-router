import { createHandler } from '@chaeco/auto-router'
import type { WorkerRouteContext } from '@chaeco/auto-router/worker-manifest'

export default createHandler(
  (ctx: WorkerRouteContext) => new Response('Hello ' + ctx.params.userId, {
    status: 201, headers: { 'x-controller': 'packed' },
  }),
  { audit: true },
  [async (_, next) => { await next() }],
)
