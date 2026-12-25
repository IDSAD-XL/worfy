// worfy's MCP servers for a Codex Session in a Project (worfy-multi-vendor ticket 33,
// src/main/vendors/codex/mcp.ts and the hunks of src/main/vendors/codex/session.ts that pass them on): the
// endpoint of src/main/mcp/http-server.ts, the Project's canvas and Browser bound as the Claude driver
// binds them, and the Profile's list naming `worfy-canvas`. The Session runs on the fake app-server
// (WORFY_CODEX=fake, which test/setup-contract.ts sets) under scriptNode() (test/script-node.ts), through
// the spawn stand-in of the session part, as in test/contract/codex-session.test.ts; what worfy sent is
// read from the fake's log (WORFY_CODEX_LOG). The tools are called over HTTP, as Codex calls them.
//
// profile_propose (worfy-profile-proposal ticket 04): the Codex driver hands the canvas the asker over the Session's own
// PermissionGate (src/main/agent/profile-change.ts), so a proposal made over the endpoint is a permission request of
// the Session, Accept writing the field through the real bin/profile-set of a sandbox Harness home; the thread's config
// lets Codex wait for it past its own limit of a tool call, and lets the call of profile_propose alone through unasked.
import { execFileSync, spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import type { BrowserProfile } from '../../src/shared/browser/profiles'
import { AUTOPILOT_ONLY } from '../../src/shared/browser/tools'
import { SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import type { LiveBrowsers } from '../../src/main/browser/live'
import { CardAsk } from '../../src/main/cards/ask'
import { sendFromCard } from '../../src/main/ipc/card-api'
import { LayoutStore } from '../../src/main/layout/store'
import { browserBindingForSession } from '../../src/main/mcp/browser-server'
import { canvasBindingForSession, NO_PROFILE_CHANGE_MESSAGE, PROFILE_PROPOSE_WAIT_MS } from '../../src/main/mcp/canvas-server'
import { startMcpHttpEndpoint, type McpHttpEndpoint } from '../../src/main/mcp/http-server'
import type { ProfileSetRunner } from '../../src/main/ipc/pipeline'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { toolUse } from '../../src/main/vendors/codex/items'
import { codexMcpSessions, type CodexMcpResolver } from '../../src/main/vendors/codex/mcp'
import type { PatchChangeKind } from '../../src/main/vendors/codex/protocol/ts/v2/PatchChangeKind'
import type { ThreadItem } from '../../src/main/vendors/codex/protocol/ts/v2/ThreadItem'
import { CODEX_COMPACT_PROMPT, codexSessions } from '../../src/main/vendors/codex/session'
import type { SessionHandle, SessionPart, SessionStart } from '../../src/main/vendors/session'
import type { SessionLaunch } from '../../src/main/agent/session-settings'
import { NODE } from '../harness-node'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
const PROJECT = 'demo-0a1b2c3d'
/** The thread the fake's scripts start. */
const THREAD = 'thr_fake_1'

/** How long the fake may take to send what a test waits for. */
const ANSWER_MS = ms(10_000)

/** A Browser profile the user did not mark «Available to Autopilot». */
const ADMIN: BrowserProfile = { id: 'admin-aaaaaa', name: 'admin', origins: ['https://site.example'], autopilot: false }

const roots: string[] = []
const handles: SessionHandle[] = []
const children: ChildProcess[] = []
const endpoints: McpHttpEndpoint[] = []
afterEach(async () => {
  for (const handle of handles.splice(0)) handle.close()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  for (const endpoint of endpoints.splice(0)) await endpoint.close()
  for (const root of roots.splice(0)) removeTestTree(root)
})

/** Waits until `check` holds, looking every 20 ms, for ANSWER_MS at most. */
async function eventually(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + ANSWER_MS
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`not in time: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

interface Logged {
  method?: string
  params?: Record<string, unknown>
}

/** A session part over the fake playing `script`, and what a test looks at. */
interface Fake {
  part: SessionPart
  root: string
  log: string
  /** The arguments and the environment each process was started with, in order. */
  launches: { args: readonly string[]; env: NodeJS.ProcessEnv }[]
  started: ChildProcess[]
  /** worfy's MCP servers of the Sessions started from now on. */
  mcp?: CodexMcpResolver
  requests: (method: string) => Logged[]
}

/** The test's environment without any spelling of NO_PROXY: what the fake gets of it is the test's to say. */
function baseEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'no_proxy'))
}

/** `env` goes on top of baseEnv(); with `spawnFails` the stand-in throws instead of starting the process. */
function fake(script: string, options: { env?: Record<string, string>; spawnFails?: boolean } = {}): Fake {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-mcp-'))
  roots.push(root)
  const log = join(root, 'codex.log')
  const launches: Fake['launches'] = []
  const started: ChildProcess[] = []
  const spawnProcess = (_file: string, args: readonly string[], spawnOptions: SpawnOptions): ChildProcess => {
    launches.push({ args, env: spawnOptions.env ?? {} })
    if (options.spawnFails === true) throw new Error('spawn EACCES')
    const child = spawn(scriptNode(), [...args], spawnOptions)
    children.push(child)
    started.push(child)
    return child
  }
  const part = codexSessions(() =>
    Promise.resolve({
      runtime: RUNTIME,
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...baseEnv(), WORFY_CODEX_SCRIPT: script, WORFY_CODEX_LOG: log, ...options.env },
      spawnProcess,
      log: () => undefined,
      ...(made.mcp === undefined ? {} : { mcp: made.mcp }),
    }),
  )
  const logged = (): Logged[] => {
    try {
      return readFileSync(log, 'utf8').trim().split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Logged)
    } catch {
      return []
    }
  }
  const made: Fake = { part, root, log, launches, started, requests: (method) => logged().filter((message) => message.method === method) }
  return made
}

/** What a Session gives its driver; approvals are never asked in these tests. */
function startOptions(at: Fake, unattended: boolean): SessionStart {
  return {
    cwd: at.root,
    settings: DEFAULT_SETTINGS,
    unattended,
    orchestrator: false,
    permissions: { ask: () => Promise.resolve(null), askQuestions: () => Promise.resolve({ outcome: 'cancelled' }) },
    refused: () => undefined,
    stderr: () => undefined,
    spawned: () => undefined,
  }
}

interface Live {
  handle: SessionHandle
  events: AgentEvent[]
  /** Settles when the events end: null when they ended, or the error they ended with. */
  ended: Promise<Error | null>
  until: (match: (event: AgentEvent) => boolean, what: string) => Promise<void>
}

async function live(at: Fake, options: { unattended?: boolean; resume?: string } = {}): Promise<Live> {
  const opts = startOptions(at, options.unattended ?? false)
  const handle = options.resume === undefined ? await at.part.start({ ...opts, sessionId: 'worfy-session-1' }) : await at.part.resume(options.resume, opts)
  handles.push(handle)
  const events: AgentEvent[] = []
  const ended = (async (): Promise<Error | null> => {
    try {
      for await (const event of handle.events) events.push(event)
      return null
    } catch (error) {
      return error as Error
    }
  })()
  const until = (match: (event: AgentEvent) => boolean, what: string): Promise<void> => eventually(() => events.some(match), `${what}; the events: ${JSON.stringify(events)}`)
  return { handle, events, ended, until }
}

const text = (value: string) => ({ type: 'text', text: value, text_elements: [] })
const isResult = (event: AgentEvent): boolean => event.type === 'result'
const isAccount = (event: AgentEvent): boolean => event.type === 'account'
const message = (value: string) => ({ text: value, attachments: [] })

/**
 * The Live Browsers of a Machine whose window shows no page: a Browser opens — its Node is made — and
 * the call then says it has no live page and takes the Node off again. Enough for the tools to show whom they act for.
 */
const pagelessLive = {
  asSession: (_session: string | null, run: () => Promise<unknown>) => run(),
  sessionDrives: () => undefined,
  sessionReleases: () => undefined,
  wake: () => Promise.resolve({ overLimit: false }),
  mayDrive: () => undefined,
  page: () => undefined,
  whenLive: () => Promise.resolve(undefined),
  control: () => null,
  shownHere: () => false,
  staysWithUser: () => false,
  forget: () => Promise.resolve(),
} as unknown as LiveBrowsers

interface Mcp {
  resolver: CodexMcpResolver
  store: LayoutStore
  cardsDir: string
  endpoint: McpHttpEndpoint
}

/**
 * The servers of a Session whose cwd is `root`, a Project's root; the data folder lies in it too. `profileSet`: the
 * bin/profile-set profile_propose runs (the app's when absent).
 */
async function mcpFor(root: string, listed: readonly string[] = ['worfy-canvas'], profiles: readonly BrowserProfile[] = [], profileSet?: ProfileSetRunner): Promise<Mcp> {
  const store = new LayoutStore(() => join(root, 'data'), { write: () => undefined })
  const projects = () => [{ id: PROJECT, name: 'demo', path: root }]
  const endpoint = await startMcpHttpEndpoint()
  endpoints.push(endpoint)
  const workflow = () => Promise.resolve({ epics: [], tickets: [], error: null })
  const resolver = codexMcpSessions({
    canvas: (request) => canvasBindingForSession(request, { projects, dataDir: () => join(root, 'data'), layout: store, workflow, ...(profileSet === undefined ? {} : { profileSet }) }),
    browser: (request) => browserBindingForSession(request, { projects, layout: store, profiles: () => profiles, live: pagelessLive }),
    allowlist: () => Promise.resolve(listed),
    endpoint: () => Promise.resolve(endpoint),
  })
  return { resolver, store, cardsDir: join(root, 'data', 'cards'), endpoint }
}

interface Server {
  url: string
  bearer_token_env_var: string
  tool_timeout_sec?: number
  tools?: Record<string, { approval_mode?: string }>
}

/**
 * Codex's own limit of one MCP tool call when the server's config names none: "the default 60s per-tool timeout"
 * (`mcp_servers.<id>.tool_timeout_sec`, Codex's configuration reference; DEFAULT_TOOL_TIMEOUT of codex-rs 0.166.0).
 */
// unscaled: Codex's own default limit of a tool call, a product number, not a limit of this test
const CODEX_DEFAULT_TOOL_TIMEOUT_SEC = 60

/**
 * What worfy-canvas has beyond its URL and token: a limit of a tool call no shorter than profile_propose's wait, and
 * the call of profile_propose — that tool only — never asked of the person (`approve`: Codex's mode that never asks).
 */
const CANVAS_KEYS = { tool_timeout_sec: expect.any(Number), tools: { profile_propose: { approval_mode: 'approve' } } }

/** The servers thread/start (or thread/resume) named, by name. */
const serversOf = (request: Logged | undefined): Record<string, Server> =>
  Object.fromEntries(
    Object.entries((request?.params?.config ?? {}) as Record<string, Server>)
      .filter(([key]) => key.startsWith('mcp_servers.'))
      .map(([key, value]) => [key.replace(/^mcp_servers\./, ''), value]),
  )

interface Called {
  status: number
  body: { result?: { content?: { text: string }[]; tools?: { name: string }[]; isError?: boolean } } | null
}

const call = async (url: string, token: string | undefined, method: string, params: unknown = {}): Promise<Called> => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = await response.text()
  return { status: response.status, body: body === '' ? null : (JSON.parse(body) as Called['body']) }
}

const toolText = (called: Called): string => called.body?.result?.content?.[0]?.text ?? ''

describe('a Codex Session: worfy\'s MCP servers', () => {
  it('starts the thread with worfy-canvas and worfy-browser: their URLs and the token\'s variable in config, the token only in the process\'s environment', async () => {
    const withMcp = fake('turn')
    const mcp = await mcpFor(withMcp.root)
    withMcp.mcp = mcp.resolver
    const session = await live(withMcp)
    await session.until(isAccount, 'account')
    const [start] = withMcp.requests('thread/start')
    expect(start?.params).toMatchObject({ cwd: withMcp.root, approvalPolicy: 'never', sandbox: 'danger-full-access' })
    expect(Object.keys(start?.params?.config as object).sort()).toEqual(['compact_prompt', 'mcp_servers.worfy-browser', 'mcp_servers.worfy-canvas'])
    const servers = serversOf(start)
    for (const [name, server] of Object.entries(servers)) {
      // worfy-canvas also gets the keys of profile_propose (worfy-profile-proposal ticket 04): CANVAS_KEYS.
      expect(server).toEqual({ url: expect.stringMatching(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/mcp/${name}$`)), bearer_token_env_var: 'WORFY_MCP_TOKEN', ...(name === 'worfy-canvas' ? CANVAS_KEYS : {}) })
    }
    // The instructions a Claude Session gets in its system prompt: where the Cards go, how the Browser is driven.
    expect(start?.params?.developerInstructions).toContain(mcp.cardsDir)
    expect(start?.params?.developerInstructions).toMatch(/browser_open/)
    const [launch] = withMcp.launches
    const token = launch?.env.WORFY_MCP_TOKEN
    expect(token).toMatch(/^[\w-]{43}$/)
    // Nowhere else: not in the arguments, not in what worfy sent the app-server (the fake's log file).
    expect(launch?.args.join(' ')).not.toContain(token)
    expect(readFileSync(withMcp.log, 'utf8')).not.toContain(token)
    const canvas = await call(servers['worfy-canvas']!.url, token, 'tools/list')
    expect(canvas.body?.result?.tools?.map((tool) => tool.name)).toContain('create_card')
    const browser = await call(servers['worfy-browser']!.url, token, 'tools/list')
    expect(browser.body?.result?.tools?.map((tool) => tool.name)).toContain('browser_open')
  })

  it('reaches the endpoint past the user\'s proxy: 127.0.0.1 and localhost join NO_PROXY and no_proxy, the user\'s entries and proxy kept', async () => {
    const withMcp = fake('turn', { env: { HTTP_PROXY: 'http://proxy.example:3128', ALL_PROXY: 'socks5://proxy.example:1080', NO_PROXY: 'corp.example' } })
    withMcp.mcp = (await mcpFor(withMcp.root)).resolver
    await (await live(withMcp)).until(isAccount, 'account')
    const [launch] = withMcp.launches
    expect(launch?.env).toMatchObject({
      HTTP_PROXY: 'http://proxy.example:3128',
      ALL_PROXY: 'socks5://proxy.example:1080',
      NO_PROXY: 'corp.example,127.0.0.1,localhost',
      // The lowercase spelling, which curl and others read first, gets the user's list too.
      no_proxy: 'corp.example,127.0.0.1,localhost',
    })
    // The endpoint's URLs name a host on that list.
    expect(new URL(serversOf(withMcp.requests('thread/start')[0])['worfy-canvas']!.url).hostname).toBe('127.0.0.1')
  })

  it('a tool call through the endpoint creates a Card next to the Session\'s Node, as for Claude', async () => {
    const withMcp = fake('turn')
    const mcp = await mcpFor(withMcp.root)
    withMcp.mcp = mcp.resolver
    // The Session's Node, by the id the thread's init gives: new Nodes go next to it.
    mcp.store.apply(PROJECT, { op: 'create', node: { id: 'session-node', kind: 'session', x: 1000, y: 2000, w: 400, h: 300, data: { sessionId: THREAD } } })
    const session = await live(withMcp)
    await session.handle.send(message('Make a clock'))
    await session.until(isResult, 'the result')
    const token = withMcp.launches[0]?.env.WORFY_MCP_TOKEN
    const created = await call(serversOf(withMcp.requests('thread/start')[0])['worfy-canvas']!.url, token, 'tools/call', { name: 'create_card', arguments: { title: 'Clock' } })
    expect(created.status).toBe(200)
    const card = JSON.parse(toolText(created) || '{}') as { id: string; folder: string; x: number; y: number }
    expect(card.folder).toBe(join(mcp.cardsDir, card.id))
    expect(existsSync(card.folder)).toBe(true)
    const node = mcp.store.get(PROJECT).layout.nodes.find((each) => each.id === card.id)
    expect(node).toMatchObject({ kind: 'card', data: { title: 'Clock' } })
    // Placed near the Session's Node, not at the origin: the tools know the Session's thread.
    expect(Math.abs(card.x - 1000) + Math.abs(card.y - 2000)).toBeLessThan(1500)
  })

  it('a Browser the Session opens through the endpoint names the Session\'s thread as its opener', async () => {
    const withMcp = fake('turn')
    const mcp = await mcpFor(withMcp.root, ['worfy-canvas'], [ADMIN])
    withMcp.mcp = mcp.resolver
    const session = await live(withMcp)
    // Each turn's init names the thread the tools act for.
    await session.handle.send(message('Check the site'))
    await session.until(isResult, 'the result')
    const made: unknown[] = []
    mcp.store.onChange(({ op }) => {
      if (op.op === 'create') made.push(op.node)
    })
    const opened = await call(serversOf(withMcp.requests('thread/start')[0])['worfy-browser']!.url, withMcp.launches[0]?.env.WORFY_MCP_TOKEN, 'tools/call', { name: 'browser_open', arguments: { profile: ADMIN.id } })
    // No window draws it in this test, so the call ends there; the Node was made first, and is gone after.
    expect(toolText(opened)).toMatch(/has no live page/)
    expect(made).toMatchObject([{ kind: 'browser', data: { profile: ADMIN.id, openedBy: THREAD } }])
    expect(mcp.store.get(PROJECT).layout.nodes.filter((node) => node.kind === 'browser')).toEqual([])
  })

  it('an unattended Session knows only the Browser profiles marked for Autopilot (ADR-0078): browser_open of another is refused', async () => {
    const withMcp = fake('turn')
    const mcp = await mcpFor(withMcp.root, ['worfy-canvas'], [ADMIN])
    withMcp.mcp = mcp.resolver
    const session = await live(withMcp, { unattended: true })
    await session.handle.send(message('Check the site'))
    await session.until(isResult, 'the result')
    const url = serversOf(withMcp.requests('thread/start')[0])['worfy-browser']!.url
    const opened = await call(url, withMcp.launches[0]?.env.WORFY_MCP_TOKEN, 'tools/call', { name: 'browser_open', arguments: { profile: ADMIN.id } })
    expect(opened.body?.result?.isError).toBe(true)
    expect(toolText(opened)).toContain(`Browser profile ${ADMIN.id} ("admin") ${AUTOPILOT_ONLY}`)
    expect(mcp.store.get(PROJECT).layout.nodes.filter((node) => node.kind === 'browser')).toEqual([])
  })

  it('resumes the thread with the servers and a new token; the old one no longer opens anything', async () => {
    const first = fake('turn')
    const mcp = await mcpFor(first.root)
    first.mcp = mcp.resolver
    const one = await live(first)
    await one.until(isAccount, 'account')
    const oldToken = first.launches[0]?.env.WORFY_MCP_TOKEN
    const servers = serversOf(first.requests('thread/start')[0])
    one.handle.close()
    expect((await call(servers['worfy-canvas']!.url, oldToken, 'tools/list')).status).toBe(401)
    const second = fake('resume')
    second.mcp = mcp.resolver
    // The same Project folder as the first process: a Session resumed where it ran.
    const two = await live({ ...second, root: first.root }, { resume: THREAD })
    await two.until(isAccount, 'account')
    const [resume] = second.requests('thread/resume')
    expect(resume?.params).toMatchObject({ threadId: THREAD, cwd: first.root })
    expect(serversOf(resume)).toEqual(servers)
    const newToken = second.launches[0]?.env.WORFY_MCP_TOKEN
    expect(newToken).not.toBe(oldToken)
    expect((await call(servers['worfy-canvas']!.url, newToken, 'tools/list')).status).toBe(200)
    expect((await call(servers['worfy-canvas']!.url, oldToken, 'tools/list')).status).toBe(401)
    expect((await call(servers['worfy-canvas']!.url, undefined, 'tools/list')).status).toBe(401)
  })

  it('the token ends when the process dies', async () => {
    const withMcp = fake('turn')
    withMcp.mcp = (await mcpFor(withMcp.root)).resolver
    const session = await live(withMcp)
    await session.until(isAccount, 'account')
    const token = withMcp.launches[0]?.env.WORFY_MCP_TOKEN
    const url = serversOf(withMcp.requests('thread/start')[0])['worfy-canvas']!.url
    expect((await call(url, token, 'tools/list')).status).toBe(200)
    withMcp.started[0]!.kill('SIGKILL')
    expect(await session.ended).toBeInstanceOf(Error)
    expect((await call(url, token, 'tools/list')).status).toBe(401)
  })

  it('the token ends when the app-server cannot be started', async () => {
    const withMcp = fake('turn', { spawnFails: true })
    const mcp = await mcpFor(withMcp.root)
    withMcp.mcp = mcp.resolver
    await expect(live(withMcp)).rejects.toThrow()
    const token = withMcp.launches[0]?.env.WORFY_MCP_TOKEN
    expect(token).toMatch(/^[\w-]{43}$/)
    expect((await call(`http://127.0.0.1:${mcp.endpoint.port}/mcp/worfy-canvas`, token, 'tools/list')).status).toBe(401)
  })

  it('without worfy-canvas in the Profile\'s list, or outside every Project, the thread starts as before: no servers, no token, the environment untouched', async () => {
    const withMcp = fake('turn', { env: { NO_PROXY: 'corp.example' } })
    withMcp.mcp = (await mcpFor(withMcp.root, ['qmd'])).resolver
    await (await live(withMcp)).until(isAccount, 'account')
    expect(withMcp.requests('thread/start').map((request) => request.params)).toEqual([
      { cwd: withMcp.root, approvalPolicy: 'never', sandbox: 'danger-full-access', config: { compact_prompt: CODEX_COMPACT_PROMPT } },
    ])
    expect(withMcp.launches[0]?.env.WORFY_MCP_TOKEN).toBeUndefined()
    expect(withMcp.launches[0]?.env.NO_PROXY).toBe('corp.example')
    expect(withMcp.launches[0]?.env.no_proxy).toBeUndefined()

    const noProject = fake('turn')
    // The Project is a folder inside the Session's cwd, so the cwd is in no Project.
    noProject.mcp = (await mcpFor(join(noProject.root, 'another-project'))).resolver
    await (await live(noProject)).until(isAccount, 'account')
    expect(noProject.requests('thread/start').map((request) => request.params)).toEqual([
      { cwd: noProject.root, approvalPolicy: 'never', sandbox: 'danger-full-access', config: { compact_prompt: CODEX_COMPACT_PROMPT } },
    ])
    expect(noProject.launches[0]?.env.WORFY_MCP_TOKEN).toBeUndefined()
  })

  it('a Card the Codex Session wrote names it the last editor, and the Card\'s session.ask reaches that Session', async () => {
    const withMcp = fake('card-edit')
    const mcp = await mcpFor(withMcp.root)
    withMcp.mcp = mcp.resolver
    mcp.store.apply(PROJECT, { op: 'create', node: { id: 'card-1', kind: 'card', x: 0, y: 0, w: 360, h: 280, data: { title: 'Clock' } } })
    const registry = new SessionRegistry(withMcp.part)
    const events: AgentEvent[] = []
    const session = registry.start(withMcp.root, undefined, (_id, event) => events.push(event), DEFAULT_SETTINGS)
    try {
      await eventually(() => session.state === 'idle', 'the Session is idle')
      session.send('Make the clock Card')
      await eventually(() => events.some(isResult), 'the first turn ends')
      // The fileChange into data/cards/card-1/ made the thread the Card's last editor.
      expect(mcp.store.get(PROJECT).layout.nodes.find((node) => node.id === 'card-1')?.data.lastEditor).toBe(THREAD)

      const ask = new CardAsk({
        nodes: (projectId) => mcp.store.get(projectId).layout.nodes,
        sessions: () => registry.list(),
        orchestrator: () => Promise.reject(new Error('the Orchestrator is not the recipient here')),
        cardTitle: () => Promise.resolve('Clock'),
        refuseUnattended: () => undefined,
        send: (sessionId, value) => sendFromCard(registry, sessionId, value),
      })
      const prepared = await ask.prepare(PROJECT, 'card-1', 'Make it tick')
      expect(prepared.recipientLabel).toBe('Session thr_fake, which last edited this Card')
      expect(ask.finish(PROJECT, prepared.askId, true)).toEqual({ sent: true, recipient: 'session' })
      await eventually(() => withMcp.requests('turn/start').length === 2, 'the message reaches Codex')
      expect(withMcp.requests('turn/start')[1]?.params).toMatchObject({ threadId: THREAD, input: [text('Message from Card "Clock" (card-1):\n\nMake it tick')] })
    } finally {
      registry.closeAll()
    }
  })

  // worfy-polish ticket 284: the change names the file by where it was, and where it moves it to beside it. Not played by
  // the fake: no recording of the pinned Codex has a move, so its events are what the driver makes of one (items.ts).
  it('a Codex Session that moves a file into a Card\'s folder becomes the Card\'s last editor, as one that writes there', async () => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-move-'))
    roots.push(root)
    const mcp = await mcpFor(root)
    const cards = ['card-1', 'card-2', 'card-3']
    for (const id of cards) mcp.store.apply(PROJECT, { op: 'create', node: { id, kind: 'card', x: 0, y: 0, w: 360, h: 280, data: { title: id } } })
    const session = await mcp.resolver({ cwd: root, resume: undefined, unattended: false })
    const change = (path: string, kind: PatchChangeKind): AgentEvent => toolUse({ type: 'fileChange', id: path, status: 'inProgress', changes: [{ path, kind, diff: '' }] } as ThreadItem)!
    async function* events(): AsyncGenerator<AgentEvent> {
      yield { type: 'init', sdkSessionId: THREAD } as AgentEvent
      // Into card-1, by an absolute path; within the Project; out of card-3.
      yield change(join(root, 'clock.html'), { type: 'update', move_path: join(mcp.cardsDir, 'card-1', 'index.html') })
      yield change('notes.md', { type: 'update', move_path: 'docs/notes.md' })
      yield change(join('data', 'cards', 'card-3', 'old.html'), { type: 'update', move_path: 'old.html' })
    }
    const seen: string[] = []
    for await (const event of session!.observe({ events: events(), close: () => undefined } as unknown as SessionHandle).events) seen.push(event.type)
    expect(seen).toEqual(['init', 'tool_use', 'tool_use', 'tool_use'])
    expect(mcp.store.get(PROJECT).layout.nodes.map((node) => [node.id, node.data.lastEditor])).toEqual([['card-1', THREAD], ['card-2', undefined], ['card-3', THREAD]])
  })
})

// --- profile_propose (worfy-profile-proposal ticket 04) ---------------------------------------------------------

const BIN = join(REPO, 'harness', 'bin')
const PROPOSAL = { field: 'workflow.ci_check', value: 'ci-ok', reason: 'land merges nothing without it; the current value names no check' }
const SANDBOX_PROFILE = {
  schema: 2,
  name: 'demo',
  title: 'Demo',
  mode: 'full',
  commands: { test: 'make test', verify: 'make check' },
  tickets: { path: '.scratch/<epic>/issues/NN-*.md', branch: '<epic>/<NN>' },
  workflow: { finish: 'pr-green-ci', folder: null, ci_check: 'ci-old' },
  review: { lenses: ['correctness'] },
  github: { account: 'demo-bot' },
}

/** The registries of the Sessions below; closed before the hooks above end the processes and remove the folders. */
const registries: SessionRegistry[] = []
afterEach(() => {
  for (const registry of registries.splice(0)) registry.closeAll()
})

type PermissionRequest = Extract<AgentEvent, { type: 'permission_request' }>
type ToolAnswer = { result?: { content?: { text?: string }[]; isError?: boolean } } | null

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' })
}

/** The Profile of the Project at `repo` in a sandbox Harness home, and the real bin/profile-set and bin/profile over it. */
interface Sandbox {
  profileSet: ProfileSetRunner
  /** What bin/profile prints of `field`. */
  field: (field: string) => string
  /** The text of profile.json. */
  text: () => string
}

function sandboxProfile(repo: string): Sandbox {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-codex-propose-')))
  roots.push(scratch)
  const harnessHome = join(scratch, 'hh')
  const projectDir = join(harnessHome, 'projects', 'demo')
  mkdirSync(join(scratch, 'home'), { recursive: true })
  mkdirSync(join(harnessHome, 'gate'), { recursive: true })
  mkdirSync(projectDir, { recursive: true })
  git(repo, 'init', '-q')
  // The spelling from disk, as bin/profile resolves `-C` (a short 8.3 name of a Windows temp folder is expanded).
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: realpathSync.native(repo), profile: 'demo' }] }))
  const profileJson = join(projectDir, 'profile.json')
  writeFileSync(profileJson, `${JSON.stringify(SANDBOX_PROFILE, null, 2)}\n`)
  writeFileSync(join(projectDir, 'rules.md'), '# demo rules\n')
  git(harnessHome, 'init', '-q')
  git(harnessHome, 'add', '-A')
  git(harnessHome, 'commit', '-q', '-m', 'init')
  // The temporary homes only: nothing of the machine's registry or profiles.
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: join(scratch, 'home'), USERPROFILE: join(scratch, 'home'), HARNESS_HOME: harnessHome }
  delete env.CLAUDE_GATE_CONFIG
  delete env.CLAUDE_PROFILES_DIR
  delete env.EVAL_HARNESS_HOME
  delete env.ELECTRON_RUN_AS_NODE
  const profileSet: ProfileSetRunner = (args, stdin) =>
    new Promise((done, fail) => {
      const child = spawn(NODE, [join(BIN, 'profile-set'), ...args], { env, windowsHide: true })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
      child.on('error', fail)
      child.on('close', (code) => done({ code, stdout, stderr }))
      child.stdin.end(stdin ?? '')
    })
  return {
    profileSet,
    field: (field) => spawnSync(NODE, [join(BIN, 'profile'), '-C', repo, '--field', field], { env, encoding: 'utf8', windowsHide: true }).stdout.trim(),
    text: () => readFileSync(profileJson, 'utf8'),
  }
}

interface Proposing {
  withMcp: Fake
  sandbox: Sandbox
  session: ReturnType<SessionRegistry['start']>
  /** Every event of the Session, as its window gets them. */
  events: AgentEvent[]
  /** The thread's worfy-canvas, as thread/start gave it to Codex. */
  canvas: Server
  /** profile_propose over the endpoint, as Codex calls it, with the token of the Session's process. */
  propose: (signal?: AbortSignal) => Promise<ToolAnswer>
}

/**
 * A Session of the sandbox Project through the app's SessionRegistry over the Codex driver on the fake app-server,
 * the canvas the app's canvasBindingForSession, once its thread has started.
 */
async function proposing(launch?: SessionLaunch): Promise<Proposing> {
  const withMcp = fake('turn')
  const sandbox = sandboxProfile(withMcp.root)
  withMcp.mcp = (await mcpFor(withMcp.root, ['worfy-canvas'], [], sandbox.profileSet)).resolver
  const registry = new SessionRegistry(withMcp.part)
  const events: AgentEvent[] = []
  registries.push(registry)
  const session = registry.start(withMcp.root, undefined, (_id, event) => events.push(event), DEFAULT_SETTINGS, launch)
  await eventually(() => withMcp.requests('thread/start').length === 1 && session.state === 'idle', 'the thread starts')
  const canvas = serversOf(withMcp.requests('thread/start')[0])['worfy-canvas']!
  const token = withMcp.launches[0]?.env.WORFY_MCP_TOKEN
  const propose = async (signal?: AbortSignal): Promise<ToolAnswer> => {
    const response = await fetch(canvas.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'profile_propose', arguments: PROPOSAL } }),
      ...(signal === undefined ? {} : { signal }),
    })
    const body = await response.text()
    return body === '' ? null : (JSON.parse(body) as ToolAnswer)
  }
  return { withMcp, sandbox, session, events, canvas, propose }
}

const requestsOf = (events: readonly AgentEvent[]): PermissionRequest[] => events.filter((event): event is PermissionRequest => event.type === 'permission_request')
const answerText = (answer: ToolAnswer): string => (answer?.result?.content ?? []).map((part) => part.text ?? '').join('')

/** The one open request of the Session once it is there. */
async function opened(at: Proposing): Promise<PermissionRequest> {
  await vi.waitFor(() => expect(requestsOf(at.events)).toHaveLength(1), { timeout: ANSWER_MS })
  return requestsOf(at.events)[0]!
}

describe('profile_propose in a Codex Session asks on the Session\'s own gate', () => {
  it('a proposal is a permission request with Accept and Decline; Accept writes the field into the Profile', async () => {
    const at = await proposing()
    const answer = at.propose()
    const request = await opened(at)

    expect(request).toMatchObject({ toolName: 'profile_propose', title: 'Agent proposes workflow.ci_check = ci-ok', description: PROPOSAL.reason })
    expect(request.input).toEqual({ field: 'workflow.ci_check', current: 'ci-old', proposed: 'ci-ok', reason: PROPOSAL.reason })
    // The buttons of the card: Accept and Decline, never an Always allow.
    expect(request.options.map((option) => option.label)).toEqual(['Accept', 'Decline'])
    expect(request.options.map((option) => option.kind)).toEqual(['allow', 'deny'])
    expect(at.session.answerPermission(request.requestId, 'allow')).toBe(true)

    const result = await answer
    expect(result?.result?.isError).not.toBe(true)
    expect(answerText(result)).toBe('Written: workflow.ci_check = ci-ok')
    expect(at.sandbox.field('workflow.ci_check')).toBe('ci-ok')
  })

  it('a proposal whose caller is not known outlives the end of a turn, and goes at Interrupt of a later one (worfy-polish ticket 408)', async () => {
    const at = await proposing()
    const answer = at.propose()
    const request = await opened(at)
    const turns = (): number => at.events.filter((event) => event.type === 'result').length
    at.session.send('Say hello')
    await vi.waitFor(() => expect(turns()).toBe(1), { timeout: ANSWER_MS })
    await vi.waitFor(() => expect(at.session.state).toBe('idle'), { timeout: ANSWER_MS })
    expect(at.session.openRequests().map((open) => open.requestId)).toEqual([request.requestId])
    at.session.send('And again')
    expect(at.session.state).toBe('needs_permission')
    await at.session.interrupt()
    expect(at.session.openRequests()).toEqual([])
    expect(answerText(await answer)).toMatch(/^No answer/u)
  })

  it('Codex lets the call of profile_propose through unasked — that tool only: no other tool and no default of the server is named', async () => {
    const at = await proposing()
    expect(at.canvas.tools).toEqual({ profile_propose: { approval_mode: 'approve' } })
    expect(Object.keys(at.canvas)).not.toContain('default_tools_approval_mode')
    // The Browser's server keeps Codex's own approvals.
    const browser = serversOf(at.withMcp.requests('thread/start')[0])['worfy-browser']
    expect(browser === undefined ? undefined : Object.keys(browser).sort()).toEqual(['bearer_token_env_var', 'url'])
  })

  it('the agent cancels the call: the card closes, and a late Accept finds no request and writes nothing', async () => {
    const at = await proposing()
    const before = at.sandbox.text()
    const call = new AbortController()
    const answer = at.propose(call.signal)
    answer.catch(() => undefined)
    const request = await opened(at)
    call.abort()

    await expect(answer).rejects.toThrow()
    await vi.waitFor(() => expect(at.events).toContainEqual(expect.objectContaining({ type: 'permission_resolved', requestId: request.requestId, decision: 'cancelled' })), { timeout: ANSWER_MS })
    expect(at.session.openRequests()).toEqual([])
    expect(at.session.answerPermission(request.requestId, 'allow')).toBe(false)
    expect(at.sandbox.text()).toBe(before)
  })

  it('a wait past Codex\'s default limit of a tool call does not end the call: the thread raises the limit for worfy-canvas, and the card still answers after it', async () => {
    const at = await proposing()
    // Codex waits for the tool at least as long as the tool waits for the owner, which is more than its default.
    expect(at.canvas.tool_timeout_sec).toBeGreaterThan(PROFILE_PROPOSE_WAIT_MS / 1000)
    expect(PROFILE_PROPOSE_WAIT_MS / 1000).toBeGreaterThan(CODEX_DEFAULT_TOOL_TIMEOUT_SEC)

    // The app's clock, which the tool's own wait runs on, moves past the default limit while the card is open.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    try {
      const answer = at.propose()
      let settled = false
      void answer.finally(() => (settled = true)).catch(() => undefined)
      const request = await opened(at)
      await vi.advanceTimersByTimeAsync((CODEX_DEFAULT_TOOL_TIMEOUT_SEC + 1) * 1000)
      expect(settled).toBe(false)
      expect(at.session.openRequests().map((open) => open.requestId)).toEqual([request.requestId])

      at.session.answerPermission(request.requestId, 'allow')
      expect(answerText(await answer)).toBe('Written: workflow.ci_check = ci-ok')
      expect(at.sandbox.field('workflow.ci_check')).toBe('ci-ok')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('where nobody accepts a proposal, a Codex Session shows no card', () => {
  it('an unattended Session: the tool refuses with what to do instead, and no permission_request goes out', async () => {
    const at = await proposing({ unattended: true })
    const before = at.sandbox.text()
    const result = await at.propose()

    expect(result?.result?.isError).toBe(true)
    expect(answerText(result)).toBe(NO_PROFILE_CHANGE_MESSAGE)
    expect(requestsOf(at.events)).toEqual([])
    expect(at.sandbox.text()).toBe(before)
  })

  it('a Product Session: the refusal of the tool, and no permission_request', async () => {
    const at = await proposing({ unattended: false, kind: 'product' })
    const before = at.sandbox.text()
    const result = await at.propose()

    expect(result?.result?.isError).toBe(true)
    expect(answerText(result)).toBe(NO_PROFILE_CHANGE_MESSAGE)
    expect(requestsOf(at.events)).toEqual([])
    expect(at.sandbox.text()).toBe(before)
  })
})
