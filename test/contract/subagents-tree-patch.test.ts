// The Subagent tree of a Session after a write of one of its files (worfy-polish ticket 216): the transcript index's
// worker (bundled as the app bundles it) brings over to main only the Subagents that changed, main cuts only those for a
// window (src/main/ipc/claude-home.ts) and pushes it only those (src/main/push/handlers.ts), and the tree is the same as
// one read from scratch after every kind of write — a
// Subagent's record, a new Subagent, its meta file, a workflow run and its journal, a file rewritten shorter, the
// task-notification that ends one. Everything runs on a generated long Session (test/contract/perf/long-session.ts) in
// the test's own folder; its Claude home is only read.
import { EventEmitter } from 'node:events'
import { appendFile, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { serialize } from 'node:v8'
import { Worker } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { SubagentReader, type SessionSubagents } from '../../src/main/claude-home/subagents'
import { ClaudeHomeSubscriptions, claudeHomeHandlers, type SubagentsAnswer } from '../../src/main/ipc/claude-home'
import { PushScheduler } from '../../src/main/push/scheduler'
import { touchSession } from '../../src/main/push/transcripts'
import { KEEP_ASKED_MS, KnownAnswers, KnownTrees, patched, type AgentIndexPort, type SubagentTree, type VersionedTree } from '../../src/main/usage/transcript-index/agents'
import { WorkerIndex } from '../../src/main/usage/transcript-index/client'
import { patchedSubagents, type SubagentsPatch } from '../../src/shared/ipc/claude-home'
import { buildSubagentTree } from '../../src/shared/transcript/subagents'
import { removeTestTree } from '../remove'
import { bundleIndexWorker, UNWATCHED_INDEX_WORKER } from './index-worker-bundle'
import { appendToSession, appendToSubagent, writeLongSession, type LongSession } from './perf/long-session'

let base: string
let workerFile: string
const closers: (() => Promise<void> | void)[] = []

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-tree-patch-')))
  // The worker with no watch: every question lists and states anew, so a write is seen at the next question.
  workerFile = (await bundleIndexWorker(base, UNWATCHED_INDEX_WORKER)).file
})
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})
afterAll(() => removeTestTree(base))

let sessions = 0
function longSession(agents = 40): LongSession {
  sessions += 1
  return writeLongSession(join(base, `session-${sessions}`), { seed: 216 + sessions, agents, running: 3, bulkBytes: 256 * 1024 })
}

/** The transcript index of `home` in its worker, as the app runs it; its replies to `subagents`, in order. */
function indexOf(home: string): { port: AgentIndexPort; replies: VersionedTree[] } {
  const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { home } }))
  closers.push(() => index.close())
  const replies: VersionedTree[] = []
  const port: AgentIndexPort = {
    ...index.port,
    subagents: async (path, known) => {
      const reply = await index.port.subagents(path, known)
      replies.push(reply)
      return reply
    },
  }
  return { port, replies }
}

const readerOf = (home: string): { reader: SubagentReader; replies: VersionedTree[] } => {
  const { port, replies } = indexOf(home)
  return { reader: new SubagentReader({ index: port, processState: async () => 'alive' }), replies }
}

/** `claudeHome.subagents` of a window over `reader`. */
function windowCall(session: LongSession, reader: SubagentReader): () => Promise<SubagentsAnswer> {
  const registry = new ClaudeHomeRegistry({ home: session.claudeHome, listWorktrees: async (root) => [root], isAlive: async () => true })
  const push = new PushScheduler()
  closers.push(() => push.dispose())
  const handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), reader, () => [{ path: session.projectRoot }], undefined, undefined, undefined, undefined, push)
  const handler = handlers.find((each) => each.channel.name === 'claudeHome.subagents')!
  return async () => (await handler.handle({ projectRoot: session.projectRoot, sessionId: session.sessionId }, { event: { sender: { id: 1 } } as never })) as SubagentsAnswer
}

const line = (record: unknown): string => `${JSON.stringify(record)}\n`
const AT = Date.parse('2026-12-06T08:00:00.000Z')

/** A Subagent the Session starts now: its Agent call and launch in the Session's transcript, its two files. */
async function startSubagent(session: LongSession, agentId: string): Promise<void> {
  const { sessionId, projectRoot: cwd, transcript, subagents } = session
  const toolUseId = `toolu_${agentId}`
  const base = { isSidechain: false, sessionId, cwd }
  await appendFile(
    transcript,
    line({ ...base, type: 'assistant', uuid: `${toolUseId}-c`, timestamp: new Date(AT).toISOString(), message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: toolUseId, name: 'Agent', input: { subagent_type: 'worfy:scout', description: 'scout the new one', prompt: 'Look.', run_in_background: true } }] } }) +
      line({ ...base, type: 'user', uuid: `${toolUseId}-r`, timestamp: new Date(AT + 100).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${agentId}` }] }] }, toolUseResult: { isAsync: true, status: 'async_launched', agentId } }),
  )
  await writeFile(join(subagents, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: 'worfy:scout', description: 'scout the new one', toolUseId }))
  await writeFile(join(subagents, `agent-${agentId}.jsonl`), line({ isSidechain: true, sessionId, agentId, cwd, type: 'user', uuid: `${agentId}-p`, timestamp: new Date(AT + 200).toISOString(), message: { role: 'user', content: 'Look.' } }))
}

/** The task-notification that ends the running Subagent `agentId`. */
async function endSubagent(session: LongSession, agentId: string): Promise<void> {
  const { sessionId, projectRoot: cwd, transcript } = session
  const notification = `<task-notification>\n<task-id>${agentId}</task-id>\n<tool-use-id>toolu_${agentId}</tool-use-id>\n<status>completed</status>\n<summary>done</summary>\n<result>Ended by the test.</result>\n</task-notification>`
  await appendFile(transcript, line({ isSidechain: false, sessionId, cwd, type: 'user', uuid: `${agentId}-end-note`, timestamp: new Date(AT + 300).toISOString(), message: { role: 'user', content: notification } }))
}

/** The answer of a reader with an index and a reader of its own, made now: a read from scratch. */
async function fromScratch(session: LongSession): Promise<SessionSubagents> {
  return readerOf(session.claudeHome).reader.session(session.transcript)
}

describe('the Subagent tree of a long Session after a write of one of its files', () => {
  it('brings over from the index only the Subagent that changed, and nothing when nothing the tree shows changed', async () => {
    const session = longSession()
    const { reader, replies } = readerOf(session.claudeHome)
    const first = await reader.session(session.transcript)
    expect(replies.at(-1)!.answer?.files).toHaveLength(40)

    // The Session writes a record that is no signal of a Subagent: the tree keeps its version, and nothing comes over.
    await appendToSession(session, 1)
    const same = await reader.session(session.transcript)
    expect(replies.at(-1)).toEqual({ version: replies[0]!.version, answer: null })
    expect(same.files).toBe(first.files)
    expect(same.signals).toBe(first.signals)

    // One running Subagent writes: it alone comes over, every other file and every signal by its place in main's copy.
    const writer = session.running[0]!
    await appendToSubagent(session, writer, 2)
    const next = await reader.session(session.transcript)
    const reply = replies.at(-1)!
    expect(reply.answer).toBeNull()
    expect(reply.patch?.since).toBe(replies[0]!.version)
    expect(reply.patch?.files.filter((item) => typeof item !== 'number')).toEqual([expect.objectContaining({ agentId: writer, finalText: 'Working 2' })])
    expect(reply.patch?.signals.every((item) => typeof item === 'number')).toBe(true)
    expect(next.files).toHaveLength(40)
    next.files.forEach((file, n) => {
      if (file.agentId === writer) expect(file).not.toBe(first.files[n])
      else expect(file).toBe(first.files[n])
    })
    expect(next.signals).toEqual(first.signals)
    next.signals.forEach((signal, n) => expect(signal).toBe(first.signals[n]))
    expect(next).toEqual(await fromScratch(session))
  })

  it("cuts for a window only the Subagent that changed: the other files of claudeHome.subagents's answer are the objects of the last one", async () => {
    const session = longSession()
    const call = windowCall(session, readerOf(session.claudeHome).reader)
    const first = await call()
    expect(first.files).toHaveLength(40)
    const writer = session.running[1]!
    await appendToSubagent(session, writer, 3)
    const next = await call()
    next.files.forEach((file, n) => {
      if (file.agentId === writer) expect(file).not.toBe(first.files[n])
      else expect(file).toBe(first.files[n])
    })
    next.signals.forEach((signal, n) => expect(signal).toBe(first.signals[n]))
    // And it is the answer a window that never asked before gets.
    expect(next).toEqual(await windowCall(session, readerOf(session.claudeHome).reader)())
  })

  it('is the tree read from scratch after each kind of write, for the reader and for a window', async () => {
    const session = longSession()
    const { reader } = readerOf(session.claudeHome)
    const call = windowCall(session, reader)
    const run = join(session.subagents, 'workflows', 'wf_216-run')
    const runAgent = 'a216000000000001'
    const steps: [string, () => Promise<void>][] = [
      ['a running Subagent writes', () => appendToSubagent(session, session.running[0]!, 4)],
      ['the Session starts a Subagent', () => startSubagent(session, 'a216000000000000')],
      ['the new Subagent writes', () => appendToSubagent(session, 'a216000000000000', 5)],
      ['a meta file changes', () => writeFile(join(session.subagents, `agent-${session.agentIds[0]!}.meta.json`), JSON.stringify({ agentType: 'worfy:reviewer', description: 'renamed by the test' }))],
      [
        'a workflow run starts',
        async () => {
          await mkdir(run, { recursive: true })
          await writeFile(join(run, 'journal.jsonl'), line({ type: 'launched' }) + line({ type: 'started', key: 'v2:1', agentId: runAgent, label: 'impl:216', phase: 'Implement' }))
          await writeFile(join(run, `agent-${runAgent}.jsonl`), line({ isSidechain: true, sessionId: session.sessionId, agentId: runAgent, type: 'user', timestamp: new Date(AT).toISOString(), message: { role: 'user', content: 'Implement.' } }))
        },
      ],
      ['the run journal ends its agent', () => appendFile(join(run, 'journal.jsonl'), line({ type: 'result', key: 'v2:1', agentId: runAgent, result: { summary: 'Run agent done.' } }))],
      ['the journal names an agent with no file yet', () => appendFile(join(run, 'journal.jsonl'), line({ type: 'started', key: 'v2:2', agentId: 'a216000000000002' }))],
      ['a Subagent file is rewritten shorter', () => writeFile(join(session.subagents, `agent-${session.running[2]!}.jsonl`), line({ isSidechain: true, sessionId: session.sessionId, agentId: session.running[2]!, type: 'user', timestamp: new Date(AT).toISOString(), message: { role: 'user', content: 'Again.' } }))],
      ['a task-notification ends a running Subagent', () => endSubagent(session, session.running[1]!)],
    ]
    await reader.session(session.transcript)
    await call()
    for (const [what, step] of steps) {
      await step()
      const read = await reader.session(session.transcript)
      const scratch = await fromScratch(session)
      expect(read, what).toEqual(scratch)
      expect(buildSubagentTree(read), what).toEqual(buildSubagentTree(scratch))
      expect(await call(), what).toEqual(await windowCall(session, readerOf(session.claudeHome).reader)())
    }
    // The steps reached the parts they name.
    const last = await reader.session(session.transcript)
    expect(last.files.find((file) => file.agentId === runAgent)?.workflow).toMatchObject({ runId: 'wf_216-run', label: 'impl:216', end: 'completed', result: 'Run agent done.' })
    expect(last.files.some((file) => file.agentId === 'a216000000000002')).toBe(true)
    expect(last.files.find((file) => file.agentId === session.agentIds[0])?.meta).toMatchObject({ description: 'renamed by the test' })
  })

  it('pushes a window only what changed: under 1% of the whole answer for one Subagent, nothing for the Session alone, and the tree it makes is the one read from scratch', async () => {
    const session = longSession(200)
    const { reader } = readerOf(session.claudeHome)
    let reads = 0
    const read = reader.session.bind(reader)
    reader.session = async (path) => {
      const answer = await read(path)
      reads += 1
      return answer
    }
    const registry = new ClaudeHomeRegistry({ home: session.claudeHome, listWorktrees: async (root) => [root], isAlive: async () => true })
    const push = new PushScheduler()
    closers.push(() => push.dispose())
    const handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), reader, () => [{ path: session.projectRoot }], undefined, undefined, undefined, undefined, push)
    // A window: what it is sent, serialized as Electron's IPC serializes it in main.
    const sent: { payload: Record<string, unknown>; bytes: number }[] = []
    const window = Object.assign(new EventEmitter(), {
      id: 1,
      isDestroyed: () => false,
      send: (_channel: string, payload: Record<string, unknown>) => sent.push({ payload, bytes: serialize(payload).length }),
    })
    const input = { projectRoot: session.projectRoot, sessionId: session.sessionId }
    const watch = handlers.find((handler) => handler.channel.name === 'claudeHome.watchSubagents')!
    const first = (await watch.handle(input, { event: { sender: window } as never })) as { version: number; result: { ok: true; value: SubagentsAnswer } }
    const whole = serialize(first).length
    /** The answer the window has, made as the renderer makes it of each patch (src/renderer/push.ts). */
    let shown = { version: first.version, value: first.result.value }

    /** One read of the push after `write`; what it sent the window. */
    const onePush = async (write: () => Promise<void>): Promise<{ payload: Record<string, unknown>; bytes: number }[]> => {
      const [readsBefore, sentBefore] = [reads, sent.length]
      await write()
      touchSession(push, session.sessionId)
      for (let waited = 0; reads === readsBefore && waited < 10_000; waited += 5) await delay(5)
      // What the read set going after its answer — the cut, the compare, the send — ends in the same task.
      await delay(20)
      return sent.slice(sentBefore)
    }

    // The Session writes a record that is no signal of a Subagent: nothing is sent.
    expect(await onePush(() => appendToSession(session, 1))).toEqual([])

    for (const [what, write] of [
      ['a running Subagent writes', () => appendToSubagent(session, session.running[0]!, 2)],
      ['it writes again', () => appendToSubagent(session, session.running[0]!, 3)],
      ['the Session starts a Subagent', () => startSubagent(session, 'a216000000000100')],
      ['a task-notification ends a running Subagent', () => endSubagent(session, session.running[1]!)],
    ] as const) {
      const updates = await onePush(write)
      expect(updates, what).toHaveLength(1)
      const { payload, bytes } = updates[0]!
      expect(payload, what).toMatchObject({ ...input, since: shown.version })
      expect(payload.result, what).toBeUndefined()
      expect(bytes, what).toBeLessThan(whole / 100)
      const value = patchedSubagents(shown.value, payload.patch as SubagentsPatch)
      expect(value, what).not.toBeNull()
      shown = { version: payload.version as number, value: value! }
      // The answer the window has is the one a window that never asked before gets, and so is its tree.
      const scratch = await windowCall(session, readerOf(session.claudeHome).reader)()
      expect(shown.value, what).toEqual(scratch)
      expect(buildSubagentTree(shown.value), what).toEqual(buildSubagentTree(scratch))
    }
  })
})

describe('a patch of a tree in main (KnownTrees)', () => {
  const tree = (...ids: string[]): SubagentTree => ({ signals: [], files: ids.map((agentId) => ({ agentId, meta: null, transcript: true, firstAt: null, lastAt: null, model: null, finalText: null, ended: false, signals: [], workflow: null })) })

  it('takes its items from its own copy by index, and refuses an index that is not one of it', () => {
    expect(patched(['a', 'b'], [1, 'c', 0])).toEqual(['b', 'c', 'a'])
    expect(patched(['a'], [1])).toBeNull()
    expect(patched(['a'], [-1])).toBeNull()
    expect(patched(['a'], [0.5])).toBeNull()
  })

  it('asks for the whole tree when a patch is against another version or names an item it does not have', async () => {
    const known = new KnownTrees()
    const one = tree('x', 'y')
    const asked: (string | null)[] = []
    const replies: VersionedTree[] = [
      { version: 'v1', answer: one },
      { version: 'v2', answer: null, patch: { since: 'v0', signals: [], files: [0] } },
      { version: 'v2', answer: tree('z') },
      { version: 'v3', answer: null, patch: { since: 'v2', signals: [], files: [5] } },
      { version: 'v3', answer: tree('w') },
      { version: 'v4', answer: null, patch: { since: 'v3', signals: [], files: [0, ...tree('q').files] } },
    ]
    const ask = async (version: string | null): Promise<VersionedTree> => {
      asked.push(version)
      return replies.shift()!
    }
    expect(await known.get('k', ask)).toBe(one)
    expect((await known.get('k', ask)).files.map((file) => file.agentId)).toEqual(['z'])
    expect((await known.get('k', ask)).files.map((file) => file.agentId)).toEqual(['w'])
    expect((await known.get('k', ask)).files.map((file) => file.agentId)).toEqual(['w', 'q'])
    expect(asked).toEqual([null, 'v1', null, 'v2', null, 'v3'])
  })

  it.each([
    ['trees', (now: () => number) => new KnownTrees(now) as { get(key: string, ask: (known: string | null) => Promise<unknown>): Promise<unknown> }],
    ['Binding signals', (now: () => number) => new KnownAnswers(now) as { get(key: string, ask: (known: string | null) => Promise<unknown>): Promise<unknown> }],
  ])('lets go of the %s nobody asked about for KEEP_ASKED_MS; one asked for again comes whole', async (_, make) => {
    let now = 0
    const known = make(() => now)
    const named: string[] = []
    const ask = (key: string) =>
      known.get(key, async (version) => {
        if (version !== null) named.push(key)
        return { version: 'v1', answer: version === null ? tree(key) : null }
      })
    for (let n = 0; n < 300; n += 1) await ask(`s${n}`)
    now += KEEP_ASKED_MS - 1
    await ask('s0')
    expect(named).toEqual(['s0'])
    now += 1
    // The question that looks them over: s0 was asked about a moment ago.
    await ask('new')
    named.length = 0
    for (let n = 0; n < 300; n += 1) expect(await ask(`s${n}`)).toEqual(tree(`s${n}`))
    expect(named).toEqual(['s0'])
    // Asked for again and again, one stays however long that goes on.
    for (let round = 0; round < 5; round += 1) {
      now += KEEP_ASKED_MS / 2
      await ask('s7')
    }
    expect(named).toEqual(['s0', ...Array.from({ length: 5 }, () => 's7')])
  })

  it('gives an asker two versions behind the whole tree from the index, not a patch against the version between', async () => {
    const session = longSession()
    const { port, replies } = indexOf(session.claudeHome)
    const ask = (known: string | null): Promise<VersionedTree> => port.subagents(session.transcript, known)
    const holder = new KnownTrees()
    await holder.get('k', ask)
    const v1 = replies.at(-1)!.version

    // Another asker moves the tree on: one running Subagent writes, and it gets the patch against v1.
    const [first, second] = [session.running[0]!, session.running[1]!]
    await appendToSubagent(session, first, 2)
    const v2 = await port.subagents(session.transcript, v1)
    expect(v2.patch?.since).toBe(v1)

    // Another one writes; the holder, still at v1, asks. Both writes keep every index of v1, so a patch against v2
    // taken on v1 would be refused by nothing — the holder must get the whole tree.
    await appendToSubagent(session, second, 3)
    const tree = await holder.get('k', ask)
    expect(tree.files.find((file) => file.agentId === first)?.finalText).toBe('Working 2')
    expect(tree.files.find((file) => file.agentId === second)?.finalText).toBe('Working 3')
    expect(tree).toEqual((await indexOf(session.claudeHome).port.subagents(session.transcript, null)).answer)
    expect(replies.at(-1)!.patch).toBeUndefined()
  })
})
