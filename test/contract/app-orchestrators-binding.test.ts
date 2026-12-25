// What the Orchestrator's Node is bound to when another conversation begins on it (worfy-polish ticket 423), over the
// app's wiring (src/main/agent/app-orchestrators.ts): its Orchestrators, Layout and Bindings over a data folder of the
// test. Only the Session registry stands in, on Claude Code's fake agent, for a Session of either Vendor. `/clear` goes on
// in the same Session, so the manual Binding goes along with the Node; a Session started anew — "New Orchestrator
// Session", the next Wave of Autopilot, another Vendor or account of the Project — begins without one. The same rule on a
// Session Node: node-sessions.test.ts.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS, type QueryRequest } from '../../src/main/agent/session'
import { projectDirName } from '../../src/main/claude-home/registry'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/harness/bundled', () => ({ bundledHarnessDir: () => join(import.meta.dirname, '..', '..', 'harness'), bundledHarnessVersion: () => undefined }))

/** The registry the app's Orchestrators run their Sessions in, made by each test. */
const stand = vi.hoisted(() => ({ registry: null as unknown }))
vi.mock('../../src/main/agent/app-registry', async (original) => ({ ...(await original<object>()), sharedRegistry: () => stand.registry }))

const PROJECT = 'demo-00000423'
const SAVED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WORK_ID = 'work0123456789ab'
const ticket = (num: number) => ({ kind: 'ticket' as const, epic: 'demo', num })
const of = (sessionId: string) => ({ sessionId, agentId: null })

let scratch: string
let repo: string
let data: string
/** The fake agent's script of the next processes. */
let script: string
/** What each start of a Session asked the fake agent for, in order. */
let requests: QueryRequest[]

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-app-orchestrators-binding-')))
  repo = join(scratch, 'repo')
  data = join(scratch, 'data')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  const accounts = [
    { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: null, addedAt: null },
    { id: WORK_ID, vendor: 'claude', label: 'Work', folder: join(scratch, 'claude-work'), signIn: { email: 'work@example.com', organization: 'Example Org' }, addedAt: '2026-12-09T08:00:00.000Z' },
  ]
  writeFileSync(join(data, 'vendor-accounts.json'), JSON.stringify({ version: 1, accounts }))
  // A transcript of the saved session, so that a start resumes it.
  const home = join(scratch, 'claude-home')
  const dir = join(home, 'projects', projectDirName(repo))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${SAVED}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo, sessionId: SAVED, isSidechain: false, message: { role: 'user', content: 'hello' } })}\n`)
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  writeSettings({})
  script = 'clear-twice'
  requests = []
  const fake = (request: QueryRequest) => fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script })(request)
  const claude = claudeSessions((request) => (requests.push(request), fake(request)), { model: () => null, effort: () => null })
  stand.registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
})

afterEach(async () => {
  ;(stand.registry as SessionRegistry).closeAll()
  await saveLayoutNow()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

function writeSettings(settings: Record<string, unknown>): void {
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES, ...settings }))
}

/** One run of worfy: the app's modules loaded again over the data folder. */
async function app() {
  vi.resetModules()
  const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
  const { bindingStore } = await import('../../src/main/layout/bindings')
  const { layoutStore } = await import('../../src/main/layout/store')
  const orchestrators = sharedOrchestrators()
  const node = () => layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')
  const conversation = () => node()?.data.sessionId as string | undefined
  const idle = () => vi.waitFor(() => expect(orchestrators.view(node()!.id)?.state).toBe('idle'), { timeout: ms(2000) })
  return {
    orchestrators,
    layoutStore,
    bindings: bindingStore(),
    stored: () => bindingStore().get(PROJECT).bindings,
    save: (record: Record<string, unknown>) => layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: record } }),
    conversation,
    idle,
    /** Sends `text` and answers the conversation the Node names after its turn, another one than before. */
    async next(text: string): Promise<string> {
      const before = conversation()
      await idle()
      orchestrators.liveSession(PROJECT)!.send(text)
      await vi.waitFor(() => expect(conversation() ?? before).not.toBe(before), { timeout: ms(2000) })
      await idle()
      return conversation()!
    },
  }
}
type App = Awaited<ReturnType<typeof app>>

/** An Orchestrator after its first turn: its conversation has an id. */
async function begun(): Promise<{ h: App; first: string }> {
  const h = await app()
  await h.orchestrators.open(PROJECT)
  return { h, first: await h.next('hello') }
}

describe('/clear in the Orchestrator', () => {
  it('the manual Binding goes to the new conversation before the Node names it; the launch one and a Subagent’s stay', async () => {
    const { h, first } = await begun()
    h.bindings.setLaunch(PROJECT, of(first), ticket(4))
    h.bindings.set(PROJECT, of(first), ticket(5))
    h.bindings.set(PROJECT, { sessionId: first, agentId: 'a1' }, ticket(6))
    const before = h.stored()
    const seen: number[] = []
    h.layoutStore().onChange(() => {
      if (h.conversation() === 'cleared-1') seen.push(h.stored().length)
    })
    expect(await h.next('/clear')).toBe('cleared-1')
    expect(h.stored()).toEqual([...before, { ...of('cleared-1'), target: ticket(5) }])
    expect(new Set(seen)).toEqual(new Set([4]))
  })

  it('a second /clear carries what the Node is bound to by then', async () => {
    const { h, first } = await begun()
    h.bindings.set(PROJECT, of(first), ticket(5))
    await h.next('/clear')
    h.bindings.set(PROJECT, of('cleared-1'), ticket(8))
    expect(await h.next('/clear')).toBe('cleared-2')
    expect(h.stored()).toEqual([
      { ...of(first), target: ticket(5) },
      { ...of('cleared-1'), target: ticket(8) },
      { ...of('cleared-2'), target: ticket(8) },
    ])
  })

  it('"Remove binding" after /clear is not undone by the next /clear', async () => {
    const { h, first } = await begun()
    h.bindings.set(PROJECT, of(first), ticket(5))
    await h.next('/clear')
    expect(h.stored()).toContainEqual({ ...of('cleared-1'), target: ticket(5) })
    h.bindings.remove(PROJECT, of('cleared-1'))
    expect(await h.next('/clear')).toBe('cleared-2')
    expect(h.stored()).toEqual([{ ...of(first), target: ticket(5) }])
  })

  it('as the first message after a restart of worfy; the next start finds the Binding on the disk', async () => {
    script = 'clear-first'
    const h = await app()
    h.save({ sessionId: SAVED })
    h.bindings.set(PROJECT, of(SAVED), ticket(5))
    await h.orchestrators.open(PROJECT)
    expect(requests.map((request) => request.resume)).toEqual([SAVED])
    expect(await h.next('/clear')).toBe('cleared-1')
    h.layoutStore().flushAll()
    const later = await app()
    expect(later.conversation()).toBe('cleared-1')
    expect(later.stored()).toEqual([
      { ...of(SAVED), target: ticket(5) },
      { ...of('cleared-1'), target: ticket(5) },
    ])
  })

  it('a Binding that cannot be written leaves the Session working, and the log says so without the Epic', async () => {
    const { h, first } = await begun()
    h.bindings.set(PROJECT, of(first), { kind: 'epic', epic: 'secret-epic' })
    const file = h.bindings.file(PROJECT)
    // A folder with a file in it where bindings.json should be: the rename over it fails on every system.
    rmSync(file)
    mkdirSync(file)
    writeFileSync(join(file, 'in-the-way'), '')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await h.next('/clear')).toBe('cleared-1')
    const said = warn.mock.calls.filter(([message]) => String(message).includes('could not keep the manual Binding'))
    warn.mockRestore()
    expect(said).toHaveLength(1)
    expect(said[0]!.map(String).join(' ')).not.toContain('secret-epic')
  })
})

describe('a Session of the Orchestrator started anew is not bound by the one before', () => {
  it('New Orchestrator Session; /clear in it carries the Binding made there', async () => {
    const { h, first } = await begun()
    h.bindings.set(PROJECT, of(first), ticket(5))
    await h.orchestrators.newConversation(PROJECT)
    const anew = await h.next('hello')
    expect(anew).not.toBe(first)
    expect(h.stored()).toEqual([{ ...of(first), target: ticket(5) }])
    h.bindings.set(PROJECT, of(anew), ticket(8))
    await h.next('/clear')
    expect(h.stored()).toContainEqual({ ...of('cleared-1'), target: ticket(8) })
  })

  it('the Session of Autopilot’s next Wave', async () => {
    const { h, first } = await begun()
    h.bindings.set(PROJECT, of(first), ticket(5))
    await h.orchestrators.setUnattended(PROJECT, true)
    await h.idle()
    expect(await h.orchestrators.newUnattendedSession(PROJECT)).not.toBeNull()
    expect(requests.map((request) => request.resume)).toEqual([undefined, first, undefined])
    // The Node still names the conversation of the last Wave until the new one's first init.
    expect(h.conversation()).toBe(first)
    expect(await h.next('hello')).not.toBe(first)
    expect(h.stored()).toEqual([{ ...of(first), target: ticket(5) }])
  })

  it.each([
    ['Vendor', { defaultVendor: 'codex' }],
    ['account', { vendorAccounts: { claude: WORK_ID } }],
  ])('the Session on another %s of the Project, at New Orchestrator Session and after a restart', async (_what, settings) => {
    const { h, first } = await begun()
    h.bindings.set(PROJECT, of(first), ticket(5))
    writeSettings(settings)
    await h.orchestrators.newConversation(PROJECT)
    const anew = await h.next('hello')
    expect(h.stored()).toEqual([{ ...of(first), target: ticket(5) }])
    h.bindings.set(PROJECT, of(anew), ticket(8))
    h.layoutStore().flushAll()
    ;(stand.registry as SessionRegistry).closeAll()

    writeSettings({})
    const later = await app()
    await later.orchestrators.open(PROJECT)
    expect(requests.at(-1)?.resume).toBeUndefined()
    await later.next('hello')
    expect(later.stored()).toEqual([
      { ...of(first), target: ticket(5) },
      { ...of(anew), target: ticket(8) },
    ])
  })
})
