#!/usr/bin/env node
// Build llms-full.txt from the fixed documentation list below.
//
// The list order, the separator text and the newline normalisation are fixed, so
// two runs on the same sources always produce one byte-identical file. Line
// endings are normalised to `\n` and each block is trimmed at the end, which
// keeps the output stable on Windows checkouts.
//
//   node scripts/build-llms.mjs          # write llms-full.txt
//   node scripts/build-llms.mjs --check  # exit 1 when the committed file is stale

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const sources = ['llms.txt', 'README.md', 'docs/benchmarks.md']
const outputFile = 'llms-full.txt'

// Two blank lines between blocks: block, "\n\n\n", next block.
const BLOCK_SEPARATOR = '\n\n\n'

function readSource(relativePath) {
  const absolutePath = join(root, relativePath)
  let text
  try {
    text = readFileSync(absolutePath, 'utf-8')
  } catch (err) {
    throw new Error(`Cannot read ${relativePath}: ${err instanceof Error ? err.message : String(err)}`)
  }
  return `# ===== FILE: ${relativePath} =====\n\n${text.replace(/\r\n/g, '\n').trimEnd()}`
}

const blocks = sources.map(readSource)
const content = blocks.join(BLOCK_SEPARATOR) + '\n'
const target = join(root, outputFile)
const summary = `${sources.length} files, ${content.split('\n').length - 1} lines, ${Buffer.byteLength(content, 'utf-8')} bytes`

if (process.argv.includes('--check')) {
  let current = null
  try {
    current = readFileSync(target, 'utf-8')
  } catch {
    current = null
  }
  // Compare on normalised line endings: a CRLF checkout holds the same bytes.
  const matches = current !== null && current.replace(/\r\n/g, '\n') === content
  if (matches) {
    if (current !== content) console.warn(`⚠️  ${outputFile} uses CRLF; content matches, line endings differ`)
    console.log(`✅ ${outputFile} is up to date (${summary})`)
    process.exit(0)
  }
  console.error(`❌ ${outputFile} is ${current === null ? 'missing' : 'out of date'}. Fix: npm run docs:llms`)
  process.exit(1)
}

writeFileSync(target, content, 'utf-8')
console.log(`✅ ${outputFile}: ${summary}`)
