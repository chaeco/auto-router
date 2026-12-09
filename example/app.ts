import { fileURLToPath } from 'node:url'
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

interface Metadata { audit?: boolean }
const app = new Hoa().extend(router()) as Hoa & AppLike<Metadata>

// Registration is asynchronous. These options classify routes; no JWT middleware is installed.
await autoRouter({
  dir: fileURLToPath(new URL('./controllers', import.meta.url)),
  prefix: '/api',
  defaultRequiresAuth: true,
  forcePublic: ['/api/auth/*'],
  forceProtected: ['/api/admin/*', 'POST /api/users'],
})(app)

for (const route of app.$routes!.all) {
  console.log(route.method, route.path, route.requiresAuth ? 'protected group' : 'public group',
    route.meta?.audit ? '(audited)' : '')
}

// In-process Hoa request, not a listening server. The handler reads ctx.req.params.
const response = await app.fetch(new Request('http://example/api/users/42/settings'))
console.log(response.status, await response.text())
export default app
