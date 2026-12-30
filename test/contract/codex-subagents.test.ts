// The Subagents of a Codex Session on the Canvas (worfy-multi-vendor ticket 34; src/main/vendors/codex/subagents.ts)
// on the fake app-server (WORFY_CODEX=fake, which test/setup-contract.ts sets): the Session's thread is read
// with its turns (`thread/read`), the Subagent threads are listed (`thread/list`) and the tree is built by
// `parentThreadId`. A spawned Subagent gets its Node with its nickname, role and status; the service
// children (review, compact, memory_consolidation, guardian) and the Subagents of another Session do not.
// The `claudeHome.subagents` channel answers the tree for a Codex Session of the Project, and never asks
// Codex for a Session it does not list.
//
// The fake runs under scriptNode() (test/script-node.ts) through the spawn stand-in of codexAskStarter, as
// test/contract/codex-history.test.ts starts it. Every process a test started is killed after it.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it } from 'vitest'
import { hasExited } from '../../src/main/agent/session/process'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { ClaudeHomeSubscriptions, claudeHomeHandlers } from '../../src/main/ipc/claude-home'
import { appUrlMatcher, registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { codexAskStarter, type CodexAsk, type StartCodex } from '../../src/main/vendors/codex/account'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { CodexAnswerError, CodexRpcError } from '../../src/main/vendors/codex/rpc'
import type { CodexSessions } from '../../src/main/vendors/codex/sessions-on-canvas'
import { CodexSubagentsOnCanvas, codexSubagentsPart, codexSubagentTree, SUBAGENT_SOURCE_KINDS } from '../../src/main/vendors/codex/subagents'
import type { Thread } from '../../src/main/vendors/codex/protocol/ts/v2/Thread'
import type { ThreadItem } from '../../src/main/vendors/codex/protocol/ts/v2/ThreadItem'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { flattenSubagents, type SubagentInfo } from '../../src/shared/transcript/subagents'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
const id = (n: number): string => `019a0000-0000-7000-8000-000000000${n}`
/** The Session of the script subagents.jsonl, its two spawned Subagents and the Subagent of another Session. */
const SESSION = id(341)
const ADA = id(342)
const BO = id(343)
const FOREIGN = id(348)
const PROJECT = '/fake/project'

const roots: string[] = []
const children: ChildProcess[] = []
const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  for (const root of roots.splice(0)) removeTestTree(root)
})

function tempRoot(): string {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-subagents-'))
  roots.push(root)
  return root
}

/** The Subagents part over the fake playing `script`, with the log of what worfy sent and the processes it started. */
function fake(script: string) {
  const cwd = tempRoot()
  const codexHome = tempRoot()
  const log = join(cwd, 'codex.log')
  const started: ChildProcess[] = []
  const spawnProcess = (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    const child = spawn(scriptNode(), [...args], options)
    children.push(child)
    started.push(child)
    return child
  }
  const start: StartCodex = codexAskStarter({
    runtime: RUNTIME,
    appPath: REPO,
    cwd,
    clientVersion: '9.9.9',
    env: { ...process.env, CODEX_HOME: codexHome, WORFY_CODEX_SCRIPT: script, WORFY_CODEX_LOG: log },
    spawnProcess,
    log: () => undefined,
  })
  const sent = (): Record<string, unknown>[] => readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  // worfy started after all the script tells of.
  return { part: codexSubagentsPart({ start, codexHomes: async () => [codexHome], startedAt: 1_793_000_100_000, now: () => 1_793_000_200_000 }), sent, started }
}

const exited = (child: ChildProcess): Promise<void> => (hasExited(child) ? Promise.resolve() : new Promise((resolve) => child.once('exit', () => resolve())))

/** Each entry of a tree, parents first: what its Node shows. */
const shown = (tree: readonly SubagentInfo[]) =>
  flattenSubagents(tree).map(({ id: entry, agentId, name, subagentType, status, depth, durationMs, transcript }) => ({ id: entry, agentId, name, subagentType, status, depth, durationMs, transcript }))

describe('the Subagents of a Codex Session (thread/read, thread/list)', () => {
  it('gives a Node to each spawned Subagent with its status, and none to a service child or another Session\'s Subagent', async () => {
    const at = fake('subagents')
    const tree = await at.part.tree(SESSION)
    expect(shown(tree)).toEqual([
      // Started 2 s into the Session, completed 10 s later (subAgentActivity of the Session's turn).
      { id: `agent:${ADA}`, agentId: ADA, name: 'Ada', subagentType: 'explorer', status: 'done', depth: 1, durationMs: 10_000, transcript: false },
      // Its thread ended in a system error.
      { id: `agent:${BO}`, agentId: BO, name: 'Bo', subagentType: 'worker', status: 'error', depth: 1, durationMs: 6_000, transcript: false },
    ])
    expect(tree[0]).toMatchObject({ model: 'gpt-5.5-codex', description: 'Find the flaky test', parentAgentId: null, children: [] })
    expect(flattenSubagents(tree).map((info) => info.agentId)).not.toContain(FOREIGN)

    // The Session's thread with its turns, then the Subagent threads newest first; one process, closed after.
    const requests = at.sent().filter((message) => typeof message.method === 'string' && message.id !== undefined && message.method !== 'initialize')
    expect(requests.map((message) => [message.method, message.params])).toEqual([
      ['thread/read', { threadId: SESSION, includeTurns: true }],
      ['thread/list', { limit: 100, sortKey: 'created_at', sortDirection: 'desc', sourceKinds: [...SUBAGENT_SOURCE_KINDS] }],
    ])
    expect(at.started).toHaveLength(1)
    await exited(at.started[0] as ChildProcess)
  })

  // worfy-polish ticket 613, on a script written after the protocol types.
  it('asks the own thread of a Subagent whose end the Session\'s thread does not have, and of no other; one that cannot be read keeps the tree', async () => {
    const at = fake('subagents-worked-on')
    const tree = await at.part.tree(SESSION)
    expect(shown(tree).map(({ name, status, depth, durationMs }) => [name, status, depth, durationMs])).toEqual([
      // Its own turn completed 40 s after it started.
      ['Ada', 'done', 1, 40_000],
      // Ada's own Subagent has its end in Ada's thread.
      ['Cy', 'done', 2, 5000],
      // Codex refused to read its thread: worfy started since its last word, so nothing runs it.
      ['Bo', 'interrupted', 1, 0],
    ])
    const reads = at.sent().flatMap((message) => (message.method === 'thread/read' ? [(message.params as { threadId: string }).threadId] : []))
    expect(reads).toEqual([SESSION, ADA, BO])
    expect(at.started).toHaveLength(1)
    await exited(at.started[0] as ChildProcess)
  })

  it('a Codex that cannot read the Session rejects, and its process is closed', async () => {
    // The script answers `thread/list` first: the read gets the fake's refusal.
    const at = fake('threads')
    await expect(at.part.tree(SESSION)).rejects.toThrow()
    expect(at.started).toHaveLength(1)
    await exited(at.started[0] as ChildProcess)
  })
})

// The tree itself, from threads and items as Codex gives them (the same function the part above calls).
const T0 = 1_793_000_000
function thread(fields: Partial<Thread> & { id: string }): Thread {
  return {
    sessionId: SESSION,
    forkedFromId: null,
    parentThreadId: null,
    preview: '',
    ephemeral: false,
    section: null,
    sectionEnteredAt: null,
    projectId: null,
    historyMode: 'paginated',
    modelProvider: 'openai',
    model: 'gpt-5.5-codex',
    reasoningEffort: null,
    createdAt: T0,
    updatedAt: T0,
    recencyAt: T0,
    status: { type: 'idle' },
    path: null,
    cwd: PROJECT,
    cliVersion: '0.166.0',
    originator: 'worfy',
    source: 'vscode',
    threadSource: null,
    agentNickname: null,
    agentRole: null,
    gitInfo: null,
    name: null,
    turns: [],
    ...fields,
  } as Thread
}
const spawned = (child: string, parent: string, nickname: string, extra: Partial<Thread> = {}): Thread =>
  thread({
    id: child,
    parentThreadId: parent,
    agentNickname: nickname,
    agentRole: 'explorer',
    source: { subAgent: { thread_spawn: { parent_thread_id: parent, depth: 1, agent_path: null, agent_nickname: nickname, agent_role: 'explorer' } } },
    ...extra,
  })
const activity = (n: number, kind: 'started' | 'completed' | 'interrupted' | 'interacted', agent: string, atSeconds: number): ThreadItem =>
  ({ type: 'subAgentActivity', model: null, reasoningEffort: null, id: `call_${n}`, kind, agentThreadId: agent, agentPath: '/root/x', startedAtMs: atSeconds * 1000, completedAtMs: atSeconds * 1000 }) as ThreadItem
/**
 * `root` with one turn of `items`. `open`: it runs, as worfy reads it: an app-server that does not run the turn gives it as
 * interrupted with no time of its end (codex-messages/threads.jsonl). One a person interrupted has that time (interrupt.jsonl).
 */
const withTurn = (root: Thread, items: ThreadItem[], state: 'completed' | 'interrupted' | 'open' = 'completed'): Thread =>
  ({ ...root, turns: [{ id: 'turn_1', items, status: state === 'open' ? 'interrupted' : state, startedAt: T0, completedAt: state === 'open' ? null : T0 + 30, durationMs: null, error: null }] }) as unknown as Thread

describe('codexSubagentTree', () => {
  const root = thread({ id: SESSION })

  it('says running for a Subagent that started and has not ended, interrupted for one Codex interrupted', () => {
    const items = [activity(1, 'started', ADA, T0 + 1), activity(2, 'started', BO, T0 + 2), activity(3, 'interrupted', BO, T0 + 5)]
    const tree = codexSubagentTree(withTurn(root, items, 'open'), [spawned(ADA, SESSION, 'Ada'), spawned(BO, SESSION, 'Bo')], new Map())
    expect(shown(tree).map(({ name, status, durationMs }) => [name, status, durationMs])).toEqual([
      ['Ada', 'running', null],
      ['Bo', 'interrupted', 3000],
    ])
  })

  it('says interrupted for a Subagent still running when the Session\'s last turn was interrupted', () => {
    const tree = codexSubagentTree(withTurn(root, [activity(1, 'started', ADA, T0 + 1)], 'interrupted'), [spawned(ADA, SESSION, 'Ada')], new Map())
    expect(tree.map((info) => info.status)).toEqual(['interrupted'])
  })

  // worfy-polish ticket 613: Codex records in the Session's thread no end of a Subagent that worked on after the turn.
  describe('a Subagent whose end the Session\'s thread does not have', () => {
    type OwnTurn = { status: 'completed' | 'failed' | 'interrupted' | 'inProgress'; startedAt: number; completedAt?: number }
    const own = (...turns: OwnTurn[]): Thread =>
      spawned(ADA, SESSION, 'Ada', { turns: turns.map((turn, index) => ({ id: `own_${index}`, rootTurnId: null, items: [], error: null, completedAt: null, durationMs: null, ...turn })) as unknown as Thread['turns'] })
    const ended = withTurn(root, [activity(1, 'started', ADA, T0 + 1)])
    /** What the tree says of Ada: her status and how long she worked. `startedAt`: when worfy started, in seconds; `now`: when it asks, in ms. */
    const ada = (thread: Thread | null, { session = ended, startedAt = null, now = (T0 + 60) * 1000 }: { session?: Thread; startedAt?: number | null; now?: number } = {}) => {
      const [info] = codexSubagentTree(session, [spawned(ADA, SESSION, 'Ada')], new Map(), { threads: new Map(thread === null ? [] : [[ADA, thread]]), startedAt: startedAt === null ? null : startedAt * 1000, now })
      return [info?.status, info?.durationMs]
    }
    /** How long a Subagent may give no sign in the live chat too (session.ts), ms. */
    const SILENT = 90 * 60_000

    it.each<[string, string, number | null]>([
      ['a terminal, closed in the middle of the turn', 'codex_cli_rs', null],
      ['worfy, whose Codex died while worfy runs on', 'worfy', T0 - 60],
    ])('with no end recorded in a thread of %s, it is given up 90 minutes after its last sign', (_name, originator, startedAt) => {
      const started = [activity(1, 'started', ADA, T0 + 1)]
      const open = own({ status: 'interrupted', startedAt: T0 + 5 })
      // A time in whole seconds counts to the end of its second.
      const sign = (T0 + 5) * 1000 + 999
      for (const state of ['open', 'completed'] as const) {
        const session = { ...withTurn(root, started, state), originator }
        expect(ada(open, { session, startedAt, now: sign + SILENT - 1 })).toEqual(['running', null])
        expect(ada(open, { session, startedAt, now: sign + SILENT })).toEqual(['interrupted', 4999])
      }
      // Told something more after its last turn, and the turn that told it has no end either: it has ended as that turn did.
      const told = { ...withTurn(root, [...started, activity(2, 'interacted', ADA, T0 + 20)], 'open'), originator }
      const done = own({ status: 'completed', startedAt: T0 + 1, completedAt: T0 + 10 })
      expect(ada(done, { session: told, startedAt, now: (T0 + 20) * 1000 + SILENT - 1 })).toEqual(['running', null])
      expect(ada(done, { session: told, startedAt, now: (T0 + 20) * 1000 + SILENT })).toEqual(['done', 9000])
      // With no time of any sign nothing tells how long it has been.
      const timeless = started.map((item) => ({ ...item, startedAtMs: null, completedAtMs: null }) as unknown as ThreadItem)
      expect(ada(null, { session: { ...withTurn(root, timeless, 'open'), originator }, startedAt, now: sign + 100 * SILENT })).toEqual(['running', null])
    })

    it('one that waits for a Subagent of its own is not silent while that one gives signs', () => {
      const CY = id(350)
      const words = [activity(3, 'started', CY, T0 + 2)]
      const cyTurn = { id: 'own_cy', rootTurnId: null, items: [activity(9, 'interacted', id(351), T0 + 5000)], error: null, status: 'interrupted', startedAt: T0 + 2, completedAt: null, durationMs: null }
      const threads = new Map([
        [ADA, withTurn(spawned(ADA, SESSION, 'Ada'), words, 'open')],
        [CY, spawned(CY, ADA, 'Cy', { turns: [cyTurn] as unknown as Thread['turns'] })],
      ])
      const statuses = (now: number) =>
        flattenSubagents(codexSubagentTree(withTurn(root, [activity(1, 'started', ADA, T0 + 1)]), [spawned(ADA, SESSION, 'Ada'), spawned(CY, ADA, 'Cy')], new Map([[ADA, words]]), { threads, startedAt: null, now })).map(({ status }) => status)
      expect(statuses((T0 + 5000) * 1000 + SILENT - 1)).toEqual(['running', 'running'])
      expect(statuses((T0 + 5000) * 1000 + SILENT)).toEqual(['interrupted', 'interrupted'])
    })

    it.each<[string, OwnTurn, [string, number]]>([
      ['completed', { status: 'completed', startedAt: T0 + 1, completedAt: T0 + 40 }, ['done', 39_000]],
      ['failed', { status: 'failed', startedAt: T0 + 1, completedAt: T0 + 20 }, ['error', 19_000]],
      ['was interrupted', { status: 'interrupted', startedAt: T0 + 1, completedAt: T0 + 10 }, ['interrupted', 9000]],
    ])('ended as the last turn of its own thread, which %s, also when the Session was interrupted', (_name, turn, expected) => {
      expect(ada(own({ status: 'completed', startedAt: T0 + 1, completedAt: T0 + 2 }, turn))).toEqual(expected)
      expect(ada(own(turn), { session: withTurn(root, [activity(1, 'started', ADA, T0 + 1)], 'interrupted') })).toEqual(expected)
    })

    it('runs while its last turn has no end, until worfy starts again: then nothing runs it', () => {
      // Codex gives a turn whose end it did not record as interrupted, with no time of its end.
      for (const status of ['interrupted', 'inProgress'] as const) {
        const open = own({ status, startedAt: T0 + 5 })
        expect(ada(open)).toEqual(['running', null])
        expect(ada(open, { startedAt: T0 + 4 })).toEqual(['running', null])
        expect(ada(open, { startedAt: T0 + 60 })).toEqual(['interrupted', 4999])
        // A thread of a terminal says nothing by its age.
        expect(ada(open, { startedAt: T0 + 60, session: { ...ended, originator: 'codex_cli_rs' } })).toEqual(['running', null])
      }
      // Its own thread could not be read, or has no turn: the last word of the Session's thread counts.
      for (const none of [null, own()]) {
        expect(ada(none, { startedAt: T0 + 60 })).toEqual(['interrupted', 0])
        expect(ada(none, { startedAt: T0 })).toEqual(['running', null])
      }
    })

    it('set working again after that turn, it runs while the turn of the Session does, and has ended as it did once that is over', () => {
      const thread = own({ status: 'completed', startedAt: T0 + 1, completedAt: T0 + 10 })
      const told = (state: 'completed' | 'open' | 'interrupted') => withTurn(root, [activity(1, 'started', ADA, T0 + 1), activity(2, 'interacted', ADA, T0 + 20)], state)
      expect(ada(thread, { session: told('open') })).toEqual(['running', null])
      expect(ada(thread, { session: told('open'), startedAt: T0 - 60 })).toEqual(['running', null])
      expect(ada(thread, { session: told('completed') })).toEqual(['done', 9000])
      expect(ada(thread, { session: told('interrupted') })).toEqual(['done', 9000])
      // worfy started since: the Session's turn is over, whatever its thread says.
      expect(ada(thread, { session: told('open'), startedAt: T0 + 60 })).toEqual(['done', 9000])
      // Told in the second its turn ended: nothing came after.
      const same = withTurn(root, [activity(1, 'started', ADA, T0 + 1), activity(2, 'interacted', ADA, T0 + 10.5)], 'open')
      expect(ada(thread, { session: same })).toEqual(['done', 9000])
    })

    it('runs while the turn of the Session does, and is interrupted with it: by the person, or by the end of the worfy before', () => {
      const started = [activity(1, 'started', ADA, T0 + 1)]
      const open = own({ status: 'interrupted', startedAt: T0 + 1 })
      expect(ada(open, { session: withTurn(root, started, 'open') })).toEqual(['running', null])
      expect(ada(open, { session: withTurn(root, started, 'open'), startedAt: T0 - 60 })).toEqual(['running', null])
      expect(ada(open, { session: withTurn(root, started, 'interrupted') })[0]).toBe('interrupted')
      expect(ada(open, { session: withTurn(root, started, 'open'), startedAt: T0 + 60 })[0]).toBe('interrupted')
      // One with no time of its own, whose thread cannot be read, goes by the turn of the Session.
      const timeless = started.map((item) => ({ ...item, startedAtMs: null, completedAtMs: null }) as unknown as ThreadItem)
      expect(ada(null, { session: withTurn(root, timeless, 'open'), startedAt: T0 + 60 })[0]).toBe('interrupted')
      expect(ada(null, { session: withTurn(root, timeless, 'open'), startedAt: T0 - 60 })).toEqual(['running', null])
      // A terminal's turn that long gave no sign may still run.
      expect(ada(open, { session: { ...withTurn(root, started, 'open'), originator: 'codex_cli_rs' }, startedAt: T0 + 60 })).toEqual(['running', null])
    })

    it('a Subagent of a Subagent that is told something more works while the turn of the one that told it does, not that of the Session', () => {
      const CY = id(350)
      const cy = spawned(CY, ADA, 'Cy', { turns: [{ id: 'own_cy', rootTurnId: null, items: [], error: null, status: 'completed', startedAt: T0 + 2, completedAt: T0 + 10, durationMs: null }] as unknown as Thread['turns'] })
      const words = [activity(3, 'started', CY, T0 + 2), activity(4, 'interacted', CY, T0 + 20)]
      const status = (ofAda: 'completed' | 'open', ofSession: 'completed' | 'open') => {
        const parent = withTurn(spawned(ADA, SESSION, 'Ada'), words, ofAda)
        const session = withTurn(root, [activity(1, 'started', ADA, T0 + 1)], ofSession)
        const tree = codexSubagentTree(session, [spawned(ADA, SESSION, 'Ada'), spawned(CY, ADA, 'Cy')], new Map([[ADA, words]]), { threads: new Map([[ADA, parent], [CY, cy]]), startedAt: null, now: (T0 + 60) * 1000 })
        return flattenSubagents(tree).find(({ name }) => name === 'Cy')?.status
      }
      expect(status('open', 'completed')).toBe('running')
      expect(status('completed', 'open')).toBe('done')
    })

    it('the end its parent has is the one that counts', () => {
      const session = withTurn(root, [activity(1, 'started', ADA, T0 + 1), activity(2, 'completed', ADA, T0 + 4)])
      expect(ada(own({ status: 'interrupted', startedAt: T0 + 1 }), { session, startedAt: T0 + 60 })).toEqual(['done', 3000])
    })
  })

  it('takes the status and the answer of a collab call\'s agent states, the latest last', () => {
    const wait = {
      type: 'collabAgentToolCall',
      id: 'call_wait',
      tool: 'wait',
      status: 'completed',
      senderThreadId: SESSION,
      receiverThreadIds: [ADA, BO],
      prompt: null,
      model: null,
      reasoningEffort: null,
      agentsStates: { [ADA]: { status: 'completed', message: '**VERIFIED** the tests pass\nmore' }, [BO]: { status: 'errored', message: 'The command failed.' } },
      startedAtMs: (T0 + 3) * 1000,
      completedAtMs: (T0 + 9) * 1000,
    } as ThreadItem
    const tree = codexSubagentTree(withTurn(root, [activity(1, 'started', ADA, T0 + 1), activity(2, 'started', BO, T0 + 2), wait]), [spawned(ADA, SESSION, 'Ada'), spawned(BO, SESSION, 'Bo')], new Map())
    expect(tree.map(({ name, status, summary, verdict }) => [name, status, summary, verdict])).toEqual([
      ['Ada', 'done', '**VERIFIED** the tests pass\nmore', 'VERIFIED'],
      ['Bo', 'error', 'The command failed.', null],
    ])
  })

  // A value a cut would split is masked whole first: claudeHome.subagents cuts these lines after masking them
  // (worfy-prompt-privacy ticket 10).
  it('keeps a Subagent\'s task and answer whole, for main to make their lines after masking', () => {
    const wait = {
      type: 'collabAgentToolCall',
      id: 'call_wait',
      tool: 'wait',
      status: 'completed',
      senderThreadId: SESSION,
      receiverThreadIds: [ADA],
      prompt: null,
      model: null,
      reasoningEffort: null,
      agentsStates: { [ADA]: { status: 'completed', message: `${'a'.repeat(300)}\nmore` } },
      startedAtMs: (T0 + 3) * 1000,
      completedAtMs: (T0 + 9) * 1000,
    } as ThreadItem
    const tree = codexSubagentTree(withTurn(root, [activity(1, 'started', ADA, T0 + 1), wait]), [spawned(ADA, SESSION, 'Ada', { preview: 'p'.repeat(300) })], new Map())
    expect(tree.map(({ description, summary }) => [description, summary])).toEqual([['p'.repeat(300), `${'a'.repeat(300)}\nmore`]])
  })

  // A reviewer's verdict is its first line that starts with VERIFIED or REJECTED (src/shared/workflow/verdict.mjs,
  // worfy-polish 91): a lead-in before it is dropped from the summary too; a word inside a sentence is no verdict.
  it('reads the verdict of an answer after a lead-in, and none from a word inside a sentence; the answer stays whole', () => {
    const answers = (ada: string, bo: string): unknown[][] => {
      const wait = {
        type: 'collabAgentToolCall',
        id: 'call_wait',
        tool: 'wait',
        status: 'completed',
        senderThreadId: SESSION,
        receiverThreadIds: [ADA, BO],
        prompt: null,
        model: null,
        reasoningEffort: null,
        agentsStates: { [ADA]: { status: 'completed', message: ada }, [BO]: { status: 'completed', message: bo } },
        startedAtMs: (T0 + 3) * 1000,
        completedAtMs: (T0 + 9) * 1000,
      } as ThreadItem
      const tree = codexSubagentTree(withTurn(root, [activity(1, 'started', ADA, T0 + 1), activity(2, 'started', BO, T0 + 2), wait]), [spawned(ADA, SESSION, 'Ada'), spawned(BO, SESSION, 'Bo')], new Map())
      return tree.map(({ name, summary, verdict }) => [name, summary, verdict])
    }
    expect(answers('This confirms a clear discrepancy.\n\nREJECTED: node --test exits 1', 'Every claim was VERIFIED by re-running it.')).toEqual([
      ['Ada', 'This confirms a clear discrepancy.\n\nREJECTED: node --test exits 1', 'REJECTED'],
      ['Bo', 'Every claim was VERIFIED by re-running it.', null],
    ])
  })

  it('puts a Subagent of a Subagent under it, its status from its parent\'s items; a service child\'s own children stay hidden too', () => {
    const NESTED = id(350)
    const REVIEW = id(344)
    const UNDER_REVIEW = id(351)
    const threads = [
      spawned(ADA, SESSION, 'Ada'),
      spawned(NESTED, ADA, 'Nia'),
      thread({ id: REVIEW, parentThreadId: SESSION, source: { subAgent: 'review' } }),
      spawned(UNDER_REVIEW, REVIEW, 'Rex'),
    ]
    const items = new Map([[ADA, [activity(1, 'started', NESTED, T0 + 3), activity(2, 'completed', NESTED, T0 + 4)]]])
    const tree = codexSubagentTree(withTurn(root, [activity(3, 'started', ADA, T0 + 1)]), threads, items)
    expect(shown(tree).map(({ name, status, depth }) => [name, status, depth])).toEqual([
      ['Ada', 'running', 1],
      ['Nia', 'done', 2],
    ])
    expect(tree[0]?.children[0]?.parentAgentId).toBe(ADA)
  })

  it('hides each kind of service child: review, compact, memory_consolidation, guardian', () => {
    const service = [
      thread({ id: id(352), parentThreadId: SESSION, source: { subAgent: 'review' } }),
      thread({ id: id(353), parentThreadId: SESSION, source: { subAgent: 'compact' } }),
      thread({ id: id(354), parentThreadId: SESSION, source: { subAgent: 'memory_consolidation' } }),
      thread({ id: id(355), parentThreadId: SESSION, source: { subAgent: { other: 'guardian' } } }),
    ]
    expect(codexSubagentTree(root, service, new Map())).toEqual([])
  })
})

// worfy asks for the tree every 5 seconds while a Subagent works (worfy-polish ticket 613).
describe('the own threads of the Subagents, one ask of the tree after another', () => {
  const CY = id(350)
  type Own = { status: 'completed' | 'interrupted'; completedAt: number | null; items?: ThreadItem[] }
  const turn = ({ status, completedAt, items = [] }: Own) => ({ id: 'own_1', rootTurnId: null, items, error: null, status, startedAt: T0 + 1, completedAt, durationMs: null })
  const withOwn = (thread: Thread, updatedAt: number, own: Own): Thread => ({ ...thread, updatedAt, turns: [turn(own)] as unknown as Thread['turns'] })
  /** Ada has ended and Bo works, both after the turn of the Session; Ada's own Cy ended in her thread. */
  function codex() {
    const threads = new Map<string, Thread>([
      [SESSION, withTurn(thread({ id: SESSION }), [activity(1, 'started', ADA, T0 + 1), activity(2, 'started', BO, T0 + 2)])],
      [ADA, withOwn(spawned(ADA, SESSION, 'Ada'), T0 + 40, { status: 'completed', completedAt: T0 + 40, items: [activity(3, 'started', CY, T0 + 3), activity(4, 'interrupted', CY, T0 + 8)] })],
      [CY, withOwn(spawned(CY, ADA, 'Cy'), T0 + 8, { status: 'interrupted', completedAt: T0 + 8 })],
      [BO, withOwn(spawned(BO, SESSION, 'Bo'), T0 + 5, { status: 'interrupted', completedAt: null })],
    ])
    const failing = new Map<string, Error>()
    let reads: string[] = []
    const start: StartCodex = async () => ({
      request: (async (method: string, params: { threadId?: string }) => {
        if (method === 'thread/list') return { data: [...threads.values()].filter((each) => each.id !== SESSION).map((each) => ({ ...each, turns: [] })), nextCursor: null }
        reads.push(params.threadId!)
        const failure = failing.get(params.threadId!)
        if (failure !== undefined) throw failure
        return { thread: threads.get(params.threadId!) }
      }) as unknown as CodexAsk['request'],
      onExit: () => undefined,
      close: async () => undefined,
    })
    let now = (T0 + 60) * 1000
    const part = codexSubagentsPart({ start, codexHomes: async () => [tempRoot()], startedAt: T0 * 1000, now: () => now })
    /** One ask of the tree: the status of each Subagent, and the threads read for it. */
    const ask = async () => {
      reads = []
      const tree = await part.tree(SESSION)
      return { shown: flattenSubagents(tree).map(({ name, status }) => `${name} ${status}`), reads }
    }
    return { threads, failing, part, ask, later: (ms: number) => void (now += ms) }
  }

  it('one that gives no sign for 90 minutes is given up, so nothing works and nobody asks again', async () => {
    const at = codex()
    expect((await at.ask()).shown).toEqual(['Ada done', 'Cy interrupted', 'Bo running'])
    at.later(90 * 60_000)
    expect((await at.ask()).shown).toEqual(['Ada done', 'Cy interrupted', 'Bo interrupted'])
  })

  it('one with Subagents of its own whose thread Codex refuses hides none of the others, and its own go by their threads', async () => {
    const at = codex()
    at.failing.set(ADA, new CodexRpcError('thread/read', -32600, 'The thread cannot be read.'))
    expect(await at.ask()).toEqual({ shown: ['Ada running', 'Cy interrupted', 'Bo running'], reads: [SESSION, ADA, CY, BO] })
    at.threads.set(CY, withOwn(spawned(CY, ADA, 'Cy'), T0 + 50, { status: 'interrupted', completedAt: null }))
    expect((await at.ask()).shown).toEqual(['Ada running', 'Cy running', 'Bo running'])
    // Nothing tells of one whose own thread is refused too.
    at.failing.set(CY, new CodexRpcError('thread/read', -32600, 'The thread cannot be read.'))
    expect((await at.ask()).shown).toEqual(['Ada running', 'Cy done', 'Bo running'])
    at.failing.set(ADA, new Error('Codex app-server exited with code 1'))
    await expect(at.part.tree(SESSION)).rejects.toThrow('exited')
  })

  it('one that has ended is read once, until Codex says its thread changed; once nothing works, nothing is kept', async () => {
    const at = codex()
    const first = ['Ada done', 'Cy interrupted', 'Bo running']
    expect(await at.ask()).toEqual({ shown: first, reads: [SESSION, ADA, BO] })
    expect(await at.ask()).toEqual({ shown: first, reads: [SESSION, BO] })
    // Ada works on a second task.
    at.threads.set(ADA, withOwn(spawned(ADA, SESSION, 'Ada'), T0 + 50, { status: 'interrupted', completedAt: null, items: [activity(3, 'started', CY, T0 + 3), activity(4, 'interrupted', CY, T0 + 8)] }))
    expect(await at.ask()).toEqual({ shown: ['Ada running', 'Cy interrupted', 'Bo running'], reads: [SESSION, ADA, BO] })
    at.threads.set(ADA, withOwn(spawned(ADA, SESSION, 'Ada'), T0 + 60, { status: 'completed', completedAt: T0 + 60, items: [activity(3, 'started', CY, T0 + 3), activity(4, 'interrupted', CY, T0 + 8)] }))
    at.threads.set(BO, withOwn(spawned(BO, SESSION, 'Bo'), T0 + 60, { status: 'completed', completedAt: T0 + 60 }))
    const over = { shown: ['Ada done', 'Cy interrupted', 'Bo done'], reads: [SESSION, ADA, BO] }
    expect(await at.ask()).toEqual(over)
    expect(await at.ask()).toEqual(over)
  })

  it('a Codex that dies or does not answer in the middle gives no tree, so the last one stays; a thread it refuses hides no other', async () => {
    const at = codex()
    const canvas = new CodexSubagentsOnCanvas({ cached: () => [{ id: SESSION }] } as unknown as CodexSessions, at.part, () => undefined)
    const statuses = async () => flattenSubagents((await canvas.tree(PROJECT, SESSION)) ?? []).map(({ name, status }) => `${name} ${status}`)
    // Bo's end is known once; then Codex dies while it is asked for him again.
    at.threads.set(BO, withOwn(spawned(BO, SESSION, 'Bo'), T0 + 6, { status: 'completed', completedAt: T0 + 6 }))
    expect(await statuses()).toEqual(['Ada done', 'Cy interrupted', 'Bo done'])
    at.failing.set(BO, new Error('Codex app-server exited with code 1'))
    await expect(at.part.tree(SESSION)).rejects.toThrow('exited')
    expect(await statuses()).toEqual(['Ada done', 'Cy interrupted', 'Bo done'])
    // An answer worfy cannot read is one too: Codex lives, and tells of the others.
    for (const refused of [new CodexRpcError('thread/read', -32600, 'The thread cannot be read.'), new CodexAnswerError('Codex app-server answered thread/read with a result the pinned Codex does not have')]) {
      at.failing.set(BO, refused)
      expect(await statuses()).toEqual(['Ada done', 'Cy interrupted', 'Bo running'])
      expect((await at.part.tree(SESSION)).map(({ status }) => status)).toEqual(['done', 'running'])
    }
  })
})

describe('claudeHome.subagents for a Codex Session', () => {
  async function ipcWith(codex: Pick<CodexSessions, 'cached'>, part: { tree(threadId: string): Promise<SubagentInfo[]> }) {
    const registry = new ClaudeHomeRegistry({ home: tempRoot(), listWorktrees: async () => [], isAlive: async () => false })
    const subscriptions = new ClaudeHomeSubscriptions(registry)
    closers.push(() => subscriptions.closeAll())
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
    const sessions = { sessions: () => ({ sessions: [], available: true, loading: false }), settled: async () => [], transcript: async () => null, ...codex }
    const subagents = new CodexSubagentsOnCanvas(sessions, part, () => undefined)
    await registerIpc(ipc, {
      modules: { './claude-home.ts': async () => claudeHomeHandlers(registry, subscriptions, undefined, undefined, undefined, undefined, sessions, subagents) },
      isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }),
    })
    return async (sessionId: string): Promise<IpcResult<unknown>> =>
      (await handlers.get(`${IPC_CHANNEL_PREFIX}claudeHome.subagents`)?.({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, { projectRoot: PROJECT, sessionId })) as IpcResult<unknown>
  }

  it('answers the tree of a Codex Session the Project lists, read from the fake', async () => {
    const at = fake('subagents')
    const call = await ipcWith({ cached: () => [{ id: SESSION, cwd: PROJECT, title: null, updatedAt: null, origin: 'worfy' }] }, at.part)
    const result = await call(SESSION)
    expect(result.ok).toBe(true)
    const answer = (result as { value: { found: boolean; signals: unknown[]; files: unknown[]; tree: SubagentInfo[] } }).value
    expect(answer).toMatchObject({ found: true, signals: [], files: [] })
    expect(shown(answer.tree).map(({ name, status }) => [name, status])).toEqual([
      ['Ada', 'done'],
      ['Bo', 'error'],
    ])
  })

  // The reader keeps the texts whole; the handler makes the lines the tree shows (worfy-polish 91, worfy-prompt-privacy 10).
  it('shows the first line of a Subagent\'s task, and of its answer after a lead-in before the verdict, without marks, cut to 160', async () => {
    const wait = {
      type: 'collabAgentToolCall',
      id: 'call_wait',
      tool: 'wait',
      status: 'completed',
      senderThreadId: SESSION,
      receiverThreadIds: [ADA, BO],
      prompt: null,
      model: null,
      reasoningEffort: null,
      agentsStates: { [ADA]: { status: 'completed', message: 'This confirms a clear discrepancy.\n\n**REJECTED**: node --test exits 1' }, [BO]: { status: 'completed', message: `${'b'.repeat(300)}\nmore` } },
      startedAtMs: (T0 + 3) * 1000,
      completedAtMs: (T0 + 9) * 1000,
    } as ThreadItem
    const tree = codexSubagentTree(withTurn(thread({ id: SESSION }), [activity(1, 'started', ADA, T0 + 1), activity(2, 'started', BO, T0 + 2), wait]), [spawned(ADA, SESSION, 'Ada', { preview: '# Check the deploy\nin detail' }), spawned(BO, SESSION, 'Bo')], new Map())
    const call = await ipcWith({ cached: () => [{ id: SESSION, cwd: PROJECT, title: null, updatedAt: null, origin: 'worfy' }] }, { tree: async () => tree })
    const answer = ((await call(SESSION)) as { value: { tree: SubagentInfo[] } }).value
    expect(answer.tree.map(({ name, description, summary, verdict }) => [name, description, summary, verdict])).toEqual([
      ['Ada', 'Check the deploy', 'REJECTED: node --test exits 1', 'REJECTED'],
      ['Bo', null, `${'b'.repeat(159)}…`, null],
    ])
  })

  it('asks Codex nothing for a Session neither the Claude home nor the Codex list has', async () => {
    const asked: string[] = []
    const call = await ipcWith({ cached: () => [] }, { tree: async (threadId) => (asked.push(threadId), []) })
    const result = await call(SESSION)
    expect(result).toEqual({ ok: true, value: { found: false, signals: [], files: [] } })
    expect(asked).toEqual([])
  })

  it('keeps the last tree when Codex fails, and answers not found before any tree', async () => {
    let fail = true
    const tree: SubagentInfo[] = [{ ...shownEntry(), id: `agent:${ADA}` }]
    const call = await ipcWith({ cached: () => [{ id: SESSION, cwd: PROJECT, title: null, updatedAt: null, origin: 'external' }] }, {
      tree: async () => {
        if (fail) throw new Error('Codex did not answer')
        return tree
      },
    })
    expect(await call(SESSION)).toEqual({ ok: true, value: { found: false, signals: [], files: [] } })
    fail = false
    expect(await call(SESSION)).toEqual({ ok: true, value: { found: true, signals: [], files: [], tree } })
    fail = true
    expect(await call(SESSION)).toEqual({ ok: true, value: { found: true, signals: [], files: [], tree } })
  })
})

function shownEntry(): SubagentInfo {
  return {
    id: '',
    agentId: ADA,
    toolUseId: null,
    parentAgentId: null,
    name: 'Ada',
    subagentType: 'explorer',
    model: null,
    description: null,
    status: 'done',
    background: true,
    startedAt: null,
    durationMs: null,
    summary: null,
    verdict: null,
    depth: 1,
    transcript: false,
    children: [],
  }
}
