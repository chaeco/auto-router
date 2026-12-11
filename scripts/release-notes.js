#!/usr/bin/env node
/**
 * Print the CHANGELOG section for one version so a GitHub Release can use it
 * as its body. Exits non-zero when the version has no section, which keeps a
 * release from being published with empty notes.
 *
 * Usage: node scripts/release-notes.js 0.3.0
 */
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const version = (process.argv[2] ?? '').replace(/^v/, '')
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Usage: node scripts/release-notes.js <version> — got "${process.argv[2] ?? ''}"`)
  process.exit(2)
}

const changelog = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'CHANGELOG.md'), 'utf-8')
const heading = new RegExp(`^##\\s*\\[?${version.replace(/\./g, '\\.')}\\]?[^\\n]*$`, 'm')
const match = heading.exec(changelog)
if (!match) {
  console.error(`❌ CHANGELOG.md has no section for ${version} — add one before releasing`)
  process.exit(1)
}

const start = match.index + match[0].length
const nextHeading = changelog.slice(start).search(/^##\s/m)
const body = (nextHeading === -1 ? changelog.slice(start) : changelog.slice(start, start + nextHeading)).trim()
if (!body) {
  console.error(`❌ CHANGELOG.md section for ${version} is empty`)
  process.exit(1)
}

process.stdout.write(`## ${version}\n\n${body}\n`)
