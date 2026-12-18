// What `claudeHome.close` costs the main thread (worfy-polish ticket 250): a window stops watching a Project whose
// Claude home holds a folder of transcripts for each of hundreds of worktrees (each Subagent run in a worktree of its
// own leaves one), as the owner's long Sessions do. Measured with async_hooks, as the main-thread watchdog sees blocks
// (src/main/perf/watchdog.ts): the longest callback and the sum from the call of the handler to its answer, and to the
// moment the last watch handle of the subscription is gone.
//
// It runs on demand only — it takes seconds and its numbers depend on the machine and on fseventsd:
//
//   WORFY_MEASURE_CLOSE=1 node scripts/vitest-electron.mjs test/contract/claude-home-close-cost.test.ts
//
// The numbers go to test-results/claude-home-close-cost.txt (WORFY_MEASURE_OUT names another file). The run is red when
// the longest block is 50 ms or more (the ticket's bound). Nothing here is real data: the Claude home is generated in
// the test's own temporary folder.
import { createHook } from 'node:async_hooks'
import { appendFileSync, mkdirSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { ClaudeHomeSubscriptions, claudeHomeHandlers, type Subscriber } from '../../src/main/ipc/claude-home'
import { removeTestTree } from '../remove'
import { ms as scaled } from '../time-scale'
import { projectDir } from './claude-home-fixture'

const MEASURES = process.env.WORFY_MEASURE_CLOSE === '1'
const OUT = process.env.WORFY_MEASURE_OUT ?? join('test-results', 'claude-home-close-cost.txt')
/** The ticket's bound for one block of the main thread. */
const BOUND_MS = 50
const ROUNDS = 3

let base: string
beforeAll(async () => {
  if (MEASURES) base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-close-cost-')))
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

/** The fs.watch handles of this process now. */
const watchHandles = (): number => process.getActiveResourcesInfo().filter((kind) => kind === 'FSEventWrap').length

/** A Claude home with a transcript folder for the Project and for each of `worktrees` worktrees of it. */
async function writeHome(home: string, root: string, worktrees: number): Promise<void> {
  await mkdir(join(home, 'sessions'), { recursive: true })
  const cwds = [root, ...Array.from({ length: worktrees }, (_, n) => join(root, '.claude', 'worktrees', `agent-${n.toString(16).padStart(8, '0')}`))]
  for (const [n, cwd] of cwds.entries()) {
    const dir = join(home, 'projects', projectDir(cwd))
    await mkdir(dir, { recursive: true })
    const line = JSON.stringify({ type: 'user', cwd, sessionId: `s-${n}`, message: { role: 'user', content: 'hello' } })
    await writeFile(join(dir, `s-${n}.jsonl`), `${line}\n`)
  }
}

describe.skipIf(!MEASURES).each([100, 300])('claudeHome.close of a Project with %i worktree folders (WORFY_MEASURE_CLOSE=1 only)', (worktrees) => {
  it('holds the main thread under 50 ms', { timeout: scaled(600_000) }, async () => {
    const home = join(base, `home-${worktrees}`)
    const root = join(base, `project-${worktrees}`)
    await writeHome(home, root, worktrees)
    const registry = new ClaudeHomeRegistry({ home, listWorktrees: async (at) => [at], isAlive: async () => true })
    const subscriptions = new ClaudeHomeSubscriptions(registry, new Set())
    const handlers = claudeHomeHandlers(registry, subscriptions, undefined, () => [{ path: root }])
    const close = handlers.find((handler) => handler.channel.name === 'claudeHome.close')!
    const window: Subscriber = { id: 1, send: () => undefined, isDestroyed: () => false, once: () => undefined }
    const m = meter()
    const rows: string[] = []
    const longest: number[] = []
    try {
      for (let round = 0; round < ROUNDS; round++) {
        const before = watchHandles()
        await subscriptions.subscribe(window, root)
        const open = watchHandles() - before
        m.start()
        const at = performance.now()
        const answer = (await close.handle({ projectRoot: root }, { event: { sender: window } as never })) as { closed: boolean }
        const answered = performance.now() - at
        // Each wait polls every 5 ms, at most 60 s times the multiplier of the run (test/time-scale.ts).
        for (let waited = 0; watchHandles() > before && waited < scaled(60_000); waited += 5) await delay(5)
        const released = performance.now() - at
        const total = m.stop()
        expect(answer.closed).toBe(true)
        longest.push(total.longest)
        rows.push(
          `round ${round}: handles ${open} | answered ${answered.toFixed(1)} ms, handles gone ${released.toFixed(1)} ms (left ${watchHandles() - before})` +
            ` | main: sum ${total.total.toFixed(1)} ms, longest block ${total.longest.toFixed(1)} ms`,
        )
      }
      mkdirSync(dirname(OUT), { recursive: true })
      appendFileSync(OUT, `\n=== ${new Date().toISOString()} ${process.platform} ${worktrees} worktree folders\n${rows.join('\n')}\n`)
    } finally {
      m.disable()
      await subscriptions.closeAll()
    }
    expect(Math.max(...longest), 'the longest block of claudeHome.close, ms').toBeLessThan(BOUND_MS)
  })
})
