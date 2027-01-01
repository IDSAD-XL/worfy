// Between the Sitting and its Check copy (worfy-guided-acceptance ticket 06): opens the second window for a check of a screen, takes the
// answers given there to the Sitting, and says to the Acceptance view what became of it. The Sitting keeps every answer
// (./sitting.ts), the process is ./check-copy.ts; nothing is kept here past the window.
//
// - One copy at a time, and a new one for each check, over the data as the recipe has it: what the person did in one check
//   never stands in the next. A window that shows its check already is only brought to the front, with the words typed in it.
// - The window opens by the button of a check, and goes on by itself as long as the next check of the Sitting is a screen too.
//   After one that could not be prepared nothing opens by itself.
// - An answer given in either window counts once and reaches the other. The Sitting refuses it when the check has changed
//   meanwhile; the words then stay in the strip with the reason.
// - The window closed without an answer leaves the check as it is.
import { CHECK_CHANGED, changedRowOf, isDecided, itemRows, nextOpen, refText, rowOf, shownText, type RowWith } from '../../shared/acceptance/sitting'
import type { AcceptanceItemRow, AcceptanceReady, SittingCheck, SittingState } from '../../shared/ipc/acceptance'
import type { CheckAnswer, CheckAsk, CheckCopyState } from '../../shared/ipc/check-copy'
import type { CheckCopy, StartInput } from './check-copy'
import type { CopyData, LaidOut } from './check-copy-folder'
import { setCheckWindowOpen } from './check-window'
import type { AcceptanceService } from './service'
import type { SittingService } from './sitting'

type AppReady = Extract<AcceptanceReady, { place: 'app' }>
/** What the driver uses of a copy that runs. */
export type RunningCopy = Pick<CheckCopy, 'refuse' | 'toFront' | 'takePicture' | 'end' | 'endNow' | 'running'>

export interface DriverSources {
  acceptance: Pick<AcceptanceService, 'get'>
  sitting: Pick<SittingService, 'get' | 'answer'>
  /** The root of a Project of the list; undefined for one that left it. */
  rootOf: (projectId: string) => string | undefined
  dataDir: (projectId: string) => string
  readData: (root: string, epic: string, recipe: Pick<AppReady, 'open' | 'data'>, commit: string | null) => Promise<CopyData>
  start: (input: StartInput, first: (laid: LaidOut) => CheckAsk) => Promise<RunningCopy>
  /** The commit of this worfy, '' when it names none. */
  build: () => string
  /** Takes the folders of the person out of a reason. */
  plain: (reason: string) => string
}

interface Open {
  check: SittingCheck
  row: RowWith<'ready'>
  copy: RunningCopy
}

const NONE = { check: null, state: null, left: null } as const
/** CHECK_CHANGED for a check window, which goes on showing the check as it was. */
const OPEN_AGAIN = 'This check changed: close this window and open it again in the Acceptance view'
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export class CheckCopyDriver {
  private open: Open | null = null
  /** It was told to go, and its process may take a while. */
  private closing: RunningCopy | null = null
  private quitting = false
  private now: Omit<CheckCopyState, 'build'> = NONE
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly sources: DriverSources,
    private readonly onChange: (state: CheckCopyState) => void = () => {},
  ) {}

  state(): CheckCopyState {
    return { ...this.now, build: this.sources.build() }
  }

  /** Opens the window for a check of the Sitting, or brings the one that has it to the front. Rejects when it is not one of a screen any more. */
  show(id: string): Promise<CheckCopyState> {
    return this.next(async () => {
      const { open } = this
      if (open?.check.id === id && open.copy.running) {
        open.copy.toFront()
        return this.state()
      }
      if (!(await this.shows(id, null))) {
        await this.leave(NONE)
        throw new Error(CHECK_CHANGED)
      }
      return this.state()
    })
  }

  /** The person left the checks, or the Sitting ended: the window goes. */
  close(): Promise<void> {
    return this.next(async () => {
      if (this.open !== null || this.now.check !== null) await this.leave(NONE)
    })
  }

  /** A check got its answer in the Acceptance view: the window goes on from it. */
  answered(id: string): Promise<void> {
    return this.next(async () => {
      if (this.now.check === id) await this.goOn(id, null)
    })
  }

  /** The Sitting changed: a window for a check that is not in it any more goes. */
  follow({ checks }: Pick<SittingState, 'checks'>): void {
    const { check } = this.now
    if (check !== null && !checks.some(({ id }) => id === check)) void this.close()
  }

  /** This worfy quits, and waits for nothing. It may still live for a while (a Terminal, the link): no window starts any more. */
  quit(): void {
    this.quitting = true
    this.open?.copy.endNow()
    this.closing?.endNow()
  }

  /** One thing at a time: a copy that starts, an answer on its way, a window closed meanwhile. */
  private next<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task)
    this.queue = run.catch(() => undefined)
    return run
  }

  private heard(task: () => Promise<void>): void {
    // Not the words of the person: an error of the disk or of the Sitting, which name none.
    void this.next(task).catch((error: unknown) => console.warn('[acceptance] the check window:', messageOf(error)))
  }

  private tell(now: Omit<CheckCopyState, 'build'>): void {
    this.now = now
    setCheckWindowOpen(now.state === 'opening' || now.state === 'shown')
    this.onChange(this.state())
  }

  private async drop(): Promise<void> {
    const { open } = this
    this.open = null
    this.closing = open?.copy ?? null
    try {
      await open?.copy.end()
    } finally {
      this.closing = null
    }
  }

  /** Says `now` at once, and waits for the end of the copy: the next one starts after it. */
  private async leave(now: Omit<CheckCopyState, 'build'>): Promise<void> {
    this.tell(now)
    await this.drop()
  }

  /** Shows the check; false when it is none of a screen now. `left`: the check the window comes from, when it was answered there. */
  private async shows(id: string, left: string | null): Promise<boolean> {
    const { checks, held } = await this.sources.sitting.get()
    const at = checks.findIndex((each) => each.id === id)
    const check = checks[at]
    if (check === undefined) return false
    const rows = itemRows(await this.sources.acceptance.get())
    const row = rowOf(rows, check) ?? changedRowOf(rows, check, [...checks, ...held])
    const root = this.sources.rootOf(check.projectId)
    if (row === undefined || root === undefined || !isScreen(row) || isDecided(row)) return false
    const recipe = row.recipe as AppReady
    const askFor = (laid: LaidOut): CheckAsk => ({
      title: recipe.title,
      ref: `${check.projectName} · ${refText(check)}`,
      at: at + 1,
      of: checks.length,
      open: { view: recipe.open.view, node: recipe.open.session === undefined ? null : (laid.nodes.get(recipe.open.session) ?? null) },
      look: recipe.look,
      notReal: recipe.notReal ?? '',
      refused: null,
    })
    await this.leave({ check: id, state: 'opening', left })
    if (this.quitting) return true
    /** The copy these events are of: a later one may run when they are looked at. */
    const mine = (): Open | null => (this.open !== null && this.open.copy === copy ? this.open : null)
    let copy: RunningCopy | null = null
    try {
      const data = await this.sources.readData(root, check.epic, recipe, recipe.commit)
      copy = await this.sources.start(
        {
          projectDataDir: this.sources.dataDir(check.projectId),
          data,
          onSaid: ({ seq, answer }) =>
            this.heard(async () => {
              const open = mine()
              if (open !== null) await this.said(open, seq, answer)
            }),
          onGone: ({ closed, stderr }) =>
            this.heard(async () => {
              const open = mine()
              if (open === null) return
              if (this.now.state !== 'shown' && !closed) return this.broken(open.check, open.row, withLines('The check window ended before it showed anything', stderr))
              await this.leave({ check: open.check.id, state: 'closed', left: null })
            }),
          onLate: (stderr) =>
            this.heard(async () => {
              const open = mine()
              if (open !== null) await this.broken(open.check, open.row, withLines('The check window did not show this check within 60 seconds', stderr))
            }),
        },
        askFor,
      )
      this.open = { check, row, copy }
      if (this.quitting) copy.endNow()
    } catch (error) {
      await this.broken(check, row, this.sources.plain(messageOf(error)))
    }
    return true
  }

  /** What the copy said of the check it shows. */
  private async said(open: Open, seq: number, answer: CheckAnswer): Promise<void> {
    const { check, row } = open
    if (answer.kind === 'shown') return this.tell({ check: check.id, state: 'shown', left: null })
    if (answer.kind === 'failed') return this.broken(check, row, answer.error)
    try {
      const { version } = await this.sources.sitting.get()
      const seen = { itemText: row.item.text, shown: shownText(row.recipe), commit: this.sources.build() || null }
      if (answer.kind === 'wrong') {
        const png = answer.picture ? open.copy.takePicture() : null
        if (answer.picture && png === null) throw new Error('The picture did not come: try again, or take the tick off and send your words alone')
        await this.sources.sitting.answer({ id: check.id, version, answer: { kind: 'wrong', ...seen, words: answer.words, step: answer.step } }, png)
      } else await this.sources.sitting.answer({ id: check.id, version, answer: answer.kind === 'skip' ? { kind: 'skip' } : { kind: 'yes', ...seen } })
    } catch (error) {
      // The words stand in the strip still: the person decides what becomes of them.
      const text = messageOf(error)
      try {
        open.copy.refuse({ seq, text: text === CHECK_CHANGED ? OPEN_AGAIN : text })
      } catch (unwritten) {
        // The strip would wait for this for good.
        await this.broken(check, row, this.sources.plain(messageOf(unwritten)))
      }
      return
    }
    await this.goOn(check.id, check.id)
  }

  /** From a check that has its answer to the next one, in a window of its own when that is a screen too. */
  private async goOn(id: string, left: string | null): Promise<void> {
    const { checks } = await this.sources.sitting.get()
    const next = nextOpen(checks, checks.findIndex((each) => each.id === id))
    // The person who closed the window with the answer does not get it again by itself.
    if (next !== undefined && this.open?.copy.running === true && (await this.shows(next.id, left))) return
    await this.leave({ ...NONE, left })
  }

  /** The check could not be prepared: the Sitting says why, and the window goes. */
  private async broken(check: SittingCheck, row: AcceptanceItemRow, error: string): Promise<void> {
    let left: string | null = null
    try {
      const { version } = await this.sources.sitting.get()
      const { checks } = await this.sources.sitting.answer({ id: check.id, version, answer: { kind: 'broken', itemText: row.item.text, step: 'open', error: error.slice(0, 1000) } })
      // An answer given before stays, and the person says what becomes of it: the view does not go on.
      if (checks.find(({ id }) => id === check.id)?.answer === 'broken') left = check.id
    } finally {
      await this.leave({ ...NONE, left })
    }
  }
}

const isScreen = (row: AcceptanceItemRow): row is RowWith<'ready'> => row.recipe?.state === 'ready' && row.recipe.place === 'app'

const withLines = (what: string, stderr: string): string => (stderr === '' ? what : `${what}:\n${stderr}`)
