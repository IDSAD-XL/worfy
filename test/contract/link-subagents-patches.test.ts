// A Linked machine is sent the changes of the Subagents of a Session as a window of this Machine is (worfy-polish ticket
// 248): the first answer whole, then only the Subagents that changed, the others by their index in the answer before
// (src/main/push/handlers.ts). Only a Machine whose `hello` names the subscription in `patches` (src/main/link/messages.ts)
// is sent them; one of a build before is sent each answer whole, as before. The answer stays masked (prompt-privacy) and
// fitted to the link (fitSubagentsAnswer), and a patch the connection cannot carry goes as the answer whole.
//
// Everything runs on a generated long Session (test/contract/perf/long-session.ts) in the test's own folder, with the
// transcript index in its worker as the app runs it; its Claude home is only read. The secret is made up.
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { appendFile, mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { HistoryMasker, type HistoryMasking, type TableMark } from '../../src/main/agent/session/masking'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import type { HandlerModule } from '../../src/main/ipc/index'
import { ClaudeHomeSubscriptions, claudeHomeHandlers, type SubagentsAnswer } from '../../src/main/ipc/claude-home'
import { helloMessage, LINK_PROTOCOL_VERSION, PATCHED_PUSHES } from '../../src/main/link/messages'
import { RemoteCalls, type RemoteEvent } from '../../src/main/link/remote-calls'
import { PushScheduler } from '../../src/main/push/scheduler'
import { touchSession } from '../../src/main/push/transcripts'
import { WorkerIndex } from '../../src/main/usage/transcript-index/client'
import { claudeHomeSubagentsPushed, claudeHomeWatchSubagents, patchedSubagents, type SubagentsPatch } from '../../src/shared/ipc/claude-home'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { bundleIndexWorker, UNWATCHED_INDEX_WORKER } from './index-worker-bundle'
import { LinkBench } from './link-bench'
import { appendToSubagent, writeLongSession, type LongSession } from './perf/long-session'

/** A made-up key of the shape the masking finds at level `secrets`. */
const KEY = ['sk', 'ant', 'api03', 'Zq4W'.repeat(12)].join('-')
const WATCH = claudeHomeWatchSubagents.name

let base: string
let workerFile: string
const closers: (() => Promise<void> | void)[] = []

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-link-patches-')))
  workerFile = (await bundleIndexWorker(base, UNWATCHED_INDEX_WORKER)).file
})
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
})
afterAll(() => removeTestTree(base))

let sessions = 0
function longSession(): LongSession {
  sessions += 1
  return writeLongSession(join(base, `session-${sessions}`), { seed: 248 + sessions, agents: 40, running: 3, bulkBytes: 64 * 1024 })
}

/** A Masking of the Project by `settings`, its tables in memory. */
function maskingOf(settings: HistoryMasking['settings'] = () => ({ level: 'secrets' })): HistoryMasking {
  const tables = new Map<string, PlaceholderTable>()
  return {
    settings,
    store: {
      table: ({ vendor, id }) => PlaceholderTable.restore((tables.get(`${vendor}:${id}`) ?? new PlaceholderTable()).snapshot()),
      saveTable: ({ vendor, id }, table) => void tables.set(`${vendor}:${id}`, PlaceholderTable.restore(table.snapshot())),
    },
  }
}

/** The handlers of `claudeHome` of the Machine of `session`, over the transcript index in its worker, masked for Linked machines. */
function handlersOf(session: LongSession, masking = maskingOf()): { handlers: HandlerModule; push: PushScheduler; reads: () => number } {
  const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { home: session.claudeHome } }))
  closers.push(() => index.close())
  const reader = new SubagentReader({ index: index.port, processState: async () => 'alive' })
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
  const handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), reader, () => [{ path: session.projectRoot }], undefined, undefined, undefined, undefined, push, async () => masking)
  return { handlers, push, reads: () => reads }
}

const handlerOf = (handlers: HandlerModule, name: string) => handlers.find((handler) => handler.channel.name === name)!

/** A record of the Subagent `agentId` whose text names the made-up key: its last answer. */
async function writeSecret(session: LongSession, agentId: string, n: number): Promise<void> {
  const { sessionId, projectRoot: cwd, subagents } = session
  const record = { isSidechain: true, sessionId, agentId, cwd, type: 'assistant', uuid: `${agentId}-secret-${n}`, timestamp: new Date(Date.parse('2026-12-18T00:00:00.000Z') + n).toISOString(), message: { id: `msg_${agentId}_secret_${n}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: `Deployed with ${KEY} (${n})` }] } }
  await appendFile(join(subagents, `agent-${agentId}.jsonl`), `${JSON.stringify(record)}\n`)
}

/** What the link carries of a payload: its JSON. */
const wire = (payload: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(payload)) as Record<string, unknown>

/**
 * A client of a link connection (src/main/link/ipc-adapter.ts, LinkSender) as the push sees it: what it is delivered, as
 * the link carries it. `takes` — what the Machine at the other end said of patches; undefined: a build before ticket 248,
 * whose client has no such method. `refuse` — a payload the connection cannot carry.
 */
function linkedClient(takes: boolean | undefined, refuse: (payload: Record<string, unknown>) => boolean = () => false) {
  const delivered: Record<string, unknown>[] = []
  const client = Object.assign(new EventEmitter(), {
    id: `link:${randomUUID()}/1`,
    isDestroyed: () => false,
    send: () => undefined,
    deliver: (_channel: string, payload: Record<string, unknown>, out: () => void): boolean => {
      if (refuse(payload)) return false
      delivered.push(wire(payload))
      setImmediate(out)
      return true
    },
    ...(takes === undefined ? {} : { takesPatches: (watch: string) => takes && watch === WATCH }),
  })
  return { client, delivered }
}

const waitFor = (check: () => boolean): Promise<void> => vi.waitFor(() => expect(check()).toBe(true), { timeout: ms(20_000), interval: 5 })

describe('a Linked machine subscribed to the Subagents of a Session', () => {
  it('that takes patches is sent only the Subagent that changed, masked; the answer it makes of it is the one a call reads', async () => {
    const session = longSession()
    const { handlers, push, reads } = handlersOf(session)
    const input = { projectRoot: session.projectRoot, sessionId: session.sessionId }
    const { client, delivered } = linkedClient(true)
    const first = (await handlerOf(handlers, WATCH).handle(input, { event: { sender: client } as never })) as { version: number; result: { ok: true; value: SubagentsAnswer } }
    let shown = { version: first.version, value: first.result.value }
    expect(shown.value.files).toHaveLength(40)

    // A new secret grows the masking table: what was masked before is masked anew (maskEach, src/main/ipc/claude-home.ts),
    // so that patch may carry more than the one Subagent. Still only masked text, and still the answer a call reads.
    for (const [n, write, onlyOne] of [
      [1, (agentId: string) => appendToSubagent(session, agentId, 1), true],
      [2, (agentId: string) => appendToSubagent(session, agentId, 2), true],
      [3, (agentId: string) => writeSecret(session, agentId, 3), false],
    ] as const) {
      const writer = session.running[n - 1]!
      const [readsBefore, sentBefore] = [reads(), delivered.length]
      await write(writer)
      touchSession(push, session.sessionId)
      await waitFor(() => reads() > readsBefore && delivered.length > sentBefore)
      const payload = delivered[sentBefore]!
      // What the receiving Machine parses it with (src/main/link/remote-calls.ts).
      expect(claudeHomeSubagentsPushed.payload.safeParse(payload).success).toBe(true)
      expect(payload).toMatchObject({ ...input, since: shown.version })
      expect(payload.result).toBeUndefined()
      const patch = payload.patch as SubagentsPatch
      if (onlyOne) {
        expect(patch.files.filter((item) => typeof item !== 'number')).toEqual([expect.objectContaining({ agentId: writer })])
        expect(patch.signals.every((item) => typeof item === 'number')).toBe(true)
      } else expect(patch.files.filter((item) => typeof item !== 'number')).toContainEqual(expect.objectContaining({ agentId: writer }))
      // Only masked text leaves this Machine.
      expect(JSON.stringify(payload)).not.toContain(KEY)
      const value = patchedSubagents(shown.value, patch)
      expect(value).not.toBeNull()
      shown = { version: payload.version as number, value: value! }
      expect(shown.value).toEqual(wire(await handlerOf(handlers, 'claudeHome.subagents').handle(input, { event: { sender: client } as never })))
    }
    expect(shown.value.files.find((file) => file.agentId === session.running[2])?.finalText).toMatch(/^Deployed with ‹API_KEY_\d+› \(3\)$/)
  })

  it('of a build before (no word of patches, or none for this subscription) is sent each answer whole, as before', async () => {
    const session = longSession()
    const { handlers, push, reads } = handlersOf(session)
    const input = { projectRoot: session.projectRoot, sessionId: session.sessionId }
    for (const [what, takes] of [
      ['a client of a build before', undefined],
      ['a Machine that takes no patches', false],
    ] as const) {
      const { client, delivered } = linkedClient(takes)
      await handlerOf(handlers, WATCH).handle(input, { event: { sender: client } as never })
      const readsBefore = reads()
      await writeSecret(session, session.running[0]!, takes === undefined ? 3 : 4)
      touchSession(push, session.sessionId)
      await waitFor(() => reads() > readsBefore && delivered.length > 0)
      const payload = delivered[0]!
      expect(payload.since, what).toBeUndefined()
      expect(JSON.stringify(payload), what).not.toContain(KEY)
      expect((payload.result as { value: unknown }).value, what).toEqual(wire(await handlerOf(handlers, 'claudeHome.subagents').handle(input, { event: { sender: client } as never })))
      await handlerOf(handlers, 'claudeHome.unwatchSubagents').handle(input, { event: { sender: client } as never })
    }
  })

  it('is sent the answer whole, fitted to the link, when the connection cannot carry the patch', async () => {
    const session = longSession()
    const { handlers, push, reads } = handlersOf(session)
    const input = { projectRoot: session.projectRoot, sessionId: session.sessionId }
    const refused: unknown[] = []
    const { client, delivered } = linkedClient(true, (payload) => {
      if (!('patch' in payload)) return false
      refused.push(payload)
      return true
    })
    await handlerOf(handlers, WATCH).handle(input, { event: { sender: client } as never })
    const readsBefore = reads()
    await appendToSubagent(session, session.running[2]!, 5)
    touchSession(push, session.sessionId)
    await waitFor(() => reads() > readsBefore && delivered.length > 0)
    expect(refused).toHaveLength(1)
    expect(delivered).toHaveLength(1)
    expect((delivered[0]!.result as { value: unknown }).value).toEqual(wire(await handlerOf(handlers, 'claudeHome.subagents').handle(input, { event: { sender: client } as never })))
  })
})

describe('what is kept of the masked Subagents from one read of a Linked machine to the next', () => {
  afterEach(() => vi.restoreAllMocks())

  /** Reads of the Subagents of a Session by a Linked machine: each answer, the basis it was masked under, the number of texts masked. */
  function readsOf(session: LongSession, masking: HistoryMasking) {
    const handler = handlerOf(handlersOf(session, masking).handlers, 'claudeHome.subagents')
    const { client } = linkedClient(true)
    const mark = vi.spyOn(HistoryMasker.prototype, 'mark', 'get')
    const text = vi.spyOn(HistoryMasker.prototype, 'text')
    return async () => {
      mark.mockClear()
      text.mockClear()
      const answer = (await handler.handle({ projectRoot: session.projectRoot, sessionId: session.sessionId }, { event: { sender: client } as never })) as SubagentsAnswer
      expect(mark).toHaveBeenCalled()
      return { answer, basis: (mark.mock.results.at(-1)!.value as TableMark).basis, texts: text.mock.calls.length }
    }
  }
  const lastTextOf = (answer: SubagentsAnswer, agentId: string) => answer.files.find((file) => file.agentId === agentId)?.finalText

  it('is a short digest of the table and the settings, the same for each read while they are: no Subagent is masked again', async () => {
    const session = longSession()
    const masking = maskingOf()
    const id = { vendor: 'claude', id: session.sessionId } as const
    const table = masking.store.table(id)
    for (let n = 0; n < 500; n += 1) table.placeholderFor('NAME', `Made-up client ${n}`)
    masking.store.saveTable(id, table)
    const read = readsOf(session, masking)

    const first = await read()
    expect(first.texts).toBeGreaterThan(0)
    // 500 values in the table, and none of them in what each Subagent's masked copy is kept with.
    expect(first.basis).toMatch(/^[0-9a-f]{64}$/)

    const second = await read()
    expect(second.basis).toBe(first.basis)
    expect(second.texts).toBe(0)
    second.answer.files.forEach((file, n) => expect(file).toBe(first.answer.files[n]))
  })

  it('does not hold after a detector setting changed: each Subagent is masked again; after the table grew, each one that holds the new value is (worfy-polish ticket 619)', async () => {
    const session = longSession()
    const [one, two] = session.running as [string, string]
    await appendToSubagent(session, one, 21)
    await appendToSubagent(session, two, 22)
    let ownWords: string[] = []
    const masking = maskingOf(() => ({ level: 'secrets', ownWords }))
    const read = readsOf(session, masking)
    const first = await read()
    expect(lastTextOf(first.answer, one)).toBe('Working 21')

    // The Project's own word list names a word of a Subagent that did not change since.
    ownWords = ['Working 21']
    const listed = await read()
    expect(listed.basis).not.toBe(first.basis)
    expect(listed.texts).toBe(first.texts)
    expect(lastTextOf(listed.answer, one)).toBe('‹WORD_1›')
    expect(lastTextOf(listed.answer, two)).toBe('Working 22')

    // The Session's table gains a value no detector knows, as a selection masked by hand puts it there.
    const id = { vendor: 'claude', id: session.sessionId } as const
    const table = masking.store.table(id)
    table.placeholderFor('NAME', 'Working 22')
    masking.store.saveTable(id, table)
    const grown = await read()
    expect(grown.basis).not.toBe(listed.basis)
    expect(lastTextOf(grown.answer, two)).toBe('‹NAME_1›')
    expect(grown.texts).toBeGreaterThan(0)
    expect(grown.texts).toBeLessThan(first.texts / 10)
    // The own word was found in the read before, so the table has it since then too.
    const again = grown.answer.files.filter((file, n) => file !== listed.answer.files[n]).map(({ agentId }) => agentId)
    expect(again.sort()).toEqual([one, two].sort())
  })
})

describe('a Linked machine whose connection could carry an update neither as a patch nor whole', () => {
  it('is told the answer is too large, and its next update goes whole: a patch against the update it never got would make the wrong Subagents', async () => {
    const session = longSession()
    const { handlers, push, reads } = handlersOf(session)
    const input = { projectRoot: session.projectRoot, sessionId: session.sessionId }
    let tooLarge = false
    // Over LINK_MAX_PAYLOAD: the patch and the answer whole are refused; the short error of the scheduler goes.
    const { client, delivered } = linkedClient(true, (payload) => tooLarge && (payload.patch !== undefined || (payload.result as { ok: boolean } | undefined)?.ok === true))
    await handlerOf(handlers, WATCH).handle(input, { event: { sender: client } as never })

    tooLarge = true
    const readsBefore = reads()
    await appendToSubagent(session, session.running[0]!, 8)
    touchSession(push, session.sessionId)
    await waitFor(() => reads() > readsBefore && delivered.length > 0)
    expect(delivered[0]).toMatchObject({ result: { ok: false, error: 'the answer is too large to send over the link' } })

    tooLarge = false
    const [readsAfter, sentAfter] = [reads(), delivered.length]
    await appendToSubagent(session, session.running[1]!, 9)
    touchSession(push, session.sessionId)
    await waitFor(() => reads() > readsAfter && delivered.length > sentAfter)
    const next = delivered[sentAfter]!
    expect(next.since).toBeUndefined()
    expect((next.result as { value: unknown }).value).toEqual(wire(await handlerOf(handlers, 'claudeHome.subagents').handle(input, { event: { sender: client } as never })))
  })
})

/**
 * Machine A shows the Session that Machine B runs, over two real link services: B shares its Projects with A, A calls B
 * through its RemoteCalls, and what B sends A's windows is `heard`. `sent` is what B's push handed its client for A.
 */
async function linkedPair(session: LongSession, continueWithinMs?: number) {
  const { handlers, push, reads } = handlersOf(session)
  const sent: Record<string, unknown>[] = []
  const bench = new LinkBench({
    ipcModules: { './claude-home.ts': () => Promise.resolve(handlers) },
    ...(continueWithinMs === undefined ? {} : { continueWithinMs }),
    // B's client for A: what its push hands it is noted, then goes on as before.
    addClient: (client) => {
      const deliver = client.deliver?.bind(client)
      if (deliver === undefined) return
      client.deliver = (channel, payload, out) => {
        sent.push(wire(payload))
        return deliver(channel, payload, out)
      }
    },
  })
  closers.push(() => bench.close())
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  await bench.link(a, b)
  const [aId, bId] = [a.service.machine.id, b.service.machine.id]
  b.service.settings.set({ projectsAccess: true, machines: { [aId]: 'all' } })
  const calls = new RemoteCalls(a.service)
  new RemoteCalls(b.service)
  const heard: RemoteEvent[] = []
  calls.on('event', (event) => heard.push(event))
  const info = () => calls.machines().find((machine) => machine.id === bId)!
  const connect = async (): Promise<void> => {
    await a.service.connect(bId)
    await waitFor(() => info().sharing === 'yes' && b.service.announced(aId) !== undefined)
  }
  await connect()
  const input = { projectRoot: session.projectRoot, sessionId: session.sessionId }
  const call = async (channel: string): Promise<unknown> => {
    const answer = await calls.call(bId, channel, input)
    if (!answer.ok) throw new Error(answer.error)
    return answer.value
  }
  /** Cuts A's end of the connection, and waits until both sides know. */
  const cut = async (): Promise<void> => {
    a.service.connectionTo(bId)?.terminate()
    await waitFor(() => !a.service.isConnected(bId) && !b.service.isConnected(aId))
  }
  const pushed = (): Record<string, unknown>[] => heard.filter((event) => event.channel === 'claudeHome.subagentsPushed').map((event) => event.payload as Record<string, unknown>)
  return { push, reads, sent, info, connect, call, cut, pushed, input }
}

describe('a short drop of the link between the Machine with the Session and the one that shows it', () => {
  it('a patch sent while the connection was down is kept and comes over the next one; the answer made of it is the one a call reads', async () => {
    const session = longSession()
    const pair = await linkedPair(session)
    const first = (await pair.call(WATCH)) as { version: number; result: { ok: true; value: SubagentsAnswer } }
    const { epoch } = pair.info()
    await pair.cut()

    const readsBefore = pair.reads()
    await writeSecret(session, session.running[0]!, 10)
    touchSession(pair.push, session.sessionId)
    await waitFor(() => pair.reads() > readsBefore && pair.sent.length > 0)
    // B sent it as a patch to the client it keeps for A while A is away, and nothing reached A.
    expect(pair.sent[0]).toMatchObject({ since: first.version })
    expect(pair.pushed()).toEqual([])

    await pair.connect()
    await waitFor(() => pair.pushed().length > 0)
    expect(pair.info().epoch).toBe(epoch)
    const replayed = pair.pushed()
    expect(replayed).toHaveLength(1)
    expect(replayed[0]).toMatchObject({ ...pair.input, since: first.version })
    expect(JSON.stringify(replayed[0])).not.toContain(KEY)
    expect(patchedSubagents(first.result.value, replayed[0]!.patch as SubagentsPatch)).toEqual(await pair.call('claudeHome.subagents'))
  })

  it('a drop too long to go on with: the patch kept for the old subscription never comes, and the subscription made again is answered whole', async () => {
    const session = longSession()
    // Longer than the push takes to read and send after the touch (about a second), so the patch is kept before B lets go.
    const pair = await linkedPair(session, ms(2_000))
    const first = (await pair.call(WATCH)) as { version: number; result: { ok: true; value: SubagentsAnswer } }
    const { epoch } = pair.info()
    await pair.cut()

    const readsBefore = pair.reads()
    await appendToSubagent(session, session.running[0]!, 11)
    touchSession(pair.push, session.sessionId)
    await waitFor(() => pair.reads() > readsBefore && pair.sent.length > 0)
    expect(pair.sent[0]).toMatchObject({ since: first.version })
    // B lets go of the client it kept for A (dropAway), and with it the subscription.
    await waitFor(() => pair.push.size === 0)

    await pair.connect()
    await waitFor(() => pair.info().epoch !== epoch)
    expect(pair.pushed()).toEqual([])
    // A's window of the new epoch subscribes again: the answer whole, the one a call reads.
    const again = (await pair.call(WATCH)) as { version: number; result: { ok: true; value: SubagentsAnswer } }
    expect(again.version).toBeGreaterThan(first.version)
    expect(wire(again.result.value)).toEqual(await pair.call('claudeHome.subagents'))
    expect(pair.pushed().some((payload) => payload.since === first.version)).toBe(false)
  })
})

describe('two real link services: the Machine with the Session and the one that shows it', () => {
  it('a Machine whose `hello` names the subscription in `patches` gets patches; after a `hello` without them (a build before) the answer whole, and the link stays', async () => {
    const session = longSession()
    const { handlers, push, reads } = handlersOf(session)
    const bench = new LinkBench({ ipcModules: { './claude-home.ts': () => Promise.resolve(handlers) } })
    closers.push(() => bench.close())
    // A shows the Session; B runs it and shares its Projects with A.
    const a = await bench.machine('alpha')
    const b = await bench.machine('beta')
    await bench.link(a, b)
    const [aId, bId] = [a.service.machine.id, b.service.machine.id]
    b.service.settings.set({ projectsAccess: true, machines: { [aId]: 'all' } })
    const calls = new RemoteCalls(a.service)
    new RemoteCalls(b.service)
    const heard: RemoteEvent[] = []
    calls.on('event', (event) => heard.push(event))
    await a.service.connect(bId)
    await waitFor(() => calls.machines().find((machine) => machine.id === bId)?.sharing === 'yes' && b.service.announced(aId) !== undefined)
    expect(PATCHED_PUSHES).toContain(WATCH)

    const input = { projectRoot: session.projectRoot, sessionId: session.sessionId }
    const watched = await calls.call(bId, WATCH, input)
    if (!watched.ok) throw new Error(watched.error)
    const first = watched.value as { version: number; result: { ok: true; value: SubagentsAnswer } }
    const ask = async (): Promise<unknown> => {
      const answer = await calls.call(bId, 'claudeHome.subagents', input)
      if (!answer.ok) throw new Error(answer.error)
      return answer.value
    }
    /** One update after a write: the payload A's windows get. */
    const update = async (n: number): Promise<Record<string, unknown>> => {
      const [readsBefore, heardBefore] = [reads(), heard.length]
      await writeSecret(session, session.running[0]!, n)
      touchSession(push, session.sessionId)
      await waitFor(() => reads() > readsBefore && heard.some((event, at) => at >= heardBefore && event.channel === 'claudeHome.subagentsPushed'))
      return heard.slice(heardBefore).find((event) => event.channel === 'claudeHome.subagentsPushed')!.payload as Record<string, unknown>
    }

    const patchedUpdate = await update(6)
    expect(patchedUpdate).toMatchObject({ ...input, since: first.version })
    expect(JSON.stringify(patchedUpdate)).not.toContain(KEY)
    const made = patchedSubagents(first.result.value, patchedUpdate.patch as SubagentsPatch)
    expect(made).toEqual(await ask())

    // A build before ticket 248 says `hello` with no `patches`: B sends it the answer whole from then on.
    a.service.connectionTo(bId)?.send({ t: 'msg', name: helloMessage.name, payload: { id: aId, name: a.service.machine.name, protocol: LINK_PROTOCOL_VERSION, build: '0.2.0+bench', port: null } })
    await waitFor(() => b.service.announced(aId)?.platform === undefined)
    const wholeUpdate = await update(7)
    expect(wholeUpdate.since).toBeUndefined()
    expect((wholeUpdate.result as { value: unknown }).value).toEqual(await ask())
    expect(a.service.isConnected(bId)).toBe(true)
  })
})
