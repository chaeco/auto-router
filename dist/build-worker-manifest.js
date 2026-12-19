#!/usr/bin/env node
import { realpathSync, readdirSync, statSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { resolve, join, dirname, relative, sep } from 'path';
import { pathToFileURL } from 'url';

/** Ordering and identity for resolved paths. Never rewrite the path passed to a handler. */
function compareStrings(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}
function pathSegments(path) {
    return path.split('/').filter(Boolean);
}
/** URL serializes Unicode and spaces; compare segment values without turning encoded slashes into separators. */
function workerLiteral(value) {
    if (/^[a-zA-Z0-9._~!-]+$/.test(value))
        return value;
    try {
        return encodeURIComponent(decodeURIComponent(value));
    }
    catch {
        return value;
    }
}
/** Worker treats every colon-leading segment as one parameter and skips empty segments. */
function workerRouteKey(method, segments) {
    return method.toUpperCase() + ' /' + segments.map(s => s.startsWith(':') ? ':' : workerLiteral(s)).join('/');
}
function compareSegments(a, b) {
    let literalOrder = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const aParam = a[i].startsWith(':');
        const bParam = b[i].startsWith(':');
        if (aParam !== bParam)
            return aParam ? 1 : -1;
        // Two parameters match the same segment: compare the NEXT segment,
        // not their names (e.g. /:z/settings must precede /:a/:page).
        if (!aParam && !literalOrder)
            literalOrder = compareStrings(a[i], b[i]);
    }
    return a.length - b.length || literalOrder;
}
// Equal shapes retain declaration order (or the scanner's deterministic traversal order).
function compareRouteOrder(a, b) {
    return compareSegments(pathSegments(a.path), pathSegments(b.path))
        || compareStrings(a.method.toUpperCase(), b.method.toUpperCase());
}

/** Shared HTTP method constants. */
const HTTP_METHODS = ['get', 'post', 'put', 'delete', 'patch', 'head', 'options'];

/**
 * Route-name validation and conversion.
 *
 * Parameter names keep their original casing — `[userId]` registers as
 * `:userId` and `ctx.params.userId` reads the same way a hand-written
 * Express route would. Registration keys are derived separately from the
 * route shape; parsing must not change the handler's parameter names.
 */
// Route-name grammar: the route name is a `-`-joined sequence of static
// text segments and `[param]` tokens, alternating. Static text may contain
// hyphens (as literal `-` joins and inside static names like `user-info`)
// but never brackets; params are single non-empty `[param]` tokens.
const SEGMENT = '([^\\[\\]]+|\\[[^\\[\\]]+\\])';
const ROUTE_NAME_PATTERN = new RegExp(`^${SEGMENT}(-${SEGMENT})*$`);
// A directory segment is either pure static text or a single whole-segment
// `[param]` — a param must span the entire segment, never glue to static text.
const DIR_PARAM_PATTERN = /^\[[^\[\]\s]+\]$/;
// Match the parameter alphabet used by the replacement passes below.
// Keep spelling and case intact: names become handler-visible keys.
const ASCII_PARAM = /^[A-Za-z0-9_]+$/;
/** Extract every `[param]` token's content, or empty if the name has none. */
function paramTokens(name) {
    return (name.match(/\[([^\[\]]+)\]/g) ?? []).map((token) => token.slice(1, -1));
}
/**
 * Validate a route-name fragment (everything after `method-` in a file name).
 * Throws on malformed `[param]` syntax.
 */
function validateRouteName(rawName) {
    if (rawName.includes('[]')) {
        throw new Error('Empty parameters not allowed [], use [id] instead of []');
    }
    // A leading or trailing dash means an empty path segment at the boundary —
    // almost always a typo (`users-` intended as `users/[id]`, or `-a` as `a`).
    if (rawName.startsWith('-') || rawName.endsWith('-')) {
        throw new Error(`Invalid route name "${rawName}": must not start or end with "-" — use [id] for a dynamic segment`);
    }
    if (!rawName.includes('[') && !rawName.includes(']')) {
        return;
    }
    if (!ROUTE_NAME_PATTERN.test(rawName)) {
        throw new Error(`Invalid parameter syntax in "${rawName}": params ([id]) and static text must alternate, joined by "-"`);
    }
    for (const name of paramTokens(rawName)) {
        if (!ASCII_PARAM.test(name)) {
            throw new Error(`Invalid parameter name "${name}" in "${rawName}": only ASCII letters, digits and underscore allowed`);
        }
    }
}
/**
 * Validate a directory segment (single path segment, at most one `[param]`).
 * Throws on malformed bracket syntax or empty brackets.
 */
function validateDirectorySegment(segment) {
    if (!segment.includes('[') && !segment.includes(']')) {
        return;
    }
    if (DIR_PARAM_PATTERN.test(segment)) {
        const name = segment.slice(1, -1);
        if (!ASCII_PARAM.test(name)) {
            throw new Error(`Invalid parameter name "${name}" in directory "${segment}": only ASCII letters, digits and underscore allowed`);
        }
        return;
    }
    const paramContent = segment.slice(segment.indexOf('[') + 1, segment.indexOf(']'));
    if (paramContent.includes(' ') || paramContent === '') {
        throw new Error(`Invalid parameter syntax in directory "${segment}": a parameter must be a single [id] segment without spaces`);
    }
    throw new Error(`Invalid parameter syntax in directory "${segment}": a parameter must be a single [id] segment`);
}
/**
 * Convert a route name fragment (everything after `method-` in a file name)
 * to an Express-style path segment using three ordered regex passes.
 *
 * Pass order matters: step 2 must precede step 3 to avoid mis-converting
 * adjacent params like `[a]-[b]`.
 */
function parseRouteName(rawName) {
    validateRouteName(rawName);
    return rawName
        .replace(/\[([A-Za-z0-9_]+)\]/g, ':$1')
        .replace(/-:/g, '/:')
        .replace(/:([A-Za-z0-9_]+)-/g, ':$1/');
}
/**
 * Convert a directory segment that may contain `[param]` brackets to
 * an Express-style `:param` segment. Only the bracket substitution applies —
 * no hyphen-to-slash logic since directory names are single segments.
 */
function parseDirectorySegment(segment) {
    validateDirectorySegment(segment);
    return segment.replace(/\[([A-Za-z0-9_]+)\]/g, ':$1');
}

/**
 * Shared file-name and directory-name validation for auto-router.
 */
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
function validateFileName(fileName, extensions = 'both') {
    const nameWithoutExt = extensions === 'both'
        ? fileName.replace(/\.(ts|js)$/, '')
        : fileName.slice(0, -extensions.length - 1);
    if (HTTP_METHODS.includes(nameWithoutExt)) {
        return { valid: true, method: nameWithoutExt, leaf: '' };
    }
    let matchedMethod;
    for (const method of HTTP_METHODS) {
        if (nameWithoutExt.startsWith(method + '-')) {
            matchedMethod = method;
            break;
        }
    }
    if (!matchedMethod) {
        const wrongCasedMethod = HTTP_METHODS.find(method => nameWithoutExt.toLowerCase().startsWith(method + '-'));
        if (wrongCasedMethod) {
            return {
                valid: false,
                error: `File name uses "${nameWithoutExt.slice(0, wrongCasedMethod.length)}" — HTTP method prefix must be lowercase, e.g. "${wrongCasedMethod}-..."`,
            };
        }
        return {
            valid: false,
            error: `File name must be a valid HTTP method or start with method- (${HTTP_METHODS.join('|')})`,
        };
    }
    const routeName = nameWithoutExt.slice(matchedMethod.length + 1);
    try {
        // Parse only once; a method-only file and the legacy empty suffix both mount at the directory.
        return { valid: true, method: matchedMethod, leaf: parseRouteName(routeName) };
    }
    catch (err) {
        return { valid: false, error: err instanceof Error ? err.message : String(err) };
    }
}
/** Check whether a directory name is an HTTP method keyword (case-insensitive). */
function isHttpMethodKeyword(name) {
    return HTTP_METHODS.includes(name.toLowerCase());
}

/**
 * Ignore-pattern helpers shared by the auto-router scanner and the
 * worker-manifest builder.
 *
 * Patterns are matched against each directory entry's basename — a file or
 * folder name. Each pattern can target files, folders, or both (`type`), so
 * `{ pattern: '^__', type: 'dir' }` skips `__`-prefixed folders at any depth
 * without touching `__`-prefixed files. A bare string / RegExp is shorthand
 * for `type: 'both'`.
 */
function describe(entry) {
    if (typeof entry === 'string')
        return entry;
    if (entry instanceof RegExp)
        return entry.toString();
    return typeof entry.pattern === 'string' ? entry.pattern : String(entry.pattern);
}
/**
 * Compile user-provided ignore patterns into `CompiledIgnorePattern` instances.
 * Throws with a clear message (index + source) when a pattern is not a string /
 * RegExp, its `type` is invalid, or a string is not valid regex.
 */
function compileIgnorePatterns(patterns) {
    if (!patterns || patterns.length === 0)
        return [];
    return patterns.map((raw, index) => {
        let pattern;
        let target;
        if (typeof raw === 'string' || raw instanceof RegExp) {
            pattern = raw;
            target = 'both';
        }
        else {
            // Runtime JS can pass anything; give a clear error instead of a confusing
            // TypeError (e.g. `null`) or a silent no-op before the pattern check.
            if (!raw || typeof raw !== 'object') {
                throw new Error(`Invalid ignore entry at index ${index}: expected a string, RegExp, or { pattern, type } object`);
            }
            pattern = raw.pattern;
            target = raw.type ?? 'both';
        }
        if (typeof pattern !== 'string' && !(pattern instanceof RegExp)) {
            throw new Error(`Invalid ignore entry at index ${index}: "pattern" must be a string or RegExp`);
        }
        if (target !== 'file' && target !== 'dir' && target !== 'both') {
            throw new Error(`Invalid ignore type at index ${index}: "${String(target)}" — expected "file", "dir" or "both"`);
        }
        if (typeof pattern === 'string') {
            try {
                pattern = new RegExp(pattern);
            }
            catch (err) {
                throw new Error(`Invalid ignore pattern at index ${index} ("${describe(raw)}"): ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        return { regex: pattern, target };
    });
}
/**
 * Returns true when `entryName` matches any ignore pattern that applies to the
 * entry kind (`isDirectory`). `lastIndex` is reset first so a `/g`- or
 * `/y`-flagged pattern supplied by the caller cannot carry state between calls
 * and produce alternating results.
 */
function isIgnored(entryName, isDirectory, patterns) {
    for (const { regex, target } of patterns) {
        const applies = target === 'both' || (target === 'file' && !isDirectory) || (target === 'dir' && isDirectory);
        if (!applies)
            continue;
        regex.lastIndex = 0;
        if (regex.test(entryName))
            return true;
    }
    return false;
}

function matchesExtension(name, extensions) {
    if (extensions === 'both') {
        return (name.endsWith('.ts') && !name.endsWith('.d.ts')) || name.endsWith('.js');
    }
    return name.endsWith(`.${extensions}`) && !name.endsWith('.d.ts');
}
/**
 * Scan in depth-first name order so equivalent route candidates have a stable
 * tie-breaker even on filesystems with unspecified directory enumeration order.
 */
function scanControllerFiles(rootDir, options) {
    const routes = [];
    const root = resolve(rootDir);
    const realRoot = realpathSync(root);
    const ancestors = new Set([realRoot]);
    function scanDirectory(dirPath, basePath, realDir) {
        // Dirent types avoid one stat() per entry. Symlinks are the only entries
        // that still stat: the previous implementation used statSync (which
        // follows links), so a link to a directory is scanned as a directory and
        // a link to a file is treated as a file. Broken links fail the stat and
        // are skipped exactly as before.
        const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => compareStrings(a.name, b.name));
        for (const entry of entries) {
            const name = entry.name;
            const entryPath = join(dirPath, name);
            let kind = entry;
            if (entry.isSymbolicLink()) {
                try {
                    kind = statSync(entryPath);
                }
                catch (err) {
                    options.onStatError?.(entryPath, err);
                    continue;
                }
            }
            const isDirectory = kind.isDirectory();
            // Skip ignored entries before validation — a matched folder is skipped
            // whole (no recursion), a matched file silently (no error log). The
            // entry's kind decides which patterns apply (file / dir / both).
            if (isIgnored(name, isDirectory, options.ignore))
                continue;
            if (isDirectory) {
                if (isHttpMethodKeyword(name)) {
                    options.onMethodKeywordDirectory?.(name);
                }
                let dirSegment;
                try {
                    dirSegment = parseDirectorySegment(name);
                }
                catch (err) {
                    options.onInvalidDirectory?.(entryPath, err);
                    continue;
                }
                try {
                    const target = entry.isSymbolicLink() ? realpathSync(entryPath) : join(realDir, name);
                    if (ancestors.has(target)) {
                        options.onReadError?.(entryPath, new Error('symlink cycle'));
                        continue;
                    }
                    ancestors.add(target);
                    try {
                        scanDirectory(entryPath, `${basePath}/${dirSegment}`, target);
                    }
                    finally {
                        // Two sibling aliases to the same target are distinct route mounts.
                        ancestors.delete(target);
                    }
                }
                catch (err) {
                    options.onReadError?.(entryPath, err);
                }
                continue;
            }
            if (!kind.isFile() || !matchesExtension(name, options.extensions))
                continue;
            const validation = validateFileName(name, options.extensions);
            if (validation.valid === false) {
                options.onInvalidFile?.(entryPath, validation.error);
                continue;
            }
            // Custom CLI extensions are already removed; retain dots in the route itself.
            const { method, leaf } = validation;
            const fullPath = leaf ? `${basePath}/${leaf}` : basePath;
            routes.push({ method, filePath: entryPath, routePath: fullPath });
        }
    }
    scanDirectory(root, '', realRoot);
    return routes;
}
function discoverRoutes(dir, { prefix, ignore, ext = 'both', log }) {
    function report(level, message, err) {
        log?.(level, message);
        log?.(level, `   ${level === 'warn' ? '⚠️ ' : '❌'} ${err instanceof Error ? err.message : String(err)}`);
    }
    return scanControllerFiles(dir, {
        ignore, extensions: ext,
        onMethodKeywordDirectory: name => log?.('warn', `⚠️  Warning: Directory name "${name}" is an HTTP method keyword, consider renaming`),
        onInvalidDirectory: (path, err) => report('error', `❌ Skip directory: ${path}`, err),
        onInvalidFile: (path, err) => report('error', `❌ Skip file: ${path}`, err),
        onReadError: (path, err) => report('warn', `⚠️  Skip directory (scan failed): ${path}`, err),
        onStatError: (path, err) => report('warn', `⚠️  Skip entry (stat failed): ${path}`, err),
    }).map(({ method, routePath, filePath }) => ({
        method, path: (prefix + routePath).replace(/\/+/g, '/') || '/', filePath,
    }));
}

function allocateAlias(relativePath, used) {
    const base = 'handler_' + relativePath.replace(/\.(ts|js)$/, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    let alias = base;
    for (let n = 2; used.has(alias); n++)
        alias = base + '_' + n;
    used.add(alias);
    return alias;
}
function literal(value) {
    return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
function regenerateHint(options) {
    const { controllersDir, outputFile, prefix, ext } = options;
    const args = [controllersDir, outputFile, '--prefix', prefix];
    if (options.failOnDuplicate)
        args.push('--fail-on-duplicate');
    if (ext !== 'ts')
        args.push('--ext', ext);
    for (const entry of options.ignore ?? []) {
        if (typeof entry === 'string')
            args.push('--ignore', entry);
        else if (!(entry instanceof RegExp) && typeof entry.pattern === 'string' && (entry.type ?? 'both') === 'both') {
            args.push('--ignore', entry.pattern);
        }
    }
    // A line terminator would end the generated // comment.
    if (args.some(arg => /[\r\n\u2028\u2029]/.test(arg)))
        return '// Regenerate with the original arguments (contain line breaks).';
    const quoted = args.map(arg => /^[\w./-]+$/.test(arg) ? arg : "'" + arg.replace(/'/g, "'\\''") + "'");
    return '// Regenerate: npx auto-router-build-manifest ' + quoted.join(' ');
}
function generateManifest(options) {
    const { controllersDir, outputFile, prefix, ext } = options;
    const ignore = compileIgnorePatterns(options.ignore);
    const normalizedPrefix = prefix.length > 1 && prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    let routes;
    try {
        routes = discoverRoutes(controllersDir, {
            prefix: normalizedPrefix, ext, ignore,
            log: (level, message) => console[level === 'info' ? 'log' : level](message),
        });
    }
    catch (err) {
        throw new Error(`Failed to scan directory: ${err instanceof Error ? err.message : String(err)}`);
    }
    const outputDir = dirname(resolve(outputFile));
    const seen = new Map();
    const aliases = new Set();
    const imports = [];
    const entries = [];
    for (const route of routes.sort(compareRouteOrder)) {
        const key = workerRouteKey(route.method, pathSegments(route.path));
        const kept = seen.get(key);
        if (kept) {
            const detail = `${key} (first ${kept.filePath}, duplicate ${route.filePath})`;
            if (options.failOnDuplicate)
                throw new Error(`Duplicate route: ${detail}`);
            console.warn(`⚠️  Duplicate route skipped: ${detail}`);
            continue;
        }
        seen.set(key, route);
        const alias = allocateAlias(relative(controllersDir, route.filePath), aliases);
        const fromOutput = relative(outputDir, route.filePath).replace(/\.(ts|js)$/, '').split(sep).join('/');
        const target = fromOutput.startsWith('../') ? fromOutput : './' + fromOutput;
        imports.push(`import ${alias} from ${literal(target)}`);
        entries.push(`  { pattern: ${literal(route.path)}, method: ${literal(route.method.toUpperCase())}, handler: ${alias} },`);
    }
    return `// AUTO-GENERATED by @chaeco/auto-router build-worker-manifest
// Do not edit manually.
${regenerateHint(options)}

import type { WorkerManifestRoute } from '@chaeco/auto-router/worker-manifest'
${imports.join('\n')}

export const routes: WorkerManifestRoute[] = [
${entries.join('\n')}
]
`;
}
function parseArgs(argv) {
    const positional = [];
    let prefix = '/api';
    let ext = 'ts';
    let failOnDuplicate = false;
    const ignore = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--fail-on-duplicate') {
            failOnDuplicate = true;
        }
        else if (arg === '--prefix' || arg === '--ext' || arg === '--ignore') {
            const value = argv[++i];
            // Empty prefixes are valid. Never consume another option as a missing value.
            if (value === undefined || value.startsWith('--') || (arg === '--ext' && value === '')) {
                console.error('Error: ' + arg + ' requires ' + (arg === '--ignore' ? 'a regex pattern' : 'a value'));
                return null;
            }
            if (arg === '--prefix')
                prefix = value;
            else if (arg === '--ext')
                ext = value;
            else
                ignore.push(value);
        }
        else if (arg.startsWith('--')) {
            console.error('Error: unknown option ' + arg);
            return null;
        }
        else {
            positional.push(arg);
        }
    }
    if (positional.length !== 2) {
        console.error('Usage: auto-router-build-manifest <controllersDir> <outputFile> [--prefix /api] [--ext ts] [--ignore <regex>]... [--fail-on-duplicate]');
        return null;
    }
    return {
        controllersDir: positional[0],
        outputFile: positional[1],
        prefix,
        ext,
        ignore,
        failOnDuplicate,
    };
}
// On POSIX the installed npm bin is a symlink, unlike a direct node dist/... invocation.
const invoked = process.argv[1];
if (invoked && (import.meta.url === pathToFileURL(resolve(invoked)).href ||
    (existsSync(invoked) && import.meta.url === pathToFileURL(realpathSync(invoked)).href))) {
    const args = parseArgs(process.argv.slice(2));
    if (!args)
        process.exit(1);
    try {
        const manifest = generateManifest(args);
        const outputPath = resolve(args.outputFile);
        mkdirSync(dirname(outputPath), { recursive: true });
        writeFileSync(outputPath, manifest, 'utf-8');
        console.log(`✅ Generated: ${outputPath}`);
    }
    catch (err) {
        console.error(`❌ Error: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
    }
}

export { generateManifest };
//# sourceMappingURL=build-worker-manifest.js.map
