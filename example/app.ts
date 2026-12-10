import { fileURLToPath } from 'node:url'
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

const app = new Hoa().extend(router()) as Hoa & AppLike
await autoRouter({
  dir: fileURLToPath(new URL('./controllers', import.meta.url)),
  prefix: '/api',
  defaultRequiresAuth: true,
  forcePublic: ['/api/auth/*', 'GET /api/users'],
})(app)

export default app
