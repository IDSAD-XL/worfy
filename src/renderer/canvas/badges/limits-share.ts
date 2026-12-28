// The share of the week a Ticket or a Session took (Epic worfy-limits-ledger, ticket 10), from one snapshot of the
// Limits ledger per Project: `ledger.read` (src/shared/ipc/ledger.ts) over the last LIMITS_DAYS days, asked again
// every LIMITS_POLL_MS while the window has focus and something on screen shows it, and after the turns of the Sessions
// (refreshLimits), no sooner than LIMITS_CHANGE_MS after the read before. Its rows by Ticket and by Session
// give the chip of a Ticket card and of a Session Node (LimitsShare.tsx), the Cost field of the Session view's header
// and the share on the Orchestrator Node; the card's height reads the same snapshot (`limitsLinesOf`), so only a card
// the snapshot names gets the chip's line (ticket-card.ts, LIMITS_LINE). The tooltip's rounds, roles, models and cache
// losses come from the ledger of that one Ticket or Session, read when the pointer comes to the chip.
//
// The rules of a share are main's (src/main/usage/service.ts): `k` of the calibration times a row's weight in API
// dollars. A Codex response weighs nothing (src/shared/usage/ledger.ts), so a row that weighs nothing — Codex work —
// shows tokens and its cache-read share, never a share of the week, «≈0%» or dollars. Without a calibration (the
// window unknown or too little of it used) a Claude row shows its tokens and why there is no share. Nothing is stored:
// the snapshot lives in this window's memory (ADR-0092).
import { useEffect } from 'react'
import { create } from 'zustand'
import { machineTimeZone } from '../../../shared/assistant/schedule/work-hours'
import { shareText } from '../../../shared/autopilot/share-percent'
import { ledgerViewSchema, type LedgerCalibration, type LedgerScope, type LedgerView } from '../../../shared/ipc/ledger'
import type { CacheLossCause } from '../../../shared/usage/cache-loss'
import { shareOf } from '../../../shared/usage/share-estimate.mjs'
import type { Period } from '../../../shared/work-track/facts'
import type { Ticket } from '../../../shared/workflow/types'
import { invoke } from '../../ipc'
import { apiDollars, approxShare, tokensShort } from '../../session/format'

/** How many days back the chips count, today included: four weeks, so the period's month always holds today. */
export const LIMITS_DAYS = 28
/** How often the snapshot is asked again while the window has focus. */
export const LIMITS_POLL_MS = 120_000
/** Changes of costUsd read the snapshot no sooner than this after the last read ended (refreshLimits; worfy-perf ticket 09). */
export const LIMITS_CHANGE_MS = 20_000

export type LedgerRow = LedgerView['ledger']['tickets'][number]

/**
 * The period of the chips at `now`: from the local midnight LIMITS_DAYS − 1 days back. A Work track month from there
 * ends at least LIMITS_DAYS days later, so today is inside it; the same all day, so main's parse cache keeps serving it.
 */
export function limitsPeriod(now: number): Period {
  const day = new Date(now)
  return { kind: 'month', start: new Date(day.getFullYear(), day.getMonth(), day.getDate() - (LIMITS_DAYS - 1)).toISOString(), timeZone: machineTimeZone() }
}

/** The ledger of one Session over the chips' period now: the scope of its details (LimitsShare.tsx, the Orchestrator Node). */
export const sessionScope = (sessionId: string): LedgerScope => ({ kind: 'session', session: sessionId, period: limitsPeriod(Date.now()) })

// ── the words ────────────────────────────────────────────────────────────────

/** What a chip or a field shows for a row: the share or the tokens, the cache-read share, and the tooltip's lines. */
export interface LimitsWords {
  /** `≈3.1%`, or `4.2M tokens` when there is no share. */
  amount: string
  /** Whether `amount` is a share of the week. */
  share: boolean
  /** `91% cached`; null when the row read nothing as context. */
  cached: string | null
  lines: string[]
}

export interface LimitsWordsOptions {
  /** False for a Session of another Vendor (Codex): its tokens never give a share. True by default. */
  claude?: boolean
  /** The API dollars the tooltip names in place of the row's weight: the Orchestrator's own CostCounter. */
  dollars?: number
}

const why = (calibration: LedgerCalibration | undefined): string => {
  if (calibration === undefined) return 'the ledger is not read yet'
  if (calibration.estimate) return ''
  if (calibration.reason === 'below-minimum' && calibration.utilization !== null) return `the week is at ${shareText(calibration.utilization)}`
  return calibration.why
}

/** The share of the week a weight took; null for a weight of nothing (Codex work) or without an estimate. */
function shareFor(weight: number, calibration: LedgerCalibration | undefined): number | null {
  if (weight <= 0 || calibration === undefined || !calibration.estimate) return null
  return shareOf(calibration, weight)?.share ?? null
}

/** A row's amount: its share when it weighs something and there is an estimate, else its tokens. */
export function amountOf(row: Pick<LedgerRow, 'weight' | 'tokens'>, calibration: LedgerCalibration | undefined): string {
  const share = shareFor(row.weight, calibration)
  return share === null ? `${tokensShort(row.tokens)} tokens` : approxShare(share)
}

/**
 * The words of a row: none for a row that is not there or counted no tokens. A share only for Claude work with an
 * estimate; a row that weighs nothing (Codex) has tokens, no share and no dollars.
 */
export function limitsWords(row: LedgerRow | undefined, calibration: LedgerCalibration | undefined, options: LimitsWordsOptions = {}): LimitsWords | null {
  if (row === undefined || row.tokens <= 0) return null
  const claude = (options.claude ?? true) && row.weight > 0
  const share = claude ? shareFor(row.weight, calibration) : null
  const cached = row.cacheReadShare === null ? null : `${Math.round(row.cacheReadShare * 100)}% cached`
  const lines: string[] = []
  if (share !== null && calibration?.estimate === true) lines.push(`${approxShare(share)} of the week: an estimate from tokens at this window’s rate (week at ${shareText(calibration.utilization)})`)
  else if (claude) lines.push(`No share of the week yet: ${why(calibration)}`)
  else lines.push('No share of Claude’s week: Codex work, or responses with no API price, weigh nothing in it')
  lines.push(`${tokensShort(row.tokens)} tokens${row.cacheReadShare === null ? '' : ` · ${Math.round(row.cacheReadShare * 100)}% of the context read from the prompt cache`}`)
  if (claude) lines.push(apiDollars(options.dollars ?? row.weight))
  lines.push(`The last ${LIMITS_DAYS} days`)
  return { amount: share === null ? `${tokensShort(row.tokens)} tokens` : approxShare(share), share: share !== null, cached, lines }
}

/** The chip's text: `≈3% · 91% cached`, or `4.2M tokens · 91% cached`. */
export const chipText = (words: LimitsWords): string => (words.cached === null ? words.amount : `${words.amount} · ${words.cached}`)

const CAUSE_WORDS: Readonly<Record<CacheLossCause, string>> = {
  compaction: 'compaction',
  'model-switch': 'model switch',
  'limits-wait': 'after a Limits wait',
  idle: 'pause > cache life',
  'tools-changed': 'tools changed',
  unknown: 'unknown',
}

/** At most three rows of a slice, each `name amount`. */
const slice = (rows: readonly LedgerRow[], calibration: LedgerCalibration): string =>
  rows
    .slice(0, 3)
    .map((row) => `${row.label} ${amountOf(row, calibration)}`)
    .join(', ')

/**
 * The tooltip's lines from the ledger of one Ticket or Session: its rounds (first pass and rework), roles, models and
 * cache losses. A Codex row weighs nothing, so it has tokens; the Codex tokens get their own line, and the losses a
 * share only when no Codex response is among them.
 */
export function detailLines(view: LedgerView): string[] {
  const { ledger, calibration, cacheLosses } = view
  const lines: string[] = []
  const rounds = ledger.rounds.filter((row) => row.key !== 'none')
  if (rounds.length > 0) lines.push(rounds.map((row) => `${row.label} ${amountOf(row, calibration)}`).join(' · '))
  if (ledger.roles.length > 0) lines.push(`Roles: ${slice(ledger.roles, calibration)}`)
  if (ledger.models.length > 0) lines.push(`Models: ${slice(ledger.models, calibration)}`)
  const codex = ledger.vendors.find((row) => row.key === 'codex')
  if (codex !== undefined) lines.push(`Codex: ${tokensShort(codex.tokens)} tokens, no share of Claude’s week`)
  const { total } = cacheLosses
  if (total.losses > 0) {
    const causes = cacheLosses.byCause
      .filter((row) => row.losses > 0)
      .map((row) => `${CAUSE_WORDS[row.cause]} ${row.losses}`)
      .join(', ')
    const share = codex === undefined ? shareFor(total.cost, calibration) : null
    lines.push(`Cache losses: ${total.losses} (${causes}) · ${share === null ? `${tokensShort(total.tokens)} tokens written again` : `${approxShare(share)} of the week`}`)
  } else lines.push('Cache losses: none')
  return lines
}

// ── the rows ─────────────────────────────────────────────────────────────────

/** The Ticket row of a ledger key `<epic>/<NN>` for a Ticket of the model. */
const isTicket = (key: string, ticket: Pick<Ticket, 'epic' | 'num'>): boolean => {
  const at = key.lastIndexOf('/')
  return at > 0 && key.slice(0, at) === ticket.epic && /^\d+$/u.test(key.slice(at + 1)) && Number(key.slice(at + 1)) === ticket.num
}

export const ticketRow = (view: LedgerView | undefined, ticket: Pick<Ticket, 'epic' | 'num'>): LedgerRow | undefined => view?.ledger.tickets.find((row) => isTicket(row.key, ticket))

export const sessionRow = (view: LedgerView | undefined, sessionId: string | null | undefined): LedgerRow | undefined =>
  sessionId == null ? undefined : view?.ledger.sessions.find((row) => row.key === sessionId)

/** The Tickets whose card draws the chip, by `<epic>/<num>`: the room ticket-card.ts gives the card (LIMITS_LINE). */
export function limitsLinesOf(view: LedgerView | undefined, tickets: readonly Ticket[]): Record<string, true> {
  const lines: Record<string, true> = {}
  for (const ticket of tickets) if ((ticketRow(view, ticket)?.tokens ?? 0) > 0) lines[`${ticket.epic}/${ticket.num}`] = true
  return lines
}

// ── the snapshot ─────────────────────────────────────────────────────────────

interface LimitsStore {
  /** The snapshot of each Project, by its id. */
  byProject: Readonly<Record<string, LedgerView>>
  /** The ledger of one Ticket or Session, by `detailKey`. */
  details: Readonly<Record<string, LedgerView>>
}

const useLimitsStore = create<LimitsStore>(() => ({ byProject: {}, details: {} }))

interface Poller {
  users: number
  timer: ReturnType<typeof setInterval>
  inFlight: boolean
  /** The timer's read asked while one goes on: it runs right after it. */
  again: boolean
  /** A change of costUsd asked for a read that may not begin yet. */
  wanted: boolean
  /** When the last read ended, by performance.now(); null before the first one. */
  endedAt: number | null
  /** The read set for the end of LIMITS_CHANGE_MS. */
  later: ReturnType<typeof setTimeout> | null
}

const pollers = new Map<string, Poller>()

/** An answer of the right shape, or null: a window of an older Machine, or a stand-in of a test, may answer anything. */
function viewOf(result: { ok: true; value: unknown } | { ok: false; error: string }, what: string): LedgerView | null {
  if (!result.ok) {
    console.warn(`ledger.read ${what} failed:`, result.error)
    return null
  }
  const parsed = ledgerViewSchema.safeParse(result.value)
  return parsed.success ? parsed.data : null
}

/** Reads the Project's snapshot now, with no limit: the first subscriber and the timer. A read asked while one is in flight runs once more after it. */
async function readSnapshot(projectId: string): Promise<void> {
  const poller = pollers.get(projectId)
  if (poller === undefined) return
  if (poller.inFlight) {
    poller.again = true
    return
  }
  poller.inFlight = true
  poller.again = false
  // This read begins after the changes asked for so far: it is theirs too.
  poller.wanted = false
  dropLater(poller)
  try {
    const view = viewOf(await invoke('ledger.read', { projectId, scope: { kind: 'period', period: limitsPeriod(Date.now()) } }), projectId)
    if (view !== null && pollers.has(projectId)) useLimitsStore.setState(({ byProject }) => ({ byProject: { ...byProject, [projectId]: view } }))
  } finally {
    poller.inFlight = false
    poller.endedAt = performance.now()
    if (poller.wanted && !poller.again) setLater(projectId, poller)
  }
  if (poller.again && pollers.get(projectId) === poller) await readSnapshot(projectId)
}

function dropLater(poller: Poller): void {
  if (poller.later !== null) clearTimeout(poller.later)
  poller.later = null
}

/** One read at LIMITS_CHANGE_MS after the last one ended, whatever asked for it. */
function setLater(projectId: string, poller: Poller): void {
  if (poller.later !== null || poller.endedAt === null || pollers.get(projectId) !== poller) return
  poller.later = setTimeout(
    () => {
      poller.later = null
      void readSnapshot(projectId)
    },
    Math.max(0, poller.endedAt + LIMITS_CHANGE_MS - performance.now()),
  )
}

/**
 * Asks for the Project's snapshot after a change of costUsd (a turn of a Session): read at once when the last read ended
 * LIMITS_CHANGE_MS ago or more. A change during a read, or sooner after one, sets one read for the end of that time.
 */
export async function refreshLimits(projectId: string): Promise<void> {
  const poller = pollers.get(projectId)
  if (poller === undefined) return
  if (poller.inFlight) poller.wanted = true
  else if (poller.endedAt !== null && performance.now() - poller.endedAt < LIMITS_CHANGE_MS) setLater(projectId, poller)
  else await readSnapshot(projectId)
}

const focused = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()

function acquire(projectId: string): () => void {
  let poller = pollers.get(projectId)
  if (poller === undefined) {
    const timer = setInterval(() => {
      if (focused()) void readSnapshot(projectId)
    }, LIMITS_POLL_MS)
    poller = { users: 0, timer, inFlight: false, again: false, wanted: false, endedAt: null, later: null }
    pollers.set(projectId, poller)
    // The change of costUsd the first subscriber mounts with may have begun the first read already.
    queueMicrotask(() => {
      const begun = pollers.get(projectId)
      if (begun !== undefined && !begun.inFlight && begun.endedAt === null) void readSnapshot(projectId)
    })
  }
  poller.users += 1
  const mine = poller
  return () => {
    mine.users -= 1
    if (mine.users > 0 || pollers.get(projectId) !== mine) return
    clearInterval(mine.timer)
    dropLater(mine)
    pollers.delete(projectId)
  }
}

/** The Project's snapshot of the ledger; undefined until main answered, or without a Project. */
export function useLimitsLedger(projectId: string | undefined): LedgerView | undefined {
  useEffect(() => {
    if (projectId === undefined) return
    return acquire(projectId)
  }, [projectId])
  return useLimitsStore((store) => (projectId === undefined ? undefined : store.byProject[projectId]))
}

/** A Session's row of the snapshot, with the calibration it is counted by. */
export function useSessionLimits(projectId: string | undefined, sessionId: string | null | undefined): { row: LedgerRow | undefined; calibration: LedgerCalibration | undefined } {
  const view = useLimitsLedger(projectId)
  return { row: sessionRow(view, sessionId), calibration: view?.calibration }
}

const detailKey = (projectId: string, scope: LedgerScope): string => JSON.stringify([projectId, scope])
/** The details asked, by key and the snapshot's time: each once per snapshot, by whichever chip asks first. */
const detailsAsked = new Set<string>()

/**
 * The ledger of one Ticket or Session over the chips' period, read once `want` turns true (the pointer on the chip)
 * and again on the next want after a newer snapshot; undefined until main answered.
 */
export function useLimitsDetails(projectId: string, scope: LedgerScope, want: boolean): LedgerView | undefined {
  const key = detailKey(projectId, scope)
  const snapshot = useLimitsStore((store) => store.byProject[projectId]?.now)
  const view = useLimitsStore((store) => store.details[key])
  const stamp = `${key}\0${snapshot ?? ''}`
  useEffect(() => {
    if (!want || detailsAsked.has(stamp)) return
    detailsAsked.add(stamp)
    void invoke('ledger.read', { projectId, scope }).then((result) => {
      const read = viewOf(result, key)
      if (read !== null) useLimitsStore.setState(({ details }) => ({ details: { ...details, [key]: read } }))
    })
    // The scope is the key's: a new object of the same scope asks nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, stamp])
  return view
}

/** Forgets every snapshot and stops every read: for tests. */
export function resetLimits(): void {
  for (const poller of pollers.values()) {
    clearInterval(poller.timer)
    dropLater(poller)
  }
  pollers.clear()
  detailsAsked.clear()
  useLimitsStore.setState({ byProject: {}, details: {} })
}
