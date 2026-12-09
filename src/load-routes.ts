import { resolve } from 'path'
import { pathToFileURL } from 'url'
import type { LogFn } from './auth-resolver'
import { discoverRoutes, type DiscoveredRoute } from './scan-controllers'
import { isRouteConfig, type AppLike, type RouteConfig, type RouteHandler } from './handler'
import type { CompiledIgnorePattern } from './ignore'
import { compareRouteOrder, routeDedupeKey } from './route-order'
import { createRegistration } from './route-registration'

/** Internal options passed from autoRouter() after normalization. */
export interface LoadRoutesOptions {
  dir: string
  prefix: string
  defaultRequiresAuth: boolean
  strict: boolean
  logging: boolean
  forcePublic?: string[]
  forceProtected?: string[]
  ignore: CompiledIgnorePattern[]
  onLog?: LogFn
}

function readController(module: Record<string, unknown>, strict: boolean, filePath: string, log: LogFn): RouteConfig | undefined {
  const handler = module.default
  if (handler == null) return
  if (!handler) {
    throw new Error(`Default export is a falsy non-null value (${JSON.stringify(handler)}), expected a function or createHandler result`)
  }
  if (strict && typeof handler !== 'function' && !isRouteConfig(handler)) {
    throw new Error(`In strict mode, only functions or createHandler results are allowed (got ${typeof handler})`)
  }

  const namedExports = Object.keys(module).filter(key => key !== 'default')
  if (namedExports.length) {
    throw new Error(`File can only have default export, named exports are not allowed: ${namedExports.join(', ')}`)
  }

  if (isRouteConfig(handler)) return handler
  if (typeof handler === 'function') return { handler: handler as RouteHandler }
  if (typeof handler === 'object') {
    if (!('handler' in handler) || typeof handler.handler !== 'function') throw new Error('Exported object must contain handler function')
    log('warn', `⚠️  Warning: ${filePath}`)
    log('warn', '   ⚠️  Detected non-recommended export method (non-strict mode)')
    return handler as RouteConfig
  }
  throw new Error(`Unsupported export type: ${typeof handler}`)
}

function importController(filePath: string) {
  return import(pathToFileURL(filePath).href)
}

export async function loadRoutes(app: AppLike<object>, configs: LoadRoutesOptions[]) {
  type Registration = ReturnType<typeof createRegistration>
  const registrations: Registration[] = []
  const candidates: Array<DiscoveredRoute & { registration: Registration; strict: boolean }> = []

  for (const config of configs) {
    const registration = createRegistration(app, config)
    const { log } = registration
    log('info', `🔄 Scanning controller directory: ${config.dir}`)
    try {
      for (const route of discoverRoutes(config.dir, { prefix: config.prefix, ignore: config.ignore, log })) {
        candidates.push({ ...route, registration, strict: config.strict })
      }
      registrations.push(registration)
    } catch (err) {
      log('error', `❌ Failed to scan directory: ${resolve(config.dir)}`)
      log('error', `   ❌ ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  candidates.sort(compareRouteOrder)
  // Preload independent shapes concurrently. Don't execute duplicate modules
  // for their side effects; keep them as fallbacks if an earlier candidate fails.
  const scheduled = new Set(app.$registeredRoutes)
  const imports = await Promise.allSettled(candidates.map(route => {
    const key = routeDedupeKey(route.method, route.path)
    if (scheduled.has(key)) return undefined
    scheduled.add(key)
    return importController(route.filePath)
  }))

  for (const [i, route] of candidates.entries()) {
    const { registration, strict, filePath } = route
    if (registration.skipDuplicate(route)) continue
    try {
      const result = imports[i]
      if (result.status === 'rejected') throw result.reason
      const module = result.value ?? await importController(filePath)
      const config = readController(module, strict, filePath, registration.log)
      if (config) await registration.register(route, config)
    } catch (err) {
      registration.log('error', `❌ Failed to load route: ${filePath}`)
      registration.log('error', `   ❌ ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  for (const registration of registrations) registration.summarize()
}
