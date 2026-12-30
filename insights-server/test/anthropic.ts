// Stand-ins for the two places a cause comes from, one server on 127.0.0.1: the Messages API of Anthropic, and the files of the public
// repository. `connect` sends what the Worker asks of these two addresses to it and nothing else.
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const ANTHROPIC = 'https://api.anthropic.com'
const SOURCES = 'https://raw.githubusercontent.com'

interface Body {
  model: string
  max_tokens: number
  messages: { role: string; content: { type: string; text: string }[] }[]
  output_config: { effort: string; format: { type: string; schema: unknown } }
}
interface Asked {
  headers: IncomingHttpHeaders
  body: Body
}
/** What it answers: a reply with this JSON as its text, another response, or `lost`, which hangs up. */
export type Said = { answer: unknown; usage?: { input_tokens: number; output_tokens: number }; stop_reason?: string } | { status: number; body: unknown } | 'lost'

/** An error as Anthropic sends it. */
export const refusal = (status: number, type: string, message: string, details?: object): Said => ({ status, body: { type: 'error', error: { type, message, details }, request_id: 'req_1' } })

export class LocalAnthropic {
  /** The key it takes. */
  key = 'sk-ant-api03-right'
  /** The files of the repository, by \`<commit>/<path>\`. */
  files = new Map<string, string>()
  /** The paths that were read. */
  read: string[] = []
  /** A status in place of every file. */
  noFiles: number | undefined
  asked: Asked[] = []
  /** The next answer. */
  says: (asked: Asked) => Said | Promise<Said> = () => ({ answer: { outcome: 'not-found', cause: '', source: [], log: [] } })
  private readonly server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => void this.answer(request.url!, request.headers, Buffer.concat(chunks).toString('utf8'), response))
  })

  /** Returns a `fetch` for the Worker; any other address goes to `others`. */
  async connect(others: typeof fetch): Promise<typeof fetch> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
    const { port } = this.server.address() as AddressInfo
    const real = globalThis.fetch
    return (input, init) => {
      const { origin, href } = new URL(input as string)
      return origin === ANTHROPIC || origin === SOURCES ? real(href.replace(origin, `http://127.0.0.1:${port}`), init) : others(input, init)
    }
  }

  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  private async answer(url: string, headers: IncomingHttpHeaders, body: string, response: ServerResponse): Promise<void> {
    if (url !== '/v1/messages') return this.file(url, response)
    const asked = { headers, body: JSON.parse(body) as Body }
    this.asked.push(asked)
    const said =
      headers['anthropic-version'] !== '2026-10-21'
        ? refusal(400, 'invalid_request_error', 'anthropic-version: header is required')
        : headers['x-api-key'] !== this.key
          ? refusal(401, 'authentication_error', 'invalid x-api-key')
          : await this.says(asked)
    if (said === 'lost') return void response.destroy()
    const [status, value] = 'status' in said ? [said.status, said.body] : [200, this.reply(asked.body.model, said)]
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
  }

  private reply(model: string, { answer, usage = { input_tokens: 9_000, output_tokens: 700 }, stop_reason = 'end_turn' }: Extract<Said, { answer: unknown }>): object {
    return {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model,
      content: [
        { type: 'thinking', thinking: '', signature: 'c2lnbmF0dXJl' },
        { type: 'text', text: JSON.stringify(answer) },
      ],
      stop_reason,
      stop_sequence: null,
      usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...usage },
    }
  }

  private file(url: string, response: ServerResponse): void {
    const path = url.replace('/IDSAD-XL/worfy/', '')
    this.read.push(path)
    const text = this.files.get(path)
    const status = this.noFiles ?? (text === undefined ? 404 : 200)
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(status === 200 ? text : `${status}: no`)
  }
}
