// The limits part of the Codex driver (ADR-0094 item 2; worfy-multi-vendor ticket 21): the windows of
// the ChatGPT plan as Limit windows (src/shared/agent/limits.ts). Codex sends up to two windows,
// `primary` and `secondary`, each with its length in minutes (ticket 03): the request
// `account/rateLimits/read` answers them without a model request, and the notification
// `account/rateLimits/updated` brings them during a turn. A Codex refusal by its Limits is a turn error
// with `codexErrorInfo: "usageLimitExceeded"`; worfy turns it into a `limit_reached` event (decision 09).
//
// The schedule of the background ask is LimitsRefresher (src/main/agent/limits-usage.ts), which polls
// through `poll` and keeps the windows in the LimitsTracker next to Claude's (src/main/agent/limits.ts).
import type { AgentEvent } from '../../../shared/agent/events'
import type { LimitWindow } from '../../../shared/agent/limits'
import { appNow } from '../../clock'
import { codexHomes, codexThere } from '../../storage/vendor-homes'
import type { LimitsPart } from '../limits'
import { appCodexStarter, CODEX_ASK_TIMEOUT_MS, readCodexAccount, withCodex, type CodexAsk, type StartCodex } from './account'
import type { AccountRateLimitsUpdatedNotification } from './protocol/ts/v2/AccountRateLimitsUpdatedNotification'
import type { ErrorNotification } from './protocol/ts/v2/ErrorNotification'
import type { GetAccountRateLimitsResponse } from './protocol/ts/v2/GetAccountRateLimitsResponse'
import type { RateLimitSnapshot } from './protocol/ts/v2/RateLimitSnapshot'

export const CODEX_VENDOR = 'codex'

/** The `limitId` of the plan's ordinary Limits, the windows worfy shows; another id is the quota of one model. */
const CODEX_LIMIT_ID = 'codex'

/** Where a window came from: the answer of `account/rateLimits/read`, or `account/rateLimits/updated`. */
export type CodexLimitsSource = 'read' | 'updated'

/**
 * The labels of window lengths, as the Codex TUI picks them (codex-rs/tui/src/chatwidget/rate_limits.rs,
 * get_limits_duration, rust-v0.166.0): a length within 5 % of one of these, a month being 30 days.
 */
const WINDOW_LABELS: readonly { minutes: number; label: string }[] = [
  { minutes: 5 * 60, label: '5h' },
  { minutes: 24 * 60, label: 'daily' },
  { minutes: 7 * 24 * 60, label: 'weekly' },
  { minutes: 30 * 24 * 60, label: 'monthly' },
  { minutes: 365 * 24 * 60, label: 'annual' },
]

export type CodexWindowId = 'primary' | 'secondary'

/**
 * The label of a window by its length; for a length none of the labels fits, or none, the TUI's
 * fallback: `usage` for the primary window, `secondary usage` for the secondary one.
 */
export function codexWindowLabel(minutes: number | null, id: CodexWindowId): string {
  const fits = minutes === null ? undefined : WINDOW_LABELS.find((known) => minutes >= known.minutes * 0.95 && minutes <= known.minutes * 1.05)
  if (fits !== undefined) return fits.label
  return id === 'primary' ? 'usage' : 'secondary usage'
}

/**
 * The windows of one snapshot of Codex's rate limits. A window is `reached` when it is used up
 * (`usedPercent` 100 or more), `ok` otherwise: Codex sends no warning level. A reached limit Codex
 * names (`rateLimitReachedType`) names no window, so it marks none: were every window reached, a wait
 * after a used-up 5-hour window would last until the weekly reset (audit 47), and credits that ran out
 * would look like windows to wait for.
 */
export function codexLimitWindows(snapshot: RateLimitSnapshot, receivedAt: number, source: CodexLimitsSource): LimitWindow[] {
  return (['primary', 'secondary'] as const).flatMap((id): LimitWindow[] => {
    const window = snapshot[id] ?? null
    if (window === null) return []
    const windowMinutes = window.windowDurationMins ?? null
    return [
      {
        vendor: CODEX_VENDOR,
        id,
        label: codexWindowLabel(windowMinutes, id),
        usedPercent: window.usedPercent,
        windowMinutes,
        resetsAt: window.resetsAt ?? null,
        state: window.usedPercent >= 100 ? 'reached' : 'ok',
        receivedAt,
        source,
      },
    ]
  })
}

/**
 * The windows `known` with those of a sparse update merged in, as the protocol asks (AccountRateLimitsUpdatedNotification):
 * a window the update leaves out stays as it was read, and so do the length and the reset time it leaves out.
 */
function mergedWindows(known: readonly LimitWindow[], updated: readonly LimitWindow[]): LimitWindow[] {
  return (['primary', 'secondary'] as const).flatMap((id): LimitWindow[] => {
    const before = known.find((window) => window.id === id)
    const now = updated.find((window) => window.id === id)
    if (now === undefined) return before === undefined ? [] : [before]
    const windowMinutes = now.windowMinutes ?? before?.windowMinutes ?? null
    return [{ ...now, windowMinutes, label: codexWindowLabel(windowMinutes, id), resetsAt: now.resetsAt ?? before?.resetsAt ?? null }]
  })
}

/**
 * The `limits` event of an `account/rateLimits/updated` notification: the windows known before it (`known`, those last
 * read) with its own merged in, and as the status the `rateLimitReachedType` Codex named, if any (it names no window and
 * no reset time). Null for the quota of one model (another `limitId`), which says nothing of the plan's windows.
 */
export function codexLimitsEvent(params: AccountRateLimitsUpdatedNotification, receivedAt: number, known: readonly LimitWindow[]): Extract<AgentEvent, { type: 'limits' }> | null {
  if ((params.rateLimits.limitId ?? CODEX_LIMIT_ID) !== CODEX_LIMIT_ID) return null
  const reachedType = params.rateLimits.rateLimitReachedType ?? null
  return {
    type: 'limits',
    vendor: CODEX_VENDOR,
    windows: mergedWindows(known, codexLimitWindows(params.rateLimits, receivedAt, 'updated')),
    status: reachedType === null ? null : { text: reachedType, state: 'reached', windowId: null, resetsAt: null },
  }
}

/** What a refusal by the Limits means: which window to wait for and until when, or a quota with nothing to wait for. */
export type CodexLimitReached = Pick<Extract<AgentEvent, { type: 'limit_reached' }>, 'windowId' | 'resetsAt' | 'reason'>

/**
 * Decision 09: a window used up (100 % or more) with a reset time — `window`, wait for it; of several,
 * the one that resets last, since the turn waits for every one. Otherwise `quota`: the plan does not
 * include Codex or a quota ran out without a window, and nothing resets (the same `usageLimitExceeded`
 * comes for QuotaExceeded and UsageNotIncluded, ticket 03).
 */
export function codexLimitReached(windows: readonly LimitWindow[]): CodexLimitReached {
  let last: LimitWindow | null = null
  for (const window of windows) {
    if (window.usedPercent === null || window.usedPercent < 100 || window.resetsAt === null) continue
    if (last === null || window.resetsAt > (last.resetsAt as number)) last = window
  }
  return last === null ? { windowId: null, resetsAt: null, reason: 'quota' } : { windowId: last.id, resetsAt: last.resetsAt, reason: 'window' }
}

/** The answer of `account/rateLimits/read`: the windows, and whether the plan's ordinary use is allowed now (null: unknown). */
export interface CodexRateLimits {
  windows: LimitWindow[]
  /** Codex's word on whether worfy may go on; percentages and reset times do not tell (app-server documentation). */
  ordinaryUsageAllowed: boolean | null
}

/**
 * Asks `account/rateLimits/read` of a running app-server. `background`: a poll, which skips the
 * reset-credit details (`excludeResetCreditDetails`), as Codex asks of background polls.
 */
export async function readCodexRateLimits(ask: Pick<CodexAsk, 'request'>, background: boolean, now: () => number = Date.now): Promise<CodexRateLimits> {
  const answer = await ask.request<GetAccountRateLimitsResponse>('account/rateLimits/read', background ? { excludeResetCreditDetails: true } : {}, CODEX_ASK_TIMEOUT_MS)
  return { windows: codexLimitWindows(answer.rateLimits, now(), 'read'), ordinaryUsageAllowed: answer.ordinaryUsageAllowed ?? null }
}

/** A refusal by the Limits as a `limit_reached` event, with the windows it was decided by. */
export interface CodexLimitReachedEvent extends CodexRateLimits {
  event: Extract<AgentEvent, { type: 'limit_reached' }>
}

/**
 * The `limit_reached` event of a turn's `error` notification; null for any error but
 * `usageLimitExceeded`. Before the decision the windows are read again on the Session's app-server
 * (`ask`): the answer is fresher than `known`, the windows of the Session's last `limits` event, which
 * stay the basis when the read fails. When the read fails and the Session knows no window either,
 * nothing tells a quota from a window: the refusal is a `window` one with no window and no reset time
 * (worfy-multi-vendor ticket 38), so Autopilot waits and tries again rather than stop on a read that
 * failed once. `ordinaryUsageAllowed` is passed on for the caller that decides whether to wait.
 */
export async function codexLimitReachedEvent(ask: Pick<CodexAsk, 'request'>, error: ErrorNotification, known: readonly LimitWindow[], now: () => number = Date.now): Promise<CodexLimitReachedEvent | null> {
  if (error.error.codexErrorInfo !== 'usageLimitExceeded') return null
  let limits: CodexRateLimits = { windows: [...known], ordinaryUsageAllowed: null }
  let unknown = false
  try {
    limits = await readCodexRateLimits(ask, true, now)
  } catch (failure) {
    unknown = known.length === 0
    console.debug('[codex] reading the Limits after a refusal failed: the last windows of the Session decide', failure)
  }
  const reached: CodexLimitReached = unknown ? { windowId: null, resetsAt: null, reason: 'window' } : codexLimitReached(limits.windows)
  return { ...limits, event: { type: 'limit_reached', vendor: CODEX_VENDOR, ...reached } }
}

/** The limits part of the Codex driver, with the background poll of LimitsRefresher. */
export interface CodexLimitsPart extends LimitsPart {
  /**
   * One background ask on its own app-server: `account/read`, and only when signed in to Codex,
   * `account/rateLimits/read`. Null when not signed in, without starting anything when Codex has no
   * home folder. Rejects when the app-server does not start or answer; an abort of `signal` closes
   * the process and rejects at once.
   */
  poll(signal: AbortSignal): Promise<LimitWindow[] | null>
}

export interface CodexLimitsOptions {
  /** appCodexStarter by default; tests start the fake. */
  start?: StartCodex
  /** The folders Codex keeps its sign-in in (src/main/storage/vendor-homes.ts); those of the Machine by default. */
  codexHomes?: () => Promise<readonly string[]>
  /** Clock in milliseconds: main's (appNow, src/main/clock.ts) by default; tests pass a fixed one. */
  now?: () => number
}

export function codexLimitsPart(options: CodexLimitsOptions = {}): CodexLimitsPart {
  const start = options.start ?? appCodexStarter
  const homes = options.codexHomes ?? codexHomes
  const now = options.now ?? appNow
  return {
    // The windows now, on an app-server of its own; rejects when not signed in (Codex refuses the read).
    read: () => withCodex(start, undefined, async (ask) => (await readCodexRateLimits(ask, false, now)).windows),
    async poll(signal) {
      if (!(await codexThere(homes))) return null
      return withCodex(start, signal, async (ask) => ((await readCodexAccount(ask)).signedIn ? (await readCodexRateLimits(ask, true, now)).windows : null))
    },
  }
}

/** The limits part of the app's Codex driver. */
export const codexLimits: CodexLimitsPart = codexLimitsPart()

/**
 * A StartCodex as the app's (appCodexStarter), whose app-server keeps its sign-in in `folder`: worfy's environment with
 * CODEX_HOME set to the folder of a Codex account other than the first (worfy-accounts ticket 07).
 */
export function accountCodexStarter(folder: string): StartCodex {
  return async (onEvent) => {
    const [{ mkdirSync }, { app }, { dataRoot }, { assistDir }, { codexAskStarter }] = await Promise.all([
      import('node:fs'),
      import('electron'),
      import('../../storage/paths'),
      import('../../terminal-ai/options'),
      import('./account'),
    ])
    const cwd = assistDir(dataRoot())
    mkdirSync(cwd, { recursive: true })
    const runtime = { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch }
    return codexAskStarter({ runtime, appPath: app.getAppPath(), clientVersion: app.getVersion(), cwd, env: { ...process.env, CODEX_HOME: folder } })(onEvent)
  }
}

/**
 * One background poll of the Codex account kept in `folder` (CodexLimitsPart.poll on an app-server with that CODEX_HOME):
 * its windows, null when it is not signed in or its folder does not exist yet — nothing is started then.
 */
export function codexAccountPoll(folder: string, signal: AbortSignal): Promise<LimitWindow[] | null> {
  return codexLimitsPart({ start: accountCodexStarter(folder), codexHomes: async () => [folder] }).poll(signal)
}
