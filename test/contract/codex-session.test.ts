// The SessionHandle of the Codex driver (src/main/vendors/codex/session.ts, worfy-multi-vendor ticket 20)
// on the fake app-server (WORFY_CODEX=fake, which test/setup-contract.ts sets): a turn, steer during a
// turn, Interrupt, resume, the model, effort and preset of the next turn, approvals and their answers,
// an unattended Session, a crash, starts that fail without leaving a process, and the slash menu
// (ticket 22: skills, /compact, /review). What worfy sent is read from the fake's log (WORFY_CODEX_LOG).
//
// The fake runs under scriptNode() (test/script-node.ts) through the spawn stand-in of the session
// part, as in test/contract/codex-app-server.test.ts. A preload module of the test's own (`--import`)
// stops the fake with exit code 101 when worfy sends the method WORFY_TEST_CRASH_ON, and writes the
// lines WORFY_TEST_INJECT to its stdout right after the fake wrote a message of the method
// WORFY_TEST_INJECT_AFTER: what no script can play — a request Codex resolves itself, a line that is
// not JSON, a method the schema does not know, a notification of another thread. Under
// WORFY_TEST_HOLD_MS it also starts a child that holds the fake's stdout after the fake exited (HOLDER).
// HOLDER does not keep the pipe open on Windows; holdClose() holds back the 'close' of the fake's
// process itself, the same on every OS.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS, type SessionSettings } from '../../src/shared/agent/settings'
import { PermissionGate, UNKNOWN_AGENT } from '../../src/main/agent/permissions'
import { Session, type SessionVendorParts } from '../../src/main/agent/session'
import { NO_OUTSIDE_SIGNS } from '../../src/main/agent/session/quiet-signs'
import { ATTENDED } from '../../src/main/agent/session-settings'
import { hasExited, within } from '../../src/main/agent/session/process'
import { NOT_STARTED, type AgentProcess, type PermissionAsk, type PermissionAsker, type PermissionPick, type RefusalDetails, type SessionHandle, type SessionPart, type SessionStart } from '../../src/main/vendors/session'
import { OUTPUT_AFTER_EXIT_MS } from '../../src/main/vendors/codex/app-server'
import { UNATTENDED_DECLINED_MESSAGE } from '../../src/main/vendors/codex/approvals'
import { codexTranscript } from '../../src/main/vendors/codex/history'
import type { Thread } from '../../src/main/vendors/codex/protocol/ts/v2/Thread'
import { agentTurns } from '../../src/shared/agent-turn/model'
import { mainThreadEvents } from '../../src/shared/transcript/parse'
import { idle } from '../../src/main/update/idle'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { sessionAttention } from '../../src/main/assistant/core/sources'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { codexDriver } from '../../src/main/vendors/codex'
import { CODEX_CAPABILITIES, codexCapabilities, codexRunnableModels } from '../../src/main/vendors/codex/capabilities'
import { CODEX_COMPACT_PROMPT, codexSessions, SUBAGENT_LOOK_MS, SUBAGENT_LOOKS } from '../../src/main/vendors/codex/session'
import { BACKGROUND_STALL_MS } from '../../src/shared/autopilot/cycle'
import { dataRoot } from '../../src/main/storage/paths'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }

/** How long the fake may take to send what a test waits for. */
const ANSWER_MS = ms(10_000)

/**
 * A child of the fake that holds the fake's stdout after the fake exited, as a process the app-server
 * leaves behind would: once the fake is gone it waits WORFY_TEST_LATE_MS, writes WORFY_TEST_LATE_LINE
 * (if any), and exits WORFY_TEST_HOLD_MS after the fake did — after a minute at the latest.
 */
const HOLDER = `const parent = Number(process.env.WORFY_TEST_PARENT)
const alive = () => { try { process.kill(parent, 0); return true } catch { return false } }
setTimeout(() => process.exit(0), 60000)
const watch = setInterval(() => {
  if (alive()) return
  clearInterval(watch)
  const line = process.env.WORFY_TEST_LATE_LINE
  if (line) setTimeout(() => process.stdout.write(line), Number(process.env.WORFY_TEST_LATE_MS))
  setTimeout(() => process.exit(0), Number(process.env.WORFY_TEST_HOLD_MS))
}, 10)
`

const PRELOAD = `import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
if (process.env.WORFY_TEST_HOLD_MS) {
  const holder = spawn(process.execPath, ['-e', ${JSON.stringify(HOLDER)}], {
    stdio: ['ignore', 'inherit', 'ignore'],
    env: { ...process.env, WORFY_TEST_PARENT: String(process.pid) },
  })
  writeFileSync(join(dirname(process.env.WORFY_CODEX_LOG), 'holder.pid'), String(holder.pid))
}
const crashOn = process.env.WORFY_TEST_CRASH_ON
if (crashOn) process.stdin.on('data', (chunk) => {
  if (String(chunk).includes('"method":"' + crashOn + '"')) {
    process.stderr.write('panic: the fake app-server crashed on ' + crashOn + '\\n')
    process.exit(101)
  }
})
const injectAfter = process.env.WORFY_TEST_INJECT_AFTER
const lines = process.env.WORFY_TEST_INJECT
if (injectAfter && lines) {
  const write = process.stdout.write.bind(process.stdout)
  let injected = false
  process.stdout.write = (chunk, ...rest) => {
    const written = write(chunk, ...rest)
    if (!injected && String(chunk).includes('"method":"' + injectAfter + '"')) {
      injected = true
      write(lines)
    }
    return written
  }
}
`

const roots: string[] = []
const handles: SessionHandle[] = []
/** Every process the spawn stand-in started: one a test left running is killed by its pid. */
const children: ChildProcess[] = []
afterEach(async () => {
  for (const handle of handles.splice(0)) handle.close()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  for (const root of roots.splice(0)) {
    const holder = holderOf(root)
    if (holder !== null && alive(holder)) process.kill(holder, 'SIGKILL')
    removeTestTree(root)
  }
})

/** The pid of the child that holds the fake's stdout (HOLDER), if the fake in `root` started one. */
function holderOf(root: string): number | null {
  const file = join(root, 'holder.pid')
  return existsSync(file) ? Number(readFileSync(file, 'utf8')) : null
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Waits until `check` holds, looking every 20 ms, for ANSWER_MS at most. */
async function eventually(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + ANSWER_MS
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`not in time: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

interface Logged {
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { code: number; message: string }
}

interface Ask {
  request: PermissionAsk
  answer: (picked: PermissionPick) => void
  refuse: () => void
}

/** The 'close' of one process held back: it reaches the process's listeners only after release(). */
interface CloseHold {
  release: () => void
  /** Whether the process's listeners got its 'close'. */
  closed: () => boolean
}

/**
 * Holds back the 'close' of `child` — the end of its stdout and stderr — until release(), as a pipe a
 * child of the process still held would: what the process wrote still arrives, only the end of its
 * output waits.
 */
function holdClose(child: ChildProcess): CloseHold {
  const emit = child.emit.bind(child)
  let released = false
  let closed = false
  let held: unknown[] | null = null
  const pass = (args: unknown[]): void => {
    closed = true
    emit('close', ...args)
  }
  child.emit = ((event: string | symbol, ...args: unknown[]): boolean => {
    if (event !== 'close') return emit(event, ...args)
    if (released) pass(args)
    else held = args
    return true
  }) as ChildProcess['emit']
  return {
    release: () => {
      released = true
      if (held !== null) pass(held)
    },
    closed: () => closed,
  }
}

/** A session part over the fake playing `script`, and what a test looks at. */
interface Fake {
  part: SessionPart
  root: string
  log: string
  spawnedChildren: ChildProcess[]
  /** The environment each process the stand-in started got, in the order of `spawnedChildren`. */
  spawnedEnvs: NodeJS.ProcessEnv[]
  /** With `holdClose`, the 'close' of each process the stand-in started, in the order of `spawnedChildren`. */
  holds: CloseHold[]
  /** What worfy sent the fake so far. */
  logged: () => Logged[]
  requests: (method: string) => Logged[]
  /** The answers worfy gave to the fake's requests. */
  answers: () => Logged[]
}

function fake(script: string, env: Record<string, string> = {}, options: { holdClose?: boolean } = {}): Fake {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-session-'))
  roots.push(root)
  const log = join(root, 'codex.log')
  const preload = join(root, 'preload.mjs')
  writeFileSync(preload, PRELOAD)
  const spawnedChildren: ChildProcess[] = []
  const spawnedEnvs: NodeJS.ProcessEnv[] = []
  const holds: CloseHold[] = []
  const spawnProcess = (_file: string, args: readonly string[], spawnOptions: SpawnOptions): ChildProcess => {
    spawnedEnvs.push(spawnOptions.env ?? {})
    const child = spawn(scriptNode(), ['--import', pathToFileURL(preload).href, ...args], spawnOptions)
    children.push(child)
    spawnedChildren.push(child)
    if (options.holdClose === true) holds.push(holdClose(child))
    return child
  }
  const part = codexSessions(() =>
    Promise.resolve({
      runtime: RUNTIME,
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: script, WORFY_CODEX_LOG: log, ...env },
      spawnProcess,
      log: () => undefined,
    }),
  )
  const logged = (): Logged[] => {
    try {
      return readFileSync(log, 'utf8').trim().split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Logged)
    } catch {
      return []
    }
  }
  return {
    part,
    root,
    log,
    spawnedChildren,
    spawnedEnvs,
    holds,
    logged,
    requests: (method) => logged().filter((message) => message.method === method),
    answers: () => logged().filter((message) => message.method === undefined),
  }
}

type ScriptStep = Record<string, unknown>

/** The steps of the script `name`. */
const scriptOf = (name: string): ScriptStep[] =>
  readFileSync(join(REPO, 'test', 'fixtures', 'codex-scripts', `${name}.jsonl`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as ScriptStep)

/** The fake playing `steps`: a script of the test's own. */
function fakeOf(steps: readonly ScriptStep[]): Fake {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-session-'))
  roots.push(folder)
  writeFileSync(join(folder, 'own.jsonl'), steps.map((step) => JSON.stringify(step)).join('\n'))
  return fake('own', { WORFY_CODEX_SCRIPTS: folder })
}

/** A live handle, with everything its Session would see. */
interface Live {
  handle: SessionHandle
  events: AgentEvent[]
  /** Settles when the events end: null when they ended, or the error they ended with. */
  ended: Promise<Error | null>
  until: (match: (event: AgentEvent) => boolean, what: string) => Promise<AgentEvent>
  asks: Ask[]
  refused: [string, string, RefusalDetails][]
  stderr: string[]
  spawned: AgentProcess[]
}

interface Options {
  settings?: SessionSettings
  unattended?: boolean
  resume?: string
  /** The gate the Session answers approvals with; one that records every request by default. */
  permissions?: PermissionAsker
  /** The Epic of the Wave the Session runs (SessionStart.epic). */
  epic?: string
  /** The file of the guard's refusals (SessionStart.guardLog). */
  guardLog?: string
}

/** What a Session gives its driver, with every call recorded in `into`. */
function startOptions(at: Fake, into: Pick<Live, 'asks' | 'refused' | 'stderr' | 'spawned'>, options: Options): SessionStart {
  return {
    cwd: at.root,
    settings: options.settings ?? DEFAULT_SETTINGS,
    unattended: options.unattended ?? false,
    orchestrator: false,
    ...(options.epic === undefined ? {} : { epic: options.epic }),
    ...(options.guardLog === undefined ? {} : { guardLog: options.guardLog }),
    permissions: options.permissions ?? {
      ask: (request) =>
        new Promise<PermissionPick>((resolve, reject) => {
          into.asks.push({ request, answer: resolve, refuse: () => reject(new Error('the gate failed')) })
        }),
      askQuestions: () => Promise.resolve({ outcome: 'cancelled' }),
    },
    refused: (subject, message, details) => into.refused.push([subject, message, details]),
    stderr: (data) => into.stderr.push(data),
    spawned: (child) => into.spawned.push(child),
  }
}

async function live(at: Fake, options: Options = {}): Promise<Live> {
  const into = { asks: [] as Ask[], refused: [] as [string, string, RefusalDetails][], stderr: [] as string[], spawned: [] as AgentProcess[] }
  const opts = startOptions(at, into, options)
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
  const until = async (match: (event: AgentEvent) => boolean, what: string): Promise<AgentEvent> => {
    await eventually(() => events.some(match), `${what}; the events: ${JSON.stringify(events)}`)
    return events.find(match) as AgentEvent
  }
  return { handle, events, ended, until, ...into }
}

const text = (value: string) => ({ type: 'text', text: value, text_elements: [] })
const isResult = (event: AgentEvent): boolean => event.type === 'result'
const message = (value: string) => ({ text: value, attachments: [] })
const deltaOf = (value: string) => (event: AgentEvent): boolean => event.type === 'delta' && event.text === value

describe('a Codex Session: start and turns', () => {
  it('starts a thread with the folder and the preset, then a turn: init with the thread\'s id, the answer, the context and the result', async () => {
    const at = fake('turn')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    await session.handle.send(message('Say hello'))
    await session.until(isResult, 'the result')
    expect(session.events).toEqual([
      { type: 'account', loggedIn: true, subscriptionType: null, apiProvider: null, tokenSource: null },
      { type: 'init', sdkSessionId: 'thr_fake_1', model: 'gpt-5.5-codex', permissionMode: 'full-access', apiKeySource: 'none', cwd: at.root, claudeCodeVersion: '0.166.0', slashCommands: [] },
      { type: 'delta', kind: 'text', text: 'Hello', parentToolUseId: null },
      { type: 'delta', kind: 'text', text: ' from the fake Codex.', parentToolUseId: null },
      { type: 'text', text: 'Hello from the fake Codex.', messageId: 'msg_1', parentToolUseId: null, synthetic: false },
      { type: 'context', usage: { percentage: 0, totalTokens: 1240, windowTokens: 272000, autoCompactThreshold: null, autoCompactEnabled: false } },
      {
        type: 'result',
        subtype: 'success',
        isError: false,
        error: null,
        text: 'Hello from the fake Codex.',
        costUsd: 0,
        durationMs: 3000,
        numTurns: 1,
        usage: { inputTokens: 1200, outputTokens: 40, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
        terminalReason: 'completed',
        interrupted: false,
      },
    ])
    // DEFAULT_SETTINGS run in bypassPermissions: Codex's "Full access".
    expect(at.requests('thread/start').map((request) => request.params)).toEqual([
      { cwd: at.root, approvalPolicy: 'never', sandbox: 'danger-full-access', config: { compact_prompt: CODEX_COMPACT_PROMPT } },
    ])
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('Say hello')] }])
    expect(session.spawned).toEqual(at.spawnedChildren)
  })

  it('starts the thread on the model named, and gives the effort to the first turn', async () => {
    const at = fake('turn')
    const session = await live(at, { settings: { model: 'gpt-5.4', effort: 'low', permissionMode: 'default' } })
    await session.handle.send(message('Say hello'))
    const init = await session.until((event) => event.type === 'init', 'init')
    expect(init).toMatchObject({ model: 'gpt-5.5-codex', permissionMode: 'read-only' })
    expect(at.requests('thread/start').map((request) => request.params)).toEqual([
      { cwd: at.root, approvalPolicy: 'on-request', sandbox: 'read-only', model: 'gpt-5.4', config: { compact_prompt: CODEX_COMPACT_PROMPT } },
    ])
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('Say hello')], effort: 'low' }])
  })

  it('a message during a turn steers it (turn/steer with the turn\'s id), and the turn goes on to its result', async () => {
    const at = fake('steer')
    const session = await live(at)
    await session.handle.send(message('Fix the build'))
    await session.until(deltaOf('Working on it'), 'the first delta')
    await session.handle.send(message('Mind the tests'))
    await session.until(isResult, 'the result')
    expect(at.requests('turn/steer').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('Mind the tests')], expectedTurnId: 'turn_1' }])
    expect(at.requests('turn/start')).toHaveLength(1)
    expect(session.events.some(deltaOf(', and taking your note into account.'))).toBe(true)
  })

  it('a message sent right after another, before Codex named the turn, steers the turn that one starts', async () => {
    const at = fake('steer')
    const session = await live(at)
    // Both at once: the second waits for the first, which is done once turn/start answered with the turn.
    await Promise.all([session.handle.send(message('Fix the build')), session.handle.send(message('Mind the tests'))])
    await session.until(isResult, 'the result')
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('Fix the build')] }])
    expect(at.requests('turn/steer').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('Mind the tests')], expectedTurnId: 'turn_1' }])
  })

  it('Interrupt sends turn/interrupt for the running turn; the turn ends as interrupted; with no turn it sends nothing', async () => {
    const at = fake('interrupt')
    const session = await live(at)
    await session.handle.send(message('Do a long task'))
    await session.until(deltaOf('Starting a long task'), 'the delta')
    await session.handle.interrupt()
    const result = await session.until(isResult, 'the result')
    expect(result).toMatchObject({ subtype: 'interrupted', isError: true, error: 'The turn was interrupted.', interrupted: true })
    expect(at.requests('turn/interrupt').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', turnId: 'turn_1' }])
    await session.handle.interrupt()
    expect(at.requests('turn/interrupt')).toHaveLength(1)
  })

  it('Interrupt called with a send, neither waiting for the other, interrupts the turn that send starts', async () => {
    const at = fake('interrupt')
    const session = await live(at)
    await Promise.all([session.handle.send(message('Do a long task')), session.handle.interrupt()])
    const result = await session.until(isResult, 'the result')
    expect(result).toMatchObject({ subtype: 'interrupted', interrupted: true })
    expect(at.requests('turn/interrupt').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', turnId: 'turn_1' }])
  })

  it('a message Codex refuses to take into the running turn is a notice; the turn goes on', async () => {
    const at = fake('interrupt')
    const session = await live(at)
    await session.handle.send(message('Do a long task'))
    await session.until(deltaOf('Starting a long task'), 'the delta')
    await session.handle.send(message('And this'))
    const notice = await session.until((event) => event.type === 'notice', 'the notice')
    expect(notice).toMatchObject({ kind: 'notification', text: expect.stringMatching(/^Codex did not take the message into the running turn: Codex app-server refused turn\/steer: fake app-server: waits for turn\/interrupt/) as unknown as string })
    expect(session.events.some(isResult)).toBe(false)
    await session.handle.interrupt()
    await session.until(isResult, 'the result')
  })

  it('a message whose turn/steer Codex refuses because that turn has just ended starts the next turn, without a notice', async () => {
    const at = fake('steer-after-turn-end')
    const session = await live(at)
    await session.handle.send(message('Fix the build'))
    await session.until(deltaOf('The build is fixed'), 'the first delta')
    // The fake ends turn_1 once this turn/steer reached it ("after"), and refuses the turn/steer only then,
    // waiting for the next turn/start: the turn ended while the message was on its way.
    await session.handle.send(message('Mind the tests'))
    expect(at.requests('turn/steer').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('Mind the tests')], expectedTurnId: 'turn_1' }])
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([
      { threadId: 'thr_fake_1', input: [text('Fix the build')] },
      { threadId: 'thr_fake_1', input: [text('Mind the tests')] },
    ])
    await eventually(() => session.events.filter(isResult).length === 2, 'the result of the second turn')
    expect(session.events.some(deltaOf('The tests pass too.'))).toBe(true)
    expect(session.events.some((event) => event.type === 'notice' && event.text.startsWith('Codex did not take the message into the running turn'))).toBe(false)
  })

  it('a turn Codex refuses to start ends at once with a result that says why, and its changes go with the next turn', async () => {
    const at = fake('turn')
    const session = await live(at)
    await session.handle.send(message('Say hello'))
    await session.until(isResult, 'the first result')
    await session.handle.setModel('gpt-5.4')
    await session.handle.send(message('Again'))
    await eventually(() => session.events.filter(isResult).length === 2, 'the second result')
    await session.handle.send(message('Once more'))
    await eventually(() => session.events.filter(isResult).length === 3, 'the third result')
    expect(at.requests('turn/start').map((request) => request.params?.model)).toEqual([undefined, 'gpt-5.4', 'gpt-5.4'])
    expect(session.events.filter(isResult)[1]).toEqual({
      type: 'result',
      subtype: 'error',
      isError: true,
      error: expect.stringMatching(/^Codex did not start the turn: Codex app-server refused turn\/start: fake app-server: waits for nothing: the script turn has ended/) as unknown as string,
      text: null,
      costUsd: 0,
      durationMs: 0,
      numTurns: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      terminalReason: 'error',
      interrupted: false,
    })
  })

  it('resumes a thread another process started (thread/resume), and its turns go on', async () => {
    const home = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-home-'))
    roots.push(home)
    const first = fake('turn', { WORFY_CODEX_HOME: home })
    const before = await live(first)
    await before.handle.send(message('Say hello'))
    await before.until(isResult, 'the first result')
    before.handle.close()
    await eventually(() => first.spawnedChildren.every(hasExited), 'the first process exited')

    const at = fake('resume', { WORFY_CODEX_HOME: home })
    const session = await live(at, { resume: 'thr_fake_1' })
    await session.handle.send(message('Say hello again'))
    const result = await session.until(isResult, 'the result')
    expect(result).toMatchObject({ isError: false, text: 'Hello again.' })
    expect(session.events.find((event) => event.type === 'init')).toMatchObject({ sdkSessionId: 'thr_fake_1' })
    expect(at.requests('thread/resume').map((request) => request.params)).toEqual([
      { threadId: 'thr_fake_1', cwd: at.root, approvalPolicy: 'never', sandbox: 'danger-full-access', config: { compact_prompt: CODEX_COMPACT_PROMPT } },
    ])
    expect(at.requests('thread/start')).toEqual([])
  })

  it('gives the thread the compaction rules of the Harness as compact_prompt in its config (worfy-continuity ticket 12)', async () => {
    const rules = readFileSync(join(REPO, 'harness', 'hooks', 'rules', 'compaction.md'), 'utf8')
    const at = fake('turn')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    const [start] = at.requests('thread/start')
    const config = start?.params?.config as Record<string, unknown> | undefined
    expect(config?.compact_prompt).toBe(CODEX_COMPACT_PROMPT)
    // A whole prompt, since compact_prompt replaces Codex's own (the spike of ticket 01, question 5): a task, then the rules.
    expect(CODEX_COMPACT_PROMPT).toMatch(/^Compact the conversation so far/)
    expect(CODEX_COMPACT_PROMPT).toContain(rules.trim())
  })

  it('a Session that runs a Wave starts the app-server with WORFY_EPIC, which its shells and hooks inherit; one of no Wave gets the environment as it is (worfy-continuity ticket 12)', async () => {
    const wave = fake('turn')
    await (await live(wave, { epic: 'ep-a' })).until((event) => event.type === 'account', 'account')
    expect(wave.spawnedEnvs[0]?.WORFY_EPIC).toBe('ep-a')
    // Not pinned in the shell environment policy: the variable rides the process's own environment.
    expect(wave.requests('thread/start')[0]?.params?.config).toEqual({ compact_prompt: CODEX_COMPACT_PROMPT })

    const plain = fake('turn')
    await (await live(plain)).until((event) => event.type === 'account', 'account')
    expect(plain.spawnedEnvs[0]?.WORFY_EPIC).toBe(process.env.WORFY_EPIC)
  })

  it('an unattended Session starts the app-server with WORFY_UNATTENDED=1 and the moved data folder, which the guard hook reads (worfy-harness-guarantees ticket 06)', async () => {
    const unattended = fake('turn')
    await (await live(unattended, { unattended: true })).until((event) => event.type === 'account', 'account')
    expect(unattended.spawnedEnvs[0]?.WORFY_UNATTENDED).toBe('1')
    // The contract tests move worfy's data folder (test/setup-contract.ts): the guard is told where it is.
    expect(unattended.spawnedEnvs[0]?.WORFY_GUARD_DATA_DIR).toBe(dataRoot())

    const manual = fake('turn')
    await (await live(manual)).until((event) => event.type === 'account', 'account')
    expect(manual.spawnedEnvs[0]?.WORFY_UNATTENDED).toBeUndefined()

    // A Wave's Session (an Epic) keeps the guard's variables under the Epic's.
    const wave = fake('turn')
    await (await live(wave, { unattended: true, epic: 'ep-a' })).until((event) => event.type === 'account', 'account')
    expect(wave.spawnedEnvs[0]).toMatchObject({ WORFY_UNATTENDED: '1', WORFY_GUARD_DATA_DIR: dataRoot(), WORFY_EPIC: 'ep-a' })
  })

  it('a Session with a guard file starts the app-server with WORFY_GUARD_LOG, which the guard hook inherits; one without gets the environment as it is (worfy-harness-guarantees ticket 10)', async () => {
    const guarded = fake('turn')
    await (await live(guarded, { guardLog: '/data/guard-log/s1.jsonl' })).until((event) => event.type === 'account', 'account')
    expect(guarded.spawnedEnvs[0]?.WORFY_GUARD_LOG).toBe('/data/guard-log/s1.jsonl')
    expect(guarded.requests('thread/start')[0]?.params?.config).toEqual({ compact_prompt: CODEX_COMPACT_PROMPT })

    const plain = fake('turn')
    await (await live(plain)).until((event) => event.type === 'account', 'account')
    expect(plain.spawnedEnvs[0]?.WORFY_GUARD_LOG).toBe(process.env.WORFY_GUARD_LOG)

    // Both sets together, with and without an Epic: the guard's variables of ticket 06 and the refusal file.
    const both = fake('turn')
    await (await live(both, { unattended: true, guardLog: '/data/guard-log/s2.jsonl' })).until((event) => event.type === 'account', 'account')
    expect(both.spawnedEnvs[0]).toMatchObject({ WORFY_UNATTENDED: '1', WORFY_GUARD_DATA_DIR: dataRoot(), WORFY_GUARD_LOG: '/data/guard-log/s2.jsonl' })
    const bothWave = fake('turn')
    await (await live(bothWave, { unattended: true, epic: 'ep-a', guardLog: '/data/guard-log/s3.jsonl' })).until((event) => event.type === 'account', 'account')
    expect(bothWave.spawnedEnvs[0]).toMatchObject({ WORFY_UNATTENDED: '1', WORFY_GUARD_DATA_DIR: dataRoot(), WORFY_EPIC: 'ep-a', WORFY_GUARD_LOG: '/data/guard-log/s3.jsonl' })
  })
})

describe('a Codex Session: a turn that ended leaves the Session idle (worfy-multi-vendor ticket 47)', () => {
  it('a turn/completed in a status the translator does not know still ends the turn with its answer', async () => {
    const at = fake('turn-end-in-progress')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    await session.handle.send(message('Say hello'))
    const end = await session.until(isResult, 'the result of a turn/completed in status inProgress')
    expect(end).toMatchObject({ type: 'result', subtype: 'success', isError: false, text: 'Hello from the fake Codex.', terminalReason: 'inProgress', interrupted: false })
    // The turn is over for the Session's own bookkeeping too: Interrupt has nothing to stop.
    await session.handle.interrupt()
    expect(at.requests('turn/interrupt')).toEqual([])
  })

  it('a system error of the thread, in the order the live Codex sends it (systemError, error, turn/completed), ends the turn once, with Codex\'s error and its kind', async () => {
    const at = fake('turn-system-error')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    await session.handle.send(message('Say hello'))
    await session.until(isResult, 'the result of the failed turn')
    // The script's last step, after the turn/completed, is a context of 1241 tokens: once it is here, the turn/completed was taken.
    await session.until((event) => event.type === 'context' && event.usage?.totalTokens === 1241, 'the context after the turn/completed')
    const results = session.events.filter(isResult)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({
      type: 'result',
      subtype: 'error',
      isError: true,
      error: "The 'no-such-model' model is not supported when using Codex with a ChatGPT account.",
      terminalReason: 'modelNotFound',
      interrupted: false,
    })
  })
})

describe('a Codex Session: model, effort and preset', () => {
  it('lists the models of model/list, page by page, once; the next turn takes what changed, and Default is Codex\'s default model and its effort', async () => {
    const at = fake('settings')
    const session = await live(at)
    await session.handle.send(message('One'))
    await session.until(isResult, 'the first result')

    const capabilities = await codexCapabilities(session.handle)
    expect(capabilities.models).toEqual([
      { id: 'gpt-5.5-codex', label: 'GPT-5.5 Codex', effortLevels: ['low', 'medium', 'high', 'xhigh'] },
      { id: 'gpt-5.4', label: 'GPT-5.4', effortLevels: ['minimal', 'low', 'medium', 'high'] },
    ])
    expect(capabilities.effortLevels).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh'])
    expect(await session.handle.models()).toEqual([
      // Each row names the level its model runs at while none is picked, for the Session header (worfy-polish 52).
      { value: null, displayName: 'Default (GPT-5.5 Codex)', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' },
      { value: 'gpt-5.5-codex', displayName: 'GPT-5.5 Codex', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' },
      // Codex's own `minimal` since the pickers read the capabilities (worfy-multi-vendor ticket 25).
      { value: 'gpt-5.4', displayName: 'GPT-5.4', efforts: ['minimal', 'low', 'medium', 'high'], defaultEffort: 'low' },
    ])
    // Hidden models too (worfy-polish 218, round 2): the picker leaves them out, a scheduled run may name one.
    expect(at.requests('model/list').map((request) => request.params)).toEqual([{ includeHidden: true }, { cursor: 'page-2', includeHidden: true }])
    expect(await codexRunnableModels(session.handle)).toEqual(['gpt-5.5-codex', 'gpt-5.4', 'gpt-5.4-internal'])

    await session.handle.setModel('gpt-5.4')
    await session.handle.setEffort('high')
    await session.handle.setPermissionPreset('read-only')
    await expect(session.handle.setPermissionPreset('ask-everything')).rejects.toThrow('ask-everything is no permission preset of Codex')
    await session.handle.send(message('Two'))
    await eventually(() => session.events.filter(isResult).length === 2, 'the second result')

    await session.handle.setModel(null)
    await session.handle.setEffort(null)
    await session.handle.setPermissionPreset('acceptEdits')
    await session.handle.send(message('Three'))
    await eventually(() => session.events.filter(isResult).length === 3, 'the third result')

    // A change makes no request of its own: the next turn/start carries it, and only what changed.
    expect(at.logged().flatMap((logged) => (logged.id === undefined || logged.method === undefined ? [] : [logged.method]))).toEqual([
      'initialize', 'thread/start', 'turn/start', 'model/list', 'model/list', 'turn/start', 'turn/start',
    ])
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([
      { threadId: 'thr_fake_1', input: [text('One')] },
      { threadId: 'thr_fake_1', input: [text('Two')], model: 'gpt-5.4', effort: 'high', approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly', networkAccess: false } },
      {
        threadId: 'thr_fake_1',
        input: [text('Three')],
        model: 'gpt-5.5-codex',
        effort: 'medium',
        approvalPolicy: 'on-request',
        sandboxPolicy: { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
      },
    ])
    expect(session.events.filter((event) => event.type === 'init').map((event) => event.type === 'init' && [event.model, event.permissionMode])).toEqual([
      ['gpt-5.5-codex', 'full-access'],
      ['gpt-5.4', 'read-only'],
      ['gpt-5.5-codex', 'auto'],
    ])
  })

  it('a thread that names no model: the turn\'s init names the default model of model/list, and turn/start names no model (worfy-polish 52)', async () => {
    const at = fake('default-model')
    const session = await live(at)
    await session.handle.send(message('One'))
    await session.until(isResult, 'the result')
    expect(at.logged().flatMap((logged) => (logged.id === undefined || logged.method === undefined ? [] : [logged.method]))).toEqual(['initialize', 'thread/start', 'model/list', 'turn/start'])
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('One')] }])
    expect(session.events.filter((event) => event.type === 'init').map((event) => event.type === 'init' && event.model)).toEqual(['gpt-5.5-codex'])
  })

  it('a model/list Codex refuses gives no models and the static capabilities, and is asked again next time', async () => {
    const at = fake('turn')
    const session = await live(at)
    expect(await session.handle.models()).toEqual([])
    expect(await codexCapabilities(session.handle)).toBe(CODEX_CAPABILITIES)
    expect(at.requests('model/list')).toHaveLength(2)
  })

  // worfy-polish ticket 434: `model_reasoning_effort` of config.toml, which the thread's start names (`reasoningEffort`).
  describe('a thread that runs at a level of its own', () => {
    const settingsScript = (method: 'thread/start' | 'thread/resume', reasoningEffort = 'xhigh'): ScriptStep[] =>
      scriptOf('settings').map((step) => (step['expect'] === 'thread/start' ? { ...step, expect: method, result: { ...(step['result'] as ScriptStep), reasoningEffort } } : step))
    const efforts = (at: Fake) => at.requests('turn/start').map((request) => request.params?.['effort'])
    const defaults = async (session: Live) => (await session.handle.models()).map((row) => row.defaultEffort)

    // The script's gpt-5.5-codex has xhigh, its gpt-5.4 has not; neither has ultra.
    it.each([
      ['is shown while none is picked, for a model that has it, and Default after a pick goes back to it', 'xhigh', ['xhigh', 'xhigh', 'low'], 'xhigh'],
      ['that the model does not have is neither shown nor sent: Default is the model\'s own', 'ultra', ['medium', 'medium', 'low'], 'medium'],
    ])('%s', async (_case, level, shown, sent) => {
      const at = fakeOf(settingsScript('thread/start', level))
      const session = await live(at)
      await session.handle.send(message('One'))
      await session.until(isResult, 'the first result')
      expect(await defaults(session)).toEqual(shown)
      await session.handle.setEffort('high')
      await session.handle.send(message('Two'))
      await eventually(() => session.events.filter(isResult).length === 2, 'the second result')
      await session.handle.setEffort(null)
      await session.handle.send(message('Three'))
      await eventually(() => session.events.filter(isResult).length === 3, 'the third result')
      expect(efforts(at)).toEqual([undefined, 'high', sent])
    })

    it('of a resumed thread counts with none picked; with a pick it may be that pick, so Default stays the model\'s', async () => {
      const resumed = async (effort: string | null) => {
        const at = fakeOf(settingsScript('thread/resume'))
        const session = await live(at, { resume: 'thr_fake_1', settings: { ...DEFAULT_SETTINGS, effort } })
        await session.handle.send(message('One'))
        await session.until(isResult, 'the first result')
        const shown = await defaults(session)
        await session.handle.setEffort('low')
        await session.handle.send(message('Two'))
        await eventually(() => session.events.filter(isResult).length === 2, 'the second result')
        await session.handle.setEffort(null)
        await session.handle.send(message('Three'))
        await eventually(() => session.events.filter(isResult).length === 3, 'the third result')
        return { shown, sent: efforts(at) }
      }
      expect(await resumed(null)).toEqual({ shown: ['xhigh', 'xhigh', 'low'], sent: [undefined, 'low', 'xhigh'] })
      expect(await resumed('high')).toEqual({ shown: ['medium', 'medium', 'low'], sent: ['high', 'low', 'medium'] })
    })
  })

  it('without model/list a Default model or effort waits: the next turn names neither', async () => {
    const at = fake('turn')
    const session = await live(at, { settings: { model: 'gpt-5.4', effort: 'high', permissionMode: 'bypassPermissions' } })
    await session.handle.setModel(null)
    await session.handle.setEffort(null)
    await session.handle.send(message('Say hello'))
    await session.until(isResult, 'the result')
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('Say hello')] }])
  })
})

describe('a Codex Session: approvals', () => {
  it('a command and a file change become permission requests with Codex\'s four answers; the answer picked goes back', async () => {
    const at = fake('approval')
    const session = await live(at)
    await session.handle.send(message('Run the tests'))
    await eventually(() => session.asks.length === 1, 'the first approval')
    const [command] = session.asks as [Ask]
    expect(command.request).toMatchObject({ subject: 'pnpm test', toolName: 'commandExecution', toolUseId: 'cmd_1' })
    expect(command.request.options.map((option) => option.id)).toEqual(['accept', 'acceptForSession', 'decline', 'cancel'])
    expect(command.request.signal.aborted).toBe(false)
    command.answer('acceptForSession')
    await eventually(() => session.asks.length === 2, 'the second approval')
    const files = session.asks[1] as Ask
    expect(files.request).toMatchObject({ subject: '/fake/project/README.md', toolName: 'fileChange', toolUseId: 'patch_1' })
    files.answer('decline')
    await session.until(isResult, 'the result')
    expect(at.answers()).toEqual([
      { id: 1, result: { decision: 'acceptForSession' } },
      { id: 2, result: { decision: 'decline' } },
    ])
  })

  it('a request the Session cancelled, or whose gate failed, is answered cancel', async () => {
    const at = fake('approval')
    const session = await live(at)
    await session.handle.send(message('Run the tests'))
    await eventually(() => session.asks.length === 1, 'the first approval')
    session.asks[0]?.answer(null)
    await eventually(() => session.asks.length === 2, 'the second approval')
    session.asks[1]?.refuse()
    await session.until(isResult, 'the result')
    expect(at.answers()).toEqual([
      { id: 1, result: { decision: 'cancel' } },
      { id: 2, result: { decision: 'cancel' } },
    ])
  })

  it('a command the person allowed and worfy could not let start is declined: the turn goes on (worfy-polish ticket 504)', async () => {
    const at = fake('approval')
    const session = await live(at)
    await session.handle.send(message('Run the tests'))
    await eventually(() => session.asks.length === 1, 'the first approval')
    session.asks[0]?.answer(NOT_STARTED)
    await eventually(() => session.asks.length === 2, 'the second approval')
    session.asks[1]?.answer('accept')
    await session.until(isResult, 'the result')
    expect(at.answers()).toEqual([
      { id: 1, result: { decision: 'decline' } },
      { id: 2, result: { decision: 'accept' } },
    ])
  })

  it('Interrupt answers an open approval cancel before turn/interrupt, and withdraws its request; a late answer sends nothing', async () => {
    const at = fake('approval-interrupt')
    const session = await live(at)
    await session.handle.send(message('Clean up'))
    await eventually(() => session.asks.length === 1, 'the approval')
    const ask = session.asks[0] as Ask
    expect(ask.request.subject).toBe('rm -rf build')
    await session.handle.interrupt()
    expect(ask.request.signal.aborted).toBe(true)
    ask.answer('accept')
    const result = await session.until(isResult, 'the result')
    expect(result).toMatchObject({ interrupted: true })
    const order = at.logged().slice(-2)
    expect(order).toEqual([
      { id: 1, result: { decision: 'cancel' } },
      { id: expect.any(Number) as unknown as number, method: 'turn/interrupt', params: { threadId: 'thr_fake_1', turnId: 'turn_1' } },
    ])
    expect(at.answers()).toHaveLength(1)
  })

  it('closing answers an open approval cancel, withdraws its request, ends the events and the process', async () => {
    const at = fake('approval-interrupt')
    const session = await live(at)
    await session.handle.send(message('Clean up'))
    await eventually(() => session.asks.length === 1, 'the approval')
    session.handle.close()
    expect(session.asks[0]?.request.signal.aborted).toBe(true)
    expect(await session.ended).toBeNull()
    await eventually(() => at.spawnedChildren.every(hasExited), 'the process exited')
    expect(at.answers()).toEqual([{ id: 1, result: { decision: 'cancel' } }])
  })

  it('an unattended Session declines every approval at once, asks no one, and reports each refusal', async () => {
    const at = fake('approval')
    const session = await live(at, { unattended: true })
    await session.handle.send(message('Run the tests'))
    await session.until(isResult, 'the result')
    expect(session.asks).toEqual([])
    expect(session.refused).toEqual([
      ['pnpm test', UNATTENDED_DECLINED_MESSAGE, { reason: 'The command runs outside the sandbox.' }],
      ['/fake/project/README.md', UNATTENDED_DECLINED_MESSAGE, { reason: 'The change writes a file.' }],
    ])
    expect(at.answers()).toEqual([
      { id: 1, result: { decision: 'decline' } },
      { id: 2, result: { decision: 'decline' } },
    ])
  })

  it('withdraws a request Codex resolved itself; what it cannot read, another thread\'s turn and a request it does not answer reach the Session as unknown', async () => {
    const inject = [
      { method: 'serverRequest/resolved', params: { threadId: 'thr_fake_1', requestId: 1 } },
      'not a JSON line',
      { method: 'thread/teleported', params: { threadId: 'thr_fake_1' } },
      { method: 'turn/completed', params: { threadId: 'thr_other', turn: { id: 'turn_x', items: [], status: 'completed' } } },
      { id: 'inject-1', method: 'item/tool/requestUserInput', params: { threadId: 'thr_fake_1', turnId: 'turn_1', itemId: 'ask_1', questions: [{ id: 'q1', header: 'Folder', question: 'Which folder?', options: null }], isBlocking: true } },
      { method: 'serverRequest/resolved', params: { threadId: 'thr_fake_1', requestId: 99 } },
    ]
    const lines = inject.map((each) => `${typeof each === 'string' ? each : JSON.stringify(each)}\n`).join('')
    const at = fake('approval-interrupt', { WORFY_TEST_INJECT_AFTER: 'item/commandExecution/requestApproval', WORFY_TEST_INJECT: lines })
    const session = await live(at)
    await session.handle.send(message('Clean up'))
    await eventually(() => session.asks.length === 1, 'the approval')
    await eventually(() => session.asks[0]?.request.signal.aborted === true, 'the request withdrawn')
    await session.until((event) => event.type === 'unknown' && event.sdkType === 'item/tool/requestUserInput', 'the request it does not answer')
    expect(session.events.filter((event) => event.type === 'unknown')).toEqual([
      { type: 'unknown', sdkType: 'not-json' },
      { type: 'unknown', sdkType: 'thread/teleported' },
      { type: 'unknown', sdkType: 'item/tool/requestUserInput' },
    ])
    // The person reads what Codex asked: it goes on without the answer (worfy-polish ticket 529).
    await session.until((event) => event.type === 'notice', 'the question')
    expect(session.events.filter((event) => event.type === 'notice')).toEqual([
      { type: 'notice', kind: 'notification', text: 'Codex asked a question worfy cannot show as a form, and goes on without the answer. Send it as a message if it matters: Which folder?', quotes: true },
    ])
    expect(session.events.some(isResult)).toBe(false)
    await eventually(() => at.answers().length === 1, 'the answer to the request it does not answer')
    expect(at.answers()).toEqual([{ id: 'inject-1', error: { code: -32601, message: 'worfy does not answer item/tool/requestUserInput' } }])
    // Nothing is left to answer cancel; the fake still waits for the answer it will not get, and refuses the interrupt.
    await expect(session.handle.interrupt()).rejects.toThrow(/^Codex did not interrupt the turn: Codex app-server refused turn\/interrupt: fake app-server: waits for the answer to item\/commandExecution\/requestApproval/)
    expect(at.answers()).toHaveLength(1)
  })

  it('asks a Subagent\'s approvals with the files of its own items, and gives that thread\'s items only as the Subagent\'s steps', async () => {
    const at = fake('subagent-approval')
    const session = await live(at)
    await session.handle.send(message('Delegate the docs'))
    await eventually(() => session.asks.length === 1, 'the Subagent\'s approval')
    const subagent = session.asks[0] as Ask
    expect(subagent.request).toMatchObject({
      subject: '/fake/project/sub.md',
      toolName: 'fileChange',
      toolUseId: 'patch_sub_1',
      input: { changes: [{ path: '/fake/project/sub.md', kind: { type: 'add' }, diff: '+written by the Subagent\n' }] },
      description: 'The Subagent writes a file.',
    })
    subagent.answer('accept')
    await eventually(() => session.asks.length === 2, 'the approval of an item never seen')
    session.asks[1]?.answer('decline')
    await eventually(() => session.asks.length === 3, 'the second approval of an item never seen')
    session.asks[2]?.answer('decline')
    await session.until(isResult, 'the result')
    expect(session.events.filter((event) => event.type === 'result')).toHaveLength(1)
    // The Subagent's file change is a step of the Subagent, by its thread (worfy-agent-activity ticket 04), never a call of the
    // Session's own thread; nothing else of that thread comes out.
    const ofSubagent = session.events.filter((event) => JSON.stringify(event).includes('patch_sub_1'))
    expect(ofSubagent).toEqual([
      expect.objectContaining({ type: 'tool_use', id: 'patch_sub_1', name: 'fileChange', parentToolUseId: 'thr_sub_1' }),
      expect.objectContaining({ type: 'tool_result', toolUseId: 'patch_sub_1', isError: false, parentToolUseId: 'thr_sub_1' }),
    ])
    expect(session.events.filter((event) => 'parentToolUseId' in event && event.parentToolUseId !== null)).toEqual(ofSubagent)
  })

  it('withdraws a Subagent\'s approval Codex resolved itself on that thread, and answers nothing', async () => {
    const resolved = `${JSON.stringify({ method: 'serverRequest/resolved', params: { threadId: 'thr_sub_1', requestId: 1 } })}\n`
    const at = fake('subagent-approval', { WORFY_TEST_INJECT_AFTER: 'item/fileChange/requestApproval', WORFY_TEST_INJECT: resolved })
    const session = await live(at)
    await session.handle.send(message('Delegate the docs'))
    await eventually(() => session.asks.length === 1, 'the Subagent\'s approval')
    await eventually(() => session.asks[0]?.request.signal.aborted === true, 'the request withdrawn')
    session.asks[0]?.answer('accept')
    session.handle.close()
    expect(await session.ended).toBeNull()
    expect(at.answers()).toEqual([])
  })

  // A Subagent's thread works on after the Session's own turn (worfy-polish ticket 408).
  const over = (threadId: string, turnId: string) =>
    `${JSON.stringify({ method: 'turn/completed', params: { threadId, turn: { id: turnId, items: [], status: 'completed', startedAt: 1793000000, completedAt: 1793000003, durationMs: 3000 } } })}\n`

  it('names the Subagent that asks an approval by its thread, and nobody for the Session\'s own', async () => {
    const own = await live(fake('approval'))
    await own.handle.send(message('Run the tests'))
    await eventually(() => own.asks.length === 1, 'the approval')
    expect(own.asks[0]?.request.agent).toBeNull()
    const delegated = await live(fake('subagent-approval'))
    await delegated.handle.send(message('Delegate the docs'))
    await eventually(() => delegated.asks.length === 1, 'the Subagent\'s approval')
    expect(delegated.asks[0]?.request.agent).toBe('thr_sub_1')
  })

  it('withdraws a Subagent\'s approval when the turn it was asked in, or its thread, is over; another turn\'s end leaves it', async () => {
    const closed = `${JSON.stringify({ method: 'thread/closed', params: { threadId: 'thr_sub_1' } })}\n`
    for (const end of [over('thr_sub_1', 'turn_sub_1'), closed]) {
      const at = fake('subagent-approval', { WORFY_TEST_INJECT_AFTER: 'item/fileChange/requestApproval', WORFY_TEST_INJECT: end })
      const session = await live(at)
      await session.handle.send(message('Delegate the docs'))
      await eventually(() => session.asks[0]?.request.signal.aborted === true, 'the request withdrawn')
      session.handle.close()
      expect(await session.ended).toBeNull()
      expect(at.answers()).toEqual([])
    }
    const at = fake('subagent-approval', { WORFY_TEST_INJECT_AFTER: 'item/fileChange/requestApproval', WORFY_TEST_INJECT: over('thr_sub_1', 'turn_sub_0') + over('thr_sub_2', 'turn_sub_1') + over('thr_fake_1', 'turn_1') })
    const session = await live(at)
    await session.handle.send(message('Delegate the docs'))
    await session.until(isResult, 'the end of the Session\'s own turn')
    expect(session.asks[0]?.request.signal.aborted).toBe(false)
  })

  it('a Session keeps a Subagent\'s approval open after its own turn, and the answer given then goes to Codex', async () => {
    const at = fake('subagent-approval', { WORFY_TEST_INJECT_AFTER: 'item/fileChange/requestApproval', WORFY_TEST_INJECT: over('thr_fake_1', 'turn_1') })
    const parts: SessionVendorParts = { capabilities: () => Promise.resolve(CODEX_CAPABILITIES), commands: { list: () => Promise.resolve([]) } }
    const session = new Session(at.root, at.part, () => undefined, () => undefined, undefined, { ...DEFAULT_SETTINGS, permissionMode: 'default' }, ATTENDED, parts)
    try {
      session.start()
      await eventually(() => session.state === 'idle', 'the Session is idle')
      session.send('Delegate the docs')
      await eventually(() => session.openRequests().length === 1 && session.state === 'idle', 'the turn over, the approval open')
      expect(at.answers()).toEqual([])
      session.answerPermission(session.openRequests()[0]?.requestId ?? '', 'accept')
      await eventually(() => at.answers().length === 1, 'the answer')
      expect(at.answers()).toEqual([{ id: 1, result: { decision: 'accept' } }])
    } finally {
      session.close()
      await session.exited()
    }
  })

  it.each([
    ['the main thread asks goes with its turn: only the end of the turn stands', 'approval-interrupt', 'item/commandExecution/requestApproval', ['Finished its turn'], []],
    ["a Subagent asks waits on beside the end of the turn, as on Claude Code", 'subagent-approval', 'item/fileChange/requestApproval', [expect.stringMatching(/^Needs permission: /u), 'Finished its turn'], ['subagent']],
  ])('the Assistant: the approval %s (worfy-polish ticket 417)', async (_case, script, asked, items, left) => {
    const at = fake(script, { WORFY_TEST_INJECT_AFTER: asked, WORFY_TEST_INJECT: over('thr_fake_1', 'turn_1') })
    const parts: SessionVendorParts = { capabilities: () => Promise.resolve(CODEX_CAPABILITIES), commands: { list: () => Promise.resolve([]) } }
    const core = new AttentionCore({ now: Date.now, store: { read: () => undefined, write: () => undefined }, projects: () => [] })
    const kinds: string[] = []
    const heard = sessionAttention(core, () => null, Date.now, undefined, undefined, undefined, () => session)
    const session: Session = new Session(at.root, at.part, (id, event) => (kinds.push(event.type), heard(id, event)), () => undefined, undefined, { ...DEFAULT_SETTINGS, permissionMode: 'default' }, ATTENDED, parts)
    try {
      session.start()
      await eventually(() => session.state === 'idle', 'the Session is idle')
      session.send('Do it')
      await eventually(() => kinds.includes('result') && session.state === 'idle', 'the turn over')
      expect(kinds).toContain('permission_request')
      expect(session.openRequests()).toHaveLength(left.length)
      expect(core.items(null).filter((item) => item.state === 'new').map((item) => item.text)).toEqual(items)
    } finally {
      session.close()
      await session.exited()
    }
  })

  it('an approval of an item worfy never saw is offered no answer for the Session, so the gate remembers nothing that lets a later one through', async () => {
    const requests: Extract<AgentEvent, { type: 'permission_request' }>[] = []
    const gate = new PermissionGate(
      (event) => {
        if (event.type === 'permission_request') requests.push(event)
      },
      () => undefined,
    )
    const at = fake('subagent-approval')
    const session = await live(at, { permissions: gate })
    await session.handle.send(message('Delegate the docs'))
    await eventually(() => requests.length === 1, 'the Subagent\'s approval')
    expect(requests[0]?.options.map((option) => option.id)).toEqual(['accept', 'acceptForSession', 'decline', 'cancel'])
    gate.answer(requests[0]?.requestId as string, 'accept')
    await eventually(() => requests.length === 2, 'the approval of an item never seen')
    const unseen = requests[1] as (typeof requests)[number]
    expect(unseen).toMatchObject({ subject: 'file changes (item patch_unseen_1)', toolUseId: 'patch_unseen_1', input: { changes: [] } })
    expect(unseen.options.map((option) => option.id)).toEqual(['accept', 'decline', 'cancel'])
    expect(() => gate.answer(unseen.requestId, 'acceptForSession')).toThrow('This request does not offer "acceptForSession"')
    gate.answer(unseen.requestId, 'accept')
    // The next one without a name is asked, not let through.
    await eventually(() => requests.length === 3, 'the second approval of an item never seen')
    expect(requests[2]).toMatchObject({ subject: 'file changes (item patch_unseen_2)' })
    gate.answer(requests[2]?.requestId as string, 'decline')
    await session.until(isResult, 'the result')
    expect(gate.alwaysAllowed()).toEqual([])
    expect(at.answers()).toEqual([
      { id: 1, result: { decision: 'accept' } },
      { id: 2, result: { decision: 'accept' } },
      { id: 3, result: { decision: 'decline' } },
    ])
  })
})

/** The live request of Codex 0.166.0 to approve a call of an MCP tool, and the answer it took. */
const RECORDED_MCP = JSON.parse(readFileSync(join(REPO, 'test', 'fixtures', 'codex-messages', 'mcp.jsonl'), 'utf8').split('\n').find((line) => line.startsWith('{"request":"mcpServer/elicitation/request"')) ?? '') as { params: Record<string, unknown>; answer: unknown }
const MCP_ACCEPTED = { action: 'accept', content: {}, _meta: null }
const MCP_DECLINED = { action: 'decline', content: null, _meta: null }
const MCP_CANCELLED = { action: 'cancel', content: null, _meta: null }

describe('a Codex Session: the approval of an MCP tool call (worfy-polish ticket 414)', () => {
  it('opens a permission request with the server, the tool and the arguments; Accept, Accept this tool for this Session and Decline go back in the form Codex reads', async () => {
    const at = fake('mcp-approval')
    const session = await live(at)
    await session.handle.send(message('Create a Card'))
    await eventually(() => session.asks.length === 1, 'the first approval')
    const first = session.asks[0] as Ask
    expect(first.request).toMatchObject({
      subject: 'mcp__capture__echo',
      toolName: 'mcp__capture__echo',
      toolUseId: 'mcp_1',
      input: { text: 'hello' },
      title: 'Codex wants to call the tool echo of the MCP server capture',
      description: null,
      agent: null,
    })
    expect(first.request.options).toEqual([
      { id: 'accept', label: 'Accept', kind: 'allow' },
      { id: 'acceptForSession', label: 'Accept this tool for this Session', kind: 'allow_always' },
      { id: 'decline', label: 'Decline', kind: 'deny' },
    ])
    first.answer('accept')
    await eventually(() => session.asks.length === 2, 'the second approval')
    // Codex offered no answer for the Session here.
    expect(session.asks[1]?.request).toMatchObject({ subject: 'mcp__worfy-canvas__create_card', toolUseId: 'mcp_2', input: { title: 'Notes' } })
    expect(session.asks[1]?.request.options.map((option) => option.id)).toEqual(['accept', 'decline'])
    session.asks[1]?.answer('decline')
    await eventually(() => session.asks.length === 3, 'the third approval')
    session.asks[2]?.answer('acceptForSession')
    await session.until(isResult, 'the result')
    expect(at.answers()).toEqual([
      { id: 1, result: MCP_ACCEPTED },
      { id: 2, result: MCP_DECLINED },
      { id: 3, result: { action: 'accept', content: {}, _meta: { persist: 'session' } } },
    ])
    expect(RECORDED_MCP.answer).toEqual(MCP_ACCEPTED)
    expect(session.events.filter((event) => event.type === 'unknown' || event.type === 'notice')).toEqual([])
    // The transcript says what became of each call: the declined one failed.
    expect(session.events.filter((event) => event.type === 'tool_result')).toEqual([
      { type: 'tool_result', toolUseId: 'mcp_1', content: 'done', isError: false, parentToolUseId: null },
      { type: 'tool_result', toolUseId: 'mcp_2', content: 'user rejected MCP tool call', isError: true, parentToolUseId: null },
      { type: 'tool_result', toolUseId: 'mcp_3', content: 'done', isError: false, parentToolUseId: null },
    ])
  })

  it('the gate remembers no answer for the Session: Codex keeps it, and what Codex asks again opens a card again', async () => {
    const requests: Extract<AgentEvent, { type: 'permission_request' }>[] = []
    const gate = new PermissionGate(
      (event) => {
        if (event.type === 'permission_request') requests.push(event)
      },
      () => undefined,
    )
    const at = fake('mcp-approval')
    const session = await live(at, { permissions: gate })
    await session.handle.send(message('Create a Card'))
    for (const [n, option] of ['acceptForSession', 'accept', 'decline'].entries()) {
      await eventually(() => requests.length === n + 1, `the approval ${n + 1}`)
      gate.answer(requests[n]?.requestId as string, option)
    }
    await session.until(isResult, 'the result')
    expect(gate.alwaysAllowed()).toEqual([])
    expect(at.answers().map((answer) => (answer.result as { action: string }).action)).toEqual(['accept', 'accept', 'decline'])
  })

  it('a request the Session cancelled, or whose gate failed, is answered cancel', async () => {
    const at = fake('mcp-approval')
    const session = await live(at)
    await session.handle.send(message('Create a Card'))
    await eventually(() => session.asks.length === 1, 'the first approval')
    session.asks[0]?.answer(null)
    await eventually(() => session.asks.length === 2, 'the second approval')
    session.asks[1]?.refuse()
    await eventually(() => at.answers().length === 2, 'both answers')
    expect(at.answers()).toEqual([
      { id: 1, result: MCP_CANCELLED },
      { id: 2, result: MCP_CANCELLED },
    ])
  })

  it('Interrupt and the close answer an open one cancel and withdraw its request; a late answer sends nothing', async () => {
    const at = fake('mcp-approval-interrupt')
    const session = await live(at)
    await session.handle.send(message('Create a Card'))
    await eventually(() => session.asks.length === 1, 'the approval')
    await session.handle.interrupt()
    expect(session.asks[0]?.request.signal.aborted).toBe(true)
    session.asks[0]?.answer('accept')
    expect(await session.until(isResult, 'the result')).toMatchObject({ interrupted: true })
    expect(at.answers()).toEqual([{ id: 1, result: MCP_CANCELLED }])

    const closing = fake('mcp-approval-interrupt')
    const closed = await live(closing)
    await closed.handle.send(message('Create a Card'))
    await eventually(() => closed.asks.length === 1, 'the approval')
    closed.handle.close()
    expect(closed.asks[0]?.request.signal.aborted).toBe(true)
    await eventually(() => closing.spawnedChildren.every(hasExited), 'the process exited')
    expect(closing.answers()).toEqual([{ id: 1, result: MCP_CANCELLED }])
  })

  it('an answered request gets one answer: an Interrupt or a close after it sends no second one, for a command too', async () => {
    for (const [script, accepted] of [
      ['mcp-approval-interrupt', MCP_ACCEPTED],
      ['approval-interrupt', { decision: 'accept' }],
    ] as const) {
      for (const end of ['interrupt', 'close'] as const) {
        const at = fake(script)
        const session = await live(at)
        await session.handle.send(message('Create a Card'))
        await eventually(() => session.asks.length === 1, 'the approval')
        session.asks[0]?.answer('accept')
        await eventually(() => at.answers().length === 1, 'the answer')
        if (end === 'interrupt') {
          await session.handle.interrupt()
          await session.until(isResult, 'the result')
        }
        session.handle.close()
        await eventually(() => at.spawnedChildren.every(hasExited), 'the process exited')
        expect(at.answers()).toEqual([{ id: 1, result: accepted }])
      }
    }
  })

  it('a call an Interrupt cut off is over with its turn: the same call in the next turn is found', async () => {
    const at = fake('mcp-approval-interrupt')
    const session = await live(at)
    await session.handle.send(message('Create a Card'))
    await eventually(() => session.asks.length === 1, 'the approval')
    await session.handle.interrupt()
    await session.until(isResult, 'the result')
    await session.handle.send(message('Try again'))
    await eventually(() => session.asks.length === 2, 'the approval of the next turn')
    expect(session.asks.map((ask) => ask.request.toolUseId)).toEqual(['mcp_1', 'mcp_2'])
  })

  it('two Subagents and the main agent with the same call at once: each request names the call of its own thread', async () => {
    const same = (n: number): string => {
      const at = { threadId: `thr_sub_${n}`, turnId: `turn_sub_${n}` }
      const item = { type: 'mcpToolCall', id: `mcp_sub_${n}`, server: 'capture', tool: 'echo', status: 'inProgress', arguments: { text: 'hello' }, result: null, error: null, durationMs: null }
      const lines = [
        { method: 'item/started', params: { ...at, startedAtMs: 1793000000000, item } },
        { id: `sub-${n}`, method: 'mcpServer/elicitation/request', params: { ...RECORDED_MCP.params, ...at } },
      ]
      return lines.map((line) => `${JSON.stringify(line)}\n`).join('')
    }
    const at = fake('mcp-approval-interrupt', { WORFY_TEST_INJECT_AFTER: 'mcpServer/elicitation/request', WORFY_TEST_INJECT: same(1) + same(2) })
    const session = await live(at)
    await session.handle.send(message('Delegate the Card'))
    await eventually(() => session.asks.length === 3, 'the three approvals')
    expect(session.asks.map(({ request }) => [request.agent, request.toolUseId])).toEqual([
      [null, 'mcp_1'],
      ['thr_sub_1', 'mcp_sub_1'],
      ['thr_sub_2', 'mcp_sub_2'],
    ])
  })

  it('withdraws a request Codex resolved itself, and answers nothing', async () => {
    const resolved = `${JSON.stringify({ method: 'serverRequest/resolved', params: { threadId: 'thr_fake_1', requestId: 1 } })}\n`
    const at = fake('mcp-approval-interrupt', { WORFY_TEST_INJECT_AFTER: 'mcpServer/elicitation/request', WORFY_TEST_INJECT: resolved })
    const session = await live(at)
    await session.handle.send(message('Create a Card'))
    await eventually(() => session.asks[0]?.request.signal.aborted === true, 'the request withdrawn')
    session.asks[0]?.answer('accept')
    session.handle.close()
    expect(await session.ended).toBeNull()
    expect(at.answers()).toEqual([])
  })

  it('a Subagent\'s request names its thread and call, and ends with the turn it was asked in, also when Codex named no turn; the Session\'s own turn leaves it open', async () => {
    const over = (threadId: string, turnId: string) =>
      `${JSON.stringify({ method: 'turn/completed', params: { threadId, turn: { id: turnId, items: [], status: 'completed', startedAt: 1793000000, completedAt: 1793000003, durationMs: 3000 } } })}\n`
    const at = fake('mcp-approval-subagent', { WORFY_TEST_INJECT_AFTER: 'mcpServer/elicitation/request', WORFY_TEST_INJECT: over('thr_fake_1', 'turn_1') })
    const session = await live(at)
    await session.handle.send(message('Delegate the Card'))
    await session.until(isResult, 'the end of the Session\'s own turn')
    expect(session.asks[0]?.request).toMatchObject({ agent: 'thr_sub_1', toolUseId: 'mcp_sub_1', subject: 'mcp__capture__echo' })
    expect(session.asks[0]?.request.signal.aborted).toBe(false)
    session.asks[0]?.answer('accept')
    await eventually(() => at.answers().length === 1, 'the answer')
    expect(at.answers()).toEqual([{ id: 1, result: MCP_ACCEPTED }])

    const ending = fake('mcp-approval-subagent', { WORFY_TEST_INJECT_AFTER: 'mcpServer/elicitation/request', WORFY_TEST_INJECT: over('thr_sub_1', 'turn_sub_1') })
    const ended = await live(ending)
    await ended.handle.send(message('Delegate the Card'))
    await eventually(() => ended.asks[0]?.request.signal.aborted === true, 'the request withdrawn')

    // The recorded request itself, of a Subagent and with no turn.
    const line = `${JSON.stringify({ id: 'mcp-x', method: 'mcpServer/elicitation/request', params: { ...RECORDED_MCP.params, threadId: 'thr_sub_1', turnId: null } })}\n`
    const unnamed = fake('approval-interrupt', { WORFY_TEST_INJECT_AFTER: 'item/commandExecution/requestApproval', WORFY_TEST_INJECT: line + over('thr_sub_1', 'turn_sub_1') })
    const turnless = await live(unnamed)
    await turnless.handle.send(message('Clean up'))
    await eventually(() => turnless.asks[1]?.request.signal.aborted === true, 'the request without a turn withdrawn')
    expect(turnless.asks[0]?.request.signal.aborted).toBe(false)
    expect(unnamed.answers()).toEqual([])
  })

  it('an unattended Session declines it at once, asks no one, and reports the refusal by the tool, without its arguments', async () => {
    const at = fake('mcp-approval')
    const session = await live(at, { unattended: true })
    await session.handle.send(message('Create a Card'))
    await session.until(isResult, 'the result')
    expect(session.asks).toEqual([])
    expect(session.refused).toEqual(['mcp__capture__echo', 'mcp__worfy-canvas__create_card', 'mcp__capture__echo'].map((tool) => [tool, UNATTENDED_DECLINED_MESSAGE, {}]))
    expect(at.answers()).toEqual([1, 2, 3].map((id) => ({ id, result: MCP_DECLINED })))
  })

  it('a form or a page an MCP server asks the person for is declined, with a person at the Session or not, and the Session says so', async () => {
    for (const unattended of [false, true]) {
      const at = fake('mcp-elicitation')
      const session = await live(at, { unattended })
      await session.handle.send(message('Ask the server'))
      await session.until(isResult, 'the result')
      expect(session.asks).toEqual([])
      expect(session.refused).toEqual([])
      // The third is a form with fields under the mark of Codex's own approval.
      expect(at.answers()).toEqual([1, 2, 3].map((id) => ({ id, result: MCP_DECLINED })))
      const said = { type: 'notice', kind: 'notification', text: 'The MCP server capture asked for input, which worfy does not show here: the request was declined.', quotes: true }
      expect(session.events.filter((event) => event.type === 'notice' || event.type === 'unknown')).toEqual([said, said, said])
    }
  })
})

describe('a Codex Session: the process', () => {
  it('a process that dies mid-turn ends the events with its exit code; its stderr goes to the Session, not into the error', async () => {
    const at = fake('turn', { WORFY_TEST_CRASH_ON: 'turn/start' })
    const session = await live(at)
    await session.handle.send(message('Say hello'))
    const error = await session.ended
    expect(error?.message).toBe('Codex app-server exited with code 101')
    expect(session.stderr.join('')).toContain('panic: the fake app-server crashed on turn/start')
    expect(session.events.map((event) => event.type)).toEqual(['account'])
  })

  it('a process that dies on a steer or an interrupt ends the events; neither says more than that', async () => {
    const steering = fake('steer', { WORFY_TEST_CRASH_ON: 'turn/steer' })
    const steered = await live(steering)
    await steered.handle.send(message('Fix the build'))
    await steered.until(deltaOf('Working on it'), 'the first delta')
    await steered.handle.send(message('Mind the tests'))
    expect((await steered.ended)?.message).toBe('Codex app-server exited with code 101')
    expect(steered.events.some((event) => event.type === 'notice' || event.type === 'result')).toBe(false)

    const interrupting = fake('interrupt', { WORFY_TEST_CRASH_ON: 'turn/interrupt' })
    const interrupted = await live(interrupting)
    await interrupted.handle.send(message('Do a long task'))
    await interrupted.until(deltaOf('Starting a long task'), 'the delta')
    await interrupted.handle.interrupt()
    expect((await interrupted.ended)?.message).toBe('Codex app-server exited with code 101')
  })

  it('a process that dies while an approval is open withdraws the Session\'s request', async () => {
    const at = fake('approval-interrupt')
    const session = await live(at)
    await session.handle.send(message('Clean up'))
    await eventually(() => session.asks.length === 1, 'the approval')
    at.spawnedChildren[0]?.kill('SIGKILL')
    expect((await session.ended)?.message).toBe('Codex app-server was stopped by SIGKILL')
    expect(session.asks[0]?.request.signal.aborted).toBe(true)
  })

  it('the events end only once the output of the process closed, when it closes after the exit', async () => {
    const at = fake('turn', { WORFY_TEST_CRASH_ON: 'turn/start' }, { holdClose: true })
    const session = await live(at)
    const [child, hold] = [at.spawnedChildren[0] as ChildProcess, at.holds[0] as CloseHold]
    // 100 ms after the exit: well before OUTPUT_AFTER_EXIT_MS, whose timer starts at the same exit.
    child.once('exit', () => setTimeout(() => hold.release(), 100))
    const closedAtTheEnd = session.ended.then(() => hold.closed())
    await session.handle.send(message('Say hello'))
    expect((await session.ended)?.message).toBe('Codex app-server exited with code 101')
    expect(await closedAtTheEnd).toBe(true)
  })

  it('output that never closes ends the events OUTPUT_AFTER_EXIT_MS after the exit', async () => {
    const at = fake('turn', { WORFY_TEST_CRASH_ON: 'turn/start' }, { holdClose: true })
    const session = await live(at)
    const hold = at.holds[0] as CloseHold
    const exited = new Promise<number>((resolve) => at.spawnedChildren[0]?.once('exit', () => resolve(Date.now())))
    // Taken when the events end: the send itself settles only once the app-server gave up on the output too.
    const endedAt = session.ended.then(() => Date.now())
    const sent = session.handle.send(message('Say hello'))
    expect(await within(endedAt, OUTPUT_AFTER_EXIT_MS + ms(3_000))).toBe(true)
    const waited = (await endedAt) - (await exited)
    await sent
    expect((await session.ended)?.message).toBe('Codex app-server exited with code 101')
    expect(hold.closed()).toBe(false)
    expect(waited).toBeGreaterThanOrEqual(OUTPUT_AFTER_EXIT_MS - 50)
  })

  // On Windows a child that inherits the fake's stdout does not keep the pipe open after the fake
  // exits (CI run 41546176352): the two tests above hold the end of the output there instead.
  it.skipIf(process.platform === 'win32')('what the process wrote after its exit, through a child that still holds its output, reaches the Session before the events end', async () => {
    const late = { method: 'item/agentMessage/delta', params: { threadId: 'thr_fake_1', turnId: 'turn_1', itemId: 'msg_1', delta: 'written after the exit' } }
    const at = fake('turn', { WORFY_TEST_CRASH_ON: 'turn/start', WORFY_TEST_HOLD_MS: '200', WORFY_TEST_LATE_MS: '100', WORFY_TEST_LATE_LINE: `${JSON.stringify(late)}\n` })
    const session = await live(at)
    await session.handle.send(message('Say hello'))
    expect((await session.ended)?.message).toBe('Codex app-server exited with code 101')
    expect(session.events).toContainEqual({ type: 'delta', kind: 'text', text: 'written after the exit', parentToolUseId: null })
    expect(holderOf(at.root)).not.toBeNull()
  })

  it.skipIf(process.platform === 'win32')('a child that holds the output longer ends the events about OUTPUT_AFTER_EXIT_MS after the exit, not when it lets go', async () => {
    const holdMs = OUTPUT_AFTER_EXIT_MS + ms(6_000)
    const at = fake('turn', { WORFY_TEST_CRASH_ON: 'turn/start', WORFY_TEST_HOLD_MS: String(holdMs) })
    const session = await live(at)
    const exited = new Promise<number>((resolve) => at.spawnedChildren[0]?.once('exit', () => resolve(Date.now())))
    await session.handle.send(message('Say hello'))
    const error = await session.ended
    const waited = Date.now() - (await exited)
    expect(error?.message).toBe('Codex app-server exited with code 101')
    expect(waited).toBeGreaterThanOrEqual(OUTPUT_AFTER_EXIT_MS - 50)
    expect(waited).toBeLessThan(OUTPUT_AFTER_EXIT_MS + ms(3_000))
    // The output was still held when the events ended.
    expect(alive(holderOf(at.root) as number)).toBe(true)
  })

  it('a start whose process dies in the handshake rejects with its exit code; the Session was told of the process and its stderr', async () => {
    const at = fake('turn', { WORFY_TEST_CRASH_ON: 'initialize' })
    const into = { asks: [] as Ask[], refused: [] as [string, string, RefusalDetails][], stderr: [] as string[], spawned: [] as AgentProcess[] }
    await expect(at.part.start(startOptions(at, into, {}))).rejects.toThrow(/^Codex app-server exited with code 101 before the Session started$/)
    expect(into.spawned).toEqual(at.spawnedChildren)
    expect(into.spawned).toHaveLength(1)
    expect(into.stderr.join('')).toContain('panic: the fake app-server crashed on initialize')
    expect(at.spawnedChildren.every(hasExited)).toBe(true)
  })

  it('a thread Codex cannot resume rejects the start and leaves no process', async () => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-home-'))
    roots.push(root)
    const home = join(root, 'home')
    mkdirSync(home)
    const at = fake('resume', { WORFY_CODEX_HOME: home })
    const into = { asks: [] as Ask[], refused: [] as [string, string, RefusalDetails][], stderr: [] as string[], spawned: [] as AgentProcess[] }
    await expect(at.part.resume('thr_missing', startOptions(at, into, {}))).rejects.toThrow(
      /^Codex did not start the Session: Codex app-server refused thread\/resume: no rollout found for thread id thr_missing/,
    )
    expect(into.spawned).toHaveLength(1)
    expect(at.spawnedChildren.every(hasExited)).toBe(true)
  })

  it('a permission setting Codex has no preset for refuses the start before any process', async () => {
    const at = fake('turn')
    const into = { asks: [] as Ask[], refused: [] as [string, string, RefusalDetails][], stderr: [] as string[], spawned: [] as AgentProcess[] }
    const settings = { ...DEFAULT_SETTINGS, permissionMode: 'everything' } as unknown as SessionSettings
    await expect(at.part.start(startOptions(at, into, { settings }))).rejects.toThrow('everything is no permission preset of Codex')
    expect(at.spawnedChildren).toEqual([])
  })

  it('after the close nothing more is sent: a message is dropped, a change refused, and the model list is empty', async () => {
    const at = fake('turn')
    const session = await live(at)
    session.handle.close()
    expect(await session.ended).toBeNull()
    await session.handle.send(message('Say hello'))
    await expect(session.handle.setModel('gpt-5.4')).rejects.toThrow('Codex is not running')
    await expect(session.handle.setEffort('high')).rejects.toThrow('Codex is not running')
    await expect(session.handle.setPermissionPreset('auto')).rejects.toThrow('Codex is not running')
    expect(await session.handle.models()).toEqual([])
    expect(await session.handle.commands()).toEqual([])
    await session.handle.interrupt()
    expect(at.requests('turn/start')).toEqual([])
    expect(at.requests('model/list')).toEqual([])
  })
})

describe('a Codex Session: the slash menu (worfy-multi-vendor ticket 22)', () => {
  const skillsOf = (at: Fake) => at.requests('skills/list').map((request) => request.params)

  it('lists /compact, /review and the enabled skills of skills/list; a skill call goes as a skill item in turn/start; skills/changed asks again', async () => {
    const at = fake('skills')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    const rows = await codexDriver().commands.list(session.handle)
    expect(rows).toEqual([
      { name: 'compact', description: expect.any(String) as string, argumentHint: '', kind: 'command' },
      { name: 'review', description: expect.any(String) as string, argumentHint: '[instructions]', kind: 'command' },
      { name: 'release-notes', description: 'Draft release notes', argumentHint: '', kind: 'skill' },
    ])
    expect(await session.handle.commands()).toEqual(rows)
    expect(skillsOf(at)).toEqual([{ cwds: [at.root] }])

    await session.handle.send(message('/release-notes for 1.2'))
    await session.until(isResult, 'the result')
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([
      { threadId: 'thr_fake_1', input: [text('$release-notes for 1.2'), { type: 'skill', name: 'release-notes', path: '/fake/codex-home/skills/release-notes/SKILL.md' }] },
    ])
    // skills/changed came before the turn's end: the next menu asks again, and gives no event of its own.
    expect(session.events.filter((event) => event.type === 'unknown')).toEqual([])
    expect((await session.handle.commands()).map((row) => row.name)).toEqual(['compact', 'review', 'release-notes', 'triage'])
    expect(skillsOf(at)).toHaveLength(2)
  })

  it('/compact runs thread/compact/start, and its turn ends with a result, a second one too; one refused ends with a result that says why', async () => {
    const at = fake('compact')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    await session.handle.send(message('/compact'))
    await session.until(isResult, 'the result of the compaction')
    expect(at.requests('thread/compact/start').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1' }])
    expect(at.requests('turn/start')).toEqual([])
    expect(at.requests('skills/list')).toEqual([])

    // Codex 0.166.0 compacts a thread with nothing new to compact too (test/fixtures/codex-messages/compact.jsonl:16).
    await session.handle.send(message('/compact'))
    await eventually(() => session.events.filter(isResult).length === 2, 'the result of the second compaction')
    expect(session.events.filter(isResult).map((event) => event.type === 'result' && event.isError)).toEqual([false, false])
    expect(at.requests('thread/compact/start').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1' }, { threadId: 'thr_fake_1' }])
    // Each contextCompaction item is the Session view's line (worfy-continuity ticket 12); Codex tells no tokens in it.
    expect(session.events.filter((event) => event.type === 'notice' || event.type === 'unknown')).toEqual([
      { type: 'notice', kind: 'notification', text: 'Context compacted' },
      { type: 'notice', kind: 'notification', text: 'Context compacted' },
    ])

    // A refusal (here the fake's, its script has ended) is a result that names it.
    await session.handle.send(message('/compact'))
    const refused = await session.until((event) => event.type === 'result' && event.isError, 'the refusal')
    expect(refused).toMatchObject({ type: 'result', subtype: 'error', error: expect.stringMatching(/^Codex did not run \/compact: Codex app-server refused thread\/compact\/start: fake app-server: waits for nothing: the script compact has ended/) as string })
  })

  // Codex answers thread/compact/start with nothing: only turn/started names the turn to stop (worfy-polish ticket 601).
  it('Interrupt after /compact, before Codex named its turn, stops it once it is named; the next turn is not touched', async () => {
    const at = fake('compact-interrupt')
    const session = await live(at)
    await session.handle.send(message('/compact'))
    await session.handle.interrupt()
    expect(at.requests('turn/interrupt')).toEqual([])
    // The fake names the turn after this request.
    await session.handle.commands()
    expect(await session.until(isResult, 'the result of the compaction')).toMatchObject({ interrupted: true })
    expect(at.requests('turn/interrupt').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', turnId: 'turn_c1' }])
    await session.handle.send(message('Say hello'))
    await eventually(() => session.events.filter(isResult).length === 2, 'the result of the next turn')
    expect(session.events.filter(isResult)[1]).toMatchObject({ interrupted: false })
    expect(at.requests('turn/interrupt')).toHaveLength(1)
  })

  it('an Interrupt after a /compact that Codex never began stops no later turn, and a refusal to stop is a notice', async () => {
    const steps = scriptOf('compact-interrupt')
    const compact = steps.findIndex((step) => step['expect'] === 'thread/compact/start')
    const next = steps.findIndex((step) => step['expect'] === 'turn/start')
    // The compaction names no turn at all: the message after it starts one.
    const lost = fakeOf([...steps.slice(0, compact + 1), ...steps.slice(next)])
    const session = await live(lost)
    await session.handle.send(message('/compact'))
    await session.handle.interrupt()
    await session.handle.send(message('Say hello'))
    expect(await session.until(isResult, 'the result of the next turn')).toMatchObject({ interrupted: false })
    expect(lost.requests('turn/interrupt')).toEqual([])

    const refusing = fakeOf([...steps.slice(0, compact + 2), { expect: 'skills/list', result: { data: [] } }, { expect: 'model/list', result: { data: [], nextCursor: null } }])
    const other = await live(refusing)
    await other.handle.send(message('/compact'))
    await other.handle.interrupt()
    await other.handle.commands()
    expect(await other.until((event) => event.type === 'notice', 'the notice')).toMatchObject({ kind: 'notification', text: expect.stringMatching(/^Codex did not interrupt the turn: /) as string })
  })

  it('/review reviews the uncommitted changes inline, and /review with text gives Codex those instructions', async () => {
    const at = fake('review')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    await session.handle.send(message('/review'))
    await session.until(isResult, 'the first review')
    await session.handle.send(message('/review focus on the tests'))
    await eventually(() => session.events.filter(isResult).length === 2, 'the second review')
    expect(at.requests('review/start').map((request) => request.params)).toEqual([
      { threadId: 'thr_fake_1', target: { type: 'uncommittedChanges' }, delivery: 'inline' },
      { threadId: 'thr_fake_1', target: { type: 'custom', instructions: 'focus on the tests' }, delivery: 'inline' },
    ])
    // Codex gives the review in its exitedReviewMode item: a text event, and the answer of the turn's result.
    expect(session.events.filter((event) => event.type === 'text').map((event) => (event as { text: string }).text)).toEqual(['No problems in the uncommitted changes.', 'The tests miss the empty case.'])
    expect(session.events.filter(isResult).map((event) => (event as { text: string | null }).text)).toEqual(['No problems in the uncommitted changes.', 'The tests miss the empty case.'])
  })

  // worfy-polish ticket 434. As the live recording (codex-messages/review.jsonl): `turn/started` names the turn Codex runs
  // inside the review, the answer to review/start and `turn/completed` the review's own.
  describe('a /review, whose turn/started names another turn', () => {
    const steps = scriptOf('review')
    const start = steps.slice(0, 4)
    /** The two reviews of the script; the `turn/started` of each comes once worfy asked `gates[n]`, after it had the answer to review/start. */
    const gates = ['model/list', 'skills/list'] as const
    const answers: Record<(typeof gates)[number], ScriptStep> = {
      'model/list': scriptOf('default-model').find((step) => step['expect'] === 'model/list') as ScriptStep,
      'skills/list': { expect: 'skills/list', result: { data: [] } },
    }
    const reviews = [steps.slice(4, 13), steps.slice(13)].map((review, n) =>
      review.flatMap((step) => (step['notify'] === 'turn/started' ? [{ ...step, after: gates[n] }, answers[gates[n] as (typeof gates)[number]]] : [step])),
    ) as [ScriptStep[], ScriptStep[]]
    const turn = (id: string): ScriptStep[] => scriptOf('turn').slice(4).map((step) => JSON.parse(JSON.stringify(step).replaceAll('turn_1', id).replaceAll('msg_1', `msg_${id}`)) as ScriptStep)
    const completed = (id: string, status = 'completed'): ScriptStep => ({ notify: 'turn/completed', params: { threadId: 'thr_fake_1', turn: { id, items: [], status, durationMs: 1 } } })
    const texts = (events: readonly AgentEvent[]) => events.flatMap((event) => (event.type === 'text' ? [event.text] : []))
    const results = (events: readonly AgentEvent[]) => events.filter(isResult).length

    it('two reviews in a row, then a message: each runs as a turn of its own, and nothing is steered', async () => {
      const at = fakeOf([...start, ...reviews[0], ...reviews[1], ...turn('turn_3')])
      const session = await live(at)
      await session.handle.send(message('/review'))
      await session.handle.models()
      await session.until(isResult, 'the first review')
      await session.handle.send(message('/review focus on the tests'))
      await session.handle.commands()
      await eventually(() => results(session.events) === 2, 'the second review')
      await session.handle.send(message('Fix what you found'))
      await eventually(() => results(session.events) === 3, 'the turn of the message')
      expect(texts(session.events)).toEqual(['No problems in the uncommitted changes.', 'The tests miss the empty case.', 'Hello from the fake Codex.'])
      expect(at.requests('review/start')).toHaveLength(2)
      expect(at.requests('turn/start').map((request) => request.params?.['input'])).toEqual([[text('Fix what you found')]])
      expect(at.requests('turn/steer')).toEqual([])
      expect(session.events.filter((event) => event.type === 'notice')).toEqual([])
    })

    it('Interrupt during a review names the turn of the answer to review/start, and the next message starts a turn', async () => {
      const [until, rest] = [reviews[0].slice(0, 5), turn('turn_2')]
      const at = fakeOf([...start, ...until, { expect: 'turn/interrupt', result: {} }, completed('turn_r1', 'interrupted'), ...rest])
      const session = await live(at)
      await session.handle.send(message('/review'))
      await session.handle.models()
      await session.until((event) => event.type === 'init', 'the turn inside the review')
      await session.handle.interrupt()
      expect(await session.until(isResult, 'the end of the review')).toMatchObject({ interrupted: true })
      expect(at.requests('turn/interrupt').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', turnId: 'turn_r1' }])
      await session.handle.send(message('Go on'))
      await eventually(() => results(session.events) === 2, 'the next turn')
      expect(at.requests('turn/steer')).toEqual([])
    })

    const innerStarted = steps.slice(4, 13).find((step) => step['notify'] === 'turn/started') as ScriptStep
    const interrupted = [{ expect: 'turn/interrupt', result: {} }, completed('turn_r1', 'interrupted')]

    it('Interrupt right after /review: the inner turn that starts once the review is over starts no turn, and the next message does', async () => {
      const at = fakeOf([...start, ...reviews[0].slice(0, 3), ...interrupted, innerStarted, answers['model/list'], ...turn('turn_2')])
      const session = await live(at)
      await session.handle.send(message('/review'))
      await session.handle.interrupt()
      await session.until(isResult, 'the end of the review')
      // Its answer comes after the late turn/started.
      await session.handle.models()
      expect(session.events.filter((event) => event.type === 'init')).toEqual([])
      await session.handle.send(message('Go on'))
      await eventually(() => results(session.events) === 2, 'the next turn')
      expect(at.requests('turn/start')).toHaveLength(1)
      expect(at.requests('turn/steer')).toEqual([])
    })

    it('an inner turn that starts before the enteredReviewMode item is the review\'s too', async () => {
      const [asked, entered, enteredWhole, begun, listed, ...rest] = reviews[0] as [ScriptStep, ScriptStep, ScriptStep, ScriptStep, ScriptStep, ...ScriptStep[]]
      const at = fakeOf([...start, asked, begun, listed, entered, enteredWhole, ...rest, ...turn('turn_2')])
      const session = await live(at)
      await session.handle.send(message('/review'))
      await session.handle.models()
      await session.until(isResult, 'the review')
      await session.handle.send(message('Go on'))
      await eventually(() => results(session.events) === 2, 'the next turn')
      expect(at.requests('turn/start')).toHaveLength(1)
      expect(at.requests('turn/steer')).toEqual([])
    })

    it('a turn worfy started after the review runs, though Codex names the review as its root, and an inner turn that starts then changes nothing', async () => {
      const [asked, started] = turn('turn_2') as [ScriptStep, ScriptStep]
      const params = started['params'] as { turn: ScriptStep }
      // Codex says the turn started before it answers turn/start: worfy does not know its id yet.
      const rooted = { ...started, after: 'turn/start', params: { ...params, turn: { ...params.turn, rootTurnId: 'turn_r1' } } }
      const at = fakeOf([...start, ...reviews[0].slice(0, 3), ...interrupted, rooted, asked, { ...innerStarted, after: 'model/list' }, answers['model/list'], { expect: 'turn/interrupt', result: {} }, completed('turn_2', 'interrupted')])
      const session = await live(at)
      await session.handle.send(message('/review'))
      await session.handle.interrupt()
      await session.until(isResult, 'the end of the review')
      await session.handle.send(message('Go on'))
      await session.handle.models()
      expect(session.events.filter((event) => event.type === 'init')).toHaveLength(1)
      await session.handle.interrupt()
      await eventually(() => results(session.events) === 2, 'the end of the next turn')
      expect(at.requests('turn/interrupt').map((request) => request.params?.['turnId'])).toEqual(['turn_r1', 'turn_2'])
    })

    it('a turn/completed that comes late for the turn inside the review ends no later turn', async () => {
      const [asked, started] = turn('turn_2') as [ScriptStep, ScriptStep]
      const at = fakeOf([...start, ...reviews[0], asked, started, completed('turn_r1_inner'), { expect: 'turn/interrupt', result: {} }, completed('turn_2', 'interrupted')])
      const session = await live(at)
      await session.handle.send(message('/review'))
      await session.handle.models()
      await session.until(isResult, 'the review')
      await session.handle.send(message('Go on'))
      await eventually(() => session.events.filter((event) => event.type === 'init').length === 2, 'the next turn')
      await session.handle.interrupt()
      await eventually(() => results(session.events) === 2, 'the end of the next turn')
      expect(at.requests('turn/interrupt').map((request) => request.params?.['turnId'])).toEqual(['turn_2'])
      expect(session.events.at(-1)).toMatchObject({ type: 'result', interrupted: true })
    })

    it('a message queued during the review goes once it ended, and the Session is idle after it', async () => {
      const at = fakeOf([...start, ...reviews[0], ...turn('turn_2')])
      const events: AgentEvent[] = []
      const parts: SessionVendorParts = { capabilities: codexCapabilities, commands: { list: () => Promise.resolve([]) } }
      const session = new Session(at.root, at.part, (_id, event) => events.push(event), () => undefined, undefined, DEFAULT_SETTINGS, ATTENDED, parts)
      try {
        session.start()
        await eventually(() => session.state === 'idle', 'the Session is idle')
        expect(session.send('/review')).toBe('sent')
        await eventually(() => at.requests('review/start').length === 1, 'the review')
        expect(session.send('Fix what you found')).toBe('queued')
        await session.models()
        await eventually(() => results(events) === 2 && session.state === 'idle', 'the turn of the queued message')
        expect(texts(events)).toEqual(['No problems in the uncommitted changes.', 'Hello from the fake Codex.'])
        expect(at.requests('turn/start').map((request) => request.params?.['input'])).toEqual([[text('Fix what you found')]])
        expect(at.requests('turn/steer')).toEqual([])
      } finally {
        session.close()
        await session.exited()
      }
    })
  })

  it('/compact and /review while a turn runs give a notice and send nothing; the turn goes on', async () => {
    const at = fake('interrupt')
    const session = await live(at)
    await session.handle.send(message('Do a long task'))
    await session.until(deltaOf('Starting a long task'), 'the delta')
    await session.handle.send(message('/compact'))
    await session.handle.send(message('/review'))
    await eventually(() => session.events.filter((event) => event.type === 'notice').length === 2, 'the two notices')
    expect(session.events.filter((event) => event.type === 'notice')).toEqual([
      { type: 'notice', kind: 'notification', text: 'Codex runs /compact only between turns: send it again once this turn ends.' },
      { type: 'notice', kind: 'notification', text: 'Codex runs /review only between turns: send it again once this turn ends.' },
    ])
    expect(at.requests('thread/compact/start')).toEqual([])
    expect(at.requests('review/start')).toEqual([])
    expect(at.requests('turn/steer')).toEqual([])
    expect(session.events.some(isResult)).toBe(false)
    await session.handle.interrupt()
    await session.until(isResult, 'the result')
  })

  it('the menu is /compact and /review alone when Codex cannot list its skills, and asks again next time', async () => {
    // The turn script answers no skills/list: the fake refuses it.
    const at = fake('turn')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    const rows = await session.handle.commands()
    expect(rows.map((row) => `${row.kind}:${row.name}`)).toEqual(['command:compact', 'command:review'])
    await session.handle.commands()
    expect(at.requests('skills/list')).toHaveLength(2)
  })

  it('a /name that is no command and no skill goes as the text typed', async () => {
    const at = fake('turn')
    const session = await live(at)
    await session.until((event) => event.type === 'account', 'account')
    await session.handle.send(message('/model gpt-5'))
    // The turn script answers no skills/list: the message goes as typed all the same.
    await session.until(isResult, 'the result')
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('/model gpt-5')] }])
  })
})

describe('a Codex Session: a quiet turn (worfy-stuck-agents ticket 03)', () => {
  it('a turn quiet past the mark brings quietSince to the Session’s sink; the next event of the agent brings null', async () => {
    const at = fake('interrupt')
    const start = 1_790_000_000_000
    let now = start
    const events: AgentEvent[] = []
    const parts: SessionVendorParts = { capabilities: () => Promise.resolve(CODEX_CAPABILITIES), commands: { list: () => Promise.resolve([]) } }
    const quiet = { markMs: 10 * 60_000, lookMs: 20, sleepMs: Infinity, now: () => now, outside: () => Promise.resolve(NO_OUTSIDE_SIGNS) }
    const session = new Session(at.root, at.part, (_id, event) => events.push(event), () => undefined, undefined, DEFAULT_SETTINGS, ATTENDED, parts, quiet)
    const ofType = <T extends AgentEvent['type']>(type: T) => events.filter((event): event is Extract<AgentEvent, { type: T }> => event.type === type)
    try {
      session.start()
      await eventually(() => session.state === 'idle', 'the Session is idle')
      session.send('Do a long task')
      // test/fixtures/codex-scripts/interrupt.jsonl: the turn says one thing and stands until worfy interrupts it.
      await eventually(() => events.some(deltaOf('Starting a long task')), 'the delta')
      now = start + 9 * 60_000
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(ofType('quiet')).toEqual([])

      now = start + 11 * 60_000
      await eventually(() => ofType('quiet').length > 0, 'the quiet')
      expect(ofType('quiet')).toEqual([{ type: 'quiet', quietSince: start }])
      expect(session.controls().quietSince).toBe(start)

      expect(await session.interrupt()).toBe(true)
      await eventually(() => session.state === 'idle', 'the turn ended')
      // The agent's next event — the end of the interrupted turn — ended the quiet before it went out.
      expect(ofType('quiet')).toEqual([
        { type: 'quiet', quietSince: start },
        { type: 'quiet', quietSince: null },
      ])
      const types = events.map((event) => event.type)
      expect(types.lastIndexOf('quiet')).toBeLessThan(types.indexOf('result'))
      expect(session.controls().quietSince).toBeNull()
    } finally {
      session.close()
      await session.exited()
    }
  })

  it('the computer’s sleep is no quiet (worfy-polish ticket 420)', async () => {
    const at = fake('interrupt')
    const start = 1_790_000_000_000
    let now = start
    const parts: SessionVendorParts = { capabilities: () => Promise.resolve(CODEX_CAPABILITIES), commands: { list: () => Promise.resolve([]) } }
    // The clock of this test moves in jumps: one over an hour is a sleep.
    const quiet = { markMs: 10 * 60_000, lookMs: 20, sleepMs: 60 * 60_000, now: () => now, outside: () => Promise.resolve(NO_OUTSIDE_SIGNS) }
    const marks: (number | null)[] = []
    const events: AgentEvent[] = []
    const sink = (_id: string, event: AgentEvent) => {
      events.push(event)
      if (event.type === 'quiet') marks.push(event.quietSince)
    }
    const session = new Session(at.root, at.part, sink, () => undefined, undefined, DEFAULT_SETTINGS, ATTENDED, parts, quiet)
    try {
      session.start()
      await eventually(() => session.state === 'idle', 'the Session is idle')
      session.send('Do a long task')
      await eventually(() => events.some(deltaOf('Starting a long task')), 'the delta')
      now = start + 20 * 60_000
      await eventually(() => marks.length === 1, 'the quiet')
      now += 8 * 60 * 60_000
      await eventually(() => marks.length === 2, 'the quiet after the sleep')
      expect(marks).toEqual([start, start + 8 * 60 * 60_000])
    } finally {
      session.close()
      await session.exited()
    }
  })

  it('the approval the turn itself asks holds the quiet off (worfy-polish ticket 413)', async () => {
    const at = fake('approval')
    let now = 1_790_000_000_000
    const parts: SessionVendorParts = { capabilities: () => Promise.resolve(CODEX_CAPABILITIES), commands: { list: () => Promise.resolve([]) } }
    const quiet = { markMs: 10 * 60_000, lookMs: 20, sleepMs: Infinity, now: () => now, outside: () => Promise.resolve(NO_OUTSIDE_SIGNS) }
    const session = new Session(at.root, at.part, () => undefined, () => undefined, undefined, { ...DEFAULT_SETTINGS, permissionMode: 'default' }, ATTENDED, parts, quiet)
    try {
      session.start()
      await eventually(() => session.state === 'idle', 'the Session is idle')
      session.send('Run the tests')
      await eventually(() => session.state === 'needs_permission', 'the approval')
      now += 40 * 60_000
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(session.controls().quietSince).toBeNull()
      expect(session.openRequests()[0]).not.toHaveProperty('background')
    } finally {
      session.close()
      await session.exited()
    }
  })

  const proposal = { subject: 'Profile change', toolName: 'profile_propose', toolUseId: null, input: {}, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'accept', label: 'Accept', kind: 'allow' as const }] }

  // Codex's Subagents all work beside the turn, which waits for them with a `wait` call (worfy-polish ticket 413).
  const collab = (senderThreadId: string, tool = 'wait') =>
    `${JSON.stringify({ method: 'item/started', params: { threadId: senderThreadId, turnId: 'turn_1', startedAtMs: 1793000002000, item: { type: 'collabAgentToolCall', id: 'call_collab_1', tool, status: 'inProgress', senderThreadId, receiverThreadIds: [], prompt: null, model: null, reasoningEffort: null, agentsStates: {} } } })}\n`

  it.each([
    ['nobody waits for the Subagent', '', true],
    ['another thread waits for its own Subagents', collab('thr_sub_2'), true],
    ['the turn starts another one', collab('thr_fake_1', 'spawnAgent'), true],
    ['the turn waits for its Subagents', collab('thr_fake_1'), false],
  ])("while a Subagent's approval is open and %s", async (_case, inject, marked) => {
    const at = fake('subagent-approval', inject === '' ? {} : { WORFY_TEST_INJECT_AFTER: 'item/fileChange/requestApproval', WORFY_TEST_INJECT: inject })
    const start = 1_790_000_000_000
    let now = start
    const events: AgentEvent[] = []
    const parts: SessionVendorParts = { capabilities: () => Promise.resolve(CODEX_CAPABILITIES), commands: { list: () => Promise.resolve([]) } }
    const quiet = { markMs: 10 * 60_000, lookMs: 20, sleepMs: Infinity, now: () => now, outside: () => Promise.resolve(NO_OUTSIDE_SIGNS) }
    const session = new Session(at.root, at.part, (_id, event) => events.push(event), () => undefined, undefined, { ...DEFAULT_SETTINGS, permissionMode: 'default' }, ATTENDED, parts, quiet)
    try {
      session.start()
      await eventually(() => session.state === 'idle', 'the Session is idle')
      session.send('Delegate the docs')
      await eventually(() => session.state === 'needs_permission', 'the approval')
      expect(session.openRequests()[0]).toMatchObject({ background: true })
      if (!marked) await eventually(() => events.some((event) => event.type === 'tool_use' && event.name === 'collabAgentToolCall'), 'the wait')
      now = start + 11 * 60_000
      if (marked) await eventually(() => session.controls().quietSince === start, 'the quiet')
      else await new Promise((resolve) => setTimeout(resolve, 200))
      expect(session.controls().quietSince).toBe(marked ? start : null)
      expect(session.state).toBe('needs_permission')
      if (marked) {
        // A proposed Profile change does not say which thread asks: it may be the turn's own.
        void session['permissions'].ask({ ...proposal, agent: UNKNOWN_AGENT, signal: new AbortController().signal })
        expect(session.controls().quietSince).toBeNull()
        expect(session.openRequests()[1]).not.toHaveProperty('background')
      } else {
        // The next approval of the script comes while the turn still waits.
        session.answerPermission(session.openRequests()[0]?.requestId ?? '', 'accept')
        await eventually(() => session.openRequests()[0]?.toolUseId === 'patch_unseen_1', 'the next approval')
        expect(session.openRequests()[0]).not.toHaveProperty('background')
      }
    } finally {
      session.close()
      await session.exited()
    }
  })
})

// worfy-polish ticket 601: the Subagents of a live Codex Session, on scripts written after the protocol types.
describe('the Subagents of a Codex Session while its turn runs and after it', () => {
  const PARTS: SessionVendorParts = { capabilities: codexCapabilities, commands: { list: (handle) => handle.commands() } }
  /** A Session over `at`, started, with its events. */
  const started = async (at: Fake): Promise<{ session: Session; events: AgentEvent[]; results: () => number }> => {
    const events: AgentEvent[] = []
    // With the time of each, as the registry sends them on.
    const session = new Session(at.root, at.part, (_id, event) => events.push({ ...event, at: Date.now() }), () => undefined, undefined, DEFAULT_SETTINGS, ATTENDED, PARTS)
    session.start()
    await eventually(() => session.state === 'idle', 'the Session is idle')
    return { session, events, results: () => events.filter(isResult).length }
  }
  /** "Restart when idle", with this Session alone. */
  const mayUpdate = (session: Session): boolean => idle({ sessions: () => [{ state: session.state, backgroundTasks: session.backgroundTasks().length, openRequests: session.openRequests().length }], autopilot: () => [] })
  const lanes = (events: readonly AgentEvent[]) => agentTurns(events, { vendor: 'codex' }).at(-1)?.subagents.map(({ taskId, description, status, end }) => ({ taskId, description, status, over: end !== null }))
  /** The thread as thread/read gives it after the script `name`, up to the step `until`. */
  const readBack = (name: string, until?: (step: ScriptStep) => boolean): Thread => {
    const all = scriptOf(name)
    const steps = until === undefined ? all : all.slice(0, all.findIndex(until))
    const of = (method: string) => steps.filter((step) => step['notify'] === method).map((step) => step['params'] as { threadId: string; turnId: string; item: object; turn: { id: string; status: string } }).filter(({ threadId }) => threadId === 'thr_fake_1')
    const { thread } = (all.find((step) => step['expect'] === 'thread/start') as { result: { thread: Thread } }).result
    const turns = of('turn/started').map(({ turn }) => {
      const over = of('turn/completed').find((each) => each.turn.id === turn.id)?.turn
      return { ...(over ?? { ...turn, status: 'interrupted' }), rootTurnId: turn.id, items: [{ type: 'userMessage', id: `u_${turn.id}`, clientId: null, content: [{ type: 'text', text: 'Do it', text_elements: [] }] }, ...of('item/completed').filter(({ turnId }) => turnId === turn.id).map(({ item }) => item)] }
    })
    return { ...thread, turns: turns as unknown as Thread['turns'] }
  }

  it('two Subagents are two lanes while the turn runs, and the same two after a restart; one that works on holds an Update till its end', async () => {
    const at = fake('subagents-turn')
    const { session, events, results } = await started(at)
    try {
      session.send('Do it')
      await eventually(() => results() === 1 && session.state === 'idle', 'the end of the turn')
      const parser = { taskId: 'thr_sub_a', description: 'parser', status: 'completed', over: true }
      const docs = { taskId: 'thr_sub_b', description: 'docs' }
      const running = events.slice(0, events.findIndex((event) => event.type === 'result'))
      expect(lanes(running)).toEqual([parser, { ...docs, status: null, over: false }])
      const both = running.findIndex((event) => event.type === 'subagent' && event.taskId === 'thr_sub_b')
      expect(lanes(running.slice(0, both + 1))).toEqual([{ ...parser, status: null, over: false }, { ...docs, status: null, over: false }])

      expect(session.backgroundTasks()).toMatchObject([{ taskId: 'thr_sub_b', description: 'docs' }])
      expect(mayUpdate(session)).toBe(false)
      // The fake ends the Subagent after this request.
      await session.commands()
      await eventually(() => session.backgroundTasks().length === 0, 'the end of the Subagent')
      expect(mayUpdate(session)).toBe(true)
      expect(lanes(events)).toEqual([parser, { ...docs, status: 'completed', over: true }])
      expect(results()).toBe(1)

      // After a restart the items of the thread say the same; Codex records no end of one that worked on, so worfy's start ends it.
      const history = (startedAt?: number) => lanes(mainThreadEvents(codexTranscript(readBack('subagents-turn'), startedAt)))
      expect(history()).toEqual([parser, { ...docs, status: null, over: false }])
      expect(history(Date.now())).toEqual([parser, { ...docs, status: 'stopped', over: true }])
    } finally {
      session.close()
      await session.exited()
    }
  })

  it('no end from Codex holds nothing: neither one with no turn, nor one of an interrupted turn, nor one whose process died', async () => {
    const at = fake('subagents-no-end')
    const { session, events, results } = await started(at)
    const ends = () => events.flatMap((event) => (event.type === 'subagent' && event.phase === 'finished' ? [[event.taskId, event.status]] : []))
    try {
      session.send('Do it')
      await eventually(() => results() === 1 && session.state === 'idle', 'the first turn')
      expect(ends()).toEqual([['thr_sub_c', 'stopped']])
      expect(session.backgroundTasks().map(({ taskId }) => taskId)).toEqual(['thr_sub_b'])

      session.send('Go on')
      await eventually(() => session.state === 'busy' && at.requests('turn/start').length === 2, 'the second turn')
      await session.interrupt()
      await eventually(() => results() === 2 && session.state === 'idle', 'the interrupted turn')
      expect(ends()).toEqual([['thr_sub_c', 'stopped'], ['thr_sub_b', 'stopped']])
      expect(mayUpdate(session)).toBe(true)

      session.send('Once more')
      await eventually(() => results() === 3 && session.state === 'idle', 'the third turn')
      expect(session.backgroundTasks().map(({ taskId }) => taskId)).toEqual(['thr_sub_e'])
      expect(mayUpdate(session)).toBe(false)
      // The fake exits after this request.
      void session.commands()
      await eventually(() => session.state !== 'idle', 'the death of the process')
      expect(session.backgroundTasks()).toEqual([])
      expect(mayUpdate(session)).toBe(true)
    } finally {
      session.close()
      await session.exited()
    }
  })

  it('one that gives no sign for longer than Autopilot waits is given up; each sign starts the count again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const steps = scriptOf('subagents-turn')
    // After the first request the Subagent works on, and nothing comes from it any more.
    const at = fakeOf([...steps.slice(0, steps.findIndex((step) => step['after'] !== undefined) + 1), { expect: 'skills/list', result: { data: [] } }])
    const { session, events, results } = await started(at)
    try {
      session.send('Do it')
      await eventually(() => results() === 1 && session.state === 'idle', 'the end of the turn')
      expect(SUBAGENT_LOOKS * SUBAGENT_LOOK_MS).toBeGreaterThan(BACKGROUND_STALL_MS)
      // As the tree of the Subagents gives them up (codex-subagents.test.ts).
      expect(SUBAGENT_LOOKS * SUBAGENT_LOOK_MS).toBe(90 * 60_000)
      vi.advanceTimersByTime((SUBAGENT_LOOKS - 1) * SUBAGENT_LOOK_MS)
      await session.commands()
      await eventually(() => events.some((event) => event.type === 'tool_use' && event.parentToolUseId === 'thr_sub_b'), 'a sign of the Subagent')
      vi.advanceTimersByTime((SUBAGENT_LOOKS - 1) * SUBAGENT_LOOK_MS)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(session.backgroundTasks()).toHaveLength(1)
      vi.advanceTimersByTime(SUBAGENT_LOOK_MS)
      await eventually(() => session.backgroundTasks().length === 0, 'the end worfy gives it')
      expect(mayUpdate(session)).toBe(true)
    } finally {
      vi.useRealTimers()
      session.close()
      await session.exited()
    }
  })

  it('one that waits for the person is not given up, however long they take; the count starts at their answer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const steps = scriptOf('subagents-turn')
    const over = steps.findIndex((step) => step['notify'] === 'turn/completed' && (step['params'] as { threadId: string }).threadId === 'thr_fake_1')
    const patch = { type: 'fileChange', id: 'patch_b', status: 'inProgress', changes: [{ path: '/fake/project/docs.md', kind: { type: 'add' }, diff: '+docs\n' }] }
    const at = fakeOf([
      ...steps.slice(0, over + 1),
      { notify: 'item/started', params: { threadId: 'thr_sub_b', turnId: 'turn_b', startedAtMs: 1793000009000, item: patch } },
      { request: 'item/fileChange/requestApproval', params: { threadId: 'thr_sub_b', turnId: 'turn_b', itemId: 'patch_b', startedAtMs: 1793000009000, reason: null, grantRoot: null } },
      { expect: 'skills/list', result: { data: [] } },
    ])
    const { session, results } = await started(at)
    try {
      session.send('Do it')
      await eventually(() => results() === 1 && session.state === 'idle' && session.openRequests().length === 1, 'the end of the turn, the request open')
      vi.advanceTimersByTime(3 * SUBAGENT_LOOKS * SUBAGENT_LOOK_MS)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(session.backgroundTasks()).toHaveLength(1)
      expect(session.openRequests()).toHaveLength(1)

      session.answerPermission(session.openRequests()[0]?.requestId ?? '', 'accept')
      await eventually(() => at.answers().length === 1, 'the answer')
      vi.advanceTimersByTime((SUBAGENT_LOOKS - 1) * SUBAGENT_LOOK_MS)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(session.backgroundTasks()).toHaveLength(1)
      vi.advanceTimersByTime(SUBAGENT_LOOK_MS)
      await eventually(() => session.backgroundTasks().length === 0, 'the end worfy gives it')
    } finally {
      vi.useRealTimers()
      session.close()
      await session.exited()
    }
  })
})
