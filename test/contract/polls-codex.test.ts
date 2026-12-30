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
import { mainThreadEvents } from '../../src/shared/transcript/parse'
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

const states = (events: readonly AgentEvent[]): [string, string][] => [...pollReader()(events, true).values()].map(({ round, state }) => [round.questions.map(({ title }) => title).join(', '), state.kind])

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
    expect([...pollReader()(past, true).keys()]).toEqual([...pollReader()(h.chat(), true).keys()])
    // Without the output of the command that read the file, the same message is a poll: the output is what tells.
    expect(states(past.filter((event) => event.type !== 'tool_result'))).toEqual([['Storage, Retries', 'answered'], ['Price', 'open']])

    expect(h.sent().map(({ method }) => method)).toEqual(['thread/start', 'skills/list', 'turn/start', 'turn/start'])
    expect(h.sent().flatMap(({ method, params }) => (method === 'turn/start' ? [params?.input] : []))).toEqual(INPUTS)
    expect(h.sent()[0]?.params?.developerInstructions ?? null).toBeNull()
  })

  it('is one by the command that read the skill alone, when the model took it by itself', async () => {
    const h = codex()
    await h.turn(`/worfy:grill-me ${PLAN}`)
    const asked = h.chat().filter((event) => event.type !== 'notice')
    expect(states(asked)).toEqual([['Storage, Retries', 'open']])
    expect(states(asked.filter((event) => event.type !== 'tool_use'))).toEqual([])
  })

  it('waits in Needs you until it is answered; one the agent repeated from a file does not', async () => {
    const h = codex()
    await h.turn(`/worfy:grill-me ${PLAN}`)
    await vi.waitFor(() => expect(h.asks.of(THREAD, [])?.questions.map(({ title }) => title)).toEqual(['Storage', 'Retries']), { timeout: ANSWER_MS })
    expect(h.asks.of(THREAD, [])?.turnEndedAt).not.toBeNull()
    expect(h.asks.of(THREAD, [ANSWER])).toBeNull()
    await h.turn(ANSWER)
    // Read once more, for the round of the file.
    await vi.waitFor(() => expect(h.reads()).toBe(2), { timeout: ANSWER_MS })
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
