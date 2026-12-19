# Hoa example rules

- Use the parent package through its public exports and the existing local file dependency. Do not import the library source directly.
- Use the real Hoa router. Resolve controllers relative to the app module so the compiled app loads the compiled controllers.
- Register the application guard before installing routes. Keep authorization in application middleware; do not restore removed router authentication options or split the flat route registry.
- Keep Hoa handlers in `controllers/` and Fetch handlers in `worker-controllers/`. Regenerate `worker-routes.ts` with `npm run manifest` from this directory; check its imports, methods and `/sample` prefix. Never edit it by hand.
- Update fixtures, assertions and the example README together whenever a route changes.
- Follow the Node version and clean install order in `../.github/workflows/example.yml`. Check for existing edits to tracked build output before rebuilding.
- From the repository root, run `npm run build`, `npm run build --prefix example` and `node example/check.mjs`. Do not substitute the development server for the compiled check. For packaging changes also run `npm run test:package`.
- Exercise the compiled app through `app.fetch` with a fresh demo session only. Verify both protected routes return 401 without a session and 200 with it, and the public users list returns 200. Never use a real session or launch an external service.
