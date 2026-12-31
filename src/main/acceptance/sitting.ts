// The Sitting (worfy-guided-acceptance ticket 03): the checks worfy opens one after another, the owner's answers to them, and
// the way of the answers to the Orchestrators. main keeps one Sitting for every window of this Machine; each Project has its
// part of it in a file of its own (./sitting-store.ts), so a restart of worfy loses nothing.
//
// - An answer is written before it is known here: a file that cannot be written refuses it, and the window stays on the check.
//   It names the version it saw, so a window that lags behind changes nothing.
// - Nothing goes before `send`. Then each `yes` and `wrong` goes as "Record owner check" (ActionLauncher.ownerCheck), one by one,
//   to the Orchestrator of its Project. An answer that went is written out of the file at once, its words with it; one that
//   was refused stays with the reason. `skip`, `broken` and what was not answered send nothing: the check waits in the list.
// - Autopilot runs in a Project: its answers are held, and go by themselves once the Run has ended. Until then each can be
//   taken back. Whether a Run a restart cut off goes on is known only after the start of the app (`release`).
// - Exactly once: `sendingAt` is written before the answer goes. worfy that ended in between looks at its next start for the
//   Sent mark ownerCheck leaves (./sent-store.ts); without one it says so and sends nothing by itself.
// The words of the owner stand in no log and in no error text.
import { randomUUID } from 'node:crypto'
import { OWNER_CHECK_AUTOPILOT_HINT } from '../../shared/actions/render-template'
import { CHECK_CHANGED, CHECK_GONE, SITTING_MAX, checkKeyOf, itemRows, refText, rowCheckKey, rowsWith, sameCheck, shownText, type CheckKey } from '../../shared/acceptance/sitting'
import type { AcceptanceItemRow, AcceptanceState, SittingState } from '../../shared/ipc/acceptance'
import type { InvokeInput } from '../../shared/ipc/channels'
import { OWNER_CHECK_COPIES, OWNER_CHECK_SHA, type OwnerCheckCopy, type OwnerCheckPlatform } from '../../shared/projects/action-templates'
import type { ActionLauncher, SeenOwnerCheck } from '../actions/launch'
import type { AcceptanceProject, AcceptanceService } from './service'
import { itemTextHash } from './sent-store'
import { readSitting, writeSitting, type KeptCheck, type SittingFile } from './sitting-store'

/** How often held answers, and a file that could not be written, are tried again. */
export const RETRY_MS = 60_000

const OLDER_VERSION = 'The answers changed in another window: look again'
const ON_ITS_WAY = 'The answers are on their way to the Orchestrator: wait a moment'
const MAY_HAVE_GONE = "worfy stopped while this answer was on its way: look in the Orchestrator's chat before you send it again"

export interface SittingSources {
  acceptance: Pick<AcceptanceService, 'get' | 'placeFailed'>
  /** Every Project of the Machine, in the order of its list. */
  projects: () => readonly AcceptanceProject[]
  dataDir: (projectId: string) => string
  launcher: () => Promise<Pick<ActionLauncher, 'ownerCheck'>>
  /** Whether Autopilot has a Run in the Project, or one a restart cut off is about to go on. */
  autopilotRuns: (projectId: string) => boolean
  /** Sends a message to the Project's Orchestrator; `keep`: names that go unmasked. */
  tell: (projectId: string, text: string, epic: string) => Promise<void>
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

export class SittingService {
  private parts: Parts = { checks: [], held: [] }
  private sitting: Pick<SittingFile, 'sitting' | 'startedAt'> | null = null
  private version = 0
  private sending = false
  private released = false
  private loading: Promise<void> | null = null
  private flushing: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  /** What the file of each Project holds, as text; a Project without one has no entry. */
  private readonly written = new Map<string, string>()
  /** The Projects whose file could not be written: it still holds an answer that has gone. */
  private readonly behind = new Set<string>()
  /** The recipes the Orchestrator was already asked to mend, with the commit and the error it was asked about. */
  private readonly asked = new Set<string>()

  constructor(
    private readonly sources: SittingSources,
    private readonly onChange: (state: SittingState) => void = () => {},
  ) {}

  async get(): Promise<SittingState> {
    await this.load()
    return this.state()
  }

  async start(): Promise<SittingState> {
    await this.load()
    const queue = await this.sources.acceptance.get()
    if (this.parts.checks.length > 0) return this.state()
    const ids = this.sources.projects().map(({ id }) => id)
    const rows = rowsWith(queue, 'ready', ids)
      .filter((row) => !this.parts.held.some((each) => sameCheck(each, rowCheckKey(row))))
      .slice(0, SITTING_MAX)
    if (rows.length === 0) throw new Error('No check is ready now')
    const before = this.sitting
    this.sitting = { sitting: randomUUID(), startedAt: new Date(this.now()).toISOString() }
    try {
      this.keep({
        ...this.parts,
        checks: rows.map((row, order) => ({ ...rowCheckKey(row), order, hash: itemTextHash(row.item.text), commit: null, shown: '', answer: null, words: '', step: null, problem: null, sendingAt: null })),
      })
    } catch (error) {
      this.sitting = before
      throw error
    }
    return this.state()
  }

  async answer({ version, answer, ...key }: SittingAnswer): Promise<SittingState> {
    await this.load()
    const queue = await this.sources.acceptance.get()
    if (this.sending) throw new Error(ON_ITS_WAY)
    const check = this.parts.checks.find((each) => sameCheck(each, key))
    if (version !== this.version || check === undefined) throw new Error(OLDER_VERSION)
    const none = { ...check, commit: null, shown: '', words: '', step: null, problem: null, sendingAt: null }
    let next: Kept = { ...none, answer: 'skip' }
    if (answer.kind === 'broken') next = { ...none, answer: 'broken', problem: answer.error }
    else if (answer.kind !== 'skip') {
      const row = itemRows(queue).find((each) => sameCheck(rowCheckKey(each), key))
      if (row === undefined) throw new Error(CHECK_GONE)
      if (row.item.text !== answer.itemText || row.recipe?.state !== 'ready') throw new Error(CHECK_CHANGED)
      next = { ...none, hash: itemTextHash(answer.itemText), commit: answer.commit, shown: shownText(row.recipe), answer: answer.kind, ...(answer.kind === 'wrong' ? { words: answer.words.trim(), step: answer.step } : {}) }
    }
    this.keep({ ...this.parts, checks: this.parts.checks.map((each) => (each === check ? next : each)) })
    if (answer.kind === 'broken') this.sources.acceptance.placeFailed(key.projectId, key, answer.step, answer.error)
    return this.state()
  }

  async send(version: number): Promise<SittingSent> {
    await this.load()
    if (this.sending) throw new Error(ON_ITS_WAY)
    if (version !== this.version) throw new Error(OLDER_VERSION)
    const going = this.parts.checks.filter(goes)
    const held = going.filter(({ projectId }) => this.busy(projectId))
    const now = going.filter((each) => !held.includes(each))
    // The skipped, the broken and the rest leave the Sitting here: their checks wait in the list.
    this.keep({ checks: now.map((each) => ({ ...each, problem: null })), held: [...this.parts.held, ...held.map((each) => ({ ...each, problem: null }))] })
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

  async takeBack(key: CheckKey): Promise<SittingState> {
    await this.load()
    if (this.sending) throw new Error(ON_ITS_WAY)
    const check = this.parts.held.find((each) => sameCheck(each, key))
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
    if (this.busy(key.projectId)) throw new Error(OWNER_CHECK_AUTOPILOT_HINT)
    const { file, step, error } = row.recipe
    const once = `${checkKeyOf(key)}\n${itemTextHash(row.item.text)}\n${step}\n${error}`
    if (this.asked.has(once)) throw new Error('The Orchestrator was asked about this already')
    this.asked.add(once)
    try {
      await this.sources.tell(key.projectId, fixText(key, row, { file, step, error }), key.epic)
    } catch (failure) {
      this.asked.delete(once)
      throw failure
    }
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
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
      kept.flatMap(({ projectId, epic, num, item, answer, words, step, commit, problem }) => (names.has(projectId) ? [{ projectId, projectName: names.get(projectId)!, epic, num, item, answer, words, step, commit, problem }] : []))
    return { version: this.version, checks: shown(this.parts.checks), held: shown(this.parts.held), sending: this.sending }
  }

  private tellWindows(): void {
    this.onChange(this.state())
  }

  private load(): Promise<void> {
    this.loading ??= this.readAll().catch((error: unknown) => {
      this.loading = null
      throw error
    })
    return this.loading
  }

  /** The files of every Project: the newest Sitting among them, and the answers an older one left behind. */
  private async readAll(): Promise<void> {
    const files = this.sources.projects().flatMap(({ id }) => {
      const file = readSitting(this.sources.dataDir(id))
      return file === undefined ? [] : [{ id, file }]
    })
    const newest = files.map(({ file }) => file).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0]
    if (newest === undefined) return
    const own = (projectId: string, kept: readonly KeptCheck[]): Kept[] => kept.map((each) => ({ ...each, projectId }))
    const checks = files.flatMap(({ id, file }) => own(id, file.checks).filter((each) => file.sitting === newest.sitting || goes(each)))
    const held = files.flatMap(({ id, file }) => own(id, file.held))
    const cut = [...checks, ...held].filter(({ sendingAt }) => sendingAt !== null)
    const queue = cut.length === 0 ? null : await this.sources.acceptance.get()
    const went = (each: Kept): boolean => queue !== null && each.sendingAt !== null && this.hasGone(queue, each)
    this.sitting = { sitting: newest.sitting, startedAt: newest.startedAt }
    for (const { id, file } of files) this.written.set(id, JSON.stringify(file))
    const unsure = (each: Kept): Kept => ({ ...each, problem: MAY_HAVE_GONE, sendingAt: null })
    const next: Parts = {
      checks: [...checks.filter((each) => !went(each)).map((each) => (each.sendingAt === null ? each : unsure(each))), ...held.filter((each) => each.sendingAt !== null && !went(each)).map(unsure)].sort(byOrder),
      held: held.filter(({ sendingAt }) => sendingAt === null),
    }
    this.forget(next)
  }

  /** Whether an answer that was on its way when worfy ended has gone: its item has the mark of it, or waits for no one. */
  private hasGone(queue: AcceptanceState, check: Kept): boolean {
    if ((queue.unread ?? []).some(({ projectId }) => projectId === check.projectId)) return false
    const row = itemRows(queue).find((each) => sameCheck(rowCheckKey(each), check))
    if (row === undefined) return check.answer === 'yes'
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
    // A Project removed took its folder with it.
    if (!this.sources.projects().some(({ id }) => id === projectId)) return false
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

  /** Takes `check` out of its part, or puts it into `checks` with the reason it did not go. */
  private move(from: keyof Parts, check: Kept, problem: string | null): void {
    const without = (kept: readonly Kept[]): Kept[] => kept.filter((each) => !sameCheck(each, check))
    const back: Kept = { ...check, problem, sendingAt: null }
    const checks = from === 'checks' ? this.parts.checks.map((each) => (sameCheck(each, check) ? back : each)) : [...without(this.parts.checks), { ...back, order: Math.max(-1, ...this.parts.checks.map(({ order }) => order)) + 1 }]
    const next = { checks, held: from === 'held' ? without(this.parts.held) : this.parts.held }
    // A person takes one back: they see that it could not be written. After a refusal there is no one to tell.
    if (problem === null) this.keep(next)
    else this.forget(next)
  }

  /** Sends one answer to the Orchestrator of its Project. `held`: a Run began meanwhile; `stays`: it was refused, or left its part. */
  private async deliver(part: keyof Parts, check: Kept): Promise<'sent' | 'held' | 'stays'> {
    const grows = part === 'checks'
    const without = (kept: readonly Kept[]): Kept[] => kept.filter((each) => !sameCheck(each, check))
    const queue = await this.sources.acceptance.get()
    const launcher = await this.sources.launcher()
    const now = this.parts[part].find((each) => sameCheck(each, check))
    if (now === undefined || now.sendingAt !== null) return 'stays'
    const hold = (): 'held' => {
      const waits: Kept = { ...now, problem: null, sendingAt: null }
      this.forget(grows ? { checks: without(this.parts.checks), held: [...this.parts.held, waits] } : { ...this.parts, held: this.parts.held.map((each) => (sameCheck(each, check) ? waits : each)) }, grows)
      return 'held'
    }
    if (this.busy(now.projectId)) return hold()
    const unread = (queue.unread ?? []).find(({ projectId }) => projectId === now.projectId)
    const ofTicket = itemRows(queue).filter((each) => sameCheck({ ...rowCheckKey(each), item: now.item }, now))
    const found = ofTicket.find(({ item }) => item.index === now.item)
    // An item added above the check moved it: its text says which one it is.
    const same = ofTicket.filter(({ item }) => itemTextHash(item.text) === now.hash)
    const row = same.find((each) => each === found) ?? same[0]
    if (row === undefined || unread !== undefined) {
      // Not read now: a held answer waits for it, and one a person sends is refused with the reason.
      if (unread !== undefined && !grows) return 'held'
      this.move(part, now, unread !== undefined ? `The Tickets of ${unread.projectName} could not be read: ${unread.reason}` : found === undefined ? CHECK_GONE : CHECK_CHANGED)
      return 'stays'
    }
    const going: Kept = { ...now, sendingAt: this.now() }
    try {
      this.keep({ ...this.parts, [part]: this.parts[part].map((each) => (each === now ? going : each)) }, false)
    } catch (error) {
      if (!grows) throw error
      this.move(part, now, messageOf(error))
      return 'stays'
    }
    try {
      await launcher.ownerCheck(now.projectId, decisionOf(now, row, this.sources.platform, queue.stableCommit ?? null))
    } catch (error) {
      if (messageOf(error) === OWNER_CHECK_AUTOPILOT_HINT) return hold()
      this.move(part, now, messageOf(error))
      return 'stays'
    }
    this.forget({ ...this.parts, [part]: without(this.parts[part]) }, grows)
    return 'sent'
  }

  private async flushHeld(): Promise<void> {
    await this.load()
    if (this.behind.size > 0) this.forget(this.parts, false)
    for (const check of [...this.parts.held]) if (!this.busy(check.projectId)) await this.deliver('held', check)
  }

  /** Looks again after a while, as long as something is held or a file is behind. */
  private later(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (this.parts.held.length === 0 && this.behind.size === 0) return
    this.timer = setTimeout(() => void this.flush(), RETRY_MS)
    this.timer.unref?.()
  }
}

/** The decision as "Record owner check" takes it: what worfy showed goes with the owner's words. */
function decisionOf(check: Kept, row: AcceptanceItemRow, platform: OwnerCheckPlatform, stableCommit: string | null): SeenOwnerCheck {
  const needed = OWNER_CHECK_COPIES.find((each) => each === row.item.needs?.copy)
  const copy: OwnerCheckCopy = row.stable?.state === 'in' ? 'stable' : (needed ?? 'installed')
  const where = [check.shown, ...(check.step === null ? [] : [`step ${check.step}`]), ...(check.commit === null ? [] : [`commit ${check.commit.slice(0, 7)}`])].join(', ')
  return {
    epic: check.epic,
    num: check.num,
    item: row.item.index,
    itemText: row.item.text,
    verdict: check.answer === 'yes' ? 'pass' : 'fail',
    platform,
    copy,
    sha: copy === 'stable' && stableCommit !== null && OWNER_CHECK_SHA.test(stableCommit) ? stableCommit : '-',
    words: check.answer === 'yes' ? `yes (prepared data: ${check.shown})` : `${check.words}\n(worfy showed: ${where})`,
  }
}

function fixText(key: CheckKey, row: AcceptanceItemRow, { file, step, error }: { file: string; step: string; error: string }): string {
  return [
    `worfy could not open the place of a check that waits for the owner: ${refText(key)}.`,
    '',
    `Check: ${row.item.text}`,
    `Check recipe, below the Tickets root: ${file}`,
    `Step: ${step}`,
    `Error: ${error}`,
    '',
    'Mend the Check recipe, or the document or the pictures it names, prove it with check-recipe and bring it into the main branch.',
  ].join('\n')
}
