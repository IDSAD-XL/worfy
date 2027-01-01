// Every live Session of the app (session.ts): starts them, finds them by id, and passes their
// events and a person's actions on to observers. When worfy quits (src/main/quit-grace.ts, worfy-continuity
// ticket 04) it holds every Session (depart) and then interrupts their turns and closes them, waiting for their
// processes to exit (haltAll, ADR-0064).
import { isMainOnlyEvent } from '../../../shared/agent/events'
import type { ModelOption, SessionSettings } from '../../../shared/agent/settings'
import { sameSessionAccount, type SessionAccount } from '../../../shared/vendors/account'
import type { VendorId } from '../../../shared/vendors/vendor'
import type { UserEffortReader, UserModelReader } from '../../claude-home/user-model'
import { claudeSessions, type UserDefaults } from '../../vendors/claude/session'
import type { SessionPart } from '../../vendors/session'
import { Session, STATIC_CLAUDE_PARTS, type SessionVendorParts } from '../session'
import type { SessionLaunch } from '../session-settings'
import { SessionMasker, type SessionMasking } from './masking'
import type { QuietWatch } from './quiet-signs'
import type { EventSink, InputListener, QueryFactory, SessionApprovesAll, SessionBeforeYes, SessionHabits, SessionInfo } from './types'

/**
 * The session part of each Vendor's driver, asked for when a Session of that Vendor starts: the app's
 * is vendorDriver(id).session (app-registry.ts). Throws for a Vendor the registry runs no Sessions of.
 */
export interface VendorSessions {
  sessionsOf(vendor: VendorId): SessionPart
  /**
   * The capabilities and the slash menu of each Vendor's driver (worfy-multi-vendor ticket 25): the
   * app's is vendorDriver(id). Absent: Claude Code's capabilities as such, and the rows each handle lists.
   */
  partsOf?(vendor: VendorId): SessionVendorParts
}

/** The model picker's rows of a Vendor and its effort levels, lowest first. */
export interface VendorOffer {
  models: ModelOption[]
  efforts: string[]
}

/** Every live Session of the app, by id; a Session is also found by its temporary id. */
export class SessionRegistry {
  private readonly sessions = new Map<string, Session>()
  /** The closed Sessions a process of which may still live (leavingNow); what start() waits for (ADR-0064). */
  private readonly closed = new Set<Session>()
  private readonly observers = new Set<EventSink>()
  private readonly inputObservers = new Set<InputListener>()
  /** Set by depart(): every Session, also one started later, sends nothing more (Session.hold). */
  private departing = false
  /** What every Session waits for before its agent gets a "yes" (holdYes); null: nothing. */
  private beforeYes: SessionBeforeYes | null = null
  /** What starts the agent of each Session, by its Vendor. */
  private readonly starters: VendorSessions
  /** The Vendor of each Session started here (modelsOf). */
  private readonly vendors = new WeakMap<Session, VendorId>()
  /** What the live Sessions of each Vendor and account named when offerOf last asked. */
  private offers: readonly { vendor: VendorId; account: SessionAccount | null; offer: VendorOffer }[] = []

  /**
   * `sessions` starts the agent of each Session: the app's gives each Vendor its driver's session
   * part (VendorSessions, app-registry.ts). A single SessionPart or QueryFactory starts Claude Code
   * only, and a Session of another Vendor is refused: a QueryFactory is Claude Code's, started
   * through the Claude driver, as the tests of the Session start the fake agent; `userModel` and
   * `userEffort` then read the user's own model and effort (user-model.ts), and tests give them
   * fixed answers. `quiet`: how every Session watches its turns for quiet (worfy-stuck-agents ticket 03);
   * the app's own watch when absent, a test's threshold, clock and signs otherwise.
   */
  constructor(
    sessions: VendorSessions | SessionPart | QueryFactory,
    userModel?: UserModelReader,
    userEffort?: UserEffortReader,
    private readonly quiet: Partial<QuietWatch> = {},
    /** The folder of the Sessions' guard files (guard-log.ts, worfy-harness-guarantees ticket 10); null: none. */
    readonly guardLogFolder: string | null = null,
    /** What every Session masks its messages with (masking.ts, worfy-prompt-privacy ticket 03); null: no Masking. */
    readonly masking: SessionMasking | null = null,
    /** The owner's Habits every Session gives its agent beside each prompt (worfy-habits ticket 03); null: none. */
    readonly habits: SessionHabits | null = null,
    /** Whether Auto-approval of a Session's Project is All, asked at each permission request (worfy-polish ticket 497); null: never. */
    readonly approvesAll: SessionApprovesAll | null = null,
  ) {
    if (typeof sessions !== 'function' && 'sessionsOf' in sessions) {
      this.starters = sessions
      return
    }
    const user: Partial<UserDefaults> = { ...(userModel === undefined ? {} : { model: userModel }), ...(userEffort === undefined ? {} : { effort: userEffort }) }
    const claude = typeof sessions === 'function' ? claudeSessions(sessions, user) : sessions
    this.starters = {
      sessionsOf: (vendor) => {
        if (vendor !== 'claude') throw new Error(`This registry runs no Sessions of ${vendor}`)
        return claude
      },
    }
  }

  /**
   * Gets every action a person takes on a live Session through the UI (src/main/ipc/agent.ts):
   * Autopilot (worfy-daily ticket 04) journals those on the Session of its run. Answers the
   * unsubscribe.
   */
  observeInput(listener: InputListener): () => void {
    this.inputObservers.add(listener)
    return () => this.inputObservers.delete(listener)
  }

  /**
   * A person acts on the Session `sessionId` through the UI; told before the action runs, whether
   * the Session then takes it or refuses it. An id that is not live is ignored.
   */
  noteInput(sessionId: string, what: string): void {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return
    for (const listener of this.inputObservers) {
      try {
        listener(session, what)
      } catch (error) {
        console.warn('[agent] an input observer failed', error)
      }
    }
  }

  /** Gets every event of every Session, besides the Session's own sink (notifications, src/main/notify.ts); answers the unsubscribe. */
  observe(listener: EventSink): () => void {
    this.observers.add(listener)
    return () => this.observers.delete(listener)
  }

  /**
   * Starts a Session whose events go to `sink` (the window that asked for it), main-only ones
   * (isMainOnlyEvent) left out: those go to the observers alone. Resuming a Vendor
   * session that a live Session already runs is refused: two processes of the agent would write
   * one transcript, and both Sessions would send events under one id. `launch` is attended unless
   * Autopilot starts the Session unattended (session-settings.ts). With `after`, the Session is live
   * at once but starts its agent's process only once `after` settles (Session.start). Without it a resume waits for the
   * process of a Session closed a moment ago that ran the same Vendor session, whoever closed it (worfy-polish ticket
   * 539). `vendor` names
   * whose agent runs the Session: Claude Code unless said;
   * a Vendor the registry runs no Sessions of throws, and nothing starts.
   */
  start(cwd: string, resume: string | undefined, sink: EventSink, settings?: SessionSettings, launch?: SessionLaunch, after?: Promise<void>, vendor: VendorId = 'claude'): Session {
    if (resume !== undefined && this.find(resume) !== undefined) {
      throw new Error(`Session ${resume} is already live`)
    }
    const starter = this.starters.sessionsOf(vendor)
    const masker = this.masking === null ? null : new SessionMasker(this.masking, vendor, cwd, resume, launch?.node)
    const session = new Session(
      cwd,
      starter,
      (sessionId, event) => {
        for (const observer of this.observers) {
          try {
            observer(sessionId, event)
          } catch (error) {
            console.warn('[agent] an event observer failed', error)
          }
        }
        try {
          // Events for the main process only (task_activity) reach the observers, not the windows.
          if (!isMainOnlyEvent(event)) sink(sessionId, event)
        } finally {
          // A sink that throws (a window already gone) must not keep a closed Session listed.
          if (event.type === 'state' && event.state === 'closed') this.forget(session)
        }
      },
      (_from, to) => this.sessions.set(to, session),
      resume,
      settings,
      launch,
      this.starters.partsOf?.(vendor) ?? STATIC_CLAUDE_PARTS,
      this.quiet,
      this.guardLogFolder,
      masker,
      this.habits,
      vendor,
      this.approvesAll,
      (toolUseId, over) => this.beforeYes?.(toolUseId, over) ?? null,
    )
    this.sessions.set(session.id, session)
    this.vendors.set(session, vendor)
    if (this.departing) session.hold()
    masker?.started(session.sdkId ?? session.id)
    session.start(after ?? this.oldExit(resume))
    return session
  }

  /** The closed Sessions whose process still lives; the others are forgotten. */
  private leavingNow(): Session[] {
    for (const session of this.closed) if (!session.leaving) this.closed.delete(session)
    return [...this.closed]
  }

  /** The end of the processes of the closed Sessions that ran the Vendor session `id`; undefined when none lives. */
  private oldExit(id: string | undefined): Promise<void> | undefined {
    const before = id === undefined ? [] : this.leavingNow().filter((session) => session.id === id || session.sdkId === id)
    return before.length === 0 ? undefined : Promise.all(before.map((session) => session.exited())).then(() => undefined)
  }

  /** The pids of worfy's own processes that are on their way out: their Sessions are closed. */
  leavingPids(): number[] {
    return this.leavingNow().flatMap((session) => session.pids())
  }

  /** The live Session under `id`, or the one that runs the Vendor session `id`. */
  find(id: string): Session | undefined {
    return this.live().find((live) => live.id === id || live.sdkId === id)
  }

  get(sessionId: string): Session {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error(`No live Session ${sessionId}`)
    return session
  }

  /** The Vendor whose agent runs `session`, closed or not; undefined for a Session of another registry. */
  vendorOf(session: Session): VendorId | undefined {
    return this.vendors.get(session)
  }

  list(): SessionInfo[] {
    return this.live().map((session) => session.info())
  }

  /**
   * The ids of every model a live Session of `vendor` can run now, those its picker hides too (Session.runnableModels;
   * worfy-polish 218: a scheduled run checks its model). Empty while no Session of that Vendor lists any — a Vendor
   * lists its models only to a running process of it — and for a Vendor that gives no such list.
   */
  async modelsOf(vendor: VendorId): Promise<string[]> {
    for (const session of this.live()) {
      if (this.vendors.get(session) !== vendor) continue
      const models = await session.runnableModels().catch((error: unknown) => {
        console.warn(`[agent] the models of ${vendor} could not be read from ${session.id}`, error)
        return []
      })
      if (models.length > 0) return models
    }
    return []
  }

  /**
   * What a new Session of `vendor` under `account` can run on (worfy-mobile ticket 20): the picker's rows and the effort
   * levels a live Session of that account names, `live` then, or named when this was last asked. Without either no row, and the levels
   * the Vendor has as such. Starts no process, and waits for none that starts.
   */
  async offerOf(vendor: VendorId, account: SessionAccount | null): Promise<VendorOffer & { live: boolean }> {
    const same = (one: SessionAccount | null): boolean => account === null || sameSessionAccount(one, account, vendor)
    for (const session of this.live()) {
      if (this.vendors.get(session) !== vendor || session.state === 'starting' || session.state === 'closed' || !same(session.account)) continue
      try {
        const [listed, { effortLevels }] = await Promise.all([session.listedModels(), session.capabilities()])
        if (listed.length === 0) continue
        // The level one Session runs at says nothing of a new one.
        const models = listed.map(({ value, displayName, efforts }) => ({ value, displayName, efforts }))
        const offer = { models, efforts: [...effortLevels] }
        this.offers = [...this.offers.filter((one) => one.vendor !== vendor || !same(one.account)), { vendor, account: session.account, offer }]
        return { ...offer, live: true }
      } catch (error) {
        console.warn(`[agent] the models of ${vendor} could not be read from ${session.id}`, error)
      }
    }
    const known = this.offers.find((one) => one.vendor === vendor && same(one.account))
    if (known !== undefined) return { ...known.offer, live: false }
    const { effortLevels } = await (this.starters.partsOf?.(vendor) ?? STATIC_CLAUDE_PARTS).capabilities()
    return { models: [], efforts: [...effortLevels], live: false }
  }

  /** Auto-approval of a Project was turned to All: each live Session answers the permission cards it covers (Session.approveOpen). */
  approveOpen(): void {
    for (const session of this.live()) session.approveOpen()
  }

  closeAll(): void {
    for (const session of this.live()) session.close()
  }

  /**
   * worfy quits (step 1 of quit-grace.ts): no Session sends anything more — a message sent waits in its queue,
   * and the end of a turn sends nothing from it — while the turns under way run on. Queues stay as they are.
   */
  depart(): void {
    this.departing = true
    for (const session of this.live()) session.hold()
  }

  /** From now on every Session, also one that runs, asks `before` before its agent gets a person's "yes" (worfy-polish ticket 504). */
  holdYes(before: SessionBeforeYes): void {
    this.beforeYes = before
  }

  /**
   * worfy quits and waits for no call any more (step 3 of quit-grace.ts): a "yes" given from now on starts nothing, as the
   * agent is stopped a moment later, in the middle of the command. Nor does one its agent has not got yet.
   */
  refuseYes(): void {
    this.beforeYes = () => Promise.resolve('cancel')
    for (const session of this.live()) session.dropYes()
  }

  /** Whether worfy quits (depart() was called): a Session closed now is closed by the quit (the attention core). */
  isDeparting(): boolean {
    return this.departing
  }

  /**
   * worfy quits (step 3 of quit-grace.ts): every Session's turn is interrupted (Session.halt, `haltTurnMs` at most),
   * then every Session is closed and its processes waited for — EXIT_WAIT_MS, then SIGKILL and KILL_EXIT_MS more
   * (Session.exited, ADR-0064). Settles once they have exited, or were given up on; never rejects.
   */
  async haltAll(haltTurnMs?: number): Promise<void> {
    const sessions = this.live()
    await Promise.all(
      sessions.map(async (session) => {
        try {
          await session.halt(haltTurnMs)
        } catch (error) {
          console.warn(`[agent] could not halt ${session.id} on quit`, error)
        }
      }),
    )
    for (const session of sessions) session.close()
    await Promise.all(sessions.map((session) => session.exited()))
  }

  private live(): Session[] {
    return [...new Set(this.sessions.values())]
  }

  private forget(session: Session): void {
    this.closed.add(session)
    this.leavingNow()
    for (const [id, value] of this.sessions) if (value === session) this.sessions.delete(id)
  }
}
