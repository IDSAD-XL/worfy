// Read by the typecheck of this folder alone (`npm run check`): the Worker and the hand-written part of the limit in
// src/index.ts against the real types of Workers and against the bindings of cloudflare.config.ts.
import worker, { type Env } from '../src/index'

/** Of the server: the trial in the same file has no bindings, so there each of them may be missing. */
type Bound = Required<Cloudflare.Env>

export const handler: ExportedHandler<Bound> = worker
export const env = (real: Bound): Env => real
