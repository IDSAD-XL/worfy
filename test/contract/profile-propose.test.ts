// The canvas tool profile_propose (worfy-profile-proposal ticket 02): an agent proposes a change of one
// merge-condition field of its Project's Profile, and the owner's Accept writes it. The handler over the real
// harness/bin/profile-set, in a temporary Harness home with one registered Project, as test/contract/
// profile-edit.test.ts sets it up. The asker stands for the Session's card (tickets 03 and 04 build the real one
// over the Session's PermissionGate): Accept writes the field through `--read`, `--check` and `--set --expect`;
// Decline, no answer and an unattended Session write nothing; a Profile changed while the card waited is not
// written over; a value the schema refuses, or one the Profile already has, never reaches the card; a field
// off the list, a Product Session and a Session without an asker are refused with what to do instead. The
// Project is the Session's: the tool takes no Project, and an argument it does not declare is refused.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasToolShapes } from '../../src/shared/canvas/tools'
import { PROFILE_PROPOSABLE_FIELDS } from '../../src/shared/ipc/profile-edit'
import type { CanvasContext, CanvasDeps, ProfileChangeAsker, ToolResult } from '../../src/main/mcp/canvas-server'
import { NODE } from '../harness-node'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {},
  shell: {},
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

const server = await import('../../src/main/mcp/canvas-server')
type Run = { code: number | null; stdout: string; stderr: string }
type Runner = (args: readonly string[], stdin?: string) => Promise<Run>
type Answer = Awaited<ReturnType<ProfileChangeAsker>>

const BIN = join(process.cwd(), 'harness', 'bin')
const PROJECT = 'demo-0a1b2c3d'

let scratch: string
let harnessHome: string
let repo: string
let profileJson: string
let runs: string[][]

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

/** The real bin/profile-set; every run is recorded in `runs`. */
const profileSet: Runner = (args, stdin) => {
  runs.push([...args])
  return new Promise((done, fail) => {
    const child = spawn(NODE, [join(BIN, 'profile-set'), ...args], { env: harnessEnv(), windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', fail)
    child.on('close', (code) => done({ code, stdout, stderr }))
    child.stdin.end(stdin ?? '')
  })
}

/** What the real bin/profile prints of a field. */
function profileField(field: string): string {
  return spawnSync(NODE, [join(BIN, 'profile'), '-C', repo, '--field', field], { env: harnessEnv(), encoding: 'utf8', windowsHide: true }).stdout.trim()
}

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
const profileText = (): string => readFileSync(profileJson, 'utf8')
/** The fingerprint of workflow.ci_check now, read past the recorded runs. */
const fingerprintNow = (): string =>
  (JSON.parse(spawnSync(NODE, [join(BIN, 'profile-set'), '-C', repo, '--field', 'workflow.ci_check', '--read'], { env: harnessEnv(), encoding: 'utf8', windowsHide: true }).stdout) as { fingerprint: string }).fingerprint
const sets = (): string[][] => runs.filter((args) => args.includes('--set'))

/** A layout the tool never touches. */
const layout: CanvasContext['layout'] = {
  get: () => {
    throw new Error('profile_propose reads no Layout')
  },
  apply: () => {
    throw new Error('profile_propose changes no Layout')
  },
}

const context = (overrides: Partial<CanvasContext> = {}): CanvasContext => ({
  projectId: PROJECT,
  cardsDir: join(scratch, 'data', PROJECT, 'cards'),
  layout,
  workflow: () => Promise.reject(new Error('profile_propose reads no workflow')),
  sessionId: () => null,
  projectRoot: repo,
  profileSet,
  ...overrides,
})

const deps = (): CanvasDeps => ({
  projects: () => [{ id: PROJECT, name: 'demo', path: repo }],
  dataDir: (projectId) => join(scratch, 'data', projectId),
  layout,
  workflow: () => Promise.reject(new Error('profile_propose reads no workflow')),
  profileSet,
})

/** An asker that answers `answer` and keeps what it was asked. */
function asker(answer: Answer | ((signal: AbortSignal) => Promise<Answer>)) {
  const asked: { proposal: Parameters<ProfileChangeAsker>[0]; signal: AbortSignal }[] = []
  const ask: ProfileChangeAsker = (proposal, signal) => {
    asked.push({ proposal, signal })
    return typeof answer === 'function' ? answer(signal) : Promise.resolve(answer)
  }
  return { ask, asked }
}

const call = (ctx: CanvasContext, args: unknown): Promise<ToolResult> => server.canvasToolCaller(ctx)('profile_propose' as never, args)
const textOf = (result: ToolResult): string => result.content.map((part) => part.text).join('')

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-profile-propose-')))
  harnessHome = join(scratch, 'hh')
  repo = join(scratch, 'r', 'demo')
  mkdirSync(join(scratch, 'home'), { recursive: true })
  mkdirSync(join(harnessHome, 'gate'), { recursive: true })
  mkdirSync(join(harnessHome, 'projects', 'demo'), { recursive: true })
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q')
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: repo, profile: 'demo' }] }))
  profileJson = join(harnessHome, 'projects', 'demo', 'profile.json')
  writeFileSync(profileJson, `${JSON.stringify(PROFILE, null, 2)}\n`)
  writeFileSync(join(harnessHome, 'projects', 'demo', 'rules.md'), '# demo rules\n')
  git(harnessHome, 'init', '-q')
  git(harnessHome, 'add', '-A')
  git(harnessHome, 'commit', '-q', '-m', 'init')
  runs = []
})

afterEach(() => {
  vi.useRealTimers()
  removeTestTree(scratch)
})

describe('profile_propose over the real bin/profile-set', () => {
  it('Accept writes the field of the Session’s Project; the card got the current value from --read, not from the agent', async () => {
    const owner = asker('accept')
    // The Session's canvas, as a Vendor driver gets it: the Project is the one of its cwd.
    const binding = await server.canvasBindingForSession({ cwd: repo, resume: undefined, profileChange: owner.ask }, deps())
    if (binding === null) throw new Error('no canvas for the Project root')
    const tool = binding.server.tools.find((each) => each.name === 'profile_propose')
    if (tool === undefined) throw new Error('the server has no profile_propose')
    const shown = fingerprintNow()
    const answer = await tool.call({ field: 'workflow.ci_check', value: 'ci-ok', reason: 'land merges nothing without it; the current value names no check' })

    expect(answer.isError).not.toBe(true)
    expect(textOf(answer as ToolResult)).toBe('Written: workflow.ci_check = ci-ok')
    expect(profileField('workflow.ci_check')).toBe('ci-ok')
    expect(JSON.parse(profileText())).toMatchObject({ workflow: { ci_check: 'ci-ok', finish: 'pr-green-ci' }, title: 'Demo' })
    expect(owner.asked).toHaveLength(1)
    expect(owner.asked[0]!.proposal).toEqual({ field: 'workflow.ci_check', current: 'ci-old', proposed: 'ci-ok', reason: 'land merges nothing without it; the current value names no check' })
    expect(owner.asked[0]!.signal.aborted).toBe(false)
    // The chain of Edit profile: --read, --check, then --set with --expect of the fingerprint read.
    expect(runs.map((args) => args.find((arg) => ['--read', '--check', '--set'].includes(arg)))).toEqual(['--read', '--check', '--set'])
    expect(runs.every((args) => args[0] === '-C' && args[1] === repo && args[2] === '--field' && args[3] === 'workflow.ci_check')).toBe(true)
    const set = sets()[0]!
    expect(set[set.indexOf('--expect') + 1]).toBe(shown)
  })

  it('the answer says that worfy uses a new Tickets root after a restart (worfy-polish ticket 546)', async () => {
    const answer = await call(context({ profileChange: asker('accept').ask }), { field: 'tickets.root', value: 'work', reason: 'the Tickets moved' })
    expect(textOf(answer)).toBe('Written: tickets.root = work; worfy uses it after a restart')
    expect(profileField('tickets.root')).toBe('work')
  })

  it('a null value removes the field on Accept', async () => {
    const owner = asker('accept')
    const answer = await call(context({ profileChange: owner.ask }), { field: 'workflow.ci_check', value: null, reason: 'the check was renamed; the merge waits on the default' })
    expect(textOf(answer)).toBe('Written: workflow.ci_check = null')
    expect((JSON.parse(profileText()) as { workflow: Record<string, unknown> }).workflow).not.toHaveProperty('ci_check')
  })

  it.each<[Answer, RegExp]>([
    ['decline', /^Declined by the owner; nothing written\.$/u],
    ['cancelled', /^No answer \(10 minutes, or the Session closed\); nothing written: name the change in your report\.$/u],
    ['unattended', /^This Session cannot propose a Profile change: put the field, the value and the reason into your report\.$/u],
  ])('%s writes nothing and says so', async (reply, expected) => {
    const before = profileText()
    const owner = asker(reply)
    const answer = await call(context({ profileChange: owner.ask }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    expect(textOf(answer)).toMatch(expected)
    expect(owner.asked).toHaveLength(1)
    expect(sets()).toEqual([])
    expect(profileText()).toBe(before)
  })

  it('a Profile changed while the card waited is not written over: the answer names the conflict', async () => {
    const owner = asker(async () => {
      // The owner sets the field in a terminal while the card is on the screen.
      const set = spawnSync(NODE, [join(BIN, 'profile-set'), '-C', repo, '--field', 'workflow.ci_check', '--expect', fingerprintNow(), '--set', '-'], { env: harnessEnv(), encoding: 'utf8', windowsHide: true, input: JSON.stringify({ 'workflow.ci_check': 'ci-owner' }) })
      expect(set.status).toBe(0)
      return 'accept'
    })
    const answer = await call(context({ profileChange: owner.ask }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toBe('The Profile changed since the card was shown; nothing written.')
    expect(profileField('workflow.ci_check')).toBe('ci-owner')
    // One write was tried, and refused: no second try over a value the owner did not see.
    expect(sets()).toHaveLength(1)
  })

  it('a busy Profile and a value refused at the write are answered with what happened, and written nowhere', async () => {
    const before = profileText()
    const busy: Runner = (args, stdin) => (args.includes('--set') ? (runs.push([...args]), Promise.resolve({ code: 6, stdout: '', stderr: 'profile-set: another writer holds the lock' })) : profileSet(args, stdin))
    const first = await call(context({ profileChange: asker('accept').ask, profileSet: busy }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    expect(first.isError).toBe(true)
    expect(textOf(first)).toBe('Another change of the Profile is being written; nothing written.')

    const refused: Runner = (args, stdin) =>
      args.includes('--set') ? (runs.push([...args]), Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: 'workflow.ci_check', message: 'must be one line' }] }), stderr: 'profile-set: workflow.ci_check must be one line' })) : profileSet(args, stdin)
    const second = await call(context({ profileChange: asker('accept').ask, profileSet: refused }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    expect(second.isError).toBe(true)
    expect(textOf(second)).toMatch(/^The Profile refused the value: workflow\.ci_check must be one line; nothing written\.$/u)
    expect(profileText()).toBe(before)
  })

  it('a value the schema refuses and a value the Profile already has never reach the card', async () => {
    const before = profileText()
    const owner = asker('accept')
    const refused = await call(context({ profileChange: owner.ask }), { field: 'workflow.ci', value: 'nightly', reason: 'run CI every night' })
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toMatch(/^Not proposed: workflow\.ci must be one of .*; nothing written\.$/u)

    const same = await call(context({ profileChange: owner.ask }), { field: 'workflow.ci_check', value: 'ci-old', reason: 'the merge needs it' })
    expect(same.isError).not.toBe(true)
    expect(textOf(same)).toBe('Already set: workflow.ci_check = ci-old; nothing to propose.')

    expect(owner.asked).toEqual([])
    expect(sets()).toEqual([])
    expect(profileText()).toBe(before)
  })

  it.each(['workflow.pipeline', 'mode', 'tickets.path'])('the field %s is refused with the list of fields, before any run', async (field) => {
    const owner = asker('accept')
    const answer = await call(context({ profileChange: owner.ask }), { field, value: 'anything', reason: 'because' })
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toContain(field)
    for (const proposable of PROFILE_PROPOSABLE_FIELDS) expect(textOf(answer)).toContain(proposable)
    expect(owner.asked).toEqual([])
    expect(runs).toEqual([])
  })

  it('a Product Session and a Session without an asker are refused: the agent puts the change into its report', async () => {
    const owner = asker('accept')
    const product = await server.canvasBindingForSession({ cwd: repo, resume: undefined, kind: 'product', profileChange: owner.ask }, deps())
    if (product === null) throw new Error('no canvas for the Project root')
    const fromProduct = await product.server.tools.find((each) => each.name === 'profile_propose')!.call({ field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    expect(fromProduct.isError).toBe(true)
    expect(textOf(fromProduct as ToolResult)).toMatch(/put the field, the value and the reason into your report/u)

    const bare = await server.canvasBindingForSession({ cwd: repo, resume: undefined }, deps())
    if (bare === null) throw new Error('no canvas for the Project root')
    const fromBare = await bare.server.tools.find((each) => each.name === 'profile_propose')!.call({ field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    expect(fromBare.isError).toBe(true)
    expect(textOf(fromBare as ToolResult)).toBe(server.NO_PROFILE_CHANGE_MESSAGE)

    // The handler's own check: a Product Session's context that has an asker all the same.
    const productContext = await call(context({ product: true, profileChange: owner.ask }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    expect(productContext.isError).toBe(true)
    expect(textOf(productContext)).toBe(server.NO_PROFILE_CHANGE_MESSAGE)

    // A context with the asker but no Project root has nowhere to write either.
    const rootless = await call(context({ profileChange: owner.ask, projectRoot: undefined }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    expect(textOf(rootless)).toBe(server.NO_PROFILE_CHANGE_MESSAGE)

    expect(owner.asked).toEqual([])
    expect(runs).toEqual([])
  })

  it('takes no Project: the shape has field, value and reason only, and an argument it does not declare is refused', async () => {
    expect(Object.keys(canvasToolShapes.profile_propose).sort()).toEqual(['field', 'reason', 'value'])
    const owner = asker('accept')
    const before = profileText()
    const answer = await call(context({ profileChange: owner.ask }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it', project: join(scratch, 'elsewhere') })
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toMatch(/^Invalid arguments for profile_propose/u)
    expect(textOf(answer)).toContain('project')
    expect(owner.asked).toEqual([])
    expect(runs).toEqual([])
    expect(profileText()).toBe(before)
  })

  it('the reason is required, at most 500 characters', async () => {
    const owner = asker('accept')
    for (const reason of ['', '   ', 'x'.repeat(501)]) {
      const answer = await call(context({ profileChange: owner.ask }), { field: 'workflow.ci_check', value: 'ci-ok', reason })
      expect(answer.isError).toBe(true)
      expect(textOf(answer)).toMatch(/^Invalid arguments for profile_propose/u)
    }
    expect(owner.asked).toEqual([])
  })

  it('the value is at most 1000 characters', async () => {
    const owner = asker('accept')
    const answer = await call(context({ profileChange: owner.ask }), { field: 'workflow.ci_batch_run', value: 'x'.repeat(1001), reason: 'the batch CI command' })
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toMatch(/^Invalid arguments for profile_propose/u)
    expect(owner.asked).toEqual([])
    expect(runs).toEqual([])
  })
})

describe('profile_propose waits for the owner at most PROFILE_PROPOSE_WAIT_MS', () => {
  it('the card’s signal aborts after 10 minutes, and the answer is "no answer"', async () => {
    expect(server.PROFILE_PROPOSE_WAIT_MS).toBe(10 * 60_000)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    // A stand-in of the script: the timers above are fake, a real child process is not wanted here.
    const stub: Runner = (args) => {
      runs.push([...args])
      if (args.includes('--read')) return Promise.resolve({ code: 0, stdout: JSON.stringify({ name: 'demo', path: profileJson, fields: { 'workflow.ci_check': null }, fingerprint: `sha256:${'1'.repeat(64)}` }), stderr: '' })
      return Promise.resolve({ code: 0, stdout: JSON.stringify({ ok: true }), stderr: '' })
    }
    let shown!: () => void
    const onScreen = new Promise<void>((resolve) => (shown = resolve))
    const owner = asker(
      (signal) =>
        new Promise<Answer>((resolve) => {
          shown()
          signal.addEventListener('abort', () => resolve('cancelled'))
        }),
    )
    const pending = call(context({ profileChange: owner.ask, profileSet: stub }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' })
    await onScreen
    vi.advanceTimersByTime(server.PROFILE_PROPOSE_WAIT_MS - 1)
    expect(owner.asked[0]!.signal.aborted).toBe(false)
    vi.advanceTimersByTime(1)
    expect(owner.asked[0]!.signal.aborted).toBe(true)
    expect(textOf(await pending)).toMatch(/^No answer \(10 minutes/u)
    expect(sets()).toEqual([])
  })

  it('an asker that ignores the signal and never answers: after 10 minutes the call answers "no answer" and writes nothing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let shown!: () => void
    const onScreen = new Promise<void>((resolve) => (shown = resolve))
    const owner = asker(() => {
      shown()
      return new Promise<Answer>(() => undefined)
    })
    const pending = settledLater(call(context({ profileChange: owner.ask, profileSet: stubProfileSet() }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' }))
    await onScreen
    vi.advanceTimersByTime(server.PROFILE_PROPOSE_WAIT_MS)
    await drained()
    expect(pending.result).toBeDefined()
    expect(textOf(pending.result!)).toBe(server.PROFILE_CHANGE_NO_ANSWER)
    expect(sets()).toEqual([])
  })

  it('an Accept that comes as the wait ends writes nothing: no agent waits for it any more', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let shown!: () => void
    const onScreen = new Promise<void>((resolve) => (shown = resolve))
    const owner = asker(
      (signal) =>
        new Promise<Answer>((resolve) => {
          shown()
          signal.addEventListener('abort', () => resolve('accept'))
        }),
    )
    const pending = settledLater(call(context({ profileChange: owner.ask, profileSet: stubProfileSet() }), { field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' }))
    await onScreen
    vi.advanceTimersByTime(server.PROFILE_PROPOSE_WAIT_MS)
    await drained()
    expect(textOf(pending.result!)).toBe(server.PROFILE_CHANGE_NO_ANSWER)
    expect(sets()).toEqual([])
  })

  it('the agent’s cancel of the call ends the wait: the card’s signal aborts, and nothing is written', async () => {
    let shown!: () => void
    const onScreen = new Promise<void>((resolve) => (shown = resolve))
    const owner = asker(() => {
      shown()
      return new Promise<Answer>(() => undefined)
    })
    const tool = server.canvasServer(context({ profileChange: owner.ask, profileSet: stubProfileSet() })).tools.find((each) => each.name === 'profile_propose')!
    const cancel = new AbortController()
    const pending = tool.call({ field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' }, { signal: cancel.signal })
    await onScreen
    expect(owner.asked[0]!.signal.aborted).toBe(false)
    cancel.abort()
    expect(owner.asked[0]!.signal.aborted).toBe(true)
    expect(textOf((await pending) as ToolResult)).toBe(server.PROFILE_CHANGE_NO_ANSWER)

    // An Accept and the agent's cancel in the same moment: the cancel wins, nothing is written.
    let accept!: () => void
    let raced!: () => void
    const racing = new Promise<void>((resolve) => (raced = resolve))
    const both = asker(
      () =>
        new Promise<Answer>((resolve) => {
          accept = () => resolve('accept')
          raced()
        }),
    )
    const bothTool = server.canvasServer(context({ profileChange: both.ask, profileSet: stubProfileSet() })).tools.find((each) => each.name === 'profile_propose')!
    const stop = new AbortController()
    const answered = bothTool.call({ field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' }, { signal: stop.signal })
    await racing
    accept()
    stop.abort()
    expect(textOf((await answered) as ToolResult)).toBe(server.PROFILE_CHANGE_NO_ANSWER)

    // A call cancelled before the card would show asks nobody.
    const late = asker('accept')
    const gone = new AbortController()
    gone.abort()
    const lateTool = server.canvasServer(context({ profileChange: late.ask, profileSet: stubProfileSet() })).tools.find((each) => each.name === 'profile_propose')!
    expect(textOf((await lateTool.call({ field: 'workflow.ci_check', value: 'ci-ok', reason: 'the merge needs it' }, { signal: gone.signal })) as ToolResult)).toBe(server.PROFILE_CHANGE_NO_ANSWER)
    expect(late.asked).toEqual([])
    expect(sets()).toEqual([])
  })
})

/** A stand-in of bin/profile-set: the field is absent, every check passes and every write succeeds. */
function stubProfileSet(): Runner {
  return (args) => {
    runs.push([...args])
    if (args.includes('--read')) return Promise.resolve({ code: 0, stdout: JSON.stringify({ name: 'demo', path: profileJson, fields: { 'workflow.ci_check': null }, fingerprint: `sha256:${'1'.repeat(64)}` }), stderr: '' })
    return Promise.resolve({ code: 0, stdout: JSON.stringify({ ok: true, fingerprint: `sha256:${'2'.repeat(64)}` }), stderr: '' })
  }
}

/** A promise whose result is read once it settles, without awaiting a promise that may never settle. */
function settledLater(promise: Promise<ToolResult>): { result: ToolResult | undefined } {
  const holder: { result: ToolResult | undefined } = { result: undefined }
  void promise.then((result) => (holder.result = result))
  return holder
}

/** Every microtask queued so far has run: setImmediate is not among the faked timers. */
const drained = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
