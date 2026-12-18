// What one update of `claudeHome.watchSubagents` costs the main thread after one Subagent file changed (worfy-polish
// ticket 247), on a generated long Session (test/contract/perf/long-session.ts) of 100 and of 300 Subagents, with the
// transcript index in its worker as the app runs it. Measured with async_hooks, as the main-thread watchdog sees blocks
// (src/main/perf/watchdog.ts): the sum and the longest callback from the touch to the send, for a window of this Machine
// and for a Linked machine, and each step apart on the same data. A window's re-subscription (the renderer's refresh,
// answered whole through the IPC wrapper) is measured too.
//
// It runs on demand only — it takes about ten seconds and its numbers depend on the machine:
//
//   WORFY_MEASURE_SUBAGENTS=1 node scripts/vitest-electron.mjs test/contract/subagents-update-cost.test.ts
//
// The numbers go to test-results/subagents-update-cost.txt (WORFY_MEASURE_OUT names another file). The run is red when an
// update's longest block, for a window or a Linked machine, is 50 ms or more (the ticket's bound). A Linked machine is
// measured twice (worfy-polish ticket 248): as a build before that ticket, sent each answer whole, and as one that takes
// patches, whose longest block must stay under 10 ms and grow by 2 ms at most from 100 to 300 Subagents (by the median of
// the updates). Nothing here is real data; the Session is written into the test's own temporary folder and only read.
import { createHook } from 'node:async_hooks'
import { EventEmitter } from 'node:events'
import { appendFileSync, mkdirSync } from 'node:fs'
import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { deserialize, serialize } from 'node:v8'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { HistoryMasking } from '../../src/main/agent/session/masking'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import { ClaudeHomeSubscriptions, claudeHomeHandlers, fitSubagentsAnswer, SUBAGENTS_LINK_BYTES, type SubagentsAnswer } from '../../src/main/ipc/claude-home'
import { PushScheduler } from '../../src/main/push/scheduler'
import { touchSession } from '../../src/main/push/transcripts'
import type { AgentIndexPort, VersionedTree } from '../../src/main/usage/transcript-index/agents'
import { WorkerIndex } from '../../src/main/usage/transcript-index/client'
import { claudeHomeSubagentsPushed, claudeHomeWatchSubagents, patchedSubagents, subagentsPatchOf, type SubagentsPatch } from '../../src/shared/ipc/claude-home'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { removeTestTree } from '../remove'
import { ms as scaled } from '../time-scale'
import { bundleIndexWorker, UNWATCHED_INDEX_WORKER } from './index-worker-bundle'
import { appendToSubagent, writeLongSession } from './perf/long-session'

const MEASURES = process.env.WORFY_MEASURE_SUBAGENTS === '1'
const OUT = process.env.WORFY_MEASURE_OUT ?? join('test-results', 'subagents-update-cost.txt')
/** The ticket's bound for one update of the main thread. */
const BOUND_MS = 50
/** Worfy-polish ticket 248's bounds for a Linked machine that takes patches: the longest block, and its growth from 100 to 300 Subagents. */
const PATCHES_BOUND_MS = 10
const PATCHES_GROWTH_MS = 2
const UPDATES = 5
/** The median longest block of an update of a Linked machine that takes patches, by the number of Subagents. */
const linkedLongest = new Map<number, number>()

let base: string
let workerFile: string
beforeAll(async () => {
  if (!MEASURES) return
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-subagents-cost-')))
  workerFile = (await bundleIndexWorker(base, UNWATCHED_INDEX_WORKER)).file
})
afterAll(() => {
  if (MEASURES) removeTestTree(base)
})

/** Sums the callbacks of this thread while it is on: the total and the longest one, as the watchdog counts blocks. */
function meter() {
  let depth = 0
  let started = 0
  let on = false
  const state = { total: 0, longest: 0 }
  const hook = createHook({
    before() {
      if (depth++ === 0) started = performance.now()
    },
    after() {
      if (--depth === 0 && on) {
        const took = performance.now() - started
        state.total += took
        state.longest = Math.max(state.longest, took)
      }
    },
  })
  hook.enable()
  return {
    start() {
      state.total = 0
      state.longest = 0
      on = true
    },
    stop: () => {
      on = false
      return { ...state }
    },
    disable: () => hook.disable(),
  }
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
/** The median time of `run`, ms. */
function timed(run: () => unknown, times = 5): number {
  const took: number[] = []
  for (let n = 0; n < times; n++) {
    const at = performance.now()
    run()
    took.push(performance.now() - at)
  }
  return median(took)
}
const ms = (value: number): string => value.toFixed(1)

/** A Masking of the Project at level `secrets`, its tables in memory. */
function maskingOf(): HistoryMasking {
  const tables = new Map<string, PlaceholderTable>()
  return {
    settings: () => ({ level: 'secrets' }),
    store: {
      table: ({ vendor, id }) => PlaceholderTable.restore((tables.get(`${vendor}:${id}`) ?? new PlaceholderTable()).snapshot()),
      saveTable: ({ vendor, id }, table) => void tables.set(`${vendor}:${id}`, PlaceholderTable.restore(table.snapshot())),
    },
  }
}

/** Waits until `done` holds, polling every 5 ms, at most 20 s times the multiplier of the run (test/time-scale.ts). */
async function until(done: () => boolean): Promise<void> {
  for (let waited = 0; !done() && waited < scaled(20_000); waited += 5) await delay(5)
}

describe.skipIf(!MEASURES).each([100, 300])('one update of the Subagents of a Session of %i Subagents (WORFY_MEASURE_SUBAGENTS=1 only)', (agents) => {
  it('holds the main thread under 50 ms for a window and for a Linked machine', { timeout: scaled(600_000) }, async () => {
    const session = writeLongSession(join(base, `s${agents}`), { seed: 247 + agents, agents, running: 3, bulkBytes: 256 * 1024 })
    const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { home: session.claudeHome } }))
    const replies: VersionedTree[] = []
    const port: AgentIndexPort = {
      ...index.port,
      subagents: async (path, known) => {
        const reply = await index.port.subagents(path, known)
        replies.push(reply)
        return reply
      },
    }
    const reader = new SubagentReader({ index: port, processState: async () => 'alive' })
    let reads = 0
    const read = reader.session.bind(reader)
    reader.session = async (path) => {
      const answer = await read(path)
      reads += 1
      return answer
    }
    const registry = new ClaudeHomeRegistry({ home: session.claudeHome, listWorktrees: async (root) => [root], isAlive: async () => true })
    const input = { projectRoot: session.projectRoot, sessionId: session.sessionId }
    const m = meter()
    const rows: string[] = []
    const longest: { window: number[]; linked: number[]; patches: number[] } = { window: [], linked: [], patches: [] }
    try {
      // A window of this Machine: sent a patch, serialized as Electron's IPC serializes it in main.
      const push = new PushScheduler()
      const handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), reader, () => [{ path: session.projectRoot }], undefined, undefined, undefined, undefined, push)
      const sent: { payload: Record<string, unknown>; bytes: number; sendMs: number }[] = []
      const window = Object.assign(new EventEmitter(), {
        id: 1,
        isDestroyed: () => false,
        send: (_channel: string, payload: Record<string, unknown>) => {
          const at = performance.now()
          const bytes = serialize(payload).length
          sent.push({ payload, bytes, sendMs: performance.now() - at })
        },
      })
      const watch = handlers.find((handler) => handler.channel.name === 'claudeHome.watchSubagents')!
      const first = (await watch.handle(input, { event: { sender: window } as never })) as { version: number; result: { ok: true; value: SubagentsAnswer } }
      let shown = first.result.value
      for (let n = 0; n < UPDATES; n++) {
        const before = shown
        const [readsBefore, sentBefore] = [reads, sent.length]
        await appendToSubagent(session, session.running[0]!, 100 + n)
        m.start()
        touchSession(push, session.sessionId)
        await until(() => reads > readsBefore)
        await delay(30)
        const total = m.stop()
        const update = sent[sentBefore]
        expect(update, 'a window is sent the change').toBeDefined()
        shown = patchedSubagents(before, update!.payload.patch as SubagentsPatch)!
        const reply = replies.at(-1)!
        longest.window.push(total.longest)
        rows.push(
          `window update ${n}: total ${ms(total.total)} longest ${ms(total.longest)} | index-recv ${ms(timed(() => deserialize(serialize(reply))))} (${serialize(reply).length} B)` +
            ` compare ${ms(timed(() => isDeepStrictEqual({ ok: true, value: before }, { ok: true, value: shown })))} patch ${ms(timed(() => subagentsPatchOf(before, shown)))}` +
            ` emit-parse ${ms(timed(() => claudeHomeSubagentsPushed.payload.safeParse(update!.payload)))} emit-serialize ${ms(update!.sendMs)} (${update!.bytes} B)`,
        )
      }
      // The window subscribes again (the renderer's refresh): the whole answer, through the IPC wrapper's output parse.
      for (let n = 0; n < 3; n++) {
        m.start()
        const again = await watch.handle(input, { event: { sender: window } as never })
        const total = m.stop()
        const parsed = claudeHomeWatchSubagents.output.safeParse(again)
        rows.push(
          `window re-open ${n}: sync ${ms(total.total)} longest ${ms(total.longest)} | output-parse ${ms(timed(() => claudeHomeWatchSubagents.output.safeParse(again), 3))}` +
            ` serialize ${ms(timed(() => serialize({ ok: true, value: parsed.data }), 3))} (${serialize(again).length} B)`,
        )
      }
      push.dispose()

      // A Linked machine: masked, fitted to the link, sent as the link connection writes it (JSON). One of a build before
      // worfy-polish ticket 248 (its client has no takesPatches) is sent each answer whole; one whose `hello` names the
      // subscription in `patches` is sent what changed (src/main/push/handlers.ts).
      for (const [label, takes] of [
        ['linked', false],
        ['linked-patches', true],
      ] as const) {
        const linkedPush = new PushScheduler()
        const linkedHandlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), linkedPush), reader, () => [{ path: session.projectRoot }], undefined, undefined, undefined, undefined, linkedPush, async () => maskingOf())
        const delivered: { bytes: number; ms: number; payload: Record<string, unknown> }[] = []
        const linked = Object.assign(new EventEmitter(), {
          id: `link:measure-${label}`,
          isDestroyed: () => false,
          send: () => undefined,
          deliver: (channel: string, payload: Record<string, unknown>, out: () => void) => {
            const at = performance.now()
            const bytes = Buffer.byteLength(JSON.stringify({ t: 'event', channel, payload }))
            delivered.push({ bytes, ms: performance.now() - at, payload })
            setImmediate(out)
            return true
          },
          ...(takes ? { takesPatches: (watch: string) => watch === 'claudeHome.watchSubagents' } : {}),
        })
        const linkedWatch = linkedHandlers.find((handler) => handler.channel.name === 'claudeHome.watchSubagents')!
        let linkedShown = ((await linkedWatch.handle(input, { event: { sender: linked } as never })) as { result: { value: SubagentsAnswer } }).result.value
        for (let n = 0; n < UPDATES; n++) {
          const [readsBefore, sentBefore] = [reads, delivered.length]
          await appendToSubagent(session, session.running[takes ? 2 : 1]!, (takes ? 300 : 200) + n)
          m.start()
          touchSession(linkedPush, session.sessionId)
          await until(() => reads > readsBefore && delivered.length > sentBefore)
          await delay(30)
          const total = m.stop()
          const update = delivered[sentBefore]
          expect(update, 'a Linked machine is sent the change').toBeDefined()
          const before = linkedShown
          const value = takes ? patchedSubagents(before, update!.payload.patch as SubagentsPatch)! : (update!.payload.result as { value: SubagentsAnswer }).value
          expect(value, 'a Linked machine makes the answer of the update').toBeTruthy()
          linkedShown = value
          ;(takes ? longest.patches : longest.linked).push(total.longest)
          rows.push(
            `${label} update ${n}: total ${ms(total.total)} longest ${ms(total.longest)} | fit ${ms(timed(() => fitSubagentsAnswer(value, SUBAGENTS_LINK_BYTES), 3))}` +
              ` compare ${ms(timed(() => isDeepStrictEqual({ ok: true, value: before }, { ok: true, value }), 3))} emit-parse ${ms(timed(() => claudeHomeSubagentsPushed.payload.safeParse(update!.payload), 3))}` +
              ` deliver-json ${ms(update!.ms)} (${update!.bytes} B)`,
          )
        }
        linkedPush.dispose()
      }
      linkedLongest.set(agents, median(longest.patches))
      mkdirSync(dirname(OUT), { recursive: true })
      appendFileSync(OUT, `\n=== ${new Date().toISOString()} ${agents} Subagents, whole answer ${serialize(first).length} B\n${rows.join('\n')}\n`)
    } finally {
      m.disable()
      await index.close()
    }
    expect(Math.max(...longest.window), 'the longest block of a window update, ms').toBeLessThan(BOUND_MS)
    expect(Math.max(...longest.linked), "the longest block of a Linked machine's update, ms").toBeLessThan(BOUND_MS)
    expect(Math.max(...longest.patches), "the longest block of an update of a Linked machine that takes patches, ms").toBeLessThan(PATCHES_BOUND_MS)
  })
})

describe.skipIf(!MEASURES)('an update of a Linked machine that takes patches (WORFY_MEASURE_SUBAGENTS=1 only)', () => {
  it('costs the main thread about the same at 300 Subagents as at 100', () => {
    const [at100, at300] = [linkedLongest.get(100), linkedLongest.get(300)]
    expect(at100, 'measured at 100 Subagents').toBeDefined()
    expect(at300, 'measured at 300 Subagents').toBeDefined()
    expect(at300! - at100!, 'the median longest block at 300 Subagents less that at 100, ms').toBeLessThanOrEqual(PATCHES_GROWTH_MS)
  })
})
