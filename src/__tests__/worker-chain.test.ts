import { jest } from '@jest/globals'
import { createWorkerRouter, type WorkerManifestRoute, type WorkerRouteContext } from '../worker-manifest'

type Middleware = NonNullable<WorkerManifestRoute['middlewares']>[number]

function request(middlewares: Middleware[], handler: (ctx: WorkerRouteContext) => unknown) {
  const router = createWorkerRouter({
    routes: [{ pattern: '/items', method: 'POST', middlewares, handler }],
    onError: err => new Response(String(err), { status: 500 }),
  })
  return router.fetch(new Request('http://worker/items', { method: 'POST' }), {}, {})
}

const pass: Middleware = async (_, next) => { await next() }
const forward: Middleware = (_, next) => next()
const reply = () => new Response('created', { status: 201, headers: { 'x-result': 'handler' } })

describe('Worker middleware response contract', () => {
  it.each([
    ['return next()', forward],
    ['await next()', pass],
  ] as const)('%s preserves the downstream Response across outer layers', async (_, middleware) => {
    const res = await request([pass, middleware], reply)
    expect([res.status, res.headers.get('x-result'), await res.text()]).toEqual([201, 'handler', 'created'])
  })

  it('explicit outer return overrides the downstream result', async () => {
    const res = await request([pass, async (_, next) => {
      await next()
      return new Response('replaced', { status: 202, headers: { 'x-result': 'outer' } })
    }], reply)
    expect([res.status, res.headers.get('x-result'), await res.text()]).toEqual([202, 'outer', 'replaced'])
  })

  it('short-circuits with a Response without running the handler', async () => {
    const handle = jest.fn(reply)
    const res = await request([pass, () => new Response('blocked', { status: 403, headers: { 'x-result': 'guard' } })], handle)
    expect([res.status, res.headers.get('x-result'), await res.text()]).toEqual([403, 'guard', 'blocked'])
    expect(handle).not.toHaveBeenCalled()
  })

  it('uses final ctx.res when no layer returns a value', async () => {
    const res = await request([async (ctx, next) => {
      await next()
      ctx.res.status = 203
      ctx.res.headers['x-result'] = 'ctx'
    }], ctx => { ctx.res.body = 'written' })
    expect([res.status, res.headers.get('x-result'), await res.text()]).toEqual([203, 'ctx', 'written'])
  })

  it('preserves falsy JSON results and treats explicit null as a ctx.res response', async () => {
    const json = await request([pass], ctx => {
      ctx.res.status = 206
      return false
    })
    expect([json.status, json.headers.get('content-type'), await json.json()]).toEqual([206, 'application/json', false])
    const res = await request([async (ctx, next) => {
      await next()
      ctx.res.body = 'ctx override'
      return null
    }], reply)
    expect(await res.text()).toBe('ctx override')
  })

  it('allows middleware to handle a downstream rejection without replaying it', async () => {
    const res = await request([async (ctx, next) => {
      try { await next() } catch { ctx.res.status = 422; ctx.res.body = 'handled' }
    }], () => { throw new Error('invalid') })
    expect([res.status, await res.text()]).toEqual([422, 'handled'])
  })

  it.each([
    ['sequential', async (_, next) => { await next(); await next() }],
    ['concurrent', async (_, next) => { await Promise.all([next(), next()]) }],
  ] as [string, Middleware][])('rejects %s re-entry without repeating the write', async (_, twice) => {
    let writes = 0
    const res = await request([pass, twice], async () => { writes++; await Promise.resolve(); return reply() })
    expect(writes).toBe(1)
    expect(res.status).toBe(500)
    expect(await res.text()).toMatch(/next\(\) called multiple times/)
  })
})

describe('Worker identity uses the same segments as matching', () => {
  it('warns by default and lets CI reject hand-written manifests during construction', () => {
    const routes = ['/books', '/books/'].map(pattern => ({ pattern, method: 'GET', handler: reply }))
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      createWorkerRouter({ routes })
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('kept /books, skipped /books/'))
      expect(() => createWorkerRouter({ routes, onDuplicate: () => { throw new Error('conflict') } })).toThrow('conflict')
    } finally { warn.mockRestore() }
  })

  it('reports equivalent patterns, keeps original param spelling and separates methods and literals', async () => {
    const duplicates: string[] = []
    const route = (pattern: string, method: string, name: string) => ({
      pattern, method, handler: (ctx: WorkerRouteContext) => ({ name, params: ctx.params }),
    })
    const router = createWorkerRouter({
      routes: [
        route('/users//:userId/', 'get', 'first'), route('/users/:id', 'GET', 'skipped'),
        route('/users/:other.txt', 'get', 'also skipped'), // any colon-leading segment is one Worker param
        route('/Users/:id', 'GET', 'case'), route('/users/:id', 'POST', 'post'),
        route('/users', 'GET', 'literal'), route('/users/', 'GET', 'skipped literal'),
        route('/', 'GET', 'root'), route('///', 'GET', 'skipped root'),
      ],
      onDuplicate: (kept, skipped) => { duplicates.push(kept.pattern + ' -> ' + skipped.pattern) },
    })
    expect(duplicates).toEqual(['/users//:userId/ -> /users/:id', '/users//:userId/ -> /users/:other.txt',
      '/users -> /users/', '/ -> ///'])
    for (const [path, method, name, params] of [
      ['/users//42/', 'GET', 'first', { userId: '42' }], ['/Users/42', 'GET', 'case', { id: '42' }],
      ['/users/42', 'POST', 'post', { id: '42' }], ['/users///', 'GET', 'literal', {}], ['///', 'GET', 'root', {}],
    ] as const) {
      const res = await router.fetch(new Request('http://worker' + path, { method }), {}, {})
      expect(await res.json()).toEqual({ name, params })
    }
  })
})

describe('Worker response boundaries', () => {
  it.each(['content-type', 'CONTENT-TYPE', 'Content-Type'])('honors an explicit %s without appending a second MIME type', async name => {
    const res = await request([async (ctx, next) => {
      await next()
      ctx.res.headers[name] = 'application/problem+json'
      ctx.res.headers['x-request'] = 'example'
    }], () => ({ title: 'example' }))
    expect(res.headers.get('content-type')).toBe('application/problem+json')
    expect(res.headers.get('x-request')).toBe('example')
    expect(await res.json()).toEqual({ title: 'example' })
  })

  it('reports a non-serializable top-level JSON value instead of returning an empty success', async () => {
    const res = await request([], () => ({ toJSON: () => undefined }))
    expect(res.status).toBe(500)
    expect(await res.text()).toContain('Failed to serialize response as JSON')
  })

  it.each(['throw', 'reject'])('sends a notFound %s through onError once', async mode => {
    const failure = new Error('fallback unavailable')
    const onError = jest.fn(() => new Response('unavailable', { status: 503 }))
    const worker = createWorkerRouter({ routes: [], onError, notFound: () => {
      if (mode === 'throw') throw failure
      return Promise.reject(failure)
    } })
    const req = new Request('https://example.invalid/missing')
    const env = { demo: true }
    const ctx = {}
    const res = await worker.fetch(req, env, ctx)
    expect(res.status).toBe(503)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(failure, req, env, ctx)
  })
})
