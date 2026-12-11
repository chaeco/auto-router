#!/usr/bin/env node
// Build llms-full.txt from the fixed documentation list below.
//
// The list order, the separator text and the newline normalisation are fixed, so
// two runs on the same sources always produce one byte-identical file. Line
// endings are normalised to `\n` and each block is trimmed at the end, which
// keeps the output stable on Windows checkouts.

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
writeFileSync(join(root, outputFile), content, 'utf-8')

const lineCount = content.split('\n').length - 1
console.log(`✅ ${outputFile}: ${sources.length} files, ${lineCount} lines, ${Buffer.byteLength(content, 'utf-8')} bytes`)
