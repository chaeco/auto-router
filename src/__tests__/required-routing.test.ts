import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autoRouter } from '../auto-router'
import { staticAutoRouter } from '../static-router'
import { createWorkerRouter } from '../worker-manifest'

const requiredRoutes = [{ method: 'get', path: '/api/:id' }]

test('rejects only an unsatisfied required shape, after host acceptance and duplicate fallback', async () => {
  const routes = ['/api/:slug', '/api/:item'].map(path => ({ method: 'get', path, handler: () => null }))
  const install = staticAutoRouter({ routes, logging: false, requiredRoutes })
  const fail = { get: async () => { throw new Error('host rejected') } }
  await expect(install(fail)).rejects.toThrow('Missing required route(s): GET /api/:')
  await expect(staticAutoRouter({ routes, logging: false })(fail)).resolves.toBeUndefined()
  const recovered = { get: (path: string) => { if (path.endsWith('slug')) throw new Error('first failed') } }
  await expect(install(recovered)).resolves.toBeUndefined()
})

test('invalid configuration and malformed handlers cannot satisfy a required route', async () => {
  expect(() => staticAutoRouter({ routes: [], requiredRoutes: [{ method: 'GET', path: 'relative' }] })).toThrow('absolute path')
  const install = staticAutoRouter({ routes: [{ method: 'get', path: '/api/:x', handler: { handler: () => true, middlewares: [42] } }], requiredRoutes, logging: false })
  await expect(install({ get: () => true })).rejects.toThrow('Missing required route')
})

test('empty directory and invalid Node exports reject only if a required route remains missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'router-required-'))
  try {
    const validate = () => autoRouter({ dir, logging: false, requiredRoutes })({ get: () => true })
    await expect(validate()).rejects.toThrow('Missing required route')
    writeFileSync(join(dir, 'get-[slug].js'), 'module.exports = false')
    await expect(validate()).rejects.toThrow('Missing required route')
    writeFileSync(join(dir, 'get-[id].js'), 'module.exports = () => true')
    await expect(validate()).resolves.toBeUndefined()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('literal Unicode wins, equivalent spellings deduplicate, encoded slash remains a single parameter', async () => {
  const literal = '/资料'
  const duplicates: string[] = []
  const router = createWorkerRouter({
    validateHandlers: true, onDuplicate: (_kept, skipped) => { duplicates.push(skipped.pattern) },
    routes: [
      { pattern: '/:id', method: 'GET', handler: (ctx: {params: {id: string}}) => new Response(ctx.params.id) },
      { pattern: literal, method: 'GET', handler: () => new Response('literal') },
      { pattern: encodeURI(literal), method: 'GET', handler: null },
    ],
  })
  const text = async (path: string) => (await router.fetch(new Request('https://example.test' + path), {}, {})).text()
  expect(duplicates).toEqual([encodeURI(literal)])
  expect(await text(literal)).toBe('literal')
  expect(await text(encodeURI(literal).toLowerCase())).toBe('literal')
  expect(await text('/a%2Fb')).toBe('a/b')
  expect(await text('/a%252Fb')).toBe('a%2Fb')
  expect(await text('/%FF')).toBe('Not Found')
})

test('invalid selected Worker handler or middleware can block construction', () => {
  expect(() => createWorkerRouter({ routes: [{ method: 'GET', pattern: '/x', handler: 1 }], validateHandlers: true })).toThrow('Handler for GET /x')
  expect(() => createWorkerRouter({ routes: [{ method: 'POST', pattern: '/y', handler: () => null, middlewares: [false as never] }], validateHandlers: true })).toThrow('Invalid middleware chain for POST /y')
})
