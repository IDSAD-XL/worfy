// Agent review of someone else's PR (worfy-pr-review ticket 08): a Session writes the whole review draft — comments on
// lines, the summary, a suggested verdict — and the person reads, changes and submits it in worfy (ADR-0105).
//
// - Start (`prReview.agentReview`): a new Session Node of the Project on Claude Code whose first message is the Team
//   reviewer of the Project (`/human-review`, its skill built in the private folder, ADR-0102) or, without one, the
//   review lenses of `/worfy:code-review`, with the rule of the draft (agentReviewText). Before that message the draft —
//   created on the PR's head when there is none — gets `agent: { sessionId, state: 'writing' }` on disk: the Session
//   writes only through harness/bin/pr-review-draft, which refuses without a draft. `fill: 'add'` (Ask the agent to add
//   comments) runs over the person's draft; `'new'` is refused over one, and any start while an Agent review of the PR
//   still writes.
// - While the Session writes, main watches the draft file and sends `prReview.changed` on each change, so the view
//   shows the agent's comments as they come. The watch reads the draft every AGENT_POLL_MS and compares it with the last
//   one it saw, the first read before the Session's first word: one file for the length of a review, and it does not
//   depend on the file events of the OS. Not a poll of the file's stat (chokidar `usePolling`, fs.watchFile): that poll
//   takes its first state from a stat that runs later, on the thread pool, and a write landing before it was never seen.
//   It ends when the draft says the agent is done or stopped, when the Session's work ends (the draft is then marked
//   done, or stopped with the reason when the last turn failed or was interrupted, worfy-polish ticket 496) or the
//   Session closes (stopped), and on Stop. The work ends with a turn, which the Session counts (turnsEnded), so one
//   shorter than the time between two looks ends it too, but not while a background task of the
//   Session lives: its end starts one more turn, waited for TASKS_GRACE_MS at most (worfy-polish ticket 409), and on a
//   Vendor that starts none (Session.reportTurn) not waited for. A mark of
//   the end that failed is tried again at the next look; a draft that cannot be read then is given END_LOOKS looks
//   (worfy-polish ticket 378).
// - After `done` a person may ask the Session for one more comment, which bin/pr-review-draft still writes (worfy-polish
//   ticket 496). So a finished review is followed on while its Session lives (followLate, lookLate): the draft is read only
//   while the Session works, a change is sent as `prReview.changed`, and no mark is written. A finished review of an
//   earlier run of worfy is followed from the first read of the view. Submit refuses a comment no window showed by itself.
// - A review that stopped by itself (its mark has the `reason`) is followed the same way: when the person goes on in its
//   Session ("continue" after the Limits, a message after an Interrupt), the draft becomes `writing` again, so the script
//   writes and the end of that turn marks it as usual (writeOn). The event of the turn's start does it, in the same step as
//   the message goes to the agent: a look every AGENT_POLL_MS could come after the agent's first command.
// - Stop and Take over (`prReview.stopAgent`): the work of the Session is stopped (Session.stopWork) — its turn
//   interrupted, its background tasks ended, its queue held — and the draft is marked `stopped`, keeping what the agent
//   wrote. The person may go on in that Session, but not in the review: no `reason`, and bin/pr-review-draft refuses.
// - worfy quit, updated or crashed while the Session wrote: the draft still says `writing`, and nobody writes. A read of
//   the draft for the view (`settled`) marks it `stopped` then, as Stop does. A Session the person continued that is in
//   a turn at that read writes on: it is watched again. An Agent review of this run is left alone: its Session is known
//   here from before the mark (`begun`) until its watch ends, since it is idle until its first turn.
// - The drafts of a scheduled run (worfy-polish ticket 372; src/main/schedules/reviews.ts): one Session writes several, so
//   its turns and its state decide nothing here. The run opens (openRun), starts each draft (startForRun, refused while
//   an Agent review of the PR starts), and ends all of them at once (closeRun); until then `settled` leaves them alone.
//   After a restart it takes up the ones it was writing (takeUpRun). Stop and Take over of such a draft end the writing of that
//   draft alone: the run goes on with its other pull requests.
// Nothing here reaches GitHub; the Session's own writes there are refused by the skill's text and the guard hook.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import type { SessionState } from '../../shared/agent/events'
import { submitPending, TEXTS_LOCKED, untouchedRunDraft, unwrittenRunDraft, type AgentReviewState, type PrReviewDraftAnswer, type ReviewDraft } from '../../shared/ipc/pr-review'
import { TASKS_GRACE_MS } from '../../shared/autopilot/cycle'
import { journalReason } from '../../shared/autopilot/journal'
import { AGENT_REVIEW_VENDOR, agentReviewText } from '../../shared/projects/action-templates'
import type { RunReview } from '../../shared/schedules/schedule'
import type { VendorId } from '../../shared/vendors/vendor'
import type { EventSink, Session } from '../agent/session'
import { privateFolder, reviewerSkill } from '../projects/review-offer'
import { ReviewDraftRefusal, RunDraftRefusal, type PrReviewDrafts } from './pr-review-draft'

/** How often the draft file and the Session are looked at while an Agent review writes. */
export const AGENT_POLL_MS = 500
/** This many looks in a row at the draft of a review that is over may fail to read it; then it stays without the mark. */
export const END_LOOKS = 10

/** What a Session of an Agent review needs: its first message, its stop, its state, how its turns ended and its background tasks. */
export type AgentSession = Pick<Session, 'send' | 'stopWork' | 'state' | 'turnsEnded' | 'backgroundTasks' | 'reportTurn'>

export interface PrReviewAgentDeps {
  drafts: Pick<PrReviewDrafts, 'draft' | 'setAgent' | 'changeNow' | 'startForRun' | 'removeIf'>
  /** The Project's Profile folder (readProfileFolder): the Team reviewer lies in its private folder. */
  profileDir: (root: string) => Promise<{ dir: string | null; reason: string | null }>
  /** "New session" on Claude Code: a new Session Node of the Project (src/main/agent/node-sessions.ts). */
  sessions: { create(projectId: string, near: undefined, vendor: VendorId): { nodeId: string; sessionId: string } }
  /** The app's live Sessions: `find` also by the Vendor's session id, `get` by a former id; `get` throws for an id that is not live. `observe` — their events. */
  registry: { find(sessionId: string): AgentSession | undefined; get(sessionId: string): AgentSession; observe(listener: EventSink): () => void }
  /** The draft of `repo`#`number` changed: `prReview.changed` to every window. */
  changed: (input: { projectId: string; repo: string; number: number }) => void
  pollMs?: number
  /** How long the turn that the end of the last background task starts is waited for (default TASKS_GRACE_MS). */
  tasksGraceMs?: number
  warn?: (message: string) => void
}

export interface AgentReviewStart {
  projectId: string
  root: string
  repo: string
  number: number
  head: string
  fill: 'new' | 'add'
}

/** A pull request of a Project whose review draft is on this machine. */
export interface ReviewPull {
  projectId: string
  root: string
  repo: string
  number: number
}

/** How a draft of a scheduled run ended, as its line says it (RunReview of src/shared/schedules/schedule.ts). */
export type RunDraftState = Exclude<RunReview['state'], 'starting' | 'writing'>

interface Watch {
  timer: ReturnType<typeof setInterval> | null
  /** The draft as the watch last saw it (JSON), null before a first read: another one is a change. */
  seen: string | null
  sessionId: string
  /** The scheduled run that writes the draft: its Session tells nothing of this draft. Null for an Agent review. */
  run: string | null
  /** How many turns of the Session had ended when the watch began, or at the last look once `late`: one more is a turn since, however short. */
  ended: number
  /** The Session was seen in a turn, or one of its turns ended: idle, its work is over. */
  turned: boolean
  /** When the Session was last seen with a live background task; null: never, or a turn without one was seen since. */
  tasksAt: number | null
  ending: boolean
  /** How many looks in a row could not read the draft since the review was over. */
  unread: number
  /** The mark of the end failed, and the log says so. */
  told: boolean
  /**
   * The review is over, and its Session lives: a person may go on in it (lookLate). `due` — the Session worked since the
   * draft was last read, so it is read again; `stopped` — the review stopped, so a new turn makes it written again
   * (writeOn), not only read. Null while the review is written.
   */
  late: { due: boolean; stopped: boolean } | null
  /** Ends the watch for the events of the Sessions, which tell at once that a turn of a stopped review's Session began. */
  unobserve: () => void
}

const keyOf = (root: string, repo: string, pr: number): string => `${root}\0${repo.toLowerCase()}#${pr}`
/** Thrown inside a change of a draft that has nothing to change: the file stays as it is, and that is no failure. */
const LEAVE = new ReviewDraftRefusal('nothing to change')
const IN_TURN: ReadonlySet<SessionState> = new Set(['busy', 'needs_permission'])

/**
 * The mark of an Agent review; `failure` — why its Session's last turn failed: its first line is the reason in the bar,
 * the home folder in it written `~` and its length limited as in the journal (journalReason).
 * `reason` is named in every mark, since PrReviewDrafts.setAgent keeps the fields a mark does not name: the reason of the
 * review before goes, as undefined is not written into the file.
 */
function markOf(sessionId: string, state: AgentReviewState, failure: string | null = null): { sessionId: string; state: AgentReviewState; reason: string | undefined } {
  const line = failure?.trim().split(/\r?\n/u, 1)[0] ?? ''
  return { sessionId, state, reason: line === '' ? undefined : journalReason(line, homedir()) }
}

export class PrReviewAgent {
  private readonly watches = new Map<string, Watch>()
  private readonly starting = new Set<string>()
  /** The Sessions of the Agent reviews being started: the draft names one before its watch is in place. */
  private readonly begun = new Set<string>()
  /** The scheduled runs whose drafts are not ended yet, by id; `open` — whether the run may start another. */
  private readonly runs = new Map<string, { open: boolean }>()
  private readonly warn: (message: string) => void

  constructor(private readonly deps: PrReviewAgentDeps) {
    this.warn = deps.warn ?? ((message) => console.warn(message))
  }

  /** Starts an Agent review of `repo`#`number`; throws, with the reason, and starts nothing on a refusal. */
  async start(input: AgentReviewStart): Promise<{ nodeId: string; sessionId: string; text: string; draft: ReviewDraft }> {
    const { projectId, root, repo, number, head, fill } = input
    const key = keyOf(root, repo, number)
    // Taken before the first await: two clicks that arrive together do not both start a Session.
    if (this.starting.has(key)) throw new Error(`Agent review of ${repo}#${number} is starting already`)
    this.starting.add(key)
    let begun: string | null = null
    try {
      const current = await this.deps.drafts.draft(root, repo, number)
      if (current.draft === null && current.problem !== null) throw new Error(current.problem)
      const draft = current.draft
      if (draft !== null && draft.state !== 'draft') throw new Error(`This review is ${draft.state}: it is not changed any more`)
      // A Submit that may be on GitHub keeps the texts that went: the agent would change them.
      if (draft !== null && submitPending(draft)) throw new Error(TEXTS_LOCKED)
      if (draft?.agent?.state === 'writing' && this.writes(draft.agent)) throw new Error(`Agent review is writing the review of ${repo}#${number} already: Stop it first`)
      if (fill === 'new' && draft !== null && (draft.payload.comments.length > 0 || draft.payload.body !== '')) throw new Error('This pull request has a review draft already: Ask the agent to add comments to it')
      const teamReviewer = await this.teamReviewer(root)
      const view = this.deps.sessions.create(projectId, undefined, AGENT_REVIEW_VENDOR)
      begun = view.sessionId
      this.begun.add(begun)
      const marked = await this.deps.drafts.setAgent(root, repo, number, { head, agent: markOf(view.sessionId, 'writing') })
      // Nothing is sent then: the Session Node stays, idle, and the person may close it.
      if (marked.problem !== null || marked.draft === null) throw new Error(`Agent review did not start: ${marked.problem ?? 'the draft was not written'}`)
      // The commit of the draft, not `head`: after a push since the draft started they differ, and the script reads the
      // commented lines at the draft's commit.
      const text = agentReviewText({ teamReviewer, repo, pr: number, fill, head: marked.draft.anchoredOn ?? marked.draft.startedOn })
      await this.follow({ projectId, root, repo, number }, view.sessionId)
      this.session(view.sessionId).send(text)
      this.deps.changed({ projectId, repo, number })
      return { nodeId: view.nodeId, sessionId: view.sessionId, text, draft: marked.draft }
    } finally {
      this.starting.delete(key)
      if (begun !== null) this.begun.delete(begun)
    }
  }

  /**
   * `read`, the draft as it was just read for the view, without a mark `writing` left by an earlier run of worfy: when
   * no Agent review of this run writes it and its Session is in no turn, the draft becomes `stopped`, with what the
   * agent wrote. Two windows reading at once, a start or the agent's `done` meanwhile: the mark is changed only while
   * the file still names that Session as writing. A review that is over is followed from here on while its Session lives
   * (followLate): an earlier run of worfy ended it.
   */
  async settled(pull: ReviewPull, read: PrReviewDraftAnswer): Promise<PrReviewDraftAnswer> {
    const { projectId, root, repo, number } = pull
    const agent = read.draft?.agent
    if (agent === undefined || read.draft?.state !== 'draft') return read
    const { sessionId, run } = agent
    if (run !== undefined && this.runs.has(run)) return read
    if (agent.state !== 'writing') {
      this.followLate(pull, sessionId, read.draft)
      return read
    }
    if (this.begun.has(sessionId) || [...this.watches.values()].some((watch) => watch.sessionId === sessionId)) return read
    // The Session of a run that is over may be a person's by now: its turn writes no draft of the run.
    if (run === undefined && this.inTurn(sessionId)) {
      await this.follow(pull, sessionId, { turned: true })
      return read
    }
    let answer: PrReviewDraftAnswer
    try {
      answer = await this.deps.drafts.changeNow(root, repo, number, (draft) => {
        if (draft === null) throw new Error('the draft is gone')
        if (draft.state !== 'draft' || draft.agent?.sessionId !== sessionId || draft.agent.state !== 'writing') return draft
        return { ...draft, agent: { ...draft.agent, state: 'stopped' } }
      })
    } catch (error) {
      this.warn(`[pr-review] the Agent review of ${repo}#${number} was not marked stopped: ${String(error)}`)
      return this.deps.drafts.draft(root, repo, number)
    }
    this.deps.changed({ projectId, repo, number })
    return answer
  }

  /**
   * Stop and Take over: the Session's work stopped, the draft `stopped` with what the agent wrote; the person may go on in
   * that Session, which can write into the draft no more. Refused without an Agent review.
   */
  async stop(input: ReviewPull): Promise<PrReviewDraftAnswer> {
    const { projectId, root, repo, number } = input
    const current = await this.deps.drafts.draft(root, repo, number)
    const agent = current.draft?.agent
    if (agent === undefined) throw new Error(current.problem ?? `No Agent review writes the review of ${repo}#${number}`)
    if (agent.run !== undefined) return this.stopRunDraft(input, agent.run)
    await this.end(keyOf(root, repo, number))
    try {
      await this.session(agent.sessionId).stopWork()
    } catch {
      // The Session is gone already (its Node closed): nothing to stop.
    }
    const answer = await this.deps.drafts.setAgent(root, repo, number, { agent: markOf(agent.sessionId, 'stopped') })
    if (answer.problem !== null && answer.draft === null) throw new Error(answer.problem)
    this.deps.changed({ projectId, repo, number })
    return answer
  }

  // ── the drafts of a scheduled run ────────────────────────────────────────

  /** The run `id` may start drafts from now on, until sealRun. */
  openRun(id: string): void {
    this.runs.set(id, { open: true })
  }

  /** The run starts no draft any more, one being started included; those it writes stay as they are until closeRun. */
  sealRun(id: string): void {
    const run = this.runs.get(id)
    if (run !== undefined) run.open = false
  }

  /** The run `id` starts the review draft of `pull` on `head` (PrReviewDrafts.startForRun); rejects with the reason. */
  async startForRun(pull: ReviewPull, start: { run: string; head: string; sessionId: string; reviewedBefore?: boolean }): Promise<ReviewDraft> {
    const { root, repo, number } = pull
    const key = keyOf(root, repo, number)
    const draft = await this.deps.drafts.startForRun(root, repo, number, { ...start, writing: (id) => this.runs.has(id) }, () => {
      if (this.runs.get(start.run)?.open !== true) throw new RunDraftRefusal('The run is over: it starts no review any more')
      // The person's click came first: its Session has no mark in the draft yet.
      if (this.starting.has(key)) throw new RunDraftRefusal(`An Agent review of ${repo}#${number} is starting: its draft is not touched`)
    })
    await this.follow(pull, start.sessionId, { run: start.run })
    this.deps.changed({ projectId: pull.projectId, repo, number })
    return draft
  }

  /**
   * The run `id` goes on after a restart of worfy, in the Session `sessionId`: the drafts it was writing are written again,
   * also one a window read meanwhile and found nobody writing (settled). One the person changed, stopped or submitted is
   * not, also when GitHub refused that Submit or did not confirm it (untouchedRunDraft).
   * Answers for each of `pulls` whether its draft is one of this run; one that could not be read counts as such. Never rejects.
   */
  async takeUpRun(id: string, pulls: readonly ReviewPull[], sessionId: string): Promise<boolean[]> {
    this.openRun(id)
    const held: boolean[] = []
    for (const pull of pulls) {
      const { root, repo, number } = pull
      let mine = true
      try {
        const answer = await this.deps.drafts.changeNow(root, repo, number, (draft) => {
          mine = draft?.agent?.run === id
          if (draft?.agent === undefined || !mine || draft.agent.state === 'done' || !untouchedRunDraft(draft)) throw LEAVE
          return { ...draft, agent: { ...draft.agent, sessionId, state: 'writing' } }
        })
        if (answer.draft?.agent?.run === id && answer.draft.agent.state === 'writing') await this.follow(pull, sessionId, { run: id })
      } catch (error) {
        if (error !== LEAVE) this.warn(`[pr-review] the draft of ${repo}#${number} was not taken up again: ${String(error)}`)
      }
      held.push(mine)
      this.deps.changed({ projectId: pull.projectId, repo, number })
    }
    return held
  }

  /**
   * The run `id` is over: each draft of `pulls` it still writes becomes `over`, and one with nothing in it goes
   * (unwrittenRunDraft). Answers how each stands, in their order; never rejects.
   */
  async closeRun(id: string, pulls: readonly ReviewPull[], over: 'done' | 'stopped'): Promise<RunDraftState[]> {
    this.sealRun(id)
    const states = await Promise.all(pulls.map((pull) => this.closeRunDraft(id, pull, over)))
    this.runs.delete(id)
    return states
  }

  private async closeRunDraft(id: string, pull: ReviewPull, over: 'done' | 'stopped'): Promise<RunDraftState> {
    const { projectId, root, repo, number } = pull
    let state: RunDraftState = over
    await this.end(keyOf(root, repo, number), id)
    // A draft that cannot be read for a moment is tried again, as often as the watch of an Agent review does.
    for (let look = 1; ; look++) {
      try {
        if (await this.deps.drafts.removeIf(root, repo, number, (draft) => draft.agent?.run === id && unwrittenRunDraft(draft))) state = 'empty'
        else
          await this.deps.drafts.changeNow(root, repo, number, (draft) => {
            const agent = draft?.agent
            if (draft === null || agent === undefined || agent.run !== id) {
              // Only a draft this run finished gives way to another run (runDraft).
              state = agent?.run === undefined ? 'person' : 'past'
              throw LEAVE
            }
            const theirs = agent.state === 'stopped' && agent.touched === true
            state = theirs ? 'person' : draft.state !== 'draft' ? 'past' : agent.state === 'writing' ? over : agent.state
            // Nothing to write: the mark says it is over already, or the review went to GitHub.
            if (agent.state !== 'writing' || draft.state !== 'draft') throw LEAVE
            return { ...draft, agent: { ...agent, state: over } }
          })
        break
      } catch (error) {
        if (error === LEAVE) break
        if (look >= END_LOOKS) {
          this.warn(`[pr-review] the draft of ${repo}#${number} was not marked ${over}: ${String(error)}`)
          break
        }
        await new Promise((resolve) => setTimeout(resolve, this.deps.pollMs ?? AGENT_POLL_MS))
      }
    }
    this.deps.changed({ projectId, repo, number })
    return state
  }

  /** Stop and Take over of a draft a scheduled run writes: this draft alone, the run goes on with the others. */
  private async stopRunDraft(pull: ReviewPull, run: string): Promise<PrReviewDraftAnswer> {
    const { projectId, root, repo, number } = pull
    await this.end(keyOf(root, repo, number), run)
    const answer = await this.deps.drafts.changeNow(root, repo, number, (draft) => {
      if (draft === null) throw new ReviewDraftRefusal(`There is no review draft of ${repo}#${number}`)
      if (draft.state !== 'draft' || draft.agent?.run !== run) return draft
      return { ...draft, agent: { ...draft.agent, touched: true, state: draft.agent.state === 'writing' ? 'stopped' : draft.agent.state } }
    })
    this.deps.changed({ projectId, repo, number })
    return answer
  }

  /** How many drafts are being written now; a finished one that is still followed is none. */
  watching(): number {
    return [...this.watches.values()].filter((watch) => watch.late === null).length
  }

  /** Every watch ends: worfy quits. The drafts stay as they are; the next run settles them when it reads them. */
  async closeAll(): Promise<void> {
    for (const run of this.runs.values()) run.open = false
    await Promise.all([...this.watches.keys()].map((key) => this.end(key)))
  }

  // ── inside ──────────────────────────────────────────────────────────────

  private async teamReviewer(root: string): Promise<boolean> {
    const folder = await this.deps.profileDir(root)
    return folder.dir !== null && existsSync(reviewerSkill(privateFolder(folder.dir)))
  }

  /** The Session a draft names; one resumed after a restart is listed under a temporary id until its agent reports. */
  private session(sessionId: string): AgentSession {
    return this.deps.registry.find(sessionId) ?? this.deps.registry.get(sessionId)
  }

  /** Whether the Agent review or the scheduled run a draft names writes it now, not one that ended without its mark. */
  private writes(agent: NonNullable<ReviewDraft['agent']>): boolean {
    return agent.run === undefined ? this.live(agent.sessionId) : this.runs.has(agent.run)
  }

  private live(sessionId: string): boolean {
    try {
      return this.session(sessionId).state !== 'closed'
    } catch {
      return false
    }
  }

  private inTurn(sessionId: string): boolean {
    try {
      return IN_TURN.has(this.session(sessionId).state)
    } catch {
      return false
    }
  }

  private endedTurns(sessionId: string): number {
    try {
      return this.session(sessionId).turnsEnded.count
    } catch {
      return 0
    }
  }

  /** Watches the draft file of the review the Session `sessionId` writes; `turned` — it is in a turn already; `run` — for a scheduled run. */
  private async follow(pull: ReviewPull, sessionId: string, { turned = false, run = null }: { turned?: boolean; run?: string | null } = {}): Promise<void> {
    const key = keyOf(pull.root, pull.repo, pull.number)
    const ended = this.endedTurns(sessionId)
    await this.end(key)
    const entry: Watch = { sessionId, run, ended, turned, tasksAt: null, ending: false, unread: 0, told: false, seen: null, timer: null, late: null, unobserve: () => undefined }
    this.watches.set(key, entry)
    // Before the Session's first word: what it writes afterwards differs from this first state.
    const first = await this.deps.drafts.draft(pull.root, pull.repo, pull.number)
    if (this.watches.get(key) !== entry) return
    if (first.draft !== null || first.problem === null) entry.seen = JSON.stringify(first.draft)
    this.poll(key, pull, entry)
  }

  /**
   * Follows a review that is over, `draft` as the view has it, while its Session lives. Nothing when it is
   * followed already, or was a scheduled run's: the script refuses the run there. It does not refuse the Session once the
   * run gave it to a person (its process then has no mark of the run) and the review was finished: a comment added so is
   * told to no window, the next read of the draft shows it, and Submit refuses one no window showed.
   */
  private followLate(pull: ReviewPull, sessionId: string, draft: ReviewDraft): void {
    const key = keyOf(pull.root, pull.repo, pull.number)
    if (this.watches.has(key) || draft.agent?.run !== undefined) return
    const stopped = draft.agent?.state === 'stopped'
    const entry: Watch = { sessionId, run: null, ended: this.endedTurns(sessionId), turned: false, tasksAt: null, ending: false, unread: 0, told: false, seen: JSON.stringify(draft), timer: null, late: { due: true, stopped }, unobserve: () => undefined }
    this.watches.set(key, entry)
    this.poll(key, pull, entry)
    if (!stopped) return
    // The script refuses a stopped review, so the mark goes back as the turn begins, in the same step as the message goes
    // to the agent (Session.send), whose first command comes after an answer of the model: a next look may be later than that.
    entry.unobserve = this.deps.registry.observe((_sessionId, event) => {
      if (event.type === 'state') void this.look(key, pull, entry)
    })
    // The turn may have begun while the mark `stopped` was written.
    void this.look(key, pull, entry)
  }

  private poll(key: string, pull: ReviewPull, entry: Watch): void {
    entry.timer = setInterval(() => void this.look(key, pull, entry), this.deps.pollMs ?? AGENT_POLL_MS)
    entry.timer.unref?.()
  }

  /** Whether nothing is under way in the idle Session of `entry`: no background task, and no turn due after the last one. */
  private workOver(entry: Watch): boolean {
    return entry.turned && (entry.tasksAt === null || Date.now() - entry.tasksAt >= (this.deps.tasksGraceMs ?? TASKS_GRACE_MS))
  }

  /** Ends the watch when the review is over: the draft says so, or the Session's work ended or it closed. */
  private async look(key: string, pull: ReviewPull, entry: Watch): Promise<void> {
    try {
      await (entry.late === null ? this.lookNow(key, pull, entry) : this.lookLate(key, pull, entry, entry.late))
    } catch (error) {
      this.warn(`[pr-review] the Agent review of ${pull.repo}#${pull.number} was not looked at: ${String(error)}`)
    }
  }

  private async lookNow(key: string, pull: ReviewPull, entry: Watch): Promise<void> {
    if (this.watches.get(key) !== entry || entry.ending) return
    let state: SessionState | null = null
    let tasks = 0
    let failure: string | null = null
    try {
      const session = this.session(entry.sessionId)
      state = session.state
      tasks = session.backgroundTasks().length
      // No turn is due after the last task on a Vendor that starts none (worfy-polish ticket 613).
      if (!session.reportTurn) entry.tasksAt = null
      const { count, failure: why } = session.turnsEnded
      // The Session counts its turns: one that began and ended between two looks was never seen busy.
      if (count !== entry.ended) {
        entry.turned = true
        failure = why
      }
    } catch {
      // Gone: its Node closed.
    }
    if (state !== null && IN_TURN.has(state)) {
      entry.turned = true
      entry.tasksAt = null
    }
    if (tasks > 0) entry.tasksAt = Date.now()
    // A scheduled run writes several drafts in its turns: closeRun says when they are over.
    const over =
      entry.run !== null ? null : state === null || state === 'closed' || state === 'error' ? 'stopped' : state === 'idle' && this.workOver(entry) ? (failure === null ? 'done' : 'stopped') : null
    const { draft, problem } = await this.deps.drafts.draft(pull.root, pull.repo, pull.number)
    if (this.watches.get(key) !== entry || entry.ending) return
    if (draft === null && problem !== null) {
      // Not read this time (a file being replaced, a disk busy for a moment): the next look reads it — while the
      // Session writes, and for END_LOOKS more once it is over. Then the draft cannot be marked: the watch ends as it is,
      // and the view reads the draft again, which shows the reason or marks it (settled).
      if (over === null || ++entry.unread < END_LOOKS) return
      this.warn(`[pr-review] the Agent review of ${pull.repo}#${pull.number} is over, its draft was not marked ${over}: ${problem}`)
      await this.end(key)
      this.deps.changed({ projectId: pull.projectId, repo: pull.repo, number: pull.number })
      return
    }
    entry.unread = 0
    const seen = JSON.stringify(draft)
    if (seen !== entry.seen) {
      entry.seen = seen
      this.deps.changed({ projectId: pull.projectId, repo: pull.repo, number: pull.number })
    }
    // The Vendor may rename the Session of a run between two drafts: a run's draft is known by the run.
    const mine = entry.run === null ? draft?.agent?.sessionId === entry.sessionId : draft?.agent?.run === entry.run
    if (!mine || draft?.agent?.state !== 'writing' || draft.state !== 'draft') {
      await this.end(key)
      if (draft !== null) this.followLate(pull, entry.sessionId, draft)
      return
    }
    if (over === null) return
    entry.ending = true
    let marked: PrReviewDraftAnswer
    try {
      marked = await this.deps.drafts.setAgent(pull.root, pull.repo, pull.number, { agent: markOf(entry.sessionId, over, failure) })
    } catch (error) {
      // Not taken, so nothing writes it later (a write the disk refused is taken, and drafts tries it again): the next look does.
      entry.ending = false
      if (!entry.told) this.warn(`[pr-review] the Agent review of ${pull.repo}#${pull.number} is over, its draft is not marked ${over} yet: ${String(error)}`)
      entry.told = true
      return
    }
    await this.end(key)
    if (marked.draft !== null) this.followLate(pull, entry.sessionId, marked.draft)
    this.deps.changed({ projectId: pull.projectId, repo: pull.repo, number: pull.number })
  }

  /**
   * A look at a review that is over. Finished: a person may have asked its Session for one more comment, which the script
   * still writes. The draft is read only while the Session works and once after that; a change goes to every window, no
   * mark is written. Stopped: written again once a turn of its Session began (writeOn).
   * Over once the Session closed, or the draft is not that review any more (submitted, discarded).
   */
  private async lookLate(key: string, pull: ReviewPull, entry: Watch, late: { due: boolean; stopped: boolean }): Promise<void> {
    if (this.watches.get(key) !== entry) return
    if (!this.live(entry.sessionId)) return this.end(key)
    if (late.stopped) return this.inTurn(entry.sessionId) ? this.writeOn(key, pull, entry, late) : undefined
    const session = this.session(entry.sessionId)
    const works = IN_TURN.has(session.state) || session.backgroundTasks().length > 0
    const { count } = session.turnsEnded
    if (!works && count === entry.ended && !late.due) return
    entry.ended = count
    late.due = true
    const { draft, problem } = await this.deps.drafts.draft(pull.root, pull.repo, pull.number)
    if (this.watches.get(key) !== entry) return
    const unread = draft === null && problem !== null
    // Read again at the next look, END_LOOKS times at most; then the view reads it and shows why it cannot be read.
    if (unread && ++entry.unread < END_LOOKS) return
    entry.unread = 0
    late.due = works
    const seen = JSON.stringify(draft)
    if (seen !== entry.seen) this.deps.changed({ projectId: pull.projectId, repo: pull.repo, number: pull.number })
    entry.seen = seen
    if (draft?.agent?.state !== 'done' || draft.state !== 'draft') await this.end(key)
  }

  /**
   * The Session of a review that stopped by itself (its draft has the `reason`) is in a turn again: the review is
   * written again, and the watch goes on as before the stop, so the end of that turn marks it. A review the person stopped
   * or took over has no reason and stays; so does one of another Session, one submitted, and one whose Submit may be on
   * GitHub.
   */
  private async writeOn(key: string, pull: ReviewPull, entry: Watch, late: NonNullable<Watch['late']>): Promise<void> {
    // From here on, so that a view reading the mark finds its watch, and no look ends the watch before the mark is there.
    entry.late = null
    entry.ending = true
    try {
      const answer = await this.deps.drafts.changeNow(
        pull.root,
        pull.repo,
        pull.number,
        (draft) => {
          if (draft?.agent?.sessionId !== entry.sessionId || draft.agent.reason === undefined || draft.state !== 'draft' || submitPending(draft)) throw LEAVE
          return { ...draft, agent: markOf(entry.sessionId, 'writing') }
        },
        { orDrop: true },
      )
      if (answer.problem !== null) throw new Error(answer.problem)
      entry.unobserve()
    } catch (error) {
      // A new Agent review of the pull request may have begun meanwhile: its watch is not this one's to end.
      if (error === LEAVE) return this.watches.get(key) === entry ? this.end(key) : undefined
      // The next look tries again, while the turn runs.
      entry.late = late
      if (!entry.told) this.warn(`[pr-review] the Agent review of ${pull.repo}#${pull.number} goes on, its draft is not marked writing yet: ${String(error)}`)
      entry.told = true
    } finally {
      entry.ending = false
    }
  }

  /** Ends the watch of `key`; with `run`, only that run's. */
  private async end(key: string, run?: string): Promise<void> {
    const entry = this.watches.get(key)
    if (entry === undefined || (run !== undefined && entry.run !== run)) return
    this.watches.delete(key)
    if (entry.timer !== null) clearInterval(entry.timer)
    entry.unobserve()
  }
}
