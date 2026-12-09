import { fileURLToPath } from 'node:url'
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

const directory = (name: string) => fileURLToPath(new URL('./controllers/' + name, import.meta.url))
const app = new Hoa().extend(router()) as Hoa & AppLike

// One batch: these directories are sorted together, while each keeps its auth defaults.
await autoRouter([
  { dir: directory('admin'), prefix: '/api/admin', defaultRequiresAuth: true },
  { dir: directory('auth'), prefix: '/api/auth', defaultRequiresAuth: false },
])(app)

// A later install appends to the host; it cannot move a route ahead of either group above.
await autoRouter({ dir: directory('users'), prefix: '/api/users' })(app)
for (const { method, path, requiresAuth } of app.$routes!.all) {
  console.log(method, path, requiresAuth ? 'protected group' : 'public group')
}
export default app
