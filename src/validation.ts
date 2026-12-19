/**
 * Shared file-name and directory-name validation for auto-router.
 */
import { HTTP_METHODS } from './constants'
import { parseRouteName } from './parse-route'

export type FileNameValidation =
  | { valid: true; method: string; leaf: string }
  | { valid: false; error: string }

/**
 * Validate a route file name.
 *
 * Accepts:
 * - Exact HTTP method (e.g. `get.ts`, `post.ts`)
 * - Method-prefixed with dash (e.g. `get-users.ts`, `post-[id].ts`)
 * Rejects:
 * - Wrong-cased method prefix (e.g. `GET-users.ts`, `Post-users.ts`)
 * - Malformed [param] syntax (e.g. `get-[].ts`, `get-[a][b].ts`)
 * - Unknown file names
 */
export function validateFileName(fileName: string, extensions: string = 'both'): FileNameValidation {
  const nameWithoutExt = extensions === 'both'
    ? fileName.replace(/\.(ts|js)$/, '')
    : fileName.slice(0, -extensions.length - 1)

  if ((HTTP_METHODS as readonly string[]).includes(nameWithoutExt)) {
    return { valid: true, method: nameWithoutExt, leaf: '' }
  }

  let matchedMethod: string | undefined
  for (const method of HTTP_METHODS) {
    if (nameWithoutExt.startsWith(method + '-')) {
      matchedMethod = method
      break
    }
  }

  if (!matchedMethod) {
    const wrongCasedMethod = HTTP_METHODS.find(method => nameWithoutExt.toLowerCase().startsWith(method + '-'))
    if (wrongCasedMethod) {
      return {
        valid: false,
        error: `File name uses "${nameWithoutExt.slice(0, wrongCasedMethod.length)}" — HTTP method prefix must be lowercase, e.g. "${wrongCasedMethod}-..."`,
      }
    }
    return {
      valid: false,
      error: `File name must be a valid HTTP method or start with method- (${HTTP_METHODS.join('|')})`,
    }
  }

  const routeName = nameWithoutExt.slice(matchedMethod.length + 1)
  try {
    // Parse only once; a method-only file and the legacy empty suffix both mount at the directory.
    return { valid: true, method: matchedMethod, leaf: parseRouteName(routeName) }
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** Check whether a directory name is an HTTP method keyword (case-insensitive). */
export function isHttpMethodKeyword(name: string): boolean {
  return (HTTP_METHODS as readonly string[]).includes(name.toLowerCase())
}