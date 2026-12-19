# Repository rules

## Implementation

- Use ESM, two spaces, single quotes and no semicolons in TypeScript and scripts. Comment on decisions and constraints, not syntax.
- Share discovery, file-name validation and path construction between runtime loading and manifest generation. Preserve the runtime default of TypeScript plus JavaScript, the CLI default of TypeScript only, and the exclusion of declaration files.
- Keep deterministic registration order, including segment priority and method tie-breaks. Ignore parameter names in route identity; do not record a route the host rejected.
- Keep the Worker entry and shared ordering code free of Node built-ins and vendor-specific runtime requirements. Leave access control to application middleware.
- Reject invalid plugin configuration at creation. Log and skip per-file failures and missing directories. Preserve public error text or update the matching tests and documentation with any intentional change.
- Keep the root and Worker exports, generated declarations, packaged-consumer checks and both README API sections consistent.

## Documentation and generated files

- Keep English and Chinese READMEs aligned: one H1 each, matching section order, one API H3 per public function, matching tables and code examples. Cite source paths and line numbers for behavior and verify them after edits.
- Keep this guide tracked and included in the package. Keep example-only rules in `example/AGENTS.md` and out of the published package.
- Never hand-edit `dist/`, `example/worker-routes.ts` or `llms-full.txt`. Check for existing edits before rebuilding. Use `npm run build`, `npm run manifest --prefix example` and `npm run docs:llms`, respectively.
- Regenerate the LLM bundle after changing `llms.txt`, `README.md` or `docs/benchmarks.md`. Run the generator twice and verify the second run changes nothing.
- Edit `docs/index.html` directly for the documentation page. Let CI copy it to the site; use `npm run build:docs` for version badges.

## Verification

- From the repository root, run `npm run typecheck`, `npm run build`, `npm test` and `npm run test:package`. Use Node 20+ to exercise the real Hoa host; preserve Node 18 support for the library.
- Include focused regression tests for behavior changes. Use `npm run test:coverage` to check coverage. Do not substitute unit tests for the installed-tarball, CLI, declaration and bundled Worker checks.
- Run `npm run docs:readme`, `npm run docs:llms:check` and `npm run build:docs -- --check`. Check the generated diff and CLI shebang.
- Run `npm run bench` after building when a change can affect matching or registration. Reproduce the documented environment and report the machine and revision before updating benchmark numbers. Do not replace the baseline with a run on a different or busy host.
