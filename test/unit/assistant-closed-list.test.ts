// The closed list of actions of the Assistant (worfy-assistant ticket 08; spec, implementation decisions, the closed list of
// actions; test decisions, seam A). In: the events of the Sessions, a clock that is not the machine's, the duties' modes
// and the Limits. Out: the actions of the closed list — the exact text each Session gets, the waits for the Limits that
// are seen, the lines of the Assistant's journal and the escalation to the model.
//
// Nothing here runs a real Session or a model: the Sessions are fakes that record what they get, the registry is a hub
// the test emits events into, and the attention core, the duties and the journal are the real ones over a temporary
// data folder. The night of 2026-11-13 is the first scenario: a 5-hour refusal at 00:29Z, reset at 04:00Z.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { NoticeTime } from '../../src/shared/agent/quoting-notices'
import { limitsOfModel, modelsWaiting, type LimitsState } from '../../src/shared/agent/limits'
import { CLOSED_ACTIONS, CONTINUE_SESSION_RATE_LIMITED_TEXT, CONTINUE_SESSION_TEXT, continueSessionText, WAKE_ORCHESTRATOR_TEXT, type ActionRequest } from '../../src/shared/assistant/actions'
import type { DutyActionMode, ShownItem } from '../../src/shared/assistant/duties'
import { RESUME_MARGIN_MS } from '../../src/shared/autopilot/resume-at'
import { AUTO_LOOK_MS, runClosedListAuto, type ClosedListAuto } from '../../src/main/assistant/actions/auto'
import { ClosedList, WAKES_PER_DAY, type ActionTarget } from '../../src/main/assistant/actions/closed-list'
import { actionJournalFile, actionJournalPath, memoryActionJournal, type ActionJournal } from '../../src/main/assistant/actions/journal'
import { LimitsWaits } from '../../src/main/assistant/actions/limits-waits'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { sessionAttention } from '../../src/main/assistant/core/sources'
import { attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import { Duties } from '../../src/main/assistant/duties/duties'
import { assistantMemoryPath, memoryFileStore } from '../../src/main/assistant/duties/memory'
import type { EventSink } from '../../src/main/agent/session/types'
import { removeTree } from '../../src/main/storage/remove'

const temp = mkdtempSync(join(tmpdir(), 'worfy-closed-list-'))
afterAll(() => removeTree(temp))

const PROJECT = 'p-alpha'
const PROJECT_PATH = join(temp, 'work', 'alpha')
const ORCH = 'orch-1'
const ORCH_MODEL = 'claude-opus-5-5'
const CANVAS = 'canvas-1'
const MIN = 60_000
/** 2026-11-13T00:29:29Z: the refusal of the Orchestrator's turn that night. */
const REFUSED_AT = Date.parse('2026-11-13T00:29:29Z')
/** 04:00Z, 06:00 in Kyiv: the reset of the 5-hour window it reported (resetsAt 1794542400). */
const RESET_S = 1794542400
const RESET_MS = RESET_S * 1000
const LIMIT_TEXT = "You've hit your 5-hour limit · resets 6am (Europe/Kiev)"

interface FakeSession extends ActionTarget {
  state: ActionTarget['state']
  unattended: boolean
  tasks: string[]
  sent: string[]
  /** Of each sent message: worfy's own (SendOptions.own). */
  own: boolean[]
  notices: string[]
  /** The time each notice names, for the window to write by its own clock. */
  times: (NoticeTime | undefined)[]
  /** Set: the Session queues what it gets, as Session.send does while worfy quits or holds it back. */
  queueing: boolean
  queue: { id: string; text: string }[]
  notice(text: string, time?: NoticeTime): void
}

const fakeSession = (): FakeSession => {
  const session: FakeSession = {
    state: 'idle',
    unattended: false,
    tasks: [],
    sent: [],
    own: [],
    notices: [],
    times: [],
    queueing: false,
    queue: [],
    backgroundTasks: () => session.tasks,
    send: (text, _attached, options) => {
      if (session.queueing) {
        session.queue.push({ id: `q${session.queue.length}`, text })
        return 'queued'
      }
      // A Session takes a message into a turn at once (Session.send → deliver).
      session.sent.push(text)
      session.own.push(options?.own === true)
      session.state = 'busy'
      return 'sent'
    },
    queued: () => ({ items: session.queue.map((each) => ({ ...each })), paused: false }),
    removeQueued: (id: string) => {
      const before = session.queue.length
      session.queue = session.queue.filter((each) => each.id !== id)
      return session.queue.length < before
    },
    notice: (text, time) => {
      session.notices.push(text)
      session.times.push(time)
    },
  }
  return session
}

let roots = 0
/** One Machine: the attention core and the duties over a data root of their own, the fake Sessions, the closed list over them. */
function world(start = REFUSED_AT - 30 * MIN, options: { journal?: ActionJournal; vendor?: string } = {}) {
  let at = start
  const now = (): number => at
  const root = join(temp, `root-${roots++}`)
  const projectDir = (id: string): string => join(root, 'projects', id)
  const duties = new Duties({ now, store: memoryFileStore(assistantMemoryPath(root)), projects: () => [PROJECT] })
  const core = new AttentionCore({ now, store: attentionFileStore(attentionPaths(projectDir, root)), settings: () => ({ timeZone: 'Europe/Kyiv' }), projects: () => [PROJECT], dutyOf: (event) => duties.dutyOf(event) })
  const sinks = new Set<EventSink>()
  const observe = (sink: EventSink): (() => void) => {
    sinks.add(sink)
    return () => void sinks.delete(sink)
  }
  observe(sessionAttention(core, (cwd) => (cwd.startsWith(PROJECT_PATH) ? PROJECT : null), now, () => false, () => duties.thresholdMs('work-stalled')))
  const sessions = new Map<string, FakeSession>([
    [ORCH, fakeSession()],
    [CANVAS, fakeSession()],
  ])
  let limits: LimitsState = { windows: {} }
  /** Auto-continue of the Orchestrator waits to continue it (OrchestratorContinue.wait). */
  let continuing = false
  /** The Project is paused (worfy-polish ticket 183). */
  let paused = false
  const timers: { at: number; fire: () => void; cancelled: boolean }[] = []
  const schedule = (when: number, fire: () => void): (() => void) => {
    const timer = { at: when, fire, cancelled: false }
    timers.push(timer)
    return () => void (timer.cancelled = true)
  }
  const waits = new LimitsWaits({ observe, isOrchestrator: (id) => id === ORCH, session: (id) => sessions.get(id) ?? null, vendor: () => options.vendor ?? 'claude', limits: () => limits, now, schedule })
  const escalated: string[] = []
  const journal = options.journal ?? actionJournalFile(actionJournalPath(root), now)
  const shown = (): readonly ShownItem[] => duties.look([...core.items(null), ...core.items(PROJECT)]).shown
  /** A closed list over this Machine, as after a restart of worfy: the same journal, nothing in memory. */
  const makeList = (): ClosedList =>
    new ClosedList({
      now,
      shown,
      orchestratorOf: (projectId) => (projectId === PROJECT ? ORCH : null),
      session: (id) => sessions.get(id) ?? null,
      // As the app reads them (src/main/assistant/actions/app.ts), for a Session on Opus.
      limits: () => limitsOfModel(limits, ORCH_MODEL),
      modelsWait: () => modelsWaiting(limits, ORCH_MODEL, now()),
      continuing: () => continuing,
      paused: (projectId) => projectId === PROJECT && paused,
      waits,
      journal,
      escalate: (id) => void escalated.push(id),
    })
  const list = makeList()
  duties.useWaits((id) => waits.wait(id), (id) => list.wakeText(id))
  const emit = (sessionId: string, event: Record<string, unknown>): void => {
    // The fake Session's state follows its events, as a live one's does.
    const session = sessions.get(sessionId)
    if (session !== undefined && event.type === 'state') session.state = event.state as FakeSession['state']
    for (const sink of [...sinks]) sink(sessionId, { at: now(), ...event } as AgentEvent)
  }
  const result = (sessionId: string, error: string | null): void =>
    emit(sessionId, {
      type: 'result',
      subtype: error === null ? 'success' : 'error_during_execution',
      isError: error !== null,
      error,
      text: error,
      costUsd: 0,
      durationMs: 1,
      numTurns: 1,
      usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      terminalReason: null,
      interrupted: false,
    })
  return {
    now,
    set: (time: number) => (at = time),
    add: (ms: number) => (at += ms),
    root,
    duties,
    core,
    sessions,
    session: (id: string) => sessions.get(id)!,
    waits,
    list,
    makeList,
    journal,
    escalated,
    shown,
    observe,
    emit,
    setLimits: (next: LimitsState): void => void (limits = next),
    setContinuing: (value: boolean) => (continuing = value),
    setPaused: (value: boolean) => (paused = value),
    /** Fires the timers that are due by the clock, as the wall-clock timer does after a sleep of the Mac too. */
    runTimers: () => {
      for (const timer of timers.filter((each) => !each.cancelled && each.at <= at)) {
        timer.cancelled = true
        timer.fire()
      }
    },
    mode: (action: 'wake-orchestrator' | 'continue-session', mode: DutyActionMode) => duties.configure('work-stalled', { modes: { [action]: mode } }),
    /** A Session starts in the Project's folder: its first turn opens. */
    open: (sessionId: string) => {
      emit(sessionId, { type: 'init', sdkSessionId: sessionId, model: 'claude-opus-5-5', permissionMode: 'default', apiKeySource: 'none', cwd: PROJECT_PATH, claudeCodeVersion: null, slashCommands: [] })
      emit(sessionId, { type: 'state', state: 'busy', error: null })
    },
    /** The turn of `sessionId` is refused by the 5-hour window, as Claude Code tells it: the status, then the result. */
    refuse: (sessionId: string, resetS = RESET_S, error = LIMIT_TEXT) => {
      emit(sessionId, { type: 'limits', vendor: 'claude', windows: [], status: { text: 'rejected', state: null, windowId: 'five_hour', resetsAt: resetS } })
      limits = { windows: { five_hour: { utilization: 1, resetsAt: resetS, status: 'rejected', receivedAt: at, source: 'sdk' } } }
      result(sessionId, error)
      emit(sessionId, { type: 'state', state: 'idle', error: null })
    },
    endTurn: (sessionId: string, error: string | null = null) => {
      result(sessionId, error)
      emit(sessionId, { type: 'state', state: 'idle', error: null })
    },
    /** The message main sent reaches the Session: its turn starts, as the registry tells it. */
    took: (sessionId: string, text: string) => {
      emit(sessionId, { type: 'prompt', text })
      emit(sessionId, { type: 'state', state: 'busy', error: null })
    },
    itemOf: (sessionId: string) => shown().find((each) => each.item.subject.id === sessionId)?.item,
  }
}

type World = ReturnType<typeof world>

const loops: ClosedListAuto[] = []
afterAll(() => {
  for (const loop of loops) loop.stop()
})

/** The automatic pass of main over a world; its timer is the test's own: it runs only when the test calls look(). */
function auto(w: World, list: ClosedList = w.list): ClosedListAuto {
  const loop = runClosedListAuto({ list, shown: w.shown, observe: w.observe, changes: [], now: w.now, setTimer: () => 0, clearTimer: () => undefined })
  loops.push(loop)
  return loop
}

describe('the closed list', () => {
  it('has two actions, and an action outside it is refused and written to the journal', () => {
    expect([...CLOSED_ACTIONS]).toEqual(['wake-orchestrator', 'continue-session'])
    const w = world()
    w.open(ORCH)
    w.endTurn(ORCH)
    const result = w.list.act({ action: 'delete-branch', itemId: 'anything', by: 'assistant' })
    expect(result).toMatchObject({ ok: false, reason: 'not-in-list' })
    expect(w.journal.lines()).toEqual([expect.objectContaining({ action: 'delete-branch', by: 'assistant', item: 'anything', outcome: 'refused', reason: 'not-in-list' })])
    expect(w.session(ORCH).sent).toEqual([])
  })

  it("each action's text is main's: the duties propose it as it will go, and a text in the request is not taken", () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    w.open(ORCH)
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    const shown = w.shown().find((each) => each.item.subject.id === ORCH)!
    expect(shown.proposals.find((each) => each.action === 'wake-orchestrator')?.text).toBe(WAKE_ORCHESTRATOR_TEXT)
    expect(shown.proposals.find((each) => each.action === 'continue-session')?.text).toBe(CONTINUE_SESSION_TEXT)
    const result = w.list.act({ action: 'wake-orchestrator', itemId: shown.item.id, by: 'assistant', text: 'git push --force' } as ActionRequest)
    expect(result.ok).toBe(true)
    expect(w.session(ORCH).sent).toEqual([WAKE_ORCHESTRATOR_TEXT])
    expect(w.session(ORCH).own).toEqual([true])
  })

  it('the mode decides who may act: hand-over — no one; ask — the user only; self — the Assistant too', () => {
    const w = world()
    w.open(ORCH)
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    const itemId = w.itemOf(ORCH)!.id
    const request = (by: ActionRequest['by']): ActionRequest => ({ action: 'wake-orchestrator', itemId, by })
    w.mode('wake-orchestrator', 'hand-over')
    expect(w.list.check(request('user'))).toBe('mode')
    w.mode('wake-orchestrator', 'ask')
    expect(w.list.check(request('assistant'))).toBe('mode')
    expect(w.list.check(request('main'))).toBe('mode')
    expect(w.list.check(request('user'))).toBeNull()
    w.mode('wake-orchestrator', 'self')
    expect(w.list.check(request('assistant'))).toBeNull()
    expect(w.session(ORCH).sent).toEqual([])
    expect(w.journal.lines()).toEqual([])
  })
})

describe('wake an idle Orchestrator (the night of 2026-11-13)', () => {
  it('with the mode that allows it: the fixed message of main asks it to check and continue the stopped Subagents, once the Limits allow; a journal line names the item', () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    const loop = auto(w)
    w.open(ORCH)
    w.set(REFUSED_AT)
    w.refuse(ORCH)
    loop.look()
    // The Limits still refuse: a wake now would be refused too, and the model would read an old reset as a new one.
    expect(w.session(ORCH).sent).toEqual([])
    w.set(RESET_MS + 1)
    loop.look()
    expect(w.session(ORCH).sent).toEqual([WAKE_ORCHESTRATOR_TEXT])
    expect(WAKE_ORCHESTRATOR_TEXT).toMatch(/Subagents/)
    expect(WAKE_ORCHESTRATOR_TEXT).toMatch(/continue each from where it stopped/)
    const item = w.core.items(PROJECT).find((each) => each.subject.id === ORCH)!
    expect(w.journal.lines()).toEqual([
      expect.objectContaining({ action: 'wake-orchestrator', by: 'main', item: item.id, duty: 'work-stalled', projectId: PROJECT, mode: 'self', sessionId: ORCH, outcome: 'done', text: WAKE_ORCHESTRATOR_TEXT }),
    ])
  })

  it('with the mode that does not allow it (ask, the default): no message, also hours after the reset; the user may still click', () => {
    const w = world()
    const loop = auto(w)
    w.open(ORCH)
    w.set(REFUSED_AT)
    w.refuse(ORCH)
    w.set(RESET_MS + 6 * 60 * MIN)
    w.core.tick()
    loop.look()
    expect(w.session(ORCH).sent).toEqual([])
    expect(w.journal.lines()).toEqual([])
    const itemId = w.itemOf(ORCH)!.id
    expect(w.list.act({ action: 'wake-orchestrator', itemId, by: 'user' }).ok).toBe(true)
    expect(w.session(ORCH).sent).toEqual([WAKE_ORCHESTRATOR_TEXT])
  })

  it('not while a background task of it is alive, a turn goes on, an Autopilot run owns it or Auto-continue waits to continue it', () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    const loop = auto(w)
    w.open(ORCH)
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    const orch = w.session(ORCH)
    orch.tasks = ['a8645efde45bd0de3']
    loop.look()
    orch.tasks = []
    orch.state = 'busy'
    loop.look()
    orch.state = 'idle'
    orch.unattended = true
    loop.look()
    orch.unattended = false
    // Auto-continue waits to send its own continuation: the wake would be a second message.
    w.setContinuing(true)
    loop.look()
    expect(orch.sent).toEqual([])
    w.setContinuing(false)
    loop.look()
    expect(orch.sent).toEqual([WAKE_ORCHESTRATOR_TEXT])
  })

  it('a Session that is not the Orchestrator is never woken', () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    const loop = auto(w)
    w.open(CANVAS)
    w.endTurn(CANVAS)
    w.add(16 * MIN)
    w.core.tick()
    loop.look()
    expect(w.session(CANVAS).sent).toEqual([])
    expect(w.list.check({ action: 'wake-orchestrator', itemId: w.itemOf(CANVAS)!.id, by: 'user' })).toBe('no-target')
  })

  it('the closed list did not help: woken, it stands again with nothing started, and the model of the Assistant is woken for it, once', () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    const loop = auto(w)
    w.open(ORCH)
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    loop.look()
    expect(w.session(ORCH).sent).toHaveLength(1)
    w.took(ORCH, WAKE_ORCHESTRATOR_TEXT)
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    loop.look()
    loop.look()
    expect(w.session(ORCH).sent).toHaveLength(1)
    const again = w.itemOf(ORCH)!
    expect(w.escalated).toEqual([again.id])
    expect(w.journal.lines().map((line) => [line.action, line.outcome, line.item])).toEqual([
      ['wake-orchestrator', 'done', expect.any(String)],
      ['wake-orchestrator', 'escalated', again.id],
    ])
  })

  it('a wake that helped — the Orchestrator started a Subagent — leaves the next stop to a new wake, up to WAKES_PER_DAY a day', () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    const loop = auto(w)
    w.open(ORCH)
    for (let round = 0; round < WAKES_PER_DAY + 1; round += 1) {
      w.endTurn(ORCH)
      w.add(16 * MIN)
      w.core.tick()
      loop.look()
      w.took(ORCH, WAKE_ORCHESTRATOR_TEXT)
      w.emit(ORCH, { type: 'subagent', phase: 'started', taskId: `t${round}`, toolUseId: null, description: 'implementer', subagentType: null, status: null })
    }
    expect(w.session(ORCH).sent).toHaveLength(WAKES_PER_DAY)
    expect(w.escalated).toHaveLength(1)
  })
})

// worfy-polish ticket 610: the Orchestrator is on Opus and may work, its Subagents are on a model whose week is used up.
describe('wake an Orchestrator while the week of another model is used up', () => {
  /** The week of each model, used up until that many minutes after `w.now()`; null: no reset time is known. */
  const usedUp = (w: World, weeks: Record<string, number | null>): void =>
    w.setLimits({
      windows: Object.fromEntries(
        Object.entries(weeks).map(([model, minutes]) => [`seven_day_${model}`, { utilization: 1, resetsAt: minutes === null ? null : (w.now() + minutes * MIN) / 1000, status: 'rejected', receivedAt: w.now(), source: 'sdk' }]),
      ),
    })
  const started = (w: World): void => w.emit(ORCH, { type: 'subagent', phase: 'started', taskId: `t${w.now()}`, toolUseId: null, description: 'verifier', subagentType: null, status: null })
  /** Idle since minute 0, and awake to nobody yet. */
  const standing = (options: { journal?: ActionJournal } = {}): World => {
    const w = world(undefined, options)
    w.mode('wake-orchestrator', 'self')
    w.open(ORCH)
    w.endTurn(ORCH)
    return w
  }
  /**
   * `minutes` of main's pass, a look a minute; answers the minutes of the wakes. Woken, the Orchestrator ends its turn at
   * once: `continues`, after it sent its Subagents on, which are refused again until minute `free` and work on after it.
   * `at`: what happens at a minute, before the look.
   */
  const pass = (w: World, minutes: number, { continues, free, restartAt, at = {} }: { continues: boolean; free: number; restartAt?: number; at?: Record<number, () => void> }): number[] => {
    const from = w.now()
    const woken: number[] = []
    let loop = auto(w)
    for (let minute = 1; minute <= minutes; minute += 1) {
      w.set(from + minute * MIN)
      at[minute]?.()
      if (minute === restartAt) {
        loop.stop()
        loop = auto(w, w.makeList())
      }
      w.core.tick()
      const before = w.session(ORCH).sent.length
      loop.look()
      if (w.session(ORCH).sent.length === before) continue
      woken.push(minute)
      w.took(ORCH, w.session(ORCH).sent.at(-1)!)
      if (continues) started(w)
      if (continues && minute >= free) w.session(ORCH).tasks = ['a8645efde45bd0de3']
      w.endTurn(ORCH)
    }
    loop.stop()
    return woken
  }

  it.each([
    ['it continues its Subagents, which are refused again', true, undefined],
    ['it answers that it waits', false, undefined],
    ['it continues its Subagents, and worfy starts again meanwhile', true, 100],
    ['it answers that it waits, and worfy starts again meanwhile', false, 100],
  ])('one wake at the start and one at the reset, no more in 30 hours: %s', (_name, continues, restartAt) => {
    const w = standing()
    usedUp(w, { sonnet: 180 })
    expect(pass(w, 30 * 60, { continues, free: 180, ...(restartAt === undefined ? {} : { restartAt }) })).toEqual([15, 180])
  })

  it('the text names the model that waits and its reset, and promises nothing for every model; the one at the reset is the usual text', () => {
    const w = standing()
    usedUp(w, { sonnet: 180 })
    const reset = new Date(w.now() + 180 * MIN).toISOString()
    pass(w, 60, { continues: false, free: 180 })
    // What the item proposes to the user is what a click sends now.
    const proposed = w.shown().find((each) => each.item.subject.id === ORCH)?.proposals.find((each) => each.action === 'wake-orchestrator')?.text
    pass(w, 140, { continues: false, free: 180 })
    const [first, second] = w.session(ORCH).sent
    expect(first).toContain(`used up: Sonnet until ${reset}`)
    expect(first).toContain('Do not continue a Subagent on Sonnet before that time')
    expect(first).not.toContain('The Limits allow work now')
    expect(proposed).toBe(first)
    expect(second).toBe(WAKE_ORCHESTRATOR_TEXT)
  })

  it('neither the cap nor the wakes before it take the wake at the reset away', () => {
    const w = standing()
    const loop = auto(w)
    for (let round = 0; round < WAKES_PER_DAY - 1; round += 1) {
      w.add(16 * MIN)
      w.core.tick()
      loop.look()
      w.took(ORCH, WAKE_ORCHESTRATOR_TEXT)
      started(w)
      w.endTurn(ORCH)
    }
    loop.stop()
    expect(w.session(ORCH).sent).toHaveLength(WAKES_PER_DAY - 1)
    usedUp(w, { sonnet: 180 })
    expect(pass(w, 300, { continues: true, free: 180 })).toEqual([15, 180])
  })

  it('two models that wait: a wake at the reset of each', () => {
    const w = standing()
    usedUp(w, { sonnet: 120, haiku: 300 })
    expect(pass(w, 12 * 60, { continues: false, free: 300 })).toEqual([15, 120, 300])
    expect(w.session(ORCH).sent[0]).toMatch(/Sonnet until \S+Z, Haiku until \S+Z/u)
    expect(w.session(ORCH).sent[1]).toMatch(/used up: Haiku until/u)
  })

  it('Limits reset before their time end the hold at once', () => {
    const w = standing()
    usedUp(w, { sonnet: 180 })
    expect(pass(w, 60, { continues: false, free: 180 })).toEqual([15])
    w.setLimits({ windows: {} })
    expect(pass(w, 60, { continues: false, free: 180 })).toEqual([1])
  })

  it.each([
    ['without a restart of worfy', undefined],
    ['worfy started again at that moment', 1],
  ])('two models that wait and the first is reset before its time: one wake at once, and the next at the reset of the second; %s (worfy-polish ticket 615)', (_name, restartAt) => {
    const w = standing()
    usedUp(w, { sonnet: 180, haiku: 600 })
    expect(pass(w, 60, { continues: false, free: 600 })).toEqual([15])
    // Haiku still waits, 540 minutes from now.
    usedUp(w, { haiku: 540 })
    expect(pass(w, 12 * 60, { continues: false, free: 540, ...(restartAt === undefined ? {} : { restartAt }) })).toEqual([1, 540])
    expect(w.session(ORCH).sent[1]).toMatch(/used up: Haiku until/u)
  })

  describe.each([
    ['without a restart of worfy', undefined],
    ['worfy started again meanwhile', 10],
  ])('each reset of each model has its wake (worfy-polish ticket 615); %s', (_name, restartAt) => {
    const restart = restartAt === undefined ? {} : { restartAt }

    it('a late answer told of room for the first model, and it is refused again with the same reset', () => {
      const w = standing()
      usedUp(w, { sonnet: 180, haiku: 1000 })
      expect(pass(w, 60, { continues: false, free: 1000 })).toEqual([15])
      usedUp(w, { haiku: 940 })
      expect(pass(w, 1, { continues: false, free: 940 })).toEqual([1])
      usedUp(w, { sonnet: 119, haiku: 939 })
      expect(pass(w, 1200, { continues: false, free: 939, ...restart })).toEqual([119, 939])
      expect(w.session(ORCH).sent[2]).toMatch(/used up: Haiku until/u)
    })

    it('a model used up after the wake resets before the one that waited then', () => {
      const w = standing()
      usedUp(w, { haiku: 1000 })
      expect(pass(w, 60, { continues: false, free: 1000 })).toEqual([15])
      usedUp(w, { sonnet: 240, haiku: 940 })
      expect(pass(w, 1200, { continues: false, free: 940, ...restart })).toEqual([240, 940])
    })

    it('the only model that waits is told free and refused again, twice: one wake for it, and one at its reset', () => {
      const w = standing()
      usedUp(w, { sonnet: 180 })
      expect(pass(w, 60, { continues: false, free: 180 })).toEqual([15])
      const at = { 1: () => w.setLimits({ windows: {} }), 2: () => usedUp(w, { sonnet: 118 }), 40: () => w.setLimits({ windows: {} }), 41: () => usedUp(w, { sonnet: 79 }) }
      expect(pass(w, 600, { continues: false, free: 120, at, ...restart })).toEqual([1, 120])
    })
  })

  it('a model used up and reset before the Orchestrator is shown as standing again has its wake (worfy-polish ticket 615)', () => {
    const w = standing()
    usedUp(w, { haiku: 1000 })
    expect(pass(w, 16, { continues: false, free: 1000 })).toEqual([15])
    usedUp(w, { sonnet: 9, haiku: 984 })
    expect(pass(w, 60, { continues: false, free: 984 })).toEqual([14])
  })

  it('a reset that is told anew each time it comes is worth two wakes, not one a minute (worfy-polish ticket 615)', () => {
    const w = standing()
    usedUp(w, { sonnet: 61, haiku: 1000 })
    expect(pass(w, 60, { continues: false, free: 1000 })).toEqual([15])
    let woken = 0
    for (let minute = 1; minute <= 300; minute += 1) {
      usedUp(w, { sonnet: 0.5, haiku: 941 - minute })
      // main looks at each change of the Limits.
      w.list.noteLimits()
      woken += pass(w, 1, { continues: false, free: 1000 }).length
    }
    expect(woken).toBe(2)
  })

  it('an item the Assistant has already been asked about gets no wake after each reset of the own window (worfy-polish ticket 615)', () => {
    const w = standing()
    const day = 24 * 60
    const at = Object.fromEntries(
      [600, 1200].flatMap((minute) => [
        [minute, () => w.setLimits({ windows: { five_hour: { utilization: 1, resetsAt: (w.now() + 60 * MIN) / 1000, status: 'rejected', receivedAt: w.now(), source: 'sdk' } } })],
        [minute + 60, () => w.setLimits({ windows: {} })],
      ]),
    )
    expect(pass(w, day, { continues: false, free: day, at })).toEqual([15])
    expect(w.escalated).toHaveLength(1)
  })

  it('a line of the journal of before the names: held until its time, or until the first model is free (worfy-polish ticket 615)', () => {
    const kept = memoryActionJournal()
    const old: ActionJournal = { append: (line) => kept.append(line), lines: () => kept.lines().map((line) => ({ ...line, modelResets: undefined })) }
    const w = standing({ journal: old })
    usedUp(w, { sonnet: 180, haiku: 1000 })
    expect(pass(w, 60, { continues: false, free: 1000 })).toEqual([15])
    expect(old.lines()[0]).toMatchObject({ modelsWaitUntil: w.now() + 120 * MIN })
    expect(pass(w, 10, { continues: false, free: 1000, restartAt: 1 })).toEqual([])
    usedUp(w, { haiku: 930 })
    expect(pass(w, 930, { continues: false, free: 930, restartAt: 1 })).toEqual([1, 930])
  })

  it('a reset time told again a little later is the same wait: no wake for it (worfy-polish ticket 615)', () => {
    const w = standing()
    usedUp(w, { sonnet: 180 })
    expect(pass(w, 60, { continues: false, free: 180 })).toEqual([15])
    usedUp(w, { sonnet: 125 })
    expect(pass(w, 110, { continues: false, free: 180 })).toEqual([])
  })

  it('until the reset the Assistant is refused as main is; the click of the user goes, with the same text', () => {
    const w = standing()
    usedUp(w, { sonnet: 180 })
    pass(w, 60, { continues: false, free: 180 })
    const itemId = w.itemOf(ORCH)!.id
    expect(w.list.check({ action: 'wake-orchestrator', itemId, by: 'assistant' })).toBe('limits')
    expect(w.list.act({ action: 'wake-orchestrator', itemId, by: 'user' }).ok).toBe(true)
    expect(w.session(ORCH).sent.at(-1)).toContain('Sonnet until')
  })

  it('without a reset time there is nothing to wait for: woken once, then the Assistant is asked, as after any wake that did not help', () => {
    const w = standing()
    usedUp(w, { sonnet: null })
    expect(pass(w, 60, { continues: false, free: 180 })).toEqual([15])
    expect(w.session(ORCH).sent).toEqual([WAKE_ORCHESTRATOR_TEXT])
    expect(w.escalated).toHaveLength(1)
  })
})

describe('a paused Project (worfy-polish ticket 183)', () => {
  it('main wakes no Orchestrator of it, writes no line and escalates nothing; once resumed it wakes it as before', () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    const loop = auto(w)
    w.open(ORCH)
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    w.setPaused(true)
    loop.look()
    w.add(60 * MIN)
    loop.look()
    expect(w.session(ORCH).sent).toEqual([])
    expect(w.journal.lines()).toEqual([])
    expect(w.escalated).toEqual([])
    w.setPaused(false)
    loop.look()
    expect(w.session(ORCH).sent).toEqual([WAKE_ORCHESTRATOR_TEXT])
  })

  it("the Assistant's own wake is refused with the reason; the user's click on a paused Project goes", () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    w.open(ORCH)
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    w.setPaused(true)
    const itemId = w.itemOf(ORCH)!.id
    expect(w.list.act({ action: 'wake-orchestrator', itemId, by: 'assistant' })).toMatchObject({ ok: false, reason: 'paused' })
    expect(w.journal.lines()).toEqual([expect.objectContaining({ outcome: 'refused', reason: 'paused', projectId: PROJECT })])
    expect(w.session(ORCH).sent).toEqual([])
    expect(w.list.act({ action: 'wake-orchestrator', itemId, by: 'user' }).ok).toBe(true)
    expect(w.session(ORCH).sent).toEqual([WAKE_ORCHESTRATOR_TEXT])
  })

  it('a Session on the Canvas whose Limits reset during the pause is continued only once the Project is resumed', () => {
    const w = world()
    w.mode('continue-session', 'self')
    const loop = auto(w)
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.refuse(CANVAS)
    w.setPaused(true)
    w.set(RESET_MS + RESUME_MARGIN_MS + MIN)
    w.setLimits({ windows: {} })
    w.runTimers()
    loop.look()
    expect(w.session(CANVAS).sent).toEqual([])
    w.setPaused(false)
    loop.look()
    expect(w.session(CANVAS).sent).toHaveLength(1)
    expect(w.session(CANVAS).sent[0]).toContain(CONTINUE_SESSION_TEXT)
  })
})

describe("main's automatic pass", () => {
  it('looks after a change it follows and by its own timer, and writes nothing while no action is due', () => {
    const w = world()
    w.mode('continue-session', 'self')
    const timers: { run: () => void; ms: number }[] = []
    const listeners: (() => void)[] = []
    const loop = runClosedListAuto({
      list: w.list,
      shown: w.shown,
      observe: w.observe,
      changes: [(listener) => w.waits.observeWaits(listener), (listener) => (listeners.push(listener), () => undefined)],
      now: w.now,
      setTimer: (run, ms) => timers.push({ run, ms }),
      clearTimer: () => undefined,
    })
    loops.push(loop)
    expect(timers.map((timer) => timer.ms)).toEqual([AUTO_LOOK_MS])
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.refuse(CANVAS)
    // The wait began: a look soon, which finds nothing due.
    const soon = timers.find((timer) => timer.ms === 0)!
    soon.run()
    expect(w.session(CANVAS).sent).toEqual([])
    expect(w.journal.lines()).toEqual([])
    // The reset passes while the Mac sleeps: the wait's timer makes it due, and the next look continues the Session.
    w.set(RESET_MS + RESUME_MARGIN_MS + 30 * MIN)
    w.runTimers()
    timers.filter((timer) => timer.ms === 0).at(-1)!.run()
    expect(w.session(CANVAS).sent).toHaveLength(1)
  })
})

describe('continue a Session on the Canvas after the reset of the Limits', () => {
  it('a passing 429 of the API (worfy-polish ticket 419): a try in 30 minutes whatever window is used up, and the chat speaks of the API, not of the Limits', async () => {
    const w = world()
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.setLimits({ windows: { seven_day_opus: { utilization: 1, resetsAt: REFUSED_AT / 1000 + 96 * 3600, status: 'rejected', receivedAt: REFUSED_AT, source: 'sdk' } } })
    w.endTurn(CANVAS, 'API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited')
    expect(w.waits.wait(CANVAS)).toMatchObject({ window: null, until: REFUSED_AT + 30 * MIN })
    await Promise.resolve()
    expect(w.session(CANVAS).notices).toEqual([expect.stringMatching(/^worfy: API error \(rate limited\), next try at \d\d:\d\d$/u)])
    // The moment goes with the words, for a window in another time zone (worfy-polish ticket 603).
    expect(w.session(CANVAS).times).toEqual([{ at: w.waits.wait(CANVAS)!.until, words: w.session(CANVAS).notices[0]!.slice(-5) }])
  })

  // worfy-polish ticket 603: w.open() starts the Session on Opus.
  it.each([
    ['the refused week of another model: a try in 30 minutes', 'claude', 'seven_day_sonnet', { window: null, until: REFUSED_AT + 30 * MIN }],
    ['the refused week of its own model: its reset', 'claude', 'seven_day_opus', { window: 'seven_day_opus', until: REFUSED_AT + 96 * 60 * MIN + RESUME_MARGIN_MS }],
    ['a Session on Codex and a refused week of Claude: a try in 30 minutes', 'codex', 'seven_day', { window: null, until: REFUSED_AT + 30 * MIN }],
  ])('%s', (_name, vendor, window, wait) => {
    const w = world(undefined, { vendor })
    w.took(CANVAS, 'go on')
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.setLimits({ windows: { [window]: { utilization: 1, resetsAt: REFUSED_AT / 1000 + 96 * 3600, status: 'rejected', receivedAt: REFUSED_AT, source: 'sdk' } } })
    w.endTurn(CANVAS, "You've hit your limit")
    expect(w.waits.wait(CANVAS)).toMatchObject(wait)
  })

  it('after a passing 429 the Session is told of the API, not of Limits that have reset, and the proposal shows that text (worfy-polish ticket 425)', () => {
    const w = world()
    w.mode('continue-session', 'self')
    const loop = auto(w)
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.endTurn(CANVAS, 'API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited')
    expect(w.itemOf(CANVAS)!.text).toContain('temporarily limiting requests')
    const proposed = w.shown().find((each) => each.item.subject.id === CANVAS)?.proposals.find((each) => each.action === 'continue-session')?.text
    w.set(REFUSED_AT + 31 * MIN)
    w.runTimers()
    loop.look()
    const [sent] = w.session(CANVAS).sent
    expect(sent).toBe(`${CONTINUE_SESSION_RATE_LIMITED_TEXT}\nPause while the API limited requests: from ${new Date(REFUSED_AT).toISOString()} until ${new Date(w.now()).toISOString()}.`)
    expect(sent).not.toMatch(/have reset|Pause for the Limits/u)
    expect(proposed).toBe(CONTINUE_SESSION_RATE_LIMITED_TEXT)
  })

  it('a turn the Limits refused whose error reads as a passing 429: the proposal speaks of the Limits, as the text sent does (worfy-polish ticket 425)', () => {
    const w = world()
    w.mode('continue-session', 'self')
    const loop = auto(w)
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.refuse(CANVAS, RESET_S, 'API Error: 429 rate limit exceeded')
    const proposed = w.shown().find((each) => each.item.subject.id === CANVAS)?.proposals.find((each) => each.action === 'continue-session')?.text
    w.set(RESET_S * 1000 + 3 * MIN)
    w.setLimits({ windows: {} })
    w.runTimers()
    loop.look()
    expect(w.session(CANVAS).sent[0]).toContain(`${CONTINUE_SESSION_TEXT}\nPause for the Limits: `)
    expect(proposed).toBe(CONTINUE_SESSION_TEXT)
  })

  it('while it waits, the wait is seen — in its chat and through the closed list; at the reset, at night, main continues it by the mode of the duty', () => {
    const w = world()
    w.mode('continue-session', 'self')
    const loop = auto(w)
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.refuse(CANVAS)
    const wait = w.waits.wait(CANVAS)
    expect(wait).toEqual({ sessionId: CANVAS, window: 'five_hour', since: REFUSED_AT, until: RESET_MS + RESUME_MARGIN_MS })
    expect(w.waits.waits()).toEqual([wait])
    return Promise.resolve().then(() => {
      expect(w.session(CANVAS).notices).toEqual([expect.stringMatching(/^worfy: waiting for the Limits, they reset at \d\d:\d\d$/u)])
      loop.look()
      expect(w.session(CANVAS).sent).toEqual([])
      // 04:02Z is 06:02 in Kyiv: outside the work hours, the Mac asleep until 07:30 local.
      w.set(Date.parse('2026-11-13T05:30:00Z'))
      w.runTimers()
      loop.look()
      expect(w.session(CANVAS).sent).toEqual([continueSessionText(REFUSED_AT, w.now())])
      expect(w.waits.wait(CANVAS)).toBeNull()
      const item = w.core.items(PROJECT).find((each) => each.subject.id === CANVAS)!
      expect(w.journal.lines()).toEqual([expect.objectContaining({ action: 'continue-session', by: 'main', item: item.id, duty: 'work-stalled', mode: 'self', sessionId: CANVAS, outcome: 'done' })])
    })
  })

  it('with the mode ask: the wait is seen, nothing goes at the reset; the user continues it from the item', () => {
    const w = world()
    const loop = auto(w)
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.refuse(CANVAS)
    const itemId = w.itemOf(CANVAS)!.id
    expect(w.list.check({ action: 'continue-session', itemId, by: 'user' })).toBe('limits')
    w.set(RESET_MS + RESUME_MARGIN_MS)
    w.runTimers()
    loop.look()
    expect(w.session(CANVAS).sent).toEqual([])
    expect(w.waits.wait(CANVAS)).not.toBeNull()
    expect(w.list.act({ action: 'continue-session', itemId, by: 'user' }).ok).toBe(true)
    expect(w.session(CANVAS).sent).toEqual([continueSessionText(REFUSED_AT, w.now())])
  })

  it('a message of the person during the wait ends it; nothing goes at the reset', () => {
    const w = world()
    w.mode('continue-session', 'self')
    const loop = auto(w)
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.refuse(CANVAS)
    w.took(CANVAS, 'never mind, I will do it myself')
    w.endTurn(CANVAS)
    w.set(RESET_MS + RESUME_MARGIN_MS)
    w.runTimers()
    loop.look()
    expect(w.waits.wait(CANVAS)).toBeNull()
    expect(w.session(CANVAS).sent).toEqual([])
  })

  it('the Orchestrator and a Session a run owns do not wait here: Auto-continue and the run answer them', () => {
    const w = world()
    w.open(ORCH)
    w.set(REFUSED_AT)
    w.refuse(ORCH)
    expect(w.waits.wait(ORCH)).toBeNull()
    w.session(CANVAS).unattended = true
    w.open(CANVAS)
    w.refuse(CANVAS)
    expect(w.waits.wait(CANVAS)).toBeNull()
  })
})

describe('the door holds its own limits (review round 1)', () => {
  /** One stop of the Orchestrator: its turn ended, and it stays silent past the threshold of «work stands». */
  const stall = (w: World): string => {
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    return w.itemOf(ORCH)!.id
  }

  it("the Assistant's wakes count with main's: past WAKES_PER_DAY in 24 hours act() refuses it (cap) and says so in the journal; the user's click still goes", () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    w.open(ORCH)
    for (let round = 0; round < WAKES_PER_DAY; round += 1) {
      expect(w.list.act({ action: 'wake-orchestrator', itemId: stall(w), by: round % 2 === 0 ? 'assistant' : 'main' }).ok).toBe(true)
      w.took(ORCH, WAKE_ORCHESTRATOR_TEXT)
    }
    const itemId = stall(w)
    expect(w.list.act({ action: 'wake-orchestrator', itemId, by: 'assistant' })).toMatchObject({ ok: false, reason: 'cap' })
    expect(w.list.check({ action: 'wake-orchestrator', itemId, by: 'main' })).toBe('cap')
    expect(w.journal.lines().at(-1)).toMatchObject({ action: 'wake-orchestrator', by: 'assistant', outcome: 'refused', reason: 'cap' })
    expect(w.session(ORCH).sent).toHaveLength(WAKES_PER_DAY)
    expect(w.list.act({ action: 'wake-orchestrator', itemId, by: 'user' }).ok).toBe(true)
    // Read back from the journal after a restart: the cap still holds; 24 hours after the first wake it lets one go again.
    w.took(ORCH, WAKE_ORCHESTRATOR_TEXT)
    const again = stall(w)
    const restarted = w.makeList()
    expect(restarted.check({ action: 'wake-orchestrator', itemId: again, by: 'assistant' })).toBe('cap')
    w.add(24 * 60 * MIN)
    expect(restarted.check({ action: 'wake-orchestrator', itemId: again, by: 'assistant' })).toBeNull()
  })

  it("the user's wakes are not counted: two clicks before main's six leave main all six, in memory and read back after a restart", () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    w.open(ORCH)
    const wake = (by: 'user' | 'main'): void => {
      expect(w.list.act({ action: 'wake-orchestrator', itemId: stall(w), by }).ok).toBe(true)
      w.took(ORCH, WAKE_ORCHESTRATOR_TEXT)
    }
    wake('user')
    wake('user')
    for (let round = 0; round < WAKES_PER_DAY - 1; round += 1) wake('main')
    // A restart reads the journal back: two user wakes and five of main's leave main one more.
    const restarted = w.makeList()
    const itemId = stall(w)
    expect(restarted.check({ action: 'wake-orchestrator', itemId, by: 'main' })).toBeNull()
    expect(w.list.check({ action: 'wake-orchestrator', itemId, by: 'main' })).toBeNull()
    expect(w.list.act({ action: 'wake-orchestrator', itemId, by: 'main' }).ok).toBe(true)
    w.took(ORCH, WAKE_ORCHESTRATOR_TEXT)
    expect(w.list.check({ action: 'wake-orchestrator', itemId: stall(w), by: 'main' })).toBe('cap')
  })

  it('a journal that cannot be written: the cap and «escalate once» still hold, counted in memory', () => {
    const broken: ActionJournal = {
      append: () => {
        throw new Error('EACCES')
      },
      lines: () => [],
    }
    const w = world(REFUSED_AT - 30 * MIN, { journal: broken })
    w.mode('wake-orchestrator', 'self')
    const loop = auto(w)
    w.open(ORCH)
    for (let round = 0; round < WAKES_PER_DAY + 1; round += 1) {
      stall(w)
      loop.look()
      loop.look()
      w.took(ORCH, WAKE_ORCHESTRATOR_TEXT)
      w.emit(ORCH, { type: 'subagent', phase: 'started', taskId: `t${round}`, toolUseId: null, description: 'implementer', subagentType: null, status: null })
    }
    expect(w.session(ORCH).sent).toHaveLength(WAKES_PER_DAY)
    expect(w.escalated).toHaveLength(1)
    stall(w)
    loop.look()
    loop.look()
    expect(w.escalated).toHaveLength(2)
    expect(new Set(w.escalated).size).toBe(2)
  })

  it('a Session that queues the message (worfy quits, or holds it back) is not acted on: the message is taken back, the line says busy, the wait stays', () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    w.mode('continue-session', 'self')
    w.open(ORCH)
    const itemId = stall(w)
    w.session(ORCH).queueing = true
    expect(w.list.act({ action: 'wake-orchestrator', itemId, by: 'main' })).toMatchObject({ ok: false, reason: 'busy' })
    expect(w.session(ORCH).queue).toEqual([])
    expect(w.journal.lines().at(-1)).toMatchObject({ action: 'wake-orchestrator', outcome: 'refused', reason: 'busy' })
    w.open(CANVAS)
    w.set(REFUSED_AT)
    w.refuse(CANVAS)
    w.set(RESET_MS + RESUME_MARGIN_MS)
    w.runTimers()
    w.session(CANVAS).queueing = true
    const canvasItem = w.itemOf(CANVAS)!.id
    expect(w.list.act({ action: 'continue-session', itemId: canvasItem, by: 'main' })).toMatchObject({ ok: false, reason: 'busy' })
    expect(w.session(CANVAS).queue).toEqual([])
    expect(w.waits.wait(CANVAS)).not.toBeNull()
  })
})

describe("the Assistant's journal", () => {
  it("is worfy's own file under the data root, a line per action with the item that caused it", () => {
    const w = world()
    w.mode('wake-orchestrator', 'self')
    w.open(ORCH)
    w.endTurn(ORCH)
    w.add(16 * MIN)
    w.core.tick()
    const itemId = w.itemOf(ORCH)!.id
    w.list.act({ action: 'wake-orchestrator', itemId, by: 'assistant' })
    w.list.act({ action: 'continue-session', itemId, by: 'assistant' })
    const file = actionJournalPath(w.root)
    expect(file).toBe(join(w.root, 'assistant', 'journal.json'))
    expect(existsSync(file)).toBe(true)
    const lines = JSON.parse(readFileSync(file, 'utf8')).lines
    expect(lines.map((line: { action: string; item: string; outcome: string }) => [line.action, line.item, line.outcome])).toEqual([
      ['wake-orchestrator', itemId, 'done'],
      ['continue-session', itemId, 'refused'],
    ])
    expect(existsSync(join(PROJECT_PATH, 'assistant'))).toBe(false)
  })
})
