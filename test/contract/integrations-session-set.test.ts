// Which Integrations a Session of a Project gets under its Vendor account (worfy-mcp-accounts ticket 01; spec, test
// decisions, Seam 1; owner's decision 2; advisor's decisions 1–3). One table of cases: «Accounts» All or a
// list (per Vendor), «On in» `projects` or `all`, the Project's entry there, absent or turned off, the Project's account
// in the list or not, a Session a person is at or Autopilot, Claude or Codex. Each case is checked by the set of servers
// the agent is handed: for Claude the `mcpServers` the fake Agent SDK's query() gets from sdkQueryFactory, for Codex the
// `mcp_servers.<name>` keys of the thread/start config the fake app-server would get from codexMcpSessions (as
// test/contract/integrations-autopilot.test.ts reads them). The Project names a Vendor account for Claude and none for
// Codex, which so runs under its first account. No service is asked: a Session's server lists its tools only when the
// agent asks. No real Claude Code, Codex, Electron or service.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import type { QueryRequest } from '../../src/main/agent/session'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import type { CanvasBinding, CanvasSession } from '../../src/main/mcp/canvas-server'
import { startMcpHttpEndpoint, type McpHttpEndpoint } from '../../src/main/mcp/http-server'
import { writeProjectIntegrations, writeProjectVendorAccounts } from '../../src/main/projects/settings'
import { codexIntegrations, codexMcpSessions } from '../../src/main/vendors/codex/mcp'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { CANVAS_SERVER_NAME } from '../../src/shared/canvas/tools'
import type { IntegrationAccounts, IntegrationOnIn, ProjectIntegration } from '../../src/shared/integrations/types'
import { firstVendorAccountId } from '../../src/shared/vendors/account'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { AGENT_SCRIPTS } from './autopilot-faults-setup'

const mocks = vi.hoisted(() => ({ agentEnv: vi.fn() }))

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: () => {
    throw new Error('the Agent SDK module was imported: sdkQueryFactory must take query() from loadSdk')
  },
}))
vi.mock('../../src/main/agent/env', () => ({ agentEnv: mocks.agentEnv }))

const { projectIntegrationsResolver, sdkQueryFactory } = await import('../../src/main/vendors/claude/query')

/** The Claude account the Project names («Work»), another one of the Machine («Personal»). */
const WORK = 'work-0000a1b2'
const PERSONAL = 'personal-0000c3d4'
/** Codex: the Project names none, so its Sessions run under the first account. */
const CODEX_FIRST = firstVendorAccountId('codex')
const CODEX_OTHER = 'codex-other-0000e5f6'

let scratch: string
let cwd: string
let projectData: string
let store: IntegrationStore
let proxy: IntegrationProxy
let endpoint: McpHttpEndpoint

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-session-set-')))
  cwd = join(scratch, 'repo')
  projectData = join(scratch, 'project-data')
  mkdirSync(cwd)
  mkdirSync(projectData)
  mocks.agentEnv.mockReset().mockResolvedValue({ env: { HOME: join(scratch, 'home'), PATH: '/usr/bin:/bin' }, from: 'login-shell' })
  store = new IntegrationStore(join(scratch, 'integrations'))
  proxy = new IntegrationProxy({ store })
  endpoint = await startMcpHttpEndpoint()
  writeProjectVendorAccounts(projectData, { claude: WORK })
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await endpoint.close()
  await proxy.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** The servers of the Integrations a Claude Session of the Project is handed: `mcpServers` of query() but worfy-canvas. */
async function claudeServers(unattended: boolean): Promise<string[]> {
  const request: QueryRequest = {
    prompt: (async function* () {})(),
    cwd,
    resume: undefined,
    stderr: () => undefined,
    settings: DEFAULT_SETTINGS,
    canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'not in this test' }),
    unattended,
  }
  const handle = await fakeQueryFactory({ scriptsDir: AGENT_SCRIPTS, script: 'turn' })(request)
  let servers: Record<string, unknown> | undefined
  const sdk = {
    query: ({ options }: { options: { mcpServers?: Record<string, unknown> } }) => {
      servers = options.mcpServers ?? {}
      return handle
    },
  }
  const attached: CanvasSession = {
    attachment: { server: { type: 'sdk', name: CANVAS_SERVER_NAME } as never, cardsDir: join(scratch, 'cards'), instructions: 'canvas' },
    observe: (query) => query,
  }
  await sdkQueryFactory(
    () => Promise.resolve(attached),
    () => Promise.resolve([CANVAS_SERVER_NAME]),
    {
      loadSdk: () => Promise.resolve(sdk),
      autoCompactWindow: () => null,
      browser: () => Promise.resolve(null),
      skills: () => Promise.resolve(null),
      privateSkills: () => Promise.resolve(null),
      integrations: projectIntegrationsResolver({ dataDirOf: () => projectData, store, proxy, taken: () => [] }),
    },
  )(request)
  handle.close?.()
  if (servers === undefined) throw new Error('query() was not called')
  return Object.keys(servers).filter((name) => name !== CANVAS_SERVER_NAME)
}

/** The canvas binding of the Project: worfy-canvas with no tools, enough to stand beside the Integrations. */
const canvas = (): CanvasBinding => ({
  server: { name: CANVAS_SERVER_NAME, version: '1.0.0', tools: [] },
  cardsDir: join(scratch, 'cards'),
  instructions: 'The Cards folder.',
  setSessionId: () => undefined,
  wrote: () => undefined,
})

/** The servers of the Integrations a Codex Session of the Project is handed: the `mcp_servers.<name>` keys of thread/start but worfy-canvas. */
async function codexServers(unattended: boolean): Promise<string[]> {
  const mcp = codexMcpSessions({
    canvas: () => Promise.resolve(canvas()),
    browser: () => Promise.resolve(null),
    allowlist: () => Promise.resolve([CANVAS_SERVER_NAME]),
    endpoint: () => Promise.resolve(endpoint),
    integrations: codexIntegrations({ dataDirOf: () => projectData, store, proxy, taken: () => [] }),
    userServers: () => Promise.resolve([]),
  })
  const session = await mcp({ cwd, resume: undefined, unattended })
  session?.close()
  return Object.keys(session?.config ?? {})
    .map((key) => key.replace(/^mcp_servers\./u, ''))
    .filter((name) => name !== CANVAS_SERVER_NAME)
}

const serversOf = (vendor: VendorId, unattended: boolean): Promise<string[]> => (vendor === 'claude' ? claudeServers(unattended) : codexServers(unattended))

/** The Project's entry of a case: absent, or with `enabled` and `autopilot` as named. */
type Entry = 'none' | { enabled: boolean; autopilot: boolean }

interface Case {
  what: string
  accounts?: Partial<Record<VendorId, IntegrationAccounts>>
  onIn?: IntegrationOnIn
  entry: Entry
  unattended: boolean
  /** Whether the Session gets the Integration, by Vendor. */
  gets: Record<VendorId, boolean>
}

const ON = { enabled: true, autopilot: false }
const ON_AUTOPILOT = { enabled: true, autopilot: true }
const OFF = { enabled: false, autopilot: true }
const both = (gets: boolean): Record<VendorId, boolean> => ({ claude: gets, codex: gets })

const CASES: Case[] = [
  // «On in: projects» — as before the ticket: the Project's own entry decides.
  { what: 'On in projects, entry on', entry: ON, unattended: false, gets: both(true) },
  { what: 'On in projects, no entry', entry: 'none', unattended: false, gets: both(false) },
  { what: 'On in projects, entry off', entry: OFF, unattended: false, gets: both(false) },
  // «On in: all» — on in a Project without an entry; an entry turned off is «Off here».
  { what: 'On in all, no entry', onIn: 'all', entry: 'none', unattended: false, gets: both(true) },
  { what: 'On in all, entry off (Off here)', onIn: 'all', entry: OFF, unattended: false, gets: both(false) },
  { what: 'On in all, entry on', onIn: 'all', entry: ON, unattended: false, gets: both(true) },
  // Autopilot: only «Available to Autopilot» of the Project; «On in: all» never sets it.
  { what: 'Autopilot, On in all, no entry', onIn: 'all', entry: 'none', unattended: true, gets: both(false) },
  { what: 'Autopilot, On in all, entry with Autopilot', onIn: 'all', entry: ON_AUTOPILOT, unattended: true, gets: both(true) },
  { what: 'Autopilot, On in projects, entry with Autopilot', entry: ON_AUTOPILOT, unattended: true, gets: both(true) },
  { what: 'Autopilot, On in projects, entry without Autopilot', entry: ON, unattended: true, gets: both(false) },
  // «Accounts»: stronger than «On in» and than the Project's entry.
  { what: 'Accounts list with the Project`s account', accounts: { claude: [WORK, PERSONAL], codex: [CODEX_FIRST] }, entry: ON, unattended: false, gets: both(true) },
  { what: 'Accounts list without the Project`s account, entry on', accounts: { claude: [PERSONAL], codex: [CODEX_OTHER] }, entry: ON, unattended: false, gets: both(false) },
  { what: 'Accounts list without the Project`s account, On in all', accounts: { claude: [PERSONAL], codex: [CODEX_OTHER] }, onIn: 'all', entry: 'none', unattended: false, gets: both(false) },
  { what: 'Accounts list without the Project`s account, Autopilot', accounts: { claude: [PERSONAL], codex: [CODEX_OTHER] }, entry: ON_AUTOPILOT, unattended: true, gets: both(false) },
  { what: 'Accounts empty list', accounts: { claude: [], codex: [] }, onIn: 'all', entry: 'none', unattended: false, gets: both(false) },
  // One line per Vendor: a list for one Vendor leaves the other one All.
  { what: 'Accounts of Codex only, without its account', accounts: { codex: [CODEX_OTHER] }, entry: ON, unattended: false, gets: { claude: true, codex: false } },
  { what: 'Accounts of Claude only, without its account', accounts: { claude: [PERSONAL] }, onIn: 'all', entry: 'none', unattended: false, gets: { claude: false, codex: true } },
]

/** The Machine's Integration of a case, «Jira — client A», set as the case says, with the Project's entry. */
function arrange(row: Case): void {
  const id = store.add({ service: 'custom', label: 'Jira — client A', auth: 'bearer', transport: { kind: 'http', url: 'https://mcp.example.com/mcp' } }).id
  if (row.onIn !== undefined) store.setOnIn(id, row.onIn)
  for (const [vendor, accounts] of Object.entries(row.accounts ?? {}) as [VendorId, IntegrationAccounts][]) store.setAccounts(id, vendor, accounts)
  const entries: ProjectIntegration[] = row.entry === 'none' ? [] : [{ id, tools: 'all', ...row.entry }]
  writeProjectIntegrations(projectData, entries)
}

describe('the Integrations a Session gets (Seam 1)', () => {
  for (const vendor of ['claude', 'codex'] as const) {
    describe(vendor, () => {
      for (const row of CASES) {
        it(`${row.what}${row.unattended ? ' (unattended)' : ''}: ${row.gets[vendor] ? 'gets it' : 'does not'}`, async () => {
          arrange(row)
          expect(await serversOf(vendor, row.unattended)).toEqual(row.gets[vendor] ? ['jira-client-a'] : [])
        })
      }
    })
  }

  it('an Integration «On in: all» stands after the Project`s own ones, in the Machine`s order', async () => {
    // Added first on the Machine, yet after the Project's own entry.
    const everywhere = store.add({ service: 'custom', label: 'Notion', auth: 'bearer', transport: { kind: 'http', url: 'https://mcp.example.com/notion' } }).id
    const own = store.add({ service: 'custom', label: 'Linear', auth: 'bearer', transport: { kind: 'http', url: 'https://mcp.example.com/linear' } }).id
    store.setOnIn(everywhere, 'all')
    writeProjectIntegrations(projectData, [{ id: own, enabled: true, tools: 'all', autopilot: false }])
    expect(await claudeServers(false)).toEqual(['linear', 'notion'])
    expect(await codexServers(false)).toEqual(['linear', 'notion'])
  })
})
