// The parse of `epic-status --json` in main (worfy-polish ticket 226; src/main/workflow/reader.ts): JSON.parse and the
// zod check of the whole answer run on the main thread after each batch of the file watcher, so a block of theirs is
// written by the watchdog (src/main/perf/watchdog.ts) under the label `epic-status.parse`, both for one ref and for the
// answer of several refs. The parse is timed on a "large Project" answer — more Epics and Tickets than worfy's own
// repository had on 2026-12-06 (70 Epics, 1,433 Tickets, 721 KB) — and the time is printed, for the ticket's result.
// No limit is checked here: the number decides whether the parse moves to a worker, in a ticket of its own.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startWatchdog, type Block, type Watchdog } from '../../src/main/perf/watchdog'
import { epicStatusRunner, parseEpicStatus } from '../../src/main/workflow/reader'
import { removeTestTree } from '../remove'

const EPICS = 100
const TICKETS_PER_EPIC = 20
const PARSE_LABEL = 'epic-status.parse'

/** An answer of `epic-status --json` with every field the Harness prints, of the size of a large Project. */
function largeAnswer(ref = 'main'): { ref: string; epics: unknown[]; tickets: unknown[] } {
  const epics: unknown[] = []
  const tickets: unknown[] = []
  const states = ['done', 'done', 'done', 'open', 'work', 'blocked'] as const
  for (let e = 1; e <= EPICS; e += 1) {
    const epic = `epic-${String(e).padStart(3, '0')}-generated`
    epics.push({ epic, hasSpec: true, hasMap: e % 3 === 0, specStatus: 'принят владельцем 2026-11-20', acceptedAt: '2026-11-20' })
    for (let n = 1; n <= TICKETS_PER_EPIC; n += 1) {
      const state = states[n % states.length]!
      const statusRaw = state === 'work' ? 'claimed 2026-12-01T09:41Z' : state === 'blocked' ? 'blocked 2026-12-01T10:00Z' : `${state} 2026-12-01T11:00Z`
      const blockers = n > 2 ? [n - 1, n - 2] : []
      tickets.push({
        epic,
        num: n,
        slug: `сгенерированный-тикет-${n}-с-длинным-именем-файла`,
        title: `${String(n).padStart(2, '0')} — Сгенерированный Ticket ${n} Epic-а ${epic}: заголовок длиной как у настоящих`,
        statusRaw,
        state,
        statusAt: '2026-12-01T11:00Z',
        statusError: null,
        blockedReason: state === 'blocked' ? 'waits for the owner to check the screen on a Mac' : null,
        waits: state === 'blocked' ? 'owner' : null,
        pr: state === 'done' ? 1000 + n : null,
        blockedRaw: blockers.length > 0 ? blockers.join(', ') : '—',
        blockedNums: blockers,
        blockedParsed: true,
        branch: state === 'work' ? `${epic}/${String(n).padStart(2, '0')}` : null,
        repo: null,
        ref,
      })
    }
  }
  return { ref, epics, tickets }
}

/** A histogram that saw nothing: the hook alone decides here. */
const quietHistogram = { max: 0, reset: () => undefined, enable: () => true, disable: () => true }

let root: string
let dog: Watchdog | undefined
let written: Block[]

/** A watchdog that writes every callback and labelled frame, however short, so the label of the parse is seen. */
function watchEverything(): Watchdog {
  written = []
  dog = startWatchdog({ write: (block) => void written.push(block), thresholdMs: -1, histogram: quietHistogram, schedule: () => () => undefined })
  return dog
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'worfy-epic-status-parse-'))
})

afterEach(() => {
  dog?.stop()
  dog = undefined
  removeTestTree(root)
})

describe('the parse of epic-status on a large Project', () => {
  it('is written by the watchdog as `epic-status.parse`; its time on 100 Epics and 2,000 Tickets is printed', () => {
    const stdout = JSON.stringify(largeAnswer())
    watchEverything().tick()
    written.length = 0
    const snapshot = parseEpicStatus(stdout)
    dog!.tick()
    expect(snapshot.tickets).toHaveLength(EPICS * TICKETS_PER_EPIC)
    expect(snapshot.epics).toHaveLength(EPICS)
    const parse = written.filter((block) => block.label === PARSE_LABEL)
    expect(parse).toHaveLength(1)
    dog!.stop()
    dog = undefined

    const samples: number[] = []
    for (let run = 0; run < 7; run += 1) {
      const start = performance.now()
      parseEpicStatus(stdout)
      samples.push(performance.now() - start)
    }
    samples.sort((a, b) => a - b)
    console.log(
      `[epic-status.parse] ${EPICS} Epics, ${EPICS * TICKETS_PER_EPIC} Tickets, ${Buffer.byteLength(stdout)} bytes: median ${samples[3]!.toFixed(1)} ms, min ${samples[0]!.toFixed(1)} ms, max ${samples[6]!.toFixed(1)} ms (7 runs); the first, cold parse as the watchdog timed it: ${parse[0]!.ms} ms`,
    )
  })

  it('the answer of several refs is parsed under the same label', async () => {
    // The canned Harness script (test/fixtures/harness-stub/canned) as bin/epic-status of an old-layout Claude home.
    const home = join(root, 'claude-home')
    mkdirSync(join(home, 'bin'), { recursive: true })
    const script = join(home, 'bin', 'epic-status')
    symlinkSync(join(__dirname, '..', 'fixtures', 'harness-stub', 'canned'), script)
    writeFileSync(`${script}.out`, JSON.stringify({ refs: [largeAnswer('feature/a'), largeAnswer('feature/b')] }))
    const run = epicStatusRunner(home, () => Promise.resolve(process.env))
    watchEverything()
    const answers = await run.refs!(root, ['feature/a', 'feature/b'])
    dog!.tick()
    expect(answers?.map((answer) => (answer.ok ? answer.snapshot.ref : 'error'))).toEqual(['feature/a', 'feature/b'])
    expect(written.filter((block) => block.label === PARSE_LABEL)).toHaveLength(1)
  })
})
