import { createHandler } from '@chaeco/auto-router'

// One controller used by a real Hoa host and by the Fetch router.
// Parameter location is a host detail, not something auto-router translates.
export function item(name) {
  return createHandler(ctx => {
    ctx.trace.push('handler')
    ctx.res.status = 201
    ctx.res.body = JSON.stringify({ name, params: ctx.params ?? ctx.req.params, hasMeta: 'meta' in ctx })
  }, { audit: name }, [
    async (ctx, next) => {
      ctx.trace = ['outer:in']
      await next()
      ctx.trace.push('outer:out')
      ctx.res.body = JSON.stringify({ ...JSON.parse(ctx.res.body), trace: ctx.trace })
    },
    async (ctx, next) => { ctx.trace.push('inner:in'); await next(); ctx.trace.push('inner:out') },
  ])
}
