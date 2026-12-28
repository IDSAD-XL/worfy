// The decision to wake the Assistant (src/main/assistant/wake/planner.ts, worfy-assistant ticket 06; seam A of the
// spec's test decisions). On the way in: the items of the attention core, a clock, the work hours and the Limits; on
// the way out: the decisions to wake. The clock is a fake one moved by hand: midnight, the change of summer time, the
// Mac's sleep (a jump of the clock) and a restart (a second planner over the same files). The daily limit is counted
// by the real usage ledger of ticket 05 in a temporary folder. Moments are UTC with Kyiv's offset written out (UTC+2
// in winter, UTC+3 in summer).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { LimitWindowState, LimitsState } from '../../src/shared/agent/limits'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import { ASSISTANT_DAILY_WAKE_LIMIT } from '../../src/shared/assistant/budget'
import type { WorkHours } from '../../src/shared/assistant/schedule/work-hours'
import { AssistantUsageLedger } from '../../src/main/assistant/budget/ledger'
import { BATCH_GATHER_MS, BATCH_SPACING_MS, memoryWakeStore, WAKE_TRIES_MAX, WakePlanner, wakeStateSchema, type AssistantWake, type WakeDecision, type WakeEnd, type WakeStore } from '../../src/main/assistant/wake/planner'
import { removeTestTree } from '../remove'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const KYIV = 'Europe/Kyiv'

const utc = (year: number, month: number, day: number, hour: number, minute = 0): number => Date.UTC(year, month - 1, day, hour, minute)

/** Wednesday 25 November 2026 in Kyiv (UTC+2): `hour` local. */
const wed = (hour: number, minute = 0): number => utc(2026, 11, 25, hour - 2, minute)
/** Thursday 26 November 2026 in Kyiv. */
const thu = (hour: number, minute = 0): number => utc(2026, 11, 26, hour - 2, minute)

const OFFICE: WorkHours = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], windows: [{ from: 9 * 60, to: 18 * 60 }], timeZone: KYIV }

let clock: number
let items: AttentionItem[]
let hours: WorkHours
let limits: LimitsState
let store: WakeStore
let dir: string
let ledger: AssistantUsageLedger
let zone: string | undefined
/** The ids of the items the user put out of sight (Duties.visible). */
let hidden: Set<string>

beforeAll(() => {
  // The ledger counts the day by the machine's zone, as the budget of Autopilot does.
  zone = process.env.TZ
  process.env.TZ = KYIV
})
afterAll(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

beforeEach(() => {
  clock = wed(3)
  items = []
  hidden = new Set()
  hours = OFFICE
  limits = { windows: {} }
  store = memoryWakeStore()
  dir = mkdtempSync(join(tmpdir(), 'worfy-wake-'))
  ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
})
afterEach(() => removeTestTree(dir))

function planner(): WakePlanner {
  return new WakePlanner({ now: () => clock, items: () => items, visible: (all) => all.filter((item) => !hidden.has(item.id)), workHours: () => hours, limits: () => limits, ledger, store })
}

/** The Session of `decision` answered. */
function answered(from: WakePlanner, decision: WakeDecision | null): void {
  from.settle((decision as AssistantWake).id, { answered: true })
}
/** It did not, as at a crash of it; OFFLINE: for a cause outside its items. */
const NO_ANSWER = { answered: false, why: 'no-answer', cause: 'item', until: null } satisfies WakeEnd
const OFFLINE = { ...NO_ANSWER, cause: 'outside' } satisfies WakeEnd
const idsOf = (decision: WakeDecision | null): string[] | null => (decision?.type === 'wake' ? decision.items.map((item) => item.id) : null)

let serial = 0
/** An item of the attention core that arrived at the clock's now. */
function arrive(over: Partial<AttentionItem> = {}): AttentionItem {
  serial += 1
  const at = clock
  const made: AttentionItem = {
    id: `p1|pr|o/r#${serial}|needs-review|${at}`,
    source: 'pr-inbox',
    projectId: 'p1',
    subject: { kind: 'pr', id: `o/r#${serial}`, label: `o/r#${serial}` },
    kind: 'needs-review',
    text: 'Needs your review',
    startedAt: at,
    updatedAt: at,
    revision: 'r1',
    state: 'new',
    duty: null,
    events: 1,
    ...over,
  }
  items.push(made)
  return made
}

const runStopped = (): AttentionItem => arrive({ id: `p1|run|r-${serial + 1}|run-stopped|${clock}`, source: 'autopilot', subject: { kind: 'run', id: `r-${serial + 1}`, label: 'Autopilot · e' }, kind: 'run-stopped', text: 'e: no-progress' })

/** A window that resets two hours after the clock's now: set the clock first. */
function window(over: Partial<LimitWindowState> = {}): LimitWindowState {
  return { utilization: 0.1, resetsAt: Math.floor((clock + 2 * HOUR) / 1000), status: 'allowed', receivedAt: clock - MINUTE, source: 'sdk', ...over }
}

const wakesNoted = (): { id: string; urgent: boolean }[] => ledger.snapshot().wakes.map(({ id, urgent }) => ({ id, urgent }))

describe('an urgent item wakes at once', () => {
  it('a stopped Autopilot Run wakes the model at once, outside work hours too, and once', () => {
    const wake = planner()
    expect(wake.evaluate()).toBeNull()
    clock = wed(3, 10)
    const stop = runStopped()
    const decision = wake.evaluate()
    expect(decision).toMatchObject({ type: 'wake', reason: 'urgent', at: clock })
    expect(decision?.type === 'wake' && decision.items.map((item) => item.id)).toEqual([stop.id])
    expect(wakesNoted()).toEqual([{ id: decision?.type === 'wake' ? decision.id : '', urgent: true }])
    // The same stop does not wake again.
    clock = wed(3, 11)
    expect(wake.evaluate()).toBeNull()
  })

  it('a Run that finished its Tickets is not urgent: it waits for work hours', () => {
    const wake = planner()
    clock = wed(3, 10)
    arrive({ source: 'autopilot', subject: { kind: 'run', id: 'r-done', label: 'Autopilot · e' }, kind: 'run-finished' })
    expect(wake.evaluate()).toBeNull()
    expect(wakesNoted()).toEqual([])
  })

  it('a Run the user stopped is not urgent: it waits for the morning; another stop at night wakes at once (ticket 23)', () => {
    const wake = planner()
    expect(wake.evaluate()).toBeNull()
    clock = wed(3, 10)
    const mine = (['user-stop', 'user-force-stop', 'start-cancelled', 'discarded'] as const).map((stopReason) => {
      const item = runStopped()
      item.stopReason = stopReason
      return item
    })
    expect(wake.evaluate()).toBeNull()
    expect(wakesNoted()).toEqual([])
    for (const stopReason of ['main-red', 'turn-hung'] as const) {
      clock += MINUTE
      const other = runStopped()
      other.stopReason = stopReason
      const decision = wake.evaluate()
      expect(decision).toMatchObject({ type: 'wake', reason: 'urgent', at: clock })
      // The urgent wake carries what is pending, the user's stops too: they wait for no later wake.
      expect(decision?.type === 'wake' && decision.items.map((item) => item.id)).toEqual(stopReason === 'main-red' ? [...mine, other].map((item) => item.id) : [other.id])
    }
  })

  it('a Run the user stopped goes with the morning wake', () => {
    const wake = planner()
    expect(wake.evaluate()).toBeNull()
    clock = wed(3, 10)
    const mine = runStopped()
    mine.stopReason = 'user-stop'
    expect(wake.evaluate()).toBeNull()
    clock = wed(9)
    const morning = wake.evaluate()
    expect(morning).toMatchObject({ type: 'wake', reason: 'morning' })
    expect(morning?.type === 'wake' && morning.items.map((item) => item.id)).toEqual([mine.id])
  })

  it('a Run that stopped before the Assistant first ran is not urgent: it goes with the morning', () => {
    clock = wed(2)
    const old = runStopped()
    clock = wed(3)
    const wake = planner()
    expect(wake.evaluate()).toBeNull()
    clock = wed(9)
    const morning = wake.evaluate()
    expect(morning).toMatchObject({ type: 'wake', reason: 'morning' })
    expect(morning?.type === 'wake' && morning.items.map((item) => item.id)).toEqual([old.id])
  })

  it('work that stands and that the closed list did not help wakes at once, even when the item was handed over already', () => {
    const wake = planner()
    arrive()
    clock = wed(10)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning' })
    const quiet = arrive({ source: 'session', subject: { kind: 'session', id: 's1', label: 's1' }, kind: 'waiting', condition: 's1:waiting' })
    clock = wed(11, 30)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'batch' })
    // Late in the evening the closed list tried to wake the Orchestrator, and the work still stands.
    clock = wed(23)
    expect(wake.evaluate()).toBeNull()
    const decision = wake.escalate(quiet.id)
    expect(decision).toMatchObject({ type: 'wake', reason: 'urgent', at: clock })
    expect(decision?.type === 'wake' && decision.items.map((item) => item.id)).toEqual([quiet.id])
    expect(wakesNoted().map((noted) => noted.urgent)).toEqual([false, false, true])
    clock = wed(23, 5)
    expect(wake.evaluate()).toBeNull()
  })

  it('an item that is no longer open is not escalated', () => {
    const wake = planner()
    clock = wed(23)
    const gone = arrive({ state: 'closed' })
    expect(wake.escalate(gone.id)).toBeNull()
    expect(wake.escalate('no such item')).toBeNull()
    // The closed item comes back with a new event: it is pending, not escalated.
    clock = wed(23, 5)
    Object.assign(gone, { state: 'new', events: 2, updatedAt: clock })
    expect(wake.evaluate()).toBeNull()
  })

  it('a stop that comes while worfy restarts stays urgent: the first look writes when the planner started', () => {
    planner().evaluate()
    // worfy is closed at 03:00; a Run of the Orchestrator stops at 03:01; worfy opens at 03:02.
    clock = wed(3, 1)
    const late = runStopped()
    clock = wed(3, 2)
    const decision = planner().evaluate()
    expect(decision).toMatchObject({ type: 'wake', reason: 'urgent' })
    expect(decision?.type === 'wake' && decision.items.map((item) => item.id)).toEqual([late.id])
  })

  it('a held urgent stop stays urgent across a restart', () => {
    planner().evaluate()
    clock = wed(3, 10)
    limits = { windows: { five_hour: window({ utilization: 1, status: 'rejected' }) } }
    const stop = runStopped()
    expect(planner().evaluate()).toMatchObject({ type: 'held', reason: 'urgent' })
    // worfy restarts before the window resets.
    clock = wed(3, 20)
    const restarted = planner()
    expect(restarted.evaluate()).toMatchObject({ type: 'held', reason: 'urgent' })
    clock = wed(4)
    limits = { windows: {} }
    const decision = restarted.evaluate()
    expect(decision).toMatchObject({ type: 'wake', reason: 'urgent' })
    expect(decision?.type === 'wake' && decision.items.map((item) => item.id)).toEqual([stop.id])
  })

  it('a usage ledger that cannot write loses the count, not the wake', () => {
    const logged: string[] = []
    const failing = { automaticWakesToday: () => 0, noteWake: () => { throw new Error('disk full') } }
    const wake = new WakePlanner({ now: () => clock, items: () => items, workHours: () => hours, limits: () => limits, ledger: failing, store, log: (message) => logged.push(message) })
    clock = wed(3, 10)
    const stop = runStopped()
    const decision = wake.evaluate()
    expect(decision).toMatchObject({ type: 'wake', reason: 'urgent' })
    expect(decision?.type === 'wake' && decision.items.map((item) => item.id)).toEqual([stop.id])
    expect(logged).toEqual(['[assistant] a wake was not noted in the usage ledger'])
  })
})

describe('non-urgent items go in one batch in work hours', () => {
  it('counts the gathering from when an item became pending, not from its latest event', () => {
    const wake = planner()
    clock = wed(9)
    wake.evaluate()
    clock = wed(10)
    const busy = arrive()
    expect(wake.evaluate()).toBeNull()
    // A new event is glued into the item every 5 minutes.
    for (const minute of [5, 10]) {
      clock = wed(10, minute)
      Object.assign(busy, { events: busy.events + 1, updatedAt: clock })
      expect(wake.evaluate()).toBeNull()
    }
    clock = wed(10) + BATCH_GATHER_MS
    Object.assign(busy, { events: busy.events + 1, updatedAt: clock })
    const batch = wake.evaluate()
    expect(batch).toMatchObject({ type: 'wake', reason: 'batch' })
    expect(batch?.type === 'wake' && batch.items.map((item) => item.id)).toEqual([busy.id])
  })

  it('keeps when an item became pending across a restart', () => {
    clock = wed(9)
    planner().evaluate()
    clock = wed(10)
    const busy = arrive()
    expect(planner().evaluate()).toBeNull()
    clock = wed(10, 10)
    Object.assign(busy, { events: 2, updatedAt: clock })
    expect(planner().evaluate()).toBeNull()
    clock = wed(10) + BATCH_GATHER_MS
    Object.assign(busy, { events: 3, updatedAt: clock })
    expect(planner().evaluate()).toMatchObject({ type: 'wake', reason: 'batch' })
  })

  it('gathers the items that come close together into one wake, and not before the gathering time', () => {
    const wake = planner()
    arrive()
    clock = wed(9)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning' })
    clock = wed(10, 5)
    const first = arrive()
    expect(wake.evaluate()).toBeNull()
    clock = wed(10, 12)
    const second = arrive({ source: 'ticket-waits', kind: 'waits' })
    expect(wake.evaluate()).toBeNull()
    clock = wed(10, 5) + BATCH_GATHER_MS
    const batch = wake.evaluate()
    expect(batch).toMatchObject({ type: 'wake', reason: 'batch' })
    expect(batch?.type === 'wake' && batch.items.map((item) => item.id)).toEqual([first.id, second.id])
    expect(wakesNoted().map((noted) => noted.urgent)).toEqual([false, false])
  })

  it('keeps at least the spacing between two batches', () => {
    const wake = planner()
    arrive()
    clock = wed(9)
    wake.evaluate()
    clock = wed(9, 1)
    arrive()
    clock = wed(9) + BATCH_SPACING_MS - MINUTE
    expect(wake.evaluate()).toBeNull()
    clock = wed(9) + BATCH_SPACING_MS
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'batch' })
  })

  it('a new event glued into an item handed over already makes it pending again', () => {
    const wake = planner()
    const pr = arrive()
    clock = wed(9)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning' })
    clock = wed(10, 30)
    Object.assign(pr, { events: 2, updatedAt: clock, state: 'new' })
    expect(wake.evaluate()).toBeNull()
    clock = wed(10, 30) + BATCH_GATHER_MS
    const batch = wake.evaluate()
    expect(batch?.type === 'wake' && batch.items.map((item) => item.id)).toEqual([pr.id])
  })

  // worfy-polish ticket 172: the model checks these again only on the wakes that go anyway.
  it('open items of Slack, Jira and Autopilot handed over already plan no wake to check them again', () => {
    const wake = planner()
    clock = wed(8)
    arrive({ source: 'slack', subject: { kind: 'message', id: 'slack-1', label: 'carol' }, kind: 'message' })
    arrive({ source: 'jira', subject: { kind: 'message', id: 'jira-1', label: 'dave' }, kind: 'message' })
    arrive({ id: 'p1|run|r-9|run-finished|1', source: 'autopilot', subject: { kind: 'run', id: 'r-9', label: 'Autopilot · e' }, kind: 'run-finished' })
    clock = wed(9)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning', items: expect.arrayContaining([expect.objectContaining({ source: 'slack' })]) })
    for (const hour of [10, 12, 14, 17]) {
      clock = wed(hour)
      expect(wake.evaluate()).toBeNull()
    }
    expect(wakesNoted()).toHaveLength(1)
  })

  it('an item the user saw or dismissed is not pending', () => {
    const wake = planner()
    clock = wed(9)
    wake.evaluate()
    clock = wed(10)
    arrive({ state: 'seen' })
    arrive({ state: 'dismissed' })
    clock = wed(12)
    expect(wake.evaluate()).toBeNull()
  })

  it('does not wake outside work hours: the evening items wait for the morning, one wake for all', () => {
    const wake = planner()
    arrive()
    clock = wed(9)
    wake.evaluate()
    clock = wed(18, 30)
    const evening = arrive()
    expect(wake.evaluate()).toBeNull()
    expect(wake.nextCheckAt()).toBe(thu(9))
    clock = wed(23, 59)
    expect(wake.evaluate()).toBeNull()
    // Midnight passes; the night is still outside work hours.
    clock = thu(0, 30)
    const night = arrive()
    clock = thu(8, 59)
    expect(wake.evaluate()).toBeNull()
    clock = thu(9)
    const morning = wake.evaluate()
    expect(morning).toMatchObject({ type: 'wake', reason: 'morning' })
    expect(morning?.type === 'wake' && morning.items.map((item) => item.id)).toEqual([evening.id, night.id])
    clock = thu(9) + BATCH_SPACING_MS
    expect(wake.evaluate()).toBeNull()
    expect(wakesNoted()).toHaveLength(2)
  })

  it('says when to look next: the batch, else the start of work hours', () => {
    const wake = planner()
    clock = wed(9)
    wake.evaluate()
    clock = wed(10)
    arrive()
    expect(wake.nextCheckAt()).toBe(wed(10) + BATCH_GATHER_MS)
  })
})

describe('the morning wake', () => {
  // worfy-polish ticket 370: Summary no longer needs the morning, so the model wakes only for what came overnight.
  it('goes once a working day, at the start of work hours, for the items that came overnight', () => {
    const wake = planner()
    clock = wed(8, 59)
    const night = arrive()
    expect(wake.evaluate()).toBeNull()
    clock = wed(9)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning', items: [{ id: night.id }] })
    for (const later of [wed(9, 30), wed(12), wed(17, 59)]) {
      clock = later
      expect(wake.evaluate()).toBeNull()
    }
    clock = thu(7)
    arrive()
    clock = thu(9)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning' })
    expect(wakesNoted()).toHaveLength(2)
  })

  it('a morning with nothing new does not wake the model, all day long, and no timer spins', () => {
    const wake = planner()
    for (const moment of [wed(8, 59), wed(9), wed(9, 1), wed(12), wed(17, 59), thu(9), thu(15)]) {
      clock = moment
      expect(wake.evaluate()).toBeNull()
    }
    expect(wake.nextCheckAt()).toBeNull()
    expect(wakesNoted()).toEqual([])
  })

  it('the first item of the day after an empty morning waits for its batch', () => {
    const wake = planner()
    clock = wed(9)
    expect(wake.evaluate()).toBeNull()
    clock = wed(9, 5)
    const first = arrive()
    expect(wake.evaluate()).toBeNull()
    expect(wake.nextCheckAt()).toBe(wed(9, 5) + BATCH_GATHER_MS)
    clock = wed(9, 5) + BATCH_GATHER_MS
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'batch', items: [{ id: first.id }] })
  })

  it('an item the user saw or dismissed overnight wakes nothing', () => {
    const wake = planner()
    clock = wed(7)
    arrive({ state: 'seen' })
    arrive({ state: 'dismissed' })
    clock = wed(9)
    expect(wake.evaluate()).toBeNull()
  })

  it('is not repeated after a restart the same day', () => {
    arrive()
    clock = wed(9)
    const first = planner()
    const morning = first.evaluate()
    expect(morning).toMatchObject({ type: 'wake', reason: 'morning' })
    answered(first, morning)
    const pr = arrive()
    clock = wed(9) + BATCH_SPACING_MS
    const restarted = planner()
    const batch = restarted.evaluate()
    expect(batch).toMatchObject({ type: 'wake', reason: 'batch' })
    expect(batch?.type === 'wake' && batch.items.map((item) => item.id)).toEqual([pr.id])
    answered(restarted, batch)
    clock = wed(12)
    expect(planner().evaluate()).toBeNull()
  })

  it('goes when the Mac wakes late in work hours, and not on a day off', () => {
    const wake = planner()
    clock = wed(20)
    arrive()
    expect(wake.evaluate()).toBeNull()
    // Asleep from Wednesday evening; opened at 11:20 on Thursday.
    clock = thu(11, 20)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning', at: thu(11, 20) })
    // Saturday 28 November.
    clock = utc(2026, 11, 28, 8)
    arrive()
    expect(wake.evaluate()).toBeNull()
  })

  it('belongs to the day the window starts on, for a window across midnight', () => {
    hours = { days: ['fri'], windows: [{ from: 22 * 60, to: 2 * 60 }], timeZone: KYIV }
    const wake = planner()
    arrive()
    // Friday 27 November, 22:00 in Kyiv.
    clock = utc(2026, 11, 27, 20)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning' })
    // Saturday 01:00 is still Friday's window: a new item of it is a batch.
    clock = utc(2026, 11, 27, 22, 30)
    arrive()
    clock = utc(2026, 11, 27, 23)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'batch' })
  })

  it('goes once at 09:00 on the day summer time ends', () => {
    // Sunday 25 October 2026: Kyiv goes from UTC+3 to UTC+2 at 04:00.
    hours = { ...OFFICE, days: ['sun'] }
    const wake = planner()
    clock = utc(2026, 10, 25, 6)
    arrive()
    expect(wake.evaluate()).toBeNull()
    clock = utc(2026, 10, 25, 7)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning' })
    clock = utc(2026, 10, 25, 8)
    expect(wake.evaluate()).toBeNull()
  })
})

describe('a message of the user', () => {
  it('wakes the model at any hour, past the Limits and the daily limit, and is not counted as a wake', () => {
    const wake = planner()
    clock = wed(9)
    wake.evaluate()
    for (let n = 0; n < ASSISTANT_DAILY_WAKE_LIMIT; n++) ledger.noteWake(`filler-${n}`, false)
    limits = { windows: { five_hour: window({ status: 'rejected', utilization: 1 }) } }
    clock = wed(23)
    const pr = arrive()
    const before = wakesNoted().length
    const decision = wake.userMessage()
    expect(decision).toMatchObject({ type: 'wake', reason: 'user', at: clock })
    expect(decision.items.map((item) => item.id)).toEqual([pr.id])
    expect(wakesNoted()).toHaveLength(before)
    // The items it was answered with are told: no morning wake carries them again.
    answered(wake, decision)
    clock = thu(9)
    limits = { windows: {} }
    ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    expect(planner().evaluate()).toBeNull()
  })
})

describe('the Limits and the daily limit before an automatic wake', () => {
  it('holds the morning and a batch while the 5-hour window is above 80 %, and lets them go after', () => {
    const wake = planner()
    arrive()
    clock = wed(9)
    limits = { windows: { five_hour: window({ utilization: 0.85 }) } }
    const held = wake.evaluate()
    expect(held).toMatchObject({ type: 'held', reason: 'morning', verdict: { reason: 'limits', window: 'five_hour' } })
    expect(wakesNoted()).toEqual([])
    expect(wake.nextCheckAt()).toBe(held?.type === 'held' ? held.verdict.until : 0)
    clock = wed(10)
    limits = { windows: { five_hour: window({ utilization: 0.2 }) } }
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'morning' })
    clock = wed(10, 1)
    arrive()
    limits = { windows: { five_hour: window({ utilization: 0.81 }) } }
    clock = wed(12)
    expect(wake.evaluate()).toMatchObject({ type: 'held', reason: 'batch', verdict: { reason: 'limits' } })
    expect(wakesNoted()).toHaveLength(1)
  })

  it('lets an urgent wake through above 80 % but holds it while a window is rejected', () => {
    const wake = planner()
    clock = wed(3, 5)
    limits = { windows: { five_hour: window({ utilization: 0.95, status: 'allowed_warning' }) } }
    runStopped()
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'urgent' })
    clock = wed(3, 10)
    limits = { windows: { five_hour: window({ utilization: 1, status: 'rejected' }) } }
    runStopped()
    expect(wake.evaluate()).toMatchObject({ type: 'held', reason: 'urgent', verdict: { reason: 'limits' } })
    expect(wakesNoted()).toHaveLength(1)
  })

  it('holds every automatic wake, urgent ones too, once the daily limit is used, until the local midnight', () => {
    const wake = planner()
    for (let n = 0; n < ASSISTANT_DAILY_WAKE_LIMIT; n++) ledger.noteWake(`filler-${n}`, false)
    clock = wed(23)
    const stop = runStopped()
    expect(wake.evaluate()).toMatchObject({ type: 'held', reason: 'urgent', verdict: { reason: 'daily-limit', until: thu(0) } })
    expect(wake.nextCheckAt()).toBe(thu(0))
    clock = thu(0)
    const decision = wake.evaluate()
    expect(decision).toMatchObject({ type: 'wake', reason: 'urgent' })
    expect(decision?.type === 'wake' && decision.items.map((item) => item.id)).toEqual([stop.id])
  })

  it('holds at the daily limit the user chose in Settings (worfy-assistant ticket 15), read at each look', () => {
    let limit = 2
    const wake = new WakePlanner({ now: () => clock, items: () => items, workHours: () => hours, limits: () => limits, ledger, store, dailyWakeLimit: () => limit })
    ledger.noteWake('filler-1', false)
    ledger.noteWake('filler-2', false)
    clock = wed(23)
    runStopped()
    expect(wake.evaluate()).toMatchObject({ type: 'held', verdict: { reason: 'daily-limit', wakes: 2, limit: 2 } })
    limit = 3
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'urgent' })
  })

  it('an escalation the Limits hold stays urgent until they let it go', () => {
    const wake = planner()
    clock = wed(9)
    wake.evaluate()
    const quiet = arrive({ state: 'seen' })
    clock = wed(14)
    limits = { windows: { five_hour: window({ utilization: 1, status: 'rejected' }) } }
    expect(wake.escalate(quiet.id)).toMatchObject({ type: 'held', reason: 'urgent' })
    limits = { windows: {} }
    clock = wed(15)
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'urgent', items: [expect.objectContaining({ id: quiet.id })] })
  })
})

describe('an item the user put out of sight wakes nothing (worfy-polish 446)', () => {
  it('neither in a batch, nor in the morning, nor at once, nor when the closed list did not help with it', () => {
    clock = wed(8)
    hidden.add(arrive().id)
    const wake = planner()
    expect(wake.evaluate()).toBeNull()
    clock = wed(9)
    expect(wake.evaluate()).toBeNull()
    const stop = runStopped()
    hidden.add(stop.id)
    clock = wed(10)
    expect(wake.evaluate()).toBeNull()
    expect(wake.escalate(stop.id)).toBeNull()
    expect(wake.nextCheckAt()).toBeNull()
    expect(wakesNoted()).toEqual([])
  })

  it('the items in sight wake as before and go alone; a message of the user carries them alone too', () => {
    clock = wed(10)
    const wake = planner()
    expect(wake.evaluate()).toBeNull()
    hidden.add(arrive().id)
    const shown = arrive()
    clock = wed(10, 15)
    const batch = wake.evaluate()
    expect(batch).toMatchObject({ type: 'wake', reason: 'batch' })
    expect(batch?.type === 'wake' && batch.items.map((item) => item.id)).toEqual([shown.id])
    hidden.add(arrive().id)
    expect(wake.userMessage().items).toEqual([])
  })

  it('an item the closed list did not help with, hidden while an urgent wake goes for another, wakes at once when it is back in sight', () => {
    clock = wed(10)
    const wake = planner()
    wake.evaluate()
    const stalled = arrive({ state: 'seen' })
    const over = arrive({ state: 'seen' })
    hidden = new Set([stalled.id, over.id])
    expect(wake.escalate(stalled.id)).toBeNull()
    expect(wake.escalate(over.id)).toBeNull()
    over.state = 'closed'
    runStopped()
    expect(wake.evaluate()).toMatchObject({ reason: 'urgent' })
    hidden = new Set()
    // The closed one is forgotten, as before: opened anew, it waits as any other.
    over.state = 'seen'
    const back = wake.evaluate()
    expect(back).toMatchObject({ type: 'wake', reason: 'urgent' })
    expect(back?.type === 'wake' && back.items.map((item) => item.id)).toEqual([stalled.id])
    expect(wake.evaluate()).toBeNull()
  })

  it('back in sight, it goes with the next batch, and what was handed over before does not go twice', () => {
    clock = wed(10)
    const wake = planner()
    const first = arrive()
    clock = wed(10, 15)
    expect(wake.evaluate()).toMatchObject({ reason: 'batch' })
    // Both out of sight while a wake goes for a third one.
    hidden = new Set([first.id, arrive().id])
    const second = items[1]!
    arrive()
    clock = wed(11, 30)
    expect(wake.evaluate()).toMatchObject({ reason: 'batch' })
    hidden = new Set()
    clock = wed(12, 45)
    const back = wake.evaluate()
    expect(back?.type === 'wake' && back.items.map((item) => item.id)).toEqual([second.id])
  })
})

describe('a last wake ahead of the clock (worfy-polish 519)', () => {
  it('holds the next batch an hour from now, not for good', () => {
    clock = wed(9, 30)
    store = memoryWakeStore({ since: thu(10), delivered: {}, escalated: [], lastWakeAt: thu(10), morningDay: '2026-11-25', pendingSince: {} })
    const wake = planner()
    const item = arrive()
    expect(wake.evaluate()).toBeNull()
    clock = wed(10)
    expect(wake.evaluate()).toBeNull()
    expect(wake.nextCheckAt()).toBe(wed(10, 30))
    clock = wed(10, 30)
    expect(idsOf(wake.evaluate())).toEqual([item.id])
    // Nor is a stop of now older than the planner.
    const stop = runStopped()
    expect(idsOf(wake.evaluate())).toEqual([stop.id])
  })
})

describe('a wake that got no answer (worfy-polish 519)', () => {
  /** A planner whose night item went with the morning wake of Wednesday 09:00, not answered yet. */
  function morning() {
    const wake = planner()
    const night = arrive()
    clock = wed(9)
    const first = wake.evaluate()
    expect([first, idsOf(first)]).toEqual([expect.objectContaining({ reason: 'morning' }), [night.id]])
    return { wake, night, first: first as AssistantWake }
  }

  it('under way, its items go with no other wake, automatic or of the user, and no second morning wake goes', () => {
    const { wake } = morning()
    // Hidden until now, it waits since before the work hours too.
    const other = arrive({ updatedAt: wed(8), startedAt: wed(8) })
    expect(wake.userMessage().items.map((item) => item.id)).toEqual([other.id])
    clock = wed(12)
    expect(wake.evaluate()).toBeNull()
    // Waiting since before the work hours, it would go with a morning wake: that one is under way.
    other.events = 2
    const batch = wake.evaluate()
    expect([batch, idsOf(batch)]).toEqual([expect.objectContaining({ reason: 'batch' }), [other.id]])
  })

  it('its items wait again and go once more after BATCH_SPACING_MS, as the morning wake they were; answered, never again', () => {
    const { wake, night, first } = morning()
    clock = wed(9, 1)
    wake.settle(first.id, OFFLINE)
    clock = wed(9, 1) + BATCH_SPACING_MS - 1
    expect(wake.evaluate()).toBeNull()
    expect(wake.nextCheckAt()).toBe(wed(9, 1) + BATCH_SPACING_MS)
    clock += 1
    const second = wake.evaluate()
    expect([second, idsOf(second)]).toEqual([expect.objectContaining({ reason: 'morning' }), [night.id]])
    answered(wake, second)
    for (const from of [wake, planner()]) for (const at of [wed(12), thu(9), thu(12)]) {
      clock = at
      expect(from.evaluate()).toBeNull()
    }
    expect(store.read()).toMatchObject({ morningDay: '2026-11-25', underWay: [], again: {} })
  })

  it('an urgent one goes again at night too, and the timer knows when; so does one the closed list did not help with', () => {
    const wake = planner()
    wake.evaluate()
    clock = wed(3, 10)
    const stop = runStopped()
    const quiet = arrive({ state: 'seen' })
    const first = wake.escalate(quiet.id)
    expect(idsOf(first)?.sort()).toEqual([stop.id, quiet.id].sort())
    wake.settle((first as AssistantWake).id, OFFLINE)
    expect(wake.evaluate()).toBeNull()
    expect(wake.nextCheckAt()).toBe(wed(4, 10))
    clock = wed(4, 10)
    const second = wake.evaluate()
    expect(second).toMatchObject({ reason: 'urgent' })
    expect(idsOf(second)?.sort()).toEqual([stop.id, quiet.id].sort())
    answered(wake, second)
    clock = wed(6)
    expect(wake.evaluate()).toBeNull()
  })

  it('refused by the Limits, it waits for their reset; when worfy knows of the refusal, no longer than it lasts', () => {
    const wake = planner()
    wake.evaluate()
    clock = wed(3, 10)
    runStopped()
    const refused = { ...OFFLINE, why: 'limits', until: wed(8) }
    wake.settle((wake.evaluate() as AssistantWake).id, refused)
    clock = wed(7, 59)
    expect(wake.evaluate()).toBeNull()
    expect(wake.nextCheckAt()).toBe(wed(8))
    clock = wed(8)
    limits = { windows: { five_hour: window({ status: 'rejected', utilization: 1, resetsAt: wed(12) / 1000 }) } }
    // The wake the gate lets go at the reset, refused again: now by what worfy knows.
    limits.windows.five_hour!.status = 'allowed_warning'
    const again = wake.evaluate() as AssistantWake
    limits.windows.five_hour!.status = 'rejected'
    wake.settle(again.id, { ...refused, until: wed(12) })
    expect(wake.evaluate()).toMatchObject({ type: 'held', verdict: { reason: 'limits', until: wed(12) } })
    // The Limits were reset before their time.
    limits = { windows: { five_hour: window() } }
    expect(wake.evaluate()).toMatchObject({ type: 'wake', reason: 'urgent' })
  })

  it('a wake worfy ended during is no failure: the next worfy tells of its items at once, however often; an old file is read too', () => {
    const { night } = morning()
    for (let restart = 1; restart <= WAKE_TRIES_MAX + 1; restart++) {
      clock = wed(9, restart)
      const next = planner().evaluate()
      expect([next, idsOf(next)]).toEqual([expect.objectContaining({ reason: 'morning' }), [night.id]])
    }
    // A file of a worfy before this ticket holds none of the fields.
    const { underWay, again, trouble, ...old } = store.read()!
    expect([underWay, again, trouble]).toEqual([[expect.objectContaining({ reason: 'morning' })], {}, undefined])
    expect(wakeStateSchema.parse(old)).toEqual(old)
    store = memoryWakeStore({ ...old, delivered: { [night.id]: 1 }, pendingSince: {} })
    clock = wed(12)
    expect(planner().evaluate()).toBeNull()
  })

  it(`an item the Session breaks on each time is given up after ${WAKE_TRIES_MAX} wakes, with a line in the log; a new event in it wakes again`, () => {
    const logged: string[] = []
    const wake = new WakePlanner({ now: () => clock, items: () => items, workHours: () => hours, limits: () => limits, ledger, store, log: (message) => logged.push(message) })
    wake.evaluate()
    clock = wed(9)
    const bad = arrive()
    for (let hour = 10; hour < 18; hour++) {
      clock = wed(hour)
      const decision = wake.evaluate()
      if (decision?.type === 'wake') wake.settle(decision.id, NO_ANSWER)
    }
    expect(wakesNoted()).toHaveLength(WAKE_TRIES_MAX)
    expect(logged).toHaveLength(WAKE_TRIES_MAX)
    expect(logged.at(-1)).toContain('given up after')
    clock = thu(10)
    Object.assign(bad, { events: 2, updatedAt: clock })
    expect(wake.evaluate()).toBeNull()
    clock = thu(10) + BATCH_GATHER_MS
    expect(idsOf(wake.evaluate())).toEqual([bad.id])
  })

  /**
   * Lets the clock run to `until` as the loop does (nextCheckAt), and `play` ends each wake a minute after it went. Answers
   * the wakes: when, why, which items and how it ended.
   */
  function run(wake: WakePlanner, until: number, play: (wake: AssistantWake) => WakeEnd): { at: number; reason: string; ids: string[]; answered: boolean }[] {
    const went: ReturnType<typeof run> = []
    for (let looks = 0; clock < until; looks++) {
      if (looks > 1000) throw new Error('the planner spins')
      const decision = wake.evaluate()
      if (decision?.type === 'wake') {
        const at = clock
        clock += MINUTE
        const end = play(decision)
        went.push({ at, reason: decision.reason, ids: decision.items.map((item) => item.id), answered: end.answered })
        wake.settle(decision.id, end)
        continue
      }
      clock = Math.max(clock, Math.min(wake.nextCheckAt() ?? until, until))
    }
    return went
  }
  const ANSWER: WakeEnd = { answered: true }
  const breaksOn = (...bad: AttentionItem[]) => (wake: AssistantWake): WakeEnd => (wake.items.some((item) => bad.some(({ id }) => id === item.id)) ? NO_ANSWER : ANSWER)
  const told = (went: ReturnType<typeof run>, item: AttentionItem): number => went.filter((each) => each.answered && each.ids.includes(item.id)).length

  it.each([0, 1, 2, 3])('a batch that breaks on its item %i goes one by one: the others are told once, only that one is given up', (n) => {
    const wake = planner()
    const four = Array.from({ length: 4 }, () => arrive())
    const bad = four[n]!
    const went = run(wake, wed(18), breaksOn(bad))
    expect(four.map((item) => told(went, item))).toEqual(four.map((item) => (item === bad ? 0 : 1)))
    // Each alone after the first, and no Session after a break before an hour is over.
    expect(went.filter((each) => !each.answered).map((each) => each.ids.length)).toEqual([4, ...Array<number>(WAKE_TRIES_MAX).fill(1)])
    went.forEach((each, i) => i > 0 && !went[i - 1]!.answered && expect(each.at - went[i - 1]!.at).toBeGreaterThanOrEqual(HOUR))
    expect(went.filter((each) => each.answered && each.reason === 'morning')).toHaveLength(1)
    expect(store.read()).toMatchObject({ delivered: { [bad.id]: 1 }, underWay: [], again: {} })
    // The pause ended with the last break: nothing waits for it.
    expect(store.read()?.trouble).toBeUndefined()
  })

  it('what breaks every Session in a row is not on account of the items: none is given up, one goes an hour, and past the tries the day does not count them', () => {
    const wake = planner()
    clock = wed(0, 5)
    const three = [runStopped(), runStopped(), runStopped()]
    const broken = run(wake, thu(3), () => NO_ANSWER)
    expect(broken.length).toBeGreaterThan(24)
    broken.forEach((each, i) => i > 0 && expect(each.at - broken[i - 1]!.at).toBeGreaterThanOrEqual(HOUR))
    expect(wakesNoted().length).toBeLessThan(ASSISTANT_DAILY_WAKE_LIMIT)
    const went = run(wake, thu(8), () => ANSWER)
    expect(three.map((item) => told(went, item))).toEqual([1, 1, 1])
  })

  it('two items that break the Session are both given up once a Session answered for another one', () => {
    const wake = planner()
    const [bad, good, worse] = [arrive(), arrive(), arrive()]
    const went = run(wake, thu(12), breaksOn(bad, worse))
    expect([bad, good, worse].map((item) => told(went, item))).toEqual([0, 1, 0])
    // Only the two are left, and no Session answers: what breaks them may as well be outside.
    expect(Object.keys(store.read()?.again ?? {}).sort()).toEqual([bad.id, worse.id].sort())
    const later = arrive()
    expect(told(run(wake, thu(18), breaksOn(bad, worse)), later)).toBe(1)
    expect(store.read()).toMatchObject({ delivered: { [bad.id]: 1, [worse.id]: 1 }, again: {} })
  })

  it('a night without a network: all that waits is tried together once an hour, the day does not count it, and the morning wake comes', () => {
    const wake = planner()
    const urgent: AttentionItem[] = []
    clock = wed(0)
    for (const minute of [5, 25, 45]) {
      run(wake, wed(0, minute), () => OFFLINE)
      clock = wed(0, minute)
      urgent.push(runStopped())
    }
    const offline = run(wake, wed(8, 30), () => OFFLINE)
    // The last of the three goes at once; from then on one try an hour takes all of them.
    expect(offline.slice(1).map((each) => each.ids.length)).toEqual(Array<number>(7).fill(3))
    expect(wakesNoted()).toHaveLength(3)
    const online = run(wake, wed(8, 55), () => ANSWER)
    expect(online.map((each) => [each.reason, each.ids])).toEqual([['urgent', urgent.map((item) => item.id)]])
    const night = arrive()
    const day = run(wake, wed(12), () => ANSWER)
    expect(day.map((each) => [each.at, each.reason, each.ids])).toEqual([[wed(9), 'morning', [night.id]]])
    expect(wakesNoted()).toHaveLength(5)
  })

  it('a try after an outside cause goes past a used up daily limit; one that breaks counts', () => {
    const wake = planner()
    wake.evaluate()
    clock = wed(3, 10)
    const stop = runStopped()
    wake.settle((wake.evaluate() as AssistantWake).id, OFFLINE)
    for (let n = 1; n < ASSISTANT_DAILY_WAKE_LIMIT; n++) ledger.noteWake(`w${n}`, true)
    const late = runStopped()
    expect(wake.evaluate()).toMatchObject({ type: 'held', verdict: { reason: 'daily-limit' } })
    // Not at midnight: the try goes then.
    expect(wake.nextCheckAt()).toBe(wed(4, 10))
    clock = wed(4, 10)
    const retry = wake.evaluate() as AssistantWake
    expect(idsOf(retry)).toEqual([stop.id, late.id])
    expect(wakesNoted()).toHaveLength(ASSISTANT_DAILY_WAKE_LIMIT)
    wake.settle(retry.id, NO_ANSWER)
    expect(wakesNoted().at(-1)).toEqual({ id: retry.id, urgent: true })
    clock = wed(5, 10)
    expect(wake.evaluate()).toMatchObject({ type: 'held' })
  })

  it('an item the closed list did not help with, told with a message of the user, wakes nothing more; not told, it still does', () => {
    const wake = planner()
    wake.evaluate()
    clock = wed(3, 10)
    const stands = arrive()
    wake.settle((wake.escalate(stands.id) as AssistantWake).id, OFFLINE)
    const refused = wake.userMessage()
    expect(idsOf(refused)).toEqual([stands.id])
    wake.settle(refused.id, OFFLINE)
    expect(store.read()?.escalated).toEqual([stands.id])
    const message = wake.userMessage()
    answered(wake, message)
    expect(store.read()?.escalated).toEqual([])
    expect(run(wake, wed(18), () => ANSWER)).toEqual([])
  })

  it('an item escalated while the Session that tells of it runs, and held by the daily limit, is told with its answer', () => {
    const wake = planner()
    wake.evaluate()
    clock = wed(3, 10)
    const stands = arrive()
    const message = wake.userMessage()
    for (let n = 0; n < ASSISTANT_DAILY_WAKE_LIMIT; n++) ledger.noteWake(`w${n}`, true)
    expect(wake.escalate(stands.id)).toMatchObject({ type: 'held' })
    answered(wake, message)
    expect(store.read()?.escalated).toEqual([])
    expect(run(wake, thu(18), () => ANSWER)).toEqual([])
  })

  it('an answer to a message that carried nothing ends the wait of the others at once', () => {
    const wake = planner()
    wake.evaluate()
    clock = wed(3, 10)
    const [one, two] = [runStopped(), runStopped()]
    wake.settle((wake.evaluate() as AssistantWake).id, NO_ANSWER)
    const message = wake.userMessage()
    expect(idsOf(message)).toEqual([])
    expect(wake.evaluate()).toBeNull()
    answered(wake, message)
    const went = run(wake, wed(3, 20), () => ANSWER)
    expect(went.map((each) => each.ids)).toEqual([[one.id], [two.id]])
  })

  it('a clock that was a day ahead: the pause, the batch and the item that waits count from the clock as it is now', () => {
    const wake = planner()
    clock = thu(10)
    const [stop, pr] = [runStopped(), arrive()]
    wake.settle((wake.evaluate() as AssistantWake).id, OFFLINE)
    clock = wed(10)
    const went = run(wake, wed(18), () => ANSWER)
    expect(went.map((each) => [each.at, each.ids])).toEqual([[wed(11), [stop.id, pr.id]]])
    expect(store.read()?.lastWakeAt).toBe(wed(11))
  })

  it('without the network the tries are not counted: a day later the item still goes', () => {
    const { wake, night, first } = morning()
    wake.settle(first.id, OFFLINE)
    for (let hour = 10; hour < 17; hour++) {
      clock = wed(hour)
      const decision = wake.evaluate()
      expect(idsOf(decision)).toEqual([night.id])
      wake.settle((decision as AssistantWake).id, OFFLINE)
    }
    clock = thu(9)
    expect(idsOf(wake.evaluate())).toEqual([night.id])
  })

  it('a message of the user takes at once what the network or the Limits kept back, never what a Session broke on', () => {
    const { wake, night, first } = morning()
    wake.settle(first.id, OFFLINE)
    const second = wake.userMessage()
    expect(idsOf(second)).toEqual([night.id])
    wake.settle(second.id, NO_ANSWER)
    clock = wed(9, 5)
    expect(idsOf(wake.userMessage())).toEqual([])
    clock = wed(10, 5)
    expect(idsOf(wake.evaluate())).toEqual([night.id])
  })

  it('an event that came during the wake waits as a new one, whatever became of the wake', () => {
    const { wake, night, first } = morning()
    clock = wed(9, 1)
    Object.assign(night, { events: 2, updatedAt: clock })
    expect(wake.evaluate()).toBeNull()
    answered(wake, first)
    clock = wed(9) + BATCH_SPACING_MS
    const batch = wake.evaluate()
    expect([batch, idsOf(batch)]).toEqual([expect.objectContaining({ reason: 'batch' }), [night.id]])
  })

  it('an end the file does not take is known all the same, and the next look writes it', () => {
    const { first } = morning()
    const kept = store
    let full = false
    store = { read: () => kept.read(), write: (state) => (full ? raise() : kept.write(state)) }
    const raise = (): never => {
      throw new Error('EPERM')
    }
    const logged: string[] = []
    clock = wed(10)
    const wake = new WakePlanner({ now: () => clock, items: () => items, workHours: () => hours, limits: () => limits, ledger, store, log: (message) => logged.push(message) })
    const again = wake.evaluate() as AssistantWake
    expect(again.items.map((item) => item.id)).toEqual(first.items.map((item) => item.id))
    full = true
    expect(() => wake.settle(again.id, { answered: true })).not.toThrow()
    expect(kept.read()?.underWay).toHaveLength(1)
    full = false
    clock = wed(12)
    expect(wake.evaluate()).toBeNull()
    expect(kept.read()).toMatchObject({ underWay: [], delivered: { [again.items[0]!.id]: 1 } })
  })

  it('a message of the user goes, with what waits, when the file cannot be written; without it, when the items cannot be read, and forgets nothing', () => {
    clock = wed(23)
    const night = arrive()
    let broken: 'file' | 'items' | null = null
    const logged: string[] = []
    const kept = store
    const raise = (): never => {
      throw new Error('EPERM')
    }
    const wake = new WakePlanner({
      now: () => clock,
      items: () => (broken === 'items' ? raise() : items),
      workHours: () => hours,
      limits: () => limits,
      ledger,
      store: { read: () => kept.read(), write: (state) => (broken === 'file' ? raise() : kept.write(state)) },
      log: (message) => logged.push(message),
    })
    wake.evaluate()
    broken = 'file'
    const message = wake.userMessage()
    expect(idsOf(message)).toEqual([night.id])
    broken = null
    answered(wake, message)
    broken = 'items'
    expect(idsOf(wake.userMessage())).toEqual([])
    expect(kept.read()?.delivered).toEqual({ [night.id]: 1 })
    expect(logged).toEqual([expect.stringContaining('was not written'), expect.stringContaining('could not be read')])
  })
})
