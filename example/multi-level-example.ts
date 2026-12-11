import { fileURLToPath } from 'node:url'
import { Hoa } from 'hoa'
import { router } from '@hoajs/router'
import { autoRouter, type AppLike } from '@chaeco/auto-router'

const directory = (name: string) => fileURLToPath(new URL('./controllers/' + name, import.meta.url))
const app = new Hoa().extend(router()) as Hoa & AppLike

// One batch: these directories are sorted together before anything is registered.
// Neither config classifies its routes — authentication is application middleware.
await autoRouter([
  { dir: directory('admin'), prefix: '/api/admin' },
  { dir: directory('auth'), prefix: '/api/auth' },
])(app)

// A later install appends to the host; it cannot move a route ahead of either group above.
await autoRouter({ dir: directory('users'), prefix: '/api/users' })(app)
for (const { method, path } of app.$routes!.all) {
  console.log(method.padEnd(7), path)
}
export default app
