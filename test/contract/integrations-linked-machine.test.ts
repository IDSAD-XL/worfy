// What a Linked machine may do with the Integrations of this Machine's Projects (worfy-integrations ticket 09; spec,
// «decided without the owner», 3; ADR-0111 item 8; ADR-0066). The `integrations` handlers run behind the link's
// adapter (src/main/link/ipc-adapter.ts) as the app's link serves them. Read only: the list and the statuses. Full
// access: on and off in a Project, the tools filter, «Available to Autopilot», the label, «On in» and «Accounts»
// (worfy-mcp-accounts ticket 01), and Sign in — whose window
// opens here, on the Machine of the Project. Add integration, a token, Sign out, Remove and the Machine's own list are
// never open to a Linked machine, whatever its level: no secret crosses the link. No Electron; the OAuth service is the
// stub of test/fixtures/integrations/oauth-stub.ts, its sign-in window a stand-in that follows the stub's redirect.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { HandlerModule } from '../../src/main/ipc/index'
import { integrationsHandlers } from '../../src/main/ipc/integrations'
import { IntegrationOAuth, redirectOutcome, type OpenWindow } from '../../src/main/integrations/auth/oauth'
import type { IntegrationProxyStatus } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { createLinkIpc, LinkPeer, notOpenRefusal, readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import { settingsPath } from '../../src/main/projects/settings'
import { integrationSchema, type Integration } from '../../src/shared/integrations/types'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import type { EventChannel, InvokeChannel } from '../../src/shared/ipc/channels'
import { firstVendorAccount } from '../../src/shared/vendors/account'
import { startOAuthStub, type OAuthStub } from '../fixtures/integrations/oauth-stub'
import { callsOf } from '../masked-sessions'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const PROJECT = 'alpha-0000000a'

let scratch: string
let stub: OAuthStub
let store: IntegrationStore
let oauth: IntegrationOAuth
/** The Integrations a sign-in window opened for on this Machine. */
let windows: string[]
let peers: LinkPeer[]
let oauthId: string
let tokenId: string

const dataDir = (): string => join(scratch, 'projects', PROJECT)

const openWindow: OpenWindow = (request) => {
  windows.push(request.id)
  return {
    outcome: (async () => {
      const answer = await fetch(request.authorizationUrl, { redirect: 'manual' })
      const outcome = redirectOutcome(answer.headers.get('location') ?? '', request.id, request.state)
      if (outcome === null) throw new Error('no redirect')
      return outcome
    })(),
    close: () => undefined,
  }
}

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-linked-')))
  mkdirSync(dataDir(), { recursive: true })
  writeFileSync(settingsPath(dataDir()), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
  stub = await startOAuthStub()
  store = new IntegrationStore(join(scratch, 'integrations'))
  windows = []
  peers = []
  oauth = new IntegrationOAuth({ store, openWindow, clearPartition: async () => undefined })
  oauthId = store.add({ service: 'custom', label: 'Jira — client A', auth: 'oauth', transport: { kind: 'http', url: stub.url } }).id
  tokenId = store.add({ service: 'custom', label: 'Linear', auth: 'bearer', transport: { kind: 'http', url: stub.url } }).id
  store.setSecret(tokenId, 'access', 'tok-linear-0c4d88a1')
  store.setSignIn(tokenId, { account: null, site: null, at: '2026-11-20T09:00:00.000Z' })
})

afterEach(async () => {
  for (const peer of peers.splice(0)) peer.close()
  await stub.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** This Machine's `integrations` handlers; `known` — what the proxy last heard from every service. */
const handlers = (known: IntegrationProxyStatus | null = null): HandlerModule =>
  integrationsHandlers({
    store: () => store,
    projects: { list: () => [{ id: PROJECT, name: 'alpha' }], dataDir },
    oauth: () => oauth,
    closeConnections: async () => undefined,
    proxy: () => ({ serviceToolsOf: async () => [], status: () => known, clearStatus: () => undefined, retell: () => undefined }),
    accounts: () => [firstVendorAccount('claude'), firstVendorAccount('codex')],
  })

/** A call from a Linked machine with access `level`, served by those handlers. */
async function linked(level: 'read' | 'all', known: IntegrationProxyStatus | null = null): Promise<(channel: string, input?: unknown) => Promise<{ ok: boolean; value?: unknown; error?: string }>> {
  const module = handlers(known)
  const adapter = await createLinkIpc({ modules: { './integrations.ts': async () => module }, isLinked: () => true })
  const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: () => undefined, local: () => ({ id: 'here', name: 'Studio', protocol: 1, build: 'test' }), warn: () => undefined })
  peer.setAccess(level)
  peers.push(peer)
  return (channel, input) => adapter.call(peer, channel, input, 'Studio') as Promise<{ ok: boolean; value?: unknown; error?: string }>
}

/** The calls that change a Project's use of an Integration, each with its input. */
const writes = (): [string, unknown][] => [
  ['integrations.setEnabled', { projectId: PROJECT, id: tokenId, enabled: false }],
  ['integrations.setTools', { projectId: PROJECT, id: tokenId, tools: 'read-only' }],
  ['integrations.setAutopilot', { projectId: PROJECT, id: tokenId, autopilot: true }],
  ['integrations.rename', { projectId: PROJECT, id: tokenId, label: 'Linear — client A' }],
  // «On in» and «Accounts» (worfy-mcp-accounts ticket 01; spec, story 16).
  ['integrations.setOnIn', { projectId: PROJECT, id: tokenId, onIn: 'all' }],
  ['integrations.setAccounts', { projectId: PROJECT, id: tokenId, vendor: 'claude', accounts: ['claude-first'] }],
  ['integrations.signIn', { projectId: PROJECT, id: oauthId }],
]

/** The calls that carry a secret or change the Machine's own list: never over the link. */
const local = (): [string, unknown][] => [
  ['integrations.add', { projectId: PROJECT, service: 'custom', label: 'Notion', auth: 'bearer', transport: { kind: 'http', url: stub.url } }],
  ['integrations.setSecret', { id: tokenId, part: 'access', value: 'tok-from-the-link' }],
  ['integrations.remove', { projectId: PROJECT, id: tokenId, confirmed: true }],
  ['integrations.signOut', { id: oauthId }],
  ['integrations.machine', undefined],
  ['integrations.cleanUp', undefined],
  ['integrations.ghOffer', { projectId: PROJECT }],
  ['integrations.ghSignIn', { projectId: PROJECT, id: tokenId }],
  // «Add to claude.ai» and its hint (worfy-mcp-accounts ticket 03): the hint names who the account is signed in as, the
  // action runs Claude Code and opens the browser of the Project's Machine.
  ['integrations.claudeAi', { projectId: PROJECT }],
  ['integrations.addToClaudeAi', { projectId: PROJECT, service: 'slack' }],
]

const machineFiles = (): string[] => [join(scratch, 'integrations', 'integrations.json'), join(scratch, 'integrations', 'secrets.json'), settingsPath(dataDir())].map((file) => readFileSync(file, 'utf8'))

describe('a Linked machine with Read only', () => {
  it('reads the list and the statuses of the Project`s Integrations', async () => {
    const call = await linked('read')
    await linked('all').then((full) => full('integrations.setEnabled', { projectId: PROJECT, id: tokenId, enabled: true }))
    const list = await call('integrations.list', { projectId: PROJECT })
    expect(list.ok).toBe(true)
    expect((list.value as { items: { integration: { id: string } }[] }).items.map((item) => item.integration.id)).toEqual([oauthId, tokenId])
    const status = await call('integrations.status', { projectId: PROJECT })
    expect(status).toEqual({ ok: true, value: { statuses: [{ id: tokenId, status: { state: 'signed-in' } }] } })
    expect(JSON.stringify([list, status])).not.toContain('tok-linear-0c4d88a1')
  })

  it('changes nothing: every write is refused as read-only, and no window opens', async () => {
    const call = await linked('read')
    const before = machineFiles()
    for (const [channel, input] of writes()) expect(await call(channel, input)).toEqual({ ok: false, error: readOnlyRefusal('Studio') })
    expect(machineFiles()).toEqual(before)
    expect(windows).toEqual([])
    expect(stub.registrations).toEqual([])
  })
})

describe('a Linked machine with Full access', () => {
  it('turns an Integration on and off, sets its filter, «Available to Autopilot» and its label', async () => {
    const call = await linked('all')
    for (const [channel, input] of writes().filter(([name]) => name !== 'integrations.signIn')) expect((await call(channel, input)).ok).toBe(true)
    const settings = JSON.parse(readFileSync(settingsPath(dataDir()), 'utf8')) as { integrations: unknown[] }
    expect(settings.integrations).toEqual([{ id: tokenId, enabled: false, tools: 'read-only', autopilot: true }])
    expect(store.get(tokenId)?.label).toBe('Linear — client A')
    expect(store.get(tokenId)?.onIn).toBe('all')
    expect(store.get(tokenId)?.accounts).toEqual({ claude: ['claude-first'] })
  })

  it('signs in on the Machine of the Project: the window opens here, and the answer carries no token', async () => {
    const call = await linked('all')
    const answer = await call('integrations.signIn', { projectId: PROJECT, id: oauthId })
    expect(answer.ok).toBe(true)
    expect(windows).toEqual([oauthId])
    expect(store.hasSecret(oauthId, 'access')).toBe(true)
    expect(JSON.stringify(answer)).not.toContain(store.secret(oauthId, 'access') ?? 'none')
  })
})

describe('at any level', () => {
  // worfy-polish ticket 356: a window of this Machine records the sign-in then; `read` changes no state (ADR-0066 item 3).
  it.each(['read', 'all'] as const)('with access %s, Test of a token not checked yet shows the answer and records no sign-in', async (level) => {
    store.setSignIn(tokenId, null)
    const before = machineFiles()
    const call = await linked(level, { status: { state: 'signed-in' }, tools: null, hidden: [] })
    expect(await call('integrations.tools', { projectId: PROJECT, id: tokenId })).toEqual({ ok: true, value: { status: { state: 'signed-in' }, tools: [], hidden: [] } })
    expect(machineFiles()).toEqual(before)
    expect(store.get(tokenId)?.signIn).toBeNull()
  })

  it('Add integration, a token, Sign out, Remove and the Machine`s list are not open to a Linked machine', async () => {
    for (const level of ['read', 'all'] as const) {
      const call = await linked(level)
      const before = machineFiles()
      for (const [channel, input] of local()) expect(await call(channel, input)).toEqual({ ok: false, error: notOpenRefusal(channel) })
      expect(machineFiles()).toEqual(before)
    }
    expect(store.secret(tokenId, 'access')).toBe('tok-linear-0c4d88a1')
    expect(store.list().map((integration) => integration.id)).toEqual([oauthId, tokenId])
  })
})

// worfy-polish ticket 523: many services give an address with the key in it, and a stdio server takes it as an argument.
describe('a key the person put in the address, the arguments or the variables', () => {
  /** Made up; one per place, so a leak names its place. */
  const KEYS = {
    query: 'q3f1a9c77d2a84e60',
    user: 'usr-51c0e7b2a9',
    password: 'pw-8842ad01fe',
    path: 'NzA1ZTFhOTk2ZDAy',
    fragment: 'frag-77aa10c3',
    argument: 'arg-c40bd1177e',
    argumentUrl: 'dsn-9a03be5571',
    variable: 'env-6f20cc18d4',
    header: 'hdr-1bb5f0e2c9',
  }
  const leaked = (heard: unknown): string[] => Object.entries(KEYS).flatMap(([place, key]) => (JSON.stringify(heard).includes(key) ? [place] : []))
  const ADDRESS = `https://${KEYS.user}:${KEYS.password}@mcp.example.com:8443/s/${KEYS.path}/mcp?apiKey=${KEYS.query}#${KEYS.fragment}`

  let httpId: string
  let stdioId: string

  beforeEach(() => {
    httpId = store.add({ service: 'custom', label: 'Search', auth: 'header', headerName: 'X-Key', transport: { kind: 'http', url: ADDRESS } }).id
    store.setSecret(httpId, 'access', KEYS.header)
    stdioId = store.add({
      service: 'custom',
      label: 'Database',
      auth: 'none',
      transport: { kind: 'stdio', command: 'npx', args: ['db-mcp', '--key', KEYS.argument, `postgres://app:${KEYS.argumentUrl}@db.example.com/shop`], env: { DB_KEY: KEYS.variable }, secretEnv: [] },
    }).id
  })

  /** Every call open to a Linked machine that answers the record of an Integration, for `id`. */
  const records = (id: string): [string, unknown][] => [
    ['integrations.list', { projectId: PROJECT }],
    ['integrations.rename', { projectId: PROJECT, id, label: `Renamed ${id}` }],
    ['integrations.setOnIn', { projectId: PROJECT, id, onIn: 'all' }],
    ['integrations.setAccounts', { projectId: PROJECT, id, vendor: 'claude', accounts: ['claude-first'] }],
  ]
  const recordIn = (value: unknown, id: string): Integration => {
    const { integration, items } = value as { integration?: Integration; items?: { integration: Integration }[] }
    return integration ?? items!.find((item) => item.integration.id === id)!.integration
  }

  it('is in no answer to a Linked machine, and the change it made keeps the real one', async () => {
    const call = await linked('all')
    for (const id of [httpId, stdioId]) {
      const { transport } = store.get(id)!
      for (const [channel, input] of records(id)) {
        const answer = await call(channel, input)
        expect(answer.ok, channel).toBe(true)
        expect(leaked(answer), channel).toEqual([])
        // A build from before the ticket reads it with the same schema: nothing is missing and nothing is of another kind.
        const record = recordIn(answer.value, id)
        expect(integrationSchema.parse(record)).toEqual(record)
        expect(record.transport, channel).toEqual(
          id === httpId ? { kind: 'http', url: 'https://mcp.example.com:8443' } : { kind: 'stdio', command: 'npx', args: ['‹hidden›'], env: { DB_KEY: '‹hidden›' }, secretEnv: [] },
        )
        expect(store.get(id)!.transport, channel).toEqual(transport)
      }
      // On the disk too, not in memory alone.
      expect(new IntegrationStore(join(scratch, 'integrations')).get(id)).toMatchObject({ transport, label: `Renamed ${id}`, onIn: 'all', accounts: { claude: ['claude-first'] } })
    }
  })

  it('is not in the list and the statuses read with Read only', async () => {
    const call = await linked('read')
    for (const channel of ['integrations.list', 'integrations.status']) expect(leaked(await call(channel, { projectId: PROJECT }))).toEqual([])
  })

  it('a window of this Machine reads the records as they are', async () => {
    const { here } = await callsOf(handlers())
    for (const id of [httpId, stdioId])
      for (const [channel, input] of records(id)) expect(recordIn(await here(channel, input), id), channel).toEqual(store.get(id))
  })

  it('an Integration without arguments and variables shows none hidden', async () => {
    const id = store.add({ service: 'custom', label: 'Bare', auth: 'none', transport: { kind: 'stdio', command: 'my-mcp', args: [], env: {}, secretEnv: ['TOKEN'] } }).id
    const { value } = await (await linked('read'))('integrations.list', { projectId: PROJECT })
    expect(recordIn(value, id).transport).toEqual({ kind: 'stdio', command: 'my-mcp', args: [], env: {}, secretEnv: ['TOKEN'] })
  })

  // A channel or an event added later that carries a record must hide it too, and join records() above.
  it('no other channel or event open to a Linked machine carries the record of an Integration', () => {
    const domains = import.meta.glob<Record<string, unknown>>('../../src/shared/ipc/*.ts', { eager: true })
    const channels = Object.values(domains)
      .flatMap((exports) => Object.values(exports))
      .filter((value): value is InvokeChannel | EventChannel => ['invoke', 'event'].includes((value as { kind?: string } | null)?.kind ?? ''))
    const carries = (channel: InvokeChannel | EventChannel): boolean =>
      JSON.stringify(z.toJSONSchema(channel.kind === 'event' ? channel.payload : channel.output, { unrepresentable: 'any' })).includes('"secretEnv"')
    const carriers = new Set(channels.filter((channel) => channel.access !== 'local' && carries(channel)).map((channel) => channel.name))
    expect([...carriers].sort()).toEqual(records('any').map(([channel]) => channel).sort())
    // The look itself finds a record: a `local` channel has one.
    expect(channels.filter(carries).map((channel) => channel.name)).toContain('integrations.machine')
  })
})
