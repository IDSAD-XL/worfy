// The channels the Integrations screen adds (worfy-integrations ticket 08; ADR-0111), against the proxy of ticket 06 and
// the service stub of test/fixtures/integrations/service-stub.ts on 127.0.0.1 — no real service, no real token.
//
// - integrations.tools answers the service's whole list, before the Project's filter, with each tool's size. The
//   price the screen shows (src/renderer/integrations/cost.ts) is counted AFTER the filter: for every filter it is
//   the proxy's toolsCost of the very tools a Session's server of the Project lists. An Integration without its
//   secret starts nothing.
// - integrations.signOut, integrations.machine (where each Integration is used, and the entries of Integrations the
//   Machine no longer has), integrations.cleanUp, integrations.remove without a Project, and the gh account's token
//   through integrations.ghOffer and integrations.ghSignIn, with a 503 or 429 on a new token.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GhRunner } from '../../src/main/github/prs'
import { checkSignIn, type SignInCheck } from '../../src/main/integrations/auth/tokens'
import { filterTools, IntegrationProxy, toolsCost, type ServiceTool } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { integrationsHandlers } from '../../src/main/ipc/integrations'
import { readProjectIntegrations, settingsPath, writeProjectIntegrations } from '../../src/main/projects/settings'
import { costOf, filtered } from '../../src/renderer/integrations/cost'
import type { IntegrationTools } from '../../src/shared/integrations/types'
import type { IntegrationToolInfo } from '../../src/shared/ipc/integrations'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { startHttpStub, type HttpStub } from '../fixtures/integrations/http-stub'
import { startServiceStub, STUB_TOOLS, type ServiceStub } from '../fixtures/integrations/service-stub'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const TOKEN_A = 'tok-SCREEN-A-SECRET-0123456789'
const TOKEN_B = 'tok-SCREEN-B-SECRET-9876543210'
const GH_TOKEN = 'gh-fake-SCREEN-token-1111'

let root: string
let stub: ServiceStub
let store: IntegrationStore
let proxy: IntegrationProxy
let closed: (string | undefined)[]

const PROJECTS = [
  { id: 'p1', name: 'One', path: '/work/one' },
  { id: 'p2', name: 'Two', path: '/work/two' },
]
const dataDir = (id: string): string => join(root, 'worfy-data', 'projects', id)

const gh: GhRunner = async (args) => {
  if (args.join(' ') === 'auth token -u alice') return `${GH_TOKEN}\n`
  if (args.join(' ') === 'auth status --json hosts') return JSON.stringify({ hosts: { 'github.com': [{ login: 'alice', scopes: 'repo' }] } })
  throw new Error(`unexpected gh ${args.join(' ')}`)
}

function handlers(account: string | null = 'alice', check?: SignInCheck) {
  const module = integrationsHandlers({
    store: () => store,
    projects: { list: () => PROJECTS, dataDir },
    proxy: () => proxy,
    closeConnections: async (id) => void closed.push(id),
    ...(check === undefined ? {} : { check }),
    gh: () => ({ account: () => Promise.resolve(account), run: gh }),
  })
  return async (channel: string, input?: unknown): Promise<unknown> => {
    const handler = module.find((entry) => entry.channel.name === channel)
    if (handler === undefined) throw new Error(`no handler for ${channel}`)
    return handler.handle(handler.channel.input.parse(input), { event: {} as never })
  }
}

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-screen-')))
  stub = await startServiceStub({ bearer: { [TOKEN_A]: 'alpha', [TOKEN_B]: 'beta' } })
  store = new IntegrationStore(join(root, 'worfy-data', 'integrations'))
  proxy = new IntegrationProxy({ store })
  closed = []
  for (const project of PROJECTS) {
    mkdirSync(dataDir(project.id), { recursive: true })
    writeFileSync(settingsPath(dataDir(project.id)), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
  }
})

afterEach(async () => {
  await proxy.close()
  await stub.close()
  removeTestTree(root)
})

/** A custom server on the stub, signed in with `token`, added from Project `projectId`. */
async function added(call: Awaited<ReturnType<typeof handlers>>, label: string, token: string | null, projectId = 'p1'): Promise<string> {
  const { integration } = (await call('integrations.add', { projectId, service: 'custom', label, auth: 'bearer', transport: { kind: 'http', url: stub.url } })) as { integration: { id: string } }
  if (token !== null) await call('integrations.setSecret', { id: integration.id, part: 'access', value: token })
  return integration.id
}

describe('integrations.tools and the price of the tools', () => {
  it('answers the whole list before the filter, and the price after the filter is what the Sessions of the Project get', async () => {
    const call = handlers()
    const id = await added(call, 'Stub — A', TOKEN_A)
    await call('integrations.setTools', { projectId: 'p1', id, tools: 'read-only' })
    const answer = (await call('integrations.tools', { projectId: 'p1', id })) as { status: unknown; tools: IntegrationToolInfo[] }
    expect(answer.status).toEqual({ state: 'signed-in' })
    // Before the filter: every tool of the service, the read-only filter of the Project notwithstanding.
    expect(answer.tools.map((tool) => tool.name)).toEqual(STUB_TOOLS.map((tool) => tool.name))
    expect(answer.tools.map((tool) => tool.readOnly)).toEqual([true, true, false, null, null, null])
    expect(JSON.stringify(answer)).not.toContain(TOKEN_A)

    const service = STUB_TOOLS as unknown as ServiceTool[]
    const filters: IntegrationTools[] = ['all', 'read-only', ['whoami', 'create_item']]
    for (const filter of filters) {
      // The screen's count of `filter` is the proxy's toolsCost of the same tools…
      expect(costOf(filtered(answer.tools, filter))).toEqual(toolsCost(filterTools(service, filter)))
      // …and those are the tools a Session's server of the Project lists with that filter.
      const listed = await proxy.sessionServer({ id, name: 'stub-a', tools: filter }).listTools!()
      expect(listed.map((tool) => tool.name)).toEqual(filtered(answer.tools, filter).map((tool) => tool.name))
    }
    expect(costOf(filtered(answer.tools, 'read-only')).count).toBeLessThan(costOf(answer.tools).count)
  })

  it('asks the service nothing for an Integration without its secret', async () => {
    const call = handlers()
    const id = await added(call, 'Stub — none', null)
    expect(await call('integrations.tools', { projectId: 'p1', id })).toEqual({ status: { state: 'needs-sign-in' }, tools: null, hidden: [] })
    expect(stub.log).toEqual([])
  })

  // worfy-polish ticket 356: a kept token is asked about; a stdio server's sign-in is its secret variables too.
  it('starts nothing for a stdio server without its secret variable, whatever else is kept', async () => {
    const call = handlers()
    const { integration } = (await call('integrations.add', {
      projectId: 'p1',
      service: 'custom',
      label: 'Stdio',
      auth: 'bearer',
      transport: { kind: 'stdio', command: 'worfy-no-such-command', args: [], env: {}, secretEnv: ['KEY'] },
    })) as { integration: { id: string } }
    store.setSecret(integration.id, 'access', TOKEN_A)
    expect(await call('integrations.tools', { projectId: 'p1', id: integration.id })).toEqual({ status: { state: 'needs-sign-in' }, kept: true, tools: null, hidden: [] })
    expect(proxy.status(integration.id)).toBeNull()
  })

  it('a token the service refuses gives needs-sign-in and no tools', async () => {
    const call = handlers()
    const id = await added(call, 'Stub — A', TOKEN_A)
    stub.revoke(TOKEN_A)
    const answer = (await call('integrations.tools', { projectId: 'p1', id })) as { status: { state: string }; kept?: boolean; tools: unknown }
    expect(answer.status.state).toBe('needs-sign-in')
    expect(answer.tools).toBeNull()
    expect(answer.kept).toBe(true)
  })

  it('two Integrations on one address list their tools each with its own token', async () => {
    const call = handlers()
    const a = await added(call, 'Stub — A', TOKEN_A, 'p1')
    const b = await added(call, 'Stub — B', TOKEN_B, 'p2')
    await call('integrations.tools', { projectId: 'p1', id: a })
    await call('integrations.tools', { projectId: 'p2', id: b })
    expect(stub.log.filter((entry) => entry.method === 'tools/list').map((entry) => entry.dataset)).toEqual(['alpha', 'beta'])
  })
})

// worfy-polish ticket 356: the check of a new token met a service that was away (503), so no sign-in is kept; the first
// tools the service lists with that token are the check it lacked, and it outlives a restart.
describe('a token entered while the service was away', () => {
  type Call = ReturnType<typeof handlers>
  let away: boolean

  beforeEach(() => {
    away = true
  })

  const start = (): Call => handlers('alice', (integration, headers) => checkSignIn(integration, headers, away ? { fetch: async () => new Response('busy', { status: 503 }) } : {}))
  /** worfy started anew on the same data folder: another store, another proxy, no error remembered. */
  const restarted = async (): Promise<Call> => {
    await proxy.close()
    store = new IntegrationStore(join(root, 'worfy-data', 'integrations'))
    proxy = new IntegrationProxy({ store })
    return start()
  }
  const inProject = async (call: Call): Promise<unknown> => ((await call('integrations.status', { projectId: 'p1' })) as { statuses: unknown[] }).statuses[0]
  const inSettings = async (call: Call): Promise<unknown> => ((await call('integrations.machine')) as { items: unknown[] }).items[0]
  const tested = async (call: Call, id: string): Promise<{ status: unknown; tools: unknown[] | null }> =>
    (await call('integrations.tools', { projectId: 'p1', id })) as { status: unknown; tools: unknown[] | null }

  it('is «Signed in» on both screens once the service listed its tools, and after a restart', async () => {
    const call = start()
    const id = await added(call, 'Stub — A', TOKEN_A)
    expect(await inProject(call)).toMatchObject({ status: { state: 'error' } })
    expect(store.get(id)?.signIn).toBeNull()

    expect((await tested(call, id)).status).toEqual({ state: 'signed-in' })
    expect(await inProject(call)).toEqual({ id, status: { state: 'signed-in' } })

    const again = await restarted()
    expect(await inProject(again)).toEqual({ id, status: { state: 'signed-in' } })
    expect(await inSettings(again)).toMatchObject({ status: { state: 'signed-in' } })
  })

  it('restarted before any check, is «Sign-in needed» with something kept; the Test the service answers signs it in', async () => {
    const id = await added(start(), 'Stub — A', TOKEN_A)
    const call = await restarted()
    expect(await inProject(call)).toEqual({ id, status: { state: 'needs-sign-in' }, kept: true })
    const answer = await tested(call, id)
    expect(answer.status).toEqual({ state: 'signed-in' })
    expect(answer.tools).toHaveLength(STUB_TOOLS.length)
    const again = await restarted()
    expect(await inProject(again)).toEqual({ id, status: { state: 'signed-in' } })
    expect(await inSettings(again)).toMatchObject({ status: { state: 'signed-in' } })
  })

  it('restarted before any check and refused by the service with 401, stays «Sign-in needed»', async () => {
    const id = await added(start(), 'Stub — A', TOKEN_A)
    stub.revoke(TOKEN_A)
    const call = await restarted()
    expect(await tested(call, id)).toEqual({ status: { state: 'needs-sign-in' }, kept: true, tools: null, hidden: [] })
    // The service was asked: the refusal is its own.
    expect(proxy.status(id)?.status).toEqual({ state: 'needs-sign-in' })
    expect(store.get(id)?.signIn).toBeNull()
    expect(await inProject(call)).toEqual({ id, status: { state: 'needs-sign-in' }, kept: true })
    expect(await inSettings(call)).toMatchObject({ status: { state: 'needs-sign-in' } })
  })

  it('keeps the account of a Basic token with the sign-in', async () => {
    const call = start()
    const { integration } = (await call('integrations.add', { projectId: 'p1', service: 'custom', label: 'Basic', auth: 'basic', transport: { kind: 'http', url: stub.url } })) as { integration: { id: string } }
    await call('integrations.setSecret', { id: integration.id, part: 'access', value: 'person@example.com:stand-in' })
    vi.spyOn(proxy, 'serviceToolsOf').mockResolvedValue([])
    vi.spyOn(proxy, 'status').mockReturnValue({ status: { state: 'signed-in' }, tools: null, hidden: [] })
    await tested(call, integration.id)
    expect(store.get(integration.id)?.signIn?.account).toBe('person@example.com')
  })

  it.each([
    ['another token came in meanwhile', TOKEN_B, 'signed-in' as const, 'error'],
    ['the list is one kept from before a refusal', TOKEN_A, 'needs-sign-in' as const, 'needs-sign-in'],
  ])('tools listed prove nothing when %s: no sign-in is kept', async (_name, then, state, shown) => {
    const call = start()
    const id = await added(call, 'Stub — A', TOKEN_A)
    vi.spyOn(proxy, 'serviceToolsOf').mockImplementation(async () => {
      store.setSecret(id, 'access', then)
      return []
    })
    vi.spyOn(proxy, 'status').mockReturnValue({ status: { state }, tools: null, hidden: [] })
    await tested(call, id)
    expect(store.get(id)?.signIn).toBeNull()
    expect(await inProject(call)).toMatchObject({ status: { state: shown } })
  })

  it('restarted and still away at the Test, shows the same error on both screens', async () => {
    const id = await added(start(), 'Stub — A', TOKEN_A)
    const call = await restarted()
    // The address answers nothing any more; the stub of afterEach is another one.
    await stub.close()
    stub = await startServiceStub({ bearer: {} })
    const { status } = await tested(call, id)
    expect(status).toMatchObject({ state: 'error' })
    expect(await inProject(call)).toEqual({ id, status })
    expect(await inSettings(call)).toMatchObject({ status })
    expect(store.get(id)?.signIn).toBeNull()
  })

  it('a sign-in that could not be written leaves the answer of the service as it is', async () => {
    const call = start()
    const id = await added(call, 'Stub — A', TOKEN_A)
    vi.spyOn(store, 'setSignIn').mockImplementation(() => {
      throw new Error('The disk is full.')
    })
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      expect((await tested(call, id)).status).toEqual({ state: 'signed-in' })
      expect(warned).toHaveBeenCalledTimes(1)
    } finally {
      warned.mockRestore()
    }
  })

  it('a sign-in already kept is not written again', async () => {
    away = false
    const call = start()
    const id = await added(call, 'Stub — A', TOKEN_A)
    expect(store.get(id)?.signIn).not.toBeNull()
    const written = vi.spyOn(store, 'setSignIn')
    expect((await tested(call, id)).status).toEqual({ state: 'signed-in' })
    expect(written).not.toHaveBeenCalled()
  })
})

describe('integrations.signOut', () => {
  it('deletes the secret, needs sign-in afterwards and closes the connection', async () => {
    const call = handlers()
    const id = await added(call, 'Stub — A', TOKEN_A)
    expect(await call('integrations.signOut', { id })).toEqual({ status: { state: 'needs-sign-in' } })
    expect(store.hasSecret(id, 'access')).toBe(false)
    expect(store.get(id)?.signIn).toBeNull()
    expect(closed).toEqual([id])
  })
})

describe('the Machine’s Integrations: where each is used, and orphans', () => {
  it('names the Projects of each Integration; one no Project uses has none, and an entry the Machine lost is dangling until cleaned up', async () => {
    const call = handlers()
    const used = await added(call, 'Stub — A', TOKEN_A, 'p1')
    await call('integrations.setEnabled', { projectId: 'p2', id: used, enabled: false })
    const unused = await added(call, 'Stub — unused', TOKEN_B, 'p1')
    writeProjectIntegrations(dataDir('p1'), readProjectIntegrations(dataDir('p1')).filter((entry) => entry.id !== unused))
    // A Remove cut short after the store and before the Projects: p2 still names an Integration that is gone.
    writeProjectIntegrations(dataDir('p2'), [...readProjectIntegrations(dataDir('p2')), { id: 'gone0001', enabled: true, tools: 'all', autopilot: false }])

    const machine = (await call('integrations.machine')) as { items: { integration: { id: string }; status: unknown; projects: unknown[] }[]; dangling: unknown[] }
    expect(machine.items.map((item) => [item.integration.id, item.projects])).toEqual([
      [
        used,
        [
          { id: 'p1', name: 'One', enabled: true },
          { id: 'p2', name: 'Two', enabled: false },
        ],
      ],
      [unused, []],
    ])
    expect(machine.items.map((item) => item.status)).toEqual([{ state: 'signed-in' }, { state: 'signed-in' }])
    expect(machine.dangling).toEqual([{ projectId: 'p2', name: 'Two', count: 1 }])

    expect(await call('integrations.cleanUp')).toEqual({ removed: 1 })
    expect(readProjectIntegrations(dataDir('p2')).map((entry) => entry.id)).toEqual([used])
    expect(readProjectIntegrations(dataDir('p1')).map((entry) => entry.id)).toEqual([used])
    expect(((await call('integrations.machine')) as { dangling: unknown[] }).dangling).toEqual([])
    expect(await call('integrations.cleanUp')).toEqual({ removed: 0 })
  })

  it.each([
    ['damaged', '{"version": 1, "integrations": ['],
    ['of another version', '{"version": 99, "integrations": []}'],
  ])('a list of the Machine that could not be read (%s) names no orphan, and Clean up erases nothing', async (_kind, text) => {
    const call = handlers()
    const id = await added(call, 'Stub — A', TOKEN_A, 'p1')
    await call('integrations.setTools', { projectId: 'p1', id, tools: 'read-only' })
    const before = readProjectIntegrations(dataDir('p1'))
    writeFileSync(join(root, 'worfy-data', 'integrations', 'integrations.json'), text)

    // The first read sets the file aside, so the Machine's list reads as empty from then on.
    for (let read = 0; read < 2; read++) expect(((await call('integrations.machine')) as { dangling: unknown[] }).dangling).toEqual([])
    expect(await call('integrations.cleanUp')).toEqual({ removed: 0 })
    expect(readProjectIntegrations(dataDir('p1'))).toEqual(before)
  })

  it('a new Integration after a damaged list was set aside still names no orphan: the old list may yet be put back', async () => {
    const call = handlers()
    const id = await added(call, 'Stub — A', TOKEN_A, 'p1')
    writeFileSync(join(root, 'worfy-data', 'integrations', 'integrations.json'), '{"version": 1, "integrations": [')
    await call('integrations.machine')
    // A new list is written beside the one set aside.
    const fresh = await added(call, 'Stub — B', TOKEN_B, 'p1')
    const machine = (await call('integrations.machine')) as { items: { integration: { id: string; label: string } }[]; dangling: unknown[] }
    // The Machine's Integrations still show, with Sign out and Remove: only the orphans wait for the old list.
    expect(machine.items.map((item) => [item.integration.id, item.integration.label])).toEqual([[fresh, 'Stub — B']])
    expect(machine.dangling).toEqual([])
    // Why Clean up waits (worfy-integrations ticket 09): the file set aside, by its name.
    expect((machine as unknown as { setAside: string | null }).setAside).toMatch(/^integrations\.json\.unreadable-/u)
    expect(await call('integrations.cleanUp')).toEqual({ removed: 0 })
    expect(readProjectIntegrations(dataDir('p1')).map((entry) => entry.id)).toContain(id)
  })

  it('a Machine with no list of Integrations at all names no orphan either', async () => {
    const call = handlers()
    writeProjectIntegrations(dataDir('p1'), [{ id: 'gone0001', enabled: true, tools: 'all', autopilot: false }])
    expect(((await call('integrations.machine')) as { dangling: unknown[] }).dangling).toEqual([])
    // Nothing was set aside: no line about one.
    expect(((await call('integrations.machine')) as { setAside: string | null }).setAside).toBeNull()
    expect(await call('integrations.cleanUp')).toEqual({ removed: 0 })
    expect(readProjectIntegrations(dataDir('p1')).map((entry) => entry.id)).toEqual(['gone0001'])
  })

  // worfy-polish ticket 331: the proxy learned it in a Session; Settings says what a Project's panel says.
  it('shows a refusal of the token the proxy knows of, until another token is checked', async () => {
    const call = handlers()
    const id = await added(call, 'Stub — A', TOKEN_A)
    const inSettings = async (): Promise<unknown> => ((await call('integrations.machine')) as { items: unknown[] }).items[0]
    expect(await inSettings()).toMatchObject({ status: { state: 'signed-in' } })
    stub.revoke(TOKEN_A)
    await proxy
      .sessionServer({ id, name: 'stub-a', tools: 'all' })
      .listTools!()
      .catch(() => undefined)
    expect(await inSettings()).toMatchObject({ status: { state: 'needs-sign-in' }, kept: true })
    expect(((await call('integrations.tools', { projectId: 'p1', id })) as { status: unknown }).status).toEqual({ state: 'needs-sign-in' })

    // A new token, checked: the refusal was of the one before.
    await call('integrations.setSecret', { id, part: 'access', value: TOKEN_B })
    expect(await inSettings()).toMatchObject({ status: { state: 'signed-in' } })
    // Signed out, whatever the proxy last heard: the secret is what a sign-in needs first.
    await call('integrations.tools', { projectId: 'p1', id })
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
    store.deleteSecrets(id)
    expect(await inSettings()).toMatchObject({ status: { state: 'needs-sign-in' } })
  })

  it('shows an error of the service the proxy knows of, with its text', async () => {
    const call = handlers()
    const id = await added(call, 'Stub — A', TOKEN_A)
    // The address answers nothing any more; the stub of afterEach is another one.
    await stub.close()
    stub = await startServiceStub({ bearer: {} })
    await call('integrations.tools', { projectId: 'p1', id })
    const known = proxy.status(id)?.status
    expect(known?.state).toBe('error')
    const { items } = (await call('integrations.machine')) as { items: { status: unknown }[] }
    expect(items[0]?.status).toEqual(known)
  })

  it('removes from Settings, without a Project: every Project that has it enabled asks for the confirmation first', async () => {
    const call = handlers()
    const id = await added(call, 'Stub — A', TOKEN_A, 'p1')
    await call('integrations.setEnabled', { projectId: 'p2', id, enabled: true })
    expect(await call('integrations.remove', { id })).toEqual({ status: 'confirm', projects: ['One', 'Two'] })
    expect(store.get(id)).toBeDefined()
    expect(await call('integrations.remove', { id, confirmed: true })).toEqual({ status: 'removed' })
    expect(store.get(id)).toBeUndefined()
    expect(readProjectIntegrations(dataDir('p1'))).toEqual([])
    expect(readProjectIntegrations(dataDir('p2'))).toEqual([])
  })
})

describe('the gh account’s token through the channels', () => {
  let http: HttpStub

  beforeEach(async () => {
    http = await startHttpStub({ bearer: { [TOKEN_A]: 'alpha', [GH_TOKEN]: 'gh' } })
  })
  afterEach(async () => {
    await http.close()
  })

  const github = async (call: Awaited<ReturnType<typeof handlers>>): Promise<string> => {
    const { integration } = (await call('integrations.add', { projectId: 'p1', service: 'custom', label: 'GitHub', auth: 'bearer', transport: { kind: 'http', url: http.url } })) as { integration: { id: string } }
    return integration.id
  }

  it('offers the account with its scopes, never the token; none without a GitHub account', async () => {
    const offer = (await handlers()('integrations.ghOffer', { projectId: 'p1' })) as { offer: { account: string; scopes: string[] } }
    expect(offer.offer).toMatchObject({ account: 'alice', scopes: ['repo'] })
    expect(JSON.stringify(offer)).not.toContain(GH_TOKEN)
    expect(await handlers(null)('integrations.ghOffer', { projectId: 'p1' })).toEqual({ offer: null })
  })

  it('signs in with a copy of the gh token', async () => {
    const call = handlers()
    const id = await github(call)
    expect(await call('integrations.ghSignIn', { projectId: 'p1', id })).toEqual({ status: { state: 'signed-in' } })
    expect(store.get(id)?.signIn?.account).toBe('alice')
  })

  it.each([503, 429])('a new gh token met with %s leaves no sign-in, and the status shows the error', async (code) => {
    const call = handlers()
    const id = await github(call)
    await call('integrations.setSecret', { id, part: 'access', value: TOKEN_A })
    expect(store.get(id)?.signIn).not.toBeNull()
    http.unavailable.set(GH_TOKEN, code)
    const answer = (await call('integrations.ghSignIn', { projectId: 'p1', id })) as { status: { state: string; message: string } }
    expect(answer.status.state).toBe('error')
    expect(answer.status.message).toContain(String(code))
    expect(answer.status.message).not.toContain(GH_TOKEN)
    expect(store.get(id)?.signIn).toBeNull()
    expect(await call('integrations.status', { projectId: 'p1' })).toEqual({ statuses: [{ id, status: answer.status }] })
  })
})
