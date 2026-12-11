#!/usr/bin/env node

import { readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf-8'))
const htmlPath = join(__dirname, '../docs/index.html')

const current = readFileSync(htmlPath, 'utf-8')

// Replace version badge in hero section (e.g., "v0.0.12" → "v0.0.13")
const updated = current.replace(/v\d+\.\d+\.\d+/g, `v${pkg.version}`)

// `--check` verifies without writing, so CI fails on a stale badge instead of
// silently rewriting the file inside a deploy job.
if (process.argv.includes('--check')) {
  if (updated !== current) {
    console.error(`❌ docs/index.html version badge is stale — run: npm run build:docs (expected v${pkg.version})`)
    process.exit(1)
  }
  console.log(`✅ docs/index.html badge matches v${pkg.version}`)
  process.exit(0)
}

writeFileSync(htmlPath, updated, 'utf-8')

console.log(`✅ Injected version ${pkg.version} into docs/index.html`)
