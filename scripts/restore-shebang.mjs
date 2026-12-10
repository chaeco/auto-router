import { readFileSync, chmodSync } from 'node:fs'

const FILE = 'dist/build-worker-manifest.js'
const SHEBANG = '#!/usr/bin/env node'

// The banner must be emitted by Rollup so generated source-map line numbers include it.
if (!readFileSync(FILE, 'utf8').startsWith(SHEBANG + '\n')) {
  throw new Error('Missing CLI shebang in Rollup output')
}
chmodSync(FILE, 0o755)
console.log('✅ executable CLI verified on dist/build-worker-manifest.js')
