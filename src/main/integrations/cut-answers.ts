// A service may answer a request with a stream of events, and the stream may end before the answer: the network went
// away, the Mac slept, a gateway closed a long connection. The MCP SDK (client/streamableHttp.js) tells the request
// nothing of it, so a tool call stood until its limit of 10 minutes (worfy-polish ticket 544). Here that one request
// ends at once with an error of the protocol that says so; the others on the connection go on.
//
// - A stream the service gave an event id on is not over: the SDK asks the service to go on from that event (a GET with
//   Last-Event-ID). The request ends only when that cannot bring the answer: the service does not resume streams or
//   refuses the sign-in, the SDK gave up (any answer that is not ok is a failed try, a redirect out of the origin too),
//   or a stream ended with no new id, after which the SDK asks for no event.
// - Whether a stream had an id is the SDK's word (`onresumptiontoken`), not a second reading of the events here. So that
//   its word is out by then, the end of a stream is told by an event of worfy's own put after the last one (ENDED).
// - Nothing is sent again: the service may have run the call.
import type { StreamableHTTPClientTransport, StreamableHTTPClientTransportOptions } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js'

type Fetch = NonNullable<StreamableHTTPClientTransportOptions['fetch']>

/** Why a request whose stream ended early failed. */
export const CUT_MESSAGE = 'the connection to the service was cut before its answer'
/** The code of the error: ConnectionClosed of the MCP SDK. */
const CUT_CODE = -32000

/** The notification that stands for the end of a stream; `params.id` is the request it answered. */
const ENDED = 'notifications/worfy/stream-ended'

/** The SDK's own numbers, given to it by name: a request ends when the SDK stops asking (`maxRetries` tries in a row). */
export const RECONNECTION = { initialReconnectionDelay: 1000, maxReconnectionDelay: 30_000, reconnectionDelayGrowFactor: 1.5, maxRetries: 2 }

/** The errors of requests the service had answered 401 or 403 to (afterRefusal). */
const afterRefusals = new WeakSet<object>()

/**
 * Whether `error` ended a request the service had refused with 401 or 403: the MCP SDK signs in and sends it again, and
 * this is why that did not work. The service did not run the request (worfy-polish ticket 596).
 */
export const afterRefusal = (error: unknown): boolean => typeof error === 'object' && error !== null && afterRefusals.has(error)

/** A request whose answer has not come. */
interface Waiting {
  /** The service answered its last POST with 401 or 403. */
  refused: boolean
  /** The last event id of its streams: what the SDK resumes from. */
  token: string | null
  /** Whether the stream being read gave an event id. */
  resumable: boolean
  /** The tries to resume that failed in a row. */
  failed: number
}

export interface CutAnswers {
  /** The transport's `fetch`, over `inner`. */
  fetch: Fetch
  /** Follows the requests of `transport`; before the client connects it. */
  follow(transport: StreamableHTTPClientTransport): void
}

/**
 * What ends each request of one connection whose stream ended before its answer. `withinOrigin` is fetchWithinOrigin of
 * the MCP SDK (shared/transport.js): a fetch that follows a redirect only inside the origin.
 */
export function cutAnswers(inner: Fetch, withinOrigin: (inner: Fetch) => Fetch): CutAnswers {
  // The redirects of a try are followed here, by the SDK's own rule, so that one try is one call of `resumed`.
  const followed = withinOrigin(inner)
  const waiting = new Map<RequestId, Waiting>()
  let deliver: (message: JSONRPCMessage) => void = () => undefined
  const end = (id: RequestId): void => deliver({ jsonrpc: '2.0', id, error: { code: CUT_CODE, message: CUT_MESSAGE } })

  const resumed = async (id: RequestId, request: Waiting, ask: () => Promise<Response>): Promise<Response> => {
    const failed = (): void => {
      request.failed += 1
      if (request.failed >= RECONNECTION.maxRetries) end(id)
    }
    let response: Response
    try {
      response = await ask()
    } catch (error) {
      failed()
      throw error
    }
    // 405: the service resumes no streams. 401: the SDK signs in, then opens a stream that is not this request's.
    if (response.status === 405 || response.status === 401) end(id)
    else if (!response.ok) failed()
    else {
      request.failed = 0
      return toldAtEnd(response, id)
    }
    return response
  }

  return {
    fetch: async (url, init) => {
      if (init?.method === 'POST') {
        const id = requestId(init.body)
        const request = id === null ? undefined : waiting.get(id)
        if (request !== undefined) request.refused = false
        const response = await inner(url, init)
        if (request !== undefined) request.refused = response.status === 401 || response.status === 403
        // The body of an HTTP error is the text the agent reads: nothing is put after it.
        if (!response.ok || !/^text\/event-stream\b/iu.test(response.headers.get('content-type') ?? '')) return response
        return id === null ? response : toldAtEnd(response, id)
      }
      const token = new Headers(init?.headers).get('last-event-id')
      const found = token === null ? undefined : [...waiting].find(([, request]) => request.token === token)
      if (found === undefined) return inner(url, init)
      found[1].resumable = false
      return resumed(...found, () => followed(url, { ...init, redirect: undefined }))
    },
    follow: (transport) => {
      deliver = (message) => transport.onmessage?.(message)
      // The client keeps the handler it finds and calls it before its own.
      transport.onmessage = (message) => {
        if ('method' in message) {
          const id = message.method === ENDED ? (message.params as { id: RequestId }).id : null
          if (id !== null && waiting.get(id)?.resumable === false) end(id)
        } else if (message.id !== undefined) waiting.delete(message.id)
      }
      const send = transport.send.bind(transport)
      transport.send = async (message, options) => {
        if (Array.isArray(message) || !('method' in message)) return send(message, options)
        if (!('id' in message)) {
          // The caller cancelled the request, or its time is over: nobody waits for it.
          if (message.method === 'notifications/cancelled') waiting.delete((message.params as { requestId: RequestId }).requestId)
          return send(message, options)
        }
        const request: Waiting = { refused: false, token: null, resumable: false, failed: 0 }
        waiting.set(message.id, request)
        try {
          await send(message, {
            ...options,
            onresumptiontoken: (token) => {
              request.token = token
              request.resumable = true
              options?.onresumptiontoken?.(token)
            },
          })
        } catch (error) {
          // The SDK sends the request again through this same place once it has signed in: that one's failure is its own.
          const last = waiting.get(message.id) === request
          waiting.delete(message.id)
          if (last && request.refused && typeof error === 'object' && error !== null) afterRefusals.add(error)
          throw error
        }
      }
    },
  }
}

/** The id of the JSON-RPC request in `body`; null when it is not one. */
function requestId(body: RequestInit['body']): RequestId | null {
  if (typeof body !== 'string') return null
  try {
    const { method, id } = JSON.parse(body) as { method?: unknown; id?: unknown }
    return typeof method === 'string' && (typeof id === 'string' || typeof id === 'number') ? id : null
  } catch {
    return null
  }
}

const LF = 10
const CR = 13

/** `response` whose stream, closed or cut, ends with the event ENDED of the request `id`; one with no body is a stream that has only that event. */
function toldAtEnd(response: Response, id: RequestId): Response {
  const reader = response.body?.getReader()
  let last: number | undefined
  const body = new ReadableStream<Uint8Array>({
    pull: async (stream) => {
      const read = await reader?.read().catch(() => null)
      if (read && !read.done) {
        last = read.value.at(-1) ?? last
        stream.enqueue(read.value)
        return
      }
      // An event cut in the middle is not the service's word: its line ends, and an empty id and a name of its own make
      // the SDK pass it by, as it does an event no empty line ended.
      const line = last === undefined || last === LF || last === CR ? '' : '\n'
      const ended = JSON.stringify({ jsonrpc: '2.0', method: ENDED, params: { id } })
      stream.enqueue(new TextEncoder().encode(`${line}id:\nevent: cut\n\ndata: ${ended}\n\n`))
      stream.close()
    },
    cancel: (reason) => reader?.cancel(reason),
  })
  // 204 may have no body, and this one has: 200 then.
  return new Response(body, { status: response.body === null ? 200 : response.status, headers: response.headers })
}
