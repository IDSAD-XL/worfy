// The Browser MCP server `worfy-browser` (src/main/mcp/browser-server.ts, worfy-browser ticket 04)
// through its in-process instance, the way Claude Code talks to it: JSON-RPC over a transport, so
// the server's own schema check runs too (like test/contract/canvas-tools.test.ts). New Browsers go
// through the app's LayoutStore; the page of a Browser is a fake guest whose debugger answers the
// CDP commands the page sends (src/main/browser/cdp.ts) and plays the events a test asks for: a
// paused request of a navigation the origin wall must stop, a click of the user.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueryRequest } from '../../src/main/agent/session'
import type { CdpContents, CdpDebugger, CdpInputEvent } from '../../src/main/browser/cdp'
import type { LiveBrowsers } from '../../src/main/browser/live'
import type { LayoutStore } from '../../src/main/layout/store'
import { HealthReports } from '../../src/main/first-run/health-reports'
import type { BrowserContext, BrowserResolver, BrowserSignIns, BrowserToolResult } from '../../src/main/mcp/browser-server'
import type { CanvasWorkflow } from '../../src/main/mcp/canvas-server'
import type { ClaudeMcpServer } from '../../src/main/vendors/claude/mcp'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import type { BrowserProfile } from '../../src/shared/browser/profiles'
import { checkState, type Check } from '../../src/shared/ipc/first-run'
import { AUTOPILOT_ONLY, BROWSER_LOG_LIMIT, BROWSER_SERVER_NAME, BROWSER_SNAPSHOT_MAX, BROWSER_TOOL_NAMES, PASSWORD_REFUSED, SIGN_IN_EXPIRED, TAKEN_OVER } from '../../src/shared/browser/tools'
import { CANVAS_SERVER_NAME } from '../../src/shared/canvas/tools'
import type { LayoutNode } from '../../src/shared/layout/types'
import { removeTestTree, saveLayoutNow } from '../remove'

const PROJECT = 'demo-0a1b2c3d'
const SESSION = 'sess-a'
const SITE = 'http://127.0.0.1:4100'
const ELSEWHERE = 'http://127.0.0.1:4200'

const mocks = vi.hoisted(() => ({ query: vi.fn(), agentEnv: vi.fn() }))

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() },
}))
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({ ...(await importOriginal<object>()), query: mocks.query }))
vi.mock('../../src/main/agent/env', () => ({ agentEnv: mocks.agentEnv }))

/** What the fake element under a selector or ref is. */
interface FakeElement {
  password?: boolean
  focusable?: boolean
  /** Where a click on it sends the main frame: a paused request of that address. */
  navigatesTo?: string
  /** Where typing into it with submit sends the main frame, as a form's submission. */
  submitsTo?: string
  /** It hosts a closed shadow root, which only CDP sees. */
  closedShadow?: boolean
  /** What browser_type put into it, and whether it pressed Enter after. */
  typed?: { text: string; submit: boolean }[]
}

type Listener = (...args: unknown[]) => void

/** A guest page whose debugger answers like Chromium's, far enough for the tools. */
class FakePage implements CdpContents {
  private static next = 1
  readonly id = FakePage.next++
  readonly sent: { method: string; params: Record<string, unknown> }[] = []
  readonly elements = new Map<string, FakeElement>()
  url = 'about:blank'
  destroyed = false
  private attached = false
  private readonly on_ = new Map<string, Set<Listener>>()
  private paused = 0
  /** A redirect of the next navigation to this address, through a paused request. */
  redirectTo: string | null = null
  /** The debugger cannot attach, as when the page's DevTools are open. */
  attachFails = false
  /** The HTTP status the site answers each address with, as a document of the main frame; 200 for any other. */
  readonly statusOf = new Map<string, number>()
  /**
   * The site does not answer: a navigation fails as Chromium reports it. `error page` — the failed
   * address is then the page's own, as Chromium's error page has it; `blank` — the page stays as it was.
   * `silent` — nothing comes at all: the navigation is still under way, on the address it goes to,
   * until the test ends it (siteAnswers, navigationFails) or the page goes away.
   */
  unreachable: 'error page' | 'blank' | 'silent' | null = null
  /** The navigation of a `silent` site that has not ended: its answer to Page.navigate. */
  private underway: { resolve: (answer: unknown) => void; reject: (error: Error) => void } | null = null
  /** The accessibility tree of the page; a short one of a button and a field by default. */
  tree: unknown[] | null = null

  readonly debugger: CdpDebugger = {
    attach: () => {
      if (this.attachFails) throw new Error('Another debugger is already attached')
      this.attached = true
    },
    isAttached: () => this.attached,
    sendCommand: (method, params) => this.command(method, (params ?? {}) as Record<string, unknown>),
    on: ((event: string, listener: Listener) => this.listen(`debugger:${event}`, listener)) as CdpDebugger['on'],
  }

  isDestroyed(): boolean {
    return this.destroyed
  }
  getURL(): string {
    return this.url
  }
  getTitle(): string {
    return 'Fixture'
  }
  readonly on = ((event: string, listener: Listener) => this.listen(event, listener)) as CdpContents['on']
  readonly once = ((event: string, listener: Listener) => this.listen(event, listener)) as CdpContents['once']
  private listen(event: string, listener: Listener): this {
    const set = this.on_.get(event) ?? new Set()
    set.add(listener)
    this.on_.set(event, set)
    return this
  }
  private fire(event: string, ...args: unknown[]): void {
    for (const listener of this.on_.get(event) ?? []) listener(...args)
  }

  /** A CDP event of the page. */
  emit(method: string, params: Record<string, unknown>): void {
    this.fire('debugger:message', {}, method, params)
  }
  /** The answer to a request of frame `frameId`, as the Network domain reports it. */
  respond(status: number, frameId = 'main', type = 'Document'): void {
    this.emit('Network.responseReceived', { requestId: `answer-${this.id}-${this.sent.length}`, frameId, type, response: { url: this.url, status } })
  }
  /** The debugger is taken away, as when the user opens the page's DevTools. */
  detach(): void {
    this.attached = false
    this.dropUnderway()
    this.fire('debugger:detach')
  }
  /** An input event as Electron's `input-event` reports it. */
  input(type: CdpInputEvent['type']): void {
    this.fire('input-event', {}, { type })
  }
  /** Page.navigate itself fails; Electron fails every command without an answer when the debugger loses its page. */
  dropUnderway(why = 'target closed while handling command'): void {
    this.underway?.reject(new Error(why))
    this.underway = null
  }
  /** The main frame goes to a new document at its address. */
  commit(): void {
    this.emit('Page.frameNavigated', { frame: { id: 'main', loaderId: 'l1', url: this.url } })
  }
  /**
   * The `silent` site answered: Chromium answers Page.navigate, and the new document comes with
   * `commit`. With `loader` false the navigation stayed inside the document, and none comes.
   */
  siteAnswers(loader = true): void {
    this.underway?.resolve({ frameId: 'main', ...(loader ? { loaderId: 'l1' } : {}) })
    this.underway = null
  }
  /** The navigation to the `silent` site failed, or another one took its place. */
  navigationFails(errorText = 'net::ERR_ABORTED'): void {
    this.underway?.resolve({ frameId: 'main', loaderId: 'l1', errorText })
    this.underway = null
  }
  close(): void {
    this.destroyed = true
    this.dropUnderway()
    this.fire('destroyed')
  }
  commands(method: string): Record<string, unknown>[] {
    return this.sent.filter((each) => each.method === method).map((each) => each.params)
  }

  /**
   * A whole-page request of the main frame for `url`, as the Fetch domain pauses it; resolves with how
   * the page answered it. A continued one commits the page unless a redirect follows it (`commits`
   * false); `redirectedFrom` is the paused request whose redirect this is.
   */
  async pauseRequest(url: string, frameId = 'main', { commits = true, redirectedFrom }: { commits?: boolean; redirectedFrom?: string } = {}): Promise<'continued' | 'failed'> {
    this.paused += 1
    const requestId = `paused-${this.paused}`
    const before = this.sent.length
    this.emit('Fetch.requestPaused', { requestId, request: { url, method: 'GET' }, frameId, resourceType: 'Document', ...(redirectedFrom === undefined ? {} : { redirectedRequestId: redirectedFrom }) })
    for (let wait = 0; wait < 100; wait += 1) {
      const answer = this.sent.slice(before).find((each) => each.params.requestId === requestId)
      if (answer?.method === 'Fetch.continueRequest') {
        if (frameId === 'main' && commits) {
          this.url = url
          this.commit()
        }
        return 'continued'
      }
      if (answer?.method === 'Fetch.failRequest') return 'failed'
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error(`the paused request ${url} was never answered`)
  }

  /** Called with every command the page gets, after it is logged. */
  onCommand: ((method: string, params: Record<string, unknown>) => void) | undefined

  private async command(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.sent.push({ method, params })
    this.onCommand?.(method, params)
    const element = (key: string | number): FakeElement | undefined => this.elements.get(String(key))
    switch (method) {
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'main' } } }
      case 'Page.navigate': {
        const target = String(params.url)
        if (this.unreachable !== null) {
          if (this.unreachable !== 'blank') this.url = target
          if (this.unreachable === 'silent') {
            // A new navigation takes the place of the one under way, which then fails.
            this.navigationFails()
            return new Promise((resolve, reject) => {
              if (this.destroyed) reject(new Error('target closed while handling command'))
              else this.underway = { resolve, reject }
            })
          }
          return { frameId: 'main', loaderId: 'l1', errorText: 'net::ERR_CONNECTION_REFUSED' }
        }
        this.emit('Page.frameStartedLoading', { frameId: 'main' })
        // Chromium commits the page only after the last hop of a redirect: a refused hop leaves the old page.
        const hop = this.redirectTo
        this.redirectTo = null
        const first = await this.pauseRequest(target, 'main', { commits: hop === null })
        let errorText: string | undefined = first === 'failed' ? 'net::ERR_ABORTED' : undefined
        if (first === 'continued' && hop !== null && (await this.pauseRequest(hop, 'main', { redirectedFrom: `paused-${this.paused}` })) === 'failed') errorText = 'net::ERR_ABORTED'
        // The document that loaded answers, as Chromium reports it once the Network domain is on.
        if (errorText === undefined) this.respond(this.statusOf.get(this.url) ?? 200)
        this.emit('Page.frameStoppedLoading', { frameId: 'main' })
        return { frameId: 'main', loaderId: 'l1', ...(errorText === undefined ? {} : { errorText }) }
      }
      case 'Runtime.evaluate': {
        const selector = /^document\.querySelector\((.*)\)$/.exec(String(params.expression))?.[1]
        const key = selector === undefined ? '' : (JSON.parse(selector) as string)
        return this.elements.has(key) ? { result: { type: 'object', objectId: `obj:${key}` } } : { result: { type: 'object', subtype: 'null', value: null } }
      }
      case 'DOM.describeNode':
        return { node: { nodeName: 'INPUT', ...(element(String(params.objectId).slice('obj:'.length))?.closedShadow === true ? { shadowRoots: [{ shadowRootType: 'closed' }] } : {}) } }
      case 'DOM.resolveNode':
        if (!this.elements.has(String(params.backendNodeId))) throw new Error('No node with given id found')
        return { object: { type: 'object', objectId: `obj:${String(params.backendNodeId)}` } }
      case 'Runtime.callFunctionOn': {
        const found = element(String(params.objectId).slice('obj:'.length))
        const code = String(params.functionDeclaration)
        if (code.includes('getBoundingClientRect')) return { result: { type: 'object', value: { x: 50, y: 20, w: 100, h: 30 } } }
        if (code.includes('isPassword')) {
          // TYPE_IN_PAGE: the first run answers the field, the second types into it.
          const [text, submit] = (params.arguments as { value?: unknown }[]).map((each) => each.value)
          if (found?.password === true) return { result: { type: 'string', value: 'password' } }
          if (found === undefined || found.focusable === false) return { result: { type: 'string', value: 'none' } }
          if (text === null) return { result: { type: 'object', subtype: 'node', objectId: String(params.objectId) } }
          found.typed = [...(found.typed ?? []), { text: String(text), submit: submit === true }]
          if (submit === true && found.submitsTo !== undefined) {
            const target = found.submitsTo
            this.emit('Page.frameStartedLoading', { frameId: 'main' })
            void this.pauseRequest(target).then(() => this.emit('Page.frameStoppedLoading', { frameId: 'main' }))
          }
          return { result: { type: 'string', value: 'typed' } }
        }
        return { result: { type: 'undefined' } }
      }
      case 'Input.dispatchMouseEvent':
        // Chromium reports the Session's own input through the same path as the user's.
        if (params.type === 'mousePressed') this.input('mouseDown')
        if (params.type === 'mouseReleased') {
          const target = [...this.elements.values()].find((each) => each.navigatesTo !== undefined)?.navigatesTo
          if (target !== undefined) {
            this.emit('Page.frameStartedLoading', { frameId: 'main' })
            if (this.unreachable === 'silent') void this.pauseRequest(target, 'main', { commits: false })
            else void this.pauseRequest(target).then(() => this.emit('Page.frameStoppedLoading', { frameId: 'main' }))
          }
        }
        return {}
      case 'Input.dispatchKeyEvent':
        if (params.type === 'keyDown') this.input('keyDown')
        return {}
      case 'Page.captureScreenshot':
        return { data: 'iVBORw0KGgo=' }
      case 'Accessibility.getFullAXTree':
        if (this.tree !== null) return { nodes: this.tree }
        return {
          nodes: [
            { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Fixture' }, childIds: ['2', '3'] },
            { nodeId: '2', parentId: '1', role: { value: 'button' }, name: { value: 'Save' }, backendDOMNodeId: 12, childIds: ['4'] },
            { nodeId: '4', parentId: '2', role: { value: 'StaticText' }, name: { value: 'Save' } },
            { nodeId: '3', parentId: '1', role: { value: 'textbox' }, name: { value: 'Email' }, value: { value: 'a@b.c' }, backendDOMNodeId: 13 },
          ],
        }
      default:
        return {}
    }
  }
}

let scratch: string
let store: LayoutStore
let live: LiveBrowsers
let server: typeof import('../../src/main/mcp/browser-server')
let profiles: BrowserProfile[]
let changes: [string, string | null][]
/** Each start and end of a Session's click: the Browser, the phase, and how many mouse events the page had got by then. */
let presses: [string, string, number][]
/** The Browser profiles cannot be read: the origin check of the page throws. */
let profilesBroken: boolean
/** The pages the "window" draws, by Browser Node id: each new Browser Node gets one at once. */
let pages: Map<string, FakePage>
/** Where the first navigation of the next page drawn is redirected; null — nowhere. */
let redirectNew: string | null
/** How the site fails to answer the pages drawn from now on (FakePage.unreachable). */
let unreachableNew: FakePage['unreachable']
/** Called with every page drawn from now on, before the call that waits for it goes on. */
let onDrawn: ((page: FakePage, id: string) => void) | null
/** The Epics and Tickets of the Project, as the workflow reads them. */
let workflow: CanvasWorkflow
/** The Epic of the Project's Autopilot run; null — none runs. */
let runningEpic: string | null

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-browser-tools-')))
  const dataDir = join(scratch, 'data')
  mkdirSync(join(scratch, 'repo'))
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: join(scratch, 'repo') }], activeId: PROJECT }))
  vi.resetModules()
  process.env.WORFY_DATA_DIR = dataDir
  store = (await import('../../src/main/layout/store')).layoutStore()
  const { LiveBrowsers } = await import('../../src/main/browser/live')
  profiles = [
    { id: 'admin-aaaaaa', name: 'admin', origins: [SITE], autopilot: false },
    { id: 'none-bbbbbb', name: 'nobody', origins: [], autopilot: false },
  ]
  changes = []
  presses = []
  profilesBroken = false
  pages = new Map()
  redirectNew = null
  unreachableNew = null
  onDrawn = null
  runningEpic = 'demo'
  workflow = {
    epics: [{ epic: 'demo' }, { epic: 'other' }],
    tickets: [
      { epic: 'demo', num: 1 },
      { epic: 'other', num: 3 },
    ],
    error: null,
  } as unknown as CanvasWorkflow
  live = new LiveBrowsers({
    profileOf: (projectId, nodeId) => {
      if (profilesBroken) throw new Error('browser-profiles.json: unexpected end of input')
      const id = store.get(projectId).layout.nodes.find((node) => node.id === nodeId)?.data.profile
      const profile = profiles.find((each) => each.id === id)
      return profile === undefined ? null : { name: profile.name, origins: profile.origins }
    },
    changed: (_projectId, nodeId, mode) => changes.push([nodeId, mode]),
    pressing: (_projectId, nodeId, phase) => presses.push([nodeId, phase, pages.get(nodeId)?.commands('Input.dispatchMouseEvent').length ?? -1]),
  })
  // A window shows the Project's Canvas, as the Browser layer tells main (worfy-browser ticket 05):
  // without one a Session's call wakes no Browser.
  await live.screen(1, { projectId: PROJECT, visible: [], zoom: 1 })
  server = await import('../../src/main/mcp/browser-server')
  mocks.query.mockReset().mockImplementation(() => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true, value: undefined }) }) }))
  mocks.agentEnv.mockReset().mockResolvedValue({ env: { HOME: '/Users/someone', PATH: '/usr/bin' }, from: 'login-shell' })
})

afterEach(async () => {
  live.stop()
  await saveLayoutNow()
  delete process.env.WORFY_DATA_DIR
  removeTestTree(scratch)
})

/** The window draws every Browser Node: a page for it, told to main as the Browser layer does. */
function drawBrowsers(): void {
  for (const node of store.get(PROJECT).layout.nodes) {
    if (node.kind !== 'browser' || pages.has(node.id)) continue
    const page = new FakePage()
    page.redirectTo = redirectNew
    page.unreachable = unreachableNew
    pages.set(node.id, page)
    onDrawn?.(page, node.id)
    live.register(PROJECT, node.id, page)
  }
}

const context = (overrides: Partial<BrowserContext> = {}): BrowserContext => ({
  projectId: PROJECT,
  // Each change of the Layout is drawn at once, as an open window draws it.
  layout: {
    get: (projectId) => store.get(projectId),
    apply: (projectId, op) => {
      const state = store.apply(projectId, op)
      queueMicrotask(drawBrowsers)
      return state
    },
  },
  profiles: () => profiles,
  live,
  sessionId: () => SESSION,
  liveWaitMs: 200,
  workflow: () => Promise.resolve(workflow),
  runningEpic: () => Promise.resolve(runningEpic),
  ...overrides,
})

interface Rpc {
  request(method: string, params: unknown): Promise<{ result?: unknown; error?: unknown }>
  call(name: string, args?: Record<string, unknown>): Promise<BrowserToolResult>
}

/** Connects to a server for `ctx` as Claude Code would: initialize, then requests. */
async function connect(ctx: BrowserContext = context()): Promise<Rpc> {
  return connectTo(await server.createBrowserServer(ctx))
}

/** Connects to the server `config` as Claude Code would. */
async function connectTo(config: ClaudeMcpServer): Promise<Rpc> {
  expect(config).toMatchObject({ type: 'sdk', name: BROWSER_SERVER_NAME })
  type Message = { id?: number; result?: unknown; error?: unknown }
  const pending = new Map<number, (message: Message) => void>()
  const transport: { onmessage?: (message: unknown) => void; start(): Promise<void>; close(): Promise<void>; send(message: Message): Promise<void> } = {
    start: () => Promise.resolve(),
    close: () => Promise.resolve(),
    send: (message) => {
      const resolve = message.id === undefined ? undefined : pending.get(message.id)
      if (resolve && message.id !== undefined) {
        pending.delete(message.id)
        resolve(message)
      }
      return Promise.resolve()
    },
  }
  await config.instance.connect(transport as never)
  let next = 0
  const request: Rpc['request'] = (method, params) =>
    new Promise((resolve) => {
      next += 1
      pending.set(next, resolve)
      transport.onmessage?.({ jsonrpc: '2.0', id: next, method, params })
    })
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  transport.onmessage?.({ jsonrpc: '2.0', method: 'notifications/initialized' })
  return {
    request,
    call: async (name, args = {}) => {
      const answer = await request('tools/call', { name, arguments: args })
      if (answer.error !== undefined) return { content: [{ type: 'text', text: JSON.stringify(answer.error) }], isError: true }
      return answer.result as BrowserToolResult
    },
  }
}

const textOf = (result: BrowserToolResult): string => {
  const [first] = result.content
  return first?.type === 'text' ? first.text : ''
}
const json = <T>(result: BrowserToolResult): T => {
  expect(result.isError, textOf(result)).toBeFalsy()
  return JSON.parse(textOf(result)) as T
}
const refused = (result: BrowserToolResult): string => {
  expect(result.isError, textOf(result)).toBe(true)
  return textOf(result)
}
const browserNodes = (): LayoutNode[] => store.get(PROJECT).layout.nodes.filter((node) => node.kind === 'browser')

/** A Session Node at (0, 0), 300 × 120, and a note right of it where a Browser would go first. */
function sessionAndNeighbour(): void {
  store.apply(PROJECT, { op: 'create', node: { id: `session:${SESSION}`, kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId: SESSION } } })
  store.apply(PROJECT, { op: 'create', node: { id: 'note-1', kind: 'note', x: 340, y: 0, w: 640, h: 200, data: { text: 'in the way' } } })
}

/** A Browser opened by the Session under «admin», driven by it; `more` — further arguments of browser_open. */
async function opened(rpc: Rpc, more: Record<string, unknown> = {}): Promise<{ id: string; page: FakePage }> {
  const { id } = json<{ id: string }>(await rpc.call('browser_open', { profile: 'admin-aaaaaa', ...more }))
  const page = pages.get(id)
  if (page === undefined) throw new Error('the Browser was not drawn')
  return { id, page }
}

describe('the tools of worfy-browser', () => {
  it('are listed with their schemas', async () => {
    const rpc = await connect()
    const { result } = await rpc.request('tools/list', {})
    const tools = (result as { tools: { name: string; inputSchema: { required?: string[]; properties: Record<string, unknown> } }[] }).tools
    expect(tools.map((tool) => tool.name).sort()).toEqual([...BROWSER_TOOL_NAMES].sort())
    const schema = (name: string) => tools.find((tool) => tool.name === name)!.inputSchema
    expect(schema('browser_open').required).toEqual(['profile'])
    expect(schema('browser_navigate').required?.sort()).toEqual(['id', 'url'])
    expect(schema('browser_type').required?.sort()).toEqual(['id', 'text'])
    expect(Object.keys(schema('browser_click').properties).sort()).toEqual(['id', 'ref', 'selector'])
    expect(schema('browser_list').properties).toEqual({})
  })

  it('refuse wrong arguments before anything happens', async () => {
    const rpc = await connect()
    expect(refused(await rpc.call('browser_open', { profile: 'Not An Id' }))).toMatch(/profile/i)
    expect(refused(await rpc.call('browser_navigate', { id: 'browser-1' }))).toMatch(/url/i)
    expect(browserNodes()).toEqual([])
  })
})

describe('browser_list', () => {
  it("names the Project's Browser profiles with their origins, and its Browsers", async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-user', kind: 'browser', x: 0, y: 400, w: 640, h: 440, data: { profile: 'admin-aaaaaa', url: `${SITE}/x` } } })
    const listed = json<{ profiles: unknown[]; browsers: unknown[] }>(await (await connect()).call('browser_list'))
    expect(listed.profiles).toEqual([
      { id: 'admin-aaaaaa', name: 'admin', origins: [SITE] },
      { id: 'none-bbbbbb', name: 'nobody', origins: [] },
    ])
    expect(listed.browsers).toEqual([{ id: 'browser-user', profile: 'admin-aaaaaa', url: `${SITE}/x`, openedBy: null, ticket: null, live: false, control: null }])
  })
})

describe('browser_open', () => {
  it('under a Browser profile the Project does not have is refused, naming the ones it has, and makes no Browser', async () => {
    const text = refused(await (await connect()).call('browser_open', { profile: 'gone-cccccc' }))
    expect(text).toContain('gone-cccccc')
    expect(text).toContain('admin-aaaaaa (admin)')
    expect(browserNodes()).toEqual([])
  })

  it('with no profile at all says only the user creates them', async () => {
    profiles = []
    expect(refused(await (await connect()).call('browser_open', { profile: 'admin-aaaaaa' }))).toMatch(/only the user creates them/)
  })

  it('at an address outside the origins is refused before a Browser is made', async () => {
    const text = refused(await (await connect()).call('browser_open', { profile: 'admin-aaaaaa', url: `${ELSEWHERE}/` }))
    expect(text).toContain(ELSEWHERE)
    expect(browserNodes()).toEqual([])
  })

  it("makes a Browser of the profile next to the Session's Node without covering any Node, opened by the Session, and drives it", async () => {
    sessionAndNeighbour()
    const rpc = await connect()
    const answer = json<{ id: string; x: number; y: number; w: number; h: number; url: string }>(await rpc.call('browser_open', { profile: 'admin-aaaaaa', url: `${SITE}/home` }))
    const [node] = browserNodes()
    expect(node).toMatchObject({ id: answer.id, data: { profile: 'admin-aaaaaa', openedBy: SESSION } })
    // Right of the Session's Node, below the note that took the first place.
    expect(node!.x).toBe(340)
    expect(node!.y).toBeGreaterThanOrEqual(200)
    for (const other of store.get(PROJECT).layout.nodes.filter((each) => each.id !== node!.id)) {
      const apart = node!.x >= other.x + other.w || other.x >= node!.x + node!.w || node!.y >= other.y + other.h || other.y >= node!.y + node!.h
      expect(apart, other.id).toBe(true)
    }
    expect(answer.url).toBe(`${SITE}/home`)
    expect(pages.get(answer.id)!.commands('Page.navigate')).toEqual([{ url: `${SITE}/home` }])
    expect(live.control(PROJECT, answer.id)).toEqual({ mode: 'claude', sessionId: SESSION })
    expect(changes).toEqual([[answer.id, 'claude']])
  })

  it('opens it beside the Nodes of the plane while the Session Node is pinned to the screen: its place is pixels of the window (worfy-polish ticket 536)', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'far', kind: 'note', x: 8000, y: 6000, w: 220, h: 120, data: { text: 'far' } } })
    store.apply(PROJECT, { op: 'create', node: { id: 'mine', kind: 'session', x: 8300, y: 6000, w: 420, h: 520, data: { sessionId: SESSION } } })
    store.apply(PROJECT, { op: 'pin', id: 'mine', pinned: true, x: 900, y: 40, w: 420, h: 520 })
    json(await (await connect()).call('browser_open', { profile: 'admin-aaaaaa', url: `${SITE}/home` }))
    expect(browserNodes()[0]).toMatchObject({ x: 8260, y: 6000 })
  })

  it('says so when no window draws the Browser', async () => {
    const ctx = context()
    ctx.layout = { get: (projectId) => store.get(projectId), apply: (projectId, op) => store.apply(projectId, op) }
    expect(refused(await (await connect(ctx)).call('browser_open', { profile: 'admin-aaaaaa', url: `${SITE}/` }))).toMatch(/no live page/)
  })
})

/** The answer of `call`, which waits out the time limit of 20 s on a fake clock. */
async function afterLimit<T>(call: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const answer = call()
    await vi.advanceTimersByTimeAsync(20_500)
    return await answer
  } finally {
    vi.useRealTimers()
  }
}

describe('a browser_open that fails (worfy-polish ticket 345)', () => {
  const open = (rpc: Rpc) => rpc.call('browser_open', { profile: 'admin-aaaaaa', url: `${SITE}/` })
  const liveIds = () => live.lives(PROJECT).filter((life) => life.live).map((life) => life.nodeId)

  it.each(['error page', 'blank'] as const)('three at an address that does not answer (%s) leave no Browser and hold no Live place: the fourth opens once it answers', async (unreachable) => {
    sessionAndNeighbour()
    const rpc = await connect()
    unreachableNew = unreachable
    for (let n = 0; n < 3; n += 1) {
      expect(refused(await open(rpc))).toBe('No Browser was opened. The page could not be opened: net::ERR_CONNECTION_REFUSED. To try again, call browser_open.')
      expect(browserNodes()).toEqual([])
      expect(live.lives(PROJECT)).toEqual([])
      expect(live.controlsOf(PROJECT)).toEqual([])
    }
    unreachableNew = null
    const { id } = json<{ id: string }>(await open(rpc))
    expect(browserNodes().map((node) => node.id)).toEqual([id])
    expect(liveIds()).toEqual([id])
  })

  it.each([undefined, `${SITE}/`])('leaves no Browser when no window drew its page in time, and names none (address: %s)', async (url) => {
    const ctx = context()
    ctx.layout = { get: (projectId) => store.get(projectId), apply: (projectId, op) => store.apply(projectId, op) }
    const rpc = await connect(ctx)
    const args = { profile: 'admin-aaaaaa', ...(url === undefined ? {} : { url }) }
    expect(refused(await rpc.call('browser_open', args))).toBe('No Browser was opened. The new Browser got no live page within 0.2 s. To try again, call browser_open.')
    expect(browserNodes()).toEqual([])
    expect(live.lives(PROJECT)).toEqual([])
    // The window goes while the call waits.
    const answer = rpc.call('browser_open', args)
    setTimeout(() => live.dropScreen(1), 50)
    expect(refused(await answer)).toBe(
      "No Browser was opened. The new Browser has no live page: no window of worfy on this Machine shows this Project's canvas. Ask the user to open it. To try again, call browser_open.",
    )
    expect(browserNodes()).toEqual([])
  })

  it('keeps each Browser whose page is still loading at the time limit, names it and says to look again later: three slow opens hold the three Live places', async () => {
    const rpc = await connect()
    unreachableNew = 'silent'
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      for (let n = 1; n <= 3; n += 1) {
        const answer = open(rpc)
        await vi.advanceTimersByTimeAsync(20_100)
        const text = refused(await answer)
        const node = browserNodes().at(-1)!
        expect(browserNodes()).toHaveLength(n)
        expect(text).toBe(
          `The address did not answer within 20 s, and the page is still loading. Browser ${node.id} stays on the Canvas: look again later with browser_read or browser_screenshot. Use browser_navigate only to go to another address.`,
        )
        expect(live.control(PROJECT, node.id)).toEqual({ mode: 'claude', sessionId: SESSION })
      }
    } finally {
      vi.useRealTimers()
    }
    expect(liveIds()).toEqual(browserNodes().map((node) => node.id))
    expect(refused(await open(rpc))).toMatch(/^All Live Browsers are busy/)
    // The site answered meanwhile: the Session reads the page in the Browser the answer named.
    const { id } = browserNodes()[0]!
    const page = pages.get(id)!
    page.siteAnswers()
    page.commit()
    page.respond(200)
    expect(textOf(await rpc.call('browser_read', { id })).split('\n')).toEqual([`Page: Fixture — ${SITE}/`, '- button "Save" [ref=12]', '- textbox "Email" value="a@b.c" [ref=13]'])
  })

  it('leaves no Browser when its page did not take the first command in time: no address was asked, so nothing is still loading', async () => {
    const rpc = await connect()
    onDrawn = (page) => {
      const answer = page.debugger.sendCommand
      page.debugger.sendCommand = (method, params) => (method === 'Page.enable' ? new Promise(() => undefined) : answer(method, params))
    }
    const text = await afterLimit(() => open(rpc))
    expect(refused(text)).toBe('No Browser was opened. Page.enable did not answer within 20 s. To try again, call browser_open.')
    expect(browserNodes()).toEqual([])
    expect(live.lives(PROJECT)).toEqual([])
  })

  it.each([
    ['right before the navigation', 'Fetch.enable', 'The page of this Browser is closed.'],
    ['during the navigation', 'Page.navigate', 'The Browser could not do it: target closed while handling command'],
  ])('leaves no Browser when its page closed %s: a closed page loads nothing', async (_when, last, why) => {
    unreachableNew = 'silent'
    onDrawn = (page) => {
      page.onCommand = (method) => {
        if (method === last) page.close()
      }
    }
    expect(refused(await open(await connect()))).toBe(`No Browser was opened. ${why} To try again, call browser_open.`)
    expect(browserNodes()).toEqual([])
  })

  it('says the user took the Browser over, not to look again later, when they did while its page was loading', async () => {
    unreachableNew = 'silent'
    onDrawn = (page) => {
      page.onCommand = (method) => {
        if (method === 'Page.navigate') page.input('mouseDown')
      }
    }
    const rpc = await connect()
    const text = refused(await afterLimit(() => open(rpc)))
    const [node] = browserNodes()
    expect(text).toBe(
      `The address did not answer within 20 s, and the page is still loading. The user took over this Browser, ${node!.id}, while it was being opened, and it stays on the Canvas. Wait until they press «Return control to Claude» in it, or ask them in the chat.`,
    )
  })

  it('keeps the Browser once a page of the site loaded in it, names it and points to browser_navigate', async () => {
    const rpc = await connect()
    // The page loads, and a script of it goes to another origin before the call answers.
    onDrawn = (page) => {
      page.onCommand = (method) => {
        if (method === 'Fetch.continueRequest') setTimeout(() => void page.pauseRequest(`${ELSEWHERE}/`), 20)
      }
    }
    const text = refused(await open(rpc))
    const [node] = browserNodes()
    expect(text).toContain(ELSEWHERE)
    expect(text).toMatch(new RegExp(`Browser ${node!.id} stays on the Canvas: go on in it with browser_navigate instead of opening another one\\.$`))
    expect(liveIds()).toEqual([node!.id])
    // The Session goes on in it.
    onDrawn = null
    pages.get(node!.id)!.onCommand = undefined
    expect(json<{ url: string }>(await rpc.call('browser_navigate', { id: node!.id, url: `${SITE}/next` })).url).toBe(`${SITE}/next`)
  })

  it('keeps the Browser whose address the window wrote into the Node, though the debugger lost its page', async () => {
    onDrawn = (page, id) => {
      page.onCommand = (method) => {
        if (method !== 'Page.navigate') return
        store.apply(PROJECT, { op: 'patchData', id, data: { url: `${SITE}/` } })
        page.close()
      }
    }
    const text = refused(await open(await connect()))
    const [node] = browserNodes()
    expect(node).toBeDefined()
    expect(text).toContain(`Browser ${node!.id}`)
  })

  it.each(['taken over', 'locked', 'kept'] as const)('never takes a Browser the user has %s off the Canvas', async (how) => {
    unreachableNew = 'blank'
    const layout = context().layout
    onDrawn = (page, id) => {
      page.onCommand = (method) => {
        if (method !== 'Page.navigate') return
        if (how === 'taken over') page.input('mouseDown')
        if (how === 'kept') store.apply(PROJECT, { op: 'keep', id, keep: true })
      }
    }
    const ctx = context({
      layout: { get: layout.get, apply: (projectId, op) => layout.apply(projectId, op.op === 'create' && how === 'locked' ? { ...op, node: { ...op.node, locked: true } } : op) },
    })
    const text = refused(await open(await connect(ctx)))
    const [node] = browserNodes()
    expect(node).toBeDefined()
    const why = 'The page could not be opened: net::ERR_CONNECTION_REFUSED. It is at about:blank.'
    expect(text).toBe(
      how === 'taken over'
        ? `${why} The user took over this Browser, ${node!.id}, while it was being opened, and it stays on the Canvas. Wait until they press «Return control to Claude» in it, or ask them in the chat.`
        : `${why} Browser ${node!.id} stays on the Canvas: go on in it with browser_navigate instead of opening another one.`,
    )
    expect(liveIds()).toEqual([node!.id])
  })
})

describe('the note that the page is still loading (worfy-polish ticket 347)', () => {
  const NOTE = 'The page is still loading: what is shown here may still be the page before it. Look again later.'
  const IMAGE = { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }

  /** Whether both answers about Browser `id` carry the note, as a line of its own before the rest. */
  async function noted(rpc: Rpc, id: string): Promise<boolean> {
    const read = textOf(await rpc.call('browser_read', { id })).split('\n')
    const { content } = await rpc.call('browser_screenshot', { id })
    const inRead = read[0] === NOTE
    expect(read[inRead ? 1 : 0]).toMatch(/^Page: /)
    expect(content).toEqual(inRead ? [{ type: 'text', text: NOTE }, IMAGE] : [IMAGE])
    return inRead
  }

  /** A Browser on a page of the site, sent to an address that did not answer in time. */
  async function slow(rpc: Rpc): Promise<{ id: string; page: FakePage }> {
    const { id, page } = await opened(rpc, { url: `${SITE}/old` })
    expect(await noted(rpc, id)).toBe(false)
    page.unreachable = 'silent'
    expect(refused(await afterLimit(() => rpc.call('browser_navigate', { id, url: `${SITE}/slow` })))).toContain('still loading')
    expect(await noted(rpc, id)).toBe(true)
    return { id, page }
  }

  it('is in the answers after a browser_open whose address did not answer in time, until the page came', async () => {
    unreachableNew = 'silent'
    const rpc = await connect()
    refused(await afterLimit(() => rpc.call('browser_open', { profile: 'admin-aaaaaa', url: `${SITE}/` })))
    const { id } = browserNodes()[0]!
    const page = pages.get(id)!
    page.tree = []
    expect(textOf(await rpc.call('browser_read', { id }))).toBe(`${NOTE}\nPage: Fixture — ${SITE}/`)
    // Neither a frame inside the old page nor the end of its own loading is the new page.
    page.emit('Page.frameNavigated', { frame: { id: 'inner', parentId: 'main', url: `${SITE}/inner` } })
    page.emit('Page.frameStoppedLoading', { frameId: 'main' })
    expect(await noted(rpc, id)).toBe(true)
    // The site answered; the frame still shows the old document until the new one is there.
    page.siteAnswers()
    expect(await noted(rpc, id)).toBe(true)
    page.commit()
    expect(await noted(rpc, id)).toBe(false)
  })

  it.each<[string, (page: FakePage) => void]>([
    ['failed', (page) => page.navigationFails('net::ERR_CONNECTION_REFUSED')],
    ['was refused by Chromium', (page) => page.dropUnderway('Cannot navigate to invalid URL')],
    ['gave way to one of the user or of the page', (page) => page.navigationFails()],
    ['gave way to another document that came', (page) => page.commit()],
    ['stopped after the site answered, with no new document', (page) => {
      page.siteAnswers()
      setTimeout(() => page.emit('Page.frameStoppedLoading', { frameId: 'main' }), 0)
    }],
    ['stayed inside the document', (page) => page.siteAnswers(false)],
    ['is unknown: the debugger was taken away', (page) => page.detach()],
  ])('goes when the navigation %s', async (_how, end) => {
    const rpc = await connect()
    const { id, page } = await slow(rpc)
    end(page)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await noted(rpc, id)).toBe(false)
  })

  it('stays while a second navigation runs that took the place of the first, and goes with its page', async () => {
    const rpc = await connect()
    const { id, page } = await slow(rpc)
    refused(await afterLimit(() => rpc.call('browser_navigate', { id, url: `${SITE}/slower` })))
    expect(await noted(rpc, id)).toBe(true)
    page.unreachable = null
    json(await rpc.call('browser_navigate', { id, url: `${SITE}/quick` }))
    expect(await noted(rpc, id)).toBe(false)
  })

  it('does not come back with the new page of a Browser that slept meanwhile', async () => {
    const rpc = await connect()
    const { id, page } = await slow(rpc)
    page.close()
    live.register(PROJECT, id, new FakePage())
    expect(await noted(rpc, id)).toBe(false)
  })

  it('is in an answer the new page came in the middle of: the text may be of either page', async () => {
    const rpc = await connect()
    const { id, page } = await slow(rpc)
    page.onCommand = (method) => {
      if (method === 'Accessibility.getFullAXTree') page.commit()
    }
    expect(textOf(await rpc.call('browser_read', { id }))).toMatch(new RegExp(`^${NOTE}`))
    expect(textOf(await rpc.call('browser_read', { id }))).toMatch(/^Page: /)
  })

  it('is in an answer a navigation of another call started in the middle of: the address is already the new one', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc, { url: `${SITE}/old` })
    page.unreachable = 'silent'
    let other: Promise<unknown> | undefined
    page.onCommand = (method) => {
      if (method === 'Accessibility.getFullAXTree') other ??= live.page(PROJECT, id)!.navigate(`${SITE}/slow`)
    }
    expect(textOf(await rpc.call('browser_read', { id }))).toMatch(new RegExp(`^${NOTE}\nPage: Fixture — ${SITE}/slow`))
    page.navigationFails()
    await other
    expect(await noted(rpc, id)).toBe(false)
  })

  it.each<[string, (page: FakePage) => void]>([
    ['its page came', (page) => page.commit()],
    ['its loading stopped without a page, as a download does', (page) => page.emit('Page.frameStoppedLoading', { frameId: 'main' })],
    ['the debugger was taken away', (page) => page.detach()],
  ])('is there after a click on a slow link too, until %s', async (_how, end) => {
    const rpc = await connect()
    const { id, page } = await opened(rpc, { url: `${SITE}/old` })
    page.elements.set('#link', { navigatesTo: `${SITE}/slow` })
    page.unreachable = 'silent'
    json(await afterLimit(() => rpc.call('browser_click', { id, selector: '#link' })))
    page.emit('Page.frameStoppedLoading', { frameId: 'inner' })
    expect(await noted(rpc, id)).toBe(true)
    end(page)
    expect(await noted(rpc, id)).toBe(false)
  })

  it('is not there after a click whose page came and goes on loading, or that made the page load with no navigation', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc, { url: `${SITE}/old` })
    page.elements.set('#button', {})
    for (const comes of [true, false]) {
      page.onCommand = (method, params) => {
        if (method !== 'Input.dispatchMouseEvent' || params.type !== 'mouseReleased') return
        page.emit('Page.frameStartedLoading', { frameId: 'main' })
        if (comes) void page.pauseRequest(`${SITE}/endless`)
      }
      json(await afterLimit(() => rpc.call('browser_click', { id, selector: '#button' })))
      expect(await noted(rpc, id), String(comes)).toBe(false)
    }
  })

  it('is not there when the debugger was taken away while a click waited for its slow link: how that ended was not seen', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc, { url: `${SITE}/old` })
    page.elements.set('#link', { navigatesTo: `${SITE}/slow` })
    page.unreachable = 'silent'
    page.onCommand = (method) => {
      if (method === 'Fetch.continueRequest') setTimeout(() => page.detach(), 1000)
    }
    json(await afterLimit(() => rpc.call('browser_click', { id, selector: '#link' })))
    expect(await noted(rpc, id)).toBe(false)
  })

  it('counts in the limit of browser_read and is not cut off by a long page or title', async () => {
    const rpc = await connect()
    const { id, page } = await slow(rpc)
    page.tree = [{ nodeId: '1', role: { value: 'button' }, name: { value: 'x'.repeat(BROWSER_SNAPSHOT_MAX) } }]
    page.getTitle = () => 'T'.repeat(BROWSER_SNAPSHOT_MAX)
    const text = textOf(await rpc.call('browser_read', { id }))
    expect(text.length).toBe(BROWSER_SNAPSHOT_MAX)
    expect(text.startsWith(`${NOTE}\nPage: `)).toBe(true)
    expect(text.endsWith('the rest is not shown.')).toBe(true)
  })
})

describe('a call on a Browser whose page does not come in time (worfy-polish ticket 345)', () => {
  const NO_WINDOW = /no window of worfy on this Machine shows this Project's canvas/
  beforeEach(async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-user', kind: 'browser', x: 0, y: 400, w: 640, h: 440, data: { profile: 'admin-aaaaaa', url: `${SITE}/slow` } } })
    // The window shows the Browser and draws its page, which has not loaded yet.
    await live.screen(1, { projectId: PROJECT, visible: ['browser-user'], zoom: 1 })
  })

  it('says the page has not loaded and to call again later while a window shows the Project', async () => {
    const text = refused(await (await connect()).call('browser_read', { id: 'browser-user' }))
    expect(text).not.toMatch(NO_WINDOW)
    expect(text).toContain('has not loaded within 0.2 s')
    expect(text).toMatch(/call again/i)
    // The user's Browser stays.
    expect(browserNodes().map((node) => node.id)).toEqual(['browser-user'])
  })

  it('says no window shows the Project when the window went while the call waited', async () => {
    const answer = (await connect()).call('browser_read', { id: 'browser-user' })
    setTimeout(() => live.dropScreen(1), 50)
    expect(refused(await answer)).toMatch(NO_WINDOW)
  })
})

describe('the origins of the Browser profile', () => {
  it('refuse browser_navigate to another port, scheme or host without moving the page', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    for (const url of [`${ELSEWHERE}/`, 'https://127.0.0.1:4100/', 'http://localhost:4100/', 'about:blank', 'javascript:alert(1)']) {
      expect(refused(await rpc.call('browser_navigate', { id, url })), url).toContain('outside the origins')
    }
    expect(page.commands('Page.navigate')).toEqual([])
    expect(json<{ url: string }>(await rpc.call('browser_navigate', { id, url: `${SITE}/ok` })).url).toBe(`${SITE}/ok`)
  })

  it('stop a redirect to another origin: the navigation is cancelled, and the answer names the origin', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    json(await rpc.call('browser_navigate', { id, url: `${SITE}/before` }))
    page.redirectTo = `${ELSEWHERE}/landing`
    const text = refused(await rpc.call('browser_navigate', { id, url: `${SITE}/redirect` }))
    expect(text).toContain(ELSEWHERE)
    expect(text).toContain(`The page was not changed: it is still ${SITE}/before.`)
    // The hop of the redirect is the request Chromium paused after the first one, and only it is failed.
    expect(page.commands('Fetch.continueRequest')).toEqual([{ requestId: 'paused-1' }, { requestId: 'paused-2' }])
    expect(page.commands('Fetch.failRequest')).toEqual([{ requestId: 'paused-3', errorReason: 'Aborted' }])
    expect(page.url).toBe(`${SITE}/before`)
  })

  it('stop a whole-page request when the origins cannot be read: the wall does not open on an error', async () => {
    const rpc = await connect()
    const { page } = await opened(rpc)
    profilesBroken = true
    expect(await page.pauseRequest(`${SITE}/in-the-list`)).toBe('failed')
    profilesBroken = false
    expect(await page.pauseRequest(`${SITE}/in-the-list`)).toBe('continued')
  })

  it('stop a whole-page request when the Browser profile was deleted while a Session drives: no profile, no page', async () => {
    const rpc = await connect()
    const { page } = await opened(rpc)
    // The tools refuse such a Browser before a call starts; this is a navigation of the page itself
    // (a script, a redirect) that the origin wall alone answers.
    profiles = profiles.filter((profile) => profile.id !== 'admin-aaaaaa')
    // Even a page of an origin the deleted profile had listed.
    expect(await page.pauseRequest(`${SITE}/in-the-list`)).toBe('failed')
    expect(page.commands('Fetch.failRequest')).toHaveLength(1)
  })

  it('refuse a page outside the origins before the Session takes the Browser: no «Claude is driving», no wall left behind', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-user', kind: 'browser', x: 0, y: 400, w: 640, h: 440, data: { profile: 'admin-aaaaaa' } } })
    drawBrowsers()
    const page = pages.get('browser-user')!
    page.url = `${ELSEWHERE}/mail`
    expect(refused(await (await connect()).call('browser_read', { id: 'browser-user' }))).toContain(`shows a page of ${ELSEWHERE}`)
    expect(live.control(PROJECT, 'browser-user')).toBeNull()
    expect(changes).toEqual([])
    expect(page.sent).toEqual([])
  })

  it('give the Browser up again when the call that took it fails: the debugger could not attach, or the page left the list meanwhile', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-user', kind: 'browser', x: 0, y: 400, w: 640, h: 440, data: { profile: 'admin-aaaaaa' } } })
    drawBrowsers()
    const page = pages.get('browser-user')!
    const rpc = await connect()
    page.attachFails = true
    expect(refused(await rpc.call('browser_read', { id: 'browser-user' }))).toMatch(/DevTools/)
    expect(live.control(PROJECT, 'browser-user')).toBeNull()
    expect(changes).toEqual([
      ['browser-user', 'claude'],
      ['browser-user', null],
    ])
    page.attachFails = false
    // A redirect off the list while the origin wall is being set up.
    page.onCommand = (method) => {
      if (method === 'Fetch.enable') page.url = `${ELSEWHERE}/landing`
    }
    expect(refused(await rpc.call('browser_read', { id: 'browser-user' }))).toContain(`shows a page of ${ELSEWHERE}`)
    expect(live.control(PROJECT, 'browser-user')).toBeNull()
    expect(page.commands('Accessibility.getFullAXTree')).toEqual([])
  })

  it('keep a Session off a page outside the origins the user left the Browser on: only browser_navigate leaves it', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('#field', {})
    expect(live.takeOver(PROJECT, id)).toBe(true)
    // The user goes elsewhere by hand, then gives the Browser back.
    expect(await page.pauseRequest(`${ELSEWHERE}/private`)).toBe('continued')
    expect(live.giveBack(PROJECT, id)).toBe(true)
    for (const [name, args] of [
      ['browser_read', { id }],
      ['browser_screenshot', { id }],
      ['browser_console', { id }],
      ['browser_network', { id }],
      ['browser_click', { id, selector: '#field' }],
      ['browser_type', { id, selector: '#field', text: 'x' }],
    ] as const) {
      const text = refused(await rpc.call(name, args))
      expect(text, name).toContain(`shows a page of ${ELSEWHERE}, outside the origins`)
    }
    expect(page.commands('Accessibility.getFullAXTree')).toEqual([])
    expect(page.commands('Page.captureScreenshot')).toEqual([])
    expect(page.commands('Input.dispatchMouseEvent')).toEqual([])
    expect(page.commands('Input.insertText')).toEqual([])
    expect(json<{ url: string }>(await rpc.call('browser_navigate', { id, url: `${SITE}/back` })).url).toBe(`${SITE}/back`)
    expect(textOf(await rpc.call('browser_read', { id }))).toContain(`Page: Fixture — ${SITE}/back`)
  })

  it('stop a link the Session clicks to another origin, and let one in the list through', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('a#away', { navigatesTo: `${ELSEWHERE}/` })
    const text = refused(await rpc.call('browser_click', { id, selector: 'a#away' }))
    expect(text).toContain(`${ELSEWHERE} is outside the origins`)
    expect(page.commands('Fetch.failRequest')).toHaveLength(1)
    page.elements.set('a#away', { navigatesTo: `${SITE}/next` })
    expect(json<{ url: string }>(await rpc.call('browser_click', { id, selector: 'a#away' })).url).toBe(`${SITE}/next`)
  })

  it('stop any whole-page navigation while a Session drives, a frame inside the page never, and nothing once the user took over', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    expect(await page.pauseRequest(`${ELSEWHERE}/by-a-script`)).toBe('failed')
    expect(await page.pauseRequest(`${ELSEWHERE}/widget`, 'frame-2')).toBe('continued')
    expect(await page.pauseRequest(`${SITE}/fine`)).toBe('continued')
    expect(live.takeOver(PROJECT, id)).toBe(true)
    // The user goes anywhere by hand.
    expect(await page.pauseRequest(`${ELSEWHERE}/by-hand`)).toBe('continued')
  })

  it('are not passed by a service worker: the page bypasses them before the first page', async () => {
    const { page } = await opened(await connect())
    const order = page.sent.map((each) => each.method)
    expect(page.commands('Network.setBypassServiceWorker')).toEqual([{ bypass: true }])
    expect(order.indexOf('Network.setBypassServiceWorker')).toBeLessThan(order.indexOf('Fetch.enable'))
  })

  it('stand again after the debugger was taken away (DevTools opened): the next call attaches and turns them on again; the logs from before stay', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.emit('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: 'before the detach' }] })
    page.emit('Network.requestWillBeSent', { requestId: 'r1', request: { url: `${SITE}/api/slow`, method: 'GET' }, type: 'Fetch' })
    page.detach()
    expect(textOf(await rpc.call('browser_read', { id }))).toContain('Page: Fixture')
    expect(page.debugger.isAttached()).toBe(true)
    expect(page.commands('Network.setBypassServiceWorker')).toEqual([{ bypass: true }, { bypass: true }])
    expect(page.commands('Fetch.enable')).toHaveLength(2)
    expect(await page.pauseRequest(`${ELSEWHERE}/after-the-detach`)).toBe('failed')
    // A request that was on its way when the debugger went keeps its row and gets its answer.
    page.emit('Network.responseReceived', { requestId: 'r1', response: { status: 200 } })
    expect(json<{ messages: unknown[] }>(await rpc.call('browser_console', { id })).messages).toEqual([{ level: 'log', text: 'before the detach' }])
    expect(json<{ requests: unknown[] }>(await rpc.call('browser_network', { id })).requests).toEqual([{ method: 'GET', url: `${SITE}/api/slow`, type: 'Fetch', status: 200 }])
  })

  it('with an empty list let the Session open no page at all', async () => {
    const rpc = await connect()
    const { id } = json<{ id: string }>(await rpc.call('browser_open', { profile: 'none-bbbbbb' }))
    expect(refused(await rpc.call('browser_navigate', { id, url: `${SITE}/` }))).toContain('lists no origins')
  })
})

describe('in Autopilot (worfy-browser ticket 08, ADR-0078 item 10)', () => {
  const USER = 'user-cccccc'
  beforeEach(() => {
    profiles = [
      { id: 'admin-aaaaaa', name: 'admin', origins: [SITE], autopilot: false },
      { id: USER, name: 'user', origins: [SITE], autopilot: true, signIn: `${SITE}/login` },
    ]
  })
  const autopilot = (): BrowserContext => context({ autopilot: true })

  it('browser_list names only the Browser profiles available to Autopilot, and only the Browsers under them', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-admin', kind: 'browser', x: 0, y: 400, w: 640, h: 440, data: { profile: 'admin-aaaaaa' } } })
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-user', kind: 'browser', x: 700, y: 400, w: 640, h: 440, data: { profile: USER } } })
    const listed = json<{ profiles: { id: string }[]; browsers: { id: string }[] }>(await (await connect(autopilot())).call('browser_list'))
    expect(listed.profiles).toEqual([{ id: USER, name: 'user', origins: [SITE] }])
    expect(listed.browsers.map((each) => each.id)).toEqual(['browser-user'])
  })

  it('browser_open under a Browser profile not available to Autopilot is refused, naming it, before anything is made, woken or driven', async () => {
    sessionAndNeighbour()
    const rpc = await connect(autopilot())
    const text = refused(await rpc.call('browser_open', { profile: 'admin-aaaaaa', url: `${SITE}/` }))
    expect(text).toContain('"admin"')
    expect(text).toContain(AUTOPILOT_ONLY)
    expect(browserNodes()).toEqual([])
    expect(changes).toEqual([])
    expect(json<{ id: string }>(await rpc.call('browser_open', { profile: USER, url: `${SITE}/home`, ticket: 'demo/01' }))).toMatchObject({ profile: USER, url: `${SITE}/home`, ticket: 'demo/01' })
    expect(browserNodes()).toEqual([expect.objectContaining({ data: expect.objectContaining({ profile: USER, openedBy: SESSION, ticket: { epic: 'demo', num: 1 } }) as unknown })])
  })

  it('browser_open needs a Ticket of the Epic the run works on: none, another Epic, an unknown one, or no run are refused before anything is made', async () => {
    sessionAndNeighbour()
    const rpc = await connect(autopilot())
    expect(refused(await rpc.call('browser_open', { profile: USER, url: `${SITE}/` }))).toContain('needs `ticket`')
    expect(refused(await rpc.call('browser_open', { profile: USER, ticket: 'other/03' }))).toContain('Ticket other/03 is not of Epic demo')
    expect(refused(await rpc.call('browser_open', { profile: USER, ticket: 'demo/07' }))).toContain('Epic demo has no Ticket 07')
    expect(refused(await rpc.call('browser_open', { profile: USER, ticket: 'demo/1/2' }))).toMatch(/ticket/i)
    workflow = { ...workflow, error: { message: 'epic-status failed' } } as unknown as CanvasWorkflow
    expect(refused(await rpc.call('browser_open', { profile: USER, ticket: 'demo/01' }))).toContain('epic-status failed')
    runningEpic = null
    expect(refused(await rpc.call('browser_open', { profile: USER, ticket: 'demo/01' }))).toContain('No Autopilot run')
    expect(browserNodes()).toEqual([])
    expect(changes).toEqual([])
  })

  it('with no profile available to Autopilot says the user marks them, and names none of the others', async () => {
    profiles = [{ id: 'admin-aaaaaa', name: 'admin', origins: [SITE], autopilot: false }]
    const text = refused(await (await connect(autopilot())).call('browser_open', { profile: USER }))
    expect(text).toMatch(/none available to Autopilot/)
    expect(text).not.toContain('admin')
  })

  it('a Browser under a profile not available to Autopilot is not driven: refused before the Session takes or wakes it', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-admin', kind: 'browser', x: 0, y: 400, w: 640, h: 440, data: { profile: 'admin-aaaaaa' } } })
    drawBrowsers()
    const page = pages.get('browser-admin')!
    const rpc = await connect(autopilot())
    for (const [name, args] of [
      ['browser_read', { id: 'browser-admin' }],
      ['browser_navigate', { id: 'browser-admin', url: `${SITE}/` }],
      ['browser_click', { id: 'browser-admin', selector: '#a' }],
    ] as const) {
      const text = refused(await rpc.call(name, args))
      expect(text, name).toContain('"admin"')
      expect(text, name).toContain(AUTOPILOT_ONLY)
    }
    expect(page.sent).toEqual([])
    expect(live.control(PROJECT, 'browser-admin')).toBeNull()
    expect(changes).toEqual([])
  })

  it('outside Autopilot every profile is listed and opened, as before; a Ticket is optional, of any Epic of the Project, and checked', async () => {
    const rpc = await connect()
    expect(json<{ profiles: { id: string }[] }>(await rpc.call('browser_list')).profiles.map((each) => each.id)).toEqual(['admin-aaaaaa', USER])
    expect(json<{ profile: string; ticket: null }>(await rpc.call('browser_open', { profile: 'admin-aaaaaa' }))).toMatchObject({ profile: 'admin-aaaaaa', ticket: null })
    const { id } = json<{ id: string; ticket: string }>(await rpc.call('browser_open', { profile: 'admin-aaaaaa', ticket: 'other/03' }))
    expect(json<{ browsers: { id: string; ticket: string | null }[] }>(await rpc.call('browser_list')).browsers.find((each) => each.id === id)?.ticket).toBe('other/03')
    expect(refused(await rpc.call('browser_open', { profile: 'admin-aaaaaa', ticket: 'nope/01' }))).toContain('This Project has no Epic nope')
    expect(browserNodes()).toHaveLength(2)
  })
})

describe("a sign-in that expired (worfy-browser ticket 08, the owner's answer 2026-10-23)", () => {
  const USER = 'user-cccccc'
  beforeEach(() => {
    profiles = [
      { id: 'admin-aaaaaa', name: 'admin', origins: [SITE], autopilot: true },
      { id: USER, name: 'user', origins: [SITE], autopilot: true, signIn: `${SITE}/login` },
    ]
  })
  const openUser = async (rpc: Rpc): Promise<{ id: string; page: FakePage }> => {
    const { id } = json<{ id: string }>(await rpc.call('browser_open', { profile: USER, ticket: 'demo/01' }))
    return { id, page: pages.get(id)! }
  }

  it("in Autopilot: a redirect to the profile's sign-in page ends the call with «sign-in expired», naming the profile; the Session typed nothing", async () => {
    const rpc = await connect(context({ autopilot: true }))
    const { id, page } = await openUser(rpc)
    page.redirectTo = `${SITE}/login?next=%2Faccount`
    const text = refused(await rpc.call('browser_navigate', { id, url: `${SITE}/account` }))
    expect(text).toContain(`${SIGN_IN_EXPIRED} "user"`)
    expect(text).toContain(`${SITE}/login`)
    expect(text).toMatch(/do not sign in/i)
    expect(page.sent.filter((each) => each.method.startsWith('Input.'))).toEqual([])
  })

  it('in Autopilot: a 401 of the main document ends the call too; a 401 of a frame inside the page or of a script does not', async () => {
    const rpc = await connect(context({ autopilot: true }))
    const { id, page } = await openUser(rpc)
    page.statusOf.set(`${SITE}/private`, 401)
    expect(refused(await rpc.call('browser_navigate', { id, url: `${SITE}/private` }))).toMatch(new RegExp(`${SIGN_IN_EXPIRED} "user".*401`))
    json(await rpc.call('browser_navigate', { id, url: `${SITE}/open` }))
    page.respond(401, 'child-frame')
    page.respond(401, 'main', 'XHR')
    page.elements.set('#save', {})
    expect(json<{ url: string }>(await rpc.call('browser_click', { id, selector: '#save' })).url).toBe(`${SITE}/open`)
  })

  it('a profile without a sign-in page relies on 401 alone: its /login is an ordinary page', async () => {
    const rpc = await connect(context({ autopilot: true }))
    const { id } = await opened(rpc, { ticket: 'demo/01' })
    expect(json<{ url: string }>(await rpc.call('browser_navigate', { id, url: `${SITE}/login` })).url).toBe(`${SITE}/login`)
    pages.get(id)!.statusOf.set(`${SITE}/gone`, 401)
    expect(refused(await rpc.call('browser_navigate', { id, url: `${SITE}/gone` }))).toContain(`${SIGN_IN_EXPIRED} "admin"`)
  })

  it('outside Autopilot the call answers as before, with a note that the sign-in expired', async () => {
    const rpc = await connect()
    const { id, page } = await openUser(rpc)
    page.redirectTo = `${SITE}/login`
    const answer = json<{ url: string; signIn: string }>(await rpc.call('browser_navigate', { id, url: `${SITE}/account` }))
    expect(answer.url).toBe(`${SITE}/login`)
    expect(answer.signIn).toContain(`${SIGN_IN_EXPIRED} "user"`)
    expect(answer.signIn).toMatch(/ask the user/)
    // A page that is not the sign-in page answers no note.
    expect(json<object>(await rpc.call('browser_navigate', { id, url: `${SITE}/home` }))).not.toHaveProperty('signIn')
  })

  it('a click or a submit that lands on the sign-in page: in Autopilot the call is refused naming the Browser; outside it, the answer has the note', async () => {
    for (const autopilot of [true, false]) {
      const rpc = await connect(context({ autopilot }))
      const { id, page } = await openUser(rpc)
      json(await rpc.call('browser_navigate', { id, url: `${SITE}/account` }))
      page.elements.set('#logout', { navigatesTo: `${SITE}/login` })
      const clicked = await rpc.call('browser_click', { id, selector: '#logout' })
      if (autopilot) expect(refused(clicked)).toContain(`${SIGN_IN_EXPIRED} "user"`)
      else expect(json<{ signIn: string }>(clicked).signIn).toContain(`${SIGN_IN_EXPIRED} "user"`)
      json(await rpc.call('browser_navigate', { id, url: `${SITE}/search` }))
      page.elements.clear()
      page.elements.set('#query', { submitsTo: `${SITE}/login?next=%2Fsearch` })
      const typed = await rpc.call('browser_type', { id, selector: '#query', text: 'shoes', submit: true })
      if (autopilot) expect(refused(typed)).toMatch(new RegExp(`${SIGN_IN_EXPIRED} "user".*Browser ${id}`))
      else expect(json<{ signIn: string }>(typed).signIn).toContain(`${SIGN_IN_EXPIRED} "user"`)
    }
  })

  it('browser_open at an address that lands on the sign-in page: the note outside Autopilot; in Autopilot an error that names the Browser it made', async () => {
    redirectNew = `${SITE}/login`
    const answer = json<{ id: string; signIn: string }>(await (await connect()).call('browser_open', { profile: USER, url: `${SITE}/account` }))
    expect(answer.signIn).toContain(`${SIGN_IN_EXPIRED} "user"`)
    const text = refused(await (await connect(context({ autopilot: true }))).call('browser_open', { profile: USER, url: `${SITE}/account`, ticket: 'demo/01' }))
    const made = browserNodes().find((node) => node.id !== answer.id)!
    // The whole answer: the Session reports and stops there, with no advice to go on in the Browser (ADR-0078, item 10).
    expect(text).toBe(
      `${SIGN_IN_EXPIRED} "user": the page went to its sign-in page ${SITE}/login. Do not sign in yourself: stop the checks under this profile and report "sign-in expired in Browser profile user". Browser ${made.id} is at ${SITE}/login.`,
    )
  })

  it('browser_open at an address that answers 401, in Autopilot: the refusal alone, and the Browser stays', async () => {
    onDrawn = (page) => void page.statusOf.set(`${SITE}/private`, 401)
    const text = refused(await (await connect(context({ autopilot: true }))).call('browser_open', { profile: USER, url: `${SITE}/private`, ticket: 'demo/01' }))
    const [made] = browserNodes()
    expect(text).toBe(
      `${SIGN_IN_EXPIRED} "user": the page answered 401 Unauthorized. Do not sign in yourself: stop the checks under this profile and report "sign-in expired in Browser profile user". Browser ${made!.id} is at ${SITE}/private.`,
    )
  })

  it('names the sign-in page by origin and path only: never its query', async () => {
    profiles = [{ id: USER, name: 'user', origins: [SITE], autopilot: true, signIn: `${SITE}/login?client=secret-123` }]
    const rpc = await connect(context({ autopilot: true }))
    const { id, page } = await openUser(rpc)
    page.redirectTo = `${SITE}/login`
    const text = refused(await rpc.call('browser_navigate', { id, url: `${SITE}/account` }))
    expect(text).toContain(`its sign-in page ${SITE}/login.`)
    expect(text).not.toContain('secret-123')
  })

  it('compares the origin too: the same path on another origin of the profile is an ordinary page', async () => {
    profiles = [{ id: USER, name: 'user', origins: [SITE, ELSEWHERE], autopilot: true, signIn: `${SITE}/login` }]
    const rpc = await connect(context({ autopilot: true }))
    const { id } = await openUser(rpc)
    expect(json<{ url: string }>(await rpc.call('browser_navigate', { id, url: `${ELSEWHERE}/login` })).url).toBe(`${ELSEWHERE}/login`)
  })

  it('in Autopilot, on the sign-in page only browser_navigate away is allowed: read, screenshot, click and type are refused before the Session takes the Browser', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-user', kind: 'browser', x: 0, y: 400, w: 640, h: 440, data: { profile: USER, url: `${SITE}/login` } } })
    drawBrowsers()
    const page = pages.get('browser-user')!
    page.url = `${SITE}/login?next=%2F`
    page.elements.set('#sso', {})
    const rpc = await connect(context({ autopilot: true }))
    for (const [name, args] of [
      ['browser_read', { id: 'browser-user' }],
      ['browser_screenshot', { id: 'browser-user' }],
      ['browser_click', { id: 'browser-user', selector: '#sso' }],
      ['browser_type', { id: 'browser-user', selector: '#sso', text: 'x' }],
      ['browser_console', { id: 'browser-user' }],
    ] as const) {
      expect(refused(await rpc.call(name, args)), name).toContain('only browser_navigate away is allowed')
    }
    expect(page.sent).toEqual([])
    expect(live.control(PROJECT, 'browser-user')).toBeNull()
    // An Asleep Browser left on the sign-in page is not even woken for it.
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-asleep', kind: 'browser', x: 700, y: 400, w: 640, h: 440, data: { profile: USER, url: `${SITE}/login` } } })
    expect(refused(await rpc.call('browser_read', { id: 'browser-asleep' }))).toContain('only browser_navigate away is allowed')
    expect(pages.has('browser-asleep')).toBe(false)
    expect(json<{ url: string }>(await rpc.call('browser_navigate', { id: 'browser-user', url: `${SITE}/home` })).url).toBe(`${SITE}/home`)
    expect(textOf(await rpc.call('browser_read', { id: 'browser-user' }))).toMatch(/^Page: /)
    // Outside Autopilot the same page is the user's to sign in on, and the Session may look at it.
    page.url = `${SITE}/login`
    const outside = await (await connect()).call('browser_read', { id: 'browser-user' })
    expect(outside.isError, textOf(outside)).toBeFalsy()
  })

  it('in Autopilot, an Asleep Browser saved on another page that wakes onto the sign-in page is refused once live: read and screenshot', async () => {
    const rpc = await connect(context({ autopilot: true }))
    for (const [id, name] of [
      ['browser-read', 'browser_read'],
      ['browser-shot', 'browser_screenshot'],
    ] as const) {
      store.apply(PROJECT, { op: 'create', node: { id, kind: 'browser', x: 0, y: 400, w: 640, h: 440, data: { profile: USER, url: `${SITE}/account` } } })
      // The window draws the woken Browser; its saved page sends it to the sign-in page.
      setTimeout(() => {
        const page = new FakePage()
        page.url = `${SITE}/login?next=%2Faccount`
        pages.set(id, page)
        live.register(PROJECT, id, page)
      }, 20)
      expect(refused(await rpc.call(name, { id })), name).toContain('only browser_navigate away is allowed')
      expect(pages.get(id)?.commands('Page.captureScreenshot') ?? []).toEqual([])
      expect(live.control(PROJECT, id)).toBeNull()
    }
  })

  it('a 401 seen before the debugger was taken away does not stand after it: the next call is not refused', async () => {
    const rpc = await connect(context({ autopilot: true }))
    const { id, page } = await openUser(rpc)
    page.statusOf.set(`${SITE}/private`, 401)
    expect(refused(await rpc.call('browser_navigate', { id, url: `${SITE}/private` }))).toContain('401')
    expect(refused(await rpc.call('browser_read', { id }))).toContain('only browser_navigate away is allowed')
    page.detach()
    const after = await rpc.call('browser_read', { id })
    expect(after.isError, textOf(after)).toBeFalsy()
  })
})

describe('a sign-in that expired, in Health check (worfy-auth-check ticket 08)', () => {
  const USER = 'user-cccccc'
  const ADMIN = 'admin-aaaaaa'
  let reports: HealthReports
  let signIns: BrowserSignIns
  beforeEach(() => {
    profiles = [
      { id: ADMIN, name: 'admin', origins: [SITE], autopilot: true, signIn: `${SITE}/admin/login` },
      { id: USER, name: 'user', origins: [SITE], autopilot: true, signIn: `${SITE}/login` },
    ]
    reports = new HealthReports()
    signIns = new server.BrowserSignInRow({ id: PROJECT, name: 'demo' }, reports)
  })
  const rows = (): Check[] => (reports.current()?.checks ?? []).filter((check) => check.id === 'browser-profile')
  const openAs = async (rpc: Rpc, profile: string): Promise<{ id: string; page: FakePage }> => {
    const { id } = json<{ id: string }>(await rpc.call('browser_open', { profile, ticket: 'demo/01' }))
    return { id, page: pages.get(id)! }
  }

  it('outside Autopilot: the row of the Project fails with the profile, the step and «Open Browser» on that Browser; a page that works under the profile takes it back', async () => {
    const rpc = await connect(context({ signIns }))
    const { id, page } = await openAs(rpc, USER)
    expect(rows()).toEqual([])
    page.redirectTo = `${SITE}/login`
    json(await rpc.call('browser_navigate', { id, url: `${SITE}/account` }))
    expect(rows()).toEqual([
      expect.objectContaining({
        group: 'Projects',
        title: 'Browser profile',
        project: { id: PROJECT, name: 'demo' },
        status: 'fail',
        severity: 'non-critical',
        detail: `the sign-in of Browser profile "user" expired: the page went to its sign-in page ${SITE}/login.`,
        hint: 'Sign in in the Browser of this profile: a Session never signs in itself',
        actions: [{ id: 'open-browser', label: 'Open Browser', node: id }],
        opensFirstRun: false,
      }),
    ])
    expect(checkState(rows()[0]!)).toBe('needs-user')
    json(await rpc.call('browser_navigate', { id, url: `${SITE}/home` }))
    expect(rows()).toEqual([])
  })

  it('in Autopilot: a refused call fails the row too, and so does a call refused on the sign-in page before the Session takes the Browser', async () => {
    const rpc = await connect(context({ autopilot: true, signIns }))
    const { id, page } = await openAs(rpc, USER)
    page.statusOf.set(`${SITE}/private`, 401)
    refused(await rpc.call('browser_navigate', { id, url: `${SITE}/private` }))
    expect(rows()[0]?.detail).toBe('the sign-in of Browser profile "user" expired: the page answered 401 Unauthorized.')
    json(await rpc.call('browser_navigate', { id, url: `${SITE}/home` }))
    expect(rows()).toEqual([])

    store.apply(PROJECT, { op: 'create', node: { id: 'browser-left', kind: 'browser', x: 0, y: 900, w: 640, h: 440, data: { profile: USER, url: `${SITE}/login` } } })
    refused(await rpc.call('browser_read', { id: 'browser-left' }))
    expect(rows()[0]).toMatchObject({ detail: expect.stringContaining('"user"') as unknown, actions: [{ id: 'open-browser', label: 'Open Browser', node: 'browser-left' }] })
  })

  it('two profiles that expired share the one row of the Project; it stays while one of them is still expired', async () => {
    const rpc = await connect(context({ signIns }))
    const user = await openAs(rpc, USER)
    const admin = await openAs(rpc, ADMIN)
    user.page.redirectTo = `${SITE}/login`
    json(await rpc.call('browser_navigate', { id: user.id, url: `${SITE}/a` }))
    admin.page.redirectTo = `${SITE}/admin/login`
    json(await rpc.call('browser_navigate', { id: admin.id, url: `${SITE}/b` }))
    expect(rows()).toHaveLength(1)
    expect(rows()[0]?.detail).toMatch(/"user".*; .*"admin"/)
    json(await rpc.call('browser_navigate', { id: user.id, url: `${SITE}/home` }))
    expect(rows()).toHaveLength(1)
    expect(rows()[0]?.detail).not.toContain('"user"')
    expect(rows()[0]?.actions).toEqual([{ id: 'open-browser', label: 'Open Browser', node: admin.id }])
    json(await rpc.call('browser_navigate', { id: admin.id, url: `${SITE}/home` }))
    expect(rows()).toEqual([])
  })
})

describe('browser_click, browser_type and the page', () => {
  it('click the middle of the element, by selector or by a ref of browser_read', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('#save', {})
    page.elements.set('12', {})
    json(await rpc.call('browser_click', { id, selector: '#save' }))
    json(await rpc.call('browser_click', { id, ref: 12 }))
    expect(page.commands('Input.dispatchMouseEvent').filter((each) => each.type === 'mousePressed')).toEqual([
      { type: 'mousePressed', x: 50, y: 20, button: 'left', buttons: 1, clickCount: 1 },
      { type: 'mousePressed', x: 50, y: 20, button: 'left', buttons: 1, clickCount: 1 },
    ])
    // The window is told around each click, so it keeps its keyboard focus where the user has it.
    expect(presses).toEqual([
      [id, 'start', 0],
      [id, 'end', 3],
      [id, 'start', 3],
      [id, 'end', 6],
    ])
    expect(refused(await rpc.call('browser_click', { id, selector: '#missing' }))).toContain('no element "#missing"')
    expect(refused(await rpc.call('browser_click', { id, ref: 99 }))).toContain('[ref=99]')
    expect(refused(await rpc.call('browser_click', { id }))).toContain('selector')
    expect(refused(await rpc.call('browser_click', { id, selector: '#save', ref: 12 }))).toContain('not both')
  })

  it('type text into a field and press Enter with submit', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('#email', {})
    json(await rpc.call('browser_type', { id, selector: '#email', text: 'a@b.c', submit: true }))
    expect(page.elements.get('#email')!.typed).toEqual([{ text: 'a@b.c', submit: true }])
    // Through the page, never through Chromium's input: a click, a key or Input.insertText of the
    // guest would take the worfy window's keyboard focus, or land where the user types in it.
    expect(page.sent.filter((each) => each.method.startsWith('Input.'))).toEqual([])
  })

  it('never type into a field that hides its focus in a closed shadow root', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('#editable-host', { closedShadow: true })
    expect(refused(await rpc.call('browser_type', { id, selector: '#editable-host', text: 'LEAK' }))).toMatch(/closed shadow root/)
    expect(page.elements.get('#editable-host')!.typed).toBeUndefined()
  })

  it('never type into a password field: the user logs in', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('#password', { password: true })
    const text = refused(await rpc.call('browser_type', { id, selector: '#password', text: 'hunter2' }))
    expect(text).toContain(PASSWORD_REFUSED)
    expect(text).toMatch(/the user logs in/)
    expect(page.elements.get('#password')!.typed).toBeUndefined()
    expect(page.sent.filter((each) => each.method.startsWith('Input.'))).toEqual([])
  })

  it('answer a screenshot as a PNG image, and the page as an accessibility snapshot with refs', async () => {
    const rpc = await connect()
    const { id } = await opened(rpc)
    expect((await rpc.call('browser_screenshot', { id })).content).toEqual([{ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }])
    const snapshot = textOf(await rpc.call('browser_read', { id }))
    expect(snapshot.split('\n')).toEqual(['Page: Fixture — about:blank', '- button "Save" [ref=12]', '- textbox "Email" value="a@b.c" [ref=13]'])
  })

  it('answer a page longer than the limit cut, ending with the note, and no longer than the limit; one that just fits stays whole', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    const rows = (count: number, name: (n: number) => string) => [
      { nodeId: 'root', role: { value: 'RootWebArea' }, childIds: Array.from({ length: count }, (_, n) => `n${n}`) },
      ...Array.from({ length: count }, (_, n) => ({ nodeId: `n${n}`, parentId: 'root', role: { value: 'button' }, name: { value: name(n) } })),
    ]
    const NOTE = `… the page is longer than ${BROWSER_SNAPSHOT_MAX} characters; the rest is not shown.`
    const read = async () => textOf(await rpc.call('browser_read', { id }))

    page.tree = rows(3000, (n) => `Row number ${n} of the table`)
    const long = await read()
    expect(long.length).toBe(BROWSER_SNAPSHOT_MAX)
    expect(long.endsWith(`\n${NOTE}`)).toBe(true)
    expect(long).toContain('Row number 0 ')
    expect(long).not.toContain('Row number 2999')

    // One line, which with the header above it is exactly the limit, then one character more.
    const around = 'Page: Fixture — about:blank\n- button ""'.length
    page.tree = rows(1, () => 'x'.repeat(BROWSER_SNAPSHOT_MAX - around))
    const whole = await read()
    expect(whole.length).toBe(BROWSER_SNAPSHOT_MAX)
    expect(whole.endsWith('x"')).toBe(true)
    page.tree = rows(1, () => 'x'.repeat(BROWSER_SNAPSHOT_MAX - around + 1))
    const over = await read()
    expect(over.length).toBe(BROWSER_SNAPSHOT_MAX)
    expect(over.endsWith(NOTE)).toBe(true)

    // Pairs of code units across the cut, at an even and an odd place: no half of one is left.
    for (const shift of ['', 'x']) {
      page.tree = rows(1, () => shift + '😀'.repeat(BROWSER_SNAPSHOT_MAX / 2))
      const pairs = await read()
      expect(pairs.length).toBeLessThanOrEqual(BROWSER_SNAPSHOT_MAX)
      expect(pairs.endsWith(`😀\n${NOTE}`)).toBe(true)
    }
  })

  it(`keep the last ${BROWSER_LOG_LIMIT} console messages and network requests, without bodies`, async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    for (let n = 0; n < BROWSER_LOG_LIMIT + 5; n += 1) {
      page.emit('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: `line ${n}` }, { type: 'number', value: n }] })
      page.emit('Network.requestWillBeSent', { requestId: `r${n}`, request: { url: `${SITE}/api/${n}`, method: 'POST', postData: 'secret body' }, type: 'Fetch' })
      page.emit('Network.responseReceived', { requestId: `r${n}`, response: { status: 201 } })
    }
    page.emit('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: x is undefined' }, url: `${SITE}/app.js`, lineNumber: 9 } })
    const { messages } = json<{ messages: { level: string; text: string; source?: string }[] }>(await rpc.call('browser_console', { id }))
    expect(messages).toHaveLength(BROWSER_LOG_LIMIT)
    expect(messages[0]).toEqual({ level: 'log', text: 'line 6 6' })
    expect(messages.at(-1)).toEqual({ level: 'exception', text: 'TypeError: x is undefined', source: `${SITE}/app.js:10` })
    const { requests } = json<{ requests: Record<string, unknown>[] }>(await rpc.call('browser_network', { id }))
    expect(requests).toHaveLength(BROWSER_LOG_LIMIT)
    expect(requests[0]).toEqual({ method: 'POST', url: `${SITE}/api/5`, type: 'Fetch', status: 201 })
    expect(JSON.stringify(requests)).not.toContain('secret body')
  })
})

describe('taking a Browser over', () => {
  it("refuses every call after the user's click on the page, until they give it back; then the Session drives again", async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.input('mouseDown')
    expect(live.control(PROJECT, id)?.mode).toBe('user')
    expect(changes.at(-1)).toEqual([id, 'user'])
    for (const [name, args] of [
      ['browser_navigate', { id, url: `${SITE}/` }],
      ['browser_screenshot', { id }],
      ['browser_read', { id }],
    ] as const) {
      expect(refused(await rpc.call(name, args)), name).toContain(TAKEN_OVER)
    }
    // Still refused: nobody gave it back.
    expect(refused(await rpc.call('browser_console', { id }))).toContain('Return control to Claude')
    expect(live.giveBack(PROJECT, id)).toBe(true)
    expect(changes.at(-1)).toEqual([id, 'claude'])
    expect(json<{ url: string }>(await rpc.call('browser_navigate', { id, url: `${SITE}/again` })).url).toBe(`${SITE}/again`)
  })

  it('a key of the user takes it over too; a mouse move or a scroll does not', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.input('mouseMove')
    page.input('mouseWheel')
    expect(live.control(PROJECT, id)?.mode).toBe('claude')
    page.input('rawKeyDown')
    expect(live.control(PROJECT, id)?.mode).toBe('user')
  })

  it("the Session's own clicks and keys are not a takeover", async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('#field', {})
    json(await rpc.call('browser_click', { id, selector: '#field' }))
    json(await rpc.call('browser_type', { id, selector: '#field', text: 'x', submit: true }))
    expect(live.control(PROJECT, id)?.mode).toBe('claude')
  })

  it("a click of the user right after the Session's click answered takes it over", async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('#field', {})
    json(await rpc.call('browser_click', { id, selector: '#field' }))
    page.input('mouseDown')
    expect(live.control(PROJECT, id)?.mode).toBe('user')
  })

  it('the user taking it over in the middle of a call stops the events the call has not sent yet', async () => {
    const rpc = await connect()
    const { id, page } = await opened(rpc)
    page.elements.set('#field', {})
    // The user presses the frame's header (browser.control.take) while the Session's mouse moves.
    page.onCommand = (method, params) => {
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseMoved') live.takeOver(PROJECT, id)
    }
    expect(refused(await rpc.call('browser_click', { id, selector: '#field' }))).toContain(TAKEN_OVER)
    expect(page.commands('Input.dispatchMouseEvent').map((each) => each.type)).toEqual(['mouseMoved'])
    page.onCommand = undefined
    expect(live.giveBack(PROJECT, id)).toBe(true)
    // Between the check of the field and the typing.
    page.onCommand = (method) => {
      if (method === 'DOM.describeNode') live.takeOver(PROJECT, id)
    }
    expect(refused(await rpc.call('browser_type', { id, selector: '#field', text: 'x', submit: true }))).toContain(TAKEN_OVER)
    expect(page.elements.get('#field')!.typed).toBeUndefined()
  })

  it('another Session may not drive a Browser one drives', async () => {
    // A Browser of the user's: one Session may drive it, then no other while it does.
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-users', kind: 'browser', x: 0, y: 0, w: 640, h: 440, data: { profile: 'admin-aaaaaa' } } })
    drawBrowsers()
    expect((await (await connect()).call('browser_screenshot', { id: 'browser-users' })).isError).toBeFalsy()
    const other = await connect(context({ sessionId: () => 'sess-b' }))
    expect(refused(await other.call('browser_screenshot', { id: 'browser-users' }))).toMatch(/Another Session drives this Browser/)
    // A Browser one Session opened is never another Session's to drive (worfy-browser ticket 06).
    const { id } = await opened(await connect())
    expect(refused(await other.call('browser_screenshot', { id }))).toMatch(/opened by another Session/)
  })

  it('a Browser nobody drives is not taken over by a click', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-mine', kind: 'browser', x: 0, y: 0, w: 640, h: 440, data: { profile: 'admin-aaaaaa' } } })
    drawBrowsers()
    pages.get('browser-mine')!.input('mouseDown')
    expect(live.control(PROJECT, 'browser-mine')).toBeNull()
    expect(changes).toEqual([])
  })
})

describe('the words of a check that could not sign in', () => {
  it('are the same in the server, its instructions and the report of the Harness implementer', () => {
    const instructions = server.browserInstructions().replace(/\s+/g, ' ')
    const implementer = readFileSync(new URL('../../harness/agents/implementer.md', import.meta.url), 'utf8').replace(/\s+/g, ' ')
    for (const words of ['sign-in needed as <role>', 'sign-in expired in Browser profile <name>', `${SIGN_IN_EXPIRED} "<name>"`]) {
      expect(implementer, words).toContain(words)
      expect(instructions, words).toContain(words)
    }
  })
})

describe('the Browser server of a Session', () => {
  const request = (cwd: string, more: Partial<QueryRequest> = {}): QueryRequest => ({
    prompt: (async function* () {})(),
    cwd,
    resume: undefined,
    stderr: () => undefined,
    settings: DEFAULT_SETTINGS,
    canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'not in this test' }),
    ...more,
  })
  const options = (): Record<string, unknown> => (mocks.query.mock.calls.at(-1) as [{ options: Record<string, unknown> }])[0].options
  const canvas = { attachment: { server: { type: 'sdk', name: CANVAS_SERVER_NAME } as never, cardsDir: '/data/cards', instructions: 'canvas' }, observe: <T>(query: T) => query }

  it("is passed to a Session in a Project with the Profile's list naming worfy-canvas, with its instructions after the canvas ones", async () => {
    const { sdkQueryFactory } = await import('../../src/main/vendors/claude/query')
    await sdkQueryFactory(() => Promise.resolve(canvas), () => Promise.resolve(['qmd', CANVAS_SERVER_NAME]))(request(join(scratch, 'repo')))
    expect(options().mcpServers).toMatchObject({ [CANVAS_SERVER_NAME]: { name: CANVAS_SERVER_NAME }, [BROWSER_SERVER_NAME]: { type: 'sdk', name: BROWSER_SERVER_NAME } })
    expect((options().systemPrompt as { append: string }).append).toMatch(/^canvas\n[\s\S]*worfy-browser/)
  })

  const allowedServers = (): string[] => ((options().managedSettings as { allowedMcpServers: { serverName: string }[] }).allowedMcpServers ?? []).map((each) => each.serverName)

  it('lets worfy-browser into the managed list of allowed servers next to the server itself', async () => {
    const { sdkQueryFactory } = await import('../../src/main/vendors/claude/query')
    await sdkQueryFactory(() => Promise.resolve(canvas), () => Promise.resolve(['qmd', CANVAS_SERVER_NAME]))(request(join(scratch, 'repo')))
    expect(allowedServers()).toEqual(['qmd', CANVAS_SERVER_NAME, BROWSER_SERVER_NAME])
  })

  it('is passed to an unattended Session in Autopilot mode: only the profiles available to Autopilot exist for it (worfy-browser ticket 08)', async () => {
    profiles = [...profiles, { id: 'user-cccccc', name: 'user', origins: [SITE], autopilot: true }]
    const { sdkQueryFactory } = await import('../../src/main/vendors/claude/query')
    const { projectStore } = await import('../../src/main/projects/store')
    const asked: { autopilot?: boolean | undefined }[] = []
    const browser: BrowserResolver = (req) => {
      asked.push(req)
      return server.browserForSession(req, { projects: () => projectStore().list(), layout: context().layout, profiles: () => profiles, live })
    }
    await sdkQueryFactory(() => Promise.resolve(canvas), () => Promise.resolve(['qmd', CANVAS_SERVER_NAME]), { browser })(request(join(scratch, 'repo'), { unattended: true }))
    expect(asked.map((each) => each.autopilot)).toEqual([true])
    expect(allowedServers()).toEqual(['qmd', CANVAS_SERVER_NAME, BROWSER_SERVER_NAME])
    const rpc = await connectTo((options().mcpServers as Record<string, McpSdkServerConfigWithInstance>)[BROWSER_SERVER_NAME]!)
    expect(json<{ profiles: { id: string }[] }>(await rpc.call('browser_list')).profiles.map((each) => each.id)).toEqual(['user-cccccc'])
    // An attended Session of the same Project sees them all, as before.
    await sdkQueryFactory(() => Promise.resolve(canvas), () => Promise.resolve(['qmd', CANVAS_SERVER_NAME]), { browser })(request(join(scratch, 'repo')))
    expect(asked.map((each) => each.autopilot)).toEqual([true, false])
    const attended = await connectTo((options().mcpServers as Record<string, McpSdkServerConfigWithInstance>)[BROWSER_SERVER_NAME]!)
    expect(json<{ profiles: { id: string }[] }>(await attended.call('browser_list')).profiles.map((each) => each.id)).toEqual(['admin-aaaaaa', 'none-bbbbbb', 'user-cccccc'])
  })

  it('leaves worfy-browser out of the allowed servers when its server could not be made', async () => {
    const { sdkQueryFactory } = await import('../../src/main/vendors/claude/query')
    const failing = () => Promise.reject(new Error('no Browser today'))
    await sdkQueryFactory(() => Promise.resolve(canvas), () => Promise.resolve(['qmd', CANVAS_SERVER_NAME]), { browser: failing })(request(join(scratch, 'repo')))
    expect(options().mcpServers).toEqual({ [CANVAS_SERVER_NAME]: canvas.attachment.server })
    expect(allowedServers()).toEqual(['qmd', CANVAS_SERVER_NAME])
  })

  it("drives as the Session Claude Code names in its init message: the Browser it opens is that Session's", async () => {
    const init = { type: 'system', subtype: 'init', cwd: join(scratch, 'repo'), session_id: 'sdk-from-init', tools: [], mcp_servers: [], model: 'm', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', uuid: '00000000-0000-4000-8000-000000000b04' }
    mocks.query.mockReset().mockImplementation(() => {
      const messages = [init]
      return { [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve(messages.length > 0 ? { done: false, value: messages.shift() } : { done: true, value: undefined }) }) }
    })
    const { sdkQueryFactory } = await import('../../src/main/vendors/claude/query')
    const ctx = context()
    // The app's own resolver, with this test's Live Browsers and a Layout a window draws.
    const { projectStore } = await import('../../src/main/projects/store')
    const browser: BrowserResolver = (req) => server.browserForSession(req, { projects: () => projectStore().list(), layout: ctx.layout, profiles: () => profiles, live })
    const handle = (await sdkQueryFactory(() => Promise.resolve(canvas), () => Promise.resolve(['qmd', CANVAS_SERVER_NAME]), { browser })(request(join(scratch, 'repo')))) as AsyncIterable<unknown>
    const rpc = await connectTo((options().mcpServers as Record<string, McpSdkServerConfigWithInstance>)[BROWSER_SERVER_NAME]!)
    // Before Claude Code said who the Session is, there is no Session to open a Browser for.
    expect(refused(await rpc.call('browser_open', { profile: 'admin-aaaaaa' }))).toMatch(/no id yet/)
    for await (const message of handle) expect(message).toBe(init)
    const { id } = json<{ id: string }>(await rpc.call('browser_open', { profile: 'admin-aaaaaa' }))
    expect(browserNodes().find((node) => node.id === id)?.data.openedBy).toBe('sdk-from-init')
    expect(live.control(PROJECT, id)).toEqual({ mode: 'claude', sessionId: 'sdk-from-init' })
  })

  it('is not passed when the list leaves worfy-browser out', async () => {
    const { sdkQueryFactory } = await import('../../src/main/vendors/claude/query')
    await sdkQueryFactory(() => Promise.resolve(canvas), () => Promise.resolve(['qmd']))(request(join(scratch, 'repo')))
    expect(options()).not.toHaveProperty('mcpServers')
  })
})
