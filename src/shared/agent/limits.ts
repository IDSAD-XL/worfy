// Limits: how much of the Claude subscription windows (5 hours, 7 days) is used, and when each
// window resets. Three sources feed them:
//
// - the Agent SDK's `rate_limit_event` (SDKRateLimitInfo). Ticket 06 saw it once per Session,
//   before the first request, with `rate_limit_info.{status, rateLimitType, resetsAt}` and an
//   undeclared `unifiedWindows.{five_hour, seven_day}.{utilization, resetsAt}`, in newer versions with a
//   `status` of its own; `utilization` and `resetsAt` may be missing;
// - the `rate_limits` object Claude Code passes to the status line command (2.1.284:
//   `{five_hour: {used_percentage, resets_at}, seven_day: {...}}`), which
//   scripts/statusline-bridge.mjs copies into <WORFY_DATA_DIR>/statusline-limits.json;
// - the answer of the SDK's usage request (src/main/agent/limits-usage.ts), which main asks at most
//   every 30 minutes when the two passive sources above have nothing fresh, and sooner, after a pause of
//   1 minute that grows to 30, when a status line names another window than the known one (doubtsOf):
//   `rate_limits.{five_hour, seven_day}.{utilization 0..100, resets_at ISO 8601}`.
//
// All are read leniently into per-window updates; a newer update replaces the older one of the
// same window, except that an update without a reset time keeps the one already known while it is
// still ahead, and one without a status keeps the known status while the window is the same, except that
// a share below 1 lifts a refusal (mergeLimits, the only place one update of a window replaces another;
// keepKnownStatus, afterRefusal). limitBars()
// turns the merged state into what the toolbar and the Session rail draw. Everything here is pure:
// main keeps the state, the renderer draws it.
import { z } from 'zod'
import { VENDOR_IDS, VENDOR_LABELS, type VendorId } from '../vendors/vendor'

/** The windows the toolbar shows, in display order. */
export const LIMIT_WINDOWS = ['five_hour', 'seven_day'] as const
export type LimitWindowId = (typeof LIMIT_WINDOWS)[number]

export const limitWindowStateSchema = z.object({
  /** Used share of the window, 0..1; null when the source did not say. */
  utilization: z.number().nonnegative().nullable(),
  /** When the window resets, in Unix seconds; null when unknown. */
  resetsAt: z.number().nullable(),
  /** SDK status of the limit (`allowed`, `allowed_warning`, `rejected`); null when not reported for this window. */
  status: z.string().nullable(),
  /** When worfy received the value, in milliseconds since the epoch. */
  receivedAt: z.number(),
  /**
   * Where the value came from: `sdk`, `statusline` or `usage`. Any string reads: a source this build
   * does not know (one a newer build added) is kept as it is instead of setting the whole limits.json
   * aside, which would lose a `rejected` status and the reset times Autopilot and Terminal AI wait by,
   * and the next write leaves it for the newer build. This build counts it as a passive source.
   */
  source: z.string(),
  /**
   * A refusal of the window was lifted before its time, which was this moment (ms): until then the status line may still
   * draw the numbers of before the lift (mergeLimits, worfy-polish ticket 570). Absent for any other window.
   */
  liftedUntil: z.number().optional(),
  /**
   * The resets (Unix seconds) of the windows a live source replaced by one that resets earlier: another plan or account.
   * Until then a status line that names one is of an old terminal (mergeLimits, worfy-polish ticket 583). The ones still
   * ahead, the last REPLACED_KEPT of them; absent when there is none.
   */
  replacedResets: z.array(z.number()).optional(),
  /**
   * When a live source last told that this window has room (ms), under the numbers a status line has drawn over it since
   * (keepRoom, worfy-polish ticket 610). Absent when none told so of this window; for the word itself `receivedAt` says when.
   */
  roomToldAt: z.number().optional(),
})
export type LimitWindowState = z.infer<typeof limitWindowStateSchema>

/** The last known state of every window, by window name (`five_hour`, `seven_day`, `seven_day_opus`, …). */
export const limitsStateSchema = z.object({
  windows: z.record(z.string(), limitWindowStateSchema),
  /**
   * The windows the plan does not have, by name, with when worfy learned it (milliseconds since the
   * epoch): a plan without the 5-hour window (worfy-resource-planner ticket 13). Only the usage answer
   * says so (limitUpdatesFromUsage). A window is never here and in `windows` at once: the newer word
   * wins (mergeLimits). Absent when there is none.
   */
  absent: z.record(z.string(), z.number()).optional(),
})
export type LimitsState = z.infer<typeof limitsStateSchema>

/** What a source says about one window it has data for. */
export interface LimitWindowUpdate {
  window: string
  state: LimitWindowState
}

/** A source's word about one window: its state, or that the plan has no such window as of `absentAt` (ms). */
export type LimitUpdate = LimitWindowUpdate | { window: string; absentAt: number }

export const emptyLimits = (): LimitsState => ({ windows: {} })

// ---------------------------------------------------------------------------------------------
// The neutral view (ADR-0094, worfy-multi-vendor ticket 11): one Vendor's windows as a list, in a
// form a Vendor without Claude's two named windows fits too. The stored state above stays Claude's
// own; limitWindows() reads it into this view, and the `limits` event of a Session carries it.

/** How full a window is in a Vendor's own words: under the limit, near it, refused; null when not said. */
export const limitStateSchema = z.enum(['ok', 'warning', 'reached'])
export type LimitState = z.infer<typeof limitStateSchema>

export const limitWindowSchema = z.object({
  /** The Vendor whose subscription the window belongs to (`claude`, `codex`). */
  vendor: z.string().min(1),
  /** The provider behind the Vendor, for a Vendor that runs models of several (ticket 10); absent otherwise. */
  provider: z.string().optional(),
  /** The Vendor's name of the window (`five_hour`, `seven_day_opus`, `primary`). */
  id: z.string(),
  /** The window's name as shown (`5-hour`, `weekly`). */
  label: z.string(),
  /** Used share of the window, 0..100 and more; null when unknown. */
  usedPercent: z.number().nullable(),
  /** The length of the window in minutes; null when unknown. */
  windowMinutes: z.number().nullable(),
  /** When the window resets, in Unix seconds; null when unknown. */
  resetsAt: z.number().nullable(),
  state: limitStateSchema.nullable(),
  /** When worfy received the value, in milliseconds since the epoch. */
  receivedAt: z.number(),
  /** Where the value came from, in the Vendor's terms (Claude: `sdk`, `statusline`, `usage`). */
  source: z.string(),
})
export type LimitWindow = z.infer<typeof limitWindowSchema>

/** Claude's SDK status of a window and the state it means; any other status says nothing. */
const STATE_OF_STATUS: Readonly<Record<string, LimitState>> = { allowed: 'ok', allowed_warning: 'warning', rejected: 'reached' }
const STATUS_OF_STATE: Readonly<Record<LimitState, string>> = { ok: 'allowed', warning: 'allowed_warning', reached: 'rejected' }

/** The state of a Claude SDK status (`allowed` → `ok`, `allowed_warning` → `warning`, `rejected` → `reached`); null for none or another. */
export function limitStateOf(status: string | null): LimitState | null {
  return status !== null && Object.hasOwn(STATE_OF_STATUS, status) ? STATE_OF_STATUS[status]! : null
}

/** The Claude SDK status a state stands for: the inverse of limitStateOf. */
export function limitStatusOf(state: LimitState): string {
  return STATUS_OF_STATE[state]
}

/** The length and the label of Claude's windows by the start of their name: `seven_day_opus` is a 7-day window. */
const CLAUDE_WINDOW_KINDS: readonly { prefix: string; minutes: number; label: string }[] = [
  { prefix: 'five_hour', minutes: 5 * 60, label: '5-hour' },
  { prefix: 'seven_day', minutes: 7 * 24 * 60, label: '7-day' },
]

const claudeWindowKind = (id: string) => CLAUDE_WINDOW_KINDS.find(({ prefix }) => id === prefix || id.startsWith(`${prefix}_`))

/** The length of a Claude window in minutes by the start of its name (`seven_day_opus` → 7 days); null for one it does not tell (`overage`). */
export function claudeWindowMinutes(id: string): number | null {
  return claudeWindowKind(id)?.minutes ?? null
}

/** The families of Claude's models, by the word in a model's id or name and at the end of its window's name. */
const MODEL_FAMILIES = ['opus', 'sonnet', 'haiku', 'fable']
const familyIn = (text: string): string | null => MODEL_FAMILIES.find((family) => text.toLowerCase().includes(family)) ?? null

/**
 * Whether a Session on `model` (null: not known) uses the window `id`: `seven_day_opus` refuses nothing to a Session on
 * Sonnet (worfy-polish ticket 603). A window that names no model worfy knows is of each, and a model not known uses each.
 */
export function usesWindow(id: string, model: string | null): boolean {
  const family = familyIn(id)
  const running = model === null ? null : familyIn(model)
  return family === null || running === null || family === running
}

/** `state` with the windows a Session on `model` uses (usesWindow). */
export const limitsOfModel = (state: LimitsState, model: string | null): LimitsState => ({ ...state, windows: Object.fromEntries(Object.entries(state.windows).filter(([id]) => usesWindow(id, model))) })

/** A model whose own window of the Limits is used up: its name, and when that window resets (ms). */
export interface ModelWait {
  model: string
  until: number
}

/**
 * The models a Session on `model` does not run on whose own windows are known to refuse at `now` (ms), the first to reset
 * first: its Subagents on them would be refused (worfy-polish ticket 610). A window without a reset time is left out: there
 * is no time to wait for. None when `model` is not known, for every window counts for it then (usesWindow).
 */
export function modelsWaiting(state: LimitsState, model: string | null, now: number): ModelWait[] {
  const until = new Map<string, number>()
  for (const [id, window] of Object.entries(state.windows)) {
    const family = familyIn(id)
    if (family === null || window.resetsAt === null || window.resetsAt * 1000 <= now || usesWindow(id, model) || !refusesNow(window)) continue
    until.set(family, Math.max(until.get(family) ?? 0, window.resetsAt * 1000))
  }
  return [...until].map(([family, at]) => ({ model: family.charAt(0).toUpperCase() + family.slice(1), until: at })).sort((a, b) => a.until - b.until)
}

/** The windows of another Vendor as a state, for a check that reads one (limitsCheck): the inverse of limitWindows. */
export const limitsOfWindows = (windows: readonly LimitWindow[]): LimitsState => ({
  windows: Object.fromEntries(
    windows.map(({ id, usedPercent, resetsAt, state, receivedAt, source }) => [
      id,
      { utilization: usedPercent === null ? null : usedPercent / 100, resetsAt, status: state === null ? null : limitStatusOf(state), receivedAt, source },
    ]),
  ),
})

/** Whether the window is known to refuse: by its status, or used up when no status came. */
export const refusesNow = ({ status, utilization }: LimitWindowState): boolean => (status === null ? (utilization ?? 0) >= 1 : status === 'rejected')

/** When the agent itself or the usage request last told that the window has room, by its share alone (ms); null when they did not. */
const roomToldAt = (window: LimitWindowState): number | null => {
  if (window.utilization === null || window.utilization >= 1) return null
  return isLive(window) ? window.receivedAt : (window.roomToldAt ?? null)
}

/**
 * Whether the agent itself or the usage request told at `since` (ms) or later that the window has room. A status line
 * tells nothing: a terminal draws the numbers of its own last answer, which may be of before (LIVE_SOURCES); nor does it
 * take back what they told (keepRoom).
 */
export const roomToldSince = (window: LimitWindowState, since: number): boolean => (roomToldAt(window) ?? -Infinity) >= since

/**
 * One stored Claude window in the neutral view. The length comes from the name (`five_hour`,
 * `seven_day` and the SDK's other `seven_day_*` windows) and is null for one it does not tell
 * (`overage`); the share becomes a percentage, rounded to hundredths so that 0.62 reads 62.
 */
function limitWindowOf(vendor: string, id: string, known: LimitWindowState): LimitWindow {
  const kind = claudeWindowKind(id)
  const rest = kind === undefined ? id : id.slice(kind.prefix.length + 1)
  const label = kind === undefined ? id.replaceAll('_', ' ') : [kind.label, ...rest.split('_')].filter(Boolean).join(' ')
  return {
    vendor,
    id,
    label,
    usedPercent: known.utilization === null ? null : Math.round(known.utilization * 10_000) / 100,
    windowMinutes: kind?.minutes ?? null,
    resetsAt: known.resetsAt,
    state: limitStateOf(known.status),
    receivedAt: known.receivedAt,
    source: known.source,
  }
}

/**
 * The windows of `vendor` in the stored state, as the neutral view: `five_hour` and `seven_day`
 * first, in display order, then the other windows the SDK reported, in the order they came.
 */
export function limitWindows(vendor: string, state: LimitsState): LimitWindow[] {
  const ids = Object.keys(state.windows)
  const ordered = [...LIMIT_WINDOWS.filter((id) => ids.includes(id)), ...ids.filter((id) => !(LIMIT_WINDOWS as readonly string[]).includes(id))]
  return ordered.map((id) => limitWindowOf(vendor, id, state.windows[id]!))
}

// ---------------------------------------------------------------------------------------------
// Sources, read leniently: a field of the wrong type counts as missing, unknown fields are dropped.

const optNum = z.number().nullish().catch(null)
const optStr = z.string().nullish().catch(null)
/** Only a status this build knows: a word it does not know must not take the place of a refusal. */
const optStatus = z.enum(['allowed', 'allowed_warning', 'rejected']).nullish().catch(null)
const sdkWindow = z.object({ utilization: optNum, resetsAt: optNum, status: optStatus }).nullish().catch(null)
const sdkRateLimitEvent = z.object({
  type: z.literal('rate_limit_event'),
  rate_limit_info: z.object({
    status: z.string(),
    rateLimitType: optStr,
    resetsAt: optNum,
    utilization: optNum,
    unifiedWindows: z.object({ five_hour: sdkWindow, seven_day: sdkWindow }).nullish().catch(null),
  }),
})

const orNull = <T>(value: T | null | undefined): T | null => value ?? null

/**
 * The window updates in one SDK message; [] for any other message or a rate_limit_event whose
 * shape changed. `status` belongs to the window named by `rateLimitType`; the windows reported
 * only in `unifiedWindows` get their share, their reset time and the status given there, if any.
 */
export function limitUpdatesFromSdk(message: unknown, receivedAt: number): LimitWindowUpdate[] {
  const parsed = sdkRateLimitEvent.safeParse(message)
  if (!parsed.success) return []
  const info = parsed.data.rate_limit_info
  const primary = orNull(info.rateLimitType)
  const unified = info.unifiedWindows ?? {}

  const windows = new Map<string, LimitWindowState>()
  for (const window of LIMIT_WINDOWS) {
    const reported = unified[window]
    if (reported === null || reported === undefined || window === primary) continue
    windows.set(window, { utilization: orNull(reported.utilization), resetsAt: orNull(reported.resetsAt), status: orNull(reported.status), receivedAt, source: 'sdk' })
  }
  if (primary !== null) {
    const reported = (LIMIT_WINDOWS as readonly string[]).includes(primary) ? unified[primary as LimitWindowId] : null
    windows.set(primary, {
      utilization: reported?.utilization ?? orNull(info.utilization),
      resetsAt: reported?.resetsAt ?? orNull(info.resetsAt),
      status: orNull(optStatus.parse(info.status)),
      receivedAt,
      source: 'sdk',
    })
  }
  return [...windows].map(([window, state]) => ({ window, state: clean(state) }))
}

const statuslineWindow = z.object({ used_percentage: optNum, resets_at: optNum }).nullish().catch(null)
const statuslineLimits = z.object({ five_hour: statuslineWindow, seven_day: statuslineWindow })

/**
 * The window updates in the status line's `rate_limits` object (what statusline-limits.json
 * holds); [] when it is not an object. `used_percentage` is 0..100.
 */
export function limitUpdatesFromStatusline(value: unknown, receivedAt: number): LimitUpdate[] {
  const parsed = statuslineLimits.safeParse(value)
  if (!parsed.success) return []
  return LIMIT_WINDOWS.flatMap((window): LimitUpdate[] => {
    const reported = parsed.data[window]
    if (reported === null || reported === undefined) return []
    const percent = orNull(reported.used_percentage)
    const resetsAt = orNull(reported.resets_at)
    if (percent === null && resetsAt === null) return []
    return [{ window, state: clean({ utilization: percent === null ? null : percent / 100, resetsAt, status: null, receivedAt, source: 'statusline' }) }]
  })
}

const usageWindow = z.object({ utilization: optNum, resets_at: optStr }).nullish().catch(null)
const usageAnswer = z.object({ rate_limits: z.object({ five_hour: usageWindow, seven_day: usageWindow }).nullish().catch(null) })

/**
 * The window updates in an answer of the SDK's usage request; [] when it has no `rate_limits`
 * (an API key, Bedrock, Vertex) or is not an object. `utilization` is 0..100 and `resets_at` an
 * ISO 8601 time; one that does not parse counts as missing.
 *
 * The answer gives each window of the plan (the SDK types each as optional and nullable): a window it
 * gives as null the plan does not have, and the update says so (`absentAt`) — Claude Code's own
 * `/usage` draws no line for it either. This is the only source that can tell: the SDK event and the
 * status line leave out a window they have no data for yet. A window the answer leaves out says
 * nothing: when the usage endpoint fails (a 429), Claude Code answers from earlier rate-limit headers
 * and leaves out a window whose reset has passed although the plan has it. A window given in a shape
 * this build cannot read says nothing either.
 */
export function limitUpdatesFromUsage(value: unknown, receivedAt: number): LimitUpdate[] {
  const parsed = usageAnswer.safeParse(value)
  if (!parsed.success) return []
  const limits = parsed.data.rate_limits
  if (limits === null || limits === undefined) return []
  // The parse succeeded with `rate_limits` an object, so the answer's own value of each window is there to look at.
  const given = (value as { rate_limits: Record<string, unknown> }).rate_limits
  return LIMIT_WINDOWS.flatMap((window): LimitUpdate[] => {
    if (given[window] === null) return [{ window, absentAt: receivedAt }]
    const reported = limits[window]
    if (reported === null || reported === undefined) return []
    const percent = orNull(reported.utilization)
    const at = reported.resets_at === null || reported.resets_at === undefined ? Number.NaN : Date.parse(reported.resets_at)
    const resetsAt = Number.isFinite(at) ? Math.round(at / 1000) : null
    if (percent === null && resetsAt === null) return []
    return [{ window, state: clean({ utilization: percent === null ? null : percent / 100, resetsAt, status: null, receivedAt, source: 'usage' }) }]
  })
}

/** A negative or non-finite share or time from a source counts as missing. */
function clean(state: LimitWindowState): LimitWindowState {
  const finite = (value: number | null): number | null => (value !== null && Number.isFinite(value) && value >= 0 ? value : null)
  return { ...state, utilization: finite(state.utilization), resetsAt: finite(state.resetsAt) }
}

/**
 * The state after `updates`: each one replaces what is known about its window, unless what is
 * known is newer (a status line file read late must not undo a fresher SDK event). An update
 * without a reset time keeps the known one while it is still ahead of the update's `receivedAt`:
 * a refusal (`rejected`) may come without `resetsAt`, and Autopilot then waits by the time kept
 * here (worfy-daily ticket 05). An update without a status keeps the known one in the same window
 * (keepKnownStatus): the status line bridge has no status, and an SDK `allowed_warning` must not
 * vanish when the bridge writes (worfy-daily ticket 26); a refusal goes by afterRefusal. An update of a window that
 * ended before the known one changes nothing, however late it came (ofAnEarlierWindow), nor does a status line of a
 * window a live source replaced (ofAReplacedWindow); doubtsOf tells of such a one. A word that the plan has no such window
 * (`absentAt`) removes the window known before it, and data received before that word is dropped;
 * data received after it brings the window back. Returns `state` itself when nothing changed.
 */
export function mergeLimits(state: LimitsState, updates: readonly LimitUpdate[]): LimitsState {
  let windows = state.windows
  const absentBefore = state.absent ?? {}
  let absent = absentBefore
  for (const update of updates) {
    const { window } = update
    const known = windows[window]
    const absentAt = absent[window]
    if ('absentAt' in update) {
      if ((absentAt !== undefined && absentAt >= update.absentAt) || (known !== undefined && known.receivedAt > update.absentAt)) continue
      if (known !== undefined) windows = Object.fromEntries(Object.entries(windows).filter(([id]) => id !== window))
      absent = { ...absent, [window]: update.absentAt }
      continue
    }
    if (known !== undefined && known.receivedAt > update.state.receivedAt && !answersMeanwhile(known, update.state)) {
      const told = withLateRoom(known, update.state)
      if (told !== known) windows = { ...windows, [window]: told }
      continue
    }
    if (absentAt !== undefined && absentAt > update.state.receivedAt) continue
    if (known !== undefined && (ofAnEarlierWindow(known, update.state) || ofAReplacedWindow(known, update.state))) continue
    const next = keepRoom(known, keepReplaced(known, keepLift(known, keepKnownStatus(known, keepKnownReset(known, update.state)))))
    if (known !== undefined && sameWindow(known, next)) continue
    windows = { ...windows, [window]: next }
    if (absentAt !== undefined) absent = Object.fromEntries(Object.entries(absent).filter(([id]) => id !== window))
  }
  if (windows === state.windows && absent === absentBefore) return state
  // The spread keeps what else the state holds: the keys of a newer build's limits.json (src/main/agent/limits.ts).
  const next: LimitsState = { ...state, windows, absent }
  if (Object.keys(absent).length === 0) delete next.absent
  return next
}

/** `next`, with the known reset time when `next` has none and the known one is still ahead of it. */
function keepKnownReset(known: LimitWindowState | undefined, next: LimitWindowState): LimitWindowState {
  if (next.resetsAt !== null || known === undefined || known.resetsAt === null) return next
  return known.resetsAt * 1000 > next.receivedAt ? { ...next, resetsAt: known.resetsAt } : next
}

/**
 * How far apart two reset times of one window may be. Both sources give the reset time in Unix
 * seconds on the hour (7-day 1791777600 from the SDK and from the status line, 2026-10-06), so one
 * window's time from the two may differ by an hour of rounding at most; the next window resets at
 * least five hours later (the shortest window), so a larger gap is always a new window.
 */
export const SAME_WINDOW_RESET_GAP_S = 60 * 60

/**
 * `next`, with the known status when `next` has none (the status line bridge never has one, the
 * SDK reports it for one window per event) and it is still the same window: the known reset time
 * is ahead of `next` and `next`'s reset time is within SAME_WINDOW_RESET_GAP_S of it. Without a
 * known reset time there is nothing to tell a new window by, and the status is dropped. A refusal
 * (`rejected`) has rules of its own: afterRefusal.
 */
function keepKnownStatus(known: LimitWindowState | undefined, next: LimitWindowState): LimitWindowState {
  if (next.status !== null || known === undefined || known.status === null) return next
  if (known.status === 'rejected') return afterRefusal(known, next)
  if (known.resetsAt === null || next.resetsAt === null || known.resetsAt * 1000 <= next.receivedAt) return next
  return Math.abs(next.resetsAt - known.resetsAt) <= SAME_WINDOW_RESET_GAP_S ? { ...next, status: known.status } : next
}

/**
 * Whether `next`, though received later, tells of the numbers of before `known`, whose reset is still ahead:
 * - its own reset had passed as it came (worfy-polish ticket 576): a window that is over;
 * - from the status line, which a terminal draws anew with its own last answer (worfy-polish ticket 570): a reset more
 *   than SAME_WINDOW_RESET_GAP_S before the known one, or any numbers while a lifted refusal would have lasted. The known
 *   one counts whoever told it: after a new window began, the first terminal that has its numbers hides the live source.
 * The usage request tells whether the window of the status line is the one of now (doubtsOf).
 */
function ofAnEarlierWindow(known: LimitWindowState, next: LimitWindowState): boolean {
  const live = LIVE_SOURCES.includes(next.source)
  if (!live && !beganSince(known, next) && known.liftedUntil !== undefined && known.liftedUntil > next.receivedAt) return true
  if (known.resetsAt === null || next.resetsAt === null || known.resetsAt * 1000 <= next.receivedAt) return false
  return next.resetsAt * 1000 <= next.receivedAt || (!live && known.resetsAt - next.resetsAt > SAME_WINDOW_RESET_GAP_S)
}

/**
 * Whether `next` is of a window that began after `known`: news, whatever was lifted before it. While a lifted refusal would
 * have lasted, its reset is to be later than that too: the lift may have told an earlier one (a larger plan, another account).
 */
function beganSince(known: LimitWindowState, next: LimitWindowState): boolean {
  if (known.resetsAt === null || next.resetsAt === null) return false
  return next.resetsAt - Math.max(known.resetsAt, (known.liftedUntil ?? 0) / 1000) > SAME_WINDOW_RESET_GAP_S
}

/** `next`, with until when the refusal it lifts, or one lifted before it, would have lasted (LimitWindowState.liftedUntil). */
function keepLift(known: LimitWindowState | undefined, next: LimitWindowState): LimitWindowState {
  if (known === undefined || next.status === 'rejected' || beganSince(known, next)) return next
  const until = known.status === 'rejected' ? refusedUntil(known) : known.liftedUntil
  return until === undefined || until <= next.receivedAt ? next : { ...next, liftedUntil: until }
}

const isLive = ({ source }: LimitWindowState): boolean => LIVE_SOURCES.includes(source)

/** Whether two reset times (Unix seconds) are of two windows. */
const apart = (a: number, b: number): boolean => Math.abs(a - b) > SAME_WINDOW_RESET_GAP_S

/**
 * Whether `next`, an answer of the usage request stamped when it was asked, counts over `known`, a status line that came
 * while it was on its way (worfy-polish ticket 583): it names another window, still on as the status line came. A
 * terminal draws its own last answer, so with an old one drawing all the time no answer would ever count.
 */
function answersMeanwhile(known: LimitWindowState, next: LimitWindowState): boolean {
  if (next.source !== 'usage' || isLive(known) || known.resetsAt === null || next.resetsAt === null) return false
  return apart(known.resetsAt, next.resetsAt) && next.resetsAt * 1000 > known.receivedAt
}

/** How many replaced windows are remembered (LimitWindowState.replacedResets): more changes of the plan in one week are no use of worfy. */
const REPLACED_KEPT = 5

/** Whether `next` is a status line of a window a live source replaced (LimitWindowState.replacedResets), and not of the known one. */
function ofAReplacedWindow(known: LimitWindowState, next: LimitWindowState): boolean {
  const { resetsAt, receivedAt } = next
  if (isLive(next) || resetsAt === null || (known.resetsAt !== null && !apart(resetsAt, known.resetsAt))) return false
  return (known.replacedResets ?? []).some((reset) => reset * 1000 > receivedAt && !apart(resetsAt, reset))
}

/**
 * `next`, with the resets of the windows replaced before it that are still ahead, and of the known one when `next`, of a
 * live source, resets earlier. The window of `next` itself is none of them: the live source is back at it.
 */
function keepReplaced(known: LimitWindowState | undefined, next: LimitWindowState): LimitWindowState {
  if (known === undefined) return next
  const others = (known.replacedResets ?? []).filter((reset) => reset * 1000 > next.receivedAt && (next.resetsAt === null || apart(reset, next.resetsAt)))
  const replaces = isLive(next) && known.resetsAt !== null && next.resetsAt !== null && known.resetsAt * 1000 > next.receivedAt && known.resetsAt - next.resetsAt > SAME_WINDOW_RESET_GAP_S
  const resets = replaces ? [...others.filter((reset) => apart(reset, known.resetsAt!)), known.resetsAt!].slice(-REPLACED_KEPT) : others
  return resets.length === 0 ? next : { ...next, replacedResets: resets }
}

/**
 * `next`, a status line, with the time of the last word of a live source that this window has room (LimitWindowState.roomToldAt).
 * Only of the same window, by a reset both name and that is still ahead: of any other the word says nothing.
 */
function keepRoom(known: LimitWindowState | undefined, next: LimitWindowState): LimitWindowState {
  if (known === undefined || isLive(next) || known.resetsAt === null || next.resetsAt === null) return next
  const told = roomToldAt(known)
  return told === null || known.resetsAt * 1000 <= next.receivedAt || apart(known.resetsAt, next.resetsAt) ? next : { ...next, roomToldAt: told }
}

/**
 * `known`, a status line that came while the answer `late` was on its way, with the word of that answer that the window has
 * room (keepRoom); `known` itself when a newer word stands there. The answer is stamped when it was asked, so a wait that
 * began since hears nothing of it.
 */
const withLateRoom = (known: LimitWindowState, late: LimitWindowState): LimitWindowState => ((known.roomToldAt ?? -Infinity) >= late.receivedAt ? known : keepRoom(late, known))

/** A status line that was left out although it names another window than the known one (doubtsOf). */
export interface LimitDoubt extends LimitWindowUpdate {
  /** It names a window a live source replaced: an old terminal, unless the person is back on the plan of before. */
  replaced: boolean
}

/** Whether two lines name one window. */
export const sameDoubt = (a: LimitWindowUpdate, b: LimitWindowUpdate): boolean => a.window === b.window && a.state.resetsAt !== null && b.state.resetsAt !== null && !apart(a.state.resetsAt, b.state.resetsAt)

/** The doubt `line` leaves beside `state` at `now` (ms): null when it is no status line of another window that is still on. */
export function doubtOf(state: LimitsState, { window, state: line }: LimitWindowUpdate, now: number): LimitDoubt | null {
  const known = state.windows[window]
  if (isLive(line) || line.resetsAt === null || line.resetsAt * 1000 <= Math.max(line.receivedAt, now)) return null
  if (known === undefined || known.resetsAt === null || !apart(known.resetsAt, line.resetsAt)) return null
  return { window, state: line, replaced: ofAReplacedWindow(known, line) }
}

/**
 * The status lines among `updates` that were left out of `state`, what mergeLimits made of them, although each names
 * another window that is still on at `now` (ms): the plan or the account may have changed, or an old terminal draws.
 * Only the usage request can tell (worfy-polish ticket 583; LimitsRefresher asks it).
 */
export function doubtsOf(state: LimitsState, updates: readonly LimitUpdate[], now: number): LimitDoubt[] {
  return updates.flatMap((update) => {
    if ('absentAt' in update || (state.windows[update.window]?.receivedAt ?? 0) > update.state.receivedAt) return []
    return doubtOf(state, update, now) ?? []
  })
}

/**
 * `state` after the usage request gave no answer about `doubts`: nothing tells that a line of a replaced window is of an old
 * terminal, so the window is no longer held for replaced, and the line counts by the rules of mergeLimits alone.
 */
export function withoutAnswer(state: LimitsState, doubts: readonly LimitDoubt[]): LimitsState {
  const lines = doubts.filter((doubt) => doubt.replaced)
  if (lines.length === 0) return state
  const windows = Object.entries(state.windows).map(([id, known]): [string, LimitWindowState] => {
    const { replacedResets = [], ...rest } = known
    const kept = replacedResets.filter((reset) => !lines.some(({ window, state: line }) => window === id && line.resetsAt !== null && !apart(line.resetsAt, reset)))
    return [id, kept.length === replacedResets.length ? known : kept.length === 0 ? rest : { ...rest, replacedResets: kept }]
  })
  return mergeLimits({ ...state, windows: Object.fromEntries(windows) }, lines)
}

/** How long a status without a reset time counts after it came: it may belong to a window that no longer blocks. */
export const LIMITS_STATUS_TTL_MS = 60 * 60 * 1000

/**
 * The sources whose share is of the moment it came: the headers of the answer just received (`sdk`) and the answer of the
 * usage request, stamped when it was asked (`usage`). The status line is none: a terminal Session draws it anew with the
 * numbers of its own last answer, which may be of before the refusal.
 */
const LIVE_SOURCES: readonly string[] = ['sdk', 'usage']

/**
 * What `next`, an update without a status, makes of a window the Vendor refused (worfy-polish ticket 528). While the
 * refusal counts (its reset is ahead, or LIMITS_STATUS_TTL_MS without one), only this ends it:
 * - a reset time more than SAME_WINDOW_RESET_GAP_S after the known one: a new window;
 * - a share below 1 from a live source, whatever the reset time: the Limits were reset early, or the plan was raised.
 * An update without a share, or with one of 1 and more, keeps the refusal. The status line says nothing about a refused
 * window: its update is dropped whole, so the window grows old and the usage request asks about it.
 */
function afterRefusal(known: LimitWindowState, next: LimitWindowState): LimitWindowState {
  if (refusedUntil(known) <= next.receivedAt) return next
  if (beganSince(known, next)) return next
  if (!LIVE_SOURCES.includes(next.source)) return known
  if (next.utilization !== null && next.utilization < 1) return next
  // Without any reset time the refusal keeps its own hour: an update that says nothing new must not make it longer.
  if (next.resetsAt === null) return known
  // An earlier reset time without a free share is of a window before this one.
  const earlier = known.resetsAt !== null && known.resetsAt - next.resetsAt > SAME_WINDOW_RESET_GAP_S
  return { ...next, status: known.status, resetsAt: earlier ? known.resetsAt : next.resetsAt }
}

/** Until when a refusal counts (ms): the reset of its window, or LIMITS_STATUS_TTL_MS after it came without one. */
const refusedUntil = (refused: LimitWindowState): number => (refused.resetsAt !== null ? refused.resetsAt * 1000 : refused.receivedAt + LIMITS_STATUS_TTL_MS)

/** How far after the clock a stamp may be before the clock counts as set back: a file's time and the clock differ by a little. */
export const CLOCK_SLACK_MS = 60_000

/**
 * `state` with no stamp after `now` (ms): one was made while the Machine's clock was ahead, and every update after the
 * clock was set right would lose to it until that time comes. It becomes `to`, no later than the updates about to be
 * merged. Returns `state` itself when there is none.
 */
export function limitsStampedBy(state: LimitsState, now: number, to = now): LimitsState {
  const ahead = (at: number): boolean => at > now + CLOCK_SLACK_MS
  const absent = state.absent ?? {}
  if (!Object.values(state.windows).some((window) => ahead(window.receivedAt)) && !Object.values(absent).some(ahead)) return state
  return {
    ...state,
    windows: Object.fromEntries(Object.entries(state.windows).map(([id, window]) => [id, ahead(window.receivedAt) ? stampedAt(window, to) : window])),
    ...(state.absent === undefined ? {} : { absent: Object.fromEntries(Object.entries(absent).map(([id, at]) => [id, ahead(at) ? to : at])) }),
  }
}

/**
 * `window`, stamped `to` instead. The hour of a refusal without a reset time was counted by the clock of the stamp, so
 * what is left of it moves too. A time further off than that hour, or the reset the window has, is the Vendor's: it stays.
 */
function stampedAt(window: LimitWindowState, to: number): LimitWindowState {
  const until = window.liftedUntil
  const stamped = { ...window, receivedAt: to, ...(window.roomToldAt === undefined ? {} : { roomToldAt: Math.min(window.roomToldAt, to) }) }
  if (until === undefined || until > window.receivedAt + LIMITS_STATUS_TTL_MS || until === (window.resetsAt ?? 0) * 1000) return stamped
  return { ...stamped, liftedUntil: to + until - window.receivedAt }
}

function sameWindow(a: LimitWindowState, b: LimitWindowState): boolean {
  return a.utilization === b.utilization && a.resetsAt === b.resetsAt && a.status === b.status && a.receivedAt === b.receivedAt && a.source === b.source && a.liftedUntil === b.liftedUntil && a.roomToldAt === b.roomToldAt && a.replacedResets?.join() === b.replacedResets?.join()
}

// ---------------------------------------------------------------------------------------------
// Display

/** Data older than this is drawn dimmed, with "<value> · as of <time>" as the bar's tooltip. */
export const STALE_AFTER_MS = 60 * 60 * 1000
/** Shares from which a bar takes the working and the blocked colour. */
export const WORKING_FROM = 0.6
export const BLOCKED_FROM = 0.85

export type LimitLevel = 'normal' | 'working' | 'blocked'

export interface LimitBar {
  /** The window's id: Claude's `five_hour`, `seven_day`; another Vendor's own (`primary`). */
  window: string
  label: string
  /** Rounded used share, 0..100 and more; null when the source gave no share. */
  percent: number | null
  /** `62%`, or the status in words when there is no share, `unknown` when there is neither or the window has reset since, or `no data`. */
  value: string
  /** `resets 14:20` (5-hour) or `resets Thu 09:00` (7-day); null when unknown or already past. */
  resets: string | null
  /** `as of 13:05` when the data is older than an hour (the bar is dimmed, this ends its tooltip); null when fresh. */
  asOf: string | null
  level: LimitLevel
}

const LABELS: Record<LimitWindowId, string> = { five_hour: '5-hour', seven_day: '7-day' }

const STATUS_WORDS: Record<string, string> = { allowed: 'allowed', allowed_warning: 'near limit', rejected: 'limit reached' }

export interface DisplayOptions {
  /** IANA time zone for the times shown; the system's when omitted. Tests pass a fixed one. */
  timeZone?: string
}

function clock(ms: number, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(ms)
}

function weekday(ms: number, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(ms)
}

function day(ms: number, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(ms)
}

function levelOf(utilization: number | null, status: string | null): LimitLevel {
  if (status === 'rejected' || (utilization !== null && utilization >= BLOCKED_FROM)) return 'blocked'
  if (status === 'allowed_warning' || (utilization !== null && utilization >= WORKING_FROM)) return 'working'
  return 'normal'
}

/**
 * Whether a window's reset has passed at `now`: its share and status were those of the window that ended, and nothing is
 * known of the one that began (worfy-polish ticket 534), as the budget and Autopilot's gate of the Limits read it too.
 */
const hasReset = (resetsAt: number | null, now: number): boolean => resetsAt !== null && resetsAt * 1000 <= now

/** What is drawn of a window that has reset since: its stored share, status and reset time are of the one before. */
const NOTHING_KNOWN = { utilization: null, usedPercent: null, status: null, state: null, resetsAt: null } as const

/**
 * The bars (5-hour, 7-day) to draw at `now`: one per window of the plan, so none for a window the
 * plan does not have (`absent`), and `no data` for one it has but nothing is known about yet. Null
 * when nothing is known about either window ("Limits: no data yet").
 */
export function limitBars(state: LimitsState, now: number, options: DisplayOptions = {}): LimitBar[] | null {
  const { timeZone } = options
  if (LIMIT_WINDOWS.every((window) => state.windows[window] === undefined)) return null
  const shown = LIMIT_WINDOWS.filter((window) => state.windows[window] !== undefined || state.absent?.[window] === undefined)
  return shown.map((window): LimitBar => {
    const label = LABELS[window]
    const known = state.windows[window]
    if (known === undefined) return { window, label, percent: null, value: 'no data', resets: null, asOf: null, level: 'normal' }

    const { utilization, status, resetsAt } = hasReset(known.resetsAt, now) ? NOTHING_KNOWN : known
    const percent = utilization === null ? null : Math.round(utilization * 100)
    return {
      window,
      label,
      percent,
      value: valueOf(percent, status),
      resets: resetsLine(resetsAt, window === 'seven_day', timeZone),
      asOf: asOfLine(known.receivedAt, now, timeZone),
      level: levelOf(utilization, status),
    }
  })
}

/** `62%`, or the status in words when there is no share, or `unknown`. */
function valueOf(percent: number | null, status: string | null): string {
  if (percent !== null) return `${percent}%`
  return status === null ? 'unknown' : (STATUS_WORDS[status] ?? status)
}

/** `resets 14:20`, or `resets Thu 09:00` `withWeekday`; null when the reset time is unknown. */
function resetsLine(resetsAt: number | null, withWeekday: boolean, timeZone: string | undefined): string | null {
  if (resetsAt === null) return null
  const at = resetsAt * 1000
  return withWeekday ? `resets ${weekday(at, timeZone)} ${clock(at, timeZone)}` : `resets ${clock(at, timeZone)}`
}

/** `as of 13:05` (with the weekday on another day) when the data is older than STALE_AFTER_MS; null when fresh. */
function asOfLine(receivedAt: number, now: number, timeZone: string | undefined): string | null {
  if (now - receivedAt <= STALE_AFTER_MS) return null
  const sameDay = day(receivedAt, timeZone) === day(now, timeZone)
  return `as of ${sameDay ? '' : `${weekday(receivedAt, timeZone)} `}${clock(receivedAt, timeZone)}`
}

/** A window longer than a day shows the weekday of its reset, as Claude's 7-day one does. */
const DAY_MINUTES = 24 * 60

/**
 * The bars of a Vendor's windows in the neutral view (another Vendor than Claude: Codex), shortest
 * window first, a window of unknown length last; each labelled with the window's own `label`. The
 * colour thresholds are Claude's (WORKING_FROM, BLOCKED_FROM), and a window in the state `reached`
 * is drawn blocked whatever its share.
 */
export function vendorLimitBars(windows: readonly LimitWindow[], now: number, options: DisplayOptions = {}): LimitBar[] {
  const { timeZone } = options
  const length = (window: LimitWindow): number => window.windowMinutes ?? Number.MAX_VALUE
  return [...windows]
    .sort((a, b) => length(a) - length(b))
    .map((window): LimitBar => {
      const { usedPercent, state, resetsAt } = hasReset(window.resetsAt, now) ? NOTHING_KNOWN : window
      const status = state === null ? null : limitStatusOf(state)
      const percent = usedPercent === null ? null : Math.round(usedPercent)
      return {
        window: window.id,
        label: window.label,
        percent,
        value: valueOf(percent, status),
        resets: resetsLine(resetsAt, window.windowMinutes === null || window.windowMinutes > DAY_MINUTES, timeZone),
        asOf: asOfLine(window.receivedAt, now, timeZone),
        level: levelOf(usedPercent === null ? null : usedPercent / 100, status),
      }
    })
}

/**
 * What the Limits panel draws (main sends it, src/shared/ipc/limits.ts): Claude's stored state, and
 * the windows of each other Vendor the user is signed in to. A Vendor that is not a key of `vendors`
 * is signed out, or was never read, and has no section; `[]` is a Vendor signed in whose plan reports
 * no windows.
 */
/**
 * The Limits of one Vendor account (worfy-accounts ticket 07; owner's decision 9): its label as the person named it — never
 * the e-mail —, Claude's state for a Claude Code account, the windows as last read for another Vendor's (null: signed out
 * or not read yet).
 */
export const accountLimitsSchema = z.object({
  account: z.string(),
  vendor: z.string(),
  label: z.string(),
  claude: limitsStateSchema.optional(),
  windows: z.array(limitWindowSchema).nullable().optional(),
})
export type AccountLimitsEntry = z.infer<typeof accountLimitsSchema>

/**
 * `accounts`: every account of each Vendor that has two or more on the Machine, the first one included, in the order of
 * the Machine's list; absent while every Vendor has one, and the panel is drawn as before (owner's decision 5).
 */
export const limitsViewSchema = z.object({
  claude: limitsStateSchema,
  vendors: z.record(z.string(), z.array(limitWindowSchema)),
  accounts: z.array(accountLimitsSchema).optional(),
})
export type LimitsView = z.infer<typeof limitsViewSchema>

/** Claude's state for a Linked machine: what limitBars draws, without the marks mergeLimits keeps for itself. */
const linkedStateSchema = z.object({
  windows: z.record(z.string(), limitWindowStateSchema.pick({ utilization: true, resetsAt: true, status: true, receivedAt: true, source: true })),
  absent: limitsStateSchema.shape.absent,
})
/** A window of another Vendor for a Linked machine: what vendorLimitBars draws. */
const linkedWindowSchema = limitWindowSchema.pick({
  vendor: true,
  id: true,
  label: true,
  usedPercent: true,
  windowMinutes: true,
  resetsAt: true,
  state: true,
  receivedAt: true,
  source: true,
})
/** An account's number, written as its id and its label: limitSections names it `Claude Code · 2`. */
const accountNumberSchema = z.string().regex(/^[1-9][0-9]*$/)

/**
 * The view a Linked machine gets (worfy-mobile ticket 21; ADR-0066, Amendment 2026-12-31): of an account its Vendor, its
 * number and its Limits; never its id, its label or an e-mail. Every field that leaves is named here, so one added to the
 * view above stays on this Machine until it is named too. It reads as a LimitsView.
 */
const linkedLimitsViewSchema = z.object({
  claude: linkedStateSchema,
  vendors: z.record(z.string(), z.array(linkedWindowSchema)),
  accounts: z
    .array(
      z.object({
        account: accountNumberSchema,
        vendor: z.string(),
        label: accountNumberSchema,
        claude: linkedStateSchema.optional(),
        windows: z.array(linkedWindowSchema).nullable().optional(),
      }),
    )
    .optional(),
})

/** `view` as a Linked machine gets it; `numberOf` gives the number of an account (src/main/ipc/limits.ts keeps them). */
export function linkedLimitsView(view: LimitsView, numberOf: (account: AccountLimitsEntry) => number): LimitsView {
  return linkedLimitsViewSchema.parse({
    claude: view.claude,
    vendors: view.vendors,
    accounts: view.accounts?.map((each) => {
      const number = String(numberOf(each))
      return { account: number, vendor: each.vendor, label: number, claude: each.claude, windows: each.windows }
    }),
  })
}

export const emptyLimitsView = (): LimitsView => ({ claude: emptyLimits(), vendors: {} })

/** The Vendor whose Limits are the stored state; its section comes first. */
const CLAUDE: VendorId = 'claude'

/** The line of a section of a signed-in Vendor whose plan reports no windows. */
export const NO_LIMITS_REPORTED = 'No limits reported'

/** One Vendor's part of the Limits panel: its name, and its bars or the line said in their place. */
export interface LimitSection {
  vendor: string
  /** The Vendor account the section is of, when its Vendor has two or more (worfy-accounts ticket 07); null otherwise. */
  account: string | null
  /** That account's label, shown beside the logo; null when the section is the Vendor's only one. */
  label: string | null
  /** The Vendor's name as shown (VENDOR_LABELS), with the account's label after a `·` when there is one; the id for a Vendor this build does not know. */
  name: string
  bars: LimitBar[]
  /** `no data yet` (Claude, nothing known) or NO_LIMITS_REPORTED in place of the bars; null when there are bars. */
  empty: string | null
}

const vendorName = (vendor: string): string => (Object.hasOwn(VENDOR_LABELS, vendor) ? VENDOR_LABELS[vendor as VendorId] : vendor)

/** The order of the sections after Claude's: the Vendors in VENDOR_IDS order, then any other by id. */
const vendorRank = (vendor: string): number => {
  const known = (VENDOR_IDS as readonly string[]).indexOf(vendor)
  return known === -1 ? VENDOR_IDS.length : known
}

/**
 * The sections to draw at `now`: Claude's first, then one per other Vendor signed in to. Null when
 * nothing is known about Claude's windows and no other Vendor is signed in ("Limits: no data yet").
 */
export function limitSections(view: LimitsView, now: number, options: DisplayOptions = {}): LimitSection[] | null {
  const claude = limitBars(view.claude, now, options)
  const others = Object.keys(view.vendors)
    .filter((vendor) => vendor !== CLAUDE)
    .sort((a, b) => vendorRank(a) - vendorRank(b) || a.localeCompare(b))
  const accounts = view.accounts ?? []
  if (claude === null && others.length === 0 && accounts.length === 0) return null
  const single: LimitSection[] = [
    { vendor: CLAUDE, account: null, label: null, name: vendorName(CLAUDE), bars: claude ?? [], empty: claude === null ? 'no data yet' : null },
    ...others.map((vendor): LimitSection => {
      const bars = vendorLimitBars(view.vendors[vendor]!, now, options)
      return { vendor, account: null, label: null, name: vendorName(vendor), bars, empty: bars.length === 0 ? NO_LIMITS_REPORTED : null }
    }),
  ]
  if (accounts.length === 0) return single
  // A Vendor with two accounts or more: a section per account, in the Machine's order, where its one section stood. A
  // Vendor account of another Vendor signed out (no windows) still has its section: its label says whose Limits are unknown.
  const withAccounts = new Set(accounts.map((each) => each.vendor))
  const order = [...new Set([CLAUDE as string, ...others, ...withAccounts])].sort((a, b) => vendorRank(a) - vendorRank(b) || a.localeCompare(b))
  return order.flatMap((vendor): LimitSection[] => {
    if (!withAccounts.has(vendor)) return single.filter((section) => section.vendor === vendor)
    return accounts
      .filter((each) => each.vendor === vendor)
      .map((each): LimitSection => {
        const name = `${vendorName(vendor)} · ${each.label}`
        if (vendor === CLAUDE) {
          const bars = limitBars(each.claude ?? emptyLimits(), now, options)
          return { vendor, account: each.account, label: each.label, name, bars: bars ?? [], empty: bars === null ? 'no data yet' : null }
        }
        const bars = vendorLimitBars(each.windows ?? [], now, options)
        return { vendor, account: each.account, label: each.label, name, bars, empty: each.windows == null ? 'no data yet' : bars.length === 0 ? NO_LIMITS_REPORTED : null }
      })
  })
}
