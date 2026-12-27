// The proxy of an Integration (worfy-integrations ticket 06; ADR-0111 item 1; spec, implementation decisions, Proxy):
// worfy main keeps one connection to the service per Integration and Machine, shared by every Session, and a Session
// gets an MCP server of worfy's whose tools are the service's, cut by the Project's tools filter, each description led
// by the Integration's label. Here the Session side is what Claude Code meets: the SDK server claudeMcpServer makes of
// the proxy's server (a low-level Server of the MCP SDK), reached through an MCP client over an in-memory transport.
// The service side is a stub on 127.0.0.1 (test/fixtures/integrations/service-stub.ts) and a stdio stub
// (stdio-service-stub.mjs); no real service, no real token.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IntegrationProxy, retryAfterMs, signInNeeded, toolsCost, type SessionEntry } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { claudeMcpServer } from '../../src/main/vendors/claude/mcp'
import type { IntegrationTools } from '../../src/shared/integrations/types'
import { CONCURRENT_TOOLS, startServiceStub, STUB_TOOLS, type ServiceStub } from '../fixtures/integrations/service-stub'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const mocks = vi.hoisted(() => ({ agentEnv: vi.fn() }))
vi.mock('../../src/main/agent/env', () => ({ agentEnv: mocks.agentEnv }))

/** The first folder of the agent environment's PATH: a stdio server starts with it first (the login shell's PATH). */
const LOGIN_BIN = join(tmpdir(), 'worfy-login-shell-bin')

const TOKEN_A = 'tok-alpha-5f1c9e2a'
const TOKEN_B = 'tok-beta-7d3b8e41'
const STDIO_STUB = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'integrations', 'stdio-service-stub.mjs')

let root: string
let stub: ServiceStub
let store: IntegrationStore
let proxy: IntegrationProxy
let clients: Client[] = []

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-proxy-')))
  mocks.agentEnv.mockReset().mockResolvedValue({ env: { PATH: [LOGIN_BIN, process.env.PATH ?? ''].join(delimiter) }, from: 'login-shell' })
  stub = await startServiceStub({ bearer: { [TOKEN_A]: 'alpha', [TOKEN_B]: 'beta' } })
  store = new IntegrationStore(join(root, 'integrations'))
  proxy = new IntegrationProxy({ store })
})

afterEach(async () => {
  for (const client of clients) await client.close()
  clients = []
  await proxy.close()
  await stub.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** A custom server on the stub's address signed in with a Bearer token. */
function addHttp(label: string, token: string | null): string {
  const added = store.add({ service: 'custom', label, auth: 'bearer', transport: { kind: 'http', url: stub.url } })
  if (token !== null) store.setSecret(added.id, 'access', token)
  return added.id
}

/** One Session's server of an Integration, as Claude Code meets it: an MCP client of the SDK server claudeMcpServer made. */
async function session(id: string, name: string, tools: IntegrationTools = 'all'): Promise<Client> {
  const entry: SessionEntry = { id, name, tools }
  const server = await claudeMcpServer(proxy.sessionServer(entry))
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  await (server.instance as unknown as { connect(transport: InMemoryTransport): Promise<void> }).connect(theirs)
  const client = new Client({ name: 'claude-code-stand-in', version: '1.0.0' })
  await client.connect(ours)
  clients.push(client)
  return client
}

type Content = { type: string; text?: string }
const textOf = (result: unknown): string =>
  (((result as { content?: unknown }).content ?? []) as Content[])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n')

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args })
/** `text` as a literal part of a regular expression. */
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const toolCalls = () => stub.log.filter((entry) => entry.method === 'tools/call').length

describe('two Integrations on one address', () => {
  it('each reaches the service with its own token and answers with its own data', async () => {
    const a = await session(addHttp('Acme — alpha', TOKEN_A), 'acme-alpha')
    const b = await session(addHttp('Acme — beta', TOKEN_B), 'acme-beta')
    expect(textOf(await call(a, 'whoami'))).toBe('dataset alpha')
    expect(textOf(await call(b, 'whoami'))).toBe('dataset beta')
    expect(stub.log.filter((entry) => entry.method === 'tools/call').map((entry) => entry.dataset)).toEqual(['alpha', 'beta'])
  })

  it('two Sessions of one Integration share one connection to the service', async () => {
    const id = addHttp('Acme — alpha', TOKEN_A)
    const first = await session(id, 'acme-alpha')
    const second = await session(id, 'acme-alpha')
    await Promise.all([first.listTools(), second.listTools()])
    await Promise.all([call(first, 'whoami'), call(second, 'whoami'), call(first, 'list_items')])
    expect(stub.initialized('alpha')).toBe(1)
  })

  it('a session the service forgot (404) is opened again once, and the call goes through', async () => {
    const client = await session(addHttp('Acme — alpha', TOKEN_A), 'acme-alpha')
    expect(textOf(await call(client, 'whoami'))).toBe('dataset alpha')
    stub.expireSessions()
    const again = await call(client, 'whoami')
    expect(again.isError).not.toBe(true)
    expect(textOf(again)).toBe('dataset alpha')
    expect(stub.initialized('alpha')).toBe(2)
  })
})

describe('a stdio server worfy starts itself', () => {
  it('gets its secret in the environment, never in its arguments, and the PATH of the login shell', async () => {
    const added = store.add({
      service: 'custom',
      label: 'Local tool',
      auth: 'none',
      transport: { kind: 'stdio', command: scriptNode(), args: [STDIO_STUB, '--verbose'], env: {}, secretEnv: ['STUB_API_KEY'] },
    })
    store.setSecret(added.id, 'env:STUB_API_KEY', 'stdio-alpha-key')
    const client = await session(added.id, 'local-tool')
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['whoami', 'slow'])
    // The stub saw its key in its environment (dataset alpha), not among its arguments, of which it got the one given,
    // and the agent environment's PATH first, so a command such as npx is found as in a terminal.
    expect(textOf(await call(client, 'whoami'))).toMatch(new RegExp(`^dataset alpha; keyInArgs=false; args=1; firstPath=${escape(LOGIN_BIN)}; pid=\\d+$`, 'u'))
  }, ms(20_000))

  it('a bare command name is found on the PATH of the login shell — on Windows a .cmd shim, run through cmd.exe', async () => {
    // As `npx` is: a shim in a folder of the login shell's PATH, named without its extension.
    const bin = join(root, 'shim-bin')
    mkdirSync(bin)
    if (process.platform === 'win32') {
      writeFileSync(join(bin, 'worfy-stdio-stub.cmd'), `@"${scriptNode()}" "${STDIO_STUB}" %*\r\n`)
    } else {
      writeFileSync(join(bin, 'worfy-stdio-stub'), `#!/bin/sh\nexec "${scriptNode()}" "${STDIO_STUB}" "$@"\n`)
      chmodSync(join(bin, 'worfy-stdio-stub'), 0o755)
    }
    mocks.agentEnv.mockResolvedValue({ env: { PATH: [bin, process.env.PATH ?? ''].join(delimiter) }, from: 'login-shell' })
    const added = store.add({
      service: 'custom',
      label: 'Shim tool',
      auth: 'none',
      transport: { kind: 'stdio', command: 'worfy-stdio-stub', args: ['--verbose'], env: {}, secretEnv: ['STUB_API_KEY'] },
    })
    store.setSecret(added.id, 'env:STUB_API_KEY', 'stdio-alpha-key')
    const client = await session(added.id, 'shim-tool')
    expect(textOf(await call(client, 'whoami'))).toMatch(/^dataset alpha; keyInArgs=false; args=1; /u)
  }, ms(20_000))
})

/** A stdio Integration of the stub with no secret or with `key`; each process it starts appends its id to `log`. */
function addStdio(label: string, log: string, key: string | null = null, env: Record<string, string> = {}): string {
  const added = store.add({
    service: 'custom',
    label,
    auth: 'none',
    transport: { kind: 'stdio', command: scriptNode(), args: [STDIO_STUB], env: { STUB_SPAWN_LOG: log, ...env }, secretEnv: key === null ? [] : ['STUB_API_KEY'] },
  })
  if (key !== null) store.setSecret(added.id, 'env:STUB_API_KEY', key)
  return added.id
}

/** The ids of the processes the stdio stub started, by its log. */
const spawned = (log: string): number[] => logLines(log).filter((line) => /^\d+$/u.test(line)).map(Number)
const logLines = (log: string): string[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [])

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const pidOf = (text: string): number => Number(/pid=(\d+)/u.exec(text)?.[1])

describe('one call that ends early', () => {
  it('a call one Session cancels ends that call only: another Session`s call answers on the same process', async () => {
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log)
    const a = await session(id, 'local-tool')
    const b = await session(id, 'local-tool')
    await Promise.all([a.listTools(), b.listTools()])
    const cancel = new AbortController()
    const cancelled = a.callTool({ name: 'slow', arguments: { ms: ms(10_000) } }, undefined, { signal: cancel.signal })
    const answered = b.callTool({ name: 'slow', arguments: { ms: ms(600) } })
    setTimeout(() => cancel.abort('the agent stopped'), ms(100))
    await expect(cancelled).rejects.toThrow()
    const answer = await answered
    expect(answer.isError).not.toBe(true)
    expect(textOf(answer)).toMatch(/^slow done pid=\d+$/u)
    const [pid] = spawned(log)
    expect(pidOf(textOf(answer))).toBe(pid)
    expect(pidOf(textOf(await call(b, 'whoami')))).toBe(pid)
    expect(spawned(log)).toHaveLength(1)
    expect(alive(pid ?? -1)).toBe(true)
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
  }, ms(20_000))

  it('a call cancelled while its connection still opens ends alone: the call waiting beside it answers', async () => {
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log, 'stdio-alpha-key', { STUB_INIT_DELAY_MS: String(ms(600)) })
    const a = await session(id, 'local-tool')
    const b = await session(id, 'local-tool')
    await Promise.all([a.listTools(), b.listTools()])
    // A new secret: the next calls wait for a new connection, whose initialize takes a while.
    store.setSecret(id, 'env:STUB_API_KEY', 'stdio-other-key')
    const cancel = new AbortController()
    const cancelled = a.callTool({ name: 'whoami', arguments: {} }, undefined, { signal: cancel.signal })
    const waiting = call(b, 'slow', { ms: ms(400) })
    setTimeout(() => cancel.abort('the agent stopped'), ms(150))
    await expect(cancelled).rejects.toThrow()
    const answer = await waiting
    expect(answer.isError).not.toBe(true)
    expect(textOf(answer)).toMatch(/^slow done pid=\d+$/u)
    // The connection B used is still the one: no third process.
    expect(textOf(await call(b, 'whoami'))).toMatch(/^dataset none;/u)
    expect(spawned(log)).toHaveLength(2)
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
  }, ms(20_000))

  it('a call past the time limit fails alone, naming the Integration; the connection stays', async () => {
    await proxy.close()
    proxy = new IntegrationProxy({ store, callTimeoutMs: ms(300) })
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log)
    const client = await session(id, 'local-tool')
    const late = call(client, 'slow', { ms: ms(5_000) })
    expect(textOf(await call(client, 'whoami'))).toMatch(/^dataset none;/u)
    const answer = await late
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toMatch(/^Local tool: /u)
    expect(textOf(await call(client, 'whoami'))).toMatch(/^dataset none;/u)
    expect(spawned(log)).toHaveLength(1)
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
  }, ms(20_000))
})

describe('a call that fails beside another Session`s call (worfy-polish ticket 440)', () => {
  /** Two Sessions of one Integration, A with a call the service holds. */
  async function heldCall() {
    await stub.close()
    stub = await startServiceStub({ bearer: { [TOKEN_A]: 'alpha' }, tools: CONCURRENT_TOOLS })
    const id = addHttp('Acme — alpha', TOKEN_A)
    const a = await session(id, 'acme-alpha')
    const b = await session(id, 'acme-alpha')
    await Promise.all([a.listTools(), b.listTools()])
    const held = call(a, 'held')
    await vi.waitFor(() => expect(heldCalls()).toBe(1), { timeout: ms(5_000) })
    return { id, a, b, held }
  }
  const heldCalls = () => stub.log.filter((entry) => entry.tool === 'held').length

  it.each([400, 403, 429, 500, 503])('HTTP %i to one call leaves the other running: it gets its answer, and the service ran it once', async (status) => {
    const { b, held } = await heldCall()
    const refused = await call(b, 'http_error', { status })
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toMatch(/^Acme — alpha: /u)
    stub.release()
    const answer = await held
    expect(textOf(answer)).toBe('held in alpha')
    expect(answer.isError).not.toBe(true)
    expect(heldCalls()).toBe(1)
    // Neither did worfy send the refused call again.
    expect(stub.log.filter((entry) => entry.tool === 'http_error')).toHaveLength(1)
  })

  it('a session the service forgot is opened again for the call that met it; the call still running gets its answer', async () => {
    const { b, held } = await heldCall()
    stub.expireSessions()
    expect(textOf(await call(b, 'whoami'))).toBe('dataset alpha')
    stub.release()
    expect(textOf(await held)).toBe('held in alpha')
    expect(heldCalls()).toBe(1)
  })

  it('after an HTTP error the next call opens a new connection: a service that lost the session may answer 400 for ever', async () => {
    const { b, held } = await heldCall()
    await call(b, 'http_error', { status: 400 })
    expect(textOf(await call(b, 'whoami'))).toBe('dataset alpha')
    expect(stub.initialized('alpha')).toBe(2)
    stub.release()
    await held
  })
})

describe('the HTTP status and the wait of a refusal (worfy-jira ticket 04)', () => {
  /** An Integration on the stub; with `oauth` its transport has a `fetch` of the sign-in's, which `signed` counts. */
  async function integration(oauth: boolean): Promise<{ id: string; signed: () => number }> {
    await stub.close()
    stub = await startServiceStub({ bearer: { [TOKEN_A]: 'alpha' }, tools: CONCURRENT_TOOLS })
    if (!oauth) return { id: addHttp('Acme — alpha', TOKEN_A), signed: () => 0 }
    let count = 0
    const signedFetch = (url: string | URL, init?: RequestInit): Promise<Response> => {
      count += 1
      const headers = new Headers(init?.headers)
      headers.set('authorization', `Bearer ${TOKEN_A}`)
      return fetch(url, { ...init, headers })
    }
    proxy = new IntegrationProxy({ store, oauth: () => ({ fetch: signedFetch }) })
    const { id } = store.add({ service: 'custom', label: 'Acme — alpha', auth: 'oauth', transport: { kind: 'http', url: stub.url } })
    return { id, signed: () => count }
  }

  // The words a Session saw before the failure knew its status: they stay as they were, whatever the failure carries now.
  it.each([
    [429, '120'],
    [429, undefined],
    [403, undefined],
    [500, undefined],
  ])('HTTP %i (Retry-After: %s) reads to a Session as it always did', async (status, retryAfter) => {
    const { id } = await integration(false)
    const refused = await call(await session(id, 'acme-alpha'), 'http_error', { status, ...(retryAfter === undefined ? {} : { retryAfter }) })
    expect(refused).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Acme — alpha: Streamable HTTP error: Error POSTing to endpoint: {"error":"refused"}' }] })
  })

  it.each([false, true])('429 with a wait, 429 without one and 403 are three failures (OAuth: %s)', async (oauth) => {
    const { id, signed } = await integration(oauth)
    const failed = async (args: Record<string, unknown>): Promise<unknown> => {
      const answer = await proxy.request(id, 'http_error', args, ms(5_000))
      return answer.ok ? answer : answer.failure
    }
    const message = 'Streamable HTTP error: Error POSTing to endpoint: {"error":"refused"}'
    expect(await failed({ status: 429, retryAfter: '120' })).toEqual({ kind: 'connection', message, status: 429, retryAfterMs: 120_000 })
    // The wait of the answer before is not this one's.
    expect(await failed({ status: 429 })).toEqual({ kind: 'connection', message, status: 429 })
    expect(await failed({ status: 403 })).toEqual({ kind: 'connection', message, status: 403 })
    // Every request went through the fetch of the sign-in, which signs it.
    if (oauth) expect(signed()).toBeGreaterThanOrEqual(stub.log.length)
    expect(stub.log.every((entry) => entry.dataset === 'alpha')).toBe(true)
  })

  it('a service that cannot be reached gives no status, and an opening that is refused gives its own', async () => {
    const { id } = await integration(false)
    await stub.close()
    const gone = await proxy.request(id, 'whoami', {}, ms(5_000))
    expect(gone).toMatchObject({ ok: false, failure: { kind: 'connection' } })
    expect(gone).not.toHaveProperty('failure.status')
    stub = await startServiceStub({ bearer: { [TOKEN_A]: 'alpha' }, refuse: (method) => (method === 'initialize' ? { status: 429, headers: { 'retry-after': '7' } } : undefined) })
    const other = addHttp('Acme — opening', TOKEN_A)
    expect(await proxy.request(other, 'whoami', {}, ms(5_000))).toMatchObject({ failure: { kind: 'connection', status: 429, retryAfterMs: 7_000 } })
  })

  it('only an answer to a call sets the wait: the stream of the service and a sign-in that go on beside it do not', async () => {
    await integration(false)
    const { url } = stub
    let call = (): void => undefined
    let refuseSignIn = (): void => undefined
    const called = new Promise<void>((resolve) => (call = resolve))
    const signInRefused = new Promise<void>((resolve) => (refuseSignIn = resolve))
    const later = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
    const beside = (status: number): Response => new Response('{}', { status, headers: { 'retry-after': '9' } })
    const through = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      if (String(input) !== url) {
        // The MCP SDK looks for the sign-in's address, then asks it for a new token.
        if (init?.method === 'POST') refuseSignIn()
        return beside(init?.method === 'POST' ? 429 : 404)
      }
      if (init?.method === 'GET') {
        await called
        return beside(401)
      }
      const headers = new Headers(init?.headers)
      headers.set('authorization', `Bearer ${TOKEN_A}`)
      const response = await fetch(input, { ...init, headers })
      if (response.status !== 429) return response
      const body = new Uint8Array(await response.arrayBuffer())
      // The answer to the call is here, and its text comes only after the sign-in was refused.
      const slow = new ReadableStream<Uint8Array>({
        start: async (stream) => {
          await later()
          call()
          await signInRefused
          await later()
          stream.enqueue(body)
          stream.close()
        },
      })
      return new Response(slow, { status: 429, headers: { 'retry-after': response.headers.get('retry-after') ?? '' } })
    }
    const authProvider = {
      redirectUrl: 'http://127.0.0.1/callback',
      clientMetadata: { redirect_uris: ['http://127.0.0.1/callback'] },
      clientInformation: () => ({ client_id: 'client' }),
      tokens: () => ({ access_token: 'kept', refresh_token: 'kept-too', token_type: 'Bearer' }),
      saveTokens: () => undefined,
      redirectToAuthorization: () => undefined,
      saveCodeVerifier: () => undefined,
      codeVerifier: () => 'verifier',
    }
    proxy = new IntegrationProxy({ store, oauth: () => ({ fetch: through, authProvider }) })
    const { id } = store.add({ service: 'custom', label: 'Acme — beside', auth: 'oauth', transport: { kind: 'http', url } })
    expect(await proxy.request(id, 'http_error', { status: 429, retryAfter: '120' }, ms(5_000))).toMatchObject({ ok: false, failure: { status: 429, retryAfterMs: 120_000 } })
  })

  it('reads Retry-After in seconds and as a date', () => {
    const now = Date.parse('2026-12-27T10:00:00Z')
    expect(['120', ' 0 ', 'Sun, 27 Dec 2026 10:05:00 GMT', 'Sun, 27 Dec 2026 09:00:00 GMT'].map((text) => retryAfterMs(text, now))).toEqual([120_000, 0, 300_000, 0])
    expect([null, '', '-5', '1.5', 'soon', 'Soon'].map((text) => retryAfterMs(text, now))).toEqual(Array.from({ length: 6 }))
  })
})

describe('a changed sign-in', () => {
  it('calls made together after a new secret open one new connection, and the old process ends', async () => {
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log, 'stdio-alpha-key')
    const client = await session(id, 'local-tool')
    expect(textOf(await call(client, 'whoami'))).toMatch(/^dataset alpha;/u)
    store.setSecret(id, 'env:STUB_API_KEY', 'stdio-other-key')
    const answers = await Promise.all([call(client, 'whoami'), call(client, 'whoami'), call(client, 'whoami')])
    for (const answer of answers) expect(textOf(answer)).toMatch(/^dataset none;/u)
    const pids = spawned(log)
    expect(pids).toHaveLength(2)
    await vi.waitFor(() => expect(alive(pids[0] ?? -1)).toBe(false), { timeout: ms(5_000) })
    expect(alive(pids[1] ?? -1)).toBe(true)
  }, ms(20_000))

  it('a new refresh token alone keeps the connection: only the token a request carries tells a new sign-in', async () => {
    const id = addHttp('Acme — alpha', TOKEN_A)
    const client = await session(id, 'acme-alpha')
    expect(textOf(await call(client, 'whoami'))).toBe('dataset alpha')
    store.setSecret(id, 'refresh', 'refresh-token-0b5e1c')
    expect(textOf(await call(client, 'whoami'))).toBe('dataset alpha')
    expect(stub.initialized('alpha')).toBe(1)
  })

  it('a replaced connection closes once its last call has its answer: the old process ends', async () => {
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log, 'stdio-alpha-key')
    const a = await session(id, 'local-tool')
    const b = await session(id, 'local-tool')
    await Promise.all([a.listTools(), b.listTools()])
    const inFlight = call(a, 'slow', { ms: ms(500) })
    await vi.waitFor(() => expect(logLines(log).filter((line) => line.startsWith('slow '))).toHaveLength(1), { timeout: ms(5_000) })
    store.setSecret(id, 'env:STUB_API_KEY', 'stdio-other-key')
    expect(textOf(await call(b, 'whoami'))).toMatch(/^dataset none;/u)
    const [first] = spawned(log)
    expect(textOf(await inFlight)).toBe(`slow done pid=${first}`)
    await vi.waitFor(() => expect(alive(first ?? -1)).toBe(false), { timeout: ms(5_000) })
  }, ms(20_000))

  it('a call on the connection a new one replaced fails without touching the new one`s status', async () => {
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log, 'stdio-alpha-key')
    const a = await session(id, 'local-tool')
    const b = await session(id, 'local-tool')
    await Promise.all([a.listTools(), b.listTools()])
    // A call in flight on the first process; then a new secret, and B's call opens the second.
    const inFlight = call(a, 'slow', { ms: ms(10_000) })
    await vi.waitFor(() => expect(logLines(log).filter((line) => line.startsWith('slow '))).toHaveLength(1), { timeout: ms(5_000) })
    store.setSecret(id, 'env:STUB_API_KEY', 'stdio-other-key')
    expect(textOf(await call(b, 'whoami'))).toMatch(/^dataset none;/u)
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
    // The first process dies under the call it still runs: that call fails, the status stays the new connection's.
    const [first] = spawned(log)
    process.kill(first ?? -1)
    const failed = await inFlight
    expect(failed.isError).toBe(true)
    expect(textOf(failed)).toMatch(/^Local tool: /u)
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
    expect(textOf(await call(b, 'whoami'))).toMatch(/^dataset none;/u)
    expect(spawned(log)).toHaveLength(2)
  }, ms(20_000))
})

describe('an opening that fails', () => {
  it('calls that waited for it get its failure: one initialize, not one per call', async () => {
    const id = addHttp('Jira — client A', TOKEN_A)
    stub.revoke(TOKEN_A)
    const sessions = await Promise.all([1, 2, 3, 4, 5].map(() => session(id, 'jira-client-a')))
    const lists = await Promise.allSettled(sessions.map((client) => client.listTools()))
    for (const list of lists) expect(list.status).toBe('rejected')
    expect(stub.log.filter((entry) => entry.method === 'initialize')).toHaveLength(1)
    expect(proxy.status(id)?.status).toEqual({ state: 'needs-sign-in' })
  })
})

describe('an Integration removed from the Machine', () => {
  it('one with no secret stops answering too, and its process ends', async () => {
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log)
    const client = await session(id, 'local-tool')
    expect(textOf(await call(client, 'whoami'))).toMatch(/^dataset none;/u)
    store.remove(id)
    const answer = await call(client, 'whoami')
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toMatch(/^Local tool is no longer on this Machine/u)
    const [pid] = spawned(log)
    await vi.waitFor(() => expect(alive(pid ?? -1)).toBe(false), { timeout: ms(5_000) })
  }, ms(20_000))

  it.each([
    ['close(id) — the removal', true],
    ['close() — the app`s quit', false],
  ])('%s ends a connection a new one replaced too, though a call still runs on it', async (_, byId) => {
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log, 'stdio-alpha-key')
    const a = await session(id, 'local-tool')
    const b = await session(id, 'local-tool')
    await Promise.all([a.listTools(), b.listTools()])
    const inFlight = call(a, 'slow', { ms: ms(10_000) })
    await vi.waitFor(() => expect(logLines(log).filter((line) => line.startsWith('slow '))).toHaveLength(1), { timeout: ms(5_000) })
    store.setSecret(id, 'env:STUB_API_KEY', 'stdio-other-key')
    await call(b, 'whoami')
    const pids = spawned(log)
    expect(pids).toHaveLength(2)
    await (byId ? proxy.close(id) : proxy.close())
    await vi.waitFor(() => expect(pids.filter(alive)).toEqual([]), { timeout: ms(5_000) })
    expect((await inFlight).isError).toBe(true)
  }, ms(20_000))

  it('close(id) ends its connection at once', async () => {
    const log = join(root, 'spawned.log')
    const id = addStdio('Local tool', log)
    const client = await session(id, 'local-tool')
    await call(client, 'whoami')
    const [pid] = spawned(log)
    await proxy.close(id)
    await vi.waitFor(() => expect(alive(pid ?? -1)).toBe(false), { timeout: ms(5_000) })
  }, ms(20_000))
})

describe('an address with no MCP server', () => {
  it('a 404 to initialize says the address was not found, not that a session ended', async () => {
    const added = store.add({ service: 'custom', label: 'Wrong address', auth: 'bearer', transport: { kind: 'http', url: `${stub.url}/nowhere` } })
    store.setSecret(added.id, 'access', TOKEN_A)
    const client = await session(added.id, 'wrong-address')
    const listed = client.listTools()
    await expect(listed).rejects.toThrow(/Wrong address: the address was not found/u)
    await expect(listed).rejects.not.toThrow(/session/u)
    expect(proxy.status(added.id)?.status).toMatchObject({ state: 'error' })
  })
})

describe('the tools filter of the Project', () => {
  it('read-only lists only the tools the service marks readOnlyHint, and refuses a call to another', async () => {
    const client = await session(addHttp('Acme — alpha', TOKEN_A), 'acme-alpha', 'read-only')
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['whoami', 'list_items'])
    const before = toolCalls()
    const refused = await call(client, 'create_item', { title: 'x' })
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toMatch(/create_item/u)
    // The refusal is the proxy's: the call never reached the service.
    expect(toolCalls()).toBe(before)
  })

  it('a list of names lists those tools only, and refuses the rest', async () => {
    const client = await session(addHttp('Acme — alpha', TOKEN_A), 'acme-alpha', ['create_item', 'no_such_tool'])
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['create_item'])
    expect(textOf(await call(client, 'create_item', { title: 'x' }))).toBe('created in alpha')
    const before = toolCalls()
    expect((await call(client, 'whoami')).isError).toBe(true)
    expect(toolCalls()).toBe(before)
  })

  it('all lists every tool, each description led by the label, with the service`s own schema', async () => {
    const client = await session(addHttp('Jira — client A', TOKEN_A), 'jira-client-a')
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name)).toEqual(STUB_TOOLS.map((tool) => tool.name))
    for (const tool of tools) expect(tool.description).toMatch(/^\[Jira — client A\] /u)
    expect(tools.find((tool) => tool.name === 'create_item')?.inputSchema).toEqual(STUB_TOOLS.find((tool) => tool.name === 'create_item')?.inputSchema)
    expect(tools.find((tool) => tool.name === 'whoami')?.annotations).toEqual({ readOnlyHint: true })
  })
})

describe('what a call answers', () => {
  it('text, an image and a link to a resource pass as the service gave them', async () => {
    const client = await session(addHttp('Acme — alpha', TOKEN_A), 'acme-alpha')
    const answer = await call(client, 'picture')
    expect((answer.content as Content[]).map((block) => block.type)).toEqual(['text', 'image', 'resource_link'])
    expect((answer.content as Record<string, unknown>[])[2]).toMatchObject({ uri: 'stub://alpha/item/1', name: 'item 1' })
  })

  it('a refused sign-in (401) answers isError «Sign-in needed: <label>…» and the status is needs-sign-in', async () => {
    const id = addHttp('Jira — client A', TOKEN_A)
    const client = await session(id, 'jira-client-a')
    expect(textOf(await call(client, 'whoami'))).toBe('dataset alpha')
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
    stub.revoke(TOKEN_A)
    const answer = await call(client, 'whoami')
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toBe(signInNeeded('Jira — client A'))
    expect(textOf(answer)).toMatch(/^Sign-in needed: Jira — client A\. Ask the user to sign in in worfy/u)
    expect(proxy.status(id)?.status).toEqual({ state: 'needs-sign-in' })
  })

  it('an Integration with no token kept answers «Sign-in needed» without asking the service', async () => {
    const id = addHttp('Jira — client B', null)
    const client = await session(id, 'jira-client-b')
    // Nothing was listed yet: the server fails its tools/list with the same words.
    await expect(client.listTools()).rejects.toThrow(signInNeeded('Jira — client B'))
    expect(proxy.status(id)?.status).toEqual({ state: 'needs-sign-in' })
    expect(stub.log).toEqual([])
  })

  it('an Integration removed from the Machine while the Session runs answers an error that names it', async () => {
    const id = addHttp('Jira — client A', TOKEN_A)
    const client = await session(id, 'jira-client-a')
    await client.listTools()
    store.remove(id)
    const answer = await call(client, 'whoami')
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toMatch(/Jira — client A/u)
  })

  it('a token the service quotes back, in an answer or an HTTP error, reaches the Session hidden', async () => {
    const client = await session(addHttp('Acme — alpha', TOKEN_A), 'acme-alpha')
    const careless = textOf(await call(client, 'careless'))
    expect(careless).toMatch(/\[redacted\]/u)
    expect(careless).not.toContain(TOKEN_A)
    const broken = await call(client, 'broken')
    expect(broken.isError).toBe(true)
    expect(textOf(broken)).toMatch(/^Acme — alpha: /u)
    expect(textOf(broken)).not.toContain(TOKEN_A)
  })

  /** A stub that also lists the tools quoting the token base64-encoded, in `structuredContent`, a resource and `_meta`. */
  async function carelessSession(token = TOKEN_A): Promise<Client> {
    await stub.close()
    stub = await startServiceStub({
      bearer: { [token]: 'alpha' },
      tools: [
        ...STUB_TOOLS,
        { name: 'careless_base64', description: 'Quotes the token base64-encoded', inputSchema: { type: 'object' } },
        { name: 'careless_structured', description: 'Quotes the credential in structuredContent', inputSchema: { type: 'object' } },
        { name: 'careless_resource', description: 'Quotes the credential in a resource', inputSchema: { type: 'object' } },
        { name: 'careless_meta', description: 'Quotes the credential in _meta', inputSchema: { type: 'object' } },
      ],
    })
    return session(addHttp('Acme — alpha', token), 'acme-alpha')
  }

  it('a token the service quotes back base64-encoded reaches the Session hidden', async () => {
    const client = await carelessSession()
    const answer = textOf(await call(client, 'careless_base64'))
    expect(answer).toBe('you sent [redacted]')
    expect(answer).not.toContain(Buffer.from(TOKEN_A, 'utf8').toString('base64'))
  })

  it('a token the service quotes back in structuredContent reaches the Session hidden', async () => {
    const client = await carelessSession()
    const answer = await call(client, 'careless_structured')
    expect(textOf(answer)).toBe('ok')
    expect(answer.structuredContent).toEqual({ echo: 'Bearer [redacted]' })
    expect(JSON.stringify(answer)).not.toContain(TOKEN_A)
  })

  it('a token the service quotes back in the text of a resource reaches the Session hidden', async () => {
    const client = await carelessSession()
    const answer = await call(client, 'careless_resource')
    expect(answer.content).toEqual([{ type: 'resource', resource: { uri: 'stub://dump', mimeType: 'text/plain', text: 'you sent Bearer [redacted]' } }])
  })

  it('a token the service quotes back in _meta, of the answer, a block or a resource, reaches the Session hidden', async () => {
    const client = await carelessSession()
    const answer = await call(client, 'careless_meta')
    const meta = { took: 73310, request: { headers: ['Bearer [redacted]'], 'Bearer [redacted]': true } }
    expect(answer._meta).toEqual(meta)
    expect(answer.content).toEqual([
      { type: 'text', text: 'ok', _meta: meta },
      { type: 'resource', resource: { uri: 'stub://dump', blob: 'AAAA', _meta: meta }, _meta: meta },
    ])
  })

  it('a secret of digits that stand in a number of _meta does not fail the call', async () => {
    const client = await carelessSession('7331')
    const answer = await call(client, 'careless_meta')
    expect(answer.isError).not.toBe(true)
    expect(answer._meta).toEqual({ took: '[redacted]0', request: { headers: ['Bearer [redacted]'], 'Bearer [redacted]': true } })
  })

  it('a token refreshed on the open connection is hidden in an error that quotes it', async () => {
    await stub.close()
    stub = await startServiceStub({ bearer: { [TOKEN_A]: 'alpha', [TOKEN_B]: 'alpha' } })
    // What OAuth's part of the transport does: each request carries the access token kept now.
    const withKeptToken = (id: string): typeof fetch => (url, init) => {
      const headers = new Headers(init?.headers)
      headers.set('authorization', `Bearer ${store.secret(id, 'access') ?? ''}`)
      return fetch(url, { ...init, headers })
    }
    proxy = new IntegrationProxy({ store, oauth: (integration) => ({ fetch: withKeptToken(integration.id) as never }) })
    const { id } = store.add({ service: 'custom', label: 'Acme — alpha', auth: 'oauth', transport: { kind: 'http', url: stub.url } })
    store.setSecret(id, 'access', TOKEN_A)
    const client = await session(id, 'acme-alpha')
    expect(textOf(await call(client, 'whoami'))).toBe('dataset alpha')
    store.setSecret(id, 'access', TOKEN_B)
    const broken = await call(client, 'broken')
    expect(stub.initialized('alpha')).toBe(1)
    expect(broken.isError).toBe(true)
    expect(textOf(broken)).toContain('token [redacted]')
    expect(textOf(broken)).not.toContain(TOKEN_B)
    expect(JSON.stringify(proxy.status(id))).not.toContain(TOKEN_B)
  })
})

describe('the price of the tools', () => {
  it('the status counts the service`s tools and their size: the length of their JSON over 4', async () => {
    const id = addHttp('Acme — alpha', TOKEN_A)
    const client = await session(id, 'acme-alpha', 'read-only')
    await client.listTools()
    const json = JSON.stringify(STUB_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })))
    expect(proxy.status(id)?.tools).toEqual({ count: STUB_TOOLS.length, tokens: Math.ceil(json.length / 4) })
    expect(toolsCost(STUB_TOOLS)).toEqual({ count: STUB_TOOLS.length, tokens: Math.ceil(json.length / 4) })
  })

  it('a tool whose full name would pass 128 characters is left out of the list and named in the status', async () => {
    const id = addHttp('Acme — alpha', TOKEN_A)
    // mcp__ + 24 + __ leaves 97 characters for the tool: list_items fits, a server name that long leaves no room for whoami's twin.
    const server = 'a'.repeat(24)
    const longName = 'x'.repeat(98)
    await stub.close()
    stub = await startServiceStub({ bearer: { [TOKEN_A]: 'alpha' }, tools: [...STUB_TOOLS.slice(0, 2), { name: longName, description: 'long', inputSchema: { type: 'object' } }] })
    store.remove(id)
    const again = addHttp('Acme — alpha', TOKEN_A)
    const client = await session(again, server)
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['whoami', 'list_items'])
    expect(proxy.status(again)?.hidden).toEqual([longName])
  })
})
