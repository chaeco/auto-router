import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const session = randomUUID()
process.env.EXAMPLE_SETTINGS_SESSION = session
const { default: app } = await import('./dist/app.js')
const routes = app.$routes.all
for (const [path, protectedRoute] of [['/api/users', false], ['/api/users/:userId/settings', true]]) {
  assert.ok(routes.some(r => r.method === 'GET' && r.path === path && r.requiresAuth === protectedRoute), 'Required route missing or misclassified: ' + path)
}
const get = (path, headers) => app.fetch(new Request('http://example' + path, { headers }))
assert.equal((await get('/api/users/42/settings')).status, 401)
const response = await get('/api/users/42/settings', { authorization: 'Bearer ' + session })
assert.equal(response.status, 200)
assert.deepEqual(await response.json(), { userId: '42', theme: 'dark', notifications: true })
const publicResponse = await get('/api/users')
assert.equal(publicResponse.status, 200)
assert.equal((await publicResponse.json()).users[0].name, 'Alice')
console.log('Compiled Hoa example: protected 401/200, public 200')
