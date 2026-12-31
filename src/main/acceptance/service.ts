// The Acceptance service (worfy-acceptance ticket 01; spec, "The service in main"): the checks that wait for the owner
// in every Project of the Machine, kept in main for every window. It follows the workflow model of each Project of the
// list through the workflow hub, as the "is waiting for you" notifications do (src/main/workflow/waits-notify.ts): the
// hub watches the Ticket files, so no gh, git or `bin/profile` runs while nothing changes, and the queue is computed
// again only when a model, the Project list or a Sent mark changes. The rule and the groups are
// src/shared/acceptance/queue.ts; the decisions sent and not recorded yet are src/main/acceptance/sent-store.ts; the
// Stable copy line of the items of Ready to check and Update first (ticket 02) is src/main/acceptance/stable-line.ts,
// whose answers come later and compute the queue again, as does each tick, so a line asked again in time is seen.
// A read of the Tickets that failed changes nothing: the checks of the last good read stay, as the Ticket Asks do
// (src/main/asks/sources.ts). The Project is named with the reason (`unread`; worfy-polish tickets 543, 572): `kept` says
// that it was read well before and its checks are of that read. So is one whose folder was moved: the hub
// looks for that itself (`followFolder`; worfy-polish ticket 580).
//
// It also offers the Epics of worfy itself for "Accept by use" (worfy-guided-acceptance ticket 08): the rule is
// src/shared/acceptance/by-use.ts, what the builds say comes from ./by-use.ts, the "Not yet" answers from ./not-yet-store.ts.
// A row carries what the Check recipe of its item says (ticket 03): ./recipes.ts reads them, its answers come later too.
import { BLOCK_TEXT, NOT_YET_DAYS, addDays, blockOf, dayOf, doneNums, offerOf, type ByUseBlock, type ByUseInput, type ByUseOffer, type ByUsePlatform } from '../../shared/acceptance/by-use'
import { acceptanceQueue, itemWaitsForOwner, type QueueProject } from '../../shared/acceptance/queue'
import { ACCEPTANCE_GROUPS, type AcceptanceRecipe, type AcceptanceSent, type AcceptanceState, type AcceptanceUnread, type ByUseCard, type ByUseItem } from '../../shared/ipc/acceptance'
import type { EvidenceItem, Ticket, WorkflowModel } from '../../shared/workflow/types'
import { MAX_INTERVAL_MS } from '../github/prs'
import { linkPlatform } from '../link/messages'
import type { WorkflowHub, WorkflowSubscriber } from '../workflow/watch'
import { BuildWalk, type AskedEpic, type ByUseProject, type ByUseSources } from './by-use'
import { readNotYet, writeNotYet, type NotYet } from './not-yet-store'
import type { AcceptancePictures } from './pictures'
import { RecipeReader, type RecipeSources } from './recipes'
import { itemTextHash, readSentDecisions, writeSentDecisions, type SentDecision } from './sent-store'
import { StableLine, isWorfyRepo, type StableLineSources } from './stable-line'

/** What of the workflow hub (src/main/ipc/workflow.ts, workflowHub) the service follows. */
export type AcceptanceHub = Pick<WorkflowHub, 'open' | 'close' | 'model'>

/** A Project of the Machine's list. */
export interface AcceptanceProject {
  readonly id: string
  readonly name: string
  readonly path: string
}

export interface AcceptanceSources {
  hub: AcceptanceHub
  /** Every Project of the Machine, in the order of its list. */
  projects: () => readonly AcceptanceProject[]
  /** The data folder of a Project (src/main/projects/store.ts, dataDir), where its Sent decisions are kept. */
  dataDir: (projectId: string) => string
  /** Calls the listener whenever the Project list changed; returns the unsubscribe. */
  onProjectsChange?: (listener: () => void) => () => void
  /** What the Stable copy line asks (worfy-acceptance ticket 02); without it no row has a line. */
  stable?: StableLineSources
  /** What "Accept by use" asks of the builds of the Stable copy; without it no Epic is offered. `platform`: this Machine's. */
  byUse?: ByUseSources & { platform?: ByUsePlatform }
  /** Where the Check recipes are read from; without it no row has one. `platform`: this Machine's. */
  recipes?: RecipeSources & { platform?: ByUsePlatform }
  /** The pictures of the checks (./pictures.ts): each goes with the Pass of its item, or when it is old. */
  pictures?: Pick<AcceptancePictures, 'tidy'>
  log?: (message: string, error: unknown) => void
}

export interface AcceptanceTiming {
  now: () => number
  /** How often the Project list is read again for Projects that came or went. */
  tickMs: number
}

/** A decision the owner made on one item: what the Acceptance view sends (worfy-acceptance ticket 03). */
export interface OwnerDecision {
  epic: string
  num: number
  item: number
  verdict: 'pass' | 'fail'
}

/**
 * A decision as the owner made it on what they saw (worfy-acceptance ticket 03): with the item's text then, so a Ticket
 * file edited meanwhile — an item added above, the item rewritten — does not take the decision for another item.
 */
export interface SeenDecision extends OwnerDecision {
  itemText: string
}

/** After this long without its `owner-check` line a Sent decision reads "Not recorded yet". */
export const NOT_RECORDED_AFTER_MS = 24 * 60 * 60 * 1000

const SUBSCRIBER_ID = 'acceptance'

/** The longest delay setTimeout keeps; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

const ACCEPTANCE_TIMING: AcceptanceTiming = { now: () => Date.now(), tickMs: 60_000 }

const EMPTY: AcceptanceState = { groups: ACCEPTANCE_GROUPS.map((group) => ({ group, rows: [] })) }

const nn = (num: number): string => String(num).padStart(2, '0')

/** The `owner-check` lines of an item with the verdict. */
const ownerLines = (item: EvidenceItem, verdict: 'pass' | 'fail'): number => item.evidence.filter((line) => line.kind === 'owner-check' && line.verdict === verdict).length

/**
 * The item a decision was made on: the one with the text it names, at its number if it is still there. Never another
 * item that took the number: the owner decided nothing on that one. `changed`: the item has another number now, so the
 * skill owner-check refuses the decision by the hash of the text it carries (worfy-polish ticket 457).
 */
function itemOf(ticket: Ticket, decision: SentDecision): { item: EvidenceItem; changed: boolean } | null {
  const same = (ticket.evidence ?? []).filter((item) => itemTextHash(item.text) === decision.textHash)
  const item = same.find((each) => each.index === decision.item) ?? same[0]
  return item === undefined ? null : { item, changed: item.index !== decision.item }
}

/**
 * Whether a decision is done with: its `owner-check` line has come (more lines with its verdict than when it was sent),
 * or its item is gone or no longer waits for the owner. A Ticket the model does not have keeps its decisions.
 */
function settled(model: WorkflowModel, decision: SentDecision): boolean {
  const ticket = model.tickets.find((each) => each.epic === decision.epic && each.num === decision.num)
  if (ticket === undefined) return false
  const item = itemOf(ticket, decision)?.item
  return item === undefined || !itemWaitsForOwner(item) || ownerLines(item, decision.verdict) > decision.lines
}

interface Followed {
  root: string
  /** The model of the Project as last read well; null before the first good read. */
  model: WorkflowModel | null
  /** The open under way; null once it has ended. */
  opening: Promise<void> | null
}

export class AcceptanceService {
  private readonly followed = new Map<string, Followed>()
  /** The Projects whose model could not be read: the pause in ticks, and the ticks still to wait. */
  private readonly retries = new Map<string, { pause: number; left: number }>()
  /** The Sent decisions of each Project followed, as its file holds them. */
  private readonly sent = new Map<string, SentDecision[]>()
  /** Why the last read of the Tickets of a Project failed; none after a good read. */
  private readonly unread = new Map<string, string>()
  private readonly subscribers = new Map<number | string, (state: AcceptanceState) => void>()
  private state: AcceptanceState = EMPTY
  private stamp = JSON.stringify(EMPTY)
  private timer: ReturnType<typeof setInterval> | null = null
  /** Computes the queue again when the oldest Sent decision turns "Not recorded yet". */
  private recheck: ReturnType<typeof setTimeout> | null = null
  private stopProjects: (() => void) | null = null
  private readonly stableLine: StableLine | null
  private readonly walk: BuildWalk | null
  private readonly recipes: RecipeReader | null
  /** The "Not yet" answers of each Project followed, as its file holds them. */
  private readonly notYet = new Map<string, NotYet[]>()

  constructor(
    private readonly sources: AcceptanceSources,
    private readonly timing: AcceptanceTiming = ACCEPTANCE_TIMING,
  ) {
    this.stableLine = sources.stable === undefined ? null : new StableLine({ now: timing.now, ...sources.stable }, () => this.compute())
    this.walk = sources.byUse === undefined ? null : new BuildWalk(sources.byUse, timing.now, () => this.compute())
    this.recipes = sources.recipes === undefined ? null : new RecipeReader(sources.recipes, () => this.compute())
  }

  /** Starts following the Projects of the list; a second call does nothing. */
  start(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => this.tick(), this.timing.tickMs)
    this.timer.unref?.()
    this.stopProjects = this.sources.onProjectsChange?.(() => this.tick()) ?? null
    this.tick()
  }

  /** Stops following: every subscription of the hub is closed, and the subscribers are dropped. */
  async stop(): Promise<void> {
    if (this.timer !== null) clearInterval(this.timer)
    if (this.recheck !== null) clearTimeout(this.recheck)
    this.timer = null
    this.recheck = null
    this.stopProjects?.()
    this.stopProjects = null
    this.subscribers.clear()
    const roots = [...this.followed.values()].map((entry) => entry.root)
    this.followed.clear()
    this.retries.clear()
    this.sent.clear()
    this.notYet.clear()
    this.unread.clear()
    await Promise.all(roots.map((root) => this.sources.hub.close(root, SUBSCRIBER_ID).catch(() => false)))
  }

  /** The queue now, once every open under way has ended; starts the service when it has not started. */
  async get(): Promise<AcceptanceState> {
    this.start()
    await Promise.all([...this.followed.values()].map((entry) => entry.opening))
    return this.state
  }

  /** Subscribes `id` (once; a second call replaces its `send`) to every change of the queue, and answers it now. */
  subscribe(id: number | string, send: (state: AcceptanceState) => void): Promise<AcceptanceState> {
    this.subscribers.set(id, send)
    return this.get()
  }

  /** Ends `id`'s subscription. False when it was not subscribed. */
  unsubscribe(id: number | string): boolean {
    return this.subscribers.delete(id)
  }

  /**
   * Keeps a decision the owner sent on a manual item that waits for the owner: the item shows "Sent" until the Ticket file
   * has a new `owner-check` line with its verdict. A second decision on the item replaces the first. Throws when the
   * Project is not read yet or the item is not such an item.
   */
  markSent(projectId: string, decision: OwnerDecision): void {
    const { ticket, item } = this.waitingItem(projectId, decision)
    const kept: SentDecision = {
      projectId,
      epic: decision.epic,
      num: decision.num,
      item: decision.item,
      textHash: itemTextHash(item.text),
      verdict: decision.verdict,
      at: new Date(this.timing.now()).toISOString(),
      lines: ownerLines(item, decision.verdict),
    }
    // By the item a decision shows on, not by its number then: one sent before the item moved is replaced too.
    const others = (this.sent.get(projectId) ?? []).filter((each) => !(each.epic === kept.epic && each.num === kept.num && itemOf(ticket, each)?.item.index === kept.item))
    this.keep(projectId, [...others, kept])
    this.compute()
  }

  /**
   * Checks, keeping nothing, that a decision the owner made may go (worfy-acceptance ticket 03): the item is a manual item
   * that waits for the owner, its text is still the one the owner saw, and no decision on it is on its way: one whose
   * mark reads "Sent" (a window whose answer the link lost asks again, worfy-polish ticket 492). Throws, with the reason, otherwise.
   */
  checkDecision(projectId: string, decision: SeenDecision): void {
    const item = this.followed.get(projectId)?.model?.tickets.find((each) => each.epic === decision.epic && each.num === decision.num)?.evidence?.find((each) => each.index === decision.item)
    if (item !== undefined && item.text !== decision.itemText) {
      throw new Error(`Item ${decision.item} of ${decision.epic} ${nn(decision.num)} has changed since you looked at it: reload the Acceptance view`)
    }
    const waiting = this.waitingItem(projectId, decision)
    const sent = this.sentOn(projectId, waiting.ticket, waiting.item, this.timing.now())
    if (sent?.state === 'sent') {
      throw new Error(`The decision on item ${decision.item} of ${decision.epic} ${nn(decision.num)} is already sent (${sent.verdict}): it waits for its line in the Ticket`)
    }
  }

  /** The place of an item's Check recipe did not open in a window: the row says so until the recipe changes or worfy starts again. */
  placeFailed(projectId: string, { epic, num, item }: Omit<OwnerDecision, 'verdict'>, step: string, error: string): void {
    const check = this.followed.get(projectId)?.model?.tickets.find((each) => each.epic === epic && each.num === num)?.evidence?.find((each) => each.index === item)?.check
    if (check === undefined) return
    this.recipes?.failed(projectId, epic, check, step, error)
    this.compute()
  }

  /**
   * What the recipe of the item says. An item whose `needs:` names another platform is not ready here, whatever its place:
   * an answer given on this Machine would not close it.
   */
  private recipeOf(projectId: string, model: WorkflowModel, ticket: Ticket, item: EvidenceItem): AcceptanceRecipe | undefined {
    const recipe = this.recipes?.of({ projectId, model }, ticket.epic, item)
    const platform = item.needs?.platform
    if (recipe?.state !== 'ready' || platform === undefined || platform === (this.sources.recipes?.platform ?? linkPlatform())) return recipe
    return { state: 'cannot', title: recipe.title, reason: 'machine', why: `the item asks for ${platform}` }
  }

  /**
   * The card of the Epic by the model as it is now, with what a decision by use names: the commit of the Stable copy and
   * this Machine's platform. Throws, with the reason, when the Epic is not offered any more. A Pass on one of `went`, the
   * checks the click under way has sent, does not end the offer.
   */
  byUseOffer(projectId: string, epic: string, went: readonly ByUseItem[] = []): { offer: ByUseOffer; sha: string; platform: ByUsePlatform } {
    const model = this.followed.get(projectId)?.model
    const sha = this.stableLine?.stableCommit() ?? null
    if (!model || sha === null) throw new Error(`${epic} cannot be accepted by use now: its Tickets or the Stable copy are not read`)
    const tickets = model.tickets.filter((ticket) => ticket.epic === epic)
    const offer = this.offer(projectId, model, epic, tickets, this.timing.now(), went)
    if (typeof offer === 'string') throw new Error(`${epic} is not offered any more: ${BLOCK_TEXT[offer]}`)
    return { offer, sha, platform: this.platform() }
  }

  /** "Not yet": the Epic's card goes for NOT_YET_DAYS, or until another Ticket of it is done. Throws when it has no card. */
  byUseNotYet(projectId: string, epic: string): void {
    this.byUseOffer(projectId, epic)
    const done = doneNums(this.followed.get(projectId)!.model!.tickets.filter((ticket) => ticket.epic === epic))
    const others = (this.notYet.get(projectId) ?? []).filter((each) => each.epic !== epic)
    this.keepNotYet(projectId, [...others, { epic, until: addDays(dayOf(this.timing.now()), NOT_YET_DAYS), done }])
    this.compute()
  }

  /** Settles when the builds asked about have answered; for tests. */
  async byUseIdle(): Promise<void> {
    await this.walk?.idle()
  }

  private keepNotYet(projectId: string, answers: NotYet[]): void {
    writeNotYet(this.sources.dataDir(projectId), answers)
    this.notYet.set(projectId, answers)
  }

  private platform(): ByUsePlatform {
    return this.sources.byUse?.platform ?? linkPlatform()
  }

  private byUseInput(projectId: string, model: WorkflowModel, epic: string, tickets: readonly Ticket[], now: number, went: readonly ByUseItem[] = []): ByUseInput {
    return {
      tickets,
      worfy: isWorfyRepo(model.repoUrl),
      platform: this.platform(),
      today: dayOf(now),
      sent: (ticket, item) => {
        const mark = this.sentOn(projectId, ticket, item, now)
        return mark?.verdict === 'pass' && went.some((each) => each.num === ticket.num && each.item === item.index && each.text === item.text) ? null : mark
      },
      notYet: this.notYet.get(projectId)?.find((each) => each.epic === epic)?.until ?? null,
    }
  }

  private offer(projectId: string, model: WorkflowModel, epic: string, tickets: readonly Ticket[], now: number, went: readonly ByUseItem[] = []): ByUseOffer | ByUseBlock {
    return offerOf(this.byUseInput(projectId, model, epic, tickets, now, went), this.walk?.use(projectId, { epic, done: doneNums(tickets) }) ?? null)
  }

  /** The cards of "Accept by use", the Epic longest in the copy first; asks the builds about every Epic that lacks only the days. */
  private byUseCards(projects: readonly QueueProject[], models: ReadonlyMap<string, WorkflowModel>, commit: string | null, now: number): ByUseCard[] {
    if (this.walk === null || commit === null) return []
    const asked: ByUseProject[] = []
    const cards: ByUseCard[] = []
    for (const { projectId, name } of projects) {
      const model = models.get(projectId)!
      if (!isWorfyRepo(model.repoUrl)) continue
      const byEpic = new Map<string, Ticket[]>()
      for (const ticket of model.tickets) byEpic.set(ticket.epic, [...(byEpic.get(ticket.epic) ?? []), ticket])
      this.dropNotYet(projectId, byEpic, dayOf(now))
      const epics: AskedEpic[] = []
      for (const [epic, tickets] of byEpic) {
        if (blockOf(this.byUseInput(projectId, model, epic, tickets, now)) !== null) continue
        epics.push({ epic, done: doneNums(tickets) })
        const offer = this.offer(projectId, model, epic, tickets, now)
        if (typeof offer !== 'string') cards.push({ projectId, projectName: name, epic, ...offer })
      }
      asked.push({ projectId, root: model.root, epics })
    }
    this.walk.refresh(asked, commit)
    return cards.sort((a, b) => b.days - a.days || (a.epic < b.epic ? -1 : a.epic > b.epic ? 1 : 0))
  }

  /** Drops the "Not yet" answers whose days are over and those given before other Tickets of the Epic were done. */
  private dropNotYet(projectId: string, byEpic: ReadonlyMap<string, readonly Ticket[]>, today: string): void {
    const answers = this.notYet.get(projectId) ?? []
    const kept = answers.filter(({ epic, until, done }) => today < until && doneNums(byEpic.get(epic) ?? []).join() === done.join())
    if (kept.length === answers.length) return
    try {
      this.keepNotYet(projectId, kept)
    } catch (error) {
      // The queue goes on without the file: an answer that is over is dropped again after the next start.
      console.warn(`[acceptance] ${projectId}: the "Not yet" answers could not be written`, error)
      this.notYet.set(projectId, kept)
    }
  }

  /** The mark the item shows for the decision sent on it; null when none was. */
  private sentOn(projectId: string, ticket: Ticket, item: EvidenceItem, now: number): AcceptanceSent | null {
    // The latest of several: of two items with one text, each decided on, one may be left.
    const decision = (this.sent.get(projectId) ?? []).findLast((each) => each.epic === ticket.epic && each.num === ticket.num && itemOf(ticket, each)?.item.index === item.index)
    if (decision === undefined) return null
    const { verdict, at } = decision
    if (itemOf(ticket, decision)!.changed) return { verdict, at, state: 'not-recorded', changed: true }
    return { verdict, at, state: now - Date.parse(at) >= NOT_RECORDED_AFTER_MS ? 'not-recorded' : 'sent' }
  }

  /** The Ticket and the item a decision is on, when it is a manual item that waits for the owner; throws, with the reason, otherwise. */
  private waitingItem(projectId: string, decision: OwnerDecision): { ticket: Ticket; item: EvidenceItem } {
    const model = this.followed.get(projectId)?.model
    if (!model) throw new Error(`acceptance: the Project ${projectId} is not read yet`)
    const ticket = model.tickets.find((each) => each.epic === decision.epic && each.num === decision.num)
    if (ticket === undefined) throw new Error(`acceptance: no Ticket ${decision.epic} ${nn(decision.num)} in ${projectId}`)
    const item = ticket.evidence?.find((each) => each.index === decision.item)
    if (item === undefined || !itemWaitsForOwner(item)) {
      throw new Error(`acceptance: item ${decision.item} of ${decision.epic} ${nn(decision.num)} is not a manual item that waits for the owner`)
    }
    return { ticket, item }
  }

  /** Writes a Project's decisions and keeps them. */
  private keep(projectId: string, decisions: SentDecision[]): void {
    writeSentDecisions(this.sources.dataDir(projectId), decisions)
    this.sent.set(projectId, decisions)
  }

  /** Reads the Project list: follows the Projects that came, leaves those that went. */
  private tick(): void {
    if (this.timer === null) return
    const projects = this.sources.projects()
    const ids = new Set(projects.map((project) => project.id))
    let left = false
    // Not only of the Projects followed: one whose model could not be opened is not, and has a reason too.
    for (const id of [...this.unread.keys()]) {
      if (ids.has(id)) continue
      left = true
      this.unread.delete(id)
    }
    for (const id of [...this.retries.keys()]) if (!ids.has(id)) this.retries.delete(id)
    for (const project of projects) {
      if (this.followed.has(project.id)) continue
      const retry = this.retries.get(project.id)
      if (retry !== undefined && --retry.left > 0) continue
      this.follow(project)
    }
    for (const [id, entry] of [...this.followed.entries()]) {
      if (ids.has(id)) continue
      left = true
      this.followed.delete(id)
      this.sent.delete(id)
      this.notYet.delete(id)
      void this.sources.hub.close(entry.root, SUBSCRIBER_ID).catch(() => false)
    }
    // A Stable copy line asks again after a while (a commit fetched since, an Update installed), and so does a Check recipe
    // git gave no answer about: each tick looks.
    if (left || this.stableLine !== null || this.recipes?.asksAgain() === true) this.compute()
  }

  private follow(project: AcceptanceProject): void {
    const entry: Followed = { root: project.path, model: null, opening: null }
    this.followed.set(project.id, entry)
    this.sent.set(project.id, readSentDecisions(this.sources.dataDir(project.id)))
    if (this.walk !== null) this.notYet.set(project.id, readNotYet(this.sources.dataDir(project.id)))
    // The Project left the list (and maybe came back) meanwhile, or the service stopped: no one's.
    const current = (): boolean => this.followed.get(project.id) === entry
    const take = (model: WorkflowModel): void => {
      if (model.error === null) {
        entry.model = model
        this.unread.delete(project.id)
      } else this.unread.set(project.id, model.error.message)
      this.compute()
    }
    const subscriber: WorkflowSubscriber = {
      id: SUBSCRIBER_ID,
      // The queue reads the Tickets' fields (their items and Evidence lines), never their text.
      fieldsOnly: true,
      // The hub sends what changed; the model it keeps already holds the change.
      send: () =>
        void this.sources.hub.model(entry.root).then((model) => {
          if (current() && model !== null) take(model)
        }),
    }
    entry.opening = this.sources.hub.open(entry.root, subscriber).then(
      (model) => {
        entry.opening = null
        if (!current()) return
        this.retries.delete(project.id)
        take(model)
      },
      (error: unknown) => {
        entry.opening = null
        if (!current()) return
        const maxPause = Math.max(1, Math.ceil(MAX_INTERVAL_MS / this.timing.tickMs))
        const pause = Math.min(maxPause, (this.retries.get(project.id)?.pause ?? 0.5) * 2)
        this.retries.set(project.id, { pause, left: pause })
        ;(this.sources.log ?? ((message, cause) => console.warn(message, cause)))(
          `[acceptance] ${entry.root}: the workflow model could not be read; tried again in ${Math.round((pause * this.timing.tickMs) / 1000)} s`,
          error,
        )
        this.followed.delete(project.id)
        this.sent.delete(project.id)
        this.notYet.delete(project.id)
        this.unread.set(project.id, error instanceof Error ? error.message : String(error))
        void this.sources.hub.close(entry.root, SUBSCRIBER_ID).catch(() => false)
        this.compute()
      },
    )
  }

  /** Computes the queue again; the subscribers get it when it changed. Drops the decisions whose line has come. */
  private compute(): void {
    const now = this.timing.now()
    const projects: QueueProject[] = []
    const models = new Map<string, WorkflowModel>()
    const unread: AcceptanceUnread[] = []
    for (const project of this.sources.projects()) {
      const entry = this.followed.get(project.id)
      const reason = this.unread.get(project.id)
      const model = entry?.model
      this.sources.pictures?.tidy(project.id, model ?? null)
      if (reason !== undefined) unread.push({ projectId: project.id, projectName: project.name, reason, ...(model ? { kept: true } : {}) })
      if (!model) continue
      models.set(project.id, model)
      const decisions = this.sent.get(project.id) ?? []
      if (decisions.some((decision) => settled(model, decision))) {
        this.keep(
          project.id,
          decisions.filter((decision) => !settled(model, decision)),
        )
      }
      projects.push({ projectId: project.id, name: project.name, model })
    }
    const line = this.stableLine
    const stableOf =
      line === null
        ? undefined
        : (projectId: string, ticket: Ticket) => {
            const model = models.get(projectId)!
            return line.line({ projectId, root: model.root, repoUrl: model.repoUrl, tickets: model.tickets }, ticket)
          }
    const stableCommit = line?.stableCommit() ?? null
    const byUse = this.byUseCards(projects, models, stableCommit, now)
    const next: AcceptanceState = {
      groups: acceptanceQueue(projects, { now, sent: (projectId, ticket, item) => this.sentOn(projectId, ticket, item, now), recipe: (projectId, ticket, item) => this.recipeOf(projectId, models.get(projectId)!, ticket, item), ...(stableOf === undefined ? {} : { stable: stableOf }) }),
      ...(stableCommit === null ? {} : { stableCommit }),
      ...(byUse.length === 0 ? {} : { byUse }),
      ...(unread.length === 0 ? {} : { unread }),
    }
    this.recheckAt(now)
    const stamp = JSON.stringify(next)
    if (stamp === this.stamp) return
    this.state = next
    this.stamp = stamp
    for (const send of this.subscribers.values()) send(next)
  }

  /** Computes the queue again when the next Sent decision turns "Not recorded yet". */
  private recheckAt(now: number): void {
    if (this.recheck !== null) clearTimeout(this.recheck)
    this.recheck = null
    const due = [...this.sent.values()]
      .flat()
      .map((decision) => Date.parse(decision.at) + NOT_RECORDED_AFTER_MS)
      .filter((at) => at > now)
    if (due.length === 0 || this.timer === null) return
    // A delay past the most setTimeout takes (about 24.8 days: a decision dated ahead by a skewed clock) would fire at
    // once, again and again; the longest delay fires and simply sets the next one.
    this.recheck = setTimeout(() => this.compute(), Math.min(Math.min(...due) - now, MAX_TIMER_MS))
    this.recheck.unref?.()
  }
}
