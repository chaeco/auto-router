import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { autoRouter } from '../auto-router'
import { staticAutoRouter } from '../static-router'

/**
 * These tests exercise dispatch, not just the shape of the registration list:
 * a registered handler is actually selected for a URL, and the params object
 * handed to it uses the declared parameter names.
 */

interface RegisteredRoute {
  method: string
  path: string
  handler: (ctx: { params: Record<string, string> }) => unknown
}

function createRecordingApp() {
  const routes: RegisteredRoute[] = []
  const app: Record<string, any> = { routes }

  for (const method of ['get', 'post', 'put', 'delete', 'patch']) {
    app[method] = (path: string, ...args: unknown[]) => {
      routes.push({
        method: method.toUpperCase(),
        path,
        handler: args[args.length - 1] as RegisteredRoute['handler'],
      })
    }
  }

  return app
}

/** Express-like first-match dispatch over the routes in registration order. */
async function dispatch(routes: RegisteredRoute[], method: string, pathname: string) {
  const requestSegments = pathname.split('/').filter(Boolean)

  for (const route of routes) {
    if (route.method !== method) continue
    const patternSegments = route.path.split('/').filter(Boolean)
    if (patternSegments.length !== requestSegments.length) continue

    const params: Record<string, string> = {}
    let matched = true
    for (let i = 0; i < patternSegments.length; i++) {
      const patternSegment = patternSegments[i]
      if (patternSegment.startsWith(':')) {
        params[patternSegment.slice(1)] = decodeURIComponent(requestSegments[i])
      } else if (patternSegment !== requestSegments[i]) {
        matched = false
        break
      }
    }

    if (matched) {
      return { route: route.path, params, value: await route.handler({ params }) }
    }
  }

  return null
}

describe('real dispatch priority (dynamic loader)', () => {
  let root: string
  let controllers: string

  beforeEach(() => {
    // Under the ESM package so Node/Jest load the .js fixtures as modules.
    root = mkdtempSync(join(process.cwd(), '__tests__', 'dispatch-priority-'))
    controllers = join(root, 'controllers')
    mkdirSync(controllers)
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  async function registerControllers() {
    // Slower imports belong to the routes that must win: old completion-order
    // registration would put them last.
    writeFileSync(
      join(controllers, 'get-users.js'),
      `await new Promise(r => setTimeout(r, 60))
       export default ctx => ({ route: 'users', params: ctx.params })`
    )
    writeFileSync(
      join(controllers, 'get-users-[userId].js'),
      `await new Promise(r => setTimeout(r, 40))
       export default ctx => ({ route: 'users-id', params: ctx.params })`
    )
    writeFileSync(
      join(controllers, 'get-[group]-settings.js'),
      `export default ctx => ({ route: 'group-settings', params: ctx.params })`
    )
    writeFileSync(
      join(controllers, 'get-[id].js'),
      `export default ctx => ({ route: 'id', params: ctx.params })`
    )

    const app = createRecordingApp()
    await autoRouter({ dir: controllers, prefix: '/api', logging: false })(app)
    return app
  }

  it('registers in segment order and dispatches /users over /:id and /users/:id over /:group/settings', async () => {
    const app = await registerControllers()

    expect(app.routes.map(route => route.path)).toEqual([
      '/api/users',
      '/api/users/:userId',
      '/api/:id',
      '/api/:group/settings',
    ])

    expect(await dispatch(app.routes, 'GET', '/api/users')).toEqual({
      route: '/api/users',
      params: {},
      value: { route: 'users', params: {} },
    })

    // /api/users/settings matches both /api/users/:userId and
    // /api/:group/settings — the static segment at position 1 must win.
    expect(await dispatch(app.routes, 'GET', '/api/users/settings')).toEqual({
      route: '/api/users/:userId',
      params: { userId: 'settings' },
      value: { route: 'users-id', params: { userId: 'settings' } },
    })

    expect(await dispatch(app.routes, 'GET', '/api/teams/settings')).toEqual({
      route: '/api/:group/settings',
      params: { group: 'teams' },
      value: { route: 'group-settings', params: { group: 'teams' } },
    })

    // Actual declared parameter names reach the handler.
    expect(await dispatch(app.routes, 'GET', '/api/users/42')).toEqual({
      route: '/api/users/:userId',
      params: { userId: '42' },
      value: { route: 'users-id', params: { userId: '42' } },
    })
    expect(await dispatch(app.routes, 'GET', '/api/42')).toEqual({
      route: '/api/:id',
      params: { id: '42' },
      value: { route: 'id', params: { id: '42' } },
    })
  })

  it('produces the same registration order on every run (no import-completion ordering)', async () => {
    const first = await registerControllers()
    const second = await registerControllers()
    expect(second.routes.map(route => route.path)).toEqual(first.routes.map(route => route.path))
  })
})

describe('real dispatch priority (static router)', () => {
  const paths = ['/api/:group/settings', '/api/users/:userId', '/api/:id', '/api/users']

  function makeRoutes() {
    return paths.map(path => ({
      method: 'get',
      path,
      handler: (ctx: { params: Record<string, string> }) => ({ route: path, params: ctx.params }),
    }))
  }

  async function register(input: ReturnType<typeof makeRoutes>) {
    const app = createRecordingApp()
    await staticAutoRouter({ routes: input, logging: false })(app)
    return app
  }

  it('sorts declaration input and dispatches with the declared parameter names', async () => {
    const app = await register(makeRoutes())

    expect(app.routes.map(route => route.path)).toEqual([
      '/api/users',
      '/api/users/:userId',
      '/api/:id',
      '/api/:group/settings',
    ])
    expect(app.$routes.all.map(route => route.path)).toEqual(app.routes.map(route => route.path))

    expect(await dispatch(app.routes, 'GET', '/api/users')).toMatchObject({
      route: '/api/users',
      value: { route: '/api/users' },
    })
    expect(await dispatch(app.routes, 'GET', '/api/users/settings')).toMatchObject({
      route: '/api/users/:userId',
      params: { userId: 'settings' },
    })
    expect(await dispatch(app.routes, 'GET', '/api/teams/settings')).toMatchObject({
      route: '/api/:group/settings',
      params: { group: 'teams' },
    })
    expect(await dispatch(app.routes, 'GET', '/api/users/42')).toMatchObject({
      route: '/api/users/:userId',
      params: { userId: '42' },
    })
    expect(await dispatch(app.routes, 'GET', '/api/42')).toMatchObject({
      route: '/api/:id',
      params: { id: '42' },
    })
  })

  it('gets the same order regardless of the order the caller declared the routes in', async () => {
    const forward = await register(makeRoutes())
    const backward = await register(makeRoutes().reverse())
    expect(backward.routes.map(route => route.path)).toEqual(forward.routes.map(route => route.path))
  })
})
