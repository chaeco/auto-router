import { readdirSync, realpathSync, statSync } from 'fs'
import { join, resolve } from 'path'
import type { LogFn } from './auth-resolver'
import { compareStrings } from './route-order'
import { validateFileName, isHttpMethodKeyword } from './validation'
import { parseRouteName, parseDirectorySegment } from './parse-route'
import { isIgnored, type CompiledIgnorePattern } from './ignore'

/**
 * Shared controller-directory discovery used by the runtime loader
 * (`autoRouter`) and the Worker manifest builder
 * (`auto-router-build-manifest`). Keeping one scanner means both surfaces
 * agree on which files become routes, in the same order of checks.
 */

export interface ScannedControllerRoute {
  /** Lowercase HTTP method parsed from the file name. */
  method: string
  /** Absolute path of the controller file. */
  filePath: string
  /** Route path without the configured prefix, e.g. `/users/:id`. */
  routePath: string
}

export interface ScanControllerOptions {
  /**
   * File extension to accept: `'both'` (.ts except .d.ts, plus .js),
   * `'ts'`, `'js'`, or any other extension string.
   */
  extensions: 'both' | string
  ignore: CompiledIgnorePattern[]
  /** Called for a directory named like an HTTP method (warn-only in autoRouter). */
  onMethodKeywordDirectory?: (name: string) => void
  /** Called when a directory name fails `[param]` validation. */
  onInvalidDirectory?: (dirPath: string, err: unknown) => void
  /** Called when a file name fails route-file validation. */
  onInvalidFile?: (filePath: string, error: string) => void
  /** Called when a subdirectory cannot be read (scanning continues). */
  onReadError?: (dirPath: string, err: unknown) => void
  /** Called when a symlink target cannot be stat'ed (broken link, etc.). */
  onStatError?: (entryPath: string, err: unknown) => void
}

function matchesExtension(name: string, extensions: 'both' | string): boolean {
  if (extensions === 'both') {
    return (name.endsWith('.ts') && !name.endsWith('.d.ts')) || name.endsWith('.js')
  }
  return name.endsWith(`.${extensions}`) && !name.endsWith('.d.ts')
}

/**
 * Scan in depth-first name order so equivalent route candidates have a stable
 * tie-breaker even on filesystems with unspecified directory enumeration order.
 */
export function scanControllerFiles(
  rootDir: string,
  options: ScanControllerOptions
): ScannedControllerRoute[] {
  const routes: ScannedControllerRoute[] = []
  const root = resolve(rootDir)
  const realRoot = realpathSync(root)
  const ancestors = new Set([realRoot])

  function scanDirectory(dirPath: string, basePath: string, realDir: string): void {
    // Dirent types avoid one stat() per entry. Symlinks are the only entries
    // that still stat: the previous implementation used statSync (which
    // follows links), so a link to a directory is scanned as a directory and
    // a link to a file is treated as a file. Broken links fail the stat and
    // are skipped exactly as before.
    const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => compareStrings(a.name, b.name))

    for (const entry of entries) {
      const name = entry.name
      const entryPath = join(dirPath, name)
      let kind: { isDirectory(): boolean; isFile(): boolean } = entry

      if (entry.isSymbolicLink()) {
        try {
          kind = statSync(entryPath)
        } catch (err: unknown) {
          options.onStatError?.(entryPath, err)
          continue
        }
      }
      const isDirectory = kind.isDirectory()

      // Skip ignored entries before validation — a matched folder is skipped
      // whole (no recursion), a matched file silently (no error log). The
      // entry's kind decides which patterns apply (file / dir / both).
      if (isIgnored(name, isDirectory, options.ignore)) continue

      if (isDirectory) {
        if (isHttpMethodKeyword(name)) {
          options.onMethodKeywordDirectory?.(name)
        }

        let dirSegment: string
        try {
          dirSegment = parseDirectorySegment(name)
        } catch (err: unknown) {
          options.onInvalidDirectory?.(entryPath, err)
          continue
        }

        try {
          const target = entry.isSymbolicLink() ? realpathSync(entryPath) : join(realDir, name)
          if (ancestors.has(target)) {
            options.onReadError?.(entryPath, new Error('symlink cycle'))
            continue
          }
          ancestors.add(target)
          try {
            scanDirectory(entryPath, `${basePath}/${dirSegment}`, target)
          } finally {
            // Two sibling aliases to the same target are distinct route mounts.
            ancestors.delete(target)
          }
        } catch (err: unknown) {
          options.onReadError?.(entryPath, err)
        }
        continue
      }

      if (!kind.isFile() || !matchesExtension(name, options.extensions)) continue

      const validation = validateFileName(name)
      if (!validation.valid) {
        options.onInvalidFile?.(entryPath, validation.error ?? 'Invalid file name')
        continue
      }

      const method = validation.method!
      const leaf = parseRouteName(name.replace(/\.(ts|js)$/, '').slice(method.length + 1))
      const fullPath = leaf ? `${basePath}/${leaf}` : basePath

      routes.push({ method, filePath: entryPath, routePath: fullPath })
    }
  }

  scanDirectory(root, '', realRoot)
  return routes
}

export interface DiscoveredRoute {
  method: string
  path: string
  filePath: string
}

interface DiscoveryOptions {
  prefix: string
  ignore: CompiledIgnorePattern[]
  ext?: string
  log?: LogFn
}

export function discoverRoutes(dir: string, { prefix, ignore, ext = 'both', log }: DiscoveryOptions): DiscoveredRoute[] {
  function report(level: 'warn' | 'error', message: string, err: unknown) {
    log?.(level, message)
    log?.(level, `   ${level === 'warn' ? '⚠️ ' : '❌'} ${err instanceof Error ? err.message : String(err)}`)
  }

  return scanControllerFiles(dir, {
    ignore, extensions: ext,
    onMethodKeywordDirectory: name => log?.('warn', `⚠️  Warning: Directory name "${name}" is an HTTP method keyword, consider renaming`),
    onInvalidDirectory: (path, err) => report('error', `❌ Skip directory: ${path}`, err),
    onInvalidFile: (path, err) => report('error', `❌ Skip file: ${path}`, err),
    onReadError: (path, err) => report('warn', `⚠️  Skip directory (scan failed): ${path}`, err),
    onStatError: (path, err) => report('warn', `⚠️  Skip entry (stat failed): ${path}`, err),
  }).map(({ method, routePath, filePath }) => ({
    method, path: (prefix + routePath).replace(/\/+/g, '/'), filePath,
  }))
}
