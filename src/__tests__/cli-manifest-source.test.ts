import { jest } from '@jest/globals'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const sourceCli = fileURLToPath(new URL('../build-worker-manifest.ts', import.meta.url))

async function invokeSourceCli(args: string[]) {
  // The packaged CLI is also tested in a subprocess. Invoke the same entry here
  // so Jest can attribute its actual argument-handling path to the source file.
  const previousArgv = process.argv
  const exited = new Error('test intercepted process.exit')
  const exit = jest.spyOn(process, 'exit').mockImplementation(() => { throw exited })
  const stderr = jest.spyOn(console, 'error').mockImplementation(() => {})
  const stdout = jest.spyOn(console, 'log').mockImplementation(() => {})
  try {
    process.argv = [process.execPath, sourceCli, ...args]
    try {
      await jest.isolateModulesAsync(async () => { await import('../build-worker-manifest') })
    } catch (error) {
      if (error !== exited) throw error
    }
    return { exitCode: exit.mock.calls[0]?.[0] ?? 0, stderr: stderr.mock.calls.flat().join('\n') }
  } finally {
    process.argv = previousArgv
    exit.mockRestore()
    stderr.mockRestore()
    stdout.mockRestore()
  }
}

describe('manifest CLI source entry', () => {
  let dir: string
  let controllers: string
  let output: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'auto-router-source-cli-'))
    controllers = join(dir, 'controllers')
    output = join(dir, 'generated', 'routes.ts')
    mkdirSync(controllers)
    mkdirSync(join(dir, 'generated'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps an empty prefix, honors custom extensions, and applies both ignore options on a strict build', async () => {
    for (const file of ['get.route', 'get-status.route', 'get-hidden.route', 'get-debug.route', 'get-default.ts']) {
      writeFileSync(join(controllers, file), 'export default () => 42')
    }

    expect(await invokeSourceCli([
      controllers, output, '--prefix', '', '--ext', 'route',
      '--ignore', '^get-hidden', '--ignore', '^get-debug', '--fail-on-duplicate',
    ])).toEqual({ exitCode: 0, stderr: '' })

    const manifest = readFileSync(output, 'utf8')
    expect(manifest).toContain('pattern: "/", method: "GET"')
    expect(manifest).toContain('pattern: "/status", method: "GET"')
    expect(manifest).not.toMatch(/pattern: "\/(api|hidden|debug|default)\b/)
    expect(manifest).toContain("--prefix '' --fail-on-duplicate --ext route --ignore '^get-hidden' --ignore '^get-debug'")
  })

  it('keeps the last output when strict duplicate detection rejects equivalent route parameters', async () => {
    const files = ['get-[id].ts', 'get-[userId].ts']
    for (const file of files) writeFileSync(join(controllers, file), 'export default () => 42')
    writeFileSync(output, '// last successful manifest')

    const result = await invokeSourceCli([controllers, output, '--fail-on-duplicate'])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('Duplicate route: GET /api/:')
    for (const file of files) expect(result.stderr).toContain(file)
    expect(readFileSync(output, 'utf8')).toBe('// last successful manifest')
  })

  const invalid: { args: string[]; message: string }[] = [
    { args: ['--ext', ''], message: 'Error: --ext requires a value' },
    { args: ['--prefix'], message: 'Error: --prefix requires a value' },
    { args: ['--ignore', '--fail-on-duplicate'], message: 'Error: --ignore requires a regex pattern' },
    { args: ['--fail-on-duplicte'], message: 'Error: unknown option --fail-on-duplicte' },
    { args: ['extra-path'], message: 'Usage: auto-router-build-manifest' },
  ]
  it.each(invalid)('rejects $args with its specific diagnostic before changing the manifest', async ({ args, message }) => {
    writeFileSync(output, '// last successful manifest')
    const result = await invokeSourceCli([controllers, output, ...args])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain(message)
    expect(readFileSync(output, 'utf8')).toBe('// last successful manifest')
  })
})
