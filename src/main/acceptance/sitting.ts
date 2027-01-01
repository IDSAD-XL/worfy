// The Sitting (worfy-guided-acceptance ticket 03): the checks worfy opens one after another, the owner's answers to them, and
// the way of the answers to the Orchestrators. main keeps one Sitting for every window of this Machine; each Project has its
// part of it in a file of its own (./sitting-store.ts), so a restart of worfy loses nothing.
//
// - An answer is written before it is known here: a file that cannot be written refuses it, and the window stays on the check.
//   It names the version it saw, so a window that lags behind changes nothing. An answer is on the item with its text
//   (rowOf of src/shared/acceptance/sitting.ts), not on the number.
// - Nothing takes a `yes` or `wrong` away but the person: a place that does not open any more leaves its reason beside it.
// - Nothing goes before `send`. Then every `yes` and `wrong` of a Project goes to its Orchestrator as "Record owner check" in one
//   message (ActionLauncher.ownerChecks, ticket 05). Those that went are written out of the file, their words with them; one
//   that was refused stays with the reason and holds back no other. `skip`, `broken` and what was not answered send nothing:
//   the check waits in the list. A Yes on the Epic as a whole goes last, and only once no other check of the Epic waits or
//   is refused on the way (openOthers, PlacedOwnerCheck.after).
// - Autopilot runs in a Project: its answers are held, and go by themselves once the Run has ended. Until then each can be
//   taken back. Whether a Run a restart cut off goes on is known only after the start of the app (`release`).
// - Exactly once: `sendingAt` of every answer of the message is written before it goes. worfy that ended in between looks at
//   its next start for the Sent mark of each (./sent-store.ts); without one it says so and sends nothing by itself.
// - A Project that leaves the list takes its answers with it, and its file is deleted. The file of one that comes, or comes
//   back, is read before anything is written for it. A file the disk does not let be read closes its own Project only.
// The words of the owner stand in no log and in no error text.
import { randomUUID } from 'node:crypto'
import { OWNER_CHECK_AUTOPILOT_HINT } from '../../shared/actions/render-template'
import { isEpicLine } from '../../shared/acceptance/epic-line'
import { CHECK_CHANGED, CHECK_DECIDED, SITTING_MAX, checkKeyOf, isDecided, isWholeEpic, itemRows, openOthers, openOthersText, placeGone, refText, rowCheckKey, rowOf, rowsWith, sameCheck, shownText, toPrepare, twinsOf, whyNoRow, type CheckKey } from '../../shared/acceptance/sitting'
import type { AcceptanceItemRow, AcceptanceState, SittingState } from '../../shared/ipc/acceptance'
import type { InvokeInput } from '../../shared/ipc/channels'
import { OWNER_CHECK_COPIES, OWNER_CHECK_SHA, type OwnerCheckCopy, type OwnerCheckPlatform } from '../../shared/projects/action-templates'
import type { ActionLauncher, PlacedOwnerCheck } from '../actions/launch'
import type { AcceptancePictures } from './pictures'
import type { AcceptanceProject, AcceptanceService } from './service'
import { itemTextHash } from './sent-store'
import { readSitting, writeSitting, type KeptCheck, type SittingFile } from './sitting-store'

/** How often held answers, and a file that could not be written or deleted, are tried again. */
export const RETRY_MS = 60_000

const OLDER_VERSION = 'The answers changed in another window: look again'
const ASKED_ALREADY = 'The Orchestrator was asked about this already'
const ON_ITS_WAY = 'The answers are on their way to the Orchestrator: wait a moment'
const MAY_HAVE_GONE = "worfy stopped while this answer was on its way: look in the Orchestrator's chat before you send it again"

/** What the agent has to read as it is, Masking or not: a masked name or hash would match nothing. */
export interface NamedInMessage {
  epics: readonly string[]
  /** The hashes of items (itemTextHash). */
  hashes?: readonly string[]
}

export interface SittingSources {
  acceptance: Pick<AcceptanceService, 'get' | 'placeFailed'>
  /** Every Project of the Machine, in the order of its list. */
  projects: () => readonly AcceptanceProject[]
  /** Calls the listener whenever the Project list changed; returns the unsubscribe. */
  onProjectsChange?: (listener: () => void) => () => void
  /** The data folder of a Project, also of one that has left the list. */
  dataDir: (projectId: string) => string
  /** The pictures of the Check copy that go with "Something is wrong" (./pictures.ts); without it none is kept. */
  pictures?: Pick<AcceptancePictures, 'keep' | 'drop' | 'path' | 'forget'>
  launcher: () => Promise<Pick<ActionLauncher, 'ownerChecks'>>
  /** Whether Autopilot has a Run in the Project, or one a restart cut off is about to go on. */
  autopilotRuns: (projectId: string) => boolean
  /** Opens the Project's Orchestrator, which may take a while, and answers how to send it a message that names `keep`. */
  orchestrator: (projectId: string, keep: NamedInMessage) => Promise<(text: string) => void>
  /** This Machine's platform, as an `owner-check` line names it. */
  platform: OwnerCheckPlatform
  /** What this worfy is, as an `owner-check` line names it: a check of its screens was made in this copy. */
  runs?: () => OwnerCheckCopy
  now?: () => number
}

type SittingAnswer = InvokeInput<'acceptance.sitting.answer'>
export interface SittingSent {
  state: SittingState
  sent: number
  held: number
  refused: number
}

interface Kept extends KeptCheck {
  projectId: string
}
interface Parts {
  checks: Kept[]
  held: Kept[]
}
/** What came of an answer on its way: it went, a Run began meanwhile, or it was refused. */
type End = 'sent' | 'held' | { problem: string }
type Went = Pick<SittingSent, 'sent' | 'held'>
type Asked = NonNullable<SittingState['asked']>[number]

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const byOrder = (a: Kept, b: Kept): number => a.order - b.order
const goes = ({ answer }: Kept): boolean => answer === 'yes' || answer === 'wrong'
const without = (kept: readonly Kept[], { id }: Kept): Kept[] => kept.filter((each) => each.id !== id)
/** The line that the owner accepted the Epic after the rest: an answer taken back and changed stands behind it. */
const lineLast = (kept: readonly Kept[]): Kept[] => [...kept.filter(({ text }) => !isEpicLine(text)), ...kept.filter(({ text }) => isEpicLine(text))]

export class SittingService {
  private parts: Parts = { checks: [], held: [] }
  private sitting: Pick<SittingFile, 'sitting' | 'startedAt'> | null = null
  private version = 0
  private sending = false
  private released = false
  private loading: Promise<void> | null = null
  private flushing: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly stopProjects: (() => void) | null
  /** Every Project seen in the list; one that is there no more leaves the Sitting (leave). */
  private readonly known: Set<string>
  /** The Projects whose file has been read: only for them is anything written. */
  private readonly read = new Set<string>()
  /** Why the file of a Project could not be read; tried again at the next question. */
  private readonly unread = new Map<string, string>()
  /** The Projects that left the list with a file that could not be deleted yet. */
  private readonly leftovers = new Set<string>()
  /** What the file of each Project holds, as text; a Project without one has no entry. */
  private readonly written = new Map<string, string>()
  /** The Projects whose file could not be written: it still holds an answer that has gone. */
  private readonly behind = new Set<string>()
  /** The recipes the Orchestrator was already asked to mend, each with the text of its item and the fault it was asked about. */
  private readonly asked = new Set<string>()
  /** The checks an Orchestrator was asked to prepare since worfy started. */
  private prepare: readonly Asked[] = []

  constructor(
    private readonly sources: SittingSources,
    private readonly onChange: (state: SittingState) => void = () => {},
  ) {
    this.known = new Set(sources.projects().map(({ id }) => id))
    // After every other listener: the Acceptance service follows a Project that came before its file is read here. Twice: a
    // reading under way may have looked at the list before the change.
    const look = (): void => queueMicrotask(() => void this.load().then(() => this.load()).catch((error: unknown) => console.warn('[acceptance] the answers kept could not be read', messageOf(error))))
    this.stopProjects = sources.onProjectsChange?.(look) ?? null
  }

  async get(): Promise<SittingState> {
    await this.load()
    return this.state()
  }

  async start(): Promise<SittingState> {
    await this.load()
    const queue = await this.sources.acceptance.get()
    if (this.parts.checks.length > 0) return this.state()
    const ids = this.sources.projects().map(({ id }) => id)
    const all = itemRows(queue)
    const held = new Set(this.parts.held.map((each) => rowOf(all, each)))
    const rows = rowsWith(queue, 'ready', ids)
      .filter((row) => this.read.has(row.ticket.projectId) && !held.has(row))
      .slice(0, SITTING_MAX)
    if (rows.length === 0) throw new Error('No check is ready now')
    const before = this.sitting
    this.sitting = { sitting: randomUUID(), startedAt: new Date(this.now()).toISOString() }
    try {
      this.keep({
        ...this.parts,
        checks: rows.map((row, order) => ({ ...rowCheckKey(row), id: randomUUID(), order, text: row.item.text, twins: twinsOf(all, { ...rowCheckKey(row), text: row.item.text }), commit: null, shown: '', answer: null, words: '', step: null, problem: null, sendingAt: null })),
      })
    } catch (error) {
      this.sitting = before
      throw error
    }
    return this.state()
  }

  /**
   * `png`: the picture of the Check copy that goes with a `wrong`; null: it goes without one, and the picture before is deleted.
   * Absent, as from the channel, which takes none: only the words change, and the picture stays with them.
   */
  async answer({ id, version, answer }: SittingAnswer, png?: Buffer | null): Promise<SittingState> {
    await this.load()
    const rows = itemRows(await this.sources.acceptance.get())
    if (this.sending) throw new Error(ON_ITS_WAY)
    const check = this.parts.checks.find((each) => each.id === id)
    if (version !== this.version || check === undefined) throw new Error(OLDER_VERSION)
    const none = { ...check, commit: null, shown: '', words: '', step: null, picture: undefined, copy: undefined, problem: null, sendingAt: null }
    let next: Kept = { ...none, answer: 'skip' }
    if (answer.kind === 'broken') {
      const row = rowOf(rows, seenAs(check, answer.itemText))
      // Before the answer: a window that hears of the answer knows then that the recipe is broken, and does not open it again.
      if (row !== undefined) this.sources.acceptance.placeFailed(check.projectId, rowCheckKey(row), answer.step, answer.error)
      next = goes(check) ? { ...check, problem: placeGone(answer.error) } : { ...none, answer: 'broken', problem: answer.error }
    } else if (answer.kind !== 'skip') next = judged(check, none, answer, rows, this.sources.runs?.() ?? 'dev')
    const { pictures } = this.sources
    const { projectId } = check
    if (answer.kind === 'wrong') {
      // The words changed later in the Acceptance view are still about what the picture shows, as long as the item is the same one.
      const kept = next.text === check.text ? check.picture : undefined
      const picture = png === undefined ? kept : png === null ? undefined : pictures?.keep(projectId, next, png)
      next = { ...next, picture }
    }
    try {
      this.keep({ ...this.parts, checks: this.parts.checks.map((each) => (each === check ? next : each)) })
    } catch (error) {
      if (next.picture !== undefined && next.picture !== check.picture) pictures?.drop(projectId, next.picture)
      throw error
    }
    if (check.picture !== undefined && check.picture !== next.picture) pictures?.drop(projectId, check.picture)
    return this.state()
  }

  async send(version: number): Promise<SittingSent> {
    await this.load()
    if (this.sending) throw new Error(ON_ITS_WAY)
    if (version !== this.version) throw new Error(OLDER_VERSION)
    const going = this.parts.checks.filter(goes).map((each) => ({ ...each, problem: null }))
    const held = going.filter(({ projectId }) => this.busy(projectId))
    const now = going.filter((each) => !held.includes(each))
    // The skipped, the broken and the rest leave the Sitting here: their checks wait in the list.
    this.keep({ checks: now, held: [...this.parts.held, ...held] })
    let went: Went = { sent: 0, held: 0 }
    if (now.length > 0) {
      this.sending = true
      this.tellWindows()
      try {
        went = await this.deliverAll('checks', now)
      } finally {
        this.sending = false
        this.tellWindows()
      }
    }
    return { state: this.state(), sent: went.sent, held: held.length + went.held, refused: now.length - went.sent - went.held }
  }

  async takeBack(id: string): Promise<SittingState> {
    await this.load()
    if (this.sending) throw new Error(ON_ITS_WAY)
    const check = this.parts.held.find((each) => each.id === id)
    if (check === undefined) throw new Error('This answer has gone already')
    if (check.sendingAt !== null) throw new Error(ON_ITS_WAY)
    this.keep({ checks: [...this.parts.checks, this.back(check, null)], held: without(this.parts.held, check) })
    return this.state()
  }

  /** The start of the app knows which Runs go on: the held answers of every other Project may go. */
  async release(): Promise<void> {
    this.released = true
    await this.flush()
  }

  /** Sends the held answers of every Project where no Run is left. One at a time; a call meanwhile joins it. */
  flush(): Promise<void> {
    this.flushing ??= this.flushHeld()
      .catch((error: unknown) => console.warn('[acceptance] the held answers could not be sent now; tried again later', messageOf(error)))
      .finally(() => {
        this.flushing = null
        this.later()
      })
    return this.flushing
  }

  /** "Ask the agent to fix it": tells the Project's Orchestrator which recipe did not open, and why. */
  async askToFix(key: CheckKey): Promise<void> {
    const row = itemRows(await this.sources.acceptance.get()).find((each) => sameCheck(rowCheckKey(each), key))
    if (row?.recipe?.state !== 'broken') throw new Error('This check has no fault to mend any more')
    const { file, step, error } = row.recipe
    const once = `${checkKeyOf(key)}\n${itemTextHash(row.item.text)}\n${step}\n${error}`
    this.noRun(key.projectId)
    if (this.asked.has(once)) throw new Error(ASKED_ALREADY)
    this.asked.add(once)
    try {
      await this.tell(key.projectId, { epics: [key.epic] }, fixText(key, row, { file, step, error }))
    } catch (failure) {
      this.asked.delete(once)
      throw failure
    }
  }

  /** "Prepare older checks": asks the Project's Orchestrator to write the Check recipes of `items`, all or none, in one message. */
  async askToPrepare({ projectId, items }: InvokeInput<'acceptance.askToPrepare'>): Promise<void> {
    await this.load()
    const queue = await this.sources.acceptance.get()
    const waiting = toPrepare(queue).map(({ row }) => row)
    const rows = new Set(items.flatMap(({ itemText, ...key }) => waiting.filter((row) => sameCheck(rowCheckKey(row), { projectId, ...key }) && row.item.text === itemText)))
    if (rows.size !== items.length) throw new Error('These checks changed: look at the list again')
    this.noRun(projectId)
    const all = itemRows(queue)
    if (this.prepare.some((each) => rows.has(rowOf(all, each)!))) throw new Error(ASKED_ALREADY)
    const at = new Date(this.now()).toISOString()
    const chosen: Asked[] = [...rows].map((row) => ({ ...rowCheckKey(row), text: row.item.text, twins: twinsOf(all, { ...rowCheckKey(row), text: row.item.text }), at }))
    // Before the first await: of two windows that ask together one does.
    this.prepare = [...this.prepare, ...chosen]
    try {
      const named = chosen.map((each) => ({ ...each, hash: itemTextHash(each.text) }))
      await this.tell(projectId, { epics: [...new Set(named.map(({ epic }) => epic))], hashes: named.map(({ hash }) => hash) }, prepareText(named))
    } catch (failure) {
      this.prepare = this.prepare.filter((each) => !chosen.includes(each))
      throw failure
    } finally {
      this.tellWindows()
    }
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.stopProjects?.()
  }

  private now(): number {
    return this.sources.now?.() ?? Date.now()
  }

  private busy(projectId: string): boolean {
    return !this.released || this.sources.autopilotRuns(projectId)
  }

  private noRun(projectId: string): void {
    if (this.busy(projectId)) throw new Error(OWNER_CHECK_AUTOPILOT_HINT)
  }

  /** Sends the Project's Orchestrator a message that is no decision of the owner. */
  private async tell(projectId: string, keep: NamedInMessage, text: string): Promise<void> {
    const send = await this.sources.orchestrator(projectId, keep)
    // A Run may have begun while the Orchestrator opened: the message would be one of the Run's.
    this.noRun(projectId)
    send(text)
  }

  private state(): SittingState {
    const names = new Map(this.sources.projects().map(({ id, name }) => [id, name]))
    // A Project that left the list takes its checks with it.
    const shown = (kept: readonly Kept[]): SittingState['checks'] =>
      kept.flatMap(({ projectId, id, epic, num, item, text, twins, answer, words, step, picture, shown: saw, commit, problem }) =>
        names.has(projectId) ? [{ id, projectId, projectName: names.get(projectId)!, epic, num, item, text, twins, answer, words, step, ...(picture === undefined ? {} : { picture }), shown: saw, commit, problem }] : [],
      )
    const unread = [...this.unread].flatMap(([projectId, reason]) => (names.has(projectId) ? [{ projectId, projectName: names.get(projectId)!, reason }] : []))
    const asked = this.prepare.filter(({ projectId }) => names.has(projectId))
    return { version: this.version, checks: shown(this.parts.checks), held: shown(this.parts.held), sending: this.sending, unread, ...(asked.length === 0 ? {} : { asked }) }
  }

  private tellWindows(): void {
    this.onChange(this.state())
  }

  /** Brings the Sitting to the Project list as it is now; every call begins with it. */
  private load(): Promise<void> {
    this.loading ??= this.followList().finally(() => {
      this.loading = null
    })
    return this.loading
  }

  private listed(): string[] {
    return this.sources.projects().map(({ id }) => id)
  }

  /** Lets the Projects that left the list go, and reads the files of those not read yet: the newest Sitting among them, and the answers an older one left behind. */
  private async followList(): Promise<void> {
    const listed = this.listed()
    const gone = [...this.known].filter((id) => !listed.includes(id))
    for (const id of listed) this.known.add(id)
    if (gone.length > 0) this.leave(gone)
    const files: { id: string; file: SittingFile }[] = []
    let refused = false
    for (const id of listed.filter((each) => !this.read.has(each))) {
      try {
        const file = readSitting(this.sources.dataDir(id))
        if (this.unread.delete(id)) refused = true
        if (file === undefined) this.read.add(id)
        else files.push({ id, file })
      } catch (error) {
        // The code alone: the message of the disk names the folder.
        const reason = (error as NodeJS.ErrnoException).code ?? messageOf(error)
        if (this.unread.get(id) === reason) continue
        refused = true
        this.unread.set(id, reason)
      }
    }
    if (files.length === 0) {
      if (refused) this.tellWindows()
      return
    }
    const cut = files.some(({ file }) => [...file.checks, ...file.held].some(({ sendingAt }) => sendingAt !== null))
    const queue = cut ? await this.sources.acceptance.get() : null
    this.takeIn(files.filter(({ id }) => this.listed().includes(id)), queue)
  }

  /** Takes what the files hold into the Sitting; `queue`: what became of the answers that were on their way. */
  private takeIn(files: readonly { id: string; file: SittingFile }[], queue: AcceptanceState | null): void {
    const newest = this.sitting ?? files.map(({ file: { sitting, startedAt } }) => ({ sitting, startedAt })).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0]
    if (newest === undefined) return
    const own = (projectId: string, kept: readonly KeptCheck[]): Kept[] => kept.map((each) => ({ ...each, projectId }))
    const went = (each: Kept): boolean => queue !== null && each.sendingAt !== null && this.hasGone(queue, each)
    const unsure = (each: Kept): Kept => (each.sendingAt === null ? each : { ...each, problem: MAY_HAVE_GONE, sendingAt: null })
    const checks = files.flatMap(({ id, file }) => own(id, file.checks).filter((each) => file.sitting === newest.sitting || goes(each)))
    const held = files.flatMap(({ id, file }) => own(id, file.held))
    this.sitting = newest
    for (const { id, file } of files) {
      this.read.add(id)
      this.written.set(id, JSON.stringify(file))
    }
    this.forget({
      checks: [...this.parts.checks, ...[...checks, ...held.filter(({ sendingAt }) => sendingAt !== null)].filter((each) => !went(each)).map(unsure)].sort(byOrder),
      held: [...this.parts.held, ...held.filter(({ sendingAt }) => sendingAt === null)],
    })
  }

  /** The answers of Projects that left the list go, and their files with them: ProjectStore.remove leaves the data folder. */
  private leave(gone: readonly string[]): void {
    for (const id of gone) {
      this.known.delete(id)
      this.read.delete(id)
      this.unread.delete(id)
      this.written.delete(id)
      this.behind.delete(id)
      this.leftovers.add(id)
    }
    this.clearLeftovers()
    const stay = (kept: readonly Kept[]): Kept[] => kept.filter(({ projectId }) => !gone.includes(projectId))
    this.take({ checks: stay(this.parts.checks), held: stay(this.parts.held) }, true)
  }

  private clearLeftovers(): void {
    const listed = this.listed()
    for (const id of [...this.leftovers]) {
      // It is back: its file is read like that of any Project that came.
      if (!listed.includes(id)) {
        try {
          writeSitting(this.sources.dataDir(id), null)
          this.sources.pictures?.forget(id)
        } catch (error) {
          console.warn(`[acceptance] ${id}: the answers kept of a removed Project could not be deleted; tried again later`, messageOf(error))
          continue
        }
      }
      this.leftovers.delete(id)
    }
  }

  /** Whether an answer that was on its way when worfy ended has gone: its item has the mark of it, or waits for no one. */
  private hasGone(queue: AcceptanceState, check: Kept): boolean {
    if ((queue.unread ?? []).some(({ projectId }) => projectId === check.projectId)) return false
    const rows = itemRows(queue)
    const row = rowOf(rows, check)
    if (row === undefined) return check.answer === 'yes' && whyNoRow(rows, check) !== CHECK_CHANGED
    return row.sent !== null && row.sent.verdict === (check.answer === 'yes' ? 'pass' : 'fail') && Date.parse(row.sent.at) >= check.sendingAt!
  }

  /** Writes `next` and takes it; when a file cannot be written, the files written before it go back, and it throws. */
  private keep(next: Parts, grows = true): void {
    const before = this.parts
    const done: string[] = []
    try {
      for (const projectId of this.projectsOf(before, next)) if (this.write(projectId, next)) done.push(projectId)
    } catch (error) {
      for (const projectId of done) {
        try {
          this.write(projectId, before)
        } catch {
          // The next write of the Project mends its file.
        }
      }
      throw new Error(`Your answers could not be kept on this computer: ${messageOf(error)}`, { cause: error })
    }
    this.take(next, grows)
  }

  /** Takes `next` even when a file cannot be written now: what has gone is never sent again. The files are tried again later. */
  private forget(next: Parts, grows = true): void {
    for (const projectId of this.projectsOf(this.parts, next)) {
      try {
        this.write(projectId, next)
        this.behind.delete(projectId)
      } catch (error) {
        this.behind.add(projectId)
        console.warn(`[acceptance] ${projectId}: the answers kept could not be written; tried again later`, messageOf(error))
      }
    }
    this.take(next, grows)
  }

  private take(next: Parts, grows: boolean): void {
    this.parts = next
    if (next.checks.length === 0 && next.held.length === 0) this.sitting = null
    if (grows) this.version += 1
    this.later()
    this.tellWindows()
  }

  private projectsOf(...all: Parts[]): Set<string> {
    return new Set([...this.written.keys(), ...all.flatMap(({ checks, held }) => [...checks, ...held].map(({ projectId }) => projectId))])
  }

  /** Writes a Project's part of `next`; false when its file holds that already. */
  private write(projectId: string, next: Parts): boolean {
    // A Project that left the list: its file is deleted (leave), not written.
    if (!this.listed().includes(projectId)) return false
    // Without the Project's id, as the file is read: it lies in the Project's folder.
    const own = (kept: readonly Kept[]): KeptCheck[] =>
      kept.flatMap((each) => {
        const { projectId: of, ...check } = each
        return of === projectId ? [check] : []
      })
    const checks = own(next.checks)
    const held = own(next.held)
    const file: SittingFile | null = checks.length + held.length === 0 ? null : { version: 1, ...this.sitting!, checks, held }
    const text = file === null ? undefined : JSON.stringify(file)
    if (this.written.get(projectId) === text) return false
    writeSitting(this.sources.dataDir(projectId), file)
    if (text === undefined) this.written.delete(projectId)
    else this.written.set(projectId, text)
    return true
  }

  /** `check` as it stands in `checks` again, after everything there. */
  private back(check: Kept, problem: string | null, after = 0): Kept {
    return { ...check, problem, sendingAt: null, order: Math.max(-1, ...this.parts.checks.map(({ order }) => order)) + 1 + after }
  }

  /** What came of answers of `part`: they go out of it, are held, or stay in `checks` with the reason. How many went and are held. */
  private settle(part: keyof Parts, ends: ReadonlyMap<string, End>): Went {
    // Those whose Project left the list meanwhile stand here no more.
    const standing = this.parts[part].filter(({ id }) => ends.has(id))
    const held = standing.filter(({ id }) => ends.get(id) === 'held').map((each) => ({ ...each, problem: null, sendingAt: null }))
    const problemsOf = (kept: readonly Kept[]): [Kept, string][] =>
      kept.flatMap((each): [Kept, string][] => {
        const end = ends.get(each.id)
        return typeof end === 'object' ? [[each, end.problem]] : []
      })
    const rest = this.parts[part].filter(({ id }) => !ends.has(id))
    if (part === 'checks') {
      const stay = problemsOf(standing).map(([each, problem]) => ({ ...each, problem, sendingAt: null }))
      this.forget({ checks: [...rest, ...stay].sort(byOrder), held: [...this.parts.held, ...held] })
    } else {
      const stay = problemsOf(standing).map(([each, problem], at) => this.back(each, problem, at))
      this.forget({ checks: [...this.parts.checks, ...stay], held: [...rest, ...held] }, stay.length > 0)
    }
    return { sent: [...ends.values()].filter((end) => end === 'sent').length, held: held.length }
  }

  /** Sends the answers of `kept`, for each Project in one message of ten at most, the Epic as a whole after its other checks. */
  private async deliverAll(part: keyof Parts, kept: readonly Kept[]): Promise<Went> {
    const all: Went = { sent: 0, held: 0 }
    for (const projectId of new Set(kept.map((each) => each.projectId))) {
      const own = lineLast(kept.filter((each) => each.projectId === projectId))
      for (let at = 0; at < own.length; at += SITTING_MAX) {
        // A held answer waits on where it is.
        if (part === 'held' && this.busy(projectId)) break
        const { sent, held } = await this.deliver(part, projectId, own.slice(at, at + SITTING_MAX))
        all.sent += sent
        all.held += held
      }
    }
    return all
  }

  /** Sends answers of one Project to its Orchestrator at once. One that is refused holds back no other. */
  private async deliver(part: keyof Parts, projectId: string, kept: readonly Kept[]): Promise<Went> {
    const byHand = part === 'checks'
    const queue = await this.sources.acceptance.get()
    const launcher = await this.sources.launcher()
    const now = kept.flatMap(({ id }) => this.parts[part].filter((each) => each.id === id && each.sendingAt === null))
    if (now.length === 0) return { sent: 0, held: 0 }
    const allOf = (some: readonly Kept[], end: End): Went => this.settle(part, new Map(some.map(({ id }) => [id, end])))
    if (this.busy(projectId)) return allOf(now, 'held')
    const unread = (queue.unread ?? []).find((each) => each.projectId === projectId)
    // Not read now: a held answer waits for it, and one a person sends is refused with the reason.
    if (unread !== undefined) return byHand ? allOf(now, { problem: `The Tickets of ${unread.projectName} could not be read: ${unread.reason}` }) : { sent: 0, held: 0 }
    const rows = itemRows(queue)
    const going: { check: Kept; row: AcceptanceItemRow; decision: PlacedOwnerCheck }[] = []
    const stay = new Map<string, End>()
    for (const check of now) {
      const row = rowOf(rows, check)
      const whole = row !== undefined && check.answer === 'yes' && isWholeEpic(row)
      // The skill owner-check refuses this Pass too, but only in the Orchestrator's chat, where nobody looks for it.
      const open = whole ? openOthers(rows, row, going.filter((each) => each.check.answer === 'yes').map((each) => each.check)).length : 0
      if (row === undefined) stay.set(check.id, { problem: whyNoRow(rows, check) })
      else if (isDecided(row) || going.some((each) => each.row === row)) stay.set(check.id, { problem: CHECK_DECIDED })
      else if (open > 0) stay.set(check.id, { problem: openOthersText(open) })
      else going.push({ check, row, decision: { ...decisionOf(check, row, this.sources, queue.stableCommit ?? null), ...(whole ? { after: openOthers(rows, row).map(rowCheckKey) } : {}) } })
    }
    if (stay.size > 0) this.settle(part, stay)
    if (going.length === 0) return { sent: 0, held: 0 }
    const checks = going.map(({ check }) => check)
    const sendingAt = this.now()
    try {
      this.keep({ ...this.parts, [part]: this.parts[part].map((each) => (checks.includes(each) ? { ...each, sendingAt } : each)) }, false)
    } catch (error) {
      if (!byHand) throw error
      return allOf(checks, { problem: messageOf(error) })
    }
    const endOf = (reason: string): End => (reason === OWNER_CHECK_AUTOPILOT_HINT ? 'held' : { problem: reason })
    try {
      const { sent, refused } = await launcher.ownerChecks(projectId, going.map(({ decision }) => decision))
      const on = (decision: PlacedOwnerCheck) => (each: Pick<CheckKey, 'epic' | 'num' | 'item'>) => each.epic === decision.epic && each.num === decision.num && each.item === decision.item
      return this.settle(part, new Map(going.map(({ check, decision }) => [check.id, sent.some(on(decision)) ? 'sent' : endOf(refused.find(on(decision))?.reason ?? MAY_HAVE_GONE)])))
    } catch (error) {
      return allOf(checks, endOf(messageOf(error)))
    }
  }

  private async flushHeld(): Promise<void> {
    await this.load()
    this.clearLeftovers()
    if (this.behind.size > 0) this.forget(this.parts, false)
    await this.deliverAll('held', this.parts.held)
  }

  /** Looks again after a while, as long as something is held or a file is behind. */
  private later(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (this.parts.held.length === 0 && this.behind.size === 0 && this.leftovers.size === 0) return
    this.timer = setTimeout(() => void this.flush(), RETRY_MS)
    this.timer.unref?.()
  }
}

/** The item of `check` as a window saw it, with the text it had there: the twins of another text say nothing of this one. */
const seenAs = (check: Kept, text: string): Kept => (text === check.text ? check : { ...check, text, twins: undefined })

/** `check` with the Yes or the "Something is wrong" of a window; throws when it was not given on what the queue shows now. `runs`: what this worfy is. */
function judged(check: Kept, none: Kept, answer: Extract<SittingAnswer['answer'], { kind: 'yes' | 'wrong' }>, rows: readonly AcceptanceItemRow[], runs: OwnerCheckCopy): Kept {
  const said = answer.kind === 'wrong' ? { words: answer.words.trim(), step: answer.step } : {}
  // The place does not open any more, or the Tickets do not read: the words of an answer given before may still be changed.
  if (answer.shown === null) {
    if (!goes(check) || check.text !== answer.itemText) throw new Error(CHECK_CHANGED)
    return { ...none, answer: answer.kind, shown: check.shown, commit: check.commit, copy: check.copy, problem: check.problem, ...said }
  }
  const seen = seenAs(check, answer.itemText)
  const row = rowOf(rows, seen)
  if (row === undefined) throw new Error(whyNoRow(rows, seen))
  if (row.recipe?.state !== 'ready' || shownText(row.recipe) !== answer.shown) throw new Error(CHECK_CHANGED)
  return { ...none, item: row.item.index, text: answer.itemText, twins: twinsOf(rows, seen), answer: answer.kind, shown: answer.shown, commit: answer.commit, copy: row.recipe.place === 'app' ? runs : undefined, ...said }
}

const FIELD_MAX = 200
/** What a file of the Project or a window says, for a message to the Orchestrator: one line of 200 characters at most, so it is never read as a line of worfy's own. */
function oneLine(text: string): string {
  const line = text.replace(/[\s\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  return line.length > FIELD_MAX ? `${line.slice(0, FIELD_MAX - 1)}…` : line
}

/**
 * The decision as "Record owner check" takes it: what worfy showed goes with the owner's words, and of a Fail also apart, for
 * its rework Ticket. In the words it reaches an Orchestrator that takes one decision at a time too, which has no `state`.
 *
 * A screen of worfy was looked at in the build that ran at the answer, so its line names that copy and that commit, whatever
 * worfy, the Stable copy or the recipe is by now.
 */
function decisionOf(check: Kept, row: AcceptanceItemRow, { platform, pictures }: Pick<SittingSources, 'platform' | 'pictures'>, stableCommit: string | null): PlacedOwnerCheck {
  const needed = OWNER_CHECK_COPIES.find((each) => each === row.item.needs?.copy)
  const copy: OwnerCheckCopy = check.copy ?? (row.stable?.state === 'in' ? 'stable' : (needed ?? 'installed'))
  const commit = check.copy !== undefined ? check.commit : copy === 'stable' ? stableCommit : null
  const shown = oneLine(check.shown)
  // One that is there no more, after its thirty days, is not named either.
  const pictureFile = check.picture === undefined ? undefined : (pictures?.path(check.projectId, check.picture) ?? undefined)
  const where = [shown, ...(check.step === null ? [] : [`step ${check.step}`]), ...(check.commit === null ? [] : [`commit ${check.commit.slice(0, 7)}`])].join(', ')
  return {
    epic: check.epic,
    num: check.num,
    item: row.item.index,
    itemText: row.item.text,
    verdict: check.answer === 'yes' ? 'pass' : 'fail',
    platform,
    copy,
    sha: commit !== null && OWNER_CHECK_SHA.test(commit) ? commit : '-',
    words: check.answer === 'yes' ? `yes (prepared data: ${shown})` : `${check.words}\n(worfy showed: ${where})`,
    ...(check.answer === 'yes' ? {} : { state: { place: check.copy !== undefined ? 'app' : row.recipe?.state === 'ready' ? row.recipe.place : undefined, recipe: row.item.check, step: check.step ?? undefined, build: check.commit ?? undefined, picture: pictureFile === undefined ? undefined : check.picture }, pictureFile }),
  }
}

/** The checks by number and hash alone: no word of a Ticket reads as one of worfy's own here. */
function prepareText(items: readonly { epic: string; num: number; item: number; hash: string }[]): string {
  return [
    'The owner wants worfy to open these checks for them. Each waits for the owner and has no Check recipe yet:',
    '',
    ...items.map(({ epic, num, item, hash }) => `- ${epic} ${String(num).padStart(2, '0')} item ${item}, hash ${hash}`),
    '',
    'Write the Check recipes by "A Check recipe for a manual item" in skills/ship-ticket/step-6-manual-gui-checks.md of the worfy Harness, all in one docs PR (in Silent mode one commit of the Workflow folder).',
    '',
    'First, does the item need the eyes of the owner at all? One that a test proves gets no recipe: name the test, and close the item by a check the owner has delegated.',
    'Where worfy cannot open the place, the recipe says `cannot` and why.',
    'The hash is of the text of the item: never change the text, and leave out an item whose text has another hash by now.',
    'Prove the recipes with check-recipe.',
  ].join('\n')
}

function fixText(key: CheckKey, row: AcceptanceItemRow, { file, step, error }: { file: string; step: string; error: string }): string {
  return [
    `worfy could not open the place of a check that waits for the owner: ${refText(key)}.`,
    '',
    `Check: ${row.item.text}`,
    `Check recipe, below the Tickets root: ${oneLine(file)}`,
    `Step: ${oneLine(step)}`,
    `Error: ${oneLine(error)}`,
    '',
    'Mend the Check recipe, or the document or the pictures it names, prove it with check-recipe and bring it into the main branch.',
  ].join('\n')
}
