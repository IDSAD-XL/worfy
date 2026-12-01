// The Limits ledger computed from what the main process read and the Claude Code transcripts (worfy-polish ticket 193):
// the scope's responses and facts, buildLedger, the cache losses, the calibration (estimateShare) and the lines before a
// cache loss. The app runs it in the transcript index's worker thread (src/main/usage/transcript-index/), next to the
// parses, so the main process gets a LedgerView of a few KB, not the records; LedgerService (service.ts) runs it in its
// own thread when it has no index (tests). No Electron module here: the worker bundles it.
//
// A question carries what only the main process reads — the Canvas, limits.json, usage.json, the Runs' Journals with
// their transcripts, the live Codex responses, the Codex threads' facts, the Bindings — as plain data; the transcripts
// come from `LedgerTranscripts`.
import { claudeWindowMinutes, type LimitsState } from '../../shared/agent/limits'
import { countedAt, type UsageLedger } from '../../shared/assistant/budget'
import type { JournalFacts } from '../../shared/flight-recorder/from-journal'
import type { RunFacts } from '../../shared/flight-recorder/spans'
import type { LedgerCacheView, LedgerScope, LedgerView } from '../../shared/ipc/ledger'
import { CACHE_LOSS_CAUSES, cacheLosses, lifetimeOf, newStartEstimate, type CacheLoss, type JournalMark } from '../../shared/usage/cache-loss'
import { buildLedger, ledgerPlacer, type AssistantCall, type LedgerInput, type LedgerResponse, type SessionBinding } from '../../shared/usage/ledger'
import { contextOf, type UsageRecord } from '../../shared/usage/response.mjs'
import { estimateShare, REASONS, shareOf, type NoShareEstimate, type ShareEstimate } from '../../shared/usage/share-estimate.mjs'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'
import type { Period, WorkFact } from '../../shared/work-track/facts'
import { periodBounds } from '../../shared/work-track/lanes'
import { withCodexPart, type CanvasSession, type ClaudePart, type ProjectTranscripts, type ProjectTranscriptsInput } from '../work-track/transcripts'
import { withWaveParents, type JournalWave } from '../work-track/wave-parents'
import type { OtherProjectsInput } from './other-projects'
import type { OtherProjectsAnswer } from './transcript-index/index'

/** A Session with a Node on the Canvas; `orchestrator` for the Orchestrator Node's. */
export interface LedgerCanvasSession extends CanvasSession {
  orchestrator: boolean
}

/** A Run as the ledger reads it: its Journal and the responses of its transcripts within its Waves. Plain data. */
export interface LedgerRun {
  facts: RunFacts
  usage: UsageRecord[]
  /** Its `limits-hit` and `resumed` lines. */
  marks: JournalMark[]
  /** The Sessions its Waves went to. */
  sessions: string[]
  /** Its facts as Work track shows them (journalRunFacts of src/main/work-track/service.ts). */
  track: { facts: WorkFact[]; waves: JournalWave[] }
  start: number
  /** Its stop, else its last line; now while it goes on. */
  end: number
  vendor: JournalFacts['vendor'] | null
  actual: JournalFacts['actual'] | null
}

/** What the main process read for a ledger, but the Claude Code transcripts. Plain data: it is cloned into the worker. */
export interface LedgerQuestion {
  projectId: string
  scope: LedgerScope
  /** The time of the read, in ms. */
  now: number
  root: string
  platform: NodeJS.Platform
  canvas: readonly LedgerCanvasSession[]
  limits: LimitsState | null
  assistant: UsageLedger | null
  /** Scope `run`: that Run alone; else the Runs that overlap the period. */
  runs: readonly LedgerRun[]
  /** The live Codex responses worfy saw (live.ts), each once. */
  live: readonly UsageRecord[]
  /** The part of the Project's Codex threads over the scope's period (codexPart); null — none. */
  codex: ClaudePart | null
  /** The folders whose Sessions usage.json counts: their transcripts are not read. */
  exclude: readonly string[]
  /** The Bindings of the Sessions of the scope's responses (ledgerSessions gives them); none when there are none. */
  bindings: readonly SessionBinding[]
}

/** What the main process read for the lines before a cache loss of a Session. */
export interface LedgerCacheQuestion {
  projectId: string
  session: string
  now: number
  root: string
  platform: NodeJS.Platform
  canvas: readonly LedgerCanvasSession[]
  limits: LimitsState | null
  assistant: UsageLedger | null
  exclude: readonly string[]
}

/** Where the Claude Code transcripts come from: the transcript index, or the readers over the app's caches. */
export interface LedgerTranscripts {
  /** The Claude Code part of the Project's transcripts (claudePart of src/main/work-track/transcripts.ts). */
  claude(input: ProjectTranscriptsInput): Promise<ClaudePart>
  /** The responses of the other folders of the Claude home, with how many files could not be read. */
  others(input: OtherProjectsInput): Promise<OtherProjectsAnswer>
}

/** How far back the lines before a cache loss read the Project's transcripts when the window is not known. */
const WEEK_MS = 7 * 24 * 60 * 60_000
const iso = (ms: number): string => new Date(ms).toISOString()

/** A response for the ledger: a Codex one keeps its Vendor, a Claude one has none (Claude Code). */
const forLedger = (record: UsageRecord & { vendor?: 'codex' }): LedgerResponse => record

/**
 * The cache losses of the responses, each conversation — a Session or one Subagent — on its own, with the Journal lines
 * of the Runs whose Waves went to its Session (none outside every Run): cacheLosses takes the Journal of the Run the
 * conversation ran in.
 */
function lossesOf(records: readonly UsageRecord[], marksOf: (session: string) => JournalMark[]): CacheLoss[] {
  const conversations = new Map<string, UsageRecord[]>()
  for (const record of records) {
    const key = `${record.session}\0${record.subagent ?? ''}`
    const list = conversations.get(key)
    if (list === undefined) conversations.set(key, [record])
    else list.push(record)
  }
  return [...conversations.values()].flatMap((list) => cacheLosses(list, { journal: marksOf(list[0]!.session) }))
}

function lossSummary(losses: readonly CacheLoss[]): LedgerView['cacheLosses'] {
  const sum = (list: readonly CacheLoss[]) => ({ losses: list.length, tokens: list.reduce((all, loss) => all + loss.tokens, 0), cost: list.reduce((all, loss) => all + loss.cost, 0) })
  return { byCause: CACHE_LOSS_CAUSES.map((cause) => ({ cause, ...sum(losses.filter((loss) => loss.cause === cause)) })), total: sum(losses) }
}

function calibrationOf(estimate: ShareEstimate | NoShareEstimate, unreadable: number): LedgerView['calibration'] {
  if (estimate.estimate) {
    const { utilization, since, until, weight, k, low, high } = estimate
    return { estimate: true, utilization, since, until, weight, k, low, high, unreadable }
  }
  const { reason, utilization, since, until, weight } = estimate
  return { estimate: false, reason, why: REASONS[reason], utilization, since, until, weight, unreadable }
}

/** The Project's transcripts over a period: the Claude Code part, with the Codex part when one is given. */
async function projectRead(question: { root: string; now: number; canvas: readonly CanvasSession[] }, period: Period, transcripts: LedgerTranscripts, codex: ClaudePart | null): Promise<ProjectTranscripts> {
  const canvas = question.canvas.map(({ id, title, hidden }) => ({ id, title, hidden }))
  return withCodexPart(await transcripts.claude({ root: question.root, period, now: iso(question.now), canvas }), codex)
}

/** The scope's responses and the facts they are placed by. */
interface Responses {
  bounds: { start: number; end: number }
  responses: UsageRecord[]
  workTrack: LedgerInput['workTrack']
  /** The Run of a scope `run`. */
  run: LedgerRun | null
}

async function responsesOf(question: LedgerQuestion, transcripts: LedgerTranscripts): Promise<Responses> {
  const { scope, live } = question
  if (scope.kind === 'run') {
    const run = question.runs[0]
    if (run === undefined) throw new Error(`The Project has no Run ${scope.run}`)
    // The live responses of the Run's Sessions; the ledger and the cache losses keep those within the Run's time.
    const sessions = new Set(run.sessions)
    return { bounds: { start: run.start, end: run.end + 1 }, responses: [...run.usage, ...live.filter((record) => sessions.has(record.session))], workTrack: [], run }
  }
  const bounds = periodBounds(scope.period)
  const read = await projectRead(question, scope.period, transcripts, question.codex)
  const inBounds = (record: UsageRecord): boolean => record.ts >= bounds.start && record.ts < bounds.end
  let responses = [...read.usage, ...live.filter(inBounds)]
  if (scope.kind === 'session') responses = responses.filter((record) => record.session === scope.session)
  // The turns and Subagents of a Run's Wave Session get that Wave as their parent, as Work track shows them; the Wave
  // names its Ticket when it was sent with one.
  const facts: WorkFact[] = [...read.facts, ...question.runs.flatMap((each) => each.track.facts)]
  const workTrack = withWaveParents(facts, question.runs.flatMap((each) => each.track.waves), iso(question.now))
  return { bounds, responses, workTrack, run: null }
}

/**
 * The calibration of the current window (estimateShare): U over the weight W of this Machine's Claude responses from
 * the window start — the Project's, the other folders' and the Assistant's calls. The other folders are read once,
 * from the window start (spec.md, the risk that reading transcripts is costly). With the Project's transcripts and the
 * other folders' responses from the window start: null and none without a window.
 */
async function calibrate(question: LedgerQuestion | LedgerCacheQuestion, transcripts: LedgerTranscripts) {
  const { limits, assistant, root } = question
  const week = limits?.windows.seven_day
  const windowMinutes = claudeWindowMinutes('seven_day')
  const since = week?.resetsAt != null && windowMinutes !== null ? week.resetsAt * 1000 - windowMinutes * 60_000 : null
  const [windowRead, others] = await Promise.all([
    since === null ? Promise.resolve(null) : projectRead(question, { kind: 'month', start: iso(since) }, transcripts, null),
    since === null ? Promise.resolve({ usage: [], unreadable: 0 }) : transcripts.others({ root, since: iso(since), exclude: question.exclude }),
  ])
  const estimate = estimateShare({
    utilization: week?.utilization ?? null,
    resetsAt: week?.resetsAt ?? null,
    receivedAt: week?.receivedAt ?? null,
    windowMinutes,
    records: [...(windowRead?.usage ?? []), ...others.usage],
    calls: assistant?.calls ?? [],
  })
  return { estimate, unreadable: others.unreadable, windowRead, others: others.usage }
}

/** The Sessions of the scope's responses: the main process reads their Bindings before it asks for the ledger. */
export async function ledgerSessions(question: LedgerQuestion, transcripts: LedgerTranscripts): Promise<string[]> {
  const { responses } = await responsesOf(question, transcripts)
  return [...new Set(responses.map((record) => record.session))]
}

/** The ledger of the question's scope (LedgerService.read). */
export async function ledgerView(question: LedgerQuestion, transcripts: LedgerTranscripts): Promise<LedgerView> {
  const { projectId, scope, now, canvas, assistant, runs } = question
  const { bounds, responses, workTrack, run } = await responsesOf(question, transcripts)

  // The period's row «Other Projects on this Machine» has what of the period falls in the window.
  const { estimate, unreadable, others } = await calibrate(question, transcripts)
  const calls = assistant?.calls ?? []

  // The ledger. A Limits refusal is no model call: the slices leave it out, the cache losses read it.
  const wakeTimes = new Map((assistant?.wakes ?? []).map((wake) => [wake.id, wake.at]))
  const assistantCalls: AssistantCall[] = scope.kind === 'period' ? calls.map((call) => ({ at: countedAt(call, wakeTimes), model: call.model, usage: call.usage, costUsd: call.costUsd })) : []
  const facts = {
    runs: runs.map((each) => each.facts),
    workTrack,
    orchestrators: canvas.filter((session) => session.orchestrator).map((session) => session.id),
    bindings: [...question.bindings],
  }
  const ledger = buildLedger({
    period: bounds,
    responses: responses.filter((record) => !record.limitsRefused).map(forLedger),
    ...facts,
    assistant: assistantCalls,
    otherProjects: scope.kind === 'period' ? others : [],
    ...(scope.kind === 'ticket' ? { ticket: scope.ticket } : {}),
  })

  // The cache losses of the scope's conversations; a Ticket keeps those of its responses.
  // A conversation waits for the Limits only in a Run: its Session took one of the Run's Waves (cacheLosses reads
  // the Journal of the Run it ran in). In the Run's own scope every response is the Run's.
  const sessionsOf = runs.map((each) => ({ marks: each.marks, sessions: new Set(each.sessions) }))
  const marksFor = (session: string): JournalMark[] => (run !== null ? run.marks : sessionsOf.filter((each) => each.sessions.has(session)).flatMap((each) => each.marks))
  let losses = lossesOf(responses, marksFor).filter((loss) => loss.record.ts >= bounds.start && loss.record.ts < bounds.end)
  if (scope.kind === 'ticket') {
    const place = ledgerPlacer(facts)
    losses = losses.filter((loss) => place(forLedger(loss.record)).ticket === scope.ticket)
  }

  const share = shareOf(estimate, ledger.total.weight)
  const actual = run?.actual ?? null
  // The estimate is of the Run's Claude responses on this Machine: a Run of another Vendor has none to weigh. «Not
  // counted» compares it with an `actual` that counted all the Run's Waves; a Run in progress has no `actual` yet.
  const claudeRun = run !== null && (run.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
  const runEstimate = claudeRun ? share : null
  const whole = actual !== null && actual.counted >= actual.waves
  return {
    projectId,
    scope,
    now: iso(now),
    period: bounds,
    ledger,
    cacheLosses: lossSummary(losses),
    calibration: calibrationOf(estimate, unreadable),
    share,
    run: run === null ? null : { actual, estimate: runEstimate, notCounted: whole && runEstimate !== null ? actual.share - runEstimate.share : null },
  }
}

/**
 * What the lines before a cache loss of a Session read (worfy-limits-ledger ticket 11; LedgerService.cache): `k` of the
 * current window, the Session's last response of its own and what a new Session starts with — the first response of
 * the Orchestrator's latest Session, else of the Project's latest Session. Read from the Project's transcripts since
 * the window start, or over the last week without a window.
 */
export async function ledgerCacheView(question: LedgerCacheQuestion, transcripts: LedgerTranscripts): Promise<LedgerCacheView> {
  const { projectId, session, now, canvas } = question
  const { estimate, unreadable, windowRead } = await calibrate(question, transcripts)
  const read = windowRead ?? (await projectRead(question, { kind: 'week', start: iso(now - WEEK_MS) }, transcripts, null))
  // The conversations of the Sessions themselves, in time order: a Subagent's cache is its own, and a refusal of the
  // Limits is no response.
  const bySession = new Map<string, UsageRecord[]>()
  for (const record of [...read.usage].sort((a, b) => a.ts - b.ts)) {
    if (record.subagent !== null || record.limitsRefused) continue
    const list = bySession.get(record.session)
    if (list === undefined) bySession.set(record.session, [record])
    else list.push(record)
  }
  const own = bySession.get(session) ?? []
  const lastRecord = own.at(-1)
  const writer = own.findLast((record) => record.write5m + record.write1h > 0)
  // shortcut: a Session begun before the window (or the week) read has its first response there taken for its start;
  // the latest Session is taken, which as a rule began inside it. Redo when the readers tell a transcript's first line.
  const latest = (ids: Iterable<string>): UsageRecord[] | undefined => {
    let found: UsageRecord[] | undefined
    for (const id of ids) {
      const list = bySession.get(id)
      if (list?.[0] !== undefined && (found?.[0] === undefined || list[0].ts > found[0].ts)) found = list
    }
    return found
  }
  const orchestrator = latest(canvas.filter((each) => each.orchestrator).map((each) => each.id))
  const start = orchestrator ?? latest(bySession.keys())
  const newStart = start === undefined ? null : newStartEstimate(start)
  return {
    projectId,
    calibration: calibrationOf(estimate, unreadable),
    last: lastRecord === undefined ? null : { at: lastRecord.ts, model: lastRecord.model, lifetime: writer === undefined ? '5m' : lifetimeOf(writer), context: contextOf(lastRecord) },
    newStart: newStart === null ? null : { ...newStart, orchestrator: orchestrator !== undefined },
  }
}
