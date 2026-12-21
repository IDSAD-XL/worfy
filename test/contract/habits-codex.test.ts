// The owner's Habits of a Codex Session (worfy-habits ticket 03, item 3): Codex has no field for context of one turn
// and runs its hooks only once the owner trusts them, so the Habits go beside the owner's text, never in it — in
// `developerInstructions` of the thread's start or resume, and, when the list changed since the thread was told, one
// `thread/inject_items` with a developer message of the new list right before the next `turn/start`
// (src/main/vendors/codex/session.ts, codexHabitsText). Over the real Session registry, the real HabitStore and the
// app's seam (sessionHabitsOf), with Codex on the fake app-server (WORFY_CODEX=fake, which test/setup-contract.ts
// sets) playing test/fixtures/codex-scripts/habits.jsonl: three turns, and one `thread/inject_items` expected before the
// second (habits-compact.jsonl: a compaction before the third, and another inject after it). What worfy sent is read from the fake's log (WORFY_CODEX_LOG): a request the script does not expect where it
// comes is logged as well, so an inject too many shows up in the log.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionHabitsOf } from '../../src/main/agent/app-registry'
import { SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { HabitStore } from '../../src/main/habits/store'
import { codexHabitsText, codexSessions } from '../../src/main/vendors/codex/session'
import type { SessionHandle } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: vi.fn() } }))

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
const ANSWER_MS = ms(10_000)
const WITH = 'with-habits'
const WITHOUT = 'without-habits'
const PORT = 'If the port you need is taken, kill the process on it and go on without asking.'
const BREW = 'Install a missing dev tool with brew and go on.'

let root = ''
let registries: SessionRegistry[] = []
let handles: SessionHandle[] = []
let children: ChildProcess[] = []

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-habits-codex-')))
  for (const folder of [WITH, WITHOUT]) mkdirSync(join(root, 'repos', folder), { recursive: true })
})
afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  for (const handle of handles) handle.close()
  handles = []
  for (const child of children) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  children = []
  removeTestTree(root)
})

interface Logged {
  id?: number | string
  method?: string
  params?: { developerInstructions?: string | null; items?: unknown[]; input?: { type?: string; text?: string }[] }
}

/** The requests worfy sent the fake, in order (answers and notifications left out). */
function requests(log: string): Logged[] {
  let text: string
  try {
    text = readFileSync(log, 'utf8')
  } catch {
    return []
  }
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Logged)
    .filter((each) => typeof each.method === 'string' && each.id !== undefined && each.method !== 'initialize')
}

/** The codex part over the fake playing `script`, its log in the test's folder. */
function codexPart(script: string) {
  const log = join(root, `${script}.log`)
  const part = codexSessions(() =>
    Promise.resolve({
      runtime: RUNTIME,
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: script, WORFY_CODEX_LOG: log },
      spawnProcess: (_file: string, args: readonly string[], spawnOptions: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), args, spawnOptions)
        children.push(child)
        return child
      },
      log: () => undefined,
    }),
  )
  return { part, log }
}

/** A HabitStore over the test's folder, its Projects WITH and WITHOUT; WITH has PORT and BREW on. */
function store(): HabitStore {
  let tick = 0
  const habits = new HabitStore(
    { appDir: join(root, 'app'), projectDir: (projectId) => join(root, 'data', projectId), projectIds: () => [WITH, WITHOUT] },
    { now: () => new Date(Date.UTC(2026, 11, 21, 12, 0, tick++)) },
  )
  habits.addHabit(WITH, { text: PORT, scope: 'project', source: 'typed' })
  habits.addHabit(WITH, { text: BREW, scope: 'project', source: 'typed' })
  return habits
}

/** A Codex Session of `project` over the real registry, its Habits from `habits` through the app's seam. */
async function codexSession(habits: HabitStore, project: string, script = 'habits') {
  const { part, log } = codexPart(script)
  const projects = [WITH, WITHOUT].map((id) => ({ id, name: id, path: join(root, 'repos', id) }))
  const registry = new SessionRegistry({ sessionsOf: () => part }, undefined, undefined, {}, null, null, sessionHabitsOf(() => projects, habits))
  registries.push(registry)
  const events: AgentEvent[] = []
  const session = registry.start(join(root, 'repos', project), undefined, (_id, event) => events.push(event), undefined, undefined, undefined, 'codex')
  await vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ANSWER_MS })
  const results = (): number => events.filter((event) => event.type === 'result').length
  /** Sends `text` and waits for the turn's end. */
  const turn = async (text: string): Promise<void> => {
    const before = results()
    expect(session.send(text)).toBe('sent')
    await vi.waitFor(() => expect(results()).toBe(before + 1), { timeout: ANSWER_MS })
  }
  return { log, turn, events }
}

const methods = (log: string): string[] => requests(log).map((each) => each.method ?? '')
const turnTexts = (log: string): string[] =>
  requests(log)
    .filter((each) => each.method === 'turn/start')
    .map((each) => (each.params?.input ?? []).flatMap((item) => (item.type === 'text' && item.text !== undefined ? [item.text] : [])).join('\n'))
const injected = (log: string): unknown[] => requests(log).flatMap((each) => (each.method === 'thread/inject_items' ? (each.params?.items ?? []) : []))
const developer = (text: string) => ({ type: 'message', role: 'developer', content: [{ type: 'input_text', text }] })

describe('the Habits of a Codex Session', () => {
  it('starts the thread with the Habits in developerInstructions; a change between two messages is one inject_items before the next turn/start, no change none', async () => {
    const habits = store()
    const h = await codexSession(habits, WITH)

    const start = requests(h.log).find((each) => each.method === 'thread/start')
    expect(start?.params?.developerInstructions).toBe(codexHabitsText([PORT, BREW]))

    await h.turn('start the dev server')
    const port = habits.list(WITH).find((habit) => habit.text === PORT)
    habits.updateHabit(WITH, port?.id ?? '', { enabled: false })
    await h.turn('and the worker too')
    await h.turn('now the tests')

    expect(methods(h.log)).toEqual(['thread/start', 'turn/start', 'thread/inject_items', 'turn/start', 'turn/start'])
    expect(injected(h.log)).toEqual([developer(codexHabitsText([BREW]))])
    expect(requests(h.log).find((each) => each.method === 'thread/inject_items')).toMatchObject({ params: { threadId: 'thr_fake_1' } })
    // The owner's text goes to Codex as it is, in the `prompt` event as well.
    expect(turnTexts(h.log)).toEqual(['start the dev server', 'and the worker too', 'now the tests'])
    expect(h.events.flatMap((event) => (event.type === 'prompt' ? [event.text] : []))).toEqual(['start the dev server', 'and the worker too', 'now the tests'])
  })

  it('starts a thread without Habits with no developerInstructions, and tells it the first Habit turned on before the next turn', async () => {
    const habits = store()
    const h = await codexSession(habits, WITHOUT)

    expect(requests(h.log).find((each) => each.method === 'thread/start')?.params).not.toHaveProperty('developerInstructions')

    await h.turn('start the dev server')
    habits.addHabit(WITHOUT, { text: PORT, scope: 'project', source: 'typed' })
    await h.turn('again')
    await h.turn('once more')

    expect(methods(h.log)).toEqual(['thread/start', 'turn/start', 'thread/inject_items', 'turn/start', 'turn/start'])
    expect(injected(h.log)).toEqual([developer(codexHabitsText([PORT]))])
    expect(turnTexts(h.log)).toEqual(['start the dev server', 'again', 'once more'])
  })

  it('tells the thread that no Habit applies any more once the last one is turned off', async () => {
    const habits = store()
    const h = await codexSession(habits, WITH)

    await h.turn('start the dev server')
    for (const habit of habits.list(WITH)) habits.updateHabit(WITH, habit.id, { enabled: false })
    await h.turn('again')
    await h.turn('once more')

    expect(injected(h.log)).toEqual([developer(codexHabitsText([]))])
    expect(codexHabitsText([])).toMatch(/none apply now/)
  })

  it('tells the changed list again after a compaction, which keeps the start\'s developerInstructions and drops what was injected', async () => {
    const habits = store()
    const h = await codexSession(habits, WITH, 'habits-compact')

    await h.turn('start the dev server')
    const port = habits.list(WITH).find((habit) => habit.text === PORT)
    habits.updateHabit(WITH, port?.id ?? '', { enabled: false })
    await h.turn('and the worker too')
    await h.turn('/compact')
    await h.turn('now the tests')

    expect(methods(h.log)).toEqual(['thread/start', 'turn/start', 'thread/inject_items', 'turn/start', 'thread/compact/start', 'thread/inject_items', 'turn/start'])
    expect(injected(h.log)).toEqual([developer(codexHabitsText([BREW])), developer(codexHabitsText([BREW]))])
  })

  it('tells a resumed thread its list even when it is empty: its history may hold an earlier one', async () => {
    const { part, log } = codexPart('resume')
    const handle = await part.resume('thr_fake_1', {
      sessionId: 'worfy-session-1',
      cwd: join(root, 'repos', WITHOUT),
      settings: DEFAULT_SETTINGS,
      unattended: false,
      orchestrator: false,
      habits: () => [],
      permissions: { ask: () => Promise.resolve(null), askQuestions: () => Promise.resolve({ outcome: 'cancelled' }) },
      refused: () => undefined,
      stderr: () => undefined,
      spawned: () => undefined,
    })
    handles.push(handle)

    expect(requests(log).find((each) => each.method === 'thread/resume')?.params?.developerInstructions).toBe(codexHabitsText([]))
  })
})
