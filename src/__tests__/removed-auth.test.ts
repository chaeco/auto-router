import { jest } from '@jest/globals'
import { autoRouter } from '../auto-router'
import { staticAutoRouter } from '../static-router'
import { createHandler } from '../handler'
import { resetRemovedAuthWarning } from '../removed-auth'

const mockApp = () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
  patch: jest.fn(),
  $routes: undefined,
}) as any

describe('removed auth options', () => {
  beforeEach(() => resetRemovedAuthWarning())

  // A plain-JS project can pass any key. Dropping these silently would let an
  // app believe its admin routes are protected while nothing guards them.
  it.each(['defaultRequiresAuth', 'forcePublic', 'forceProtected'])(
    'throws when autoRouter() still receives %s',
    async key => {
      const options = { dir: './controllers', [key]: key === 'defaultRequiresAuth' ? true : ['/api/admin/*'] }
      expect(() => autoRouter(options as any)).toThrow(new RegExp(`"${key}".*removed in 0\\.4\\.0`))
    }
  )

  it('names the offending config entry when a config array carries one', () => {
    expect(() => autoRouter([
      { dir: './controllers' },
      { dir: './admin', forceProtected: ['/api/admin/*'] } as any,
    ])).toThrow(/config\[1\]: "forceProtected"/)
  })

  it('throws from staticAutoRouter too', () => {
    expect(() => staticAutoRouter({ routes: [], forcePublic: ['/api/health'] } as any))
      .toThrow(/"forcePublic".*removed in 0\.4\.0/)
  })

  it('mentions the migration path so the error is actionable', () => {
    expect(() => autoRouter({ defaultRequiresAuth: false } as any)).toThrow(/app\.use\(guard\)/)
  })

  it('does not reject a config that never carried a removed key', () => {
    // The guard runs at construction (boot time), so a clean config must stay clean.
    expect(() => autoRouter({ dir: './controllers', prefix: ['/api', '/v2'], ignore: ['^__'] })).not.toThrow()
    expect(() => autoRouter([{ dir: './controllers' }, { dir: './admin', prefix: '/api/admin' }])).not.toThrow()
  })

  it('warns once when route meta still declares requiresAuth, and keeps the metadata', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const app = mockApp()
    await staticAutoRouter({ logging: false, routes: [
      { method: 'get', path: '/api/a', handler: createHandler(async () => 'a', { requiresAuth: true } as any) },
      { method: 'get', path: '/api/b', handler: createHandler(async () => 'b', { requiresAuth: false } as any) },
    ] })(app)

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toMatch(/requiresAuth.*stopped reading in 0\.4\.0/)
    // The flag is user data now: it passes through but guards nothing.
    expect(app.$routes.all[0].meta).toEqual({ requiresAuth: true })
    warn.mockRestore()
  })

  it('stays quiet for metadata that never mentions the removed flag', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const app = mockApp()
    await staticAutoRouter({ logging: false, routes: [
      { method: 'get', path: '/api/a', handler: createHandler(async () => 'a', { access: 'member' }) },
    ] })(app)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
