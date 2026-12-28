// A key the person put in the address of a custom server or among its arguments (worfy-polish ticket 523) is hidden in
// what an error says, as a kept secret is: a service quotes the request it refused — Express answers «Cannot POST
// /s/<key>/mcp» — and that text goes to the status, the Health check row, the agent and a Linked machine. Real store,
// proxy, handlers and OAuth against a server on 127.0.0.1 that refuses everything and quotes it; no Electron.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationsHandlers } from '../../src/main/ipc/integrations'
import { IntegrationOAuth } from '../../src/main/integrations/auth/oauth'
import { integrationHealth } from '../../src/main/integrations/health'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { settingsPath, writeProjectIntegrations } from '../../src/main/projects/settings'
import { newProjectIntegration } from '../../src/shared/integrations/types'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { firstVendorAccount } from '../../src/shared/vendors/account'
import { callsOf, type Calls } from '../masked-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const PROJECT = 'alpha-0000000a'
/** Made up. */
const IN_PATH = 'NzA1ZTFhOTk2ZDAy'
const IN_QUERY = 'q3f1a9c77d2a84e60'
/** Of base64: it stands encoded in the address, under a name that says nothing. */
const IN_CODE = 'Zm9vYmFyMTIzNDU2'
const leaked = (heard: unknown): string[] => [IN_PATH, IN_QUERY, IN_CODE].filter((key) => JSON.stringify(heard).includes(key))

let root: string
let server: Server
let store: IntegrationStore
let proxy: IntegrationProxy
let calls: Calls
let rows: string[]

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-key-')))
  const dataDir = (): string => join(root, 'projects', PROJECT)
  mkdirSync(dataDir(), { recursive: true })
  writeFileSync(settingsPath(dataDir()), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
  server = createServer((request, response) => {
    request.resume()
    response.writeHead(400, { 'content-type': 'text/plain' })
    response.end(`Cannot ${request.method} ${request.url}, asked as /s/${IN_PATH}/mcp`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  store = new IntegrationStore(join(root, 'integrations'))
  rows = []
  const projects = { list: () => [{ id: PROJECT, name: 'alpha' }], dataDir }
  proxy = new IntegrationProxy({
    store,
    onStatus: integrationHealth({ reports: { reportFailure: (_row, _where, reason) => void rows.push(reason), reportOk: () => undefined }, store, projects: () => projects }),
  })
  const oauth = new IntegrationOAuth({ store, openWindow: () => { throw new Error('no window') }, clearPartition: async () => undefined })
  calls = await callsOf(
    integrationsHandlers({ store: () => store, projects, oauth: () => oauth, proxy: () => proxy, closeConnections: (id) => proxy.close(id), accounts: () => [firstVendorAccount('claude')] }),
  )
})

afterEach(async () => {
  await proxy.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  vi.restoreAllMocks()
  removeTestTree(root)
})

/** The service answers MCP: its tool \`quote\` fails and \`echo\` does not, both quoting the address. */
function answerMcp(): void {
  server.removeAllListeners('request')
  server.on('request', (request, response) => {
    let body = ''
    request.on('data', (part) => (body += String(part)))
    request.on('end', () => {
      const { id, method, params } = (body === '' ? {} : JSON.parse(body)) as { id?: number; method?: string; params?: { name?: string; protocolVersion?: string } }
      if (id === undefined) return void response.writeHead(method === undefined ? 405 : 202).end()
      const result =
        method === 'initialize'
          ? { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '1' } }
          : method === 'tools/list'
            ? { tools: ['quote', 'echo'].map((name) => ({ name, inputSchema: { type: 'object' } })) }
            : { content: [{ type: 'text', text: `no access to ${request.url}` }], isError: params?.name === 'quote' }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
}

const add = (auth: 'none' | 'bearer' | 'oauth'): string => {
  const { port } = server.address() as AddressInfo
  const { id } = store.add({ service: 'custom', label: 'Search', auth, transport: { kind: 'http', url: `http://127.0.0.1:${port}/s/${IN_PATH}/mcp?apiKey=${IN_QUERY}&code=${IN_CODE}%3D%3D` } })
  writeProjectIntegrations(join(root, 'projects', PROJECT), [newProjectIntegration(id)])
  return id
}

describe('a service that quotes the address with the key', () => {
  it('Test, from a window and from a Linked machine, the Health check row and the tools of a Session say why, without the key', async () => {
    const id = add('none')
    for (const ask of [calls.there, calls.here]) {
      const answer = await ask('integrations.tools', { projectId: PROJECT, id })
      expect(answer).toMatchObject({ status: { state: 'error', message: expect.stringContaining('Cannot POST /s/[redacted]/mcp?apiKey=[redacted]&code=[redacted]') as unknown } })
      expect(leaked(answer)).toEqual([])
    }
    expect(rows).not.toEqual([])
    expect(rows.join('\n')).toContain('Cannot POST')
    expect(leaked(rows)).toEqual([])
    const refused = await proxy.sessionServer({ id, name: 'search', tools: 'all' }).listTools!().then(() => 'listed', String)
    expect(refused).toContain('Cannot POST')
    expect(leaked(refused)).toEqual([])
  })

  it('a tool that fails says why without the key; the answer of one that does not fail is the data of the service', async () => {
    answerMcp()
    const id = add('none')
    const failed = await proxy.request(id, 'quote', {}, ms(10_000))
    expect(failed).toMatchObject({ ok: true, result: { isError: true, content: [{ text: 'no access to /s/[redacted]/mcp?apiKey=[redacted]&code=[redacted]' }] } })
    expect(await proxy.request(id, 'echo', {}, ms(10_000))).toMatchObject({ ok: true, result: { content: [{ text: `no access to /s/${IN_PATH}/mcp?apiKey=${IN_QUERY}&code=${IN_CODE}%3D%3D` }] } })
  })

  it('the check of a token says so without the key, and the status a Linked machine reads after it', async () => {
    const id = add('bearer')
    const answer = await calls.here('integrations.setSecret', { id, part: 'access', value: 'tok-5f1c9e2a77' })
    expect(answer).toMatchObject({ status: { state: 'error', message: expect.stringContaining('Cannot POST') as unknown } })
    const status = await calls.there('integrations.status', { projectId: PROJECT })
    expect(status).toMatchObject({ statuses: [{ id, status: { state: 'error' } }] })
    expect(leaked([answer, status])).toEqual([])
  })

  it('a sign-in with OAuth that fails says so without the key', async () => {
    const id = add('oauth')
    const refused = await calls.there('integrations.signIn', { projectId: PROJECT, id }).then(() => 'signed in', String)
    expect(refused).toContain('asked as /s/[redacted]/mcp')
    expect(leaked(refused)).toEqual([])
  })
})
