// What a request may hold. Apart from ./index.ts, which the Workers runtime starts: there it takes every export for a handler.
import { z } from 'zod'

/** A push of the largest size has about 3.4 KB of JSON. */
export const BODY_BYTES_MAX = 4096
/** Of the sealed text in base64: with everything around it, a push stays under the 4096 bytes Apple takes. */
const TEXT_MAX = 3072

export const pushSchema = z.strictObject({
  device: z.string().regex(/^(?:[0-9a-f]{2}){32,100}$/i).toLowerCase(),
  text: z.base64().min(1).max(TEXT_MAX),
  kind: z.enum(['normal', 'urgent']),
  /** Apple sees it: a hash with a key, never a name. */
  collapse: z.string().regex(/^[\w-]{1,64}$/).optional(),
})

/** The body, or undefined when it is over the limit. Content-Length may be missing or wrong. */
export async function readBody(request: Request): Promise<Uint8Array | undefined> {
  if (Number(request.headers.get('content-length')) > BODY_BYTES_MAX) return undefined
  const body = new Uint8Array(BODY_BYTES_MAX)
  let size = 0
  if (!request.body) return body.subarray(0, 0)
  const reader = (request.body as ReadableStream<Uint8Array>).getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return body.subarray(0, size)
    if (size + value.length > BODY_BYTES_MAX) {
      await reader.cancel()
      return undefined
    }
    body.set(value, size)
    size += value.length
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
