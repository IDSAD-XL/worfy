// The push server (worfy-mobile ticket 09, ADR-0134): takes a notification a computer has sealed for its phone, signs the request with
// the key of Apple and hands it over. It stores nothing. The text is sealed before it comes here and is opened on the phone alone.
//
// It is an open address, so nothing of a request is read before its sender is known (./sender.ts). An answer has one word for the
// result or the name of a field; the log has the path and the kind of a failure. Neither ever has a value.
import { sendToApple, type AppleEnv } from './apple'
import { parseJson, pushSchema, readBody } from './body'
import { isSender, sha256, type SenderEnv } from './sender'

export interface Env extends SenderEnv, AppleEnv {
  /** 60 a minute for each key it is asked for (cloudflare.config.ts). Cloudflare counts, near the sender and not exactly. */
  DEVICE_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> }
}

const refuse = (status: 401 | 404 | 408 | 413 | 500): Response => new Response(null, { status })
const later = (seconds: number): Response => Response.json({ result: 'later' }, { headers: { 'retry-after': String(seconds) } })

const NAME = 'POST /v1/push'
/** Only words of this server: an error of the runtime may quote a value, so its class alone is told. */
const log = (what: string): void => console.error(`[push] ${NAME}: ${what}`)

async function push(request: Request, env: Env): Promise<Response> {
  if (!(await isSender(request, env))) return refuse(401)
  const body = await readBody(request)
  if (typeof body === 'number') return refuse(body)
  const parsed = pushSchema.safeParse(parseJson(body))
  // The place of the first issue. For a field that does not belong there it is the body: the name is the sender's text.
  if (!parsed.success) return Response.json({ field: parsed.error.issues[0]?.path.join('.') || 'body' }, { status: 400 })
  // By a hash: the token of a device is nobody's business, not even the counter's.
  if (!(await env.DEVICE_LIMIT.limit({ key: await sha256(parsed.data.device) })).success) return later(60)
  const outcome = await sendToApple(env, parsed.data, Date.now())
  if ('why' in outcome) log(outcome.why)
  return outcome.result === 'later' ? later(outcome.after) : Response.json({ result: outcome.result })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (`${request.method} ${new URL(request.url).pathname}` !== NAME) return refuse(404)
    try {
      return await push(request, env)
    } catch (error) {
      log(`failed, ${error instanceof Error ? error.name : 'not an Error'}`)
      return refuse(500)
    }
  },
}
