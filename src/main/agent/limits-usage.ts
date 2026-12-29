// The active source of the Limits: every USAGE_REFRESH_MS main asks Claude Code for the plan's
// usage (the data behind `/usage`) and records the 5-hour and 7-day windows in the app's
// LimitsTracker, next to the two passive sources (src/main/agent/limits.ts). The ask is skipped
// while the passive sources keep the windows fresh.
//
// Sooner, but once a minute at most, it asks when the store left out a status line that names another window than the
// known one (LimitsTracker.observeDoubts, worfy-polish ticket 583): the person moved to another plan or account, or an
// old terminal draws last week's numbers, and only the answer tells which. An old terminal may draw for days, so the
// pause grows with each ask that told of no window never seen or failed (DOUBT_PAUSES_MS). A failed ask is not repeated by
// itself.
//
// The ask itself is the Limits probe of the Claude driver (src/main/vendors/claude/limits.ts): a
// short-lived Claude Code process that spends no model tokens and leaves no Session behind. A missing
// method, an answer without rate limits (an API key, Bedrock, Vertex) or a failure is logged once at
// debug level and the Limits stay with the passive sources; the next try is the next tick or doubt, never a
// loop.
//
// The same refresher polls the other Vendors (worfy-multi-vendor ticket 21): Codex, through the poll of
// its driver (src/main/vendors/codex/limits.ts), at the start and every interval. The poll asks the
// windows only while signed in to Codex and answers null otherwise, and the refresher then forgets the
// Vendor's windows. Every poll is stopped by stop() through the same signal as Claude's ask, so the
// app quits without a Codex process or a request left waiting. Claude's ask is not changed by it.
//
// That refresher is the first account's of each Vendor (worfy-accounts ticket 07). Every other Vendor account a Project
// of the Machine uses has a refresher of its own (AccountRefreshers): its ask runs in the account's folder
// (CLAUDE_CONFIG_DIR, CODEX_HOME) and records in that account's Limits, so the windows of two accounts never mix.
import { CLOCK_SLACK_MS, doubtOf, LIMIT_WINDOWS, limitUpdatesFromUsage, sameDoubt, type LimitDoubt, type LimitUpdate, type LimitWindow, type LimitWindowUpdate, type LimitsState } from '../../shared/agent/limits'
import { firstVendorAccountId } from '../../shared/vendors/account'
import { VENDOR_IDS } from '../../shared/vendors/vendor'
import { appNow } from '../clock'

/** The Vendor whose Limits are the usage ask's; refreshIfOlder polls any other one. */
const CLAUDE_VENDOR = 'claude'

/** How often the usage is asked, and how fresh the data must be for an ask to be skipped. */
export const USAGE_REFRESH_MS = 1_800_000

/**
 * The least time between an ask and the next one for a doubt of the store, however many terminals draw: the next one of
 * the list after each ask for a doubt. Only a reset not seen before, in a line or in an answer, starts anew: an old
 * terminal or Session may bring the window of before back after each answer, for days. For lines of windows known to be
 * replaced it is the last one at once.
 */
export const DOUBT_PAUSES_MS: readonly number[] = [1, 2, 5, 10, 30].map((minutes) => minutes * 60_000)
const LONGEST_PAUSE = DOUBT_PAUSES_MS.length - 1
/** How many windows still on are remembered as seen, the last ones met: far more than the terminals of a week name. */
const SEEN_KEPT = 50

/**
 * One ask: the SDK's answer, null when there is none to give; throws on a failure. `signal` aborts
 * when the app quits: the ask then closes its process at once.
 */
export type UsageReader = (signal: AbortSignal) => Promise<unknown>

/** The part of the LimitsTracker the refresher uses. */
export interface LimitsStore {
  snapshot(): LimitsState
  record(updates: readonly LimitUpdate[]): void
  /** Replaces the windows of a Vendor other than Claude; null forgets them. */
  setWindows(vendor: string, windows: readonly LimitWindow[] | null): void
  /** The windows of a Vendor other than Claude as last read (LimitsTracker.windowsOf); without it refreshIfOlder always polls. */
  windowsOf?(vendor: string): readonly LimitWindow[] | null
  /** Calls `listener` when only an ask can tell which window is on (LimitsTracker.observeDoubts); answers the unsubscribe. */
  observeDoubts?(listener: (doubts: readonly LimitDoubt[]) => void): () => void
  /** The ask for `doubts` gave no answer (LimitsTracker.unanswered). */
  unanswered?(doubts: readonly LimitDoubt[]): void
}

/**
 * A Vendor other than Claude whose Limits the refresher polls: `poll` answers its windows, null when
 * not signed in to it, and throws on a failure. `signal` aborts when the app quits.
 */
export interface VendorLimitsPoll {
  vendor: string
  poll(signal: AbortSignal): Promise<readonly LimitWindow[] | null>
}

export interface LimitsRefresherOptions {
  limits: LimitsStore
  /** Claude's usage ask; without it only the other Vendors are polled (e2e runs on the fake agent). */
  read?: UsageReader
  /** The other Vendors to poll at the start and every interval; none by default. */
  vendors?: readonly VendorLimitsPoll[]
  /** Clock in milliseconds: main's (appNow, src/main/clock.ts) by default; tests pass a fake one. */
  now?: () => number
  intervalMs?: number
  /** Where the one line about an ask with no result goes; console.debug by default. */
  log?: (message: string, error?: unknown) => void
}

/**
 * Asks the usage at start() when the shown windows are older than the interval, and then every
 * interval unless the passive sources (a Session's `rate_limit_event`, the status line file)
 * brought every shown window in the last interval. One ask at a time; stop() ends it all.
 */
export class LimitsRefresher {
  private readonly now: () => number
  private readonly intervalMs: number
  private readonly log: (message: string, error?: unknown) => void
  private timer: ReturnType<typeof setInterval> | null = null
  private unobserve: (() => void) | null = null
  /** When the last ask began (ms). */
  private askedAt: number | null = null
  /** The doubts since the last ask began, the last line of each window, and the timer of the ask they wait for with its time (ms). */
  private doubts: readonly LimitDoubt[] = []
  private doubtTimer: { timer: ReturnType<typeof setTimeout>; at: number } | null = null
  /** The windows seen before that are still on (firstSeen), and how many asks for doubts went since the last new one (DOUBT_PAUSES_MS). */
  private seen: readonly LimitWindowUpdate[] = []
  private quiet = 0
  /** The lines the last answer replaced though they came after it was asked: it may tell of the plan before them. */
  private unsure: readonly LimitWindowUpdate[] = []
  /** The ask in flight, if any: a second caller waits for it instead of asking again. */
  private running: Promise<void> | null = null
  private stopped = false
  private readonly quit = new AbortController()
  /** Whether the line for "no rate limits" or for a failure was logged since the last answer. */
  private logged = { unavailable: false, failed: false }
  /** The poll of each Vendor that runs now: a tick does not start a second one, and refreshIfOlder waits for it. */
  private readonly polling = new Map<string, Promise<void>>()
  /** The Vendors whose last poll failed and was logged: the next failure is not logged again. */
  private readonly vendorFailed = new Set<string>()

  constructor(private readonly options: LimitsRefresherOptions) {
    this.now = options.now ?? appNow
    this.intervalMs = options.intervalMs ?? USAGE_REFRESH_MS
    this.log = options.log ?? ((message, error) => console.debug(message, ...(error === undefined ? [] : [error])))
  }

  start(): void {
    if (this.timer !== null || this.stopped) return
    // A doubt of before the start is told at once: its ask is then the one of the start, too.
    if (this.options.read !== undefined) this.unobserve = this.options.limits.observeDoubts?.((doubts) => this.doubt(doubts)) ?? null
    // At start any fresh data counts, the usage recorded by the last run of the app included.
    void this.check(false)
    void this.pollVendors()
    this.timer = setInterval(() => {
      void this.check(true)
      void this.pollVendors()
    }, this.intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    this.stopped = true
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    this.unobserve?.()
    this.unobserve = null
    this.dropDoubt()
    this.quit.abort()
  }

  /** The store left out status lines only an ask can judge; what an ask that runs now leaves open is asked after it. */
  private doubt(doubts: readonly LimitDoubt[]): void {
    if (this.stopped) return
    this.doubts = [...this.doubts.filter((known) => !doubts.some((each) => sameDoubt(known, each))), ...doubts]
    if (this.running === null) this.askForDoubts()
  }

  /** Asks for the doubts still open: now, or once the pause since the last ask has passed (DOUBT_PAUSES_MS). */
  private askForDoubts(): void {
    if (!this.stillOpen()) return this.dropDoubt()
    const now = this.now()
    const replaced = (doubt: LimitDoubt): boolean => doubt.replaced && !this.unsure.some((each) => sameDoubt(each, doubt))
    for (const doubt of this.doubts) if (this.firstSeen(doubt) && !replaced(doubt)) this.quiet = 0
    const pause = DOUBT_PAUSES_MS[this.doubts.every(replaced) ? LONGEST_PAUSE : Math.min(Math.max(this.quiet - 1, 0), LONGEST_PAUSE)]!
    // The clock may have been set back since: never longer than the pause itself.
    const left = this.askedAt === null ? 0 : Math.min(this.askedAt + pause - now, pause)
    if (left <= 0) void this.ask()
    else this.askLater(now + left, left)
  }

  /** Whether `line` names a window that is still on and was not seen before; it is from now on. */
  private firstSeen(line: LimitWindowUpdate): boolean {
    const now = this.now()
    const on = ({ state }: LimitWindowUpdate): boolean => state.resetsAt !== null && state.resetsAt * 1000 > now
    if (!on(line)) return false
    const others = this.seen.filter((each) => on(each) && !sameDoubt(each, line))
    const first = !this.seen.some((each) => sameDoubt(each, line))
    this.seen = [...others, line].slice(-SEEN_KEPT)
    return first
  }

  /** Whether a doubt is left: what the store learnt since may have settled some, and may hold others for replaced now. */
  private stillOpen(): boolean {
    this.doubts = this.doubts.flatMap((doubt) => doubtOf(this.options.limits.snapshot(), doubt, this.now()) ?? [])
    return this.doubts.length > 0
  }

  private askLater(at: number, delay: number): void {
    if (this.doubtTimer !== null && this.doubtTimer.at <= at) return
    this.dropDoubt()
    const timer = setTimeout(() => {
      this.doubtTimer = null
      if (this.running === null && this.stillOpen()) void this.ask()
    }, delay)
    timer.unref?.()
    this.doubtTimer = { timer, at }
  }

  private dropDoubt(): void {
    if (this.doubtTimer !== null) clearTimeout(this.doubtTimer.timer)
    this.doubtTimer = null
  }

  /**
   * One tick: asks unless an ask runs or every shown window is fresh. `passiveOnly` counts only
   * the passive sources as fresh, so the usage this refresher recorded a tick ago does not skip
   * the next ask.
   */
  async check(passiveOnly: boolean): Promise<void> {
    if (this.options.read === undefined || this.running !== null || this.stopped || this.fresh(passiveOnly, this.intervalMs)) return
    await this.ask()
  }

  /**
   * Asks once when a shown window is missing or older than `maxAgeMs`, whatever its source, and
   * resolves once the answer is recorded (or the ask failed: that is logged, never thrown). An ask
   * already running is waited for instead. Autopilot calls it before each Wave's line in its journal
   * (worfy-throughput ticket 40), so the line carries a number at most that old.
   */
  async refreshIfOlder(maxAgeMs: number, vendor?: string): Promise<void> {
    if (vendor !== undefined && vendor !== CLAUDE_VENDOR) return this.refreshVendorIfOlder(vendor, maxAgeMs)
    if (this.running !== null) return this.running
    // A number exactly `maxAgeMs` old is not older than that: fresh within one millisecond more.
    if (this.options.read === undefined || this.stopped || this.fresh(false, maxAgeMs + 1)) return
    await this.ask()
  }

  /**
   * refreshIfOlder for a Vendor other than Claude (worfy-multi-vendor ticket 38: Autopilot's run on
   * that Vendor): one poll of it when none of its windows is known or one is older than `maxAgeMs`
   * (exactly that old is fresh, as for Claude); `maxAgeMs` 0 or less polls whatever is known (the read
   * after a wait for its Limits). A poll already running is waited for. A Vendor the refresher does
   * not poll resolves at once.
   */
  private async refreshVendorIfOlder(vendor: string, maxAgeMs: number): Promise<void> {
    const source = (this.options.vendors ?? []).find((each) => each.vendor === vendor)
    if (source === undefined || this.stopped) return
    const running = this.polling.get(vendor)
    if (running !== undefined) return running
    const known = this.options.limits.windowsOf?.(vendor) ?? null
    const since = this.now() - maxAgeMs - 1
    if (maxAgeMs > 0 && known !== null && known.length > 0 && known.every((window) => window.receivedAt > since)) return
    await this.pollVendor(source)
  }

  /**
   * One poll of every other Vendor whose poll is not running already; resolves once each is recorded
   * or failed (that is logged, once per run of failures, never thrown).
   */
  async pollVendors(): Promise<void> {
    await Promise.all((this.options.vendors ?? []).map((source) => this.pollVendor(source)))
  }

  private pollVendor(source: VendorLimitsPoll): Promise<void> {
    if (this.stopped) return Promise.resolve()
    const running = this.polling.get(source.vendor)
    if (running !== undefined) return running
    const polled = this.pollOnce(source).finally(() => this.polling.delete(source.vendor))
    this.polling.set(source.vendor, polled)
    return polled
  }

  private async pollOnce({ vendor, poll }: VendorLimitsPoll): Promise<void> {
    try {
      const windows = await poll(this.quit.signal)
      if (this.stopped) return
      this.vendorFailed.delete(vendor)
      this.options.limits.setWindows(vendor, windows)
    } catch (error) {
      if (this.stopped || this.vendorFailed.has(vendor)) return
      this.vendorFailed.add(vendor)
      this.log(`[limits] the Limits of ${vendor} could not be read: they keep what was read last`, error)
    }
  }

  /** One ask; `running` holds it until it is over. */
  private ask(): Promise<void> {
    // This ask answers a doubt that waits for its minute, too.
    this.dropDoubt()
    const ask = this.askOnce().finally(() => {
      this.running = null
      if (!this.stopped) this.askForDoubts()
    })
    this.running = ask
    return ask
  }

  private async askOnce(): Promise<void> {
    // The answer counts as of the ask: a refusal that came while it was on its way is newer than it (worfy-polish ticket 528).
    const askedAt = this.now()
    this.askedAt = askedAt
    const { doubts } = this
    this.doubts = []
    // The lines of replaced windows have their own pause: with those alone, the one of the others does not grow. A line the
    // last answer replaced though it came after the ask had the pause of the others, so it counts with them.
    if (doubts.some((doubt) => !doubt.replaced || this.unsure.some((each) => sameDoubt(each, doubt)))) this.quiet += 1
    try {
      const answer = await this.options.read!(this.quit.signal)
      if (this.stopped) return
      const updates = limitUpdatesFromUsage(answer, askedAt)
      if (updates.length === 0) {
        if (!this.logged.unavailable) this.log('[limits] the usage request gave no rate limits (no method, an API key, Bedrock or Vertex): the Limits come from Sessions and the status line only')
        this.logged.unavailable = true
        this.options.limits.unanswered?.(doubts)
        return
      }
      this.logged = { unavailable: false, failed: false }
      const before = this.options.limits.snapshot()
      this.options.limits.record(updates)
      const after = this.options.limits.snapshot()
      const known = Object.entries(before.windows).map(([window, state]): LimitWindowUpdate => ({ window, state }))
      this.unsure = known.filter(({ window, state }) => {
        const now = after.windows[window]
        return state.receivedAt > askedAt && now !== undefined && !sameDoubt({ window, state }, { window, state: now })
      })
      // A line the answer may be too old to know of is a doubt of its own; every other known window was seen.
      const open = this.unsure.flatMap((each) => doubtOf(after, each, this.now()) ?? [])
      this.doubts = [...this.doubts, ...open.filter((each) => !this.doubts.some((doubt) => sameDoubt(doubt, each)))]
      for (const each of known) if (!this.unsure.includes(each)) this.firstSeen(each)
      for (const update of updates) if ('state' in update && this.firstSeen(update)) this.quiet = 0
    } catch (error) {
      if (!this.stopped) this.options.limits.unanswered?.(doubts)
      if (!this.logged.failed) this.log('[limits] the usage request failed: the Limits come from Sessions and the status line only', error)
      this.logged.failed = true
    }
  }

  /**
   * Whether every shown window was received less than `maxAgeMs` ago (by a passive source only, with
   * `passiveOnly`). A window known without its share (`utilization` null) is not fresh: there is no
   * number to show or to journal. A window the plan does not have (`absent`, worfy-resource-planner
   * ticket 13) is not shown and not waited for; with every window absent nothing is fresh. With `passiveOnly` a
   * refused window is never fresh: only an ask tells that it was reset early or the plan raised (worfy-polish ticket
   * 528). Nor is one stamped in the future: the clock was ahead when it came.
   */
  private fresh(passiveOnly: boolean, maxAgeMs: number): boolean {
    const now = this.now()
    const since = now - maxAgeMs
    const { windows, absent } = this.options.limits.snapshot()
    const shown = LIMIT_WINDOWS.filter((id) => windows[id] !== undefined || absent?.[id] === undefined)
    return shown.length > 0 && shown.every((id) => {
      const known = windows[id]
      return known !== undefined && known.utilization !== null && known.receivedAt > since && known.receivedAt <= now + CLOCK_SLACK_MS && !(passiveOnly && (known.source === 'usage' || known.status === 'rejected'))
    })
  }
}

/** A Vendor account other than the first whose Limits are asked: its id, its Vendor and its folder. */
export interface ProbedAccount {
  id: string
  vendor: string
  folder: string
}

export interface AccountRefreshersOptions {
  /** The accounts other than the first that a Project of the Machine uses now, each with its folder. */
  inUse: () => readonly ProbedAccount[]
  /** Where the Limits of an account are kept (LimitsByAccount.of). */
  limits: (account: string) => LimitsStore
  /** Claude's usage ask run in the folder of a Claude Code account (CLAUDE_CONFIG_DIR); none: Claude accounts are not asked. */
  reader?: (folder: string) => Promise<UsageReader>
  /** The poll of another Vendor's account in its folder (CODEX_HOME); none: those accounts are not polled. */
  poll?: (vendor: string, folder: string) => VendorLimitsPoll | null
  now?: () => number
  intervalMs?: number
  log?: (message: string, error?: unknown) => void
}

/**
 * The probe of every Vendor account other than the first that a Project of the Machine uses (worfy-accounts ticket 07;
 * the spec's implementation decisions, Limits): a LimitsRefresher per account, asking in the account's own folder and
 * recording in its own Limits. sync() starts the refreshers of the accounts in use and stops the others; it runs at
 * start() and every interval, so an account a Project starts using is asked from the next interval at the latest,
 * and one asked about by refresh() before that is started then. An account no Project uses is never asked: its
 * Limits stay as last known.
 */
export class AccountRefreshers {
  private readonly running = new Map<string, { folder: string; refresher: LimitsRefresher }>()
  private timer: ReturnType<typeof setInterval> | null = null
  private stopped = false

  constructor(private readonly options: AccountRefreshersOptions) {}

  start(): void {
    if (this.timer !== null || this.stopped) return
    this.sync()
    this.timer = setInterval(() => this.sync(), this.options.intervalMs ?? USAGE_REFRESH_MS)
    this.timer.unref?.()
  }

  /** Starts a refresher for each account in use without one, and stops those of accounts no longer in use or moved. */
  sync(): void {
    if (this.stopped) return
    let inUse: readonly ProbedAccount[]
    try {
      inUse = this.options.inUse()
    } catch (error) {
      ;(this.options.log ?? console.debug)('[limits] the accounts the Projects use could not be read: their Limits are not asked now', error)
      return
    }
    const wanted = new Map(inUse.map((account) => [account.id, account]))
    for (const [id, { folder, refresher }] of this.running) {
      if (wanted.get(id)?.folder === folder) continue
      refresher.stop()
      this.running.delete(id)
    }
    for (const account of wanted.values()) {
      if (this.running.has(account.id)) continue
      const refresher = this.make(account)
      if (refresher === null) continue
      this.running.set(account.id, { folder: account.folder, refresher })
      refresher.start()
    }
  }

  private make(account: ProbedAccount): LimitsRefresher | null {
    const { reader, poll, now, intervalMs, log } = this.options
    const timing = { ...(now === undefined ? {} : { now }), ...(intervalMs === undefined ? {} : { intervalMs }), ...(log === undefined ? {} : { log }) }
    const limits = this.options.limits(account.id)
    if (account.vendor === CLAUDE_VENDOR) {
      if (reader === undefined) return null
      // The ask is made at its first use, in the account's folder.
      const read: UsageReader = async (signal) => (await reader(account.folder))(signal)
      return new LimitsRefresher({ limits, read, ...timing })
    }
    const vendorPoll = poll?.(account.vendor, account.folder) ?? null
    return vendorPoll === null ? null : new LimitsRefresher({ limits, vendors: [vendorPoll], ...timing })
  }

  /** The refreshIfOlder of `account`'s refresher; started first when the account is in use and has none yet. Resolves at once otherwise. */
  refreshIfOlder(account: string, maxAgeMs: number, vendor?: string): Promise<void> {
    if (!this.running.has(account)) this.sync()
    return this.running.get(account)?.refresher.refreshIfOlder(maxAgeMs, vendor) ?? Promise.resolve()
  }

  /** Whether the Limits of `account` are asked now. */
  asks(account: string): boolean {
    return this.running.has(account)
  }

  stop(): void {
    this.stopped = true
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    for (const { refresher } of this.running.values()) refresher.stop()
    this.running.clear()
  }
}

/** The app's refresher once installLimitsRefresh has started it; null before, in e2e runs and under vitest. */
let appRefresher: LimitsRefresher | null = null
/** The app's refreshers of the accounts other than the first; null as appRefresher is. */
let appAccountRefreshers: AccountRefreshers | null = null
/** The account of a Project for a Vendor (appProjectAccountOf), set with the refreshers. */
let appAccountOf: ((projectId: string, vendor: string) => string) | null = null

/**
 * The app's refresher's refreshIfOlder: one usage ask when a window is older than `maxAgeMs`, of the account of
 * `projectId` for the Vendor (worfy-accounts ticket 07), or of `named`, the one a Session runs under; of the first
 * account when neither is given. Resolves at once while no refresher runs (the fake agent, vitest, before the start).
 */
export function refreshAppUsage(maxAgeMs: number, vendor?: string, projectId?: string, named?: string): Promise<void> {
  const account = named ?? (projectId === undefined || appAccountOf === null ? null : appAccountOf(projectId, vendor ?? CLAUDE_VENDOR))
  if (account !== null && appAccountRefreshers !== null && !VENDOR_IDS.some((each) => firstVendorAccountId(each) === account)) return appAccountRefreshers.refreshIfOlder(account, maxAgeMs, vendor)
  return appRefresher === null ? Promise.resolve() : appRefresher.refreshIfOlder(maxAgeMs, vendor)
}

/**
 * Starts the app's refresher over appLimits(), for Claude and Codex; answers the function that stops it
 * (for `will-quit`). Under vitest nothing starts. With WORFY_AGENT=fake (e2e runs) Claude Code is never
 * asked, and Codex is polled only when it is the fake too (WORFY_CODEX=fake, which the e2e runs set):
 * the fake app-server answers from its script, and the Limits panel shows the Codex section from that
 * poll (worfy-multi-vendor ticket 26, test/e2e/limits-vendors.spec.ts). The poll starts nothing while
 * the launch's CODEX_HOME does not exist, as in every other e2e run. refreshAppUsage() keeps resolving
 * at once there: it is Claude's ask.
 */
export async function installLimitsRefresh(env: NodeJS.ProcessEnv = process.env): Promise<() => void> {
  const fakeAgent = env.WORFY_AGENT === 'fake'
  if (env.VITEST || (fakeAgent && env.WORFY_CODEX !== 'fake')) return () => undefined
  const [{ appAccountLimits }, { claudeUsageReader }, { CODEX_VENDOR, codexAccountPoll, codexLimits }, { appAccountsInUse, appProjectAccountOf }] = await Promise.all([
    import('./limits'),
    import('../vendors/claude/limits'),
    import('../vendors/codex/limits'),
    import('./project-limits'),
  ])
  const limits = appAccountLimits()
  const codex: VendorLimitsPoll = { vendor: CODEX_VENDOR, poll: (signal) => codexLimits.poll(signal) }
  const refresher = new LimitsRefresher({ limits: limits.of(null), ...(fakeAgent ? {} : { read: await claudeUsageReader() }), vendors: [codex] })
  refresher.start()
  // The accounts other than the first that the Projects use, each asked in its own folder (worfy-accounts ticket 07).
  const accounts = new AccountRefreshers({
    inUse: appAccountsInUse,
    limits: (account) => limits.of(account),
    ...(fakeAgent ? {} : { reader: (folder: string) => claudeUsageReader(folder) }),
    poll: (vendor, folder) => (vendor === CODEX_VENDOR ? { vendor, poll: (signal) => codexAccountPoll(folder, signal) } : null),
  })
  accounts.start()
  if (!fakeAgent) {
    appRefresher = refresher
    appAccountRefreshers = accounts
    appAccountOf = appProjectAccountOf as (projectId: string, vendor: string) => string
  }
  return () => {
    refresher.stop()
    accounts.stop()
    if (appRefresher === refresher) appRefresher = null
    if (appAccountRefreshers === accounts) {
      appAccountRefreshers = null
      appAccountOf = null
    }
  }
}
