// Read by the typecheck of this folder alone (`npm run check`): the Worker and the hand-written part of D1 in
// src/store.ts against the real types of Workers and against the bindings of cloudflare.config.ts.
import type { Env } from '../src/index'
import worker from '../src/worker'

export const handler: ExportedHandler<Cloudflare.Env> = worker
export const env = (real: Cloudflare.Env): Env => real
