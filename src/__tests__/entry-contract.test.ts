import { resolve } from 'node:path'
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, createHandler, staticAutoRouter, type AppLike } from '../index'
import { createWorkerRouter } from '../worker-manifest'

import byId from '../../__tests__/contract-controllers/get-items-[itemId].js'
import shadow from '../../__tests__/contract-controllers/get-items-[slug].js'
import featured from '../../__tests__/contract-controllers/items/get-featured.js'
import broken from '../../__tests__/contract-controllers/get-broken.js'
import fail from '../../__tests__/contract-controllers/get-error.js'

const dir = resolve('__tests__/contract-controllers')
const routes = [
  { method: 'GET', path: '/api/items/:itemId', handler: byId },
  { method: 'GET', path: '/api/items/:slug', handler: shadow },
  { method: 'GET', path: '/api/items/featured', handler: featured },
  { method: 'GET', path: '/api/error', handler: fail },
  { method: 'GET', path: '/api/broken', handler: broken },
]

function hoaHost() {
  const app = new Hoa().extend(router())
  app.use(async (ctx, next) => {
    try { await next() } catch (error) {
      ctx.res.status = 422
      ctx.res.body = (error as Error).message
    }
  })
  return app as Hoa & AppLike
}

// Hoa 0.4 and its router require Node 20+. The package itself still targets 18+.
const hostSuite = Number(process.versions.node.split('.')[0]) >= 20 ? describe : describe.skip
hostSuite('entry contract on the same controllers', () => {
  it.each(['dynamic', 'static', 'worker'])('%s: matches, parameters, middleware, metadata and errors', async kind => {
    const logs: string[] = []
    const onLog = (level: string, message: string) => { if (level === 'error') logs.push(message) }
    let fetchRoute: (req: Request) => Promise<Response>
    if (kind === 'worker') {
      const worker = createWorkerRouter({
        routes: routes.map(r => ({ ...r, pattern: r.path })),
        onDuplicate: (kept, skipped) => logs.push('duplicate: ' + kept.pattern + ' / ' + skipped.pattern),
        onError: error => new Response((error as Error).message, { status: 422 }),
      })
      expect(logs).toEqual(['duplicate: /api/items/:itemId / /api/items/:slug'])
      fetchRoute = req => worker.fetch(req, {}, {})
    } else {
      const app = hoaHost()
      await (kind === 'dynamic' ? autoRouter({ dir, onLog }) : staticAutoRouter({ routes, onLog }))(app)
      expect(app.$routes!.all.find(r => r.path.endsWith(':itemId'))?.meta).toEqual({ audit: 'by id' })
      expect(app.$routes!.all).toHaveLength(3)
      expect(logs.join('\n')).toMatch(/Duplicate route/)
      expect(logs.join('\n')).toContain('broken')
      fetchRoute = app.fetch
    }

    for (const [url, name, params] of [
      ['featured', 'featured', {}], ['Jane%20Doe', 'by id', { itemId: 'Jane Doe' }],
    ] as const) {
      const res = await fetchRoute(new Request('http://test/api/items/' + url))
      expect(res.status).toBe(201)
      expect(await res.json()).toEqual({ name, params, hasMeta: false,
        trace: ['outer:in', 'inner:in', 'handler', 'inner:out', 'outer:out'] })
    }
    const error = await fetchRoute(new Request('http://test/api/error'))
    expect([error.status, await error.text()]).toEqual([422, 'controller error'])
    const invalid = await fetchRoute(new Request('http://test/api/broken'))
    if (kind === 'worker') {
      expect(invalid.status).toBe(422)
      expect(await invalid.text()).toContain('not a function')
    } else {
      expect(invalid.status).toBe(404)
    }
  })

  it('sorts merged configs together but never moves an earlier install on the host', async () => {
    const params = { dir, logging: false, ignore: ['featured', 'slug', 'broken', 'error'] }
    const literal = { dir, logging: false, ignore: ['\\[', 'broken', 'error'] }
    const req = new Request('http://test/api/items/featured')

    const merged = hoaHost()
    await autoRouter([params, literal])(merged)
    expect((await (await merged.fetch(req)).json()).name).toBe('featured')

    const sequential = hoaHost()
    await autoRouter(params)(sequential)
    await autoRouter(literal)(sequential)
    await staticAutoRouter({ logging: false, routes: [
      { method: 'get', path: '/api/items/:anotherName', handler: () => 'duplicate' },
    ] })(sequential)
    expect(sequential.$routes!.all.map(r => r.path)).toEqual(['/api/items/:itemId', '/api/items/featured'])
    expect((await (await sequential.fetch(req)).json()).name).toBe('by id')
  })
})

it('adding application metadata preserves public, protected, overlapping and inherited groups', async () => {
  const handler = () => {}
  async function install(migrated: boolean) {
    const app: AppLike = { get() {} }
    await staticAutoRouter({
      defaultRequiresAuth: true, forcePublic: ['/health', '/staff'], forceProtected: ['/staff', '/signup'],
      logging: false, routes: [
        { method: 'GET', path: '/health', handler },
        { method: 'GET', path: '/staff', handler: migrated ? createHandler(handler, { audit: 'staff' }) : handler },
        { method: 'GET', path: '/signup', handler: createHandler(handler,
          migrated ? { access: 'public', requiresAuth: false } : { requiresAuth: false }) },
        { method: 'GET', path: '/inherited', handler },
      ],
    })(app)
    return app.$routes!
  }
  const before = await install(false)
  const after = await install(true)
  expect(after.publicRoutes).toEqual(before.publicRoutes)
  expect(after.protectedRoutes).toEqual(before.protectedRoutes)
  expect(after.publicRoutes.map(r => r.path)).toEqual(['/health', '/signup'])
  expect(after.protectedRoutes.map(r => r.path)).toEqual(['/inherited', '/staff'])
  expect(after.all.find(r => r.path === '/inherited')).toEqual({ method: 'GET', path: '/inherited', requiresAuth: true })
  expect(after.all.find(r => r.path === '/staff')?.meta).toEqual({ audit: 'staff' })
})
