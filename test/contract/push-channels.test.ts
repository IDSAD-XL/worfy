// The push channels over real files (worfy-perf ticket 05): `claudeHome.watchSubagents`, `bindings.watchSignals`,
// `claudeHome.watchLive` and `checks.watch`, their events and their closes, over copies of the synthetic Claude home. The
// scheduler (src/main/push/scheduler.ts) runs on a clock the test moves; the files are read through a transcript index
// whose file system events the test tells, or loses.
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { appendFile, rename, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BindingSignalReader } from '../../src/main/claude-home/binding-signals'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import { GateReader } from '../../src/main/gate/state'
import { gateStateWatch } from '../../src/main/gate/state-watch'
import { bindingsHandlers } from '../../src/main/ipc/bindings'
import { checksHandlers } from '../../src/main/ipc/checks'
import { claudeHomeHandlers, ClaudeHomeSubscriptions, LiveProcesses, PROCESS_CHECK_MS, type SubagentsAnswer } from '../../src/main/ipc/claude-home'
import type { HandlerModule } from '../../src/main/ipc/index'
import { GAP_MS, PushScheduler, RETRY_MS, SAFETY_MS } from '../../src/main/push/scheduler'
import { CHECKS_OF_TRANSCRIPTS_MS, CHECKS_TOPIC, followTranscripts, LIVE_TOPIC, REST_SAFETY_MS, touchSession } from '../../src/main/push/transcripts'
import { NOTE_BATCH_MS, onRefreshTranscript, onTranscriptChange, refreshTranscript, SessionChanges, sessionOfPath, tellTranscriptChange, type TranscriptChange } from '../../src/main/usage/transcript-index/changes'
import { inThread } from '../../src/main/usage/transcript-index/client'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { refresh } from '../../src/main/usage/transcript-index/protocol'
import { EMPTY_AGENT_SIGNALS } from '../../src/shared/binding/resolve'
import { LINK_MAX_PAYLOAD } from '../../src/main/link/messages'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'
import { patchedSubagents, type SubagentsPatch } from '../../src/shared/ipc/claude-home'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { copyClaudeHome, projectDir } from './claude-home-fixture'

const WORKFLOW = '/Users/test/projects/workflow'
const S12 = '12121212-1212-4121-8121-121212121212'
const S12_DIR = join('projects', projectDir(WORKFLOW))
const IMPL = 'a8100000000000260'
const SUBAGENTS = { projectRoot: WORKFLOW, sessionId: S12 }

/** The scheduler's clock: the test moves it, and each due timer runs. */
class Clock {
  private at = 0
  private next = 1
  private readonly timers = new Map<number, { at: number; run: () => void }>()
  now = (): number => this.at
  setTimeout = (run: () => void, wait: number): unknown => {
    const id = this.next++
    this.timers.set(id, { at: this.at + wait, run })
    return id
  }
  clearTimeout = (id: unknown): void => void this.timers.delete(id as number)
  /** Moves the clock on, and lets the reads that start end. */
  async advance(wait: number): Promise<void> {
    const until = this.at + wait
    for (;;) {
      const due = [...this.timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
      if (due === undefined) break
      this.timers.delete(due[0])
      this.at = Math.max(this.at, due[1].at)
      due[1].run()
      await settled()
    }
    this.at = until
  }
}

/** The reads of the scheduler under way. */
const reads = new Set<Promise<void>>()
/** Lets the file reads under way end, and what they set going: real time, as files are real. */
async function settled(): Promise<void> {
  for (let quiet = 0; quiet < 3; quiet += 1) {
    if (reads.size > 0) quiet = 0
    await Promise.all(reads)
    await new Promise((done) => setTimeout(done, 1))
  }
}

async function until(done: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + ms(5_000)
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`not within 5 s: ${what}`)
    await new Promise((wait) => setTimeout(wait, 10))
  }
}

/** A client: a window by a number, a Linked machine's by a string. */
class Client extends EventEmitter {
  gone = false
  readonly sent: { channel: string; payload: Record<string, unknown> }[] = []
  /** The Subagents answer of each Session it has, as the renderer keeps it (src/renderer/push.ts); and the patches it was sent. */
  readonly subagents = new Map<string, { version: number; result: { ok: boolean; value?: unknown } }>()
  readonly patches: Record<string, unknown>[] = []
  constructor(readonly id: number | string) {
    super()
  }
  send(channel: string, payload: Record<string, unknown>): void {
    const name = channel.slice(IPC_CHANNEL_PREFIX.length)
    this.sent.push({ channel: name, payload: name === 'claudeHome.subagentsPushed' ? this.whole(payload) : payload })
  }
  /** Takes an answer of a Subagents subscription; a patch (worfy-polish ticket 216) as the answer it makes of the one before. */
  whole(payload: Record<string, unknown>): Record<string, unknown> {
    const { projectRoot, sessionId, version, since, patch } = payload as { projectRoot: string; sessionId: string; version: number; since?: number; patch?: SubagentsPatch }
    const key = `${projectRoot}\0${sessionId}`
    if (since === undefined) {
      this.subagents.set(key, payload as never)
      return payload
    }
    this.patches.push(payload)
    const before = this.subagents.get(key)
    const value = before?.version === since && before.result.ok ? patchedSubagents(before.result.value as SubagentsAnswer, patch!) : null
    const update = { version, result: value === null ? { ok: false, error: `a patch of version ${since}; the window has ${String(before?.version)}` } : { ok: true, value } }
    this.subagents.set(key, update)
    return { projectRoot, sessionId, ...update }
  }
  isDestroyed(): boolean {
    return this.gone
  }
  destroy(): void {
    this.gone = true
    this.emit('destroyed')
  }
  heard(channel: string): Record<string, unknown>[] {
    return this.sent.filter((each) => each.channel === channel).map((each) => each.payload)
  }
}

async function call<T>(handlers: HandlerModule, channel: string, client: Client, input: unknown): Promise<T> {
  const handler = handlers.find((each) => each.channel.name === channel)
  if (handler === undefined) throw new Error(`no handler of ${channel}`)
  const answer = (await handler.handle(input, { event: { sender: client } as never })) as T
  if (channel === 'claudeHome.watchSubagents') client.whole({ ...(input as object), ...(answer as object) })
  return answer
}

interface Opened {
  version: number
  result: { ok: true; value: { found: boolean; files: { agentId: string; finalText: string | null }[]; live: { sessionId: string }[] } } | { ok: false; error: string }
}

const line = (text: string): string => `${JSON.stringify({ type: 'assistant', isSidechain: true, agentId: IMPL, timestamp: '2026-09-12T11:00:00.000Z', message: { model: 'claude-sonnet-5', content: [{ type: 'text', text }], stop_reason: 'end_turn' } })}\n`

let base: string
let clock: Clock
let push: PushScheduler
let closers: (() => void)[]

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-push-')))
  clock = new Clock()
  push = new PushScheduler(clock)
  const own = push as unknown as { read: (...args: unknown[]) => Promise<void> }
  const read = own.read.bind(push)
  own.read = (...args) => {
    const under = read(...args)
    reads.add(under)
    void under.then(() => reads.delete(under))
    return under
  }
  closers = [() => push.dispose(), () => onRefreshTranscript(() => undefined)]
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  for (const close of closers) close()
  vi.restoreAllMocks()
  removeTestTree(base)
})

/** The handlers over a Claude home at `home`, and how the test tells of a change of a path. */
function app(home: string) {
  let tell: (path: string | null) => void = () => undefined
  const changes = new SessionChanges(home, tellTranscriptChange)
  const index = new TranscriptIndex({
    home,
    watch: changes.over((_root, changed) => {
      tell = changed
      return { close: () => undefined }
    }),
  })
  onRefreshTranscript((path) => refresh(index, path))
  closers.push(followTranscripts(push))
  const registry = new ClaudeHomeRegistry({ home, listWorktrees: async (root) => [root], isAlive: async () => true })
  const port = inThread(index)
  const projects = () => [{ path: WORKFLOW }]
  const claudeHome = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), new SubagentReader({ index: port, processState: async () => 'unknown' }), projects, undefined, undefined, undefined, undefined, push)
  const bindings = bindingsHandlers(
    () => ({ get: () => ({ projectId: 'p', bindings: [] }), onChange: () => () => undefined }) as never,
    () => registry,
    new BindingSignalReader({ index: port }),
    projects,
    () => [],
    push,
  )
  const implementer = join(home, S12_DIR, S12, 'subagents', 'workflows', 'wf_0a1b2c3d-4e5', `agent-${IMPL}.jsonl`)
  return { claudeHome, bindings, implementer, tell: (path: string | null) => tell(path) }
}

/** The answer of Subagent IMPL in a push or a first answer. */
const answerOf = (update: { result: unknown } | undefined): string | null | undefined => {
  const result = update?.result as Opened['result'] | undefined
  return result?.ok ? result.value.files.find((file) => file.agentId === IMPL)?.finalText : undefined
}

/** Once the index told of the change (its note is batched), moves the clock by `wait`. */
async function toldThen(tell: () => void, wait: number): Promise<void> {
  const told: TranscriptChange[] = []
  closers.push(onTranscriptChange((change) => told.push(change)))
  tell()
  await until(() => told.length > 0, 'the note of a change')
  await clock.advance(wait)
}

describe('the Subagents and Binding signals of a Session', () => {
  it("shows a change of a Subagent's file within a second, in every window and Linked machine subscribed, and nothing with no change", async () => {
    const home = await copyClaudeHome(join(base, 'claude'))
    const { claudeHome, bindings, implementer, tell } = app(home)
    const window = new Client(1)
    const other = new Client(2)
    const linked = new Client('link:mac/1')
    const first: Opened = await call(claudeHome, 'claudeHome.watchSubagents', window, SUBAGENTS)
    expect(first.result).toMatchObject({ ok: true, value: { found: true } })
    expect(await call<unknown>(claudeHome, 'claudeHome.watchSubagents', other, SUBAGENTS)).toEqual(first)
    // The fixture's Project is no folder of this machine: a Linked machine is refused, as its calls are, and the windows go on.
    expect((await call<Opened>(claudeHome, 'claudeHome.watchSubagents', linked, SUBAGENTS)).result).toMatchObject({ ok: false, error: expect.stringContaining('neither the root of a Project') })
    await call(bindings, 'bindings.watchSignals', window, SUBAGENTS)
    await clock.advance(5_000)

    await appendFile(implementer, line('Synthetic late answer.'))
    await toldThen(() => tell(implementer), 1_000)
    for (const client of [window, other]) {
      const pushed = client.heard('claudeHome.subagentsPushed')
      expect(pushed).toHaveLength(1)
      expect(pushed[0]).toMatchObject({ projectRoot: WORKFLOW, sessionId: S12 })
      expect(answerOf(pushed[0] as never)).toBe('Synthetic late answer.')
      expect(pushed[0]!.version).toBeGreaterThan(first.version)
      // A window that has the answer before is sent what changed since (worfy-polish ticket 216).
      expect(client.patches).toEqual([expect.objectContaining({ since: first.version, version: pushed[0]!.version })])
    }
    // Its line binds nothing: the signals are the same, and are not sent.
    expect(window.heard('bindings.signalsPushed')).toEqual([])

    // Told again with nothing new in the file: nothing is sent.
    await toldThen(() => tell(implementer), 5_000)
    expect(window.heard('claudeHome.subagentsPushed')).toHaveLength(1)

    // One window goes: the other still gets the next change.
    window.destroy()
    expect(await call(claudeHome, 'claudeHome.unwatchSubagents', window, SUBAGENTS)).toEqual({ closed: false })
    await appendFile(implementer, line('Another answer.'))
    await toldThen(() => tell(implementer), 1_000)
    expect(window.heard('claudeHome.subagentsPushed')).toHaveLength(1)
    expect(answerOf(other.heard('claudeHome.subagentsPushed').at(-1) as never)).toBe('Another answer.')
    expect(await call(claudeHome, 'claudeHome.unwatchSubagents', other, SUBAGENTS)).toEqual({ closed: true })
  })

  it('shows a change whose event was lost at the safety tick, which looks at the files anew', async () => {
    const home = await copyClaudeHome(join(base, 'claude'))
    const { claudeHome, implementer } = app(home)
    const window = new Client(1)
    const now = new Date()
    await utimes(join(home, S12_DIR, `${S12}.jsonl`), now, now)
    await call(claudeHome, 'claudeHome.watchSubagents', window, SUBAGENTS)
    await appendFile(implementer, line('Nobody told of this.'))
    // Another event of the Session has it read again, and the index still answers by the events it had.
    touchSession(push, S12)
    await clock.advance(SAFETY_MS - 1)
    expect(window.heard('claudeHome.subagentsPushed')).toEqual([])
    await clock.advance(1)
    expect(window.heard('claudeHome.subagentsPushed').map((each) => answerOf(each as never))).toEqual(['Nobody told of this.'])
  })

  it('looks for a lost event of a Session at rest less often', async () => {
    const home = await copyClaudeHome(join(base, 'claude'))
    const { claudeHome, bindings, implementer } = app(home)
    const before = new Date(Date.now() - 60 * 60_000)
    await utimes(join(home, S12_DIR, `${S12}.jsonl`), before, before)
    const window = new Client(1)
    await call(claudeHome, 'claudeHome.watchSubagents', window, SUBAGENTS)
    await call(bindings, 'bindings.watchSignals', window, SUBAGENTS)
    const fresh = vi.spyOn(TranscriptIndex.prototype, 'forget')
    await appendFile(implementer, line('Nobody told of this.'))
    await clock.advance(REST_SAFETY_MS - 1)
    expect(fresh).not.toHaveBeenCalled()
    await clock.advance(1)
    expect(fresh).toHaveBeenCalledTimes(2)
    expect(window.heard('claudeHome.subagentsPushed').map((each) => answerOf(each as never))).toEqual(['Nobody told of this.'])
  })

  it('finds the Claude home that was not there when a window subscribed', async () => {
    const home = join(base, 'claude')
    const { claudeHome, bindings } = app(home)
    const window = new Client(1)
    expect((await call<Opened>(claudeHome, 'claudeHome.watchSubagents', window, SUBAGENTS)).result).toMatchObject({ ok: true, value: { found: false } })
    expect((await call<Opened>(bindings, 'bindings.watchSignals', window, SUBAGENTS)).result).toMatchObject({ ok: true, value: { found: false } })
    expect((await call<Opened>(claudeHome, 'claudeHome.watchLive', window, { projectRoot: WORKFLOW })).result).toEqual({ ok: true, value: { live: [] } })
    await copyClaudeHome(join(base, 'made'))
    await rename(join(base, 'made'), home)
    await clock.advance(SAFETY_MS)
    expect(window.heard('claudeHome.subagentsPushed').at(-1)?.result).toMatchObject({ ok: true, value: { found: true } })
    expect(window.heard('bindings.signalsPushed').at(-1)?.result).toMatchObject({ ok: true, value: { found: true } })
  })

  it('reads again when the index stopped, and goes on when a read failed with it', async () => {
    const home = await copyClaudeHome(join(base, 'claude'))
    const { claudeHome, implementer } = app(home)
    const window = new Client(1)
    const read = vi.spyOn(SubagentReader.prototype, 'session')
    await call(claudeHome, 'claudeHome.watchSubagents', window, SUBAGENTS)
    await clock.advance(6_000)
    // What app-index.ts tells when its worker exits, and what the questions the worker had fail with (client.ts).
    read.mockRejectedValueOnce(new Error('The transcript index stopped (exit code 1)'))
    await appendFile(implementer, line('After the stop.'))
    tellTranscriptChange({ sessions: null, at: Date.now() })
    await clock.advance(1_000)
    expect(window.heard('claudeHome.subagentsPushed').map((each) => each.result)).toEqual([{ ok: false, error: 'The transcript index stopped (exit code 1)' }])
    // The worker that starts again looks at every file anew.
    refreshTranscript(join(home, S12_DIR, `${S12}.jsonl`))
    await clock.advance(RETRY_MS + GAP_MS)
    expect(answerOf(window.heard('claudeHome.subagentsPushed').at(-1) as never)).toBe('After the stop.')
  })

  it('looks for the transcript of a Session that has none less often after a few searches, and at once when its first event comes', async () => {
    const home = await copyClaudeHome(join(base, 'claude'))
    const { claudeHome, bindings } = app(home)
    const window = new Client(1)
    const early = { projectRoot: WORKFLOW, sessionId: '99999999-0000-4000-8000-000000000001' }
    const search = vi.spyOn(ClaudeHomeRegistry.prototype, 'transcriptPath')
    for (const [handlers, channel] of [[claudeHome, 'claudeHome.watchSubagents'], [bindings, 'bindings.watchSignals']] as const) {
      search.mockClear()
      await call(handlers, channel, window, early)
      await clock.advance(3 * SAFETY_MS)
      expect(search).toHaveBeenCalledTimes(4)
      await clock.advance(REST_SAFETY_MS - 1)
      expect(search).toHaveBeenCalledTimes(4)
      await clock.advance(1)
      expect(search).toHaveBeenCalledTimes(5)
      await call(handlers, channel.replace('watch', 'unwatch'), window, early)
    }
    await call(claudeHome, 'claudeHome.watchSubagents', window, early)
    await clock.advance(4 * SAFETY_MS)
    writeFileSync(join(home, S12_DIR, `${early.sessionId}.jsonl`), '')
    touchSession(push, early.sessionId)
    await clock.advance(1_000)
    expect(window.heard('claudeHome.subagentsPushed').at(-1)?.result).toMatchObject({ ok: true, value: { found: true } })
  })

  it('reads the tree and the signals of a Session of another Vendor for no safety tick', async () => {
    const registry = { transcriptPath: async () => null, worktrees: async () => [] } as unknown as ClaudeHomeRegistry
    let status: 'running' | 'done' = 'done'
    const tree = vi.fn(async () => [{ id: 't', status, children: [] }])
    const claudeHome = claudeHomeHandlers(registry, undefined, undefined, () => [], undefined, undefined, undefined, { tree } as never, push)
    const session = vi.fn(async () => EMPTY_AGENT_SIGNALS)
    const bindings = bindingsHandlers(() => ({}) as never, () => registry, undefined, () => [], () => [{ session }], push)
    const window = new Client(1)
    await call(claudeHome, 'claudeHome.watchSubagents', window, SUBAGENTS)
    await call(bindings, 'bindings.watchSignals', window, SUBAGENTS)
    await clock.advance(10 * SAFETY_MS)
    expect(tree).toHaveBeenCalledTimes(1)
    expect(session).toHaveBeenCalledTimes(1)
    // A window that asks again (the Project's history changed) has it read; while a Subagent runs, every 5 s.
    status = 'running'
    await call(claudeHome, 'claudeHome.watchSubagents', window, SUBAGENTS)
    await clock.advance(1_000)
    expect(tree).toHaveBeenCalledTimes(2)
    await clock.advance(10_000)
    expect(tree).toHaveBeenCalledTimes(4)
    status = 'done'
    await clock.advance(10 * SAFETY_MS)
    expect(tree).toHaveBeenCalledTimes(5)
  })
})

describe('a Linked machine', () => {
  /** The four subscriptions over a Project shared with Linked machines and one that is local to this Machine. */
  function shared() {
    const project = join(base, 'project')
    const local = join(base, 'local')
    const outside = join(base, 'outside')
    for (const folder of [project, local, outside]) mkdirSync(folder)
    let list: { path: string; localOnly?: boolean }[] = [{ path: project }, { path: local, localOnly: true }]
    const projects = () => list
    const registry = { worktrees: async () => [], transcriptPath: async () => null, live: async () => [] } as unknown as ClaudeHomeRegistry
    const checks = checksHandlers(
      { gate: { read: async () => [] } as unknown as GateReader, prs: { read: async () => ({ pulls: [], gh: { available: true, error: null, intervalMs: 60_000 } }) } as never, worktrees: async () => [], insideTemp: () => false },
      projects,
      { layout: async () => ({ mode: 'full', repos: [] }) as never, model: async () => null },
      push,
    )
    const modules = [
      ...claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), undefined, projects, undefined, undefined, undefined, undefined, push),
      ...bindingsHandlers(() => ({}) as never, () => registry, undefined, projects, () => [], push),
      ...checks,
    ]
    return { project, local, outside, registry, modules, share: (path: string | null) => void (list = path === null ? [] : [{ path }]) }
  }
  const CHANNELS = [
    { watch: 'claudeHome.watchLive', pushed: 'claudeHome.livePushed', topic: LIVE_TOPIC, input: (root: string) => ({ projectRoot: root }) },
    { watch: 'claudeHome.watchSubagents', pushed: 'claudeHome.subagentsPushed', topic: 'session:s-1', input: (root: string) => ({ projectRoot: root, sessionId: 's-1' }) },
    { watch: 'bindings.watchSignals', pushed: 'bindings.signalsPushed', topic: 'session:s-1', input: (root: string) => ({ projectRoot: root, sessionId: 's-1' }) },
    { watch: 'checks.watch', pushed: 'checks.pushed', topic: CHECKS_TOPIC, input: (root: string) => ({ root, branches: [] }) },
  ]
  const REFUSED = { ok: false, error: expect.stringContaining('outside the Projects of this Machine') as string }

  it.each(CHANNELS)('$watch is refused a folder outside the Projects shared with it, which a window of this Machine is not', async ({ watch, pushed, topic, input }) => {
    const { project, local, outside, modules } = shared()
    const linked = new Client('link:mac/1')
    const window = new Client(1)
    expect((await call<Opened>(modules, watch, linked, input(project))).result).toMatchObject({ ok: true })
    for (const folder of [local, outside]) expect((await call<Opened>(modules, watch, linked, input(folder))).result).toEqual(REFUSED)
    // The answer a window has is not the Linked machine's: the second one asks under a key of its own.
    expect((await call<Opened>(modules, watch, window, input(local))).result).toMatchObject({ ok: true })
    expect((await call<Opened>(modules, watch, linked, input(local))).result).toEqual(REFUSED)
    push.touch(topic)
    await clock.advance(5_000)
    expect(linked.heard(pushed)).toEqual([])
  })

  it.each(CHANNELS)('$watch: a Project taken off the list is refused to the next client and to the one subscribed', async ({ watch, pushed, topic, input }) => {
    const { project, modules, share } = shared()
    const first = new Client('link:mac/1')
    const late = new Client('link:pc/2')
    expect((await call<Opened>(modules, watch, first, input(project))).result).toMatchObject({ ok: true })
    share(null)
    expect((await call<Opened>(modules, watch, late, input(project))).result).toEqual(REFUSED)
    expect(first.heard(pushed).map((each) => each.result)).toEqual([REFUSED])
    // Shared again, and taken off again: an update is read under the check, whoever is subscribed.
    share(project)
    await clock.advance(SAFETY_MS)
    expect(late.heard(pushed).at(-1)?.result).toMatchObject({ ok: true })
    share(null)
    push.touch(topic)
    await clock.advance(1_500)
    expect(late.heard(pushed).at(-1)?.result).toEqual(REFUSED)
  })

  it.each(CHANNELS)('$watch: once access is off, nothing is sent and nothing is kept', async ({ watch, pushed, topic, input }) => {
    const { project, modules, share } = shared()
    const linked = new Client('link:mac/1')
    await call(modules, watch, linked, input(project))
    // What LinkPeer.setAccess('off') does with its client (src/main/link/ipc-adapter.ts).
    linked.destroy()
    share(null)
    push.touch(topic)
    await clock.advance(5_000)
    expect(linked.heard(pushed)).toEqual([])
    expect(push.size).toBe(0)
    expect((await call<Opened>(modules, watch, new Client('link:mac/2'), input(project))).result).toEqual(REFUSED)
  })

  it('is pushed a tree that fits its connection, cut as the plain answer is; a window is pushed the whole', async () => {
    const { project, registry, modules } = shared()
    // As long as a text may be, so many that they do not fit.
    const text = `\n${'x'.repeat(3_990)}`
    let answers = 1
    vi.spyOn(SubagentReader.prototype, 'session').mockImplementation(async () => ({ signals: [], files: Array.from({ length: 5_000 }, (_, i) => ({ agentId: `a-${i}`, meta: null, transcript: true, firstAt: 1, lastAt: 2, model: 'claude', finalText: `${answers}${text}`, ended: true, signals: [], workflow: null })) }))
    vi.spyOn(registry, 'transcriptPath').mockResolvedValue(join(project, 's-1.jsonl'))
    const linked = new Client('link:mac/1')
    const window = new Client(1)
    const input = { projectRoot: project, sessionId: 's-1' }
    for (const client of [linked, window]) await call(modules, 'claudeHome.watchSubagents', client, input)
    answers = 2
    touchSession(push, 's-1')
    await clock.advance(1_000)
    const sizes = [linked, window].map((client) => Buffer.byteLength(JSON.stringify(client.heard('claudeHome.subagentsPushed').at(-1))))
    expect(sizes[0]).toBeLessThan(LINK_MAX_PAYLOAD)
    expect(linked.heard('claudeHome.subagentsPushed').at(-1)?.result).toMatchObject({ value: { truncated: true } })
    // A Linked machine is sent each answer whole, as its connection checks it; a window, what changed (worfy-polish ticket 216).
    expect(linked.patches).toEqual([])
    expect(window.patches).toHaveLength(1)
    expect(sizes[1]).toBeGreaterThan(LINK_MAX_PAYLOAD)
  })
})

describe('the live Sessions', () => {
  it('a subscription closed while its first read runs leaves no timer, and one closed after it none either', async () => {
    const running = vi.spyOn(global, 'setInterval')
    const stopped = vi.spyOn(global, 'clearInterval')
    let answer: ((live: unknown[]) => void) | undefined
    const registry = { live: () => new Promise((done) => (answer = done)) } as unknown as ClaudeHomeRegistry
    const handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), undefined, () => [], undefined, undefined, undefined, undefined, push)
    const window = new Client(1)
    const timers = () => running.mock.calls.filter(([, wait]) => wait === PROCESS_CHECK_MS).length
    const opening = call(handlers, 'claudeHome.watchLive', window, { projectRoot: WORKFLOW })
    await call(handlers, 'claudeHome.unwatchLive', window, { projectRoot: WORKFLOW })
    await until(() => answer !== undefined, 'the read of the live Sessions')
    answer!([])
    await opening
    expect(timers()).toBe(0)
    // Open, it has the timer; closed, it has none.
    answer = undefined
    const second = call(handlers, 'claudeHome.watchLive', window, { projectRoot: WORKFLOW })
    await until(() => answer !== undefined, 'the read of the live Sessions')
    answer!([])
    await second
    expect(timers()).toBe(1)
    const own = running.mock.results.at(-1)?.value as NodeJS.Timeout
    expect(stopped).not.toHaveBeenCalledWith(own)
    await call(handlers, 'claudeHome.unwatchLive', window, { projectRoot: WORKFLOW })
    expect(stopped).toHaveBeenCalledWith(own)
  })

  it('a client gone before its subscription leaves no timer', async () => {
    const running = vi.spyOn(global, 'setInterval')
    const stopped = vi.spyOn(global, 'clearInterval')
    const registry = { live: async () => [] } as unknown as ClaudeHomeRegistry
    const handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), undefined, () => [], undefined, undefined, undefined, undefined, push)
    const gone = new Client(1)
    gone.destroy()
    for (let i = 0; i < 5; i++) await call(handlers, 'claudeHome.watchLive', gone, { projectRoot: WORKFLOW })
    const timers = running.mock.results.filter((_, i) => running.mock.calls[i]![1] === PROCESS_CHECK_MS).map((each) => each.value as NodeJS.Timeout)
    for (const timer of timers) expect(stopped).toHaveBeenCalledWith(timer)
  })

  const write = (home: string, pid: number, sessionId: string): void =>
    writeFileSync(join(home, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: WORKFLOW, status: 'idle', startedAt: 1 }))

  it('are sent when the registry changes, and a Session that started or ended has its Subagents read again', async () => {
    const home = join(base, 'claude')
    mkdirSync(join(home, 'sessions'), { recursive: true })
    const { claudeHome } = app(home)
    const window = new Client(1)
    const touched = vi.spyOn(push, 'touch')
    await call(claudeHome, 'claudeHome.watchLive', window, { projectRoot: WORKFLOW })
    await clock.advance(5_000)
    write(home, process.pid, S12)
    push.touch(LIVE_TOPIC, { lagMs: 400 })
    touched.mockClear()
    await clock.advance(600)
    expect(window.heard('claudeHome.livePushed')).toMatchObject([{ projectRoot: WORKFLOW, result: { ok: true, value: { live: [{ sessionId: S12 }] } } }])
    expect(touched.mock.calls.map(([topic]) => topic)).toEqual([`session:${S12}`])
    rmSync(join(home, 'sessions', `${process.pid}.json`))
    touched.mockClear()
    await clock.advance(SAFETY_MS)
    expect(window.heard('claudeHome.livePushed').at(-1)).toMatchObject({ result: { ok: true, value: { live: [] } } })
    expect(touched.mock.calls.map(([topic]) => topic)).toEqual([`session:${S12}`])
    await call(claudeHome, 'claudeHome.unwatchLive', window, { projectRoot: WORKFLOW })
  })

  it('are read again when a process is gone, which changes no file; nothing is looked for once nobody is subscribed', () => {
    vi.useFakeTimers()
    try {
      const touch = vi.fn()
      const gone = new Set<number>()
      const processes = new LiveProcesses({ touch } as unknown as PushScheduler, (pid) => gone.has(pid))
      const key = {}
      const live = [1, 2].map((pid) => ({ pid, sessionId: `s-${pid}`, cwd: WORKFLOW, status: 'idle' as const }))
      processes.note(key, live)
      expect(touch).not.toHaveBeenCalled()
      vi.advanceTimersByTime(PROCESS_CHECK_MS)
      expect(touch).not.toHaveBeenCalled()
      gone.add(2)
      vi.advanceTimersByTime(PROCESS_CHECK_MS)
      expect(touch.mock.calls.map(([topic]) => topic as string)).toEqual(['session:s-2', LIVE_TOPIC])
      // Once: until the next answer names it again.
      vi.advanceTimersByTime(PROCESS_CHECK_MS * 3)
      expect(touch).toHaveBeenCalledTimes(2)
      processes.forget(key)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the checks of a repository', () => {
  const pulls = { pulls: [], gh: { available: true, error: null, intervalMs: 60_000 } }

  it('are sent within a second of a change of the Gate, and at most every 10 s for transcripts', async () => {
    const project = join(base, 'project')
    const gate = join(base, 'gate')
    mkdirSync(project)
    mkdirSync(join(gate, 'state'), { recursive: true })
    let outcome: 'green' | 'red' = 'green'
    const read = vi.fn(async () => [{ path: project, branch: null, gate: { outcome, source: 'marker', at: null } }])
    const prs = vi.fn(async () => pulls)
    const watcher = gateStateWatch(
      () => gate,
      () => push.touch(CHECKS_TOPIC),
    )
    closers.push(watcher.close, followTranscripts(push))
    const handlers = checksHandlers(
      { gate: { read } as unknown as GateReader, prs: { read: prs } as never, worktrees: async () => [{ path: project, branch: null }] as never, insideTemp: () => false, watch: watcher.ensure },
      () => [{ path: project }],
      { layout: async () => ({ mode: 'full', repos: [] }) as never, model: async () => null },
      push,
    )
    const window = new Client(1)
    const input = { root: project, branches: [] }
    expect((await call<Opened>(handlers, 'checks.watch', window, input)).result).toMatchObject({ ok: true })
    await clock.advance(10_000)
    const touched = vi.spyOn(push, 'touch')
    outcome = 'red'
    // A watch that just started may tell of nothing on macOS: the marker is written until it does.
    let written = 0
    await until(() => {
      writeFileSync(join(gate, 'state', `marker-${written++}`), '')
      return touched.mock.calls.length > 0
    }, 'the event of the Gate')
    watcher.close()
    await clock.advance(1_000)
    expect(window.heard('checks.pushed')).toMatchObject([{ root: project, branches: [], result: { ok: true, value: { worktrees: [{ gate: { outcome: 'red' } }] } } }])

    // A transcript that changes all the time: git and gh are asked no more often than the windows asked before.
    const reads = read.mock.calls.length
    for (let i = 0; i < 20; i++) {
      tellTranscriptChange({ sessions: [S12], at: Date.now() })
      await clock.advance(500)
    }
    expect(read.mock.calls.length - reads).toBeLessThanOrEqual(10_000 / CHECKS_OF_TRANSCRIPTS_MS)
    await call(handlers, 'checks.unwatch', window, input)
    const closed = prs.mock.calls.length
    await clock.advance(10 * SAFETY_MS)
    expect(prs.mock.calls.length).toBe(closed)
  })

  it('run neither git nor gh without a subscription', async () => {
    const worktrees = vi.fn(async () => [])
    checksHandlers({ gate: {} as GateReader, prs: {} as never, worktrees }, () => [], { layout: async () => ({}) as never, model: async () => null }, push)
    push.touch(CHECKS_TOPIC)
    await clock.advance(10 * SAFETY_MS)
    expect(worktrees).not.toHaveBeenCalled()
  })
})

describe('what the index tells of a change', () => {
  it('tells of any Session when a path came beside one, and of those that come after only', async () => {
    const told: TranscriptChange[] = []
    let changed: (path: string | null) => void = () => undefined
    const watch = new SessionChanges(base, (change) => told.push(change)).over((_root, onChange) => {
      changed = onChange
      return { close: () => undefined }
    })
    watch(join(base, 'projects'), () => undefined, () => undefined)
    const path = (session: string): string => join(base, 'projects', '-work-shop', `${session}.jsonl`)
    changed(path('s-1'))
    changed(null)
    await until(() => told.length === 1, 'a note of any')
    expect(told[0]!.sessions).toBeNull()
    changed(path('s-2'))
    await until(() => told.length === 2, 'a note')
    expect(told[1]!.sessions).toEqual(['s-2'])
    // A path of no Session is told of to nobody.
    changed(join(base, 'projects', '-work-shop'))
    await new Promise((done) => setTimeout(done, NOTE_BATCH_MS * 3))
    expect(told).toHaveLength(2)
  })

  it('names the Session of a path: its transcript, or anything in its folder, with either separator', () => {
    const projects = join(base, 'projects')
    expect(sessionOfPath(projects, join(projects, '-work-shop', `${S12}.jsonl`))).toBe(S12)
    expect(sessionOfPath(projects, join(projects, '-work-shop', S12))).toBe(S12)
    expect(sessionOfPath(projects, join(projects, '-work-shop', S12, 'subagents', 'agent-a.jsonl'))).toBe(S12)
    expect(sessionOfPath(projects, join(projects, '-work-shop'))).toBeNull()
    expect(sessionOfPath(projects, projects)).toBeNull()
    expect(sessionOfPath(projects, join(projects, '-work-shop', '.DS_Store'))).toBeNull()
  })

  it('collects the Sessions, and tells of any when the watch fails or names no path', async () => {
    const told: TranscriptChange[] = []
    let changed: (path: string | null) => void = () => undefined
    let failed: (error: Error) => void = () => undefined
    const calls: (string | null)[] = []
    const watch = new SessionChanges(base, (change) => told.push(change)).over((_root, onChange, onFail) => {
      changed = onChange
      failed = onFail
      return { close: () => undefined }
    })
    const failing = vi.fn()
    watch(join(base, 'projects'), (path) => calls.push(path), failing)
    const path = (session: string): string => join(base, 'projects', '-work-shop', `${session}.jsonl`)
    const from = Date.now()
    for (const session of ['s-1', 's-2', 's-1']) changed(path(session))
    await until(() => told.length === 1, 'a note')
    expect(told[0]!.sessions).toEqual(['s-1', 's-2'])
    expect(told[0]!.at).toBeGreaterThanOrEqual(from)
    changed(null)
    await until(() => told.length === 2, 'a note of any')
    expect(told[1]!.sessions).toBeNull()
    failed(new Error('EPERM'))
    await until(() => told.length === 3, 'a note of the failure')
    expect(told[2]!.sessions).toBeNull()
    expect(calls).toEqual([path('s-1'), path('s-2'), path('s-1'), null])
    expect(failing).toHaveBeenCalledOnce()
  })
})
