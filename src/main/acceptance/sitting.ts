// The Sitting (worfy-guided-acceptance ticket 03): the checks worfy opens one after another, the owner's answers to them, and
// the way of the answers to the Orchestrators. main keeps one Sitting for every window of this Machine; each Project has its
// part of it in a file of its own (./sitting-store.ts), so a restart of worfy loses nothing.
//
// - An answer is written before it is known here: a file that cannot be written refuses it, and the window stays on the check.
//   It names the version it saw, so a window that lags behind changes nothing. An answer is on the item with its text
//   (rowOf of src/shared/acceptance/sitting.ts), not on the number.
// - Nothing takes a `yes` or `wrong` away but the person: a place that does not open any more leaves its reason beside it.
// - Nothing goes before `send`. Then each `yes` and `wrong` goes as "Record owner check" (ActionLauncher.ownerCheck), one by one,
//   to the Orchestrator of its Project. An answer that went is written out of the file at once, its words with it; one that
//   was refused stays with the reason. `skip`, `broken` and what was not answered send nothing: the check waits in the list.
//   A Yes on the Epic as a whole goes last, and only once no other check of the Epic waits (openOthers).
// - Autopilot runs in a Project: its answers are held, and go by themselves once the Run has ended. Until then each can be
//   taken back. Whether a Run a restart cut off goes on is known only after the start of the app (`release`).
// - Exactly once: `sendingAt` is written before the answer goes. worfy that ended in between looks at its next start for the
//   Sent mark ownerCheck leaves (./sent-store.ts); without one it says so and sends nothing by itself.
// - A Project that leaves the list takes its answers with it, and its file is deleted. The file of one that comes, or comes
//   back, is read before anything is written for it. A file the disk does not let be read closes its own Project only.
// The words of the owner stand in no log and in no error text.
import { randomUUID } from 'node:crypto'
import { OWNER_CHECK_AUTOPILOT_HINT } from '../../shared/actions/render-template'
import { isEpicLine } from '../../shared/acceptance/epic-line'
import { CHECK_CHANGED, CHECK_DECIDED, SITTING_MAX, checkKeyOf, isDecided, isWholeEpic, itemRows, openOthers, openOthersText, placeGone, refText, rowCheckKey, rowOf, rowsWith, sameCheck, shownText, twinsOf, whyNoRow, type CheckKey } from '../../shared/acceptance/sitting'
import type { AcceptanceItemRow, AcceptanceState, SittingState } from '../../shared/ipc/acceptance'
import type { InvokeInput } from '../../shared/ipc/channels'
import { OWNER_CHECK_COPIES, OWNER_CHECK_SHA, type OwnerCheckCopy, type OwnerCheckPlatform } from '../../shared/projects/action-templates'
import type { ActionLauncher, SeenOwnerCheck } from '../actions/launch'
import type { AcceptanceProject, AcceptanceService } from './service'
import { itemTextHash } from './sent-store'
import { readSitting, writeSitting, type KeptCheck, type SittingFile } from './sitting-store'

/** How often held answers, and a file that could not be written or deleted, are tried again. */
export const RETRY_MS = 60_000

const OLDER_VERSION = 'The answers changed in another window: look again'
const ON_ITS_WAY = 'The answers are on their way to the Orchestrator: wait a moment'
const MAY_HAVE_GONE = "worfy stopped while this answer was on its way: look in the Orchestrator's chat before you send it again"

export interface SittingSources {
  acceptance: Pick<AcceptanceService, 'get' | 'placeFailed'>
  /** Every Project of the Machine, in the order of its list. */
  projects: () => readonly AcceptanceProject[]
  /** Calls the listener whenever the Project list changed; returns the unsubscribe. */
  onProjectsChange?: (listener: () => void) => () => void
  /** The data folder of a Project, also of one that has left the list. */
  dataDir: (projectId: string) => string
  launcher: () => Promise<Pick<ActionLauncher, 'ownerCheck'>>
  /** Whether Autopilot has a Run in the Project, or one a restart cut off is about to go on. */
  autopilotRuns: (projectId: string) => boolean
  /** Opens the Project's Orchestrator, which may take a while, and answers how to send it a message about the Epic. */
  orchestrator: (projectId: string, epic: string) => Promise<(text: string) => void>
  /** This Machine's platform, as an `owner-check` line names it. */
  platform: OwnerCheckPlatform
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

  async answer({ id, version, answer }: SittingAnswer): Promise<SittingState> {
    await this.load()
    const rows = itemRows(await this.sources.acceptance.get())
    if (this.sending) throw new Error(ON_ITS_WAY)
    const check = this.parts.checks.find((each) => each.id === id)
    if (version !== this.version || check === undefined) throw new Error(OLDER_VERSION)
    const none = { ...check, commit: null, shown: '', words: '', step: null, problem: null, sendingAt: null }
    let next: Kept = { ...none, answer: 'skip' }
    if (answer.kind === 'broken') {
      const row = rowOf(rows, seenAs(check, answer.itemText))
      // Before the answer: a window that hears of the answer knows then that the recipe is broken, and does not open it again.
      if (row !== undefined) this.sources.acceptance.placeFailed(check.projectId, rowCheckKey(row), answer.step, answer.error)
      next = goes(check) ? { ...check, problem: placeGone(answer.error) } : { ...none, answer: 'broken', problem: answer.error }
    } else if (answer.kind !== 'skip') next = judged(check, none, answer, rows)
    this.keep({ ...this.parts, checks: this.parts.checks.map((each) => (each === check ? next : each)) })
    return this.state()
  }

  async send(version: number): Promise<SittingSent> {
    await this.load()
    if (this.sending) throw new Error(ON_ITS_WAY)
    if (version !== this.version) throw new Error(OLDER_VERSION)
    const going = lineLast(this.parts.checks.filter(goes)).map((each) => ({ ...each, problem: null }))
    const held = going.filter(({ projectId }) => this.busy(projectId))
    const now = going.filter((each) => !held.includes(each))
    // The skipped, the broken and the rest leave the Sitting here: their checks wait in the list.
    this.keep({ checks: now, held: [...this.parts.held, ...held] })
    let sent = 0
    let later = held.length
    if (now.length > 0) {
      this.sending = true
      this.tellWindows()
      try {
        for (const check of now) {
          const how = await this.deliver('checks', check)
          if (how === 'sent') sent += 1
          else if (how === 'held') later += 1
        }
      } finally {
        this.sending = false
        this.tellWindows()
      }
    }
    return { state: this.state(), sent, held: later, refused: now.length - sent - (later - held.length) }
  }

  async takeBack(id: string): Promise<SittingState> {
    await this.load()
    if (this.sending) throw new Error(ON_ITS_WAY)
    const check = this.parts.held.find((each) => each.id === id)
    if (check === undefined) throw new Error('This answer has gone already')
    if (check.sendingAt !== null) throw new Error(ON_ITS_WAY)
    this.move('held', check, check.problem)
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
    const noRun = (): void => {
      if (this.busy(key.projectId)) throw new Error(OWNER_CHECK_AUTOPILOT_HINT)
    }
    noRun()
    const { file, step, error } = row.recipe
    const once = `${checkKeyOf(key)}\n${itemTextHash(row.item.text)}\n${step}\n${error}`
    if (this.asked.has(once)) throw new Error('The Orchestrator was asked about this already')
    this.asked.add(once)
    try {
      const tell = await this.sources.orchestrator(key.projectId, key.epic)
      // A Run may have begun while the Orchestrator opened: the message would be one of the Run's.
      noRun()
      tell(fixText(key, row, { file, step, error }))
    } catch (failure) {
      this.asked.delete(once)
      throw failure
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

  private state(): SittingState {
    const names = new Map(this.sources.projects().map(({ id, name }) => [id, name]))
    // A Project that left the list takes its checks with it.
    const shown = (kept: readonly Kept[]): SittingState['checks'] =>
      kept.flatMap(({ projectId, id, epic, num, item, text, twins, answer, words, step, shown: saw, commit, problem }) =>
        names.has(projectId) ? [{ id, projectId, projectName: names.get(projectId)!, epic, num, item, text, twins, answer, words, step, shown: saw, commit, problem }] : [],
      )
    const unread = [...this.unread].flatMap(([projectId, reason]) => (names.has(projectId) ? [{ projectId, projectName: names.get(projectId)!, reason }] : []))
    return { version: this.version, checks: shown(this.parts.checks), held: shown(this.parts.held), sending: this.sending, unread }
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

  private stands(part: keyof Parts, { id }: Kept): boolean {
    return this.parts[part].some((each) => each.id === id)
  }

  /** Takes `check` out of its part, or puts it into `checks` with the reason it did not go. */
  private move(from: keyof Parts, check: Kept, problem: string | null): void {
    // Its Project left the list meanwhile.
    if (!this.stands(from, check)) return
    const back: Kept = { ...check, problem, sendingAt: null }
    const checks = from === 'checks' ? this.parts.checks.map((each) => (each.id === check.id ? back : each)) : [...this.parts.checks, { ...back, order: Math.max(-1, ...this.parts.checks.map(({ order }) => order)) + 1 }]
    const next = { checks, held: from === 'held' ? without(this.parts.held, check) : this.parts.held }
    // A person takes one back: they see that it could not be written. After a refusal there is no one to tell.
    if (problem === null) this.keep(next)
    else this.forget(next)
  }

  /** Sends one answer to the Orchestrator of its Project. `held`: a Run began meanwhile; `stays`: it was refused, or left its part. */
  private async deliver(part: keyof Parts, check: Kept): Promise<'sent' | 'held' | 'stays'> {
    const grows = part === 'checks'
    const queue = await this.sources.acceptance.get()
    const launcher = await this.sources.launcher()
    const now = this.parts[part].find((each) => each.id === check.id)
    if (now === undefined || now.sendingAt !== null) return 'stays'
    const hold = (): 'held' | 'stays' => {
      if (!this.stands(part, now)) return 'stays'
      const waits: Kept = { ...now, problem: null, sendingAt: null }
      this.forget(grows ? { checks: without(this.parts.checks, now), held: [...this.parts.held, waits] } : { ...this.parts, held: this.parts.held.map((each) => (each.id === now.id ? waits : each)) }, grows)
      return 'held'
    }
    const stay = (problem: string): 'stays' => {
      this.move(part, now, problem)
      return 'stays'
    }
    if (this.busy(now.projectId)) return hold()
    const unread = (queue.unread ?? []).find(({ projectId }) => projectId === now.projectId)
    // Not read now: a held answer waits for it, and one a person sends is refused with the reason.
    if (unread !== undefined) return grows ? stay(`The Tickets of ${unread.projectName} could not be read: ${unread.reason}`) : 'held'
    const rows = itemRows(queue)
    const row = rowOf(rows, now)
    if (row === undefined) return stay(whyNoRow(rows, now))
    if (isDecided(row)) return stay(CHECK_DECIDED)
    // The skill owner-check refuses this Pass too, but only in the Orchestrator's chat, where nobody looks for it.
    const open = now.answer === 'yes' && isWholeEpic(row) ? openOthers(rows, row).length : 0
    if (open > 0) return stay(openOthersText(open))
    const going: Kept = { ...now, sendingAt: this.now() }
    try {
      this.keep({ ...this.parts, [part]: this.parts[part].map((each) => (each === now ? going : each)) }, false)
    } catch (error) {
      if (!grows) throw error
      return stay(messageOf(error))
    }
    try {
      await launcher.ownerCheck(now.projectId, decisionOf(now, row, this.sources.platform, queue.stableCommit ?? null))
    } catch (error) {
      return messageOf(error) === OWNER_CHECK_AUTOPILOT_HINT ? hold() : stay(messageOf(error))
    }
    this.forget({ ...this.parts, [part]: without(this.parts[part], now) }, grows)
    return 'sent'
  }

  private async flushHeld(): Promise<void> {
    await this.load()
    this.clearLeftovers()
    if (this.behind.size > 0) this.forget(this.parts, false)
    for (const check of lineLast(this.parts.held)) if (!this.busy(check.projectId)) await this.deliver('held', check)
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

/** `check` with the Yes or the "Something is wrong" of a window; throws when it was not given on what the queue shows now. */
function judged(check: Kept, none: Kept, answer: Extract<SittingAnswer['answer'], { kind: 'yes' | 'wrong' }>, rows: readonly AcceptanceItemRow[]): Kept {
  const said = answer.kind === 'wrong' ? { words: answer.words.trim(), step: answer.step } : {}
  // The place does not open any more, or the Tickets do not read: the words of an answer given before may still be changed.
  if (answer.shown === null) {
    if (!goes(check) || check.text !== answer.itemText) throw new Error(CHECK_CHANGED)
    return { ...none, answer: answer.kind, shown: check.shown, commit: check.commit, problem: check.problem, ...said }
  }
  const seen = seenAs(check, answer.itemText)
  const row = rowOf(rows, seen)
  if (row === undefined) throw new Error(whyNoRow(rows, seen))
  if (row.recipe?.state !== 'ready' || shownText(row.recipe) !== answer.shown) throw new Error(CHECK_CHANGED)
  return { ...none, item: row.item.index, text: answer.itemText, twins: twinsOf(rows, seen), answer: answer.kind, shown: answer.shown, commit: answer.commit, ...said }
}

const FIELD_MAX = 200
/** What a file of the Project or a window says, for a message to the Orchestrator: one line of 200 characters at most, so it is never read as a line of worfy's own. */
function oneLine(text: string): string {
  const line = text.replace(/[\s\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  return line.length > FIELD_MAX ? `${line.slice(0, FIELD_MAX - 1)}…` : line
}

/** The decision as "Record owner check" takes it: what worfy showed goes with the owner's words. */
function decisionOf(check: Kept, row: AcceptanceItemRow, platform: OwnerCheckPlatform, stableCommit: string | null): SeenOwnerCheck {
  const needed = OWNER_CHECK_COPIES.find((each) => each === row.item.needs?.copy)
  const copy: OwnerCheckCopy = row.stable?.state === 'in' ? 'stable' : (needed ?? 'installed')
  const shown = oneLine(check.shown)
  const where = [shown, ...(check.step === null ? [] : [`step ${check.step}`]), ...(check.commit === null ? [] : [`commit ${check.commit.slice(0, 7)}`])].join(', ')
  return {
    epic: check.epic,
    num: check.num,
    item: row.item.index,
    itemText: row.item.text,
    verdict: check.answer === 'yes' ? 'pass' : 'fail',
    platform,
    copy,
    sha: copy === 'stable' && stableCommit !== null && OWNER_CHECK_SHA.test(stableCommit) ? stableCommit : '-',
    words: check.answer === 'yes' ? `yes (prepared data: ${shown})` : `${check.words}\n(worfy showed: ${where})`,
  }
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
