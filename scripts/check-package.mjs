// npm run test:package                 -> pack once into a disposable directory
// npm run test:package -- path/to.tgz   -> verify exactly that artifact, never repack
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rollup } from 'rollup'

const root = fileURLToPath(new URL('../', import.meta.url))
const npmCli = process.env.npm_execpath
assert.ok(npmCli, 'Run via npm run test:package [-- artifact.tgz]')
const node = (cwd, ...args) => execFileSync(process.execPath, args, { cwd, stdio: 'inherit' })
const temp = mkdtempSync(join(tmpdir(), "router consumer O'Brien "))
try {
  let tarball = process.argv[2]
  if (tarball) tarball = resolve(tarball)
  else {
    node(root, npmCli, 'pack', '--pack-destination', temp)
    const files = readdirSync(temp).filter(f => f.endsWith('.tgz'))
    assert.equal(files.length, 1)
    tarball = join(temp, files[0])
  }
  const hash = () => createHash('sha256').update(readFileSync(tarball)).digest('hex')
  const digest = hash()
  const consumer = join(temp, 'consumer')
  cpSync(join(root, 'fixtures/consumer'), consumer, { recursive: true })
  cpSync(join(root, 'example/worker-controllers'), join(consumer, "controllers O'Brien"), { recursive: true })
  node(consumer, npmCli, 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', tarball)
  // Resolve via the installed npm bin shim, including on Windows. Never via dist/ in the checkout.
  node(consumer, npmCli, 'run', 'manifest')
  const tsc = join(root, 'node_modules/typescript/bin/tsc')
  node(consumer, tsc, '--project', 'tsconfig.json')
  console.log('Installed public types: strict positive and @ts-expect-error cases passed')

  // The CLI emits extensionless TypeScript imports for a bundler. Compile that
  // manifest and bundle the emitted JS; do not reconstruct a route list in the test.
  const bundle = await rollup({ input: join(consumer, 'build/generated/routes.js'), external: ['@chaeco/auto-router'] })
  try {
    await bundle.write({ file: join(consumer, 'routes.mjs'), format: 'es' })
  } finally { await bundle.close() }
  node(consumer, '--enable-source-maps', 'check.mjs')
  assert.equal(hash(), digest)
  console.log('Verified tarball SHA-256: ' + digest)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
