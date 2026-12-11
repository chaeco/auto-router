import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const session = randomUUID()
process.env.EXAMPLE_SETTINGS_SESSION = session
const { default: app } = await import('./dist/app.js')
const routes = app.$routes.all
for (const path of ['/api/users', '/api/users/:userId/settings']) {
  assert.ok(routes.some(r => r.method === 'GET' && r.path === path), 'Required route missing: ' + path)
}
// The router registers routes only: one flat list, and each entry carries just
// method / path / its own meta — no auth classification is added.
assert.deepEqual(Object.keys(app.$routes), ['all'])
const allowed = ['method', 'path', 'meta']
assert.ok(
  routes.every(r => Object.keys(r).every(k => allowed.includes(k))),
  'Registry entries must carry method/path/meta only, got: ' + JSON.stringify(routes[0])
)
const get = (path, headers) => app.fetch(new Request('http://example' + path, { headers }))
assert.equal((await get('/api/users/42/settings')).status, 401)
const response = await get('/api/users/42/settings', { authorization: 'Bearer ' + session })
assert.equal(response.status, 200)
assert.deepEqual(await response.json(), { userId: '42', theme: 'dark', notifications: true })
// Anonymous access to the admin area is refused by the application guard too.
assert.equal((await get('/api/admin/users')).status, 401)
assert.equal((await get('/api/admin/users', { authorization: 'Bearer ' + session })).status, 200)
const publicResponse = await get('/api/users')
assert.equal(publicResponse.status, 200)
assert.equal((await publicResponse.json()).users[0].name, 'Alice')
console.log('Compiled Hoa example: protected 401/200, public 200')
