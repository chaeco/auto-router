import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'url'
import * as ts from 'typescript'
import { generateManifest } from '../build-worker-manifest'
import { createWorkerRouter, type WorkerManifestRoute } from '../worker-manifest'

/**
 * Acceptance fixture for the two review findings that only show up in the
 * generated Worker manifest:
 *   - `get-user-info` and `get-user_info` sanitize to the same identifier,
 *     so aliases must be made unique deterministically;
 *   - import and route strings must survive a real TypeScript compilation
 *     when a relative import path contains a single quote.
 */
describe('Worker manifest aliases, escaping and dispatch', () => {
  it('compiles and dispatches two colliding aliases imported through a single-quoted path', async () => {
    const root = mkdtempSync(join(process.cwd(), '__tests__', 'manifest-compile-'))
    // The apostrophe makes every generated import target contain a single quote.
    const controllersDir = join(root, "controllers'quoted")
    const outputFile = join(root, 'routes.ts')
    mkdirSync(controllersDir, { recursive: true })

    writeFileSync(
      join(controllersDir, 'get-user-info.ts'),
      `export default async () => ({ handler: 'get-user-info' })`
    )
    writeFileSync(
      join(controllersDir, 'get-user_info.ts'),
      `export default async () => ({ handler: 'get-user_info' })`
    )
    writeFileSync(
      join(controllersDir, 'get-users-[id].ts'),
      `export default async (ctx) => ({ handler: 'users-id', params: ctx.params })`
    )
    writeFileSync(
      join(controllersDir, 'get-[group]-settings.ts'),
      `export default async (ctx) => ({ handler: 'group-settings', params: ctx.params })`
    )

    try {
      const manifest = generateManifest({ controllersDir, outputFile, prefix: '/api', ext: 'ts' })

      // Both colliding names get distinct, deterministic aliases.
      const aliases = Array.from(manifest.matchAll(/^import (handler_\w+) from /gm), match => match[1])
      expect(new Set(aliases).size).toBe(aliases.length)
      expect(aliases).toContain('handler_get_user_info')
      expect(aliases).toContain('handler_get_user_info_2')

      // The import target really contains a single quote and is emitted as a
      // valid string literal; route patterns survive the same path.
      expect(manifest).toContain("controllers'quoted/get-user-info")
      expect(manifest).toContain("controllers'quoted/get-user_info")
      expect(manifest).toContain('pattern: "/api/user-info"')
      expect(manifest).toContain('pattern: "/api/user_info"')

      // Segment priority is baked into the generated order.
      expect(manifest.indexOf('pattern: "/api/users/:id"')).toBeLessThan(
        manifest.indexOf('pattern: "/api/:group/settings"')
      )

      // Real compilation: TypeScript must parse the generated module (including
      // the quoted import target) without syntax diagnostics.
      const compiled = ts.transpileModule(manifest, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2020,
        },
        reportDiagnostics: true,
        fileName: outputFile,
      })
      const diagnostics = (compiled.diagnostics ?? []).map(diagnostic =>
        ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
      )
      expect(diagnostics).toEqual([])

      // Execute the generated module (Jest compiles its .ts imports) and route
      // real requests through it.
      writeFileSync(outputFile, manifest, 'utf-8')
      const imported = (await import(pathToFileURL(outputFile).href)) as {
        routes: WorkerManifestRoute[]
      }
      expect(imported.routes).toHaveLength(4)

      const router = createWorkerRouter({ routes: imported.routes })
      const request = async (path: string) => {
        const response = await router.fetch(new Request(`http://localhost${path}`), {}, {})
        return { status: response.status, body: await response.json() }
      }

      // Mapping: each colliding alias dispatches to its own controller.
      expect(await request('/api/user-info')).toEqual({
        status: 200,
        body: { handler: 'get-user-info' },
      })
      expect(await request('/api/user_info')).toEqual({
        status: 200,
        body: { handler: 'get-user_info' },
      })

      // Cross-match: /users/:id wins over /:group/settings, and the handler
      // receives the actual declared parameter name.
      expect(await request('/api/users/settings')).toEqual({
        status: 200,
        body: { handler: 'users-id', params: { id: 'settings' } },
      })
      expect(await request('/api/teams/settings')).toEqual({
        status: 200,
        body: { handler: 'group-settings', params: { group: 'teams' } },
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
