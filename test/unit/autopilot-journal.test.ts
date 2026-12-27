// The Autopilot run journal format (src/shared/autopilot/journal.ts): parsing a JSONL file that
// worfy and an outside observer both append to, and serialising one event into one line.
import { describe, expect, it } from 'vitest'
import {
  JOURNAL_EVENT_KINDS,
  LAST_TEXT_MAX,
  REASON_MAX,
  RETRY_MESSAGE_MAX,
  clipLastText,
  clipRetryMessage,
  formatJournalLine,
  isRunId,
  journalReason,
  parseJournal,
  type JournalEvent,
} from '../../src/shared/autopilot/journal'
import { parseJournal as walkParse, walkRun } from '../../src/shared/flight-recorder/journal-walk.mjs'

const base = { run: '2026-10-06T01-02-03-004Z-a1b2c3', project: 'Auberge-1a2b3c4d', epic: 'worfy-daily' }
const at = (minute: number): string => new Date(Date.UTC(2026, 9, 6, 1, minute)).toISOString()

const started: JournalEvent = { ...base, at: at(0), kind: 'run-started' }
const waveStarted: JournalEvent = { ...base, at: at(1), kind: 'wave-started', wave: 1, tickets: ['01', '02'] }
const stopped: JournalEvent = { ...base, at: at(9), kind: 'run-stopped', reason: 'epic-done' }

const line = (value: unknown): string => `${JSON.stringify(value)}\n`

// Homes of the journalReason tests: the folder of another user whose name only goes on from the
// home's is written as the home plus a suffix.
const MAC_HOME = '/Users/someone'
const MSYS_HOME = '/c/Users/Someone'

const harnessBehind: JournalEvent = { ...base, at: at(0), kind: 'harness-behind', harness: '0.1.0+abcdef1', main: 'origin/main', commits: 2 }
const forecast: JournalEvent = {
  ...base,
  at: at(0),
  kind: 'forecast',
  mode: 'budget-aware',
  waves: 4,
  tickets: 11,
  uncounted: 1,
  samples: 7,
  low: 0.18,
  high: 0.31,
  fit: 2,
  week: { utilization: 0.41, resetsAt: at(50) },
  durationP90Ms: 6_000_000,
  durationSamples: 6,
}

/** One valid event of every kind, in the order of JOURNAL_EVENT_KINDS. */
const busy: JournalEvent = { ...base, at: at(0), kind: 'orchestrator-busy', turn: true, queued: 2, tasks: [{ id: 'task-0', type: 'local_agent', description: 'Look into the flaky test' }] }
const free: JournalEvent = { ...base, at: at(0), kind: 'orchestrator-free' }
const everyKind: JournalEvent[] = [
  started,
  busy,
  free,
  harnessBehind,
  forecast,
  waveStarted,
  { ...base, at: at(1), kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: '2026-10-06T01:01Z' },
  { ...base, at: at(2), kind: 'narrow-round', ticket: '02', outcome: 'started', text: 'NARROW: [med] src/a.ts:1 — x' },
  { ...base, at: at(2), kind: 'ticket-continued', ticket: '01', attempt: 1, of: 2, cause: 'wave-unfinished' },
  { ...base, at: at(2), kind: 'ticket-set-aside', ticket: '02', cause: 'no-progress', attempts: 2 },
  { ...base, at: at(2), kind: 'wave-finished', wave: 1, tickets: ['01', '02'] },
  { ...base, at: at(2), kind: 'queue-changed', added: ['worfy-retry'], removed: ['worfy-link'] },
  { ...base, at: at(2), kind: 'queue-edited', add: ['worfy-retry'], remove: [] },
  { ...base, at: at(2), kind: 'epic-finished', outcome: 'waits-owner', tickets: ['03'] },
  { ...base, at: at(2), epic: 'worfy-retry', kind: 'epic-started', index: 2, of: 2 },
  { ...base, at: at(2), kind: 'start-window', reason: 'wave-too-long', until: at(23), text: 'Wave 2 usually takes up to 2 h 10 min and would end after 07:00: Autopilot continues at 23:00', durationP90Ms: 7_800_000 },
  { ...base, at: at(2), kind: 'budget-stop', cause: 'daily-share', share: 0.09, used: 0.1, need: 0, until: at(29), text: "Today's share of the Limits is used: Autopilot continues at 00:00" },
  { ...base, at: at(3), kind: 'limits-hit', window: 'five_hour', resetsAt: at(30) },
  { ...base, at: at(3), kind: 'waiting-until', until: at(31) },
  { ...base, at: at(31), kind: 'resumed' },
  { ...base, at: at(31), kind: 'turn-retry', attempt: 2, of: 5, error: 'overloaded', message: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}', until: at(32) },
  { ...base, at: at(32), kind: 'retry-refused', reason: 'in-flight', actions: ['gh pr merge 12'] },
  { ...base, at: at(32), kind: 'session-error', session: 'abc-123', message: 'spawn ENOENT' },
  { ...base, at: at(33), kind: 'refused-dialog', session: 'abc-123', what: 'AskUserQuestion' },
  { ...base, at: at(33), kind: 'auto-approval', session: 'abc-123', agent: 'agent-impl-01', vendor: 'claude', mode: 'on', outcome: 'allow', rule: 'files-inside-roots', tool: 'Bash', targets: ['~/repo/.claude/worktrees/01/build'], command: 'rm -rf build' },
  { ...base, at: at(33), kind: 'guard-deny', session: 'abc-123', rule: 'verification-path', tool: 'Write', command: 'Write ~/repo/.github/workflows/ci.yml', refusedAt: at(32), agent: 'worfy:implementer', ticket: 'worfy-x/07' },
  { ...base, at: at(34), kind: 'human-input', source: 'worfy', what: 'message to the Orchestrator' },
  { ...base, at: at(35), kind: 'background-tasks', tasks: [{ id: 'task-1', type: 'local_agent', description: 'Implement 01' }] },
  { ...base, at: at(36), kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: ['01', '02'], inWork: ['01'], left: ['02'], held: ['03'] },
  { ...base, at: at(37), kind: 'gate-queue', text: '/worfy:gate-queue' },
  { ...base, at: at(38), kind: 'gate-queue-finished' },
  stopped,
  { ...base, at: at(40), kind: 'orchestrator-returned' },
  { ...base, at: at(41), kind: 'tasks-killed', reason: 'app-quit', tasks: [{ id: 'task-2', type: null, description: null }] },
  { ...base, at: at(42), kind: 'run-suspended', cause: 'update', wave: 1, tickets: ['01'], wait: { kind: 'limits', until: at(43) } },
  { ...base, at: at(44), kind: 'run-continued', after: 'update' },
  { ...base, at: at(44), kind: 'continue-refused', after: 'update', cutAt: at(43), message: 'Autopilot is already running Epic demo of this repository on Studio' },
  { ...base, at: at(45), kind: 'unknown-side-effects', ticket: '01', actions: ['gh pr merge 41'] },
  { ...base, at: at(46), kind: 'side-effects-checked', ticket: '01' },
]

describe('parseJournal', () => {
  it('reads the cause of a waiting-until after a passing 429, and one of a cause it does not know as without a cause (worfy-polish ticket 419)', () => {
    const waiting = { ...base, at: at(3), kind: 'waiting-until', until: at(31) }
    const passing = { ...waiting, cause: 'rate-limited', message: 'API Error: Rate limited' }
    expect(parseJournal(JSON.stringify(passing))).toEqual({ events: [passing], skipped: 0 })
    expect(parseJournal(JSON.stringify({ ...waiting, cause: 'a-later-cause' }))).toEqual({ events: [waiting], skipped: 0 })
  })

  it('reads turn-retry and retry-refused (worfy-retry ticket 04); skips one outside the format and counts it', () => {
    const retry: JournalEvent = { ...base, at: at(3), kind: 'turn-retry', attempt: 1, of: 5, error: 'api-500', message: 'API Error: 500', until: at(4) }
    const refused: JournalEvent = { ...base, at: at(5), kind: 'retry-refused', reason: 'cap' }
    expect(parseJournal(line(started) + line(retry) + line(refused) + line(stopped))).toEqual({ events: [started, retry, refused, stopped], skipped: 0 })
    const bad: Record<string, unknown>[] = [
      { ...retry, attempt: 0 },
      { ...retry, of: 1.5 },
      { ...retry, error: '' },
      { ...retry, message: 'x'.repeat(RETRY_MESSAGE_MAX + 1) },
      { ...retry, until: 'soon' },
      { ...refused, reason: 'tired' },
      { ...refused, reason: 'in-flight', actions: [''] },
    ]
    for (const fields of bad) expect(parseJournal(line(started) + line(fields) + line(stopped)), JSON.stringify(fields)).toEqual({ events: [started, stopped], skipped: 1 })
    expect(parseJournal(line({ ...retry, message: 'x'.repeat(RETRY_MESSAGE_MAX) })).skipped).toBe(0)
    // The shared Journal walk knows both kinds too.
    expect(walkParse(line(started) + line(retry) + line(refused) + line(stopped)).unknownKind).toBe(0)
  })

  it('reads ticket-continued, ticket-set-aside and the continuation of a wave-started (worfy-stuck-agents ticket 01); skips each outside the format', () => {
    const continued: JournalEvent = { ...base, at: at(20), kind: 'ticket-continued', ticket: '05', attempt: 1, of: 2, cause: 'wave-unfinished' }
    const again: JournalEvent = { ...base, at: at(21), kind: 'wave-started', wave: 2, tickets: ['05'], continuation: { attempt: 1, of: 2, cause: 'wave-unfinished' } }
    const setAside: JournalEvent = { ...base, at: at(40), kind: 'ticket-set-aside', ticket: '07', cause: 'no-progress', attempts: 2 }
    expect(parseJournal(line(started) + line(continued) + line(again) + line(setAside) + line(stopped))).toEqual({ events: [started, continued, again, setAside, stopped], skipped: 0 })
    const without = (value: JournalEvent, key: string): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key))
    const bad: Record<string, unknown>[] = [
      ...['ticket', 'attempt', 'of', 'cause'].map((key) => without(continued, key)),
      { ...continued, ticket: '' },
      { ...continued, attempt: 0 },
      { ...continued, attempt: 3, of: 2 },
      { ...continued, of: 1.5 },
      // background-stalled names no Ticket: it is never a continuation's cause.
      { ...continued, cause: 'background-stalled' },
      ...['ticket', 'cause', 'attempts'].map((key) => without(setAside, key)),
      { ...setAside, attempts: 0 },
      { ...setAside, attempts: '2' },
      { ...setAside, cause: 'tired' },
    ]
    for (const fields of bad) expect(parseJournal(line(started) + line(fields) + line(stopped)), JSON.stringify(fields)).toEqual({ events: [started, stopped], skipped: 1 })
    // A key the format does not declare is dropped, as from every line; the line itself is read.
    const extra = parseJournal(line({ ...continued, text: 'the whole prompt' }) + line({ ...setAside, lastText: 'x' }))
    expect(extra).toEqual({ events: [continued, setAside], skipped: 0 })
    // A continuation outside its shape is dropped; the Wave's start is still read.
    for (const continuation of [{ attempt: 0, of: 2, cause: 'no-progress' }, { attempt: 1, of: 2, cause: 'background-stalled' }, { attempt: 3, of: 2, cause: 'no-progress' }, 'yes']) {
      expect(parseJournal(line({ ...again, continuation })), JSON.stringify(continuation)).toEqual({ events: [{ ...again, continuation: undefined }], skipped: 0 })
    }
    // The shared Journal walk knows both kinds too.
    expect(walkParse(line(started) + line(continued) + line(setAside) + line(stopped)).unknownKind).toBe(0)
  })

  it("reads orchestrator-returned with the tasks that live on in the person's Session, and without them (worfy-autopilot-queue ticket 08)", () => {
    const returned: JournalEvent = { ...base, at: at(40), kind: 'orchestrator-returned', tasks: [{ id: 'task-1', type: 'local_agent', description: 'Implement 01' }] }
    const bare: JournalEvent = { ...base, at: at(41), kind: 'orchestrator-returned' }
    expect(parseJournal(line(started) + line(stopped) + line(returned) + line(bare))).toEqual({ events: [started, stopped, returned, bare], skipped: 0 })
    expect(parseJournal(line(started) + line(stopped) + line({ ...returned, tasks: [{ id: '', type: null, description: null }] }))).toEqual({ events: [started, stopped], skipped: 1 })
    expect(walkParse(line(started) + line(stopped) + line(returned)).unknownKind).toBe(0)
  })

  it('clipRetryMessage keeps RETRY_MESSAGE_MAX units without cutting a surrogate pair', () => {
    expect(RETRY_MESSAGE_MAX).toBe(300)
    expect(clipRetryMessage('API Error: 500')).toBe('API Error: 500')
    expect(clipRetryMessage('a'.repeat(RETRY_MESSAGE_MAX + 5))).toBe('a'.repeat(RETRY_MESSAGE_MAX))
    expect(clipRetryMessage(`${'a'.repeat(RETRY_MESSAGE_MAX - 1)}😀tail`)).toBe('a'.repeat(RETRY_MESSAGE_MAX - 1))
  })

  it('reads a file whose last line was cut off by a crash: the events before it stay, one line is skipped', () => {
    const text = line(started) + line(waveStarted) + JSON.stringify(stopped).slice(0, 25)
    expect(parseJournal(text)).toEqual({ events: [started, waveStarted], skipped: 1 })
  })

  it('reads every kind of event back exactly as it was written, in file order', () => {
    expect(everyKind.map((event) => event.kind)).toEqual([...JOURNAL_EVENT_KINDS])
    const text = everyKind.map((event) => formatJournalLine(event)).join('')
    expect(parseJournal(text)).toEqual({ events: everyKind, skipped: 0 })
  })

  it('reads the wait for the busy Orchestrator, Start now and a refusal when the run takes it (worfy-autopilot-queue ticket 07); skips a busy line without its fields', () => {
    const killed: JournalEvent = { ...base, at: at(1), kind: 'tasks-killed', reason: 'start-now', tasks: [{ id: 'task-0', type: 'local_agent', description: null }] }
    const refused: JournalEvent = { ...base, at: at(2), kind: 'run-stopped', reason: 'start-refused', message: 'Autopilot is already running Epic demo of this repository on Studio' }
    const cancelled: JournalEvent = { ...base, at: at(2), kind: 'run-stopped', reason: 'start-cancelled' }
    expect(parseJournal(line(started) + line(busy) + line(killed) + line(free) + line(refused))).toEqual({ events: [started, busy, killed, free, refused], skipped: 0 })
    expect(parseJournal(line(started) + line(busy) + line(cancelled))).toEqual({ events: [started, busy, cancelled], skipped: 0 })
    expect(parseJournal(line(started) + line({ ...base, at: at(0), kind: 'orchestrator-busy', turn: true }))).toEqual({ events: [started], skipped: 1 })
  })

  it('reads a far wait for the Limits and a Stop in the turn of the gate queue before any Wave (worfy-polish ticket 315), and the Tickets a Stop leaves to the next run (worfy-polish 499); an odd `far` is dropped, an edit without its lists skipped', () => {
    const far: JournalEvent = { ...base, at: at(1), kind: 'waiting-until', until: at(31), far: true }
    const stopping: JournalEvent = { ...base, at: at(2), kind: 'run-stopping', reason: 'user-stop', wave: 0, tickets: [], inWork: [] }
    expect(parseJournal(line(started) + line(far) + line(stopping))).toEqual({ events: [started, far, stopping], skipped: 0 })
    const leaving: JournalEvent = { ...stopping, wave: 1, left: ['01'] }
    expect(parseJournal(line(leaving))).toEqual({ events: [leaving], skipped: 0 })
    expect(parseJournal(line({ ...far, far: 'no' })).events).toEqual([{ ...base, at: at(1), kind: 'waiting-until', until: at(31) }])
    expect(parseJournal(line({ ...base, at: at(2), kind: 'queue-edited', add: ['worfy-link'] }))).toEqual({ events: [], skipped: 1 })
  })

  // A run over a queue of Epics (worfy-autopilot-queue ticket 14, ADR-0100).
  it('reads run-started with its queue, the five outcomes of epic-finished, epic-started and queue-changed; skips each outside the format', () => {
    const queued: JournalEvent = { ...started, epics: ['demo', 'worfy-retry'] }
    const finished = (['done', 'waits-owner', 'elsewhere', 'no-tickets', 'removed'] as const).map((outcome, i): JournalEvent => ({ ...base, at: at(i + 1), kind: 'epic-finished', outcome }))
    const owner: JournalEvent = { ...base, at: at(5), kind: 'epic-finished', outcome: 'waits-owner', tickets: ['04', '05'] }
    const begun: JournalEvent = { ...base, at: at(6), epic: 'worfy-retry', kind: 'epic-started', index: 2, of: 3 }
    const last: JournalEvent = { ...begun, index: 3 }
    const added: JournalEvent = { ...base, at: at(7), kind: 'queue-changed', added: ['worfy-link'] }
    const removed: JournalEvent = { ...base, at: at(7), kind: 'queue-changed', removed: ['worfy-link'] }
    const good = [queued, ...finished, owner, begun, last, added, removed]
    expect(parseJournal(good.map(line).join(''))).toEqual({ events: good, skipped: 0 })
    const bad = [
      // A queue is two Epics or more: one Epic writes none.
      { ...started, epics: ['demo'] },
      { ...started, epics: ['demo', ''] },
      { ...finished[0], outcome: 'stopped' },
      { ...owner, tickets: [''] },
      { ...begun, index: 0 },
      { ...begun, of: 0 },
      // Not past the end of the queue.
      { ...begun, index: 4 },
      { ...begun, index: 1.5 },
      // A change names at least one Epic.
      { ...base, at: at(7), kind: 'queue-changed' },
      { ...added, added: [] },
      { ...removed, removed: [] },
    ]
    expect(parseJournal(bad.map(line).join(''))).toEqual({ events: [], skipped: bad.length })
  })

  it('reads harness-behind (worfy-harness ticket 21), and a journal without it as before', () => {
    expect(parseJournal(line(started) + line(harnessBehind) + line(waveStarted))).toEqual({ events: [started, harnessBehind, waveStarted], skipped: 0 })
    expect(parseJournal(line(started) + line(waveStarted) + line(stopped))).toEqual({ events: [started, waveStarted, stopped], skipped: 0 })
  })

  it('reads gate-queue (worfy-windows ticket 17), and skips one without its text', () => {
    const gateQueue: JournalEvent = { ...base, at: at(8), kind: 'gate-queue', text: '/worfy:gate-queue' }
    expect(parseJournal(line(started) + line(gateQueue) + line(stopped))).toEqual({ events: [started, gateQueue, stopped], skipped: 0 })
    expect(parseJournal(line(started) + line({ ...gateQueue, text: undefined }) + line({ ...gateQueue, text: '' }) + line(stopped))).toEqual({ events: [started, stopped], skipped: 2 })
  })

  // The history of a Run (worfy-flight-recorder ticket 11, ADR-0092).
  const claimed: JournalEvent = { ...base, at: at(2), kind: 'ticket-status', ticket: '01', state: 'claimed' }
  const blocked: JournalEvent = { ...base, at: at(3), kind: 'ticket-status', ticket: '02', state: 'blocked', statusAt: '2026-10-06T01:03Z', reason: 'needs the owner', waits: 'owner' }

  it('reads ticket-status with every field and with the required ones only, for each of the four states', () => {
    const states = (['claimed', 'blocked', 'done', 'open'] as const).map((state, i): JournalEvent => ({ ...base, at: at(4 + i), kind: 'ticket-status', ticket: '03', state }))
    const text = [started, claimed, blocked, ...states].map(line).join('')
    expect(parseJournal(text)).toEqual({ events: [started, claimed, blocked, ...states], skipped: 0 })
  })

  it('skips ticket-status with a state outside the four, without a ticket, or with an empty reason, and counts it', () => {
    const bad = [{ ...claimed, state: 'work' }, { ...claimed, state: 'none' }, { ...claimed, ticket: undefined }, { ...claimed, ticket: '' }, { ...blocked, reason: '' }, { ...blocked, waits: '' }]
    expect(parseJournal(line(started) + bad.map(line).join('') + line(stopped))).toEqual({ events: [started, stopped], skipped: bad.length })
  })

  it('reads gate-queue-finished between gate-queue and run-stopped', () => {
    const gateQueue: JournalEvent = { ...base, at: at(7), kind: 'gate-queue', text: '/worfy:gate-queue' }
    const finished: JournalEvent = { ...base, at: at(8), kind: 'gate-queue-finished' }
    expect(parseJournal(line(started) + line(gateQueue) + line(finished) + line(stopped))).toEqual({ events: [started, gateQueue, finished, stopped], skipped: 0 })
  })

  it('reads run-started with who started it and its named Tickets, wave-started with its Session, and old lines without them as before', () => {
    const named: JournalEvent = { ...started, by: 'command', tickets: ['01', '02'] }
    const button: JournalEvent = { ...started, by: 'button' }
    const withSession: JournalEvent = { ...waveStarted, session: '6f1c2a3b-0000-4000-8000-000000000001' }
    expect(parseJournal(line(named) + line(button) + line(withSession) + line(stopped))).toEqual({ events: [named, button, withSession, stopped], skipped: 0 })
    expect(parseJournal(line(started) + line(waveStarted) + line(stopped))).toEqual({ events: [started, waveStarted, stopped], skipped: 0 })
    const bad = [{ ...started, tickets: [''] }, { ...waveStarted, session: '' }, { ...waveStarted, session: null }]
    expect(parseJournal(bad.map(line).join(''))).toEqual({ events: [], skipped: bad.length })
    // A `by` a later worfy may add reads as none: the line, with its origin and Tickets, stays.
    const later = { ...started, origin: 'github.com/o/r', by: 'schedule', tickets: ['01'] }
    expect(parseJournal(line(later))).toEqual({ events: [{ ...started, origin: 'github.com/o/r', tickets: ['01'] }], skipped: 0 })
  })

  // The Run mode and the Start window (worfy-resource-planner ticket 05, ADR-0093).
  it('reads run-started with each Run mode; a mode of another value reads as none, and the line stays', () => {
    const modes = (['fastest', 'budget-aware', 'start-window'] as const).map((mode): JournalEvent => ({ ...started, mode }))
    expect(parseJournal(modes.map(line).join(''))).toEqual({ events: modes, skipped: 0 })
    const later = { ...started, by: 'button', mode: 'overnight' }
    expect(parseJournal(line(later))).toEqual({ events: [{ ...started, by: 'button' }], skipped: 0 })
    expect(parseJournal(line({ ...started, mode: 3 }))).toEqual({ events: [started], skipped: 0 })
  })

  // The Orchestrator's Vendor (worfy-multi-vendor ticket 37): a line without it is a run on Claude Code.
  it('reads run-started with the Vendor of the Orchestrator; a Vendor this build does not know reads as none, and the line stays', () => {
    const vendors = (['claude', 'codex'] as const).map((vendor): JournalEvent => ({ ...started, by: 'button', vendor }))
    expect(parseJournal(vendors.map(line).join(''))).toEqual({ events: vendors, skipped: 0 })
    expect(parseJournal(line({ ...started, vendor: 'gemini' }))).toEqual({ events: [started], skipped: 0 })
    expect(parseJournal(line({ ...started, vendor: 7 }))).toEqual({ events: [started], skipped: 0 })
  })

  // The Vendor account of the Orchestrator's Session (worfy-accounts ticket 06, ADR-0092 Amendment): a line without it is
  // a run under the first account of its Vendor.
  it('reads run-started and wave-started with the account and its fingerprint; a value out of the format reads as none, and the line stays', () => {
    const account = { account: 'work-0123456789', signInFingerprint: `sha256:${'a'.repeat(64)}` }
    const lines: JournalEvent[] = [
      { ...started, vendor: 'claude', ...account },
      { ...waveStarted, ...account },
      { ...waveStarted, at: at(2), account: 'claude-first' },
    ]
    expect(parseJournal(lines.map(line).join(''))).toEqual({ events: lines, skipped: 0 })
    expect(parseJournal(line({ ...started, account: 7, signInFingerprint: 'someone@example.com' }))).toEqual({ events: [started], skipped: 0 })
    expect(parseJournal(line({ ...waveStarted, account: '', signInFingerprint: 'sha256:short' }))).toEqual({ events: [waveStarted], skipped: 0 })
  })

  // The Epic forecast and the actual share (worfy-resource-planner ticket 07, ADR-0093).
  it('reads forecast with and without the range, K, the week and the duration, and with the Start window; skips one outside the format', () => {
    const unknown: JournalEvent = { ...forecast, mode: 'fastest', samples: 0, low: null, high: null, fit: null, week: null, durationP90Ms: null, durationSamples: 0 }
    const windowed: JournalEvent = { ...forecast, mode: 'start-window', week: { utilization: 0.41, resetsAt: null }, window: { from: 23, to: 7 } }
    expect(parseJournal([started, forecast, unknown, windowed, stopped].map(line).join(''))).toEqual({ events: [started, forecast, unknown, windowed, stopped], skipped: 0 })
    const bad = [{ ...forecast, samples: -1 }, { ...forecast, low: '18%' }, { ...forecast, low: -0.01 }, { ...forecast, high: -0.01 }, { ...forecast, fit: 1.5 }, { ...forecast, durationSamples: undefined }, { ...forecast, high: undefined }]
    expect(parseJournal(line(started) + bad.map(line).join('') + line(stopped))).toEqual({ events: [started, stopped], skipped: bad.length })
  })

  it('reads a mode, a week or a window of another shape in forecast as none, and the line stays', () => {
    const modeless: Record<string, unknown> = { ...forecast }
    delete modeless.mode
    expect(parseJournal(line({ ...forecast, mode: 'overnight' }))).toEqual({ events: [{ ...modeless, mode: undefined }], skipped: 0 })
    expect(parseJournal(line(modeless))).toEqual({ events: [{ ...modeless, mode: undefined }], skipped: 0 })
    expect(parseJournal(line({ ...forecast, week: { utilization: '41%' } }))).toEqual({ events: [{ ...forecast, week: null }], skipped: 0 })
    expect(parseJournal(line({ ...forecast, week: { utilization: -0.01, resetsAt: null } }))).toEqual({ events: [{ ...forecast, week: null }], skipped: 0 })
    expect(parseJournal(line({ ...forecast, window: { from: 24, to: 7 } }))).toEqual({ events: [forecast], skipped: 0 })
    expect(parseJournal(line({ ...forecast, window: 'night' }))).toEqual({ events: [forecast], skipped: 0 })
  })

  it('reads run-stopped with actual; a line before ticket 07 reads as before; an actual of another shape reads as none', () => {
    const withActual: JournalEvent = { ...stopped, actual: { share: 0.1, waves: 2, counted: 1 } }
    expect(parseJournal(line(withActual) + line(stopped))).toEqual({ events: [withActual, stopped], skipped: 0 })
    const others = [{ share: -0.1, waves: 2, counted: 1 }, { share: 0.1, waves: 0, counted: 0 }, { share: 0.1, waves: 1, counted: 2 }, { share: 0.1, waves: 2 }, '10%']
    for (const actual of others) expect(parseJournal(line({ ...stopped, actual }))).toEqual({ events: [stopped], skipped: 0 })
  })

  it('the shared Journal walk (journal-walk.mjs) reads forecast and run-stopped.actual, and its Run is the same with them', () => {
    const plain = [started, waveStarted, stopped].map(line).join('')
    const withNew = [started, harnessBehind, forecast, waveStarted, { ...stopped, actual: { share: 0.1, waves: 1, counted: 1 } }].map(line).join('')
    const parsed = walkParse(withNew)
    expect(parsed).toMatchObject({ lines: 5, notJson: 0, unknownKind: 0, badFields: 0 })
    expect(walkRun(parsed.events)).toEqual(walkRun(walkParse(plain).events))
  })

  it('reads start-window with both reasons, with and without the p90; skips one with another reason, no until or no text', () => {
    const outside: JournalEvent = { ...base, at: at(2), kind: 'start-window', reason: 'outside', until: at(23), text: 'Outside the start window 23:00–07:00: Autopilot continues at 23:00' }
    const tooLong: JournalEvent = { ...outside, reason: 'wave-too-long', durationP90Ms: 7_200_000 }
    expect(parseJournal([started, outside, tooLong, stopped].map(line).join(''))).toEqual({ events: [started, outside, tooLong, stopped], skipped: 0 })
    const bad = [{ ...outside, reason: 'night' }, { ...outside, until: undefined }, { ...outside, text: '' }, { ...tooLong, durationP90Ms: -1 }, { ...tooLong, durationP90Ms: 1.5 }]
    expect(parseJournal(line(started) + bad.map(line).join('') + line(stopped))).toEqual({ events: [started, stopped], skipped: bad.length })
  })

  it('the shared Journal walk (journal-walk.mjs) reads both new kinds, skips a ticket-status outside the format, and its Run is the same with them', () => {
    const gateQueue: JournalEvent = { ...base, at: at(7), kind: 'gate-queue', text: '/worfy:gate-queue' }
    const finished: JournalEvent = { ...base, at: at(8), kind: 'gate-queue-finished' }
    const plain = [started, waveStarted, gateQueue, stopped].map(line).join('')
    const withNew = [started, waveStarted, claimed, blocked, gateQueue, finished, stopped].map(line).join('') + line({ ...claimed, state: 'work' }) + line({ ...claimed, ticket: 1 })
    const parsed = walkParse(withNew)
    expect(parsed).toMatchObject({ lines: 9, notJson: 0, unknownKind: 0, badFields: 2 })
    expect(parsed.events.map((event) => event.kind)).toEqual(['run-started', 'wave-started', 'ticket-status', 'ticket-status', 'gate-queue', 'gate-queue-finished', 'run-stopped'])
    expect(walkRun(parsed.events)).toEqual(walkRun(walkParse(plain).events))
  })

  const narrowStarted: JournalEvent = { ...base, at: at(2), kind: 'narrow-round', ticket: '02', outcome: 'started', text: 'NARROW: [med] src/a.ts:1 — x' }
  const narrowRejected: JournalEvent = { ...base, at: at(3), kind: 'narrow-round', ticket: '02', outcome: 'rejected', text: 'NARROW: REJECTED: src/a.ts:1 still open' }

  it('reads narrow-round lines (worfy-harness ticket 20), and a journal without them as before', () => {
    const verified: JournalEvent = { ...narrowStarted, ticket: '07', outcome: 'verified', text: 'NARROW: VERIFIED' }
    expect(parseJournal(line(started) + line(waveStarted) + line(narrowStarted) + line(narrowRejected) + line(verified) + line(stopped))).toEqual({
      events: [started, waveStarted, narrowStarted, narrowRejected, verified, stopped],
      skipped: 0,
    })
    expect(parseJournal(line(started) + line(waveStarted) + line(stopped))).toEqual({ events: [started, waveStarted, stopped], skipped: 0 })
  })

  it('skips narrow-round with an unknown outcome, without a ticket or text, or with a text over 1000 characters, and counts it', () => {
    const bad = [{ outcome: 'passed' }, { outcome: 'VERIFIED' }, { outcome: undefined }, { ticket: '' }, { ticket: 2 }, { text: '' }, { text: 'x'.repeat(LAST_TEXT_MAX + 1) }]
    for (const fields of bad) {
      expect(parseJournal(line(started) + line({ ...narrowStarted, ...fields }) + line(stopped)), JSON.stringify(fields)).toEqual({ events: [started, stopped], skipped: 1 })
    }
  })

  it('skips harness-behind without a build version or ref, or with a count below 1', () => {
    const bad = [{ harness: '' }, { main: undefined }, { commits: 0 }, { commits: 1.5 }, { commits: '2' }]
    for (const fields of bad) {
      expect(parseJournal(line(started) + line({ ...harnessBehind, ...fields })), JSON.stringify(fields)).toEqual({ events: [started], skipped: 1 })
    }
  })

  it('skips a line of an unknown kind and counts it, keeping the lines around it', () => {
    const text = line(started) + line({ ...base, at: at(1), kind: 'coffee-break' }) + line(stopped)
    expect(parseJournal(text)).toEqual({ events: [started, stopped], skipped: 1 })
  })

  it('skips a known kind whose fields have the wrong type, and a line that is not an object', () => {
    const text =
      line(started) +
      line({ ...base, at: at(1), kind: 'wave-started', wave: 'one', tickets: [] }) +
      line({ ...base, at: 'yesterday', kind: 'resumed' }) +
      line({ ...base, at: at(1), kind: 'human-input', source: 'cat', what: 'walked on the keyboard' }) +
      line([1, 2]) +
      line('run-stopped') +
      line(stopped)
    expect(parseJournal(text)).toEqual({ events: [started, stopped], skipped: 5 })
  })

  it('reads a human-input line an observer appended by hand between two lines of worfy, in place', () => {
    // Written the way the comment at the top of the shared module tells an observer to: no worfy
    // code, its own key order, an ISO time with an offset instead of Z.
    const observer = `{"kind":"human-input","source":"observer","what":"clicked Allow on a macOS Keychain dialog","at":"2026-10-06T04:05:00+03:00","run":"${base.run}","project":"${base.project}","epic":"${base.epic}"}\n`
    const parsed = parseJournal(line(started) + observer + line(stopped))
    expect(parsed.skipped).toBe(0)
    expect(parsed.events.map((event) => event.kind)).toEqual(['run-started', 'human-input', 'run-stopped'])
    expect(parsed.events[1]).toEqual({
      ...base,
      at: '2026-10-06T04:05:00+03:00',
      kind: 'human-input',
      source: 'observer',
      what: 'clicked Allow on a macOS Keychain dialog',
    })
  })

  it('drops keys the format does not declare, so a reader never gets the raw line', () => {
    const parsed = parseJournal(line({ ...stopped, secret: 'x', extra: { nested: true } }))
    expect(parsed).toEqual({ events: [stopped], skipped: 0 })
    expect(Object.keys(parsed.events[0]!)).not.toContain('secret')
  })

  it('reads the background tasks of a line only in their declared shape (ADR-0029)', () => {
    const tasks = [{ id: 'task-1', type: 'local_agent', description: 'Implement 01' }]
    const good = { ...base, at: at(5), kind: 'background-tasks', tasks }
    const parsed = parseJournal(
      line({ ...good, tasks: [{ ...tasks[0], prompt: 'the whole prompt' }] }) +
        line({ ...good, tasks: [{ id: 7, type: null, description: null }] }) +
        line({ ...base, at: at(6), kind: 'tasks-killed', reason: 'app-quit' }) +
        line({ ...stopped, tasks: 'all of them' }),
    )
    expect(parsed).toEqual({ events: [good], skipped: 3 })
    expect(JSON.stringify(parsed.events)).not.toContain('the whole prompt')
  })

  it('reads the text, skipped Tickets, stop Tickets and last answer of ticket 30 only in their declared shape, and old lines without them', () => {
    const wave = { ...waveStarted, text: '/epic-wave Ticket-ы 01, 02 эпика worfy-daily', skipped: [{ num: '15', state: 'blocked' as const }] }
    const stop = { ...stopped, reason: 'blocked-tickets', tickets: ['15'], lastText: 'Волна уже закрыта.' }
    const parsed = parseJournal(
      line({ ...wave, skipped: [{ num: '15', state: 'blocked', why: 'x' }] }) +
        line(stop) +
        line(waveStarted) +
        line({ ...wave, skipped: [{ num: '15', state: 'work' }] }) +
        line({ ...wave, skipped: [{ num: 15, state: 'blocked' }] }) +
        line({ ...wave, text: 7 }) +
        line({ ...stop, tickets: [15] }) +
        line({ ...stop, lastText: 'x'.repeat(LAST_TEXT_MAX + 1) }),
    )
    expect(parsed).toEqual({ events: [wave, stop, waveStarted], skipped: 5 })
    expect(JSON.stringify(parsed.events)).not.toContain('why')
  })

  it('reads the stop of a queue whose last Epic waits for the owner (worfy-autopilot-queue ticket 21) as it reads blocked-tickets', () => {
    const finished = { ...base, at: at(5), kind: 'epic-finished', outcome: 'waits-owner', tickets: ['02'] }
    const stop = { ...stopped, reason: 'waits-owner', tickets: ['02'], lastText: 'Ticket 02 ждёт владельца.' }
    expect(parseJournal(line(finished) + line(stop))).toEqual({ events: [finished, stop], skipped: 0 })
  })

  it('clips the last answer to LAST_TEXT_MAX units without cutting a surrogate pair', () => {
    expect(clipLastText('short')).toBe('short')
    expect(clipLastText('a'.repeat(LAST_TEXT_MAX + 5))).toBe('a'.repeat(LAST_TEXT_MAX))
    const pair = `${'a'.repeat(LAST_TEXT_MAX - 1)}😀tail`
    expect(clipLastText(pair)).toBe('a'.repeat(LAST_TEXT_MAX - 1))
    expect(() => formatJournalLine({ ...stopped, lastText: clipLastText('я'.repeat(5000)) })).not.toThrow()
  })

  const refusedOld: JournalEvent = { ...base, at: at(33), kind: 'refused-dialog', session: 'abc-123', what: 'permission_request Bash' }
  const refusedNew: JournalEvent = { ...refusedOld, agent: 'agent-impl-07', reason: 'rm -rf with a target that cannot be resolved (~/x)' }

  it('skips an auto-approval line with a command or a target over COMMAND_MAX, an unknown mode or outcome, and counts it (worfy-auto-approve ticket 04)', () => {
    const good = { ...base, at: at(33), kind: 'auto-approval', session: 'abc-123', vendor: 'claude', mode: 'shadow', outcome: 'would-park', rule: 'outside-roots', tool: 'Write', targets: ['~/x'] } as const
    const bad = [
      { ...good, command: 'x'.repeat(201) },
      { ...good, targets: ['x'.repeat(201)] },
      { ...good, mode: 'off' },
      { ...good, outcome: 'maybe' },
    ]
    const text = [good, { ...good, command: 'x'.repeat(200) }, ...bad].map((event) => `${JSON.stringify(event)}\n`).join('')
    expect(parseJournal(text)).toEqual({ events: [good, { ...good, command: 'x'.repeat(200) }], skipped: 4 })
  })

  it('reads run-started with autoApproval, and an unknown value of it as a line without the field', () => {
    expect(parseJournal(line({ ...started, autoApproval: 'all' })).events).toEqual([{ ...started, autoApproval: 'all' }])
    const shadow = { ...started, autoApproval: 'shadow' }
    const unknown = { ...started, autoApproval: 'sometimes' }
    expect(parseJournal(`${JSON.stringify(shadow)}\n${JSON.stringify(unknown)}\n`)).toEqual({ events: [shadow, started], skipped: 0 })
  })

  it('reads refused-dialog with the Subagent and the reason, and an old line without them as before', () => {
    expect(parseJournal(line(started) + line(refusedOld) + line(refusedNew) + line(stopped))).toEqual({ events: [started, refusedOld, refusedNew, stopped], skipped: 0 })
    expect(parseJournal(line(refusedOld)).events[0]).toStrictEqual(refusedOld)
  })

  it('skips refused-dialog with an empty agent or reason, or a reason over REASON_MAX, and counts it', () => {
    for (const fields of [{ agent: '' }, { reason: '' }, { agent: 7 }, { reason: 'x'.repeat(REASON_MAX + 1) }]) {
      expect(parseJournal(line(started) + line({ ...refusedOld, ...fields }) + line(stopped)), JSON.stringify(fields)).toEqual({ events: [started, stopped], skipped: 1 })
    }
    expect(parseJournal(line({ ...refusedOld, reason: 'x'.repeat(REASON_MAX) })).skipped).toBe(0)
  })

  it('journalReason writes the home folder as ~ and clips to REASON_MAX units without cutting a surrogate pair', () => {
    expect(journalReason('cannot resolve /Users/someone/app and /Users/someone', '/Users/someone')).toBe('cannot resolve ~/app and ~')
    expect(journalReason('a path in /Users/someone/', '/Users/someone/')).toBe('a path in ~/')
    // Another user whose name starts with the same letters keeps the path.
    const neighbours = `${MAC_HOME}2/app, ${MAC_HOME}_x and ${MAC_HOME}é`
    expect(journalReason(neighbours, MAC_HOME)).toBe(neighbours)
    expect(journalReason('it is in /Users/someone.', '/Users/someone')).toBe('it is in ~.')
    expect(journalReason('in C:\\Users\\someone\\app', 'C:\\Users\\someone')).toBe('in ~\\app')
    expect(journalReason('a (b) /', '')).toBe('a (b) /')
    expect(journalReason('a (b) /', '/')).toBe('a (b) /')
    expect(journalReason('a'.repeat(REASON_MAX + 5), '/h')).toBe('a'.repeat(REASON_MAX))
    expect(journalReason(`/h/${'a'.repeat(REASON_MAX)}`, '/h')).toBe(`~/${'a'.repeat(REASON_MAX - 2)}`)
    expect(journalReason(`${'a'.repeat(REASON_MAX - 1)}😀tail`, '/h')).toBe('a'.repeat(REASON_MAX - 1))
    expect(() => formatJournalLine({ ...refusedOld, reason: journalReason('я'.repeat(500), '/h') })).not.toThrow()
  })

  describe('journalReason: one rule for the home folder on every platform', () => {
    const windows = 'C:\\Users\\Someone'

    it('matches the home in any case: c:\\users\\someone on Windows, /Users/Someone for /Users/someone on a Mac', () => {
      expect(journalReason('rm -rf c:\\users\\someone\\x', windows)).toBe('rm -rf ~\\x')
      expect(journalReason('rm -rf C:\\USERS\\SOMEONE\\x', windows)).toBe('rm -rf ~\\x')
      expect(journalReason('rm -rf /Users/Someone/x', '/Users/someone')).toBe('rm -rf ~/x')
    })

    it('takes \\ and / as the same separator: C:/Users/Someone and a mixed C:\\Users/Someone', () => {
      expect(journalReason('rm -rf C:\\Users\\Someone\\x', windows)).toBe('rm -rf ~\\x')
      expect(journalReason('rm -rf C:/Users/Someone/x', windows)).toBe('rm -rf ~/x')
      expect(journalReason('rm -rf C:\\Users/Someone/x', windows)).toBe('rm -rf ~/x')
    })

    it('takes the MSYS drive form /c/Users/Someone for a home on drive C, and no other drive', () => {
      expect(journalReason('rm -rf /c/Users/Someone/x', windows)).toBe('rm -rf ~/x')
      expect(journalReason('rm -rf /C/users/someone', windows)).toBe('rm -rf ~')
      expect(journalReason('rm -rf /d/Users/Someone/x and D:\\Users\\Someone\\x', windows)).toBe('rm -rf /d/Users/Someone/x and D:\\Users\\Someone\\x')
    })

    it('takes a home given with a trailing separator as the same home', () => {
      expect(journalReason('rm -rf /Users/someone/x', '/Users/someone/')).toBe('rm -rf ~/x')
      expect(journalReason('rm -rf C:/Users/Someone/x', 'C:\\Users\\Someone\\')).toBe('rm -rf ~/x')
    })

    it.each([',', '[', ';', '>', '"', "'", '`', '(', '=', ':', ' ', '\n', '|', '{', '<', '*'])('replaces the home after %j: punctuation is not part of a path', (before) => {
      expect(journalReason(`rm${before}/Users/someone/x`, '/Users/someone')).toBe(`rm${before}~/x`)
      expect(journalReason(`rm${before}c:/users/someone/x`, windows)).toBe(`rm${before}~/x`)
    })

    it('replaces the home at the start of the text', () => {
      expect(journalReason('/Users/someone/x', '/Users/someone')).toBe('~/x')
      expect(journalReason('/c/Users/Someone/x', windows)).toBe('~/x')
    })

    it.each(['x', 'Z', '7', 'я', '.', '_', '-'])('keeps a path that goes on from a path name: after %j', (before) => {
      expect(journalReason(`rm ${before}/Users/someone/x`, '/Users/someone')).toBe(`rm ${before}/Users/someone/x`)
      expect(journalReason(`rm ${before}C:\\Users\\Someone\\x`, windows)).toBe(`rm ${before}C:\\Users\\Someone\\x`)
    })

    it('keeps /mnt/Users/someone: the home in the middle of another path, after a name or a separator', () => {
      expect(journalReason('/mnt/Users/someone/x and x/Users/someone', '/Users/someone')).toBe('/mnt/Users/someone/x and x/Users/someone')
      expect(journalReason('rm /mnt//Users/someone/x and x\\/Users/someone', '/Users/someone')).toBe('rm /mnt//Users/someone/x and x\\/Users/someone')
      // A doubled separator at a path start is the same path: the run of separators is the home's own.
      expect(journalReason('rm //Users/someone/x', '/Users/someone')).toBe('rm ~/x')
    })

    it('replaces a drive home after a separator: the \\\\?\\ and \\\\.\\ prefixes, /C:\\ and file:///C:/', () => {
      expect(journalReason('rm \\\\?\\C:\\Users\\Someone\\x', windows)).toBe('rm \\\\?\\~\\x')
      expect(journalReason('rm \\\\.\\C:\\Users\\Someone\\x', windows)).toBe('rm \\\\.\\~\\x')
      expect(journalReason('rm \\\\?\\c:\\users\\someone\\x', windows)).toBe('rm \\\\?\\~\\x')
      expect(journalReason('rm /C:\\Users\\Someone\\x', windows)).toBe('rm /~\\x')
      expect(journalReason('open file:///C:/Users/Someone/x', windows)).toBe('open file:///~/x')
      expect(journalReason('rm x/C:\\Users\\Someone\\x and y\\c:/users/someone', windows)).toBe('rm x/~\\x and y\\~')
    })

    it('keeps a drive home that goes on from a path name, and an MSYS form after a separator or a name', () => {
      expect(journalReason('rm x/c/Users/Someone and /mnt/c/Users/Someone/x', windows)).toBe('rm x/c/Users/Someone and /mnt/c/Users/Someone/x')
      // A UNC server named c and a doubled separator before /c are not the MSYS form of the home.
      expect(journalReason('rm \\\\c\\Users\\Someone and /mnt//c/Users/Someone', windows)).toBe('rm \\\\c\\Users\\Someone and /mnt//c/Users/Someone')
      expect(journalReason(`rm xC:\\Users\\Someone\\x and ${windows}2`, windows)).toBe(`rm xC:\\Users\\Someone\\x and ${windows}2`)
    })

    it('keeps a home without a drive after a name or a separator: x/Users/someone, /System/Volumes/Data/Users/someone', () => {
      expect(journalReason('rm x/Users/someone and /System/Volumes/Data/Users/someone/x', '/Users/someone')).toBe('rm x/Users/someone and /System/Volumes/Data/Users/someone/x')
    })

    it('keeps a folder whose name only goes on from the home\'s', () => {
      expect(journalReason(`rm ${windows}2\\x and ${MSYS_HOME}_b`, windows)).toBe(`rm ${windows}2\\x and ${MSYS_HOME}_b`)
      expect(journalReason(`rm ${MAC_HOME}-old/x`, MAC_HOME)).toBe(`rm ${MAC_HOME}-old/x`)
    })
  })

  it('ignores blank lines without counting them, including CRLF endings', () => {
    const text = `\n${JSON.stringify(started)}\r\n\n   \n${JSON.stringify(stopped)}\r\n`
    expect(parseJournal(text)).toEqual({ events: [started, stopped], skipped: 0 })
  })

  it('returns no events for an empty file', () => {
    expect(parseJournal('')).toEqual({ events: [], skipped: 0 })
  })
})

describe('formatJournalLine', () => {
  it('writes one JSON object and one newline, with no newline inside', () => {
    const event: JournalEvent = { ...base, at: at(4), kind: 'session-error', session: null, message: 'line one\nline two' }
    const text = formatJournalLine(event)
    expect(text.endsWith('\n')).toBe(true)
    expect(text.slice(0, -1)).not.toContain('\n')
    expect(JSON.parse(text)).toEqual(event)
  })

  it('refuses an event outside the format instead of writing a line no reader would accept', () => {
    expect(() => formatJournalLine({ ...base, at: at(1), kind: 'coffee-break' } as unknown as JournalEvent)).toThrow(/journal/)
    expect(() => formatJournalLine({ ...waveStarted, wave: 'one' } as unknown as JournalEvent)).toThrow(/journal/)
    expect(() => formatJournalLine({ ...started, at: 'yesterday' })).toThrow(/journal/)
  })

  it('writes the parsed event, not the value it was given: undeclared keys are dropped', () => {
    const text = formatJournalLine({ ...stopped, secret: 'x' } as JournalEvent)
    expect(JSON.parse(text)).toEqual(stopped)
  })
})

describe('isRunId', () => {
  it('accepts the start time plus a short suffix and nothing that could leave the folder', () => {
    expect(isRunId(base.run)).toBe(true)
    for (const bad of ['', '../x', `../${base.run}`, `${base.run}/../../x`, `${base.run}.jsonl`, '2026-10-06T01:02:03.004Z-a1b2c3', 'run']) {
      expect(isRunId(bad)).toBe(false)
    }
  })
})
