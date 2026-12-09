import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SourceMap } from 'node:module'
import { autoRouter, staticAutoRouter } from '@chaeco/auto-router'
import { createWorkerRouter } from '@chaeco/auto-router/worker-manifest'
import { routes } from './routes.mjs'

for (const install of [
  autoRouter({ dir: "./build/controllers O'Brien", prefix: '/sample', logging: false }),
  staticAutoRouter({ routes: routes.map(r => ({ ...r, path: r.pattern })), logging: false }),
]) {
  const app = { get() {} }
  await install(app)
  assert.deepEqual(app.$routes.all, [{
    method: 'GET', path: '/sample/hello/:userId', requiresAuth: false, meta: { audit: true },
  }])
}
const res = await createWorkerRouter({ routes }).fetch(new Request('https://worker/sample/hello/Ada%20L'), {}, {})
assert.deepEqual([res.status, res.headers.get('x-controller'), await res.text()], [201, 'packed', 'Hello Ada L'])
console.log('Installed Node entries and generated Worker manifest: GET -> 201 / packed / Hello Ada L')

// A .map file merely existing is not sufficient: resolve an executable JS
// statement in each installed bundle to its actual embedded TypeScript line.
for (const [entry, source, marker] of [
  ['index', 'auto-router.ts', "throw new Error('Auto-router plugin requires an application instance')"],
  ['worker-manifest', 'worker-manifest.ts', "throw new Error('next() called multiple times')"],
  ['build-worker-manifest', 'build-worker-manifest.ts', 'throw new Error(`Failed to scan directory:'],
]) {
  const file = './node_modules/@chaeco/auto-router/dist/' + entry + '.js'
  const js = readFileSync(file, 'utf8')
  assert.ok(js.includes('//# sourceMappingURL=' + entry + '.js.map'))
  const payload = JSON.parse(readFileSync(file + '.map', 'utf8'))
  const lines = js.split('\n')
  const line = lines.findIndex(l => l.includes(marker))
  assert.notEqual(line, -1)
  const pos = new SourceMap(payload).findEntry(line, lines[line].indexOf(marker))
  assert.ok(pos.originalSource.endsWith('/' + source), JSON.stringify(pos))
  const index = payload.sources.indexOf(pos.originalSource)
  assert.ok(payload.sourcesContent[index].split('\n')[pos.originalLine].includes(marker), JSON.stringify(pos))
  console.log(entry + '.js:' + (line + 1) + ' -> ' + source + ':' + (pos.originalLine + 1))
}
await assert.rejects(autoRouter()(null), error => /auto-router\.ts:\d+:\d+/.test(error.stack))
