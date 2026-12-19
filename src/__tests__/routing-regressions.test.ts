import { jest } from '@jest/globals'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { autoRouter } from '../auto-router'
import { generateManifest } from '../build-worker-manifest'
import type { AppLike } from '../handler'
import { staticAutoRouter } from '../static-router'
import { createWorkerRouter } from '../worker-manifest'

describe('route discovery, precedence and registration', () => {
  let root: string
  let dir: string
  beforeEach(() => {
    // Inside the ESM package so Node and Jest both load the .js fixtures as modules.
    root = mkdtempSync(join(process.cwd(), '__tests__', 'routing-'))
    dir = join(root, 'controllers')
    mkdirSync(dir)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('imports concurrently but registers in segment order across merged directories', async () => {
    const second = join(root, 'second')
    mkdirSync(second)
    const gateFile = join(root, 'gate.js')
    writeFileSync(gateFile, `
      let count = 0, open
      const ready = new Promise(resolve => { open = resolve })
      export function arrive() { if (++count === 2) open(); return ready }
      export function unblock() { open() }
    `)
    const rendezvous = "import { arrive } from '../gate.js'; await arrive();"
    writeFileSync(join(dir, 'get-[a]-[page].js'), 'export default () => 0')
    writeFileSync(join(dir, 'get-[z]-settings.js'), rendezvous + 'export default () => 1')
    writeFileSync(join(second, 'get-users-[userId].js'), rendezvous + 'await new Promise(r => setImmediate(r)); export default () => 2')
    mkdirSync(join(second, 'users'))
    writeFileSync(join(second, 'users', 'get-settings.js'), 'export default () => 3')

    const gate = await import(pathToFileURL(gateFile).href)
    let timedOut = false
    const watchdog = setTimeout(() => { timedOut = true; gate.unblock() }, 3000)
    const get = jest.fn()
    const app: AppLike = { get }
    const errors: string[] = []
    const onLog = (level: string, msg: string) => { if (level === 'error') errors.push(msg) }
    try {
      await autoRouter([{ dir, onLog }, { dir: second, onLog }])(app)
    } finally {
      clearTimeout(watchdog)
    }

    expect(errors).toEqual([])
    expect(timedOut).toBe(false)
    const expected = ['/api/users/settings', '/api/users/:userId', '/api/:z/settings', '/api/:a/:page']
    expect(get.mock.calls.map(([path]) => path)).toEqual(expected)
    expect(app.$routes!.all.map(route => route.path)).toEqual(expected)
  })

  it('uses the same left-to-right priority for static registrations and hand-written Worker routes', async () => {
    const paths = ['/:a/:page', '/:z/settings', '/users/:userId']
    const routes = paths.map(path => ({ method: 'get', path, handler: () => path }))
    const get = jest.fn()
    await staticAutoRouter({ routes, logging: false })({ get })
    expect(get.mock.calls.map(([path]) => path)).toEqual([...paths].reverse())
    expect(routes.map(route => route.path)).toEqual(paths)

    const worker = createWorkerRouter({ routes: routes.map(route => ({ ...route, pattern: route.path })) })
    for (const [request, expected] of [['/users/settings', paths[2]], ['/teams/settings', paths[1]], ['/teams/42', paths[0]]]) {
      const res = await worker.fetch(new Request('https://test.invalid' + request), {}, {})
      expect(await res.json()).toBe(expected)
    }
  })

  it.each(['dynamic', 'static'])('%s commits only accepted routes and lets the next same-shape candidate try', async kind => {
    const logs = jest.fn()
    const attempts: unknown[] = []
    const app: AppLike = {
      get(path: string) {
        attempts.push([path, app.$registeredRoutes!.size, app.$routes!.all.length])
        if (path.endsWith(':d')) throw new Error('sync registration failure')
        if (path.endsWith(':e')) return Promise.reject(new Error('async registration failure'))
      },
    }
    const options = { onLog: logs }
    if (kind === 'dynamic') {
      const marker = join(root, 'duplicate-evaluated')
      for (const [name, source] of [
        ['a', "throw new Error('import failure')"], ['b', 'export default 42'], ['c', 'export default null'],
        ['d', 'export default () => 1'], ['e', 'export default () => 2'], ['winner', 'export default () => 3'],
        ['z', `import { writeFileSync } from 'fs'; writeFileSync(${JSON.stringify(marker)}, 'ran'); export default () => 4`],
      ]) writeFileSync(join(dir, `get-[${name}].js`), source)
      await autoRouter({ dir, ...options })(app)
      expect(logs).toHaveBeenCalledWith('error', expect.stringContaining('import failure'))
      expect(existsSync(marker)).toBe(false)
    } else {
      const routes = ['a', 'b', 'd', 'e', 'winner', 'z'].map(name => ({
        method: 'GET', path: '/api/:' + name, handler: name === 'a' ? null : name === 'b' ? 42 : () => name,
      }))
      await staticAutoRouter({ routes, ...options })(app)
    }
    for (const [param, reason] of [['d', 'sync registration failure'], ['e', 'async registration failure']]) {
      expect(logs).toHaveBeenCalledWith('error', expect.stringMatching(new RegExp('Framework rejected GET /api/:' + param + '.*' + reason)))
    }
    expect(attempts).toEqual([['/api/:d', 0, 0], ['/api/:e', 0, 0], ['/api/:winner', 0, 0]])
    const entry = { method: 'GET', path: '/api/:winner' }
    expect(app.$routes).toEqual({ all: [entry] })
    expect(app.$registeredRoutes!.size).toBe(1)
    expect(logs.mock.calls.filter(([level, msg]) => level === 'info' && String(msg).startsWith('✅'))).toHaveLength(1)

    // A later plugin uses the same app-wide shape key, not the surviving parameter name.
    await staticAutoRouter({ routes: [{ method: 'get', path: '/api/:renamed', handler: () => 4 }], logging: false })(app)
    expect(attempts).toHaveLength(3)
  })

  it.each([true, false])('serializes competing registrations while the first is pending (accepted: %s)', async accept => {
    let settle!: () => void
    const pending = new Promise<void>((resolve, reject) => {
      settle = () => accept ? resolve() : reject(new Error('rejected'))
    })
    const get = jest.fn((path: string) => path === '/:first' ? pending : undefined)
    const app: AppLike = { get }
    const install = (path: string) => staticAutoRouter({ routes: [{ method: 'get', path, handler: () => path }], logging: false })(app)
    const first = install('/:first')
    const second = install('/:second')
    const keysWhilePending = app.$registeredRoutes!.size
    settle()
    await Promise.all([first, second])
    expect(keysWhilePending).toBe(0)
    expect(get.mock.calls.map(([path]) => path)).toEqual(accept ? ['/:first'] : ['/:first', '/:second'])
    expect(app.$routes!.all.map(route => route.path)).toEqual([accept ? '/:first' : '/:second'])
  })

  it('follows directory aliases, prunes ancestor cycles, and applies directory ignores to links', async () => {
    const target = join(root, 'target')
    mkdirSync(target)
    writeFileSync(join(target, 'get-entry.js'), 'export default () => 1')
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    for (const name of ['alpha', 'beta', 'ignored']) symlinkSync(target, join(dir, name), linkType)
    symlinkSync(dir, join(target, 'back'), linkType)
    const ignore = [{ pattern: '^ignored$', type: 'dir' as const }]
    const get = jest.fn()
    await autoRouter({ dir, ignore, logging: false })({ get })
    const paths = ['/api/alpha/entry', '/api/beta/entry']
    expect(get.mock.calls.map(([path]) => path)).toEqual(paths)

    const manifest = generateManifest({ controllersDir: dir, outputFile: join(root, 'routes.ts'), prefix: '/api', ext: 'js', ignore })
    expect(manifest.match(/{ pattern:/g)).toHaveLength(2)
    for (const path of paths) expect(manifest).toContain(JSON.stringify(path))
  })

  it('takes the route name from the symlink, not the target file', async () => {
    const target = join(root, 'implementation.js')
    writeFileSync(target, 'export default () => 1')
    try {
      symlinkSync(target, join(dir, 'get-linked.js'), 'file')
    } catch (err) {
      if (process.platform === 'win32' && (err as NodeJS.ErrnoException).code === 'EPERM') {
        console.warn('File-symlink assertion unavailable: Windows denied symlink creation')
        return
      }
      throw err
    }
    const get = jest.fn()
    await autoRouter({ dir, logging: false })({ get })
    expect(get).toHaveBeenCalledWith('/api/linked', expect.any(Function))
    const manifest = generateManifest({ controllersDir: dir, outputFile: join(root, 'routes.ts'), prefix: '/api', ext: 'js' })
    expect(manifest).toContain('"./controllers/get-linked"')
    expect(manifest).toContain('pattern: "/api/linked"')
  })

  it('imports the generated manifest with colliding aliases and escaped literal values', async () => {
    const controllersDir = join(root, '.controllers')
    mkdirSync(controllersDir)
    const names = ['a-b', 'a_b', 'a_b_2', "O'Brien"]
    for (const name of names) {
      writeFileSync(join(controllersDir, 'get-' + name + '.ts'), 'export default () => ' + JSON.stringify(name))
    }
    const prefix = "/v'1\"\\quoted\r\n\t\u2028\u2029"
    const outputFile = join(root, 'routes.ts')
    const manifest = generateManifest({ controllersDir, outputFile, prefix, ext: 'ts' })
    const ids = Array.from(manifest.matchAll(/^import (handler_\w+) from /gm), m => m[1])
    expect(new Set(ids).size).toBe(names.length)
    expect(manifest).toBe(generateManifest({ controllersDir, outputFile, prefix, ext: 'ts' }))

    writeFileSync(outputFile, manifest)
    const { routes } = await import(pathToFileURL(outputFile).href)
    expect(routes.map((r: { pattern: string; method: string; handler: () => string }) =>
      [r.pattern, r.method, r.handler()]
    )).toEqual([...names].sort().map(name => [prefix + '/' + name, 'GET', name]))
  })

  it('registers a method-only controller at / when mounted without a prefix', async () => {
    writeFileSync(join(dir, 'get.js'), 'export default () => 1')
    const app: AppLike = { get: jest.fn() }
    await autoRouter({ dir, prefix: '', logging: false })(app)
    expect(app.$routes!.all).toEqual([{ method: 'GET', path: '/' }])
    const manifest = generateManifest({ controllersDir: dir, outputFile: join(root, 'routes.ts'), prefix: '', ext: 'js' })
    expect(manifest).toContain('pattern: "/"')
  })

  it.each(['mjs', 'route.mjs'])('uses the entire configured .%s suffix when deriving routes', ext => {
    const names = ['get', 'post-news.v2', 'get-items-[itemId]']
    for (const name of names) writeFileSync(join(dir, name + '.' + ext), 'export default () => 1')
    const manifest = generateManifest({ controllersDir: dir, outputFile: join(root, 'routes.ts'), prefix: '/api', ext })
    expect(manifest).toContain('pattern: "/api", method: "GET"')
    expect(manifest).toContain('pattern: "/api/news.v2", method: "POST"')
    expect(manifest).toContain('pattern: "/api/items/:itemId", method: "GET"')
    expect(manifest).toContain('"./controllers/get-items-[itemId].' + ext + '"')
  })
})
