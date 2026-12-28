// The rules of the continuation after a restart of worfy (worfy-continuity ticket 05, src/main/agent/continuity.ts):
// the hour and the cap, the turn the restart cut off (only its calls count for the unknown side effects of ticket
// 16), the Subagents that became Interrupted with it and their Tickets, whether the previous process of a Session
// was left by the worfy that died (its parent is gone) on macOS and on Windows, whether the restart was an Update's,
// and the queue as it comes back.
import { describe, expect, it, vi } from 'vitest'
import {
  CONTINUE_CAP,
  CONTINUE_WITHIN_MS,
  Continuity,
  continuityRule,
  cutOffTurn,
  interruptedSubagents,
  parentState,
  personWroteSince,
  queueEntries,
  restartCause,
  restartSubagents,
  allPreviousGone,
  runRestartChecks,
  type ContinuityDeps,
  type ContinuityProject,
  type RestartCheckDeps,
} from '../../src/main/agent/continuity'
import { restartText } from '../../src/shared/agent/continue-plan'
import type { LiveSession } from '../../src/shared/agent/live-sessions'
import { unknownSideEffects } from '../../src/shared/agent/unknown-side-effects'
import { codexTranscript } from '../../src/main/vendors/codex/history'
import type { Thread } from '../../src/main/vendors/codex/protocol/ts/v2/Thread'
import { makeRunId } from '../../src/shared/autopilot/journal'
import { parseTranscriptLines } from '../../src/shared/transcript/parse'

const MINUTE = 60_000
const START = Date.parse('2026-11-18T14:05:00.000Z')

const RECORD: LiveSession = {
  nodeId: 'node-1',
  kind: 'session-node',
  vendor: 'claude',
  vendorSessionId: 's-1',
  state: 'busy',
  queue: { items: [], held: false },
  runId: null,
  lastEventAt: START - 5 * MINUTE,
  continuedAt: [],
}

/** Lines of a Session's own transcript, as Claude Code writes them. */
const at = (minute: number): string => new Date(START - (60 - minute) * MINUTE).toISOString()
const userLine = (text: string, minute: number): string => JSON.stringify({ type: 'user', isSidechain: false, timestamp: at(minute), message: { role: 'user', content: text } })
const useLine = (id: string, command: string, minute: number, sidechain = false): string =>
  JSON.stringify({ type: 'assistant', isSidechain: sidechain, timestamp: at(minute), message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
const resultLine = (id: string, minute: number, sidechain = false): string =>
  JSON.stringify({ type: 'user', isSidechain: sidechain, timestamp: at(minute), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
const endLine = (minute: number, sidechain = true): string =>
  JSON.stringify({ type: 'assistant', isSidechain: sidechain, timestamp: at(minute), message: { id: `m-end-${minute}`, role: 'assistant', content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' } })

describe('continuityRule: the hour and the cap', () => {
  it('continues a Session cut off 59 minutes before the start, not one cut off 61 minutes before', () => {
    expect(CONTINUE_WITHIN_MS).toBe(60 * MINUTE)
    expect(continuityRule({ ...RECORD, lastEventAt: START - 59 * MINUTE }, START)).toBe('continue')
    expect(continuityRule({ ...RECORD, lastEventAt: START - 61 * MINUTE }, START)).toBe('too-old')
    expect(continuityRule({ ...RECORD, lastEventAt: START - 60 * MINUTE }, START)).toBe('too-old')
  })

  it('does not continue a third time within the hour; continuations older than the hour do not count', () => {
    expect(CONTINUE_CAP).toBe(2)
    expect(continuityRule({ ...RECORD, continuedAt: [START - 30 * MINUTE] }, START)).toBe('continue')
    expect(continuityRule({ ...RECORD, continuedAt: [START - 40 * MINUTE, START - 10 * MINUTE] }, START)).toBe('cap')
    expect(continuityRule({ ...RECORD, continuedAt: [START - 70 * MINUTE, START - 10 * MINUTE] }, START)).toBe('continue')
  })

  it('a record from a clock ahead of the start (lastEventAt later than now) still continues', () => {
    expect(continuityRule({ ...RECORD, lastEventAt: START + MINUTE }, START)).toBe('continue')
  })
})

describe('cutOffTurn: only the turn the restart cut off', () => {
  it('leaves out a call without a result of an earlier turn, which ticket 16 would count otherwise', () => {
    const entries = parseTranscriptLines([
      userLine('push it', 1),
      useLine('t-old', 'git push origin main', 2),
      // The person interrupted that turn: the push never got its result. Then a new turn.
      userLine('now write the docs', 10),
      useLine('t-new', 'ls docs', 11),
      resultLine('t-new', 12),
    ])
    const cut = cutOffTurn(entries)
    expect(cut.since).toBe(Date.parse(at(10)))
    expect(unknownSideEffects({ session: RECORD, events: cut.events, subagents: [], workflow: undefined }).session).toEqual([])
    // The whole transcript would refuse the continuation for the old push.
    const all = parseTranscriptLines([userLine('push it', 1), useLine('t-old', 'git push origin main', 2), userLine('now write the docs', 10)]).map((entry) => entry.event)
    expect(unknownSideEffects({ session: RECORD, events: all, subagents: [], workflow: undefined }).session.map((call) => call.description)).toEqual(['git push origin main'])
  })

  it('keeps a call without a result of the cut-off turn', () => {
    const cut = cutOffTurn(parseTranscriptLines([userLine('ship it', 1), useLine('t-push', 'git push origin main', 2)]))
    expect(unknownSideEffects({ session: RECORD, events: cut.events, subagents: [], workflow: undefined }).session.map((call) => call.description)).toEqual(['git push origin main'])
  })

  it('starts at the message of the person, not at the summary of a compaction in the middle of the turn (worfy-polish ticket 524)', () => {
    const summary = JSON.stringify({ ...(JSON.parse(userLine('This session is being continued', 3)) as object), isCompactSummary: true })
    const cut = cutOffTurn(parseTranscriptLines([userLine('ship it', 1), useLine('t-push', 'git push origin main', 2), summary, useLine('t-ls', 'ls', 4)]))
    expect(cut.since).toBe(Date.parse(at(1)))
    expect(cut.events.flatMap((event) => (event.type === 'tool_use' ? [event.id] : []))).toEqual(['t-push', 't-ls'])
  })

  it('leaves out the records a Subagent wrote into the Session file, and gives the whole file when no person spoke', () => {
    const cut = cutOffTurn(parseTranscriptLines([useLine('t-side', 'git push', 1, true), useLine('t-own', 'gh pr merge 12', 2)]))
    expect(cut.since).toBeNull()
    expect(cut.events.filter((event) => event.type === 'tool_use').map((event) => (event.type === 'tool_use' ? event.id : ''))).toEqual(['t-own'])
  })
})

describe('personWroteSince: a message newer than what the record knows of the Session', () => {
  const summary = (minute: number): string => JSON.stringify({ ...(JSON.parse(userLine('This session is being continued', minute)) as object), isCompactSummary: true })
  const wrote = (lines: readonly string[], lastEventAt: number, since?: number | null): boolean => personWroteSince({ entries: parseTranscriptLines(lines), subagents: [], since }, lastEventAt)

  it('a message after the last event is; the one whose turn was cut off is not, up to the age an event may have in the record', () => {
    const last = Date.parse(at(10))
    expect(wrote([userLine('ship it', 9), userLine('never mind', 11)], last)).toBe(true)
    expect(wrote([userLine('ship it', 9)], last)).toBe(false)
    // The time of an event alone is recorded every 30 s: a message given to the running turn may be that much newer.
    expect(wrote([userLine('ship it', 9), userLine('and the docs', 10.5)], last)).toBe(false)
    expect(wrote([userLine('ship it', 9), userLine('and the docs', 10.6)], last)).toBe(true)
  })

  it('no message of a person is: a summary of a compaction, an Interrupt, a line of a Subagent, one without a time', () => {
    const last = Date.parse(at(10))
    const side = JSON.stringify({ ...(JSON.parse(userLine('go', 20)) as object), isSidechain: true })
    const untimed = JSON.stringify({ type: 'user', isSidechain: false, message: { role: 'user', content: 'go' } })
    for (const line of [summary(20), userLine('[Request interrupted by user]', 20), side, untimed]) expect(wrote([userLine('ship it', 9), line], last), line).toBe(false)
  })

  it('a turn longer than what was read of it counts by its start', () => {
    const last = Date.parse(at(10))
    expect(wrote([useLine('t', 'ls', 30)], last, Date.parse(at(20)))).toBe(true)
    expect(wrote([useLine('t', 'ls', 30)], last, Date.parse(at(9)))).toBe(false)
    expect(wrote([useLine('t', 'ls', 30)], last, null)).toBe(false)
  })

  it("a Codex thread gone on with outside worfy is told by the time of its turns, in whole seconds", () => {
    const turn = (id: string, minute: number) => ({ id, startedAt: Math.floor(Date.parse(at(minute)) / 1000), items: [{ type: 'userMessage', id: `u-${id}`, clientId: null, content: [{ type: 'text', text: id, text_elements: [] }] }] })
    const thread = (...turns: unknown[]) => ({ id: 'thr', cwd: '/p', cliVersion: '1', turns }) as unknown as Thread
    const last = Date.parse(at(10))
    expect(personWroteSince({ entries: codexTranscript(thread(turn('cut', 9))), subagents: [] }, last)).toBe(false)
    expect(personWroteSince({ entries: codexTranscript(thread(turn('cut', 9), turn('later', 11))), subagents: [] }, last)).toBe(true)
  })
})

describe('interruptedSubagents and their Tickets', () => {
  const since = Date.parse(at(10))

  it('takes the Subagents with no end that wrote during the cut-off turn; one that ended, or went quiet before it, is left out', () => {
    const found = interruptedSubagents(
      [
        { agentId: 'a-cut', lines: [userLine('Implement ticket .scratch/worfy-continuity/issues/05-x.md', 11), useLine('t1', 'gh pr merge 12', 12, true)] },
        { agentId: 'a-done', lines: [useLine('t2', 'ls', 11, true), resultLine('t2', 12, true), endLine(13)] },
        { agentId: 'a-old', lines: [useLine('t3', 'git push', 2, true)] },
      ],
      since,
    )
    expect(found.map((each) => each.agentId)).toEqual(['a-cut'])
    expect(unknownSideEffects({ session: RECORD, events: [], subagents: found, workflow: undefined }).subagents.map((each) => each.calls.map((call) => call.description))).toEqual([
      ['gh pr merge 12'],
    ])
  })

  it('takes every Subagent without an end when the turn has no start, and names each one with the Ticket of its Binding', () => {
    const lines = [JSON.stringify({ type: 'assistant', isSidechain: true, timestamp: at(11), message: { id: 'm-claim', role: 'assistant', content: [{ type: 'tool_use', id: 't-claim', name: 'Bash', input: { command: 'node ~/.claude/worfy-harness/plugin/bin/ticket claim worfy-continuity 05' } }] } })]
    const found = interruptedSubagents([{ agentId: 'a-1', lines }], null)
    expect(restartSubagents(found)).toEqual([{ agentId: 'a-1', ticket: { epic: 'worfy-continuity', num: 5 } }])
  })
})

describe('parentState: the previous process of a Session, left by the worfy that died', () => {
  it('macOS: a process given to launchd (ppid 1) or whose parent is gone is an orphan; one whose parent runs is not', () => {
    const listing = ['    1     0 /sbin/launchd', '  500     1 claude --resume s-1', '  600   700 claude --resume s-2', '  700     1 /bin/zsh', '  800   999 claude'].join('\n')
    expect(parentState('darwin', listing, 500, 4242)).toBe('orphan')
    expect(parentState('darwin', listing, 600, 4242)).toBe('owned')
    expect(parentState('darwin', listing, 800, 4242)).toBe('orphan')
    expect(parentState('darwin', listing, 900, 4242)).toBe('gone')
    expect(parentState('linux', '  1 0 init\n  42 4242 claude', 42, 4242)).toBe('owned')
  })

  it('Windows: a parent that is gone, or a pid given to a process started after the child, makes an orphan', () => {
    const date = (ms: number): string => `/Date(${ms})/`
    const listing = JSON.stringify([
      { ProcessId: 10, ParentProcessId: 4, CreationDate: date(1_000) },
      { ProcessId: 500, ParentProcessId: 77, CreationDate: date(5_000) },
      { ProcessId: 600, ParentProcessId: 10, CreationDate: date(6_000) },
      // The parent's pid now belongs to a process started after the child: the real parent died.
      { ProcessId: 700, ParentProcessId: 800, CreationDate: date(7_000) },
      { ProcessId: 800, ParentProcessId: 4, CreationDate: date(9_000) },
    ])
    expect(parentState('win32', listing, 500, 4242)).toBe('orphan')
    expect(parentState('win32', listing, 600, 4242)).toBe('owned')
    expect(parentState('win32', listing, 700, 4242)).toBe('orphan')
    expect(parentState('win32', listing, 900, 4242)).toBe('gone')
    // PowerShell prints a single process as an object, not a list.
    expect(parentState('win32', JSON.stringify({ ProcessId: 500, ParentProcessId: 0, CreationDate: date(5_000) }), 500, 4242)).toBe('orphan')
  })
})

describe('restartCause', () => {
  it('is an Update when its restart record was written after the Session last did something, and before the start', () => {
    expect(restartCause(START - 3 * MINUTE, START - 5 * MINUTE, START)).toBe('update')
    // The quit's grace lets a turn run on for a minute after the press of Restart now.
    expect(restartCause(START - 4 * MINUTE, START - 3 * MINUTE, START)).toBe('update')
    // An Update days ago, then a crash: not this restart.
    expect(restartCause(START - 3 * 24 * 60 * MINUTE, START - 5 * MINUTE, START)).toBeNull()
    expect(restartCause(null, START - 5 * MINUTE, START)).toBeNull()
    expect(restartCause(START + MINUTE, START - 5 * MINUTE, START)).toBeNull()
  })
})

describe('queueEntries: the queue as it comes back', () => {
  it('keeps the texts, the files as attachments and whether it was held; the images are only counted', () => {
    const queue = queueEntries({ items: [{ text: 'and then the docs', files: ['/repo/notes.md'], images: ['shot.png'] }, { text: 'thanks', files: [], images: [] }], held: true })
    expect(queue.paused).toBe(true)
    expect(queue.lostImages).toBe(1)
    expect(queue.items.map(({ text, attachments }) => ({ text, attachments }))).toEqual([
      { text: 'and then the docs', attachments: [{ kind: 'file', name: 'notes.md', path: '/repo/notes.md', size: 0, copied: false }] },
      { text: 'thanks', attachments: [] },
    ])
    expect(new Set(queue.items.map((item) => item.id)).size).toBe(2)
  })

  it('an Interrupt that held it is known after the restart; a record that does not say is held alone (worfy-polish ticket 478)', () => {
    const items = [{ text: 'thanks', files: [], images: [] }]
    expect(queueEntries({ items, held: true, interrupted: true })).toMatchObject({ paused: true, interrupted: true })
    expect(queueEntries({ items, held: true })).not.toHaveProperty('interrupted')
  })
})

describe('a record whose agent had not named its session yet', () => {
  const PROJECT: ContinuityProject = { id: 'demo', root: '/projects/demo', dataDir: '/data/projects/demo' }
  const RUN = makeRunId(new Date(START), 'abcdef')
  const REASON = 'its agent had not named its session yet'
  const message = (text: string) => ({ text, files: [], images: [] })
  const UNNAMED: LiveSession = { ...RECORD, vendorSessionId: null, queue: { items: [message('the docs'), message('the tests')], held: false } }

  function start(records: readonly LiveSession[]) {
    const state: { paused: boolean; opens: boolean; run: 'none' | 'owns' } = { paused: false, opens: true, run: 'none' }
    const given: unknown[] = []
    const session = { send: (text: string) => given.push(text), notice: () => undefined, adoptQueue: (queue: Parameters<ContinuityDeps['interrupted']>[2]['delivery']['queue']) => given.push({ texts: queue.items.map((item) => item.text), paused: queue.paused }) }
    const deps = {
      projects: () => [PROJECT],
      before: () => records,
      transcript: vi.fn(() => Promise.resolve(null)),
      previous: vi.fn(() => Promise.resolve(null)),
      exited: () => Promise.resolve(true),
      kill: () => undefined,
      orchestrator: vi.fn(() => (state.opens ? Promise.resolve(session) : Promise.reject(new Error('it does not open')))),
      node: vi.fn(() => Promise.reject(new Error('there is nothing to resume'))),
      keptSession: () => null,
      interrupted: vi.fn<ContinuityDeps['interrupted']>(),
      noteContinued: vi.fn(),
      updatedAt: () => Promise.resolve(null),
      now: () => START,
      clock: () => '14:05',
      log: () => undefined,
      paused: () => state.paused,
      run: () => state.run,
      hold: vi.fn<NonNullable<ContinuityDeps['hold']>>(),
      release: vi.fn<NonNullable<ContinuityDeps['release']>>(),
    } satisfies ContinuityDeps
    return { state, given, deps, made: new Continuity(deps) }
  }

  it('a Session Node with two messages in its queue: the mark with both, held, and nothing to send or resume', async () => {
    const { deps, made } = start([UNNAMED])
    expect(await made.run()).toMatchObject([{ nodeId: 'node-1', outcome: 'interrupted', reason: REASON }])
    expect(deps.interrupted).toHaveBeenCalledTimes(1)
    expect(deps.interrupted).toHaveBeenCalledWith('demo', 'node-1', {
      at: START,
      reason: REASON,
      sessionId: null,
      delivery: { text: null, queue: { items: [expect.objectContaining({ text: 'the docs' }), expect.objectContaining({ text: 'the tests' })], paused: true, lostImages: 0 }, before: [`worfy: not continued: ${REASON}`], after: [] },
    })
    expect(deps.node).not.toHaveBeenCalled()
    expect(deps.noteContinued).not.toHaveBeenCalled()
  })

  it('an Orchestrator gets its queue back held and no message; one without a queue is not opened', async () => {
    const { given, deps, made } = start([{ ...UNNAMED, kind: 'orchestrator' }])
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: REASON }])
    expect(given).toEqual([{ texts: ['the docs', 'the tests'], paused: true }])
    expect(deps.interrupted).not.toHaveBeenCalled()
    expect(made.heldProjects()).toEqual([])

    const empty = start([{ ...UNNAMED, kind: 'orchestrator', queue: { items: [], held: false } }])
    expect(await empty.made.run()).toMatchObject([{ outcome: 'skipped', reason: REASON }])
    expect(empty.deps.orchestrator).not.toHaveBeenCalled()
  })

  it('an Orchestrator of a paused Project, or one that does not open: its queue waits, in the record too, and is given once', async () => {
    for (const [change, reason] of [[{ paused: true }, 'the Project is paused'], [{ opens: false }, 'it does not open']] as const) {
      const { state, given, deps, made } = start([{ ...UNNAMED, kind: 'orchestrator' }])
      Object.assign(state, change)
      expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason }])
      expect(given).toEqual([])
      expect(deps.hold).toHaveBeenCalledWith('demo', expect.objectContaining({ state: 'idle', queue: { items: UNNAMED.queue.items, held: true } }))
      Object.assign(state, { paused: false, opens: true })
      await made.resume('demo')
      await made.resume('demo')
      expect(given).toEqual([{ texts: ['the docs', 'the tests'], paused: true }])
    }
  })

  it('a queue of an Orchestrator that waited through a restart, its session never named, still comes back', async () => {
    const { given, made } = start([{ ...UNNAMED, kind: 'orchestrator', state: 'idle', queue: { ...UNNAMED.queue, held: true }, paused: true }])
    expect(await made.run()).toMatchObject([{ outcome: 'continued', reason: null }])
    expect(given).toEqual([{ texts: ['the docs', 'the tests'], paused: true }])
  })

  // What the Run queued is not in the record (live-sessions.ts): the queue there is a person's, and the Run would not send it (worfy-polish ticket 298).
  it('a Session a Run owns is left to the Run; its queue waits for the end of the Run and comes back held', async () => {
    const { state, given, deps, made } = start([{ ...UNNAMED, kind: 'orchestrator', runId: RUN }])
    state.run = 'owns'
    expect(await made.run()).toMatchObject([{ outcome: 'skipped', reason: `the Run ${RUN} owns it` }, { outcome: 'interrupted' }])
    expect(given).toEqual([])
    expect(deps.orchestrator).not.toHaveBeenCalled()
    state.run = 'none'
    await made.resume('demo')
    expect(given).toEqual([{ texts: ['the docs', 'the tests'], paused: true }])
  })
})

describe('the queue of an Orchestrator that does not go on (audit-2026-12-21 ticket 14)', () => {
  const PROJECT: ContinuityProject = { id: 'demo', root: '/projects/demo', dataDir: '/data/projects/demo' }
  const ORCHESTRATOR: LiveSession = { ...RECORD, kind: 'orchestrator', state: 'idle', queue: { items: [{ text: 'the docs', files: [], images: [] }], held: false } }

  /** `refuses`: the Session is open and throws on the queue; `closed`: the Orchestrator does not open; `elsewhere`: another program runs its session. */
  function start(record: LiveSession, state: { refuses: boolean; closed: boolean; elsewhere?: boolean }) {
    const given: unknown[] = []
    const session = {
      send: (text: string) => given.push(text),
      notice: () => undefined,
      adoptQueue: (queue: Parameters<ContinuityDeps['interrupted']>[2]['delivery']['queue']) => {
        if (state.refuses) throw new Error('the Session is closed')
        given.push({ texts: queue.items.map((item) => item.text), paused: queue.paused })
      },
    }
    const hold = vi.fn<NonNullable<ContinuityDeps['hold']>>()
    const made = new Continuity({
      projects: () => [PROJECT],
      before: () => [record],
      transcript: () => Promise.resolve(null),
      previous: () => Promise.resolve(state.elsewhere === true ? { pid: 77, orphan: false } : null),
      exited: () => Promise.resolve(true),
      kill: () => undefined,
      orchestrator: () => (state.closed ? Promise.reject(new Error('it does not open')) : Promise.resolve(session)),
      node: () => Promise.reject(new Error('no Node in this test')),
      keptSession: () => null,
      interrupted: () => undefined,
      noteContinued: () => undefined,
      updatedAt: () => Promise.resolve(null),
      now: () => START,
      clock: () => '14:05',
      log: () => undefined,
      hold,
    })
    return { made, given, hold }
  }

  it('cut off more than an hour ago: no message goes, and the queue is back at once, held', async () => {
    const { made, given, hold } = start({ ...ORCHESTRATOR, state: 'busy', lastEventAt: START - 61 * MINUTE }, { refuses: false, closed: false })
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted' }])
    expect(given).toEqual([{ texts: ['the docs'], paused: true }])
    expect(hold).not.toHaveBeenCalled()
    expect(made.heldProjects()).toEqual([])
  })

  for (const [name, state, reason] of [
    ['it does not open', { refuses: false, closed: true }, 'it does not open'],
    ['it opens and refuses the queue', { refuses: true, closed: false }, 'the Session is closed'],
  ] as const) {
    it(`${name}: the queue waits, in the record too, and is given once, held, at the next occasion`, async () => {
      const now = { ...state }
      const { made, given, hold } = start(ORCHESTRATOR, now)
      expect(await made.run()).toMatchObject([{ reason }])
      expect(given).toEqual([])
      expect(hold).toHaveBeenCalledWith('demo', expect.objectContaining({ state: 'idle', queue: { items: ORCHESTRATOR.queue.items, held: true } }))
      Object.assign(now, { refuses: false, closed: false })
      await made.resume('demo')
      await made.resume('demo')
      expect(given).toEqual([{ texts: ['the docs'], paused: true }])
    })
  }

  it('another program runs its session: the queue waits as long as it does, and the Orchestrator is not opened beside it', async () => {
    const state = { refuses: false, closed: false, elsewhere: true }
    const { made, given } = start(ORCHESTRATOR, state)
    const reason = 'it runs in another program (pid 77)'
    expect(await made.run()).toMatchObject([{ reason }])
    expect(await made.resume('demo')).toMatchObject([{ outcome: 'skipped', reason }])
    expect(given).toEqual([])
    state.elsewhere = false
    await made.resume('demo')
    expect(given).toEqual([{ texts: ['the docs'], paused: true }])
  })
})

describe('runRestartChecks: the checks of a scheduled run a restart cut off (worfy-schedules ticket 16)', () => {
  const PROJECT: ContinuityProject = { id: 'demo', root: '/projects/demo', dataDir: '/data/projects/demo' }
  const CLEAN = parseTranscriptLines([userLine('Audit the modules.', 1), useLine('t-1', 'ls src', 2), resultLine('t-1', 3)])
  const checks = (over: Partial<RestartCheckDeps> = {}, entries = CLEAN): RestartCheckDeps => ({
    transcript: () => Promise.resolve({ entries, subagents: [] }),
    previous: () => Promise.resolve(null),
    exited: () => Promise.resolve(true),
    kill: () => undefined,
    log: () => undefined,
    ...over,
  })

  it('goes on with the message of the restart when nothing holds it', async () => {
    const verdict = await runRestartChecks(checks(), PROJECT, RECORD, START, '14:05')
    expect(verdict).toEqual({ go: true, text: restartText({ at: '14:05', cause: null, subagents: [] }) })
  })

  it('the hour: cut off a millisecond short of an hour goes on, an hour or more does not', async () => {
    expect((await runRestartChecks(checks(), PROJECT, { ...RECORD, lastEventAt: START - 60 * MINUTE + 1 }, START, '14:05')).go).toBe(true)
    expect(await runRestartChecks(checks(), PROJECT, { ...RECORD, lastEventAt: START - 60 * MINUTE }, START, '14:05')).toEqual({ go: false, reason: 'it was cut off more than an hour before worfy started again' })
  })

  it('the cap: a third continuation within the hour does not go', async () => {
    expect(await runRestartChecks(checks(), PROJECT, { ...RECORD, continuedAt: [START - 40 * MINUTE, START - 10 * MINUTE] }, START, '14:05')).toEqual({ go: false, reason: 'worfy continued it 2 times within the hour already' })
  })

  it('a call of the cut-off turn without a result keeps it from going on', async () => {
    const pushed = parseTranscriptLines([userLine('Audit the modules.', 1), useLine('t-1', 'git push origin main', 2)])
    expect(await runRestartChecks(checks({}, pushed), PROJECT, RECORD, START, '14:05')).toEqual({ go: false, reason: '`git push origin main` may or may not have run' })
  })

  it('a call that waited for its permission does not; a record of an older build, without the calls, keeps it from going on as before (worfy-polish ticket 504)', async () => {
    const pushed = parseTranscriptLines([userLine('Audit the modules.', 1), useLine('t-1', 'git push origin main', 2)])
    expect((await runRestartChecks(checks({}, pushed), PROJECT, { ...RECORD, waitingCalls: ['t-1'] }, START, '14:05')).go).toBe(true)
    expect((await runRestartChecks(checks({}, pushed), PROJECT, { ...RECORD, waitingCalls: ['t-0'] }, START, '14:05')).go).toBe(false)
    expect((await runRestartChecks(checks({}, pushed), PROJECT, RECORD, START, '14:05')).go).toBe(false)
  })

  it('a command of Codex cut off in the middle keeps it from going on (worfy-polish ticket 504)', async () => {
    const thread = {
      id: 'thr1',
      cwd: '/projects/demo',
      cliVersion: '0.166.0',
      model: 'm',
      turns: [
        {
          id: 'turn1',
          status: 'interrupted',
          items: [
            { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'ship it' }], startedAtMs: START - 5 * MINUTE },
            { type: 'commandExecution', id: 'c1', command: 'git push origin main', cwd: '/projects/demo', status: 'inProgress', aggregatedOutput: null, exitCode: null, startedAtMs: START - 4 * MINUTE },
          ],
        },
      ],
    } as unknown as Thread
    expect(await runRestartChecks(checks({}, codexTranscript(thread)), PROJECT, { ...RECORD, vendor: 'codex' }, START, '14:05')).toEqual({ go: false, reason: '`git push origin main` may or may not have run' })
  })

  it('a transcript that cannot be read keeps it from going on, before the previous process is looked at', async () => {
    const previous = vi.fn(() => Promise.resolve(null))
    expect(await runRestartChecks(checks({ transcript: () => Promise.resolve(null), previous }), PROJECT, RECORD, START, '14:05')).toEqual({ go: false, reason: 'its transcript could not be read, so its last commands are not known' })
    expect(previous).not.toHaveBeenCalled()
  })

  it('a previous process: one another program runs keeps it; an orphan of the worfy that died is waited for, then killed', async () => {
    expect(await runRestartChecks(checks({ previous: () => Promise.resolve({ pid: 77, orphan: false }) }), PROJECT, RECORD, START, '14:05')).toEqual({ go: false, reason: 'it runs in another program (pid 77)' })
    const kill = vi.fn()
    const exited = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect((await runRestartChecks(checks({ previous: () => Promise.resolve({ pid: 4242, orphan: true }), exited, kill }), PROJECT, RECORD, START, '14:05')).go).toBe(true)
    expect(kill).toHaveBeenCalledTimes(1)
    const stubborn = await runRestartChecks(checks({ previous: () => Promise.resolve({ pid: 4242, orphan: true }), exited: () => Promise.resolve(false) }), PROJECT, RECORD, START, '14:05')
    expect(stubborn).toEqual({ go: false, reason: 'its previous Claude Code process (pid 4242) did not exit' })
  })

  it('every previous process, for the clean-up of a worktree: after the orphan is stopped, the terminal of a person is seen', async () => {
    const orphan = { pid: 4242, orphan: true }
    const terminal = { pid: 77, orphan: false }
    const kill = vi.fn()
    /** The processes one after the other, each named until it is gone. */
    const looks = (...found: ({ pid: number; orphan: boolean } | null)[]) => checks({ previous: () => Promise.resolve(found.shift() ?? null), exited: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true), kill })
    expect(await allPreviousGone(looks(orphan, terminal), RECORD, PROJECT)).toBe('it runs in another program (pid 77)')
    expect(kill).toHaveBeenCalledExactlyOnceWith(orphan)
    expect(await allPreviousGone(looks(orphan, { pid: 4243, orphan: true }), RECORD, PROJECT)).toBeNull()
    expect(await allPreviousGone(looks(), RECORD, PROJECT)).toBeNull()
    // One that is named again and again: the look ends, and the worktree stays.
    expect(await allPreviousGone(checks({ previous: () => Promise.resolve(orphan) }), RECORD, PROJECT)).toBe('its previous processes keep coming')
    // A continuation (ADR-0108) looks once, as before.
    expect((await runRestartChecks(looks(orphan, terminal), PROJECT, RECORD, START, '14:05')).go).toBe(true)
  })
})
