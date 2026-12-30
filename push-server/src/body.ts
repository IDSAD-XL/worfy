// What a request may hold. Apart from ./index.ts, which the Workers runtime starts: there it takes every export for a handler.
import { z } from 'zod'

/** A push of the largest size has about 3.4 KB of JSON. */
export const BODY_BYTES_MAX = 4096
const BODY_MS = 10_000
/** Of the sealed text in base64: with everything around it, a push stays under the 4096 bytes Apple takes. */
const TEXT_MAX = 3072

export const pushSchema = z.strictObject({
  device: z.string().regex(/^(?:[0-9a-f]{2}){32,100}$/i).toLowerCase(),
  text: z.base64().min(1).max(TEXT_MAX),
  kind: z.enum(['normal', 'urgent']),
  /** Apple sees it: a hash with a key, never a name. */
  collapse: z.string().regex(/^[\w-]{1,64}$/).optional(),
})

/** The body, or the status that refuses it: over the limit, or not here in time. Content-Length may be missing or wrong. */
export async function readBody(request: Request): Promise<Uint8Array | 408 | 413> {
  if (Number(request.headers.get('content-length')) > BODY_BYTES_MAX) return 413
  const body = new Uint8Array(BODY_BYTES_MAX)
  let size = 0
  if (!request.body) return body.subarray(0, 0)
  const reader = (request.body as ReadableStream<Uint8Array>).getReader()
  // One limit for the whole body: a sender that drips a byte now and then would never reach one for each read.
  let stopClock = (): void => {}
  const tooLate = new Promise<undefined>((resolve) => {
    const clock = setTimeout(() => resolve(undefined), BODY_MS)
    stopClock = () => clearTimeout(clock)
  })
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), tooLate])
      if (next?.done) return body.subarray(0, size)
      if (!next || size + next.value.length > BODY_BYTES_MAX) {
        // Not waited for: the answer does not hang on what the sender does.
        reader.cancel().catch(() => {})
        return next ? 413 : 408
      }
      body.set(next.value, size)
      size += next.value.length
    }
  } finally {
    stopClock()
  }
}

/** The JSON of a body, or undefined: no push is that either. */
export function parseJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    return undefined
  }
}
