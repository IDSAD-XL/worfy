// profile_propose in a Claude Code Session (worfy-profile-proposal ticket 03; spec D1, D2): the Claude driver builds the
// asker of the tool over the Session's own PermissionGate (src/main/agent/profile-change.ts) and the query hands it to
// the Session's canvas. A proposal is a `permission_request` of the Session with two answers, Accept and Decline, and
// no Always allow; Accept writes the field through the real bin/profile-set of a temporary Harness home, Decline and a
// closed Session write nothing. The question goes to the gate itself, past canUseTool: an Always allow of the tool
// call, the permission mode and an unattended Session's policy never answer it; an unattended Session and a Product
// Session get no card at all. The tool call itself passes canUseTool without a card of its own, so a proposal is one
// card. The agent's cancel of the call reaches the tool through the SDK server Claude Code connects to, and closes
// the card.
//
// The Session is the app's: SessionRegistry over the Claude driver and sdkQueryFactory with the real canvasForSession
// of the sandbox Project; only query() is the fake agent's. The fake agent calls no MCP tool, so the test calls
// profile_propose on the very SDK server the driver put into the Session's `mcpServers`, as Claude Code would.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import type { QueryFactory, Session, SessionRegistry } from '../../src/main/agent/session'
import type { SessionLaunch } from '../../src/main/agent/session-settings'
import type { CanvasDeps, CanvasLayout } from '../../src/main/mcp/canvas-server'
import type { PermissionAsker, SessionPart } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS, type PermissionModeChoice } from '../../src/shared/agent/settings'
import { CANVAS_SERVER_NAME } from '../../src/shared/canvas/tools'
import { NODE } from '../harness-node'
import { removeTestTree } from '../remove'

const mocks = vi.hoisted(() => ({ agentEnv: vi.fn() }))

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/nowhere' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {},
  shell: {},
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))
vi.mock('../../src/main/agent/env', () => ({ agentEnv: mocks.agentEnv }))

const { SessionRegistry: Registry } = await import('../../src/main/agent/session')
const { canvasForSession, NO_PROFILE_CHANGE_MESSAGE, PROFILE_CHANGE_DECLINED, PROFILE_CHANGE_NO_ANSWER } = await import('../../src/main/mcp/canvas-server')
const { sdkQueryFactory } = await import('../../src/main/vendors/claude/query')
const { claudeCanUseTool, claudeSessions } = await import('../../src/main/vendors/claude/session')

type Run = { code: number | null; stdout: string; stderr: string }
type PermissionRequest = Extract<AgentEvent, { type: 'permission_request' }>
type PermissionCall = Extract<FakeCall, { kind: 'permission' }>
type CallResult = { content: { type: string; text?: string }[]; isError?: boolean }

const BIN = join(process.cwd(), 'harness', 'bin')
const PROJECT = 'demo-0a1b2c3d'
const PROPOSE_CALL = `mcp__${CANVAS_SERVER_NAME}__profile_propose`
const PROPOSAL = { field: 'workflow.ci_check', value: 'ci-ok', reason: 'land merges nothing without it; the current value names no check' }

const PROFILE = {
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

/** Another canvas tool, and what an agent calls it with. */
const CREATE_CARD_CALL = `mcp__${CANVAS_SERVER_NAME}__create_card`
const CREATE_CARD = { title: 'Merge checks' }

/**
 * One init line, then one tool call that asks canUseTool, then the end of the turn. `bypassImmune`: the call asks in
 * Bypass permissions too — the mode an unattended Session is forced into —, as Claude Code does for a few of its checks.
 */
const toolScript = (toolName: string, input: Record<string, unknown>, bypassImmune = false): Record<string, unknown>[] => [
  { fake: 'wait_message' },
  {
    type: 'system',
    subtype: 'init',
    cwd: '{{cwd}}',
    session_id: '{{session}}',
    tools: [toolName],
    mcp_servers: [],
    model: 'claude-haiku-4-5-20251001',
    permissionMode: 'default',
    slash_commands: [],
    apiKeySource: 'none',
    claude_code_version: '2.1.289',
    uuid: '00000000-0000-4000-8000-000000000001',
  },
  { fake: 'permission', toolName, toolUseId: 'toolu_fake_tool_1', input, ...(bypassImmune ? { bypassImmune: true } : {}) },
  {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'Proposed',
    total_cost_usd: 0.001,
    duration_ms: 10,
    duration_api_ms: 5,
    num_turns: 1,
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    modelUsage: {},
    permission_denials: [],
    terminal_reason: 'completed',
    stop_reason: 'end_turn',
    session_id: '{{session}}',
    uuid: '00000000-0000-4000-8000-000000000002',
  },
]

let scratch: string
let harnessHome: string
let repo: string
let profileJson: string
let scripts: string
let registries: SessionRegistry[]
let clients: Client[]

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' })
}

/** The temporary homes, and nothing of the machine's registry or profiles. */
function harnessEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: join(scratch, 'home'), USERPROFILE: join(scratch, 'home'), HARNESS_HOME: harnessHome }
  delete env.CLAUDE_GATE_CONFIG
  delete env.CLAUDE_PROFILES_DIR
  delete env.EVAL_HARNESS_HOME
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

/** The real bin/profile-set of the sandbox Harness home. */
const profileSet = (args: readonly string[], stdin?: string): Promise<Run> =>
  new Promise((done, fail) => {
    const child = spawn(NODE, [join(BIN, 'profile-set'), ...args], { env: harnessEnv(), windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', fail)
    child.on('close', (code) => done({ code, stdout, stderr }))
    child.stdin.end(stdin ?? '')
  })

/** What the real bin/profile prints of a field. */
const profileField = (field: string): string =>
  spawnSync(NODE, [join(BIN, 'profile'), '-C', repo, '--field', field], { env: harnessEnv(), encoding: 'utf8', windowsHide: true }).stdout.trim()
const profileText = (): string => readFileSync(profileJson, 'utf8')

/** A layout profile_propose never touches. */
const layout: CanvasLayout = {
  get: () => {
    throw new Error('profile_propose reads no Layout')
  },
  apply: () => {
    throw new Error('profile_propose changes no Layout')
  },
}

/** The sandbox Project, the canvas of every Session in it. */
const deps = (): CanvasDeps => ({
  projects: () => [{ id: PROJECT, name: 'demo', path: repo }],
  dataDir: (projectId) => join(scratch, 'data', projectId),
  layout,
  workflow: () => Promise.reject(new Error('profile_propose reads no workflow')),
  profileSet,
})

interface Started {
  registry: SessionRegistry
  session: Session
  /** Every event of the Session, as its window gets them. */
  events: AgentEvent[]
  /** What canUseTool answered the fake agent's `permission` lines. */
  calls: FakeCall[]
  /** The Session's gate, as its Claude driver got it. */
  gate: () => PermissionAsker
  /** profile_propose on the SDK server the driver put into the Session's mcpServers, as Claude Code would call it. */
  propose: (args?: Record<string, unknown>, signal?: AbortSignal) => Promise<CallResult>
}

/**
 * A Session of the sandbox Project through the app's Claude driver: claudeSessions over sdkQueryFactory, whose canvas
 * is the real canvasForSession; only query() is the fake agent's (`script`), which keeps the options it was given.
 */
async function startSession(input: { launch?: SessionLaunch; mode?: PermissionModeChoice; script?: string; approvesAll?: true } = {}): Promise<Started> {
  const calls: FakeCall[] = []
  const options: { mcpServers?: Record<string, { type: string; instance?: unknown }> }[] = []
  const factory: QueryFactory = async (request) => {
    const handle = await fakeQueryFactory({ scriptsDir: scripts, script: input.script ?? 'idle', record: (call) => calls.push(call) })(request)
    const made = sdkQueryFactory((canvasRequest) => canvasForSession(canvasRequest, deps()), () => Promise.resolve([CANVAS_SERVER_NAME]), {
      loadSdk: () =>
        Promise.resolve({
          query: ({ options: given }: { options: object }) => {
            options.push(given as (typeof options)[number])
            return handle
          },
        } as never),
      autoCompactWindow: () => null,
      browser: () => Promise.resolve(null),
      skills: () => Promise.resolve(null),
      privateSkills: () => Promise.resolve(null),
      integrations: () => Promise.resolve([]),
      productFolder: () => Promise.resolve(null),
      mindMap: () => Promise.resolve(null),
      productWriteList: () => null,
    })
    return made(request)
  }
  const claude = claudeSessions(factory, { model: () => null, effort: () => null })
  let gate: PermissionAsker | null = null
  // The driver itself, with the gate it gets kept for the test.
  const part: SessionPart = {
    start: (opts) => {
      gate = opts.permissions
      return claude.start(opts)
    },
    resume: (id, opts) => claude.resume(id, opts),
  }
  const registry = new Registry(part, undefined, undefined, {}, null, null, null, () => input.approvesAll === true)
  registries.push(registry)
  const events: AgentEvent[] = []
  const session = registry.start(repo, undefined, (_id, event) => events.push(event), { ...DEFAULT_SETTINGS, permissionMode: input.mode ?? 'default' }, input.launch)
  await vi.waitFor(() => expect(options).toHaveLength(1))
  const instance = options[0]?.mcpServers?.[CANVAS_SERVER_NAME]?.instance as { connect(transport: unknown): Promise<void> } | undefined
  if (instance === undefined) throw new Error('the Session got no worfy-canvas server')
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  await instance.connect(theirs)
  const client = new Client({ name: 'claude-code-stand-in', version: '1.0.0' })
  await client.connect(ours)
  clients.push(client)
  return {
    registry,
    session,
    events,
    calls,
    gate: () => {
      if (gate === null) throw new Error('the driver got no gate')
      return gate
    },
    propose: async (args = PROPOSAL, signal) => (await client.callTool({ name: 'profile_propose', arguments: args }, undefined, signal === undefined ? {} : { signal })) as CallResult,
  }
}

const requests = (events: readonly AgentEvent[]): PermissionRequest[] => events.filter((event): event is PermissionRequest => event.type === 'permission_request')
const textOf = (result: CallResult): string => result.content.map((part) => part.text ?? '').join('')
/** The one open request of the Session once it is there. */
async function opened(started: Started): Promise<PermissionRequest> {
  await vi.waitFor(() => expect(requests(started.events)).toHaveLength(1))
  return requests(started.events)[0]!
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-profile-propose-session-')))
  harnessHome = join(scratch, 'hh')
  repo = join(scratch, 'r', 'demo')
  scripts = join(scratch, 'scripts')
  mkdirSync(join(scratch, 'home'), { recursive: true })
  mkdirSync(join(harnessHome, 'gate'), { recursive: true })
  mkdirSync(join(harnessHome, 'projects', 'demo'), { recursive: true })
  mkdirSync(repo, { recursive: true })
  mkdirSync(scripts, { recursive: true })
  git(repo, 'init', '-q')
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: repo, profile: 'demo' }] }))
  profileJson = join(harnessHome, 'projects', 'demo', 'profile.json')
  writeFileSync(profileJson, `${JSON.stringify(PROFILE, null, 2)}\n`)
  writeFileSync(join(harnessHome, 'projects', 'demo', 'rules.md'), '# demo rules\n')
  git(harnessHome, 'init', '-q')
  git(harnessHome, 'add', '-A')
  git(harnessHome, 'commit', '-q', '-m', 'init')
  // A Session that waits for a message the test never sends: the agent idles while the tool is called.
  writeFileSync(join(scripts, 'idle.jsonl'), `${JSON.stringify({ fake: 'wait_message' })}\n`)
  const script = (name: string, lines: Record<string, unknown>[]): void => writeFileSync(join(scripts, `${name}.jsonl`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  script('propose', toolScript(PROPOSE_CALL, PROPOSAL))
  script('propose-asks-in-bypass', toolScript(PROPOSE_CALL, PROPOSAL, true))
  script('create-card', toolScript(CREATE_CARD_CALL, CREATE_CARD))
  mocks.agentEnv.mockReset().mockResolvedValue({ env: { HOME: join(scratch, 'home'), PATH: '/usr/bin:/bin' }, from: 'login-shell' })
  registries = []
  clients = []
})

afterEach(async () => {
  for (const client of clients) await client.close()
  for (const registry of registries) registry.closeAll()
  removeTestTree(scratch)
})

describe('a proposal is a permission request of the Session', () => {
  it('Accept writes the field: the card names the field, the current and the proposed value and the reason, with two answers', async () => {
    const started = await startSession()
    const answer = started.propose()
    const request = await opened(started)

    expect(request).toMatchObject({ toolName: 'profile_propose', title: 'Agent proposes workflow.ci_check = ci-ok', description: PROPOSAL.reason })
    expect(request.subject).not.toBe(PROPOSE_CALL)
    expect(request.input).toEqual({ field: 'workflow.ci_check', current: 'ci-old', proposed: 'ci-ok', reason: PROPOSAL.reason })
    expect(request.options).toEqual([
      { id: 'allow', label: 'Accept', kind: 'allow' },
      { id: 'deny', label: 'Decline', kind: 'deny' },
    ])
    expect(started.session.answerPermission(request.requestId, 'allow')).toBe(true)

    const result = await answer
    expect(result.isError).not.toBe(true)
    expect(textOf(result)).toBe('Written: workflow.ci_check = ci-ok')
    expect(profileField('workflow.ci_check')).toBe('ci-ok')
  })

  it('Decline writes nothing, and the agent learns the owner declined', async () => {
    const started = await startSession()
    const before = profileText()
    const answer = started.propose()
    const request = await opened(started)
    started.session.answerPermission(request.requestId, 'deny')

    expect(textOf(await answer)).toBe(PROFILE_CHANGE_DECLINED)
    expect(profileText()).toBe(before)
  })

  it('closing the Session while the card waits: no answer, nothing written', async () => {
    const started = await startSession()
    const before = profileText()
    const answer = started.propose()
    const request = await opened(started)
    started.session.close()

    expect(textOf(await answer)).toBe(PROFILE_CHANGE_NO_ANSWER)
    expect(started.events).toContainEqual(expect.objectContaining({ type: 'permission_resolved', requestId: request.requestId, decision: 'cancelled' }))
    expect(profileText()).toBe(before)
  })

  it('the agent cancels the call: the card closes, and nothing is written', async () => {
    const started = await startSession()
    const before = profileText()
    const call = new AbortController()
    const answer = started.propose(PROPOSAL, call.signal)
    answer.catch(() => undefined)
    const request = await opened(started)
    call.abort()

    await expect(answer).rejects.toThrow()
    await vi.waitFor(() => expect(started.events).toContainEqual(expect.objectContaining({ type: 'permission_resolved', requestId: request.requestId, decision: 'cancelled' })))
    expect(started.session.openRequests()).toEqual([])
    // An Accept that comes after the cancel finds no request, and writes nothing.
    expect(started.session.answerPermission(request.requestId, 'allow')).toBe(false)
    expect(profileText()).toBe(before)
  })

  it('an Always allow of the tool call in the same Session never answers the proposal: its card opens and waits', async () => {
    const started = await startSession()
    // The tool call asked the way Claude Code's canUseTool asks any tool, answered «Always allow».
    const asked = claudeCanUseTool(started.gate())(PROPOSE_CALL, { ...PROPOSAL }, { signal: new AbortController().signal, toolUseID: 'toolu_fake_propose_0' })
    const always = await opened(started)
    expect(always.subject).toBe(PROPOSE_CALL)
    started.session.answerPermission(always.requestId, 'always_allow')
    expect(await asked).toMatchObject({ behavior: 'allow' })

    const before = profileText()
    const answer = started.propose()
    await vi.waitFor(() => expect(requests(started.events)).toHaveLength(2))
    const card = requests(started.events)[1]!
    expect(card.toolName).toBe('profile_propose')
    expect(started.session.openRequests()).toHaveLength(1)
    expect(profileText()).toBe(before)

    started.session.answerPermission(card.requestId, 'allow')
    expect(textOf(await answer)).toBe('Written: workflow.ci_check = ci-ok')
  })

  it('the permission mode never answers it: in Bypass permissions the card still opens', async () => {
    const started = await startSession({ mode: 'bypassPermissions' })
    const answer = started.propose()
    const request = await opened(started)
    started.session.answerPermission(request.requestId, 'deny')
    expect(textOf(await answer)).toBe(PROFILE_CHANGE_DECLINED)
  })
})

describe('Auto-approval All (worfy-polish ticket 497)', () => {
  it('never answers a proposal: its card waits for the person, one open as All is turned on too', async () => {
    const started = await startSession({ approvesAll: true })
    const before = profileText()
    const answer = started.propose()
    const request = await opened(started)
    started.registry.approveOpen()
    expect(started.session.openRequests()).toHaveLength(1)
    expect(started.events.filter((event) => event.type === 'auto_approval')).toEqual([])
    started.session.answerPermission(request.requestId, 'deny')
    expect(textOf(await answer)).toBe(PROFILE_CHANGE_DECLINED)
    expect(profileText()).toBe(before)
  })
})

describe('where nobody accepts a proposal, there is no card', () => {
  it('an unattended Session: the tool refuses with what to do instead, and no permission_request goes out', async () => {
    const started = await startSession({ launch: { unattended: true } })
    const before = profileText()
    const result = await started.propose()

    expect(result.isError).toBe(true)
    expect(textOf(result)).toBe(NO_PROFILE_CHANGE_MESSAGE)
    expect(requests(started.events)).toEqual([])
    expect(profileText()).toBe(before)
  })

  it('a Product Session: the refusal of the tool, and no permission_request', async () => {
    const started = await startSession({ launch: { unattended: false, kind: 'product' } })
    const before = profileText()
    const result = await started.propose()

    expect(result.isError).toBe(true)
    expect(textOf(result)).toBe(NO_PROFILE_CHANGE_MESSAGE)
    expect(requests(started.events)).toEqual([])
    expect(profileText()).toBe(before)
  })
})

describe('the tool call itself has no card of its own', () => {
  it('in the default mode canUseTool lets the call of profile_propose through without asking; the proposal is the one card', async () => {
    const started = await startSession({ script: 'propose' })
    started.session.send('propose the merge check')
    await vi.waitFor(() => expect(started.calls.filter((call): call is PermissionCall => call.kind === 'permission')).toHaveLength(1))
    const permission = started.calls.find((call): call is PermissionCall => call.kind === 'permission')!
    expect(permission.toolName).toBe(PROPOSE_CALL)
    expect(permission.result).toEqual({ behavior: 'allow', updatedInput: PROPOSAL })
    expect(requests(started.events)).toEqual([])

    const answer = started.propose()
    const card = await opened(started)
    expect(card.toolName).toBe('profile_propose')
    started.session.answerPermission(card.requestId, 'allow')
    expect(textOf(await answer)).toBe('Written: workflow.ci_check = ci-ok')
    expect(requests(started.events)).toHaveLength(1)
  })

  it('in an unattended Session canUseTool lets the call through too: the agent reads the tool’s own refusal, not a refusal of permission', async () => {
    const started = await startSession({ launch: { unattended: true }, script: 'propose-asks-in-bypass' })
    const before = profileText()
    started.session.send('propose the merge check')
    await vi.waitFor(() => expect(started.calls.filter((call): call is PermissionCall => call.kind === 'permission')).toHaveLength(1))
    const permission = started.calls.find((call): call is PermissionCall => call.kind === 'permission')!
    expect(permission.toolName).toBe(PROPOSE_CALL)
    expect(permission.result).toEqual({ behavior: 'allow', updatedInput: PROPOSAL })

    const result = await started.propose()
    expect(textOf(result)).toBe(NO_PROFILE_CHANGE_MESSAGE)
    expect(requests(started.events)).toEqual([])
    expect(profileText()).toBe(before)
  })

  it('only profile_propose passes: another canvas tool in the default mode still asks', async () => {
    const started = await startSession({ script: 'create-card' })
    started.session.send('make a card')
    const request = await opened(started)
    expect(request).toMatchObject({ subject: CREATE_CARD_CALL, toolName: CREATE_CARD_CALL })
    started.session.answerPermission(request.requestId, 'deny')
    await vi.waitFor(() => expect(started.calls.filter((call): call is PermissionCall => call.kind === 'permission')).toHaveLength(1))
    expect(started.calls.find((call): call is PermissionCall => call.kind === 'permission')?.result).toMatchObject({ behavior: 'deny' })
  })
})
