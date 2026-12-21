// How a Session's Claude Code is started (src/main/vendors/claude/query.ts): the real SDK unless
// WORFY_AGENT=fake, with the login shell environment from env.ts rather than worfy's own, and the
// unpacked native binary in the packaged app. The SDK's query() and agentEnv() are mocked.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProductWriteAnswer } from '../../src/main/agent/product-guard'
import type { StoredProject } from '../../src/main/projects/store'
import type { ProductWriteListResolver } from '../../src/main/vendors/claude/query'
import type { QueryRequest } from '../../src/main/agent/session'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { removeTestTree } from '../remove'

const mocks = vi.hoisted(() => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  query: vi.fn(),
  agentEnv: vi.fn(),
}))

vi.mock('electron', () => ({ app: mocks.app }))
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query: mocks.query }))
vi.mock('../../src/main/agent/env', () => ({ agentEnv: mocks.agentEnv }))

const { queryFactoryFromEnv, sdkQueryFactory } = await import('../../src/main/vendors/claude/query')

/** The environment env.ts hands over: the login shell's, already without API keys. */
const LOGIN_ENV = { HOME: '/Users/someone', PATH: '/opt/homebrew/bin:/usr/bin:/bin', SHELL: '/bin/zsh' }
const SDK_QUERY = { kind: 'sdk query' }
const RESOURCES = '/Applications/worfy.app/Contents/Resources'

const request = (): QueryRequest => ({
  prompt: (async function* () {})(),
  cwd: '/Users/someone/project',
  resume: 'sdk-123',
  stderr: () => undefined,
  settings: DEFAULT_SETTINGS,
  canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'not in this test' }),
})

/** The options the factory passed to the SDK's query(). */
function sdkOptions(): Record<string, unknown> {
  expect(mocks.query).toHaveBeenCalledOnce()
  const [argument] = mocks.query.mock.calls[0] as [{ options: Record<string, unknown> }]
  return argument.options
}

let resourcesPath: PropertyDescriptor | undefined
/** An empty worfy data folder: the canvas (ticket 24) finds no Project and stays out of these tests. */
let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'worfy-query-factory-'))
  vi.stubEnv('WORFY_DATA_DIR', dataDir)
  mocks.app.isPackaged = false
  mocks.query.mockReset().mockReturnValue(SDK_QUERY)
  mocks.agentEnv.mockReset().mockResolvedValue({ env: LOGIN_ENV, from: 'login-shell' })
  vi.stubEnv('ANTHROPIC_API_KEY', 'worfy-own-key')
  vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'worfy-own-token')
  resourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  Object.defineProperty(process, 'resourcesPath', { value: RESOURCES, configurable: true })
})

afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(dataDir)
  if (resourcesPath) Object.defineProperty(process, 'resourcesPath', resourcesPath)
  else Reflect.deleteProperty(process, 'resourcesPath')
})

describe('sdkQueryFactory', () => {
  it("gives Claude Code the login shell's environment, never worfy's own with its API keys", async () => {
    const req = request()
    expect(await sdkQueryFactory()(req)).toBe(SDK_QUERY)
    const options = sdkOptions()
    // With the guard hook of the Harness told where this run's worfy data folder is (guardVariables).
    expect(options.env).toStrictEqual({ ...LOGIN_ENV, WORFY_GUARD_DATA_DIR: dataDir })
    expect(options.env).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(options.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN')
    expect(JSON.stringify(options)).not.toContain('worfy-own')
    // The rest of the request reaches the SDK too: stderr is what explains a crash.
    expect(options).toMatchObject({ cwd: req.cwd, resume: 'sdk-123', permissionMode: 'bypassPermissions' })
    expect(options.stderr).toBe(req.stderr)
    // Permission requests outside bypassPermissions go to the Session's own gate (ticket 21).
    expect(options.canUseTool).toBe(req.canUseTool)
    expect(mocks.query.mock.calls[0]?.[0]).toMatchObject({ prompt: req.prompt })
    // The default settings leave the model and effort to Claude Code.
    expect(options).not.toHaveProperty('model')
    expect(options).not.toHaveProperty('effort')
  })

  it("gives Claude Code the Session's file of the guard's refusals as WORFY_GUARD_LOG (worfy-harness-guarantees ticket 10)", async () => {
    await sdkQueryFactory()({ ...request(), guardLog: '/data/guard-log/0000.jsonl' })
    expect(sdkOptions().env).toStrictEqual({ ...LOGIN_ENV, WORFY_GUARD_DATA_DIR: dataDir, WORFY_GUARD_LOG: '/data/guard-log/0000.jsonl' })
    // an unattended Session carries the guard's variables of ticket 06 next to it
    mocks.query.mockClear()
    await sdkQueryFactory()({ ...request(), unattended: true, guardLog: '/data/guard-log/0001.jsonl' })
    expect(sdkOptions().env).toMatchObject({ WORFY_UNATTENDED: '1', WORFY_GUARD_DATA_DIR: dataDir, WORFY_GUARD_LOG: '/data/guard-log/0001.jsonl' })
  })

  it("starts Claude Code with the Session's picked model, effort and permission mode (a resume continues with them)", async () => {
    await sdkQueryFactory()({ ...request(), settings: { model: 'sonnet', effort: 'low', permissionMode: 'plan' } })
    expect(sdkOptions()).toMatchObject({ model: 'sonnet', effort: 'low', permissionMode: 'plan', resume: 'sdk-123', allowDangerouslySkipPermissions: true })
  })

  it('starts an unattended Session (Autopilot, worfy-daily ticket 02) in bypassPermissions whatever mode it carries', async () => {
    await sdkQueryFactory()({ ...request(), settings: { model: 'sonnet', effort: 'low', permissionMode: 'plan' }, unattended: true })
    expect(sdkOptions()).toMatchObject({ model: 'sonnet', effort: 'low', permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true })
  })

  it("gives an Autopilot run's Session its TMPDIR and git environment over the login shell's, and a PreToolUse hook that tells where each call stands (worfy-auto-approve ticket 04)", async () => {
    const seen: unknown[] = []
    await sdkQueryFactory()({ ...request(), unattended: true, environment: { TMPDIR: '/tmp/run-tmp', GIT_NO_LAZY_FETCH: '1' }, toolUse: (use) => seen.push(use) })
    const options = sdkOptions() as { env: Record<string, string>; hooks: { PreToolUse: { hooks: ((input: unknown, id: string, extra: unknown) => Promise<unknown>)[] }[] } }
    expect(options.env).toMatchObject({ ...LOGIN_ENV, TMPDIR: '/tmp/run-tmp', GIT_NO_LAZY_FETCH: '1' })
    await options.hooks.PreToolUse[0]?.hooks[0]?.({ hook_event_name: 'PreToolUse', cwd: '/Users/someone/project/wt', tool_use_id: 'toolu_1' }, 'toolu_1', { signal: new AbortController().signal })
    expect(seen).toEqual([{ toolUseId: 'toolu_1', cwd: '/Users/someone/project/wt', scratchpad: null }])
  })

  it('tells the Session the whole environment its Claude Code process starts with (worfy-auto-approve ticket 04, round 3 of PR #1460)', async () => {
    const told: unknown[] = []
    await sdkQueryFactory()({ ...request(), unattended: true, environment: { TMPDIR: '/tmp/run-tmp' }, processEnv: (env) => told.push(env) })
    const options = sdkOptions() as { env: Record<string, string> }
    expect(told).toEqual([options.env])
    expect(told[0]).toMatchObject({ ...LOGIN_ENV, TMPDIR: '/tmp/run-tmp' })
  })

  // worfy-polish ticket 146 (audit finding 93): the guard sdkQueryFactory gives Claude Code reads the Project's
  // list of folders a Product Session may also write, and asks the person at the Session about another one.
  it("gives a Product Session's guard its productWrites: a listed folder outside its own is written, another is asked about and refused", async () => {
    const { fakePreToolUse } = await import('../../src/main/vendors/claude/query')
    const top = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-product-writes-')))
    try {
      const project = join(top, 'alpha')
      mkdirSync(join(project, 'docs', 'product'), { recursive: true })
      const listed = join(project, 'context')
      const asked: string[] = []
      await sdkQueryFactory(undefined, undefined, {
        productFolder: () => Promise.resolve(join(project, 'docs', 'product')),
        productWriteList: () => ({ read: () => [listed], add: () => undefined }),
        mindMap: () => Promise.resolve(null),
      })({ ...request(), cwd: project, kind: 'product', askProductWrite: (question) => (asked.push(question.target.path), Promise.resolve('deny')) })
      const run = fakePreToolUse(sdkOptions().hooks as Parameters<typeof fakePreToolUse>[0])
      const write = (path: string) => run?.({ toolName: 'Write', toolUseId: 't', input: { file_path: path }, cwd: project }, new AbortController().signal)

      expect((await write(join(listed, 'brief.md')))?.decision).not.toBe('deny')
      expect(asked).toEqual([])
      expect((await write(join(project, 'notes', 'plan.md')))?.decision).toBe('deny')
      expect(asked).toEqual([join(project, 'notes', 'plan.md')])
    } finally {
      removeTestTree(top)
    }
  })

  // worfy-memory ticket 02: the memory guard stands in a Session that starts without a person, and reads whether a
  // person is at it at each tool call (Q12) — a Session given back to a person in the same process writes memory again.
  describe('the memory guard of a Session that starts without a person', () => {
    let home: string
    beforeEach(() => {
      home = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-memory-home-')))
      mocks.agentEnv.mockResolvedValue({ env: { ...LOGIN_ENV, HOME: home, USERPROFILE: home }, from: 'login-shell' })
    })
    afterEach(() => removeTestTree(home))

    const memoryFile = (): string => join(home, '.claude', 'projects', '-repo', 'memory', 'feedback_tests.md')
    const hooksOf = async (req: QueryRequest) => {
      const { fakePreToolUse } = await import('../../src/main/vendors/claude/query')
      await sdkQueryFactory()(req)
      return fakePreToolUse(sdkOptions().hooks as Parameters<typeof fakePreToolUse>[0])
    }
    const call = (toolName: string, input: Record<string, unknown>) => ({ toolName, toolUseId: 't', input, cwd: join(home, 'repo') })
    const MEMORY_REFUSAL = 'Memory is written only in a Session with a person. Put the note into your report.'

    it('refuses a write to Claude memory while no one is at the Session, and lets it through once a person is (Q12)', async () => {
      let person = false
      const run = await hooksOf({ ...request(), cwd: join(home, 'repo'), unattended: true, attended: () => person })
      const signal = new AbortController().signal
      const write = call('Write', { file_path: memoryFile(), content: 'x' })
      const bash = call('Bash', { command: `echo note >> ${memoryFile()}` })

      expect(await run?.(write, signal)).toMatchObject({ decision: 'deny', reason: MEMORY_REFUSAL })
      expect(await run?.(bash, signal)).toMatchObject({ decision: 'deny', reason: MEMORY_REFUSAL })
      // The run stopped and gave the Session back to a person in the same process: the same hook, read again.
      person = true
      expect((await run?.(write, signal))?.decision).not.toBe('deny')
      expect((await run?.(bash, signal))?.decision).not.toBe('deny')
    })

    it('refuses without a reader of the person: an unattended Session no one gave back', async () => {
      const run = await hooksOf({ ...request(), cwd: join(home, 'repo'), unattended: true })
      expect(await run?.(call('Edit', { file_path: memoryFile(), old_string: 'a', new_string: 'b' }), new AbortController().signal)).toMatchObject({ decision: 'deny' })
      expect((await run?.(call('Write', { file_path: join(home, 'repo', 'notes.md'), content: 'x' }), new AbortController().signal))?.decision).not.toBe('deny')
    })

    // Both guards in one hook (options.ts, eachGuard): the memory refusal first, the Product Session's answer still given.
    it('stands before the guard of an unattended Product Session, which still answers for its own folder', async () => {
      const { fakePreToolUse } = await import('../../src/main/vendors/claude/query')
      const project = join(home, 'repo')
      const product = join(project, 'docs', 'product')
      mkdirSync(product, { recursive: true })
      await sdkQueryFactory(undefined, undefined, {
        productFolder: () => Promise.resolve(product),
        productWriteList: () => ({ read: () => [], add: () => undefined }),
        mindMap: () => Promise.resolve(null),
      })({ ...request(), cwd: project, kind: 'product', unattended: true, attended: () => false })
      const run = fakePreToolUse(sdkOptions().hooks as Parameters<typeof fakePreToolUse>[0])
      const signal = new AbortController().signal
      const write = (path: string) => run?.({ toolName: 'Write', toolUseId: 't', input: { file_path: path, content: 'x' }, cwd: project }, signal)

      expect(await write(memoryFile())).toMatchObject({ decision: 'deny', reason: MEMORY_REFUSAL })
      const outside = await write(join(project, 'src', 'a.ts'))
      expect(outside?.decision).toBe('deny')
      expect(outside?.reason).toMatch(/Product Session/)
      expect((await write(join(product, 'brief.md')))?.decision).not.toBe('deny')
    })

    it('is not set in a Session that starts with a person (story 18)', async () => {
      await sdkQueryFactory()({ ...request(), cwd: join(home, 'repo'), attended: () => true })
      expect(sdkOptions()).not.toHaveProperty('hooks')
    })

    // worfy-schedules ticket 06: a scheduled run's push waits for the owner — the guard the run hands over reaches the
    // PreToolUse hook of the real Claude Code, not only the fake agent's (mutation-2026-12-13-r11 ticket 01).
    it('hands the push guard of a scheduled run to the hook of the real Claude Code', async () => {
      const seen: string[] = []
      const pushGuard = (tool: string) => {
        seen.push(tool)
        return { allow: false as const, reason: 'push waits' }
      }
      const run = await hooksOf({ ...request(), cwd: join(home, 'repo'), pushGuard })
      expect(run).toBeDefined()
      expect(await run?.(call('Bash', { command: 'git push origin main' }), new AbortController().signal)).toMatchObject({ decision: 'deny', reason: 'push waits' })
      expect(seen).toEqual(['Bash'])
    })

    it('adds no hook when the run hands over no push guard', async () => {
      await sdkQueryFactory()({ ...request(), cwd: join(home, 'repo') })
      expect(sdkOptions()).not.toHaveProperty('hooks')
    })

    // A scheduled Session starts without a person (src/main/vendors/claude/session.ts, open): the push guard stands
    // behind the memory guard and next to the record of tool calls, and still answers for the push.
    it('hands the push guard of a scheduled run to the hook of a Session that starts without a person', async () => {
      const run = await hooksOf({
        ...request(),
        cwd: join(home, 'repo'),
        unattended: true,
        attended: () => false,
        toolUse: () => undefined,
        pushGuard: () => ({ allow: false, reason: 'push waits' }),
      })
      expect(run).toBeDefined()
      expect(await run?.(call('Bash', { command: 'git push origin main' }), new AbortController().signal)).toMatchObject({ decision: 'deny', reason: 'push waits' })
    })
  })

  it('adds no hook and no variable to a Session without them', async () => {
    await sdkQueryFactory()(request())
    expect(sdkOptions()).not.toHaveProperty('hooks')
    expect(sdkOptions()['env']).not.toHaveProperty('GIT_CONFIG_PARAMETERS')
  })

  it('writes what the fake agent was asked to do to WORFY_AGENT_LOG, one JSON line each', async () => {
    const scriptsDir = join(import.meta.dirname, '..', 'fixtures', 'agent-scripts')
    const log = join(dataDir, 'agent.log')
    const query = await queryFactoryFromEnv({ WORFY_AGENT: 'fake', WORFY_AGENT_SCRIPTS: scriptsDir, WORFY_AGENT_LOG: log })(request())
    await query.setModel('opus')
    query.close()
    const lines = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as unknown)
    expect(lines).toEqual([
      { kind: 'start', resume: 'sdk-123', settings: DEFAULT_SETTINGS },
      { kind: 'setModel', model: 'opus' },
    ])
  })

  it("gives Claude Code the owner's Habits of the request as a UserPromptSubmit hook (worfy-habits ticket 03)", async () => {
    await sdkQueryFactory()({ ...request(), habits: () => ['Kill the process on a taken port and go on.', 'Install a missing tool with brew.'] })
    const hooks = sdkOptions().hooks as { UserPromptSubmit?: { hooks: ((input: unknown, id: undefined, extra: unknown) => Promise<unknown>)[] }[] }
    const [give] = hooks.UserPromptSubmit?.[0]?.hooks ?? []
    const input = { hook_event_name: 'UserPromptSubmit', session_id: 's', transcript_path: '', cwd: '/Users/someone/project', prompt: 'go' }
    await expect(give?.(input, undefined, { signal: new AbortController().signal })).resolves.toEqual({
      hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'Kill the process on a taken port and go on.\nInstall a missing tool with brew.' },
    })
  })

  it('runs the Habits hook of a request on each message of the fake agent, as Claude Code would (worfy-habits ticket 03)', async () => {
    const scriptsDir = join(import.meta.dirname, '..', 'fixtures', 'agent-scripts')
    const log = join(dataDir, 'agent.log')
    const prompt = (async function* () {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'start the dev server' }, parent_tool_use_id: null, session_id: '' }
    })()
    const query = await queryFactoryFromEnv({ WORFY_AGENT: 'fake', WORFY_AGENT_SCRIPTS: scriptsDir, WORFY_AGENT_LOG: log })({ ...request(), prompt, habits: () => ['Kill the process on a taken port and go on.'] })
    const iterator = query[Symbol.asyncIterator]()
    void iterator.next()
    await vi.waitFor(() => expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toContain('promptHook'))
    query.close()
    const lines = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { kind: string })
    expect(lines.filter((line) => line.kind === 'promptHook')).toEqual([{ kind: 'promptHook', additionalContext: 'Kill the process on a taken port and go on.' }])
  })

  it('names the SDK session of a new Session with the id the Session asks for (worfy-daily ticket 24)', async () => {
    const id = 'f0000000-0000-4000-8000-000000000024'
    await sdkQueryFactory()({ ...request(), resume: undefined, sessionId: id })
    const options = sdkOptions()
    expect(options.sessionId).toBe(id)
    expect(options).not.toHaveProperty('resume')
  })

  it('passes no session id with `resume`: Claude Code refuses --session-id with --resume', async () => {
    await sdkQueryFactory()({ ...request(), sessionId: 'f0000000-0000-4000-8000-000000000024' })
    const options = sdkOptions()
    expect(options.resume).toBe('sdk-123')
    expect(options).not.toHaveProperty('sessionId')
  })

  it('lets the SDK find Claude Code itself when worfy is not packaged', async () => {
    await sdkQueryFactory()(request())
    expect(sdkOptions()).not.toHaveProperty('pathToClaudeCodeExecutable')
  })

  it('points the packaged app at the native binary unpacked from app.asar', async () => {
    mocks.app.isPackaged = true
    await sdkQueryFactory()(request())
    // claude.exe with Windows separators on win32 (ADR-0057), claude with / elsewhere.
    const windows = process.platform === 'win32'
    const paths = windows ? win32 : posix
    expect(sdkOptions().pathToClaudeCodeExecutable).toBe(
      paths.join(RESOURCES, 'app.asar.unpacked', 'node_modules', '@anthropic-ai', `claude-agent-sdk-${process.platform}-${process.arch}`, windows ? 'claude.exe' : 'claude'),
    )
  })
})

describe('queryFactoryFromEnv', () => {
  it.each([
    ['WORFY_AGENT unset', {}],
    ['WORFY_AGENT set to something else', { WORFY_AGENT: 'real' }],
  ])('starts the real Claude Code with %s', async (_label, env) => {
    expect(await queryFactoryFromEnv(env)(request())).toBe(SDK_QUERY)
    expect(mocks.query).toHaveBeenCalledOnce()
  })

  it('plays a fake script with WORFY_AGENT=fake and never calls the SDK', async () => {
    const scriptsDir = join(import.meta.dirname, '..', 'fixtures', 'agent-scripts')
    const query = await queryFactoryFromEnv({ WORFY_AGENT: 'fake', WORFY_AGENT_SCRIPTS: scriptsDir, WORFY_AGENT_SCRIPT: 'turn' })(request())
    expect(await query.accountInfo()).toMatchObject({ subscriptionType: 'Claude Max' })
    expect(mocks.query).not.toHaveBeenCalled()
    expect(mocks.agentEnv).not.toHaveBeenCalled()
    query.close()
  })

  it('lets the fake agent write its registry entry to WORFY_CLAUDE_HOME only with WORFY_AGENT_REGISTRY=1', async () => {
    const scriptsDir = join(import.meta.dirname, '..', 'fixtures', 'agent-scripts')
    const home = join(dataDir, 'claude-home')
    const fake = { WORFY_AGENT: 'fake', WORFY_AGENT_SCRIPTS: scriptsDir, WORFY_AGENT_SCRIPT: 'turn', WORFY_CLAUDE_HOME: home }
    const sessions = join(home, 'sessions')
    const fresh = { ...request(), resume: undefined, sessionId: 'f0000000-0000-4000-8000-000000000024' }

    // Without the flag nothing is written to the Claude home, as with the real agent (ADR-0005).
    const quiet = await queryFactoryFromEnv(fake)(fresh)
    expect(existsSync(home)).toBe(false)
    quiet.close()

    const registering = await queryFactoryFromEnv({ ...fake, WORFY_AGENT_REGISTRY: '1' })(fresh)
    const files = readdirSync(sessions)
    expect(files).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(sessions, files[0] ?? ''), 'utf8'))).toMatchObject({ sessionId: fresh.sessionId, cwd: fresh.cwd, entrypoint: 'sdk-ts' })
    registering.close()
    expect(readdirSync(sessions)).toEqual([])
    expect(mocks.query).not.toHaveBeenCalled()
  })
})

// worfy-harness ticket 12 (ADR-0049): the Harness on the machine is looked for at every Session
// start, in WORFY_CLAUDE_HOME here; the plugin, or no Harness, gives the Session the build's copy.
describe('the Harness a Session of sdkQueryFactory carries', () => {
  let home: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'worfy-query-factory-home-'))
    vi.stubEnv('WORFY_CLAUDE_HOME', home)
    vi.stubEnv('WORFY_HARNESS_HOME', '')
    mocks.app.isPackaged = true
  })

  afterEach(() => {
    removeTestTree(home)
  })

  const plugins = async (): Promise<unknown> => {
    mocks.query.mockClear()
    await sdkQueryFactory()(request())
    return sdkOptions().plugins
  }

  it('is the copy in Contents/Resources/harness with the plugin and with none; nothing with the old Harness; looked for again at each start', async () => {
    // Without its own MCP discovery: worfy registers the plugin's servers itself (worfy-harness ticket 17).
    const own = [{ type: 'local', path: join(RESOURCES, 'harness'), skipMcpDiscovery: true }]
    expect(await plugins()).toEqual(own)

    const plugin = join(home, 'worfy-harness', 'plugin')
    mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
    mkdirSync(join(plugin, 'bin'), { recursive: true })
    writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'worfy' }))
    writeFileSync(join(plugin, 'bin', 'epic-status'), '#!/bin/sh\n')
    expect(await plugins()).toEqual(own)

    mkdirSync(join(home, 'bin'))
    writeFileSync(join(home, 'bin', 'epic-status'), '#!/bin/sh\n')
    expect(await plugins()).toBeUndefined()
  })
})

// worfy-polish ticket 82: the fake agent runs a Product Session's PreToolUse guard before canUseTool, as Claude
// Code does, so an e2e run meets the question about a write outside the folder. The guard is the one
// sdkQueryFactory gives the SDK (productHooks); the person's answer comes from the request's askProductWrite.
describe('a Product Session write outside its folder on the fake agent', () => {
  const scriptsDir = join(import.meta.dirname, '..', 'fixtures', 'agent-scripts')
  let top: string
  let project: string

  beforeEach(() => {
    // Not in the worfy data folder of these tests: that folder is closed to every write.
    top = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-product-fake-')))
    project = join(top, 'alpha')
    mkdirSync(join(project, 'docs', 'product'), { recursive: true })
    mkdirSync(join(project, '.git'), { recursive: true })
  })
  afterEach(() => removeTestTree(top))

  /** Plays one turn of product-write-outside.jsonl per message; what the tools answered, and the questions asked. */
  async function play(turns: number, answer: ProductWriteAnswer | undefined, listed: string[] = [], resolver?: ProductWriteListResolver) {
    const { fakeQueryFactory } = await import('../../src/main/agent/fake-query')
    const { productHooks, fakePreToolUse } = await import('../../src/main/vendors/claude/query')
    const asked: string[] = []
    const prompt = (async function* () {
      for (let turn = 0; turn < turns; turn++) yield { type: 'user', message: { role: 'user', content: `turn ${turn}` }, parent_tool_use_id: null }
    })()
    const productRequest: QueryRequest = {
      ...request(),
      prompt,
      cwd: project,
      resume: undefined,
      kind: 'product',
      settings: { ...DEFAULT_SETTINGS, permissionMode: 'bypassPermissions' },
      ...(answer === undefined ? {} : { askProductWrite: (question) => (asked.push(question.target.path), Promise.resolve(answer)) }),
    }
    const list = { read: () => listed, add: (folder: string) => void listed.push(folder) }
    const factory = fakeQueryFactory({
      scriptsDir,
      script: 'product-write-outside',
      preToolUse: (req) => productHooks(req, () => Promise.resolve(join(project, 'docs', 'product')), resolver ?? (() => list)).then(fakePreToolUse),
    })
    const query = await factory(productRequest)
    const results: { content: unknown; is_error: boolean }[] = []
    let ended = 0
    for await (const message of query as AsyncIterable<{ type: string; message?: { content?: { type: string; content: unknown; is_error: boolean }[] } }>) {
      for (const block of message.message?.content ?? []) if (block.type === 'tool_result') results.push({ content: block.content, is_error: block.is_error })
      if (message.type === 'result' && ++ended === turns) break
    }
    query.close()
    return { asked, results, listed }
  }

  it('«Allow once» writes the file, in bypassPermissions too; «Deny» writes nothing and tells the agent', async () => {
    const allowed = await play(1, 'once')
    expect(allowed.asked).toEqual([join(project, 'context', 'strong', 'brief.md')])
    expect(allowed.results).toEqual([{ content: expect.stringContaining('Write ran') as unknown, is_error: false }])
    expect(readFileSync(join(project, 'context', 'strong', 'brief.md'), 'utf8')).toBe('# Brief, version 2\n')

    const denied = await play(2, 'deny', [join(project, 'context', 'strong')])
    // The listed folder goes without a question; the next folder is asked about and refused.
    expect(denied.asked).toEqual([join(project, 'notes', 'plan.md')])
    expect(denied.results[1]).toEqual({ content: expect.stringContaining('The user denied writing') as unknown, is_error: true })
    expect(existsSync(join(project, 'notes', 'plan.md'))).toBe(false)
  })

  it('an unattended request (no one to ask) and .git are refused without a question', async () => {
    const unattended = await play(1, undefined)
    expect(unattended.results).toEqual([{ content: expect.stringContaining('No one is at this Session') as unknown, is_error: true }])
    expect(existsSync(join(project, 'context', 'strong', 'brief.md'))).toBe(false)

    const git = await play(3, 'always', [join(project, 'context', 'strong'), join(project, 'notes')])
    expect(git.asked).toEqual([])
    expect(git.results[2]).toEqual({ content: expect.stringContaining('.git') as unknown, is_error: true })
    expect(existsSync(join(project, '.git', 'hooks', 'pre-commit'))).toBe(false)
    expect(git.listed).toEqual([join(project, 'context', 'strong'), join(project, 'notes')])
  })

  it("keeps «Always allow» in the Project's settings.json, read at each write: a folder Project settings removed is asked about again", async () => {
    const { productWriteListIn } = await import('../../src/main/vendors/claude/query')
    const { readProjectSettings, settingsPath, writeProjectSettings } = await import('../../src/main/projects/settings')
    const { defaultProjectSettings } = await import('../../src/shared/projects/action-templates')
    const data = join(top, 'project-data')
    const stored: StoredProject = { id: 'alpha', name: 'Alpha', path: project }
    const resolver = productWriteListIn({ list: () => [stored], dataDir: (id) => join(data, id) })
    const strong = join(project, 'context', 'strong')
    expect(resolver(join(top, 'elsewhere'))).toBeNull()

    const first = await play(1, 'always', [], resolver)
    expect(first.asked).toEqual([join(strong, 'brief.md')])
    expect(JSON.parse(readFileSync(settingsPath(join(data, 'alpha')), 'utf8'))).toMatchObject({ productWriteFolders: [strong] })
    // The folder saved there is read back: the next write in it goes without a question.
    expect((await play(1, 'once', [], resolver)).asked).toEqual([])

    // Project settings removes it; the next write reads settings.json again and asks.
    writeProjectSettings(join(data, 'alpha'), { actionTemplates: defaultProjectSettings('none').actionTemplates, productWriteFoldersRemoved: [strong] }, 'none')
    expect(readProjectSettings(join(data, 'alpha'), 'none').productWriteFolders).toEqual([])
    expect((await play(1, 'once', [], resolver)).asked).toEqual([join(strong, 'brief.md')])
  })

  it("closes worfy's data folder of this run and of both builds, the Claude home it reads, the user's own ~/.claude and the Harness to every write", async () => {
    const { productClosedFolders, productHooks, fakePreToolUse } = await import('../../src/main/vendors/claude/query')
    const { dataRoot } = await import('../../src/main/storage/paths')
    const env = { WORFY_DATA_DIR: join(top, 'data'), WORFY_CLAUDE_HOME: join(top, 'claude'), WORFY_HARNESS_HOME: join(top, 'harness') }
    const builds = [dataRoot({}, 'packaged'), dataRoot({}, 'dev')]
    expect(builds.map((folder) => folder.split(/[\\/]/).at(-1))).toEqual(['worfy', 'worfy-dev'])
    expect(productClosedFolders(env)).toEqual([join(top, 'data'), ...builds, join(top, 'claude'), join(homedir(), '.claude'), join(top, 'harness')])
    // The folder of each Vendor account of worfy's list (worfy-accounts ticket 10), Claude Code's and Codex's.
    mkdirSync(join(top, 'data'), { recursive: true })
    const accounts = [
      { id: 'work0001', vendor: 'claude', label: 'Work', folder: join(top, 'home', '.claude-work'), signIn: null, addedAt: '2026-12-09T08:00:00.000Z' },
      { id: 'cdxwork1', vendor: 'codex', label: 'Work', folder: join(top, 'home', '.codex-work'), signIn: null, addedAt: '2026-12-09T08:00:00.000Z' },
    ]
    writeFileSync(join(top, 'data', 'vendor-accounts.json'), JSON.stringify({ version: 1, accounts }))
    expect(productClosedFolders(env).slice(-2)).toEqual([join(top, 'home', '.claude-work'), join(top, 'home', '.codex-work')])
    rmSync(join(top, 'data', 'vendor-accounts.json'))
    // The app's guard reads them from its own environment: here the worfy data folder of this test.
    const asked: string[] = []
    const run = fakePreToolUse(
      await productHooks(
        { ...request(), cwd: project, kind: 'product', askProductWrite: (question) => (asked.push(question.target.path), Promise.resolve('once')) },
        () => Promise.resolve(join(project, 'docs', 'product')),
        () => null,
      ),
    )
    const said = await run?.({ toolName: 'Write', toolUseId: 't', input: { file_path: join(dataDir, 'projects.json') }, cwd: project }, new AbortController().signal)
    expect(said?.decision).toBe('deny')
    expect(asked).toEqual([])
  })

  it('makes no hooks for a plain Session', async () => {
    const { productHooks } = await import('../../src/main/vendors/claude/query')
    expect(await productHooks(request(), () => Promise.resolve('/x'), () => null)).toBeUndefined()
  })
})
