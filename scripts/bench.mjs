// Run after npm run build. No production exports, instrumentation or caches are needed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { autoRouter, staticAutoRouter } from '../dist/index.js'
import { createWorkerRouter } from '../dist/worker-manifest.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'auto-router-bench-'))
const rounds = 5
const requests = 5000
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
async function sample(fn) {
  await fn()
  const times = []
  for (let i = 0; i < rounds; i++) {
    const start = performance.now()
    await fn()
    times.push(performance.now() - start)
  }
  return median(times)
}

try {
  // Compile the existing internal scanner outside the timer; don't duplicate its
  // logic or add a public package export just to measure directory discovery.
  const toolDir = join(temp, 'tool')
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), 'src/scan-controllers.ts',
    '--outDir', toolDir, '--module', 'commonjs', '--target', 'ES2020', '--types', 'node', '--skipLibCheck'],
    { cwd: root, stdio: 'inherit' })
  writeFileSync(join(toolDir, 'package.json'), '{"type":"commonjs"}')
  const { default: { discoverRoutes } } = await import(pathToFileURL(join(toolDir, 'scan-controllers.js')).href)

  console.log(process.version, process.platform, release(), process.arch, cpus()[0]?.model)
  console.log(`Medians of ${rounds} rounds after warmup; ${requests} prebuilt requests per Worker sample.`)
  console.log('routes | scan ms | static registration ms | warm dynamic total ms | Worker first / last / miss µs')
  for (const count of [10, 100, 1000]) {
    const dir = join(temp, String(count))
    mkdirSync(dir)
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
    const ids = Array.from({ length: count }, (_, i) => String(i).padStart(5, '0'))
    for (const id of ids) writeFileSync(join(dir, 'get-r' + id + '.js'), 'export default () => {}')
    const paths = ids.map(id => '/api/r' + id)
    const routes = paths.map(path => ({ path, method: 'GET', handler: () => {} }))
    const register = staticAutoRouter({ logging: false, routes })
    const dynamic = autoRouter({ dir, logging: false })
    const benchInstall = async plugin => {
      const app = { get() {} }
      await plugin(app)
      assert.equal(app.$routes.all.length, count)
    }
    const scan = await sample(() => assert.equal(discoverRoutes(dir, { prefix: '/api', ignore: [] }).length, count))
    const registration = await sample(() => benchInstall(register))
    const total = await sample(() => benchInstall(dynamic))

    const first = new Response(null), last = new Response(null), miss = new Response(null, { status: 404 })
    const worker = createWorkerRouter({
      routes: paths.map((pattern, i) => ({ pattern, method: 'GET', handler: () => i === count - 1 ? last : first })),
      notFound: () => miss,
    })
    const timings = []
    for (const [path, expected] of [[paths[0], first], [paths[count - 1], last], ['/api/missing', miss]]) {
      const req = new Request('https://bench.invalid' + path)
      assert.equal(await worker.fetch(req, null, null), expected)
      const ms = await sample(async () => {
        for (let n = 0; n < requests; n++) await worker.fetch(req, null, null)
      })
      timings.push((ms * 1000 / requests).toFixed(2))
    }
    console.log([count, scan.toFixed(2), registration.toFixed(2), total.toFixed(2), timings.join(' / ')].join(' | '))
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
