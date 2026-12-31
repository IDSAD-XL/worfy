// The common setup of the Fault scenarios of an Autopilot Run (worfy-faults ticket 02): faultRun()
// builds the real Session registry, Orchestrators, launcher, run journal, cycle, LimitsTracker,
// PrTracker and Autopilot over the fake agent and a temporary git Project, the way harness() of
// test/contract/autopilot-limits.test.ts does (that file is not imported: a test file is no library).
// A scenario injects one fault through a script of the fake agent, and then hands what the Run left
// behind to checkRecovery (test/autopilot-invariants.ts) through recovery().
//
// - The Project: a git repository with Epic `demo` — Tickets 01 and 02 ready (Wave 1), 03 blocked by
//   both (Wave 2). The agent "does" a Wave by writing its Tickets' `Status:` when the Wave's command
//   reaches it (`marks`); every such write is a StatusWrite for I3 and a change the workflow watch
//   reports. `.git` is left out of the Project's snapshot: git keeps its own files there.
// - The agent: each Claude Code process plays a script of test/fixtures/agent-scripts, or lines the
//   test gives. The unattended Sessions play `scripts` in start order, the last one for every later
//   Session (the second Wave of a run and the next run both start a new one); attended Sessions play
//   `attendedScript`. `processes` puts a Claude process stub (claude-process-stub.ts) behind each
//   query, for the check that no process is left; the death of Claude Code itself is the script's
//   `crash` directive, not a signal.
// - The clock: one clock of the test (FaultClock) is the Limits' clock and timer, the PR tracker's
//   clock, the clock of the run's PR reads and of its background-task limits. Nothing on it moves
//   unless the test moves it. The settle limit (`settleMs`, without `settleOnClock`) and the journal's times stay real.
// - GitHub: the run reads PRs through its own PrTracker over the gh stand-in (gh-world.ts), so every
//   gh call lands in the stand-in's log for I2. `prs: false` gives the run no PR reads at all.
// - The Vendor: `claude` (default) or `codex` — the Project's Orchestrator then runs on the fake
//   Codex app-server (WORFY_CODEX=fake from test/setup-contract.ts) with a CODEX_HOME of the test;
//   its approval of the Harness's hooks is not checked here (codex-orchestrator.test.ts checks it).
// - Auto-continue (`autoContinue`, worfy-retry ticket 09): off unless asked; on, the pause before a
//   continuation after a temporary API error is a timer on the test's clock, as the Limits wait is.
// - The continuation ladder (worfy-stuck-agents ticket 05): `setAside: 'block'` makes the fake Orchestrator
//   carry out a set-aside message — each `ticket block demo NN "<reason>" --waits owner` it names writes the
//   Ticket `blocked` with `Blocked reason:` and `Waits:`, as harness/bin/ticket does, while the message's turn
//   runs. `mainRed` puts land's marker `main-red-demo.json` in a gate folder of the test, which the run reads
//   through readMainRed (src/main/gate/state.ts). `secondEpic` adds Epic `demo-b` (one open Ticket 01), so a
//   run over the queue `demo`, `demo-b` (start with `epics`) can go on to it (`done`: it is done already, and the
//   run ends there); the fake writes no status there.
// - A quiet turn (worfy-stuck-agents ticket 09): `quietHungMs` puts the Sessions' watch for a quiet turn on the
//   test's clock and gives the run that limit, so moving the clock makes a turn quiet and then hung.
// - A restart of the app (worfy-continuity ticket 02): restartApp() puts a new Autopilot over the same deps, so the
//   next start knows only what the journals say (AutopilotDeps.pastRuns reads them), nothing of the old one's memory.
//   Its continueCutOff() continues a Run the restart cut off in the same journal (AutopilotDeps.reopenJournal,
//   worfy-continuity ticket 06), after reading the external calls of its cut-off Wave (held-tickets.ts) from
//   `transcripts`: a folder of the test that stands for the Claude home's folder of the Project, empty unless the test
//   writes `<session>.jsonl` and `<session>/subagents/agent-<id>.jsonl` there.
// - Masking (worfy-prompt-privacy ticket 03): `masking` gives every Session in the Project those settings, with the
//   tables in a store of the test (`maskingStore`); `runWave` puts the Project's own "Run wave" template in place.
//
// A test file that imports this module mocks `electron` as autopilot-faults-api.test.ts does. The
// module's afterEach stops every run, closes every Session, kills every stub and fake process and
// removes the temporary folders, whether the test passed or not.
import { execFileSync, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterEach } from 'vitest'
import { ActionLauncher } from '../../src/main/actions/launch'
import { fakeInventoryStarter, fakeQueryFactory, FakeReleases, type FakeCall } from '../../src/main/agent/fake-query'
import { LimitsTracker, observeSessionLimits } from '../../src/main/agent/limits'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { SessionRegistry, STATIC_CLAUDE_PARTS, type QueryRequest } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { NO_OUTSIDE_SIGNS } from '../../src/main/agent/session/quiet-signs'
import { mainRedFileName, readMainRed } from '../../src/main/gate/state'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { heldTickets } from '../../src/main/autopilot/held-tickets'
import { openRun, readAlive, readPastRuns, readRecentRuns, reopenRun } from '../../src/main/autopilot/journal'
import { Autopilot, type AutopilotDeps, type TasksClock } from '../../src/main/autopilot/run'
import { ghRunner, PrTracker } from '../../src/main/github/prs'
import { LayoutStore } from '../../src/main/layout/store'
import { McpInventory } from '../../src/main/vendors/claude/mcp-inventory'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { CODEX_CAPABILITIES, codexCapabilities } from '../../src/main/vendors/codex/capabilities'
import { codexCommands } from '../../src/main/vendors/codex/commands'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { readWorkflow, type EpicStatusRunner } from '../../src/main/workflow/reader'
import { QUIET_MARK_MS } from '../../src/shared/agent/quiet'
import { DEFAULT_SETTINGS, type SessionSettings } from '../../src/shared/agent/settings'
import type { AutopilotBudget } from '../../src/shared/autopilot/budget'
import type { StartWindow } from '../../src/shared/autopilot/run-mode'
import { parseJournal, type JournalEvent, type TicketStatusState } from '../../src/shared/autopilot/journal'
import type { AutopilotState } from '../../src/shared/ipc/autopilot'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { CLAUDE_CAPABILITIES, type Capabilities } from '../../src/shared/vendors/capabilities'
import type { SessionAccount } from '../../src/shared/vendors/account'
import type { VendorId } from '../../src/shared/vendors/vendor'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import { MaskingStore } from '../../src/main/masking/store'
import type { RecoveryExpect, RecoveryInput, StatusWrite } from '../autopilot-invariants'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { StubProcesses, type StubKind } from './claude-process-stub'
import { ghWorld, STUB_COMMAND, type GhWorld, type StubAccount } from './gh-world'

const REPO_ROOT = join(import.meta.dirname, '..', '..')
export const AGENT_SCRIPTS = join(REPO_ROOT, 'test', 'fixtures', 'agent-scripts')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }

export const PROJECT = 'demo-000000f2'
export const EPIC = 'demo'
/** The second Epic of `secondEpic`: one open Ticket 01. */
export const EPIC_B = 'demo-b'

/** The reset of the refused 5-hour window in autopilot-limits.jsonl: 2026-10-05T07:10:00Z. */
export const LIMITS_RESET_MS = 1791184200 * 1000
/**
 * A jump of the test's clock longer than two hours is a sleep of the computer, for the Sessions' watch for a quiet turn
 * (worfy-polish ticket 420) and for the run's waits for its background tasks (worfy-polish ticket 425) and for the
 * Tickets still in work after the turn (worfy-polish ticket 484).
 */
const SLEEP_WATCH = { lookMs: 20, sleepMs: 2 * 60 * 60_000 }

/** The test's clock starts an hour before that reset. */
export const START_MS = LIMITS_RESET_MS - 3_600_000

/** A script of the fake agent: a fixture's name in test/fixtures/agent-scripts, or its lines. */
export type FaultScript = string | readonly Record<string, unknown>[]

/** What the agent writes into the Tickets of a Wave when the Wave's command reaches it; `none`: the test writes them. */
export type FaultMarks = 'done' | 'claimed' | 'none'

export interface FaultPrs {
  /** The gh accounts the stand-in knows (gh-world.ts); none by default — `pr list` needs none. */
  accounts?: readonly StubAccount[]
  /** prs.json of the stand-in: the repository's PRs, newest first; none by default. */
  pulls?: readonly Record<string, unknown>[]
  /**
   * How long one gh call may take (ghRunner's timeoutMs; default 15 s times the run's multiplier). A
   * function is asked at each call, so a test can let the later calls of a hung gh outlive its own waits.
   */
  timeoutMs?: number | (() => number)
  /** The tracker's intervals (PrTracker's baseIntervalMs and maxIntervalMs; default its own). */
  baseIntervalMs?: number
  maxIntervalMs?: number
  /** How often the run reads the PRs on the test's clock (AutopilotDeps.prsEveryMs; default the tracker's interval). */
  everyMs?: number
  /** The limit of the last read before run-stopped on the test's clock (AutopilotDeps.endReadMs). */
  endReadMs?: number
}

export interface FaultRunOptions {
  /** The scripts of the unattended Sessions in start order, the last for every later one (default autopilot-waves). */
  scripts?: readonly FaultScript[]
  /** The script of every attended Session (default autopilot-waves). */
  attendedScript?: FaultScript
  /** Default `done`. */
  marks?: FaultMarks
  /** A Claude process stub of this kind behind every Claude Code query; none by default. */
  processes?: StubKind | ((n: number, request: QueryRequest) => StubKind)
  /** The run's PR reads over the gh stand-in (default: on, with an empty gh world); false: no PR reads. */
  prs?: FaultPrs | false
  /** The Vendor of the Project's Orchestrator (default claude). */
  vendor?: VendorId
  /** With `codex`: the fake Codex script of each app-server process in start order, the last for every later one. */
  codexScripts?: readonly string[]
  /** How long a run settles before wave-unfinished, real time (default 60 s). */
  settleMs?: number
  /** That limit runs on the test's clock, so that a test can put the computer to sleep during it. */
  settleOnClock?: boolean
  /** The background-task limits on the test's clock (AutopilotDeps.backgroundStallMs, tasksGraceMs). */
  backgroundStallMs?: number
  tasksGraceMs?: number
  /**
   * A quiet turn (worfy-stuck-agents ticket 09): the limit of a quiet Orchestrator turn on the test's clock
   * (AutopilotDeps.quietHungMs). Given, every Session watches its turns for quiet on the test's clock too: the mark
   * after QUIET_MARK_MS, a look every 20 ms of real time, and no sign of life outside the agent's events. Absent: the
   * Sessions keep the app's own watch, on the wall clock, and the run its default limit.
   */
  quietHungMs?: number
  /** How long a Stop waits for the interrupted turn before the process is closed (default 100 ms). */
  haltTurnMs?: number
  /**
   * Auto-continue on for the Project (worfy-retry ticket 09): the run gets AutopilotDeps.retry with the
   * switch on, the pause's timer on the test's clock and no spread (each pause is the plan's own: 1, 5,
   * 15, 30, 60 minutes). Absent or false: no `retry` at all, the run as before worfy-retry.
   */
  autoContinue?: boolean
  /** Gets each view the Orchestrators publish (the app gives it to Auto-continue of a manual turn, worfy-retry ticket 08). */
  publish?: (view: OrchestratorView) => void
  /** The fake Orchestrator carries out the set-aside message (worfy-stuck-agents ticket 05); default: it does not. */
  setAside?: 'block' | 'ignore'
  /**
   * Each listed Ticket, while not blocked or done in the checkout, carries this worktree branch as the reader's
   * `fromBranch`; default none. A stand-in for a real Ticket worktree: the set-aside message names the branch
   * (worfy-polish 138).
   */
  fromBranch?: readonly { epic: string; num: number; branch: string }[]
  /** The Tickets of EPIC whose worktree branch the reader could not read (`unreadBranch`), while not blocked or done; the test may change the list. */
  unread?: readonly number[]
  /** The Project reads as in Silent mode for the set-aside message (worfy-polish 138); default Full. */
  silent?: boolean
  /** land's main-red marker for the Project's repository exists in the gate folder the run reads; default none. */
  mainRed?: boolean
  /** A second Epic, EPIC_B, with one Ticket 01, open (`true`) or already done (`done`); default none. */
  secondEpic?: boolean | 'done'
  /**
   * The Profile's list of MCP servers of every Claude Session (worfy-mcp-live ticket 05): the fake agent leaves
   * out what it does not name, and the Claude driver runs the MCP inventory over the first unattended script.
   * Absent: no list, no inventory.
   */
  mcpAllowlist?: readonly string[]
  /**
   * Masking of every Session in the Project (worfy-prompt-privacy ticket 03): these settings for a cwd in the
   * Project, the tables in a Masking store of the test (`maskingStore`). A function is asked at
   * each message, and may throw. Absent: the Sessions mask nothing.
   */
  masking?: MaskingSettings | (() => MaskingSettings)
  /** The Vendor account the Orchestrators give the Project's Sessions (worfy-accounts ticket 06); absent: none recorded. */
  account?: SessionAccount
  /** How often a run marks that it is alive, real time (AutopilotDeps.aliveEveryMs; default the app's). */
  aliveEveryMs?: number
  /** The Start window of a Run in `start-window` (AutopilotDeps.runSettings; the mode is the start's). */
  window?: StartWindow
  /** The budget of the Limits before each Wave (AutopilotDeps.budget); absent: no budget stops one. */
  budget?: AutopilotBudget
  /** The Project's "Run wave" template, given the Project's root; the default template when absent. */
  runWave?: (repo: string) => string
  /** The system the run is told it runs on (AutopilotDeps.platform); that of the test by default. */
  platform?: NodeJS.Platform
}

// ── the clock of the test ────────────────────────────────────────────────────

interface ClockTimer {
  id: number
  at: number
  fire: () => void
  /** The delay it was set with (setTimeout), null for one set for a time (schedule). */
  ms: number | null
  /** Whether the wait is over before `at`, asked at each move of the clock. */
  sooner?: () => boolean
}

/**
 * The test's clock: `now` moves only when the test moves it, and the timers set on it fire only then.
 * It is the run's TasksClock (setTimeout/clearTimeout) and the Limits' `schedule`.
 */
export class FaultClock implements TasksClock {
  private next = 1
  private readonly timers = new Map<number, ClockTimer>()
  constructor(public now: number) {}
  setTimeout = (fire: () => void, delay: number): number => this.add(this.now + delay, fire, delay)
  clearTimeout = (handle: unknown): void => {
    this.timers.delete(handle as number)
  }
  schedule = (at: number, fire: () => void, sooner?: () => boolean): (() => void) => {
    const id = this.add(at, fire, null, sooner)
    return () => {
      this.timers.delete(id)
    }
  }
  /** The timers now set, earliest first. */
  pending(): { at: number; ms: number | null }[] {
    return [...this.timers.values()].sort((a, b) => a.at - b.at).map(({ at, ms: delay }) => ({ at, ms: delay }))
  }
  /** Moves the clock by `delay` and fires, earliest first, the timers due by then; a timer set while they fire waits for the next move. */
  advance(delay: number): void {
    this.advanceTo(this.now + delay)
  }
  advanceTo(at: number): void {
    this.now = Math.max(this.now, at)
    const due = [...this.timers.values()].filter((timer) => timer.at <= this.now || timer.sooner?.() === true).sort((a, b) => a.at - b.at)
    for (const timer of due) {
      if (!this.timers.delete(timer.id)) continue
      timer.fire()
    }
  }
  private add(at: number, fire: () => void, delay: number | null, sooner?: () => boolean): number {
    const id = this.next++
    this.timers.set(id, { id, at, fire, ms: delay, ...(sooner === undefined ? {} : { sooner }) })
    return id
  }
}

// ── what every faultRun leaves for the afterEach ─────────────────────────────

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  // In reverse: the runs stop before their Sessions close, the processes die before the folders go.
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/**
 * Waits until `condition` holds, polling every 10 ms; throws after `limit` ms (times the run's multiplier).
 * `detail`, read when the wait times out, goes into the error after a new line: a faultRun's untilRun and
 * stopped give the run's journal (journalLine), so a failure shows which Wave stood and since when.
 */
export async function until(condition: () => boolean | Promise<boolean>, what: string, limit = 5000, detail?: () => string): Promise<void> {
  const started = Date.now()
  const end = started + ms(limit)
  while (!(await condition())) {
    if (Date.now() > end) {
      const head = `timed out waiting for ${what} (${Date.now() - started} ms)`
      throw new Error(detail === undefined ? head : `${head}\n${detail()}`)
    }
    await new Promise((done) => setTimeout(done, 10))
  }
}

/**
 * The events of a run's journal, one `<at> <kind>` per line, with the Wave of a wave-started and the Ticket and
 * state of a ticket-status: what a timed-out wait puts into its error.
 */
export function journalLine(events: readonly JournalEvent[]): string {
  if (events.length === 0) return 'the journal: no events'
  const what = (event: JournalEvent): string => {
    if (event.kind === 'wave-started') return ` wave ${event.wave} [${event.tickets.join(', ')}]`
    if (event.kind === 'ticket-status') return ` ${event.epic}/${event.ticket} ${event.state}`
    if (event.kind === 'run-stopped') return ` ${event.reason}`
    return ''
  }
  return ['the journal:', ...events.map((event) => `  ${event.at} ${event.kind}${what(event)}`)].join('\n')
}

// ── the Project ──────────────────────────────────────────────────────────────

const TICKETS = [
  { num: 1, blocked: '—' },
  { num: 2, blocked: '—' },
  { num: 3, blocked: '01, 02' },
] as const

const nn = (num: number): string => String(num).padStart(2, '0')

/** The journal's state of a `Status:` value, as the run reads it. */
function stateOf(status: string): TicketStatusState {
  const word = status.split(/\s/)[0]!.toLowerCase()
  if (word === 'done' || word === 'claimed' || word === 'blocked') return word
  return 'open'
}

/** `epic-status --json` over every Epic's Tickets, as the real script reads them. */
const runner: EpicStatusRunner = (cwd) => {
  const epics = readdirSync(join(cwd, '.scratch')).sort()
  const tickets = epics.flatMap((epic) => {
    const dir = join(cwd, '.scratch', epic, 'issues')
    return readdirSync(dir)
      .sort()
      .map((name) => {
        const text = readFileSync(join(dir, name), 'utf8')
        const field = (key: string) => new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(text)?.[1] ?? null
        const status = field('Status')
        const blocked = field('Blocked by')
        const state = { done: 'done', claimed: 'work', blocked: 'blocked', open: 'open' }[stateOf(status ?? '')]
        const nums = blocked && blocked !== '—' ? blocked.split(',').map((each) => Number(each.trim())) : []
        const match = /^(\d+)-(.*)\.md$/.exec(name)!
        const reason = field('Blocked reason')
        const waits = field('Waits')
        // `Done pending: <PR>` stands for a done mark that waits in the docs queue of `land`.
        const pending = field('Done pending')
        const statusAt = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z/u.exec(status ?? '')?.[0]
        return {
          epic,
          num: Number(match[1]),
          slug: match[2],
          title: text.split('\n')[0]!.replace(/^#\s*/, ''),
          statusRaw: status,
          state,
          blockedRaw: blocked,
          blockedNums: nums,
          blockedParsed: true,
          ...(reason === null ? {} : { blockedReason: reason }),
          ...(waits === null ? {} : { waits }),
          ...(pending === null ? {} : { donePending: Number(pending) }),
          ...(statusAt === undefined ? {} : { statusAt }),
        }
      })
  })
  return Promise.resolve(JSON.stringify({ ref: 'main', epics: epics.map((epic) => ({ epic, hasSpec: true, hasMap: false })), tickets }))
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=worfy test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' })
}

/** Every file of `root` but `.git`: path → bytes as base64. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const path = join(folder, entry.name)
      if (entry.isDirectory()) walk(path)
      else out[relative(root, path)] = readFileSync(path).toString('base64')
    }
  }
  walk(root)
  return out
}

// ── the setup ────────────────────────────────────────────────────────────────

/** The texts of a fake Codex log's `turn/start` requests. */
function codexTurnTexts(log: string): string[] {
  let text: string
  try {
    text = readFileSync(log, 'utf8')
  } catch {
    return []
  }
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { method?: string; params?: { input?: { type?: string; text?: string }[] } })
    .filter((each) => each.method === 'turn/start')
    .map((each) => (each.params?.input ?? []).flatMap((item) => (item.type === 'text' && item.text !== undefined ? [item.text] : [])).join('\n'))
}

export function faultRun(options: FaultRunOptions = {}) {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-autopilot-faults-')))
  // The PR reads the run started that have not ended yet. A Force stop or the quit does not wait for them
  // (Autopilot's endRead drops the answer, pollPrs never awaited it), so their gh stand-in may still be
  // starting when the run has stopped, and its first act is a line in gh/calls.jsonl. Removing the
  // folder under it failed with ENOTEMPTY (worfy-polish ticket 90). A read settles only once each of
  // its gh processes has exited (ghRunner answers on the process's close), so the folder goes after
  // the last of them.
  // The same for the workflow reads of the run (Autopilot's readAndFeed): one still reading when the folder
  // went answered "Project folder not found" and logged it after the file's last test.
  const prReads = new Set<Promise<unknown>>()
  const workflowReads = new Set<Promise<unknown>>()
  // And the Layouts: what a store holds back would make the folder again after the removal.
  const layouts: LayoutStore[] = []
  cleanups.push(async () => {
    while (prReads.size > 0 || workflowReads.size > 0) await Promise.allSettled([...prReads, ...workflowReads])
    for (const each of layouts) each.flushAll()
    removeTestTree(scratch)
  })
  const repo = join(scratch, 'repo')
  const dataRoot = join(scratch, 'data-root')
  const env = { WORFY_DATA_DIR: dataRoot }
  mkdirSync(join(repo, '.scratch', EPIC, 'issues'), { recursive: true })
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(dataRoot, { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), '# demo\n')
  const ticketFile = (num: number): string => join('.scratch', EPIC, 'issues', `${nn(num)}-ticket-${num}.md`)
  /** A Ticket's file; `blocked`: the `Blocked reason:` and `Waits:` lines `ticket block` writes. */
  const ticketText = (num: number, status: string, blocked?: { reason: string; waits: string }): string => {
    const by = TICKETS.find((each) => each.num === num)!.blocked
    const lines = blocked === undefined ? [] : [`Blocked reason: ${blocked.reason}`, `Waits: ${blocked.waits}`]
    return [`# ${nn(num)} — Ticket ${num}`, '', 'Type: task', `Status: ${status}`, ...lines, `Blocked by: ${by}`, '', '## Где в коде', '', `- \`src/f${num}.ts\``, ''].join('\n')
  }
  for (const { num } of TICKETS) writeFileSync(join(repo, ticketFile(num)), ticketText(num, 'open'))
  if (options.secondEpic !== undefined && options.secondEpic !== false) {
    mkdirSync(join(repo, '.scratch', EPIC_B, 'issues'), { recursive: true })
    writeFileSync(join(repo, '.scratch', EPIC_B, 'spec.md'), '# demo-b\n')
    writeFileSync(join(repo, '.scratch', EPIC_B, 'issues', '01-ticket-1.md'), ['# 01 — Ticket 1', '', 'Type: task', `Status: ${options.secondEpic === 'done' ? 'done — 2026-11-05' : 'open'}`, 'Blocked by: —', '', '## Где в коде', '', '- `src/b1.ts`', ''].join('\n'))
  }
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'demo')
  const projectBefore = snapshot(repo)

  const clock = new FaultClock(START_MS)
  const vendor: VendorId = options.vendor ?? 'claude'

  // The scripts: a fixture by name, or the test's lines written into a folder of its own.
  const scriptsDir = join(scratch, 'scripts')
  mkdirSync(scriptsDir, { recursive: true })
  let written = 0
  const placed = (script: FaultScript): { dir: string; name: string } => {
    if (typeof script === 'string') return { dir: AGENT_SCRIPTS, name: script }
    const name = `script-${++written}`
    writeFileSync(join(scriptsDir, `${name}.jsonl`), script.map((line) => JSON.stringify(line)).join('\n') + '\n')
    return { dir: scriptsDir, name }
  }
  const unattendedScripts = (options.scripts ?? ['autopilot-waves']).map(placed)
  if (unattendedScripts.length === 0) throw new Error('faultRun: scripts is empty')
  const attendedScript = placed(options.attendedScript ?? 'autopilot-waves')

  // Claude Code: the fake agent, a stub process behind each query when asked.
  const releases = new FakeReleases()
  /** Every call of every Claude Code query in order, with the query's number and how its Session was launched. */
  const calls: { query: number; unattended: boolean; call: FakeCall }[] = []
  const stubKind = options.processes
  const processes = stubKind === undefined ? null : new StubProcesses(typeof stubKind === 'function' ? stubKind : () => stubKind)
  if (processes !== null) cleanups.push(() => processes.stopAll())
  let queries = 0
  let unattendedQueries = 0
  const tracker = new LimitsTracker({ dataDir: dataRoot, now: () => clock.now })
  const claudeFactory = tracker.observe((request) => {
    const query = ++queries
    const unattended = request.unattended === true
    const script = unattended ? unattendedScripts[Math.min(unattendedQueries++, unattendedScripts.length - 1)]! : attendedScript
    const listed = options.mcpAllowlist
    const fake = fakeQueryFactory({
      scriptsDir: script.dir,
      script: script.name,
      releases,
      record: (call) => calls.push({ query, unattended, call }),
      ...(listed === undefined ? {} : { mcpAllowlist: () => Promise.resolve(listed) }),
    })
    return (processes === null ? fake : processes.wrap(fake))(request)
  })

  // Codex: the fake app-server under scriptNode(), each process with its own script and log.
  const codexHome = join(scratch, 'codex-home')
  mkdirSync(codexHome, { recursive: true })
  const codexLogs: string[] = []
  const codexChildren: ChildProcess[] = []
  cleanups.push(async () => {
    for (const child of codexChildren.splice(0)) {
      if (child.pid === undefined || hasExited(child)) continue
      const exited = new Promise<void>((done) => child.once('exit', () => done()))
      child.kill('SIGKILL')
      await exited
    }
  })
  const codexScripts = options.codexScripts ?? ['turn', 'autopilot-wave', 'resume']
  const codex = codexSessions(() => {
    const index = codexLogs.length
    const log = join(scratch, `codex-${index + 1}.log`)
    codexLogs.push(log)
    return Promise.resolve({
      runtime: RUNTIME,
      appPath: REPO_ROOT,
      clientVersion: '9.9.9',
      env: { ...process.env, CODEX_HOME: codexHome, WORFY_CODEX_HOME: codexHome, WORFY_CODEX_SCRIPT: codexScripts[Math.min(index, codexScripts.length - 1)]!, WORFY_CODEX_LOG: log },
      spawnProcess: (_file: string, args: readonly string[], spawnOptions: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), [...args], spawnOptions)
        codexChildren.push(child)
        return child
      },
      log: () => undefined,
    })
  })

  const inventoryScript = unattendedScripts[0]!
  const inventory = options.mcpAllowlist === undefined ? null : new McpInventory(fakeInventoryStarter({ scriptsDir: inventoryScript.dir, script: inventoryScript.name }))
  const claude = claudeSessions(claudeFactory, {}, inventory)
  // The test moves its clock in jumps: one over SLEEP_WATCH's is the computer's sleep, a shorter one is time awake.
  const quiet = options.quietHungMs === undefined ? {} : { markMs: QUIET_MARK_MS, ...SLEEP_WATCH, now: () => clock.now, outside: () => Promise.resolve(NO_OUTSIDE_SIGNS) }
  const maskingStore = new MaskingStore(join(scratch, 'masking', 'store.json'))
  const masking = options.masking
  const registry = new SessionRegistry(
    {
      sessionsOf: (each) => (each === 'codex' ? codex : claude),
      partsOf: (each) => (each === 'codex' ? { capabilities: codexCapabilities, commands: codexCommands } : STATIC_CLAUDE_PARTS),
    },
    undefined,
    undefined,
    quiet,
    null,
    masking === undefined ? null : { settings: (cwd) => (cwd === repo || cwd.startsWith(`${repo}${sep}`) ? (typeof masking === 'function' ? masking() : masking) : null), store: maskingStore, copiesDir: join(dataRoot, 'attachments', 'masked') },
  )
  cleanups.push(() => registry.closeAll())

  // The Tickets: what the agent writes, each write a StatusWrite and a change the watch reports.
  const statusWrites: StatusWrite[] = []
  const watchers = new Set<() => void>()
  const setStatus = (num: number, status: string, blocked?: { reason: string; waits: string }): void => {
    writeFileSync(join(repo, ticketFile(num)), ticketText(num, status, blocked))
    statusWrites.push({ at: new Date().toISOString(), file: ticketFile(num), ticket: nn(num), state: stateOf(status) })
    for (const watcher of watchers) watcher()
  }
  let marks: FaultMarks = options.marks ?? 'done'
  const setMarks = (value: FaultMarks): void => {
    marks = value
  }
  // The fake Orchestrator carries out a set-aside message (`setAside: 'block'`): the `ticket block` it names.
  registry.observe((_sessionId, event) => {
    if (event.type !== 'prompt' || options.setAside !== 'block') return
    for (const match of event.text.matchAll(/\bticket block (\S+) (\d+) "([^"]*)" --waits (\w+)/gu)) {
      if (match[1] !== EPIC) continue
      setStatus(Number(match[2]), 'blocked 2026-11-05T10:00Z', { reason: match[3]!, waits: match[4]! })
    }
  })
  registry.observe((_sessionId, event) => {
    if (event.type !== 'prompt' || marks === 'none') return
    const status = marks === 'done' ? 'done — 2026-11-05' : 'claimed — 2026-11-05'
    const command = /^[ \t]*\/(?:worfy:)?epic-wave\b(.*)$/mu.exec(event.text)?.[1]
    if (command === undefined) return
    const named = [...command.replaceAll(EPIC, ' ').matchAll(/\b\d+\b/gu)].map((match) => Number(match[0]))
    for (const num of named) setStatus(num, status)
  })

  const picks = new Map<string, SessionSettings>()
  const capabilities: Record<VendorId, Capabilities> = { claude: CLAUDE_CAPABILITIES, codex: CODEX_CAPABILITIES }
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  layouts.push(layout)
  const orchestrators = new Orchestrators({
    layout,
    projectPath: () => repo,
    registry,
    vendor: () => vendor,
    ...(options.account === undefined ? {} : { account: () => options.account as SessionAccount }),
    // Claude Code: the app's store; Codex: Auto, as a person picks it there (codex-orchestrator.test.ts).
    settings:
      vendor === 'codex'
        ? { read: (_projectId, nodeId) => picks.get(nodeId) ?? { ...DEFAULT_SETTINGS, permissionMode: 'acceptEdits' }, write: (_projectId, nodeId, settings) => void picks.set(nodeId, settings) }
        : new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    transcript: () => Promise.resolve({ model: null, statusBlock: null }),
    capabilities: (each) => Promise.resolve(capabilities[each]),
    harnessHooks: () => undefined,
    broadcast: () => undefined,
    publish: (view) => options.publish?.(view),
  })
  const workflow = async (root: string) => {
    const model = (await readWorkflow({ root, claudeHome: join(scratch, 'claude-home'), env: () => Promise.resolve(process.env) }, runner)).model
    const tickets = model.tickets.map((ticket) => {
      // As the reader: a Ticket blocked or done in the checkout keeps the checkout's status, with no branch.
      const open = ticket.state !== 'blocked' && ticket.state !== 'done'
      const branch = open ? options.fromBranch?.find((each) => each.epic === ticket.epic && each.num === ticket.num)?.branch : undefined
      const unread = open && options.unread?.includes(ticket.num) === true && ticket.epic === EPIC ? { unreadBranch: `${EPIC}/${nn(ticket.num)}` } : {}
      return branch === undefined ? { ...ticket, ...unread } : { ...ticket, ...unread, fromBranch: branch }
    })
    return { ...model, tickets }
  }
  const launcher = new ActionLauncher({
    projectRoot: () => repo,
    settings: () => ({ actionTemplates: { ...DEFAULT_ACTION_TEMPLATES, ...(options.runWave === undefined ? {} : { runWave: options.runWave(repo) }) } }),
    branch: () => Promise.resolve('main'),
    workflow,
    sessions: { create: () => ({ nodeId: 'n', sessionId: 's' }) as never },
    orchestrators,
    registry,
    bindings: { setLaunch: () => undefined },
    pollMs: 5,
    waitMs: 200,
  })

  // GitHub: the run's own PrTracker over the gh stand-in.
  let gh: GhWorld | null = null
  let prs: PrTracker | null = null
  /** The tracker as the run reads it: each read is kept in prReads until it settles. */
  let prReader: Pick<PrTracker, 'read'> | null = null
  const prOptions = options.prs === false ? null : (options.prs ?? {})
  if (prOptions !== null) {
    const world = ghWorld(join(scratch, 'gh'), { accounts: prOptions.accounts ?? [] })
    gh = world
    if (prOptions.pulls !== undefined) writeFileSync(join(world.dir, 'prs.json'), JSON.stringify(prOptions.pulls))
    // The developer's own gh tokens stay out, as in gh-world.ts.
    const ghEnv = { ...process.env, GH_TOKEN: undefined, GITHUB_TOKEN: undefined, GH_ENTERPRISE_TOKEN: undefined, GITHUB_ENTERPRISE_TOKEN: undefined, ...world.env }
    const timeoutMs = prOptions.timeoutMs ?? ms(15_000)
    const tracker = new PrTracker({
      run: (args, cwd, extra, output) => ghRunner({ command: STUB_COMMAND, env: () => Promise.resolve(ghEnv), timeoutMs: typeof timeoutMs === 'number' ? timeoutMs : timeoutMs() })(args, cwd, extra, output),
      now: () => clock.now,
      ...(prOptions.baseIntervalMs === undefined ? {} : { baseIntervalMs: prOptions.baseIntervalMs }),
      ...(prOptions.maxIntervalMs === undefined ? {} : { maxIntervalMs: prOptions.maxIntervalMs }),
    })
    prs = tracker
    prReader = {
      read: (root, branches) => {
        const read = tracker.read(root, branches)
        prReads.add(read)
        const settled = (): void => void prReads.delete(read)
        read.then(settled, settled)
        return read
      },
    }
  }

  // land's gate folder: the registry names the repository `demo`; with `mainRed` its marker is there.
  const gateDir = join(scratch, 'gate')
  mkdirSync(join(gateDir, 'state'), { recursive: true })
  writeFileSync(join(gateDir, 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: repo }] }))
  const redMain = (): void =>
    writeFileSync(
      join(gateDir, 'state', mainRedFileName('demo')),
      JSON.stringify({ sha: 'abc1234', pr: 41, since: '2026-11-05T09:00:00Z', url: 'https://github.com/o/r/actions/runs/1', line: 'main red since PR #41', at: '2026-11-05T09:01:00Z' }),
    )
  if (options.mainRed === true) redMain()

  // The Claude home's folder of the Project for the external calls of a cut-off Wave (worfy-continuity ticket 06).
  const transcripts = join(scratch, 'transcripts')
  mkdirSync(transcripts, { recursive: true })

  const states: AutopilotState[] = []
  /** The Project is paused (worfy-polish ticket 183). */
  let paused = false
  const setPaused = (value: boolean): void => {
    paused = value
  }
  /** Why the run's reads of the workflow fail (failWorkflow); null: they do not. */
  let unreadable: string | null = null
  const failWorkflow = (message: string): void => {
    unreadable = message
  }
  /** Called as each read of the workflow by the run begins (onWorkflowRead). */
  let workflowRead: () => void = () => undefined
  const onWorkflowRead = (listener: () => void): void => {
    workflowRead = listener
  }
  /** Called as each read of land's main-red marker by the run begins (onMainRead). */
  let mainRead: () => void = () => undefined
  const onMainRead = (listener: () => void): void => {
    mainRead = listener
  }
  const deps: AutopilotDeps = {
    paused: () => paused,
    projectRoot: () => repo,
    selfRefusal: () => Promise.resolve(null),
    // Each read is kept in workflowReads until it settles.
    workflow: (root) => {
      workflowRead()
      const read = unreadable === null ? workflow(root) : Promise.reject(new Error(unreadable))
      workflowReads.add(read)
      const settled = (): void => void workflowReads.delete(read)
      read.then(settled, settled)
      return read
    },
    watchWorkflow: (_root, onChange) => {
      watchers.add(onChange)
      return Promise.resolve(() => {
        watchers.delete(onChange)
      })
    },
    orchestrators,
    registry,
    waves: launcher,
    journal: (start) => openRun(start, { env }),
    // The checkpoint of the Project's last Run (worfy-continuity ticket 02): resumable from its journals.
    pastRuns: (projectId) => readPastRuns(projectId, { env }),
    reopenJournal: (run) => reopenRun(run, { env }),
    aliveAt: (run) => readAlive(run, { env }),
    ...(options.aliveEveryMs === undefined ? {} : { aliveEveryMs: options.aliveEveryMs }),
    ...(options.platform === undefined ? {} : { platform: options.platform }),
    heldTickets: (cut) =>
      heldTickets(
        {
          transcriptPath: (_root, sessionId) => {
            const path = join(transcripts, `${sessionId}.jsonl`)
            return Promise.resolve(existsSync(path) ? path : null)
          },
        },
        cut,
      ),
    harness: () => 'plugin',
    keepAwake: () => ({ start: () => undefined, stop: () => undefined }),
    onChange: (state) => states.push(state),
    settleMs: options.settleMs ?? 60_000,
    ...(options.settleOnClock === true ? { settleClock: clock } : {}),
    mainRed: (root) => {
      mainRead()
      return readMainRed(gateDir, root)
    },
    ticketTool: () => 'ticket',
    projectMode: () => Promise.resolve(options.silent === true ? 'silent' : 'full'),
    limits: {
      state: () => tracker.snapshot(),
      observeSession: (isSession, listener) => observeSessionLimits((sink) => registry.observe(sink), isSession, listener),
      send: (sessionId, text, run) => {
        registry.get(sessionId).send(text, [], { own: true, ...(run === undefined ? {} : { run }) })
      },
      now: () => clock.now,
      schedule: clock.schedule,
    },
    tasksClock: clock,
    sleepWatch: SLEEP_WATCH,
    haltTurnMs: options.haltTurnMs ?? 100,
    ...(options.autoContinue === true
      ? {
          retry: {
            enabled: () => true,
            send: (sessionId: string, text: string, run?: string) => {
              registry.get(sessionId).send(text, [], { own: true, ...(run === undefined ? {} : { run }) })
            },
            now: () => clock.now,
            schedule: clock.schedule,
            random: () => 0.5,
          },
        }
      : {}),
    ...(options.window === undefined ? {} : { runSettings: () => ({ mode: 'fastest' as const, window: options.window! }) }),
    ...(options.budget === undefined ? {} : { budget: { settings: () => options.budget!, runs: (projectId: string) => readRecentRuns(projectId, { env }) } }),
    ...(options.backgroundStallMs === undefined ? {} : { backgroundStallMs: options.backgroundStallMs }),
    ...(options.tasksGraceMs === undefined ? {} : { tasksGraceMs: options.tasksGraceMs }),
    ...(options.quietHungMs === undefined ? {} : { quietHungMs: options.quietHungMs }),
    ...(prReader === null || prOptions === null
      ? {}
      : {
          prs: prReader,
          prsClock: clock,
          ...(prOptions.everyMs === undefined ? {} : { prsEveryMs: prOptions.everyMs }),
          ...(prOptions.endReadMs === undefined ? {} : { endReadMs: prOptions.endReadMs }),
        }),
  }
  let autopilot = new Autopilot(deps)
  const firstAutopilot = autopilot
  cleanups.push(() => firstAutopilot.stopAll())
  launcher.attachAutopilot(autopilot)
  /**
   * The app started again (worfy-continuity ticket 02): a new Autopilot over the same Project, Orchestrators and
   * journals, with nothing of the old one's memory. The old one must have no run going on.
   */
  const restartApp = (): Autopilot => {
    const old = autopilot
    if (old.running(PROJECT)) throw new Error('restartApp: a run of the old Autopilot goes on')
    autopilot = new Autopilot(deps)
    const next = autopilot
    cleanups.push(() => next.stopAll())
    launcher.attachAutopilot(next)
    return next
  }

  // ── reads for the test ──

  /** The journal files of the Project's runs, oldest first (their names begin with the start time). */
  const journalFiles = (): string[] => {
    try {
      return readdirSync(join(dataRoot, 'autopilot'))
        .filter((name) => name.endsWith('.jsonl'))
        .sort()
        .map((name) => join(dataRoot, 'autopilot', name))
    } catch {
      return []
    }
  }
  const journals = (): string[] => journalFiles().map((file) => readFileSync(file, 'utf8'))
  /** The events of run `n` (1: the scenario's Run, 2: the first new start, …). */
  const journal = (n = 1): JournalEvent[] => parseJournal(journals()[n - 1] ?? '').events
  const kinds = (n = 1): string[] => journal(n).map((event) => event.kind)
  /** The texts the Orchestrator got, in order: what each Claude Code query or Codex turn was sent. */
  const messages = (): string[] =>
    vendor === 'codex'
      ? codexLogs.flatMap(codexTurnTexts)
      : calls.flatMap(({ call }) => (call.kind === 'message' ? [call.text] : []))
  /** The Claude Code queries in start order: how each Session was launched and the texts it got. */
  const queriesOf = (): { unattended: boolean; messages: string[]; calls: FakeCall[] }[] => {
    const out: { unattended: boolean; messages: string[]; calls: FakeCall[] }[] = []
    for (const { query, unattended, call } of calls) {
      const each = (out[query - 1] ??= { unattended, messages: [], calls: [] })
      each.calls.push(call)
      if (call.kind === 'message') each.messages.push(call.text)
    }
    return out
  }
  const state = (): AutopilotState => autopilot.state(PROJECT)
  /** Starts the run, over the queue `epics` when given; a refused start answers its reason instead of throwing. */
  const start = async (epics?: readonly string[]): Promise<{ refusal: string | null }> => {
    try {
      await autopilot.start(PROJECT, EPIC, epics === undefined ? {} : { epics: [...epics] })
      return { refusal: null }
    } catch (error) {
      return { refusal: error instanceof Error ? error.message : String(error) }
    }
  }
  let restart: { refusal: string | null } | null = null
  /**
   * The new start after the Run stopped (I6), kept for recovery(). It answers at once: a stop of the
   * run's own while background tasks live gives the Orchestrator back to a person as it runs
   * (worfy-autopilot-queue ticket 08), and the new run waits while it is busy (ADR-0099); a graceful
   * Stop leaves it unattended, and a new run takes that Session over as it runs (worfy-polish ticket 50).
   */
  const startAgain = async (): Promise<{ refusal: string | null }> => {
    restart = await start()
    return restart
  }
  /** until() over run `n`: a time-out puts the run's journal and its state into the error. */
  const untilRun = (n: number, condition: () => boolean | Promise<boolean>, what: string, limit?: number): Promise<void> =>
    until(condition, what, limit, () => `${journalLine(journal(n))}\nthe state: ${JSON.stringify(state())}`)
  const stopped = (n: number): Promise<void> => untilRun(n, () => journal(n).some((event) => event.kind === 'run-stopped') && state().status === 'stopped', `run ${n} to stop`)
  /** What checkRecovery needs, read now. */
  const recovery = (expect: RecoveryExpect): RecoveryInput => ({
    journals: journals(),
    messages: messages(),
    ...(gh === null ? {} : { gh: gh.calls() }),
    statusWrites: [...statusWrites],
    projectBefore,
    projectAfter: snapshot(repo),
    restart,
    expect,
  })

  return {
    /** The app's Autopilot: a new one after restartApp(). */
    get autopilot(): Autopilot {
      return autopilot
    },
    restartApp,
    setPaused,
    registry,
    /** The Masking store of the Sessions' tables (`masking`); empty without it. */
    maskingStore,
    orchestrators,
    launcher,
    tracker,
    clock,
    releases,
    /** The Claude process stubs; null without `processes`. */
    processes,
    /** The gh stand-in's world (its folder is GH_STUB_DIR); null with `prs: false`. */
    gh,
    prs,
    /**
     * How many of the run's PR reads have not settled yet. A read settles on the close of its last gh
     * process, which may come after that process is gone (worfy-polish ticket 129).
     */
    prsReading: (): number => prReads.size,
    vendor,
    repo,
    scratch,
    /** The folder that stands for the Claude home's folder of the Project: the transcripts heldTickets reads. */
    transcripts,
    dataRoot,
    codexHome,
    codexLogs,
    states,
    statusWrites,
    setStatus,
    setMarks,
    /** Every later read of the workflow by the run fails with this message. */
    failWorkflow,
    /** Calls the listener as each later read of the workflow by the run begins. */
    onWorkflowRead,
    /** Calls the listener as each later read of the main-red marker by the run begins. */
    onMainRead,
    /** Puts land's main-red marker in place now, in the middle of the run (`mainRed`: from its start). */
    redMain,
    watchers,
    journals,
    journal,
    kinds,
    untilRun,
    messages,
    queries: queriesOf,
    state,
    start,
    startAgain,
    stopped,
    snapshot: () => snapshot(repo),
    projectBefore,
    recovery,
  }
}

export type FaultRun = ReturnType<typeof faultRun>
