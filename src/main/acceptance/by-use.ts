// What the builds of the Stable copy say of an Epic, and the owner's click on "Accept by use"
// (worfy-guided-acceptance ticket 08). The rule itself is src/shared/acceptance/by-use.ts.
//
// - A build has the whole Epic when every Ticket of it that is done in main now is done in the tree of the build's commit
//   too. The docs PR that writes `Status: done` is merged after the code, so the code is there already. Git alone answers
//   (refTree of main-ref.ts); gh is never asked, or an Epic of seventy Tickets would cost seventy requests.
// - The walk goes from the build that runs now backwards and stops at the first one without the Epic, at most 30 days
//   back. So a merged rework starts the count again, and so does a copy rolled back to an earlier build.
// - A commit the checkout does not have (worfy never fetches it, ADR-0005) ends the walk, and is asked again next time; an
//   answer about a commit never changes and is kept for the rest of the run.
// - Once an hour per Project, one walk at a time, in the background: nothing waits for it. Not a single git process runs
//   before the history is long enough for any Epic.
import { BY_USE_DAYS, BY_USE_MAX_DAYS, BY_USE_USED_DAYS, addDays, byUseWords, dayOf, type ByUseOffer, type EpicUse } from '../../shared/acceptance/by-use'
import type { ByUseItem } from '../../shared/ipc/acceptance'
import { codeLines } from '../../shared/workflow/evidence'
import type { ActionLauncher, OwnerCheckListResult, SeenOwnerCheck } from '../actions/launch'
import { catFile, refTree, resolveSource, runGit, type CatFileRunner, type RefGitRunner, type SourceLayout } from '../workflow/main-ref'
import { countedBuilds, type StableBuild } from './stable-builds'

/** How often the builds are walked for a Project. */
export const WALK_MS = 60 * 60_000

// Any spelling of the Status key, and the one form that counts: the tests harness/bin/epic-status reads the line with.
const STATUS_ANY = /^\*{0,2}status[ \t]*\*{0,2}[ \t]*:/iu
const STATUS_DONE = /^Status: done(?: \d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}Z)?)?[ \t]*$/u
const TICKET_FILE = /^(\d+)-.*\.md$/u

/** Whether a Ticket file says it is done, as epic-status reads it: its one Status line, outside code. */
export function saysDone(text: string): boolean {
  const isCode = codeLines()
  const lines = text
    .replace(/^\uFEFF/u, '')
    .split(/\r?\n/u)
    .filter((line) => !isCode(line) && STATUS_ANY.test(line))
  return lines.length === 1 && STATUS_DONE.test(lines[0]!)
}

/** An Epic to ask the builds about, with its Tickets done in main now. */
export interface AskedEpic {
  epic: string
  done: readonly number[]
}

export interface ByUseProject {
  projectId: string
  root: string
  epics: readonly AskedEpic[]
}

export interface ByUseSources {
  /** The builds used, the earliest first (stable-builds.ts). */
  builds: () => readonly StableBuild[]
  /** Where the Tickets of a Project live. */
  layout: (root: string) => Promise<SourceLayout>
  git?: RefGitRunner
  cat?: CatFileRunner
}

/** The answer of a walk: what the builds said of the Epic while these Tickets of it were done. */
interface Answer {
  done: string
  use: EpicUse | null
}

const doneKey = (done: readonly number[]): string => done.join(',')

export class BuildWalk {
  private readonly git: RefGitRunner
  private readonly cat: CatFileRunner
  /** The Tickets done in the tree of a commit, by repository, commit and Epic. */
  private readonly trees = new Map<string, ReadonlySet<number>>()
  private readonly answers = new Map<string, Map<string, Answer>>()
  /** When each Project was last walked. */
  private readonly walked = new Map<string, number>()
  private walking: Promise<void> | null = null

  constructor(
    private readonly sources: ByUseSources,
    private readonly now: () => number,
    private readonly onAnswer: () => void,
  ) {
    this.git = sources.git ?? runGit
    this.cat = sources.cat ?? catFile
  }

  /** What the last walk said of the Epic; null before one, and when its Tickets done in main are others by now. */
  use(projectId: string, { epic, done }: AskedEpic): EpicUse | null {
    const answer = this.answers.get(projectId)?.get(epic)
    return answer !== undefined && answer.done === doneKey(done) ? answer.use : null
  }

  /** Starts a walk for the Projects whose hour is over, unless one is under way. `commit`: the build that runs now. */
  refresh(projects: readonly ByUseProject[], commit: string | null): void {
    if (this.walking !== null || commit === null) return
    const now = this.now()
    const due = projects.filter(({ projectId }) => Math.abs(now - (this.walked.get(projectId) ?? -Infinity)) >= WALK_MS)
    if (due.length === 0) return
    for (const { projectId } of due) this.walked.set(projectId, now)
    this.walking = (async () => {
      for (const project of due) {
        // A git that fails says nothing about any build: no card until the next walk.
        const answers = await this.walk(project, commit, dayOf(now)).catch((error: unknown) => {
          console.warn(`[acceptance] ${project.root}: the builds of the Stable copy could not be read`, error)
          return new Map<string, Answer>()
        })
        this.answers.set(project.projectId, answers)
      }
      this.walking = null
      this.onAnswer()
    })()
  }

  /** Settles when the walk under way has ended; for tests. */
  async idle(): Promise<void> {
    await this.walking
  }

  private async walk({ root, epics }: ByUseProject, commit: string, today: string): Promise<Map<string, Answer>> {
    const answers = new Map<string, Answer>(epics.map(({ epic, done }) => [epic, { done: doneKey(done), use: null }]))
    const from = addDays(today, -BY_USE_MAX_DAYS)
    const builds = countedBuilds(this.sources.builds(), today)
    const days = new Set(builds.flatMap((build) => build.days))
    if (epics.length === 0 || ![...days].some((day) => day <= addDays(today, -BY_USE_DAYS)) || [...days].filter((day) => day > from).length < BY_USE_USED_DAYS) return answers
    const source = await resolveSource(root, await this.sources.layout(root), { details: false, git: this.git })
    // Read from the working tree, no Ticket is known to be done in main.
    if (source.kind !== 'ref') return answers

    const inRun = new Map(epics.map((each) => [each.epic, { ...each, days: new Set<string>() }]))
    // The build that runs now may have no day yet: right after an Update, or before the first focus.
    const backwards = [...(builds.at(-1)?.commit === commit ? [] : [{ commit, days: [] }]), ...builds.toReversed()]
    for (const build of backwards) {
      if (inRun.size === 0 || (build.days.length > 0 && build.days.every((day) => day < from))) break
      const trees = await this.doneIn(source, build.commit, [...inRun.keys()])
      for (const [epic, run] of [...inRun]) {
        const there = trees?.get(epic)
        if (there === undefined || !run.done.every((num) => there.has(num))) {
          inRun.delete(epic)
          continue
        }
        for (const day of build.days) run.days.add(day)
        const first = [...run.days].sort()[0]
        if (first === undefined) continue
        const since = first < from ? from : first
        // The days that have passed are those after the first one: worfy is asked about the same days.
        answers.get(epic)!.use = { since, used: [...run.days].filter((day) => day > since).length }
      }
    }
    return answers
  }

  /** The numbers of the Tickets done in the tree of `commit`, by Epic; null when the checkout does not have the commit. */
  private async doneIn(source: { top: string; ticketsRel: string }, commit: string, epics: readonly string[]): Promise<Map<string, ReadonlySet<number>> | null> {
    const key = (epic: string): string => `${source.top}\n${source.ticketsRel}\n${commit}\n${epic}`
    const missing = epics.filter((epic) => !this.trees.has(key(epic)))
    if (missing.length > 0) {
      const has = await this.git(source.top, ['cat-file', '-e', `${commit}^{commit}`]).then(() => true, () => false)
      if (!has) return null
      const tree = refTree({ top: source.top, sha: commit, committedAt: 0 }, source.ticketsRel, missing.map((epic) => `${epic}/issues`), this.git, this.cat)
      const files: string[] = []
      for (const epic of missing) for (const name of await tree.names(`${epic}/issues`)) if (TICKET_FILE.test(name)) files.push(`${epic}/issues/${name}`)
      const texts = await tree.texts(files)
      for (const epic of missing) {
        const said = files.filter((file) => file.startsWith(`${epic}/issues/`)).map((file) => ({ num: Number(TICKET_FILE.exec(file.slice(epic.length + 8))![1]), done: saysDone(texts.get(file) ?? '') }))
        // Of two files with one number both have to say so.
        this.trees.set(key(epic), new Set(said.filter(({ num }) => said.every((each) => each.num !== num || each.done)).map(({ num }) => num)))
      }
    }
    return new Map(epics.map((epic) => [epic, this.trees.get(key(epic))!]))
  }
}

// ── the click ────────────────────────────────────────────────────────────────

export interface ByUseRequest {
  projectId: string
  epic: string
  /** The checks the owner left ticked, as the card showed them. */
  items: readonly ByUseItem[]
}

export interface ByUseSent {
  /** How many decisions went, of `total`. */
  sent: number
  total: number
  /** Why the others did not go, that the Epic is not accepted as a whole first; null when all did. */
  refused: string | null
}

/** What the click needs of the Acceptance service. */
export interface ByUseGate {
  /**
   * The card of the Epic by the model as it is now, with the commit of the copy; throws when it is not offered any more.
   * `sent`: the checks of this click that went already; their mark does not end the offer.
   */
  byUseOffer: (projectId: string, epic: string, sent?: readonly ByUseItem[]) => { offer: ByUseOffer; sha: string; platform: SeenOwnerCheck['platform'] }
}

const same = (a: ByUseItem, b: ByUseItem): boolean => a.num === b.num && a.item === b.item && a.text === b.text

const nn = (num: number): string => String(num).padStart(2, '0')
const noMore = ({ epic, num, item }: { epic: string; num: number; item: number }): string => `Item ${item} of ${epic} ${nn(num)} may not be closed by use any more: look at the card again`

/** Each reason once, in the words of the first check it holds for; the others are counted and named. */
function reasons(refused: OwnerCheckListResult['refused']): string[] {
  const groups = new Map<string, OwnerCheckListResult['refused'][number][]>()
  for (const each of refused) {
    const { epic, num, item } = each.check
    const key = each.why.replaceAll(`${item} of ${epic} ${nn(num)}`, '')
    groups.set(key, [...(groups.get(key) ?? []), each])
  }
  return [...groups.values()].map(([first, ...others]) =>
    others.length === 0 ? first!.why : `${first!.why} (the same for ${others.length} more: ${others.map(({ check }) => `${check.epic} ${nn(check.num)} item ${check.item}`).join(', ')})`,
  )
}

/** The clicks being sent, by Project and Epic: of two at once only one goes. */
const sending = new Set<string>()

/**
 * "Accept N checks by use": the ticked checks go to the Orchestrator as "Record owner check", the line that the owner
 * accepted the Epic last. The card is computed again first, so a Fail that came since it was drawn refuses the click, and
 * so does a check that is not on the card or has other words now. The Epic's own line goes only with every other check:
 * one the owner left unticked still waits.
 *
 * They go in one message (worfy-polish ticket 602, ActionLauncher.ownerCheckList); a check that may not go is left out, and
 * the answer names it. The Orchestrator may take its time to open, so the card is computed once more right before the send:
 * a Fail that came meanwhile stops the message, a check that is not on that card is left out, a new one holds back the Epic's line. A single check, and an Orchestrator
 * whose Harness does not know the list, get a message per check: there a send that fails stops the rest.
 */
export async function acceptByUse(gate: ByUseGate, launcher: Pick<ActionLauncher, 'ownerCheck' | 'ownerCheckList'>, { projectId, epic, items }: ByUseRequest): Promise<ByUseSent> {
  const key = `${projectId}\n${epic}`
  if (sending.has(key)) throw new Error(`${epic} is being accepted already`)
  const { offer, sha, platform } = gate.byUseOffer(projectId, epic)
  const changed = items.find((pick) => ![...offer.items, offer.epicLine].some((each) => each !== null && same(each, pick)))
  if (changed !== undefined) throw new Error(noMore({ epic, ...changed }))
  // In the order of the card, each once.
  const checks = offer.items.filter((each) => items.some((pick) => same(each, pick)))
  const line = offer.epicLine
  if (line !== null && items.some((pick) => same(line, pick))) {
    if (checks.length < offer.items.length) throw new Error(`${epic} cannot be accepted as a whole while a check of it stays open`)
    checks.push(line)
  }
  if (checks.length === 0) throw new Error('No check is ticked')
  sending.add(key)
  const words = byUseWords(offer.days, offer.used)
  const shared = { platform, copy: 'stable', sha, words } as const
  const notWhole = `${epic} is not accepted as a whole: another check of it waits by now`
  const fresh = (): ByUseOffer => gate.byUseOffer(projectId, epic, checks).offer
  /** Whether the Epic's line may still go with, or after, the checks of `went`. */
  const whole = (now: ByUseOffer, went: readonly ByUseItem[]): boolean =>
    line !== null && now.epicLine !== null && same(now.epicLine, line) && now.items.every((each) => went.some((other) => same(other, each)))
  let sent = 0
  try {
    if (checks.length > 1) {
      let held = false
      const left: OwnerCheckListResult['refused'][number][] = []
      const list = await launcher.ownerCheckList(
        projectId,
        shared,
        checks.map(({ num, item, text }) => ({ epic, num, item, itemText: text })),
        (taken) => {
          const isLine = ({ num, item }: { num: number; item: number }): boolean => line !== null && num === line.num && item === line.item
          const now = fresh()
          // By its text and its needs as they are now: a check may ask for another machine since.
          const stands = (check: ByUseItem): boolean => now.items.some((each) => same(each, check))
          const go = taken.filter((each) => isLine(each) || stands({ ...each, text: each.itemText }))
          for (const check of taken) if (!go.includes(check)) left.push({ check, why: noMore(check) })
          const may = whole(now, go.map((each) => ({ ...each, text: each.itemText })))
          held = !may && go.some(isLine)
          const sends = may ? go : go.filter((each) => !isLine(each))
          if (sends.length === 0 && left.length > 0) throw new Error(reasons(left).join('; '))
          return sends
        },
      )
      if (list !== null) return { sent: list.sent.length, total: checks.length, refused: [...(held ? [notWhole] : []), ...reasons([...list.refused, ...left])].join('; ') || null }
    }
    for (const check of checks) {
      if (check === line && sent > 0 && !whole(fresh(), checks)) throw new Error(notWhole)
      const { num, item, text } = check
      await launcher.ownerCheck(projectId, { epic, num, item, itemText: text, verdict: 'pass', ...shared })
      sent += 1
    }
    return { sent, total: checks.length, refused: null }
  } catch (error) {
    if (sent === 0) throw error
    return { sent, total: checks.length, refused: error instanceof Error ? error.message : String(error) }
  } finally {
    sending.delete(key)
  }
}
