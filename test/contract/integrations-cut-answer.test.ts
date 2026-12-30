// A service that answers a request with a stream of events, and the stream that ends before the answer (worfy-polish
// ticket 544): the network went away, the Mac slept, a gateway closed a long connection. The MCP SDK tells nobody, so
// the call stood till its limit of 10 minutes. Here the request ends at once with the reason, alone, and is not sent
// again; a stream the service can go on with (it gave an event id) is resumed as before, and ends the call only when
// it cannot be. The service is the stub on 127.0.0.1, which writes the streams of these tests itself.
import { mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo, Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { generateCertificate } from '../../src/main/link/identity'
import type { McpToolResult } from '../../src/main/vendors/mcp'
import { startServiceStub, STUB_TOOLS, type ServiceStub, type ServiceStubOptions } from '../fixtures/integrations/service-stub'
import { ms } from '../time-scale'

const TOKEN = 'tok-alpha-5f1c9e2a'
const CUT = 'the connection to the service was cut before its answer'
const CUT_OPENING = 'the connection to the service was cut while it opened'
const CUT_CALL =`Acme: ${CUT}. The service may have run the call all the same: check before you repeat it.`

let root: string
let stub: ServiceStub
let proxy: IntegrationProxy
let id: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-cut-')))
})

afterEach(async () => {
  await proxy.close()
  await stub.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** One Integration on a stub that writes the streams `own` gives. */
async function service(own: NonNullable<ServiceStubOptions['own']>): Promise<void> {
  const tools = ['cut', 'held'].map((name) => ({ name, description: name, inputSchema: { type: 'object' } }))
  stub = await startServiceStub({ bearer: { [TOKEN]: 'alpha' }, tools: [...STUB_TOOLS, ...tools], own })
  const store = new IntegrationStore(join(root, 'integrations'))
  id = store.add({ service: 'custom', label: 'Acme', auth: 'bearer', transport: { kind: 'http', url: stub.url } }).id
  store.setSecret(id, 'access', TOKEN)
  proxy = new IntegrationProxy({ store })
}

/** The tool `name` as a Session calls it. */
async function tool(name: string): Promise<() => Promise<McpToolResult>> {
  const listed = await proxy.sessionServer({ id, name: 'acme', tools: 'all' }).listTools!()
  const found = listed.find((each) => each.name === name)
  if (found === undefined) throw new Error(`the stub lists no ${name}`)
  return () => found.call({})
}

/** What `work` gives, or the word `waiting` when it goes on: a call that hangs is told from one that failed. */
const soon = <T>(work: Promise<T>): Promise<T | 'waiting'> => Promise.race([work, new Promise<'waiting'>((resolve) => setTimeout(resolve, ms(4_000), 'waiting'))])
const refused = (text: string) => ({ content: [{ type: 'text', text }], isError: true })
const stream = (response: ServerResponse, text = ''): ServerResponse => {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.flushHeaders()
  if (text !== '') response.write(text)
  return response
}
const result = (of: number | string | undefined, text: string): string => JSON.stringify({ jsonrpc: '2.0', id: of, result: { content: [{ type: 'text', text }] } })
/** Cuts the connection once what was written is on its way. */
const cut = (response: ServerResponse): void => void setTimeout(() => response.socket?.destroy(), ms(50))
/** A request to a port of this computer that was just let go. */
async function nobodyListens(): Promise<Response> {
  const gone = await startServiceStub({ bearer: {} })
  await gone.close()
  return fetch(gone.url, { method: 'POST', body: '{}' })
}
const ran = (name: string): number => stub.log.filter((entry) => entry.tool === name).length

describe('a stream that ends before the answer', () => {
  it.each<[string, (response: ServerResponse, id: number | string | undefined) => void]>([
    ['cut after its headers', (response) => cut(stream(response))],
    ['cut after a comment', (response) => cut(stream(response, ': still at it\n\n'))],
    ['cut in the middle of the answer', (response, of) => cut(stream(response, `data: ${result(of, 'half').slice(0, 30)}`))],
    ['cut before the empty line that ends the answer', (response, of) => cut(stream(response, `id: 1\r\ndata: ${result(of, 'half')}\r\n`))],
    ['cut after an event id that came with nothing', (response) => cut(stream(response, 'id: 1\n\n'))],
    ['closed by the service with no event', (response) => stream(response).end()],
    ['closed by the service after a message of its own', (response) => stream(response, 'data: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info","data":"x"}}\n\n').end()],
  ])('%s: the call ends at once with the reason, and is not sent again', async (_how, answer) => {
    await service(({ tool: name, id: of }, response) => {
      if (name !== 'cut') return false
      answer(response, of)
      return true
    })
    expect(await soon((await tool('cut'))())).toEqual(refused(CUT_CALL))
    expect(ran('cut')).toBe(1)
    expect(proxy.status(id)?.status).toEqual({ state: 'error', message: CUT })
  }, ms(20_000))

  it('ends that call alone: the call beside it on the same connection gets its answer, and the next call goes through', async () => {
    let held: { response: ServerResponse; of: number | string | undefined } | undefined
    await service(({ tool: name, id: of }, response) => {
      if (name === 'held') held = { response: stream(response), of }
      else if (name === 'cut') cut(stream(response))
      else return false
      return true
    })
    const beside = (await tool('held'))()
    await vi.waitFor(() => expect(held).toBeDefined(), { timeout: ms(5_000) })
    expect(stub.initialized('alpha')).toBe(1)
    expect(await soon((await tool('cut'))())).toEqual(refused(CUT_CALL))
    held?.response.end(`event: message\ndata: ${result(held.of, 'held to the end')}\n\n`)
    expect(await soon(beside)).toEqual({ content: [{ type: 'text', text: 'held to the end' }] })
    expect(ran('held')).toBe(1)
    expect(await (await tool('whoami'))()).toEqual({ content: [{ type: 'text', text: 'dataset alpha' }] })
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
  }, ms(20_000))

  it.each([
    ['initialize', CUT_OPENING],
    ['tools/list', CUT],
  ])('%s: a Session that starts hears of it at once', async (method, reason) => {
    await service((asked, response) => {
      if (asked.method !== method) return false
      cut(stream(response))
      return true
    })
    expect(await soon(tool('whoami').catch((error: unknown) => (error as Error).message))).toBe(`Acme: ${reason}`)
  }, ms(20_000))

  it('a call whose connection was cut while it opened never went out: the text does not say the service may have run it', async () => {
    await service((asked, response) => {
      if (asked.tool !== 'cut' && (asked.method !== 'initialize' || stub.initialized('alpha') === 1)) return false
      cut(stream(response))
      return true
    })
    const call = await tool('cut')
    expect(await soon(call())).toEqual(refused(CUT_CALL))
    expect(await soon(call())).toEqual(refused(`Acme: ${CUT_OPENING}`))
    expect(ran('cut')).toBe(1)
  }, ms(20_000))

  it('a caller of worfy`s own gets the kind of the failure', async () => {
    await service(({ tool: name }, response) => {
      if (name !== 'cut') return false
      stream(response).end()
      return true
    })
    expect(await proxy.request(id, 'cut', {}, ms(4_000))).toEqual({ ok: false, failure: { kind: 'connection', message: CUT, unanswered: true } })
  }, ms(20_000))

  it('an answer that came whole stands, however the stream was cut in pieces and whenever it ended', async () => {
    await service(({ tool: name, id: of }, response) => {
      if (name !== 'cut') return false
      const text = `: hello\r\n\r\ndata: ${result(of, 'größer als ein Stück')}\r\n\r\n`
      const bytes = Buffer.from(text, 'utf8')
      const middle = bytes.indexOf(Buffer.from('ö', 'utf8')) + 1
      stream(response).write(bytes.subarray(0, middle))
      setTimeout(() => {
        response.write(bytes.subarray(middle))
        cut(response)
      }, ms(20))
      return true
    })
    expect(await soon((await tool('cut'))())).toEqual({ content: [{ type: 'text', text: 'größer als ein Stück' }] })
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
  }, ms(20_000))
})

describe('a stream the service can go on with', () => {
  /** The call of `cut` starts with the event 1 and is cut; `resumed` answers each GET that asks to go on. */
  async function resumable(rest: string, resumed: (response: ServerResponse, of: number | string | undefined, turn: number) => void): Promise<string[]> {
    const from: string[] = []
    let call: number | string | undefined
    await service((asked, response, request: IncomingMessage) => {
      if (asked.tool === 'cut') {
        call = asked.id
        cut(stream(response, `retry: 20\nid: 1\ndata:\n\n${rest}`))
        return true
      }
      const last = request.headers['last-event-id']
      if (asked.method !== 'GET' || typeof last !== 'string') return false
      from.push(last)
      resumed(response, call, from.length)
      return true
    })
    return from
  }

  it('is resumed after its last whole event: the call gets its answer, and ran once', async () => {
    const from = await resumable('id: 2\ndata: {"jsonrpc":', (response, of) => stream(response).end(`id: 2\ndata: ${result(of, 'in the end')}\n\n`))
    expect(await soon((await tool('cut'))())).toEqual({ content: [{ type: 'text', text: 'in the end' }] })
    expect(from).toEqual(['1'])
    expect(ran('cut')).toBe(1)
  }, ms(20_000))

  it('cut a second time, it is resumed from the event it came to', async () => {
    const from = await resumable('', (response, of, turn) => {
      if (turn === 1) cut(stream(response, 'id: 7\ndata:\n\n'))
      else stream(response).end(`data: ${result(of, 'in the end')}\n\n`)
    })
    expect(await soon((await tool('cut'))())).toEqual({ content: [{ type: 'text', text: 'in the end' }] })
    expect(from).toEqual(['1', '7'])
  }, ms(20_000))

  it('one failed try is not the end: the next one brings the answer', async () => {
    const from = await resumable('', (response, of, turn) => {
      if (turn === 1) response.writeHead(503).end()
      else stream(response).end(`data: ${result(of, 'in the end')}\n\n`)
    })
    expect(await soon((await tool('cut'))())).toEqual({ content: [{ type: 'text', text: 'in the end' }] })
    expect(from).toEqual(['1', '1'])
  }, ms(20_000))

  it.each<[string, number, (response: ServerResponse) => void]>([
    ['the service does not resume streams (405)', 1, (response) => void response.writeHead(405).end()],
    ['the sign-in is refused (401)', 1, (response) => void response.writeHead(401).end()],
    ['every try is refused', 2, (response) => void response.writeHead(503).end()],
    ['every try fails to connect', 2, (response) => void response.socket?.destroy()],
    ['the resumed stream ends with nothing new', 1, (response) => void stream(response).end()],
    ['an answer with no stream (204)', 1, (response) => void response.writeHead(204).end()],
    ['every try gets 304', 2, (response) => void response.writeHead(304).end()],
    ['every try is sent to a sign-in page of another origin', 2, (response) => void response.writeHead(302, { location: 'http://sign-in.example.com/sso' }).end()],
    ['every try is redirected to nowhere', 2, (response) => void response.writeHead(302).end()],
  ])('%s: the call ends with the reason', async (_how, tries, resumed) => {
    const from = await resumable('', resumed)
    expect(await soon((await tool('cut'))())).toEqual(refused(CUT_CALL))
    expect(from).toHaveLength(tries)
    expect(ran('cut')).toBe(1)
  }, ms(20_000))

  it('a redirect for ever inside the origin ends the call too', async () => {
    await resumable('', (response) => void response.writeHead(302, { location: stub.url }).end())
    expect(await soon((await tool('cut'))())).toEqual(refused(CUT_CALL))
  }, ms(20_000))

  it('a redirect inside the origin is followed and costs no try: after it and one failed try the answer still comes', async () => {
    const from = await resumable('', (response, of, turn) => {
      if (turn === 1 || turn === 3 || turn === 4) response.writeHead(307, { location: stub.url }).end()
      else if (turn === 2) response.writeHead(503).end()
      else stream(response).end(`data: ${result(of, 'in the end')}\n\n`)
    })
    expect(await soon((await tool('cut'))())).toEqual({ content: [{ type: 'text', text: 'in the end' }] })
    expect(from).toHaveLength(5)
  }, ms(20_000))

  it('only tries that fail in a row end it: one before a resumed stream and one after are two single ones', async () => {
    const from = await resumable('', (response, of, turn) => {
      if (turn === 1 || turn === 3) response.writeHead(503).end()
      else if (turn === 2) cut(stream(response, 'id: 2\ndata:\n\n'))
      else stream(response).end(`data: ${result(of, 'in the end')}\n\n`)
    })
    expect(await soon((await tool('cut'))())).toEqual({ content: [{ type: 'text', text: 'in the end' }] })
    expect(from).toEqual(['1', '1', '2', '2'])
  }, ms(20_000))
})

describe('a call that got no answer for another reason', () => {
  const MAY_HAVE_RUN = '. The service may have run the call all the same: check before you repeat it.'
  /** What a call answers when `answer` writes the service's side of it. */
  async function answered(answer: (response: ServerResponse) => void): Promise<McpToolResult | 'waiting'> {
    await service(({ tool: name }, response) => {
      if (name !== 'cut') return false
      answer(response)
      return true
    })
    return soon((await tool('cut'))())
  }

  it('cut before the headers: the text says the service may have run it', async () => {
    expect(await answered((response) => cut(response))).toEqual(refused(`Acme: No answer from ${new URL(stub.url).host}: UND_ERR_SOCKET${MAY_HAVE_RUN}`))
    expect(ran('cut')).toBe(1)
  }, ms(20_000))

  it('cut in the middle of a JSON answer: the same', async () => {
    const got = await answered((response) => {
      response.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' })
      response.write('{"jsonrpc":')
      cut(response)
    })
    expect(got).toEqual(refused(`Acme: No answer from ${new URL(stub.url).host}: UND_ERR_SOCKET${MAY_HAVE_RUN}`))
  }, ms(20_000))

  /** The stub opens the connection, and each call of a tool gets `failing` in place of its answer. */
  async function failingCalls(failing: () => Promise<Response>): Promise<void> {
    await service(() => false)
    const signed: typeof fetch = (input, init) => {
      if (typeof init?.body === 'string' && init.body.includes('"tools/call"')) return failing()
      const headers = new Headers(init?.headers)
      headers.set('authorization', `Bearer ${TOKEN}`)
      return fetch(input, { ...init, headers })
    }
    const store = new IntegrationStore(join(root, 'signed'))
    id = store.add({ service: 'custom', label: 'Acme', auth: 'oauth', transport: { kind: 'http', url: stub.url } }).id
    proxy = new IntegrationProxy({ store, oauth: () => ({ fetch: signed }) })
  }

  // worfy-polish ticket 596: TLS refuses before the request goes out, and that is no trouble of the network.
  it.each([
    ['a certificate nobody vouches for', 'certificate', async () => {
      const { key, certificate } = await generateCertificate('test')
      return createSecureServer({ key, cert: certificate })
    }],
    ['a server that speaks no TLS', 'unreachable', async () => createServer()],
  ] as [string, string, () => Promise<Server>][])('%s: said so, and the call did not run', async (_what, trouble, start) => {
    const server = await start()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = `https://127.0.0.1:${String((server.address() as AddressInfo).port)}/mcp`
      await failingCalls(() => fetch(address, { method: 'POST', body: '{}' }))
      const answer = await proxy.request(id, 'whoami', {}, ms(4_000))
      expect(answer).toEqual({ ok: false, failure: { kind: 'connection', trouble, message: expect.stringMatching(/^(?:The certificate of|No secure connection to) 127\.0\.0\.1/u) as unknown } })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  }, ms(20_000))

  it('an error of the service with the code the MCP SDK has for a closed connection is the service`s answer', async () => {
    let held: { response: ServerResponse; of: number | string | undefined } | undefined
    await service(({ tool: name, id: of }, response) => {
      if (name === 'held') held = { response: stream(response), of }
      else if (name === 'cut') response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: of, error: { code: -32000, message: 'this board is archived' } }))
      else return false
      return true
    })
    const beside = (await tool('held'))()
    await vi.waitFor(() => expect(held).toBeDefined(), { timeout: ms(10_000) })
    const answer = await proxy.request(id, 'cut', {}, ms(4_000))
    expect(answer).toEqual({ ok: false, failure: { kind: 'service', anew: true, message: expect.stringContaining('this board is archived') as unknown } })
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
    // A service that lost the session may say so with this code: the next call opens another, and the call beside goes on.
    expect(await (await tool('whoami'))()).toEqual({ content: [{ type: 'text', text: 'dataset alpha' }] })
    expect(stub.initialized('alpha')).toBe(2)
    held?.response.end(`event: message\ndata: ${result(held.of, 'held to the end')}\n\n`)
    expect(await soon(beside)).toEqual({ content: [{ type: 'text', text: 'held to the end' }] })
  }, ms(20_000))

  const because = (cause: object) => (): Promise<Response> => Promise.reject(new TypeError('fetch failed', { cause }))
  const connect = { code: 'ECONNREFUSED', syscall: 'connect' }
  it.each<[string, boolean, () => Promise<Response>, string]>([
    ['nobody listens at the address', false, nobodyListens, 'ECONNREFUSED'],
    ['no address of the host answers', false, because({ code: 'ECONNREFUSED', errors: [connect, connect] }), 'ECONNREFUSED'],
    ['the name of the host is not found', false, because({ code: 'ENOTFOUND', syscall: 'getaddrinfo' }), 'ENOTFOUND'],
    ['the connection took too long to open', false, because({ code: 'UND_ERR_CONNECT_TIMEOUT' }), 'UND_ERR_CONNECT_TIMEOUT'],
    ['the network went away with the request out', true, because({ code: 'ECONNRESET', syscall: 'read' }), 'ECONNRESET'],
    ['the service was silent for too long', true, because({ code: 'UND_ERR_HEADERS_TIMEOUT' }), 'UND_ERR_HEADERS_TIMEOUT'],
  ])('%s: the text says it may have run — %s', async (_how, mayHaveRun, failing, code) => {
    await failingCalls(failing)
    expect(await soon((await tool('whoami'))())).toEqual(refused(`Acme: ${mayHaveRun ? 'No answer from' : 'Could not reach'} ${new URL(stub.url).host}: ${code}${mayHaveRun ? MAY_HAVE_RUN : ''}`))
  }, ms(20_000))

  it('an HTTP error whose body has the type of a stream keeps its own text', async () => {
    const got = await answered((response) => void response.writeHead(400, { 'content-type': 'text/event-stream' }).end('data: {"error":"bad arguments"}\n\n'))
    expect(got).toEqual(refused('Acme: Streamable HTTP error: Error POSTing to endpoint: data: {"error":"bad arguments"}'))
  }, ms(20_000))
})
