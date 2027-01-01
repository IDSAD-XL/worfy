// The round of questions of a Codex Session (worfy-live-blocks ticket 07): which messages the chat draws as a poll, live and
// from the history, what stands of it in Needs you, and what of all that Codex gets — nothing but the person's messages. Over
// the real Session registry, the real history part and the app's own seam between the two (pollHistoryOf, src/main/asks/app.ts),
// with Codex on the fake app-server playing test/fixtures/codex-scripts/poll.jsonl: `/worfy:grill-me` is typed, the agent
// reads the SKILL.md of `grilling` with a command, as the real Codex 0.166.0 does (the check in the ticket), and asks a round;
// in the second turn it repeats a round it read in a file.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { CODEX_REST_MS, pollHistoryOf } from '../../src/main/asks/app'
import { SessionPolls } from '../../src/main/asks/session-polls'
import { codexAskStarter } from '../../src/main/vendors/codex/account'
import { codexHistoryPart } from '../../src/main/vendors/codex/history'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { answerText } from '../../src/shared/polls/answer'
import { pollReader } from '../../src/shared/polls/read-polls'
import { mainThreadEvents, type TranscriptEntry } from '../../src/shared/transcript/parse'
import { SKILL_ROUND } from '../poll-samples'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getPath: () => '/nowhere', on: vi.fn() }, ipcMain: { handle: vi.fn(), on: vi.fn() }, BrowserWindow: { getAllWindows: () => [] } }))

const REPO = join(import.meta.dirname, '..', '..')
const SCRIPTS = join(REPO, 'test', 'fixtures', 'codex-scripts')
const RUNTIME = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
const ANSWER_MS = ms(10_000)
const THREAD = 'thr_fake_1'
const ANSWER = answerText([
  { n: 1, title: 'Storage', given: { kind: 'yes' } },
  { n: 2, title: 'Retries', given: { kind: 'yes' } },
])

let root = ''
let registry: SessionRegistry | null = null
let children: ChildProcess[] = []

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-polls-codex-')))
  mkdirSync(join(root, 'project'))
})
afterEach(async () => {
  registry?.closeAll()
  registry = null
  for (const child of children) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  children = []
  removeTestTree(root)
})

interface Step {
  expect?: string
  result?: unknown
  notify?: string
  params?: { turnId?: string; completedAtMs?: number; item?: { type: string; id: string } }
}
interface Sent {
  id?: number | string
  method?: string
  params?: Record<string, unknown>
}

const linesOf = <T,>(path: string): T[] =>
  readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as T)

const spawnFake = (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
  const child = spawn(scriptNode(), args, options)
  children.push(child)
  return child
}

/** What the person typed in each turn, as Codex keeps it. */
const PLAN = 'the storage of the photos'
const INPUTS = [
  [{ type: 'text', text: `$worfy:grill-me ${PLAN}`, text_elements: [] }, { type: 'skill', name: 'worfy:grill-me', path: '/fake/codex-home/plugins/worfy/skills/grill-me/SKILL.md' }],
  [{ type: 'text', text: ANSWER, text_elements: [] }],
]

/** A Codex Session over the script, its events, and what the app reads of it for Needs you. `refused`: Codex gives no history. */
function codex({ refused = false }: { refused?: boolean } = {}) {
  const log = join(root, 'codex.log')
  const part = codexSessions(() =>
    Promise.resolve({ runtime: RUNTIME, appPath: REPO, clientVersion: '9.9.9', env: { ...process.env, WORFY_CODEX_SCRIPT: 'poll', WORFY_CODEX_LOG: log }, spawnProcess: spawnFake, log: () => undefined }),
  )
  const sessions = (registry = new SessionRegistry({ sessionsOf: () => part }))
  const events: AgentEvent[] = []
  /** The chat's row of each message of the person, as the window keeps it (src/renderer/session/store.ts). */
  const chat = (): AgentEvent[] => events.map((event) => (event.type === 'prompt' ? { type: 'notice', kind: 'user', text: event.text } : event))
  let turns = 0
  let reads = 0
  /** The history over the fake, whose thread has the turns so far: the items the script completed. */
  const history = codexHistoryPart({
    codexHomes: () => Promise.resolve([root]),
    start: (onEvent) => {
      reads += 1
      const steps = linesOf<Step>(join(SCRIPTS, 'poll.jsonl'))
      const started = steps.find((step) => step.expect === 'thread/start')!.result as { thread: object }
      const thread = {
        ...started.thread,
        turns: INPUTS.slice(0, turns).map((content, at) => ({
          id: `turn_${at + 1}`,
          status: 'completed',
          startedAt: 1793000000 + at * 10,
          completedAt: 1793000003 + at * 10,
          durationMs: 3000,
          items: [{ type: 'userMessage', id: `user_${at + 1}`, clientId: null, content }, ...steps.flatMap(({ notify, params }) => (notify === 'item/completed' && params?.turnId === `turn_${at + 1}` ? [{ ...params.item, completedAtMs: params.completedAtMs }] : []))],
        })),
      }
      writeFileSync(join(root, 'thread.jsonl'), [...steps.slice(0, 2), ...(refused ? [] : [{ expect: 'thread/read', result: { thread } }])].map((step) => `${JSON.stringify(step)}\n`).join(''))
      return codexAskStarter({ runtime: RUNTIME, appPath: REPO, cwd: root, clientVersion: '9.9.9', env: { ...process.env, WORFY_CODEX_SCRIPT: 'thread', WORFY_CODEX_SCRIPTS: root }, spawnProcess: spawnFake, log: () => undefined })(onEvent)
    },
  })
  let clock = 1793000900_000
  let looks = 0
  const failures: string[] = []
  const asks = new SessionPolls({
    history: (id) => {
      looks += 1
      return pollHistoryOf(sessions, id, () => Promise.resolve(history))
    },
    changed: () => undefined,
    now: () => clock,
    log: (message) => failures.push(message),
  })
  sessions.observe((id, event) => void asks.hear(id, event))
  const session = sessions.start(join(root, 'project'), undefined, (_id, event) => events.push(event), undefined, undefined, undefined, 'codex')
  const results = (): number => events.filter((event) => event.type === 'result').length
  return {
    asks,
    session,
    failures,
    history,
    chat,
    reads: () => reads,
    /** How often the history was asked for: a read begins later than that. */
    looks: () => looks,
    later: (by: number) => (clock += by),
    turn: async (text: string): Promise<void> => {
      await vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ANSWER_MS })
      turns += 1
      expect(session.send(text)).toBe('sent')
      await vi.waitFor(() => expect(results()).toBe(turns), { timeout: ANSWER_MS })
    },
    /** Every request worfy sent the Codex of the Session but the handshake. */
    sent: () => linesOf<Sent>(log).filter(({ id, method }) => id !== undefined && method !== undefined && method !== 'initialize'),
  }
}

const states = (events: readonly AgentEvent[]): [string, string][] => [...pollReader()(events).values()].map(({ round, state }) => [round.questions.map(({ title }) => title).join(', '), state.kind])

describe('a round of questions of a Codex Session', () => {
  it('is a poll after /worfy:grill-me, and a round of a file the shell showed is text, live and from the history; Codex gets the messages of the person alone', async () => {
    const h = codex()
    await h.turn(`/worfy:grill-me ${PLAN}`)
    expect(h.chat().find((event) => event.type === 'text')).toMatchObject({ text: SKILL_ROUND })
    expect(states(h.chat())).toEqual([['Storage, Retries', 'open']])
    await h.turn(ANSWER)
    expect(h.chat().findLast((event) => event.type === 'text')).toMatchObject({ text: expect.stringContaining('**Q3** - **Price**') as string })
    expect(states(h.chat())).toEqual([['Storage, Retries', 'answered']])

    const past = mainThreadEvents(await h.history.read(THREAD, root))
    expect(states(past)).toEqual(states(h.chat()))
    expect([...pollReader()(past).keys()]).toEqual([...pollReader()(h.chat()).keys()])
    // Without the output of the command that read the file, the same message is a poll: the output is what tells.
    expect(states(past.filter((event) => event.type !== 'tool_result'))).toEqual([['Storage, Retries', 'answered'], ['Price', 'open']])

    expect(h.sent().map(({ method }) => method)).toEqual(['thread/start', 'skills/list', 'turn/start', 'turn/start'])
    expect(h.sent().flatMap(({ method, params }) => (method === 'turn/start' ? [params?.input] : []))).toEqual(INPUTS)
    expect(h.sent()[0]?.params?.developerInstructions ?? null).toBeNull()
  })

  it('is one whether or not its history tells of a skill (worfy-polish ticket 625)', async () => {
    const h = codex()
    await h.turn(`/worfy:grill-me ${PLAN}`)
    const asked = h.chat().filter((event) => event.type !== 'notice')
    expect(states(asked)).toEqual([['Storage, Retries', 'open']])
    expect(states(asked.filter((event) => event.type !== 'tool_use'))).toEqual([['Storage, Retries', 'open']])
  })

  it('waits in Needs you until it is answered; one the agent repeated from a file does not', async () => {
    const h = codex()
    await h.turn(`/worfy:grill-me ${PLAN}`)
    await vi.waitFor(() => expect(h.asks.of(THREAD, [])?.questions.map(({ title }) => title)).toEqual(['Storage', 'Retries']), { timeout: ANSWER_MS })
    expect(h.asks.of(THREAD, [])?.turnEndedAt).not.toBeNull()
    expect(h.asks.of(THREAD, [ANSWER])).toBeNull()
    await h.turn(ANSWER)
    // Read twice more: for the answer, which may be to an earlier round (worfy-polish 605), and for the round of the file.
    await vi.waitFor(() => expect(h.reads()).toBe(3), { timeout: ANSWER_MS })
    await vi.waitFor(() => expect(children.slice(1).every(hasExited)).toBe(true), { timeout: ANSWER_MS })
    expect(h.asks.of(THREAD, [])).toBeNull()
    expect(h.failures).toEqual([])
  })

  it('that waits in a Session worfy hears later, as after a restart, is found in the history, with the end of its turn', async () => {
    const h = codex()
    await h.turn(`/worfy:grill-me ${PLAN}`)
    await vi.waitFor(() => expect(h.asks.of(THREAD, [])).not.toBeNull(), { timeout: ANSWER_MS })
    h.asks.clear()
    expect(h.asks.of(THREAD, [])).toBeNull()
    h.asks.see(THREAD, false)
    await vi.waitFor(() => expect(h.asks.of(THREAD, [])).toMatchObject({ questions: [{ n: 1, title: 'Storage' }, { n: 2, title: 'Retries' }], turnEndedAt: 1793000002_000 }), { timeout: ANSWER_MS })
  })

  /** Rounds of Sessions whose histories the test gives, each when `next` says so. */
  function held(...ids: string[]) {
    const begun: { id: string; ends: (events: AgentEvent[] | Error) => void }[] = []
    const session = (id: string) => ({ state: 'idle', info: () => ({ sdkSessionId: `thr-${id}`, cwd: root }) })
    const sessions = new Map(ids.map((id) => [id, session(id)]))
    let running = 0
    let most = 0
    const live = {
      find: (id: string) => sessions.get(id),
      vendorOf: () => 'codex',
    } as unknown as SessionRegistry
    const read = (id: string): Promise<TranscriptEntry[]> => {
      most = Math.max(most, (running += 1))
      return new Promise((resolve, reject) => {
        const ends = (events: AgentEvent[] | Error): void => {
          running -= 1
          if (events instanceof Error) reject(events)
          else resolve(events.map((event, at) => ({ uuid: `u${at}`, sidechain: false, event })))
        }
        begun.push({ id, ends })
      })
    }
    const asks = new SessionPolls({ history: (id) => pollHistoryOf(live, id, () => Promise.resolve({ read })), changed: () => undefined, now: () => Date.now(), log: () => undefined })
    return {
      asks,
      begun: () => begun.map(({ id }) => id),
      most: () => most,
      /** The Session ends; `resumed`: another stands on its thread at once. */
      closes: (id: string, resumed = false): void => {
        sessions.get(id)!.state = 'closed'
        if (resumed) sessions.set(id, session(id))
      },
      /** Ends the read number `at` once it has begun. */
      next: async (at: number, events: AgentEvent[] | Error): Promise<void> => {
        await vi.waitFor(() => expect(begun.length).toBeGreaterThan(at), { timeout: ANSWER_MS })
        begun[at]!.ends(events)
      },
    }
  }
  const roundOf = (n: number): Extract<AgentEvent, { type: 'text' }> => ({ type: 'text', text: SKILL_ROUND.replace('Q1', `Q${2 * n + 1}`).replace('Q2', `Q${2 * n + 2}`).replace('Storage', `Storage ${n}`), messageId: `m${n}`, parentToolUseId: null, synthetic: false })

  it('five in a row while the history is read after Resume are looked up in one more read, after that one', async () => {
    const h = held('five')
    h.asks.see('five', true)
    await vi.waitFor(() => expect(h.begun()).toHaveLength(1), { timeout: ANSWER_MS })
    const rounds = [0, 1, 2, 3, 4].map(roundOf)
    for (const round of rounds) h.asks.hear('five', round)
    // Whatever would begin by itself has begun by then.
    await new Promise((resolve) => setImmediate(resolve))
    expect(h.begun()).toHaveLength(1)
    await h.next(0, [])
    await h.next(1, [{ type: 'command', name: '/grilling', args: '' }, ...rounds])
    await vi.waitFor(() => expect(h.asks.of('five', [])?.questions[0]).toEqual({ n: 9, title: 'Storage 4' }), { timeout: ANSWER_MS })
    expect([h.begun().length, h.most()]).toEqual([2, 1])
  })

  it('the histories of many Sessions, as when the last window is opened again, are read two at a time; one that ended meanwhile is not', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f']
    const h = held(...ids)
    for (const id of ids) h.asks.see(id, false)
    await vi.waitFor(() => expect(h.begun()).toEqual(['thr-a', 'thr-b']), { timeout: ANSWER_MS })
    h.closes('c')
    // A read that failed makes room as any other.
    await h.next(0, new Error('no answer'))
    for (const at of [1, 2, 3, 4]) await h.next(at, [{ type: 'command', name: '/grilling', args: '' }, roundOf(0)])
    await vi.waitFor(() => expect(ids.map((id) => h.asks.of(id, []) !== null)).toEqual([false, true, false, true, true, true]), { timeout: ANSWER_MS })
    expect([h.begun(), h.most()]).toEqual([['thr-a', 'thr-b', 'thr-d', 'thr-e', 'thr-f'], 2])
  })

  it('of a Session resumed while the read for the one before it still waits is found', async () => {
    const h = held('g', 'h', 'i')
    for (const id of ['g', 'h', 'i']) h.asks.see(id, false)
    await vi.waitFor(() => expect(h.begun()).toHaveLength(2), { timeout: ANSWER_MS })
    h.closes('i', true)
    h.asks.hear('i', { type: 'state', state: 'closed', error: null })
    h.asks.see('i', false)
    for (const at of [0, 1, 2]) await h.next(at, [{ type: 'command', name: '/grilling', args: '' }, roundOf(0)])
    await vi.waitFor(() => expect(h.asks.of('i', [])).not.toBeNull(), { timeout: ANSWER_MS })
  })

  it('no process is started for the history of a Session before its first turn, nor again right after one that failed', async () => {
    const h = codex({ refused: true })
    await vi.waitFor(() => expect(h.session.state).toBe('idle'), { timeout: ANSWER_MS })
    await expect(pollHistoryOf(registry!, h.session.id)!.transcript()).resolves.toBeNull()
    expect(h.reads()).toBe(0)

    await h.turn(`/worfy:grill-me ${PLAN}`)
    await vi.waitFor(() => expect(h.failures).toHaveLength(1), { timeout: ANSWER_MS })
    const looks = h.looks()
    h.asks.see(THREAD, false)
    expect(h.looks()).toBe(looks)
    expect(h.reads()).toBe(1)
    h.later(CODEX_REST_MS)
    h.asks.see(THREAD, false)
    await vi.waitFor(() => expect(h.failures).toHaveLength(2), { timeout: ANSWER_MS })
    expect(h.reads()).toBe(2)
  })
})
