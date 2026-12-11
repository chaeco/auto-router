/**
 * Demo session handling.
 *
 * Authentication is an application concern: the router only registers routes
 * and never decides who may call them. `check.mjs` mints EXAMPLE_SETTINGS_SESSION
 * for one run, so every guard here reads it at request time.
 */
import type { HoaContext } from 'hoa'

/** Token accepted by this run, or undefined when the demo runs unauthenticated. */
export function currentSession(): string | undefined {
  return process.env.EXAMPLE_SETTINGS_SESSION
}

/** True when the request carries `Authorization: Bearer <currentSession>`. */
export function hasSession(ctx: HoaContext): boolean {
  const session = currentSession()
  return !!session && ctx.req.get('authorization') === 'Bearer ' + session
}
