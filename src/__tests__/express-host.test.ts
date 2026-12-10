import express from 'express'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { createHandler, staticAutoRouter } from '../index'

it('registers a plain req/res handler on Express 5; native error handling belongs to the host', async () => {
  const app = express()
  await staticAutoRouter({ logging: false, routes: [
    { method: 'get', path: '/users/:userId', handler: createHandler<express.Request, express.Response>(
      (req, res) => res.status(201).json(req.params)) },
    { method: 'get', path: '/error', handler: async () => { throw new Error('host error') } },
  ] })(app)
  const errors: express.ErrorRequestHandler = (err, _req, res, _next) => { res.status(422).send(err.message) }
  app.use(errors)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const user = await fetch(base + '/users/Ada%20L', { headers: { connection: 'close' } })
    expect([user.status, await user.json()]).toEqual([201, { userId: 'Ada L' }])
    const error = await fetch(base + '/error', { headers: { connection: 'close' } })
    expect([error.status, await error.text()]).toEqual([422, 'host error'])
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()))
  }
})
