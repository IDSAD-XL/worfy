// The Health check rows of Integrations (worfy-integrations ticket 09; spec, implementation decisions, Health check;
// ADR-0109). When the proxy (src/main/integrations/proxy.ts) finds an Integration's sign-in refused, or its service
// failing, each Project of this Machine that has it enabled gets a row `integration` of its own — non-critical, «Jira —
// client A: sign-in needed», with Sign in for an Integration that signs in with OAuth — in the app's report
// (src/main/first-run/health-reports.ts). Two Integrations of one Project are two rows. A sign-in that works again takes
// the rows back to ok. What a row says to do goes by what failed (worfy-polish ticket 525). No token reaches a row. The service is the stub of test/fixtures/integrations/service-stub.ts; no
// Electron, no real service.
import childProcess from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthReports } from '../../src/main/first-run/health-reports'
import { integrationHealth } from '../../src/main/integrations/health'
import { integrationsHandlers } from '../../src/main/ipc/integrations'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { generateCertificate } from '../../src/main/link/identity'
import { settingsPath, writeProjectIntegrations } from '../../src/main/projects/settings'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { writeFileSync } from 'node:fs'
import { claudeMcpServer } from '../../src/main/vendors/claude/mcp'
import { checkSchema, type Check } from '../../src/shared/ipc/first-run'
import { startServiceStub, type ServiceStub } from '../fixtures/integrations/service-stub'
import { scriptNode } from '../script-node'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const TOKEN_A = 'tok-jira-a-5d1c9e20'
const TOKEN_L = 'tok-linear-77ab03fe'

let scratch: string
let stub: ServiceStub
let store: IntegrationStore
let reports: HealthReports
let proxy: IntegrationProxy
let clients: Client[]
let ids: { jira: string; linear: string; oauth: string }
const projects = [
  { id: 'alpha-0000000a', name: 'alpha' },
  { id: 'beta-0000000b', name: 'beta' },
]
const notHere = (): Promise<never> => Promise.reject(new Error('not here'))
const dataDir = (id: string): string => join(scratch, 'projects', id)

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-health-')))
  for (const project of projects) mkdirSync(dataDir(project.id), { recursive: true })
  stub = await startServiceStub({ bearer: { [TOKEN_A]: 'alpha', [TOKEN_L]: 'beta' } })
  store = new IntegrationStore(join(scratch, 'integrations'))
  const add = (label: string, token: string): string => {
    const added = store.add({ service: 'custom', label, auth: 'bearer', transport: { kind: 'http', url: stub.url } })
    store.setSecret(added.id, 'access', token)
    return added.id
  }
  ids = {
    jira: add('Jira — client A', TOKEN_A),
    linear: add('Linear', TOKEN_L),
    oauth: store.add({ service: 'custom', label: 'Notion — client A', auth: 'oauth', transport: { kind: 'http', url: stub.url } }).id,
  }
  // alpha uses all three; beta has Jira turned off.
  writeProjectIntegrations(dataDir(projects[0]!.id), [
    { id: ids.jira, enabled: true, tools: 'all', autopilot: false },
    { id: ids.linear, enabled: true, tools: 'all', autopilot: false },
    { id: ids.oauth, enabled: true, tools: 'all', autopilot: false },
  ])
  writeProjectIntegrations(dataDir(projects[1]!.id), [{ id: ids.jira, enabled: false, tools: 'all', autopilot: false }])
  reports = new HealthReports()
  proxy = new IntegrationProxy({
    store,
    // The OAuth Integration has no token kept: the proxy answers «Sign-in needed» without asking the service.
    oauth: () => undefined,
    onStatus: integrationHealth({ reports, store, projects: () => ({ list: () => projects, dataDir }) }),
  })
  clients = []
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const client of clients) await client.close()
  await proxy.close()
  await stub.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** One Session's server of Integration `id`, as Claude Code meets it. */
async function session(id: string, name: string): Promise<Client> {
  const server = await claudeMcpServer(proxy.sessionServer({ id, name, tools: 'all' }))
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  await (server.instance as unknown as { connect(transport: InMemoryTransport): Promise<void> }).connect(theirs)
  const client = new Client({ name: 'claude-code-stand-in', version: '1.0.0' })
  await client.connect(ours)
  clients.push(client)
  return client
}

const rows = (): Check[] => (reports.current()?.checks ?? []).filter((check) => check.id === 'integration')
/** The rows out of ok: a row a message alone made goes once the feature says it works again. */
const failing = (): Check[] => rows().filter((check) => check.status !== 'ok')

describe('an Integration whose sign-in the service refused', () => {
  it('is a non-critical row of each Project that has it enabled, «<label>: sign-in needed», with no token in it', async () => {
    const client = await session(ids.jira, 'jira-client-a')
    await client.callTool({ name: 'whoami', arguments: {} })
    expect(rows()).toEqual([])
    stub.revoke(TOKEN_A)
    await client.callTool({ name: 'whoami', arguments: {} })

    const found = rows()
    // beta has Jira turned off: its Sessions do not use it.
    expect(found).toHaveLength(1)
    const [row] = found
    expect(checkSchema.parse(row)).toEqual(row)
    expect(row).toMatchObject({
      id: 'integration',
      group: 'Projects',
      // The reason is the row's name, read whole as in the prototype: «Jira — client A: sign-in needed».
      title: 'Jira — client A: sign-in needed',
      status: 'fail',
      severity: 'non-critical',
      project: { id: 'alpha-0000000a', name: 'alpha' },
      subject: { id: ids.jira, label: 'Jira — client A' },
      detail: 'Jira — client A: sign-in needed',
      opensFirstRun: false,
    })
    // A token Integration signs in with a new token in Project settings: no window to open.
    expect(row?.actions).toEqual([])
    expect(row?.hint).toMatch(/Project settings → Integrations/u)
    expect(JSON.stringify(reports.current())).not.toContain(TOKEN_A)
  })

  it('one that signs in with OAuth offers Sign in, which names the Integration', async () => {
    const client = await session(ids.oauth, 'notion-client-a')
    await client.callTool({ name: 'whoami', arguments: {} }).catch(() => undefined)
    const [row] = rows()
    expect(row).toMatchObject({ subject: { id: ids.oauth, label: 'Notion — client A' }, detail: 'Notion — client A: sign-in needed', severity: 'non-critical' })
    expect(row?.actions).toEqual([{ id: 'integration-sign-in', label: 'Sign in', integration: ids.oauth }])
  })

  it('two Integrations of one Project are two rows', async () => {
    const jira = await session(ids.jira, 'jira-client-a')
    const linear = await session(ids.linear, 'linear')
    stub.revoke(TOKEN_A)
    stub.revoke(TOKEN_L)
    await jira.callTool({ name: 'whoami', arguments: {} }).catch(() => undefined)
    await linear.callTool({ name: 'whoami', arguments: {} }).catch(() => undefined)
    expect(rows().map((row) => row.subject?.label).sort()).toEqual(['Jira — client A', 'Linear'])
  })

  it('a service that fails is a row with its text, the token hidden; a sign-in that works again takes the row back to ok', async () => {
    const listener = integrationHealth({ reports, store, projects: () => ({ list: () => projects, dataDir }) })
    listener(ids.linear, { state: 'error', message: `the service said: bad header Bearer ${TOKEN_L}` })
    const [row] = rows()
    expect(row).toMatchObject({ status: 'fail', severity: 'non-critical', subject: { id: ids.linear } })
    expect(row?.detail.startsWith('Linear: ')).toBe(true)
    expect(JSON.stringify(reports.current())).not.toContain(TOKEN_L)

    listener(ids.linear, { state: 'signed-in' })
    expect(failing()).toEqual([])
  })

  it('the proxy forgetting a status (a new sign-in) takes the row back to ok', async () => {
    const client = await session(ids.jira, 'jira-client-a')
    stub.revoke(TOKEN_A)
    await client.callTool({ name: 'whoami', arguments: {} }).catch(() => undefined)
    expect(failing().map((row) => row.subject?.id)).toEqual([ids.jira])
    proxy.clearStatus(ids.jira)
    expect(proxy.status(ids.jira)).toBeNull()
    expect(failing()).toEqual([])
  })
})

// worfy-polish ticket 525: a new token is the advice only where the service refused the one it got.
describe('what the row says to do', () => {
  type Added = Parameters<IntegrationStore['add']>[0]
  /** A failed list of a new Integration's tools, enabled in alpha: its row, and what a Session is told. */
  async function failed(added: Added, token?: string): Promise<{ title: string; hint: string; actions: Check['actions']; said: string }> {
    const { id } = store.add(added)
    if (token !== undefined) store.setSecret(id, 'access', token)
    writeProjectIntegrations(dataDir(projects[0]!.id), [{ id, enabled: true, tools: 'all', autopilot: false }])
    const said = await proxy.serviceToolsOf(id).then(
      () => 'no failure',
      (error: Error) => error.message,
    )
    const row = failing().find((each) => each.subject?.id === id)
    if (row === undefined) throw new Error(`no row: ${said}`)
    return { title: row.title, hint: row.hint, actions: row.actions, said }
  }
  const http = (label: string, url: string, auth: Added['auth'] = 'bearer'): Added => ({ service: 'custom', label, auth, transport: { kind: 'http', url } })
  const stdio = (command: string, args: string[] = []): Added => ({ service: 'custom', label: 'Local', auth: 'none', transport: { kind: 'stdio', command, args, env: {}, secretEnv: [] } })

  /** The host of a server that is gone: nothing listens on its port. */
  async function goneHost(): Promise<string> {
    const gone = await startServiceStub({ bearer: {} })
    await gone.close()
    return new URL(gone.url).host
  }

  it('no network and a good token: the host and the code, and to look at the network', async () => {
    const host = await goneHost()
    const row = await failed(http('Tracker', `http://${host}/mcp`), 'good-token-1234')
    expect(row.title).toBe(`Tracker: Could not reach ${host}: ECONNREFUSED`)
    expect(row.said).toBe(row.title)
    expect(row.hint).toBe('Check the network and the address, then press Test in Project settings → Integrations. The sign-in is kept.')
  })

  it('a certificate that is not accepted: said so, and no advice about the network (worfy-polish ticket 596)', async () => {
    const { key, certificate } = await generateCertificate('test')
    const server = createSecureServer({ key, cert: certificate })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`
      const row = await failed(http('Tracker', `https://${host}/mcp`), 'good-token-1234')
      expect(row.title).toContain(`The certificate of ${host} was not accepted`)
      expect(row.hint).toMatch(/^Check the date of this computer/u)
      expect(row.hint).not.toContain('network')
      expect(row.actions).toEqual([])
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it('a service that does not let the token in (HTTP 403): its text, and another token', async () => {
    const server = createServer((_request, response) => void response.writeHead(403).end('no access to this workspace'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const row = await failed(http('Tracker', `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/mcp`), 'good-token-1234')
      expect(row.title).toContain('no access to this workspace')
      expect(row.hint).toBe('The service does not let this token in: put in another one with "New token…" in Project settings → Integrations.')
    } finally {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it('an OAuth Integration without a network is not sent to sign in again', async () => {
    const { id } = store.add(http('Wiki', stub.url, 'oauth'))
    writeProjectIntegrations(dataDir(projects[0]!.id), [{ id, enabled: true, tools: 'all', autopilot: false }])
    const listener = integrationHealth({ reports, store, projects: () => ({ list: () => projects, dataDir }) })
    listener(id, { state: 'error', message: 'Could not reach mcp.example.com: ENOTFOUND' }, 'unreachable')
    expect(failing()[0]).toMatchObject({ actions: [], hint: expect.stringContaining('Check the network') })
    // Any other failure may be the sign-in's: both ways out are named.
    listener(id, { state: 'error', message: 'the sign-in could not be refreshed' })
    expect(failing()[0]).toMatchObject({ actions: [{ id: 'integration-sign-in' }], hint: 'Press Test in Project settings → Integrations to try again. If it goes on, sign in again.' })
  })

  it('no key of the address is in the text: not its query, its user or its password', async () => {
    const parts = ['query-key-5d1c9e20', 'person', 'pass-word-5d1c9e20']
    // fetch itself refuses such an address and quotes it whole.
    const host = await goneHost()
    const quoted = await failed(http('Quoted', `http://person:pass-word-5d1c9e20@${host}/mcp?key=query-key-5d1c9e20`), 'good-token-1234')
    const unreachable = await failed(http('Away', `http://${host}/mcp?key=query-key-5d1c9e20`), 'good-token-1234')
    for (const part of parts) expect(JSON.stringify([quoted, unreachable, reports.current()])).not.toContain(part)
    expect(unreachable.title).toBe(`Away: Could not reach ${host}: ECONNREFUSED`)
    expect(quoted.title).toContain(host)
  })

  it('a command that is not there: its name, and to install it; what stands after it is not shown', async () => {
    const row = await failed(stdio('zz-no-such-command', ['--key=arg-5d1c9e20']))
    expect(row.title).toBe('Local: the command "zz-no-such-command" was not found')
    expect(row.hint).toMatch(/^Install the command/u)
  })

  const WHOLE_LINE = ': the command is the program alone, and what stands after it goes in Arguments'

  // Names no computer has: cmd.exe may take the first word of such a line for the program (cross-spawn quotes the whole line since 7.1), and a real npx would load the package.
  it.each([
    ['zz-npx @playwright/mcp@latest', 'zz-npx'],
    ['zz-npx mcp-remote https://mcp.example.com/sse', 'zz-npx'],
    ['zz-npx @modelcontextprotocol/server-filesystem /Users/user/Desktop', 'zz-npx'],
    ['zz-npx owner/some-server', 'zz-npx'],
    ['zz-uvx my-server line-key-5d1c9e20', 'zz-uvx'],
    ['/opt/tools/zz-no-such --key=line-5d1c9e20', 'zz-no-such'],
    ['/opt/my tools/zz-no-such line-key-5d1c9e20', 'zz-no-such'],
    ['/opt/tools/zz-no-such https://mcp.example.com/sse', 'zz-no-such'],
    ['/opt/tools/zz-no-such @scope/server /Users/user/Desktop', 'zz-no-such'],
    ['/opt/tools/zz-no-such /Users/user/Desktop', 'zz-no-such'],
    ['C:\\Program Files\\zz tools\\zz-no-such.cmd', 'zz-no-such.cmd'],
    ['C:\\Program Files\\zz tools\\zz-no-such.cmd D:\\work', 'zz-no-such.cmd'],
    ['/opt/tools/zz-no-such Ab3dEf6h/Jk9mNp2q', 'zz-no-such'],
    ['/opt/tools/zz-no-such Ab3dEf6h/Jk9mNp2q/Rs5t --port 80', 'zz-no-such'],
    // Where a key may begin no word but the first is sure to be of the path.
    ['/opt/my tools/zz-no-such Ab3dEf6h/Jk9mNp2q', 'my'],
    ['/opt/tools/zz-no-such AbCdEf/SecretTail Ab3dEf6h/Jk9mNp2q', 'zz-no-such'],
    ['/opt/tools/zz-no-such Ab3dEf6h/Jk9mNp2q lib/v1/run2.js', 'zz-no-such'],
    ['/opt/tools/zz-no-such Ab3dEf6h/Jk9mNp2q.js AbCdEf/SecretTail', 'zz-no-such'],
    // A folder that is not there, with a number in it: a program's file ends the path.
    ['/Volumes/Work Disk/mcp2/zz-server.js', 'zz-server.js'],
    ['/Volumes/Work Disk/mcp2/zz-server.js --port 80', 'zz-server.js'],
    ['C:/Program Files/zzjs20/zz-node.exe', 'zz-node.exe'],
    ['"/opt/my tools/zz-server" line-key-5d1c9e20', 'zz-server'],
  ])('a whole command line in the place of the command, %s: the name of the program alone', async (line, name) => {
    const row = await failed(stdio(line))
    // Of a path that is not there nobody knows where it ends: only of the others is it sure that arguments follow (worfy-polish ticket 612).
    const sure = !/^[/C]/u.test(line)
    expect(row.title).toBe(`Local: the command "${name}" was not found${sure ? WHOLE_LINE : ''}`)
    expect(row.said).toBe(row.title)
    expect(row.hint).toMatch(sure ? /^Add the Integration again with the program alone in Command and the rest in Arguments, then press Test/u : /^Install the command/u)
  })

  it('a whole command line with a program that is there: what stands behind it is no part of its path, and a folder with a space is', async () => {
    const folder = join(scratch, 'my tools')
    const program = join(folder, 'zz-server')
    mkdirSync(join(folder, 'v1 b2'), { recursive: true })
    writeFileSync(program, '')
    expect((await failed(stdio(`${program} plain/words`))).title).toBe(`Local: the command "zz-server" was not found${WHOLE_LINE}`)
    // As a key looks, but its folder is there.
    const spaced = { ...stdio(join(folder, 'v1 b2', 'server2026abc')), label: 'Spaced' }
    expect((await failed(spaced)).title).toBe('Spaced: the command "server2026abc" was not found')
  })

  it('a token with a character no header takes: that is said, not the network blamed', async () => {
    const row = await failed(http('Tracker', stub.url), 'abc-5d1c\u2026e20')
    expect(row.title).toBe('Tracker: The token has a character that cannot be sent: copy it whole, not masked, and put it in again')
    expect(row.hint).toContain('New token\u2026')
  })

  it('on Windows, where cmd.exe starts and only its end says that there is no such command, the name is told too', async () => {
    const spawn = childProcess.spawn
    // What cross-spawn does there (its lib/enoent.js): the exit with 1 comes as an error ENOENT.
    vi.spyOn(childProcess, 'spawn').mockImplementationOnce(((_command: string, _args: string[], options: object) => {
      const child = spawn(scriptNode(), ['-e', 'process.exit(1)'], options)
      const emit = child.emit.bind(child) as (name: string, ...args: unknown[]) => boolean
      child.emit = ((name: string, ...args: unknown[]) =>
        name === 'exit' ? emit('error', Object.assign(new Error('spawn npx ENOENT'), { code: 'ENOENT', syscall: 'spawn npx' })) : emit(name, ...args)) as typeof child.emit
      return child
    }) as never)
    expect((await failed(stdio('npx'))).title).toBe('Local: the command "npx" was not found')
  })

  it.each([
    { state: 'error' as const, trouble: 'access' as const, hint: /^The service does not let this token in: put in another one with "New token…"/u },
    { state: 'error' as const, trouble: undefined, hint: /^Press Test in .* to try again\. If the service refuses the token, "New token…"/u },
    { state: 'needs-sign-in' as const, trouble: undefined, hint: /^Put in a new token in Project settings → Integrations/u },
  ])('a token Integration, $state, $trouble', ({ state, trouble, hint }) => {
    const listener = integrationHealth({ reports, store, projects: () => ({ list: () => projects, dataDir }) })
    listener(ids.jira, state === 'error' ? { state, message: 'refused' } : { state }, trouble)
    expect(failing()[0]?.hint).toMatch(hint)
  })

  it('an Integration without a sign-in is never told of a token', () => {
    const { id } = store.add(stdio('npx'))
    writeProjectIntegrations(dataDir(projects[0]!.id), [{ id, enabled: true, tools: 'all', autopilot: false }])
    const listener = integrationHealth({ reports, store, projects: () => ({ list: () => projects, dataDir }) })
    for (const trouble of [undefined, 'unreachable', 'command', 'access'] as const) {
      listener(id, { state: 'error', message: 'x' }, trouble)
      expect(failing()[0]?.hint, trouble).not.toMatch(/token|sign-in/iu)
    }
    listener(id, { state: 'needs-sign-in' })
    expect(failing()[0]?.hint).toBe('The server asks for a sign-in, and this Integration has none: add it again with one.')
  })

  it('a Project turned on later gets the same advice; a sign-in that works again forgets it', async () => {
    const { id } = store.add(http('Tracker', `http://${await goneHost()}/mcp`))
    store.setSecret(id, 'access', 'good-token-1234')
    await proxy.serviceToolsOf(id).catch(() => undefined)
    writeProjectIntegrations(dataDir(projects[1]!.id), [{ id, enabled: true, tools: 'all', autopilot: false }])
    proxy.retell(id)
    expect(failing().find((row) => row.project?.id === projects[1]!.id)?.hint).toContain('Check the network')
  })
})

// Round 2 of the review: a Project turning an Integration on or off takes its row along at once — the rows are built
// for the Projects that have it on, so the last status the proxy knows is told again for the new set.
describe('a Project turning an Integration on or off', () => {
  /** The channels of this Machine over the test's store, proxy and Projects. */
  function channels(): (channel: string, input: unknown) => Promise<unknown> {
    for (const project of projects) {
      const settings = { ...defaultProjectSettings('plugin'), integrations: readEntries(project.id) }
      writeFileSync(settingsPath(dataDir(project.id)), `${JSON.stringify(settings)}\n`)
    }
    const module = integrationsHandlers({ store: () => store, projects: { list: () => projects, dataDir }, proxy: () => proxy, closeConnections: async () => undefined })
    return async (channel, input) => {
      const handler = module.find((entry) => entry.channel.name === channel)
      if (handler === undefined) throw new Error(`no handler ${channel}`)
      return handler.handle(handler.channel.input.parse(input), { event: {} as never })
    }
  }
  const readEntries = (projectId: string) =>
    projectId === projects[0]!.id
      ? [
          { id: ids.jira, enabled: true, tools: 'all' as const, autopilot: false },
          { id: ids.linear, enabled: true, tools: 'all' as const, autopilot: false },
          { id: ids.oauth, enabled: true, tools: 'all' as const, autopilot: false },
        ]
      : [{ id: ids.jira, enabled: false, tools: 'all' as const, autopilot: false }]
  const failingIn = (projectId: string): string[] => failing().filter((row) => row.project?.id === projectId).map((row) => row.subject?.id ?? '')

  it('off in alpha takes alpha`s row away; on in beta gives beta one', async () => {
    const call = channels()
    const client = await session(ids.jira, 'jira-client-a')
    stub.revoke(TOKEN_A)
    await client.callTool({ name: 'whoami', arguments: {} }).catch(() => undefined)
    expect(failingIn(projects[0]!.id)).toEqual([ids.jira])
    expect(failingIn(projects[1]!.id)).toEqual([])

    await call('integrations.setEnabled', { projectId: projects[0]!.id, id: ids.jira, enabled: false })
    expect(failingIn(projects[0]!.id)).toEqual([])
    await call('integrations.setEnabled', { projectId: projects[1]!.id, id: ids.jira, enabled: true })
    expect(failingIn(projects[1]!.id)).toEqual([ids.jira])
  })

  it('«On in: all» gives a row to a Project with no entry of it, at once (worfy-mcp-accounts ticket 01)', async () => {
    const call = channels()
    const client = await session(ids.linear, 'linear')
    stub.revoke(TOKEN_L)
    await client.callTool({ name: 'whoami', arguments: {} }).catch(() => undefined)
    // beta has no entry of Linear.
    expect(failingIn(projects[1]!.id)).toEqual([])
    await call('integrations.setOnIn', { id: ids.linear, onIn: 'all' })
    expect(failingIn(projects[1]!.id)).toEqual([ids.linear])
  })

  it('a Remove whose sign-out fails still leaves no row of the Integration', async () => {
    channels()
    const client = await session(ids.jira, 'jira-client-a')
    stub.revoke(TOKEN_A)
    await client.callTool({ name: 'whoami', arguments: {} }).catch(() => undefined)
    expect(failingIn(projects[0]!.id)).toEqual([ids.jira])
    // The OAuth sign-out fails as a partition that cannot be cleared would (oauth.ts, clearPartition).
    const module = integrationsHandlers({
      store: () => store,
      projects: { list: () => projects, dataDir },
      proxy: () => proxy,
      closeConnections: async () => undefined,
      oauth: () => ({ signIn: notHere, signingIn: () => null, follow: notHere, openAgain: notHere, cancel: notHere, signOut: () => Promise.reject(new Error('the partition could not be cleared')) }),
    })
    const oauthJira = store.add({ service: 'custom', label: 'Jira OAuth', auth: 'oauth', transport: { kind: 'http', url: stub.url } }).id
    writeProjectIntegrations(dataDir(projects[0]!.id), [...readEntries(projects[0]!.id), { id: oauthJira, enabled: true, tools: 'all', autopilot: false }])
    const oauthClient = await session(oauthJira, 'jira-oauth')
    await oauthClient.callTool({ name: 'whoami', arguments: {} }).catch(() => undefined)
    expect(failingIn(projects[0]!.id)).toContain(oauthJira)
    const remove = module.find((entry) => entry.channel.name === 'integrations.remove')!
    await remove.handle(remove.channel.input.parse({ projectId: projects[0]!.id, id: oauthJira, confirmed: true }), { event: {} as never })
    expect(store.get(oauthJira)).toBeUndefined()
    expect(failingIn(projects[0]!.id)).not.toContain(oauthJira)
  })
})

