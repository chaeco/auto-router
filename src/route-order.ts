/** Ordering and identity for resolved paths. Never rewrite the path passed to a handler. */
export function routeDedupeKey(method: string, path: string): string {
  // Keep literals (including case and any suffix after a parameter name) intact.
  return `${method.toUpperCase()} ${path.replace(/(^|\/):[A-Za-z0-9_]+/g, '$1:')}`
}

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function pathSegments(path: string): string[] {
  return path.split('/').filter(Boolean)
}

/** URL serializes Unicode and spaces; compare segment values without turning encoded slashes into separators. */
export function workerLiteral(value: string): string {
  if (/^[a-zA-Z0-9._~!-]+$/.test(value)) return value
  try { return encodeURIComponent(decodeURIComponent(value)) } catch { return value }
}

/** Worker treats every colon-leading segment as one parameter and skips empty segments. */
export function workerRouteKey(method: string, segments: string[]): string {
  return method.toUpperCase() + ' /' + segments.map(s => s.startsWith(':') ? ':' : workerLiteral(s)).join('/')
}

export function compareSegments(a: string[], b: string[]): number {
  let literalOrder = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const aParam = a[i].startsWith(':')
    const bParam = b[i].startsWith(':')
    if (aParam !== bParam) return aParam ? 1 : -1
    // Two parameters match the same segment: compare the NEXT segment,
    // not their names (e.g. /:z/settings must precede /:a/:page).
    if (!aParam && !literalOrder) literalOrder = compareStrings(a[i], b[i])
  }
  return a.length - b.length || literalOrder
}

export interface RouteOrderable {
  method: string
  path: string
  filePath?: string
}

// Equal shapes retain declaration order (or the scanner's deterministic traversal order).
export function compareRouteOrder(a: RouteOrderable, b: RouteOrderable): number {
  return compareSegments(pathSegments(a.path), pathSegments(b.path))
    || compareStrings(a.method.toUpperCase(), b.method.toUpperCase())
}
