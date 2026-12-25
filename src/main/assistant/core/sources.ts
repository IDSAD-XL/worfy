// The sources of the attention core (worfy-assistant ticket 03; spec, implementation decisions, the attention core, its sources): what main
// already has, turned into the core's events. Each function here reads one source and calls the core; none runs a
// timer, gh, git or a model. install.ts connects them to the app.
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { ITEM_LINE_MAX, ITEM_WHOLE_MAX, OPEN_STATES, type AttentionEvent, type AttentionItem, type AttentionSubject } from '../../../shared/assistant/attention'
import type { AgentEvent, OpenRequestEvent } from '../../../shared/agent/events'
import type { LimitsState } from '../../../shared/agent/limits'
import { AUTOPILOT_STOP_REASONS, type AutopilotStopReason } from '../../../shared/autopilot/cycle'
import type { JournalEvent } from '../../../shared/autopilot/journal'
import type { FirstRunReport } from '../../../shared/ipc/first-run'
import { PR_INBOX_GROUP_TITLES, PR_NEED_YOU, type PrInboxGroup, type PrInboxSnapshot } from '../../../shared/ipc/pr-inbox'
import { ticketKey, type Ticket, type WorkflowDelta, type WorkflowModel } from '../../../shared/workflow/types'
import { projectOfFolder } from '../../projects/project-of-folder'
import { waitBody, waitKey, waitsForPerson } from '../../workflow/waits-notify'
import type { AttentionCore, Verdict } from './attention-core'

type Core = Pick<AttentionCore, 'ingest' | 'resolve' | 'review' | 'resolveGone' | 'expect' | 'batch' | 'items'>

/**
 * How long a Session may stay silent after the end of its turn before it waits for the user: 15 minutes, the
 * measure of rule (e) of the events measurement (the events measurement of the proactive-runtime map, docs/product/proactive-runtime/).
 * Decided without the owner (ticket 03, result section). The default only: the app takes the threshold of the duty
 * «work stands» from the settings (ticket 07).
 */
export const SESSION_WAIT_MS = 15 * 60_000

/** The Autopilot journal lines that are items (rules (d) and the failure lines of the measurement). */
export const AUTOPILOT_ITEM_KINDS: ReadonlySet<string> = new Set(['run-stopped', 'ticket-set-aside', 'session-error', 'limits-hit', 'retry-refused'])

/**
 * The Project whose folder holds `cwd` (a worktree under it too), else the one `cwd` is a worktree of outside that
 * folder (projectOfFolder, for paths of this system only); null when there is none. Both paths are real paths (a link
 * followed, /var as /private/var on a Mac), or resolved by the rules of `platform` when they cannot be read (a folder
 * gone); on Windows `/` and `\` are one separator and letters compare in either case.
 */
export function projectOfPath(projects: readonly { id: string; path: string }[], cwd: string, platform: NodeJS.Platform = process.platform): string | null {
  const path = platform === 'win32' ? win32 : posix
  const real = (folder: string): string => {
    if (platform === process.platform) {
      try {
        return realpathSync.native(folder)
      } catch {
        // Gone or unreadable: the path as it is.
      }
    }
    return path.resolve(folder)
  }
  const plain = (folder: string): string => (platform === 'win32' ? real(folder).toLowerCase() : real(folder))
  const at = plain(cwd)
  let best: { id: string; length: number } | null = null
  for (const project of projects) {
    const root = plain(project.path)
    const inside = at === root || at.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
    if (inside && (best === null || root.length > best.length)) best = { id: project.id, length: root.length }
  }
  if (best !== null || platform !== process.platform) return best?.id ?? null
  return projectOfFolder(projects, cwd)?.id ?? null
}

/** The text of an item: one line for the list, and the whole of it when the line is cut (attentionItemSchema, `whole`). */
const lineOf = (text: string): Pick<AttentionEvent, 'text' | 'whole'> => (text.length > ITEM_LINE_MAX ? { text: `${text.slice(0, ITEM_LINE_MAX - 1)}…`, whole: text.slice(0, ITEM_WHOLE_MAX) } : { text })

/** What a live Session says of itself (src/main/agent/session.ts). */
export interface LiveSession {
  openRequests(): OpenRequestEvent[]
  controls(): { quietSince: number | null }
}

const isAsk = (kind: string): boolean => kind === 'question' || kind === 'permission'

/** What an item says. */
type Said = Pick<AttentionEvent, 'kind' | 'revision' | 'text' | 'whole'>

const askOf = (request: OpenRequestEvent): Said =>
  request.type === 'question_request'
    ? { kind: 'question', revision: request.requestId, ...lineOf(`Asks: ${request.questions[0]?.question ?? ''}`) }
    : { kind: 'permission', revision: request.requestId, ...lineOf(`Needs permission: ${request.toolName}`) }

/**
 * The events of the Sessions worfy runs (SessionRegistry.observe): a question, a permission request, an error, the end
 * of a turn, a `quiet` turn. The end of a turn names the condition «nothing since for SESSION_WAIT_MS»; a prompt of the
 * person or an answer to a request closes the Session's items. `waitMs` is read at each end of a turn. The Session of a
 * scheduled run (`scheduled`, worfy-schedules ticket 06) gives none while the run drives it: the run raises its own
 * `schedule` items (scheduleAttention), and its Done is no item at all.
 *
 * A request of a Subagent in the background outlives the turn (worfy-polish ticket 417). What still waits, and whether
 * the turn is still quiet, the Session itself says (`live`): while a request is open its item stands, beside the one of
 * the turn, and tells of one that is open; the item of a quiet turn stands until the turn shows life.
 */
export function sessionAttention(
  core: Core,
  projectOf: (cwd: string) => string | null,
  now: () => number,
  departing: () => boolean = () => false,
  waitMs: () => number = () => SESSION_WAIT_MS,
  scheduled: (sessionId: string) => boolean = () => false,
  live: (sessionId: string) => LiveSession | undefined = () => undefined,
): (sessionId: string, event: AgentEvent) => void {
  const projects = new Map<string, string | null>()
  /** The item each request went into, until it ends: a dismissed one takes its requests with it. Whether it is open, the Session says. */
  const askedIn = new Map<string, string>()
  /** The Sessions whose quiet turn was told of: after a sleep the Session tells it again, with a later time. */
  const toldQuiet = new Set<string>()
  return (sessionId, event) => {
    if (event.type === 'permission_resolved' || event.type === 'question_resolved') askedIn.delete(event.requestId)
    if (event.type === 'quiet' && event.quietSince === null) toldQuiet.delete(sessionId)
    // worfy quits (SessionRegistry.depart, then haltAll closes every Session): what the Sessions send now is the quit,
    // not news. Their items stay open and their conditions armed; the Sessions go on after the start (ADR-0108).
    if (departing()) return
    // The Project of a Session is still learned and renamed below: a person may lead it once the run ends.
    if (scheduled(sessionId) && event.type !== 'init' && event.type !== 'renamed' && !(event.type === 'state' && event.state === 'closed')) return
    if (event.type === 'renamed') {
      const projectId = projects.get(event.from) ?? null
      projects.set(sessionId, projectId)
      projects.delete(event.from)
      // What comes from now on is of the new id. After /clear the requests are withdrawn next; one asked before a new
      // Session had its real id is told anew at the `init`.
      core.resolve(projectId, { kind: 'session', id: event.from, label: event.from })
      for (const request of live(sessionId)?.openRequests() ?? []) askedIn.delete(request.requestId)
      return
    }
    if (event.type === 'init') projects.set(sessionId, projectOf(event.cwd))
    const projectId = projects.get(sessionId) ?? null
    const subject: AttentionSubject = { kind: 'session', id: sessionId, label: sessionId }
    const at = event.at ?? now()
    const quiet = (): boolean => (live(sessionId)?.controls().quietSince ?? null) !== null
    /** The requests `item` was given that are still open, oldest first. */
    const openOf = (item: AttentionItem): Said[] => (live(sessionId)?.openRequests() ?? []).filter((request) => askedIn.get(request.requestId) === item.id).map(askOf)
    const ingest = (said: Said): AttentionItem | null =>
      core.ingest(
        { source: 'session', id: `${sessionId}:${said.kind}`, projectId, subject, ...said, at },
        {
          same: (item) => isAsk(item.kind) === isAsk(said.kind),
          // An event of the turn goes into a dismissed item of a request; a request never into one of the turn the person put away.
          apart: (item) => (isAsk(item.kind) ? item.state !== 'dismissed' && openOf(item).length > 0 : item.state === 'dismissed' || item.state === 'snoozed' || (item.kind === 'quiet' && quiet())),
        },
      )
    const take = (kind: string, revision: string, text: string): void => void ingest({ kind, revision, ...lineOf(text) })
    const ask = (request: OpenRequestEvent): void => {
      const item = ingest(askOf(request))
      if (item !== null) askedIn.set(request.requestId, item.id)
    }
    /** An item of requests stays while one of them is open, and tells of the latest open one; `rest` judges the other items. */
    const byOpen =
      (rest: (item: AttentionItem) => Verdict) =>
      (item: AttentionItem): Verdict =>
        isAsk(item.kind) ? (openOf(item).at(-1) ?? 'close') : rest(item)
    switch (event.type) {
      case 'init':
        if (scheduled(sessionId)) return
        // The Session of a scheduled run a person leads now may still wait for an answer, too.
        for (const request of live(sessionId)?.openRequests() ?? []) if (!askedIn.has(request.requestId)) ask(request)
        // What waited or was quiet when worfy quit went with that process. The message that resumes a Session does not
        // close it: until this `init` the Session goes by an id of its own.
        core.review(projectId, subject, byOpen((item) => (item.kind === 'quiet' && !quiet() ? 'close' : 'keep')))
        return
      case 'question_request':
      case 'permission_request':
        return ask(event)
      case 'state':
        if (event.state === 'error') take('error', String(at), event.error ?? 'The Session stopped with an error')
        if (event.state === 'closed') {
          // A closed Session waits for no one: its items close and its «nothing happened» condition is disarmed.
          core.resolve(projectId, subject)
          projects.delete(sessionId)
        }
        return
      case 'quiet':
        if (event.quietSince === null) core.review(projectId, subject, (item) => (item.kind === 'quiet' ? 'close' : 'keep'))
        else if (!toldQuiet.has(sessionId)) {
          // By the time of the event: a quiet held off for a while (the e2e lock) comes back with the same `quietSince`.
          take('quiet', String(at), 'The turn has gone quiet')
          toldQuiet.add(sessionId)
        }
        return
      case 'result':
        if (event.interrupted) return
        take(event.isError ? 'error' : 'turn-end', String(at), event.isError ? (event.error ?? 'The turn ended with an error') : 'Finished its turn')
        core.expect({ source: 'session', id: `${sessionId}:waiting`, revision: String(at), projectId, subject, kind: 'waiting', text: 'Waits for you since the end of its turn', quietMs: waitMs(), from: at })
        return
      case 'prompt':
      case 'permission_resolved':
      case 'question_resolved':
        // Withdrawn — its turn, its Subagent or the agent ended — nobody answered: the rest of what waits stands.
        if (event.type !== 'prompt' && (event.type === 'permission_resolved' ? event.decision : event.outcome) === 'cancelled') core.review(projectId, subject, byOpen(() => 'keep'))
        else core.resolve(projectId, subject, byOpen((item) => (item.kind === 'quiet' ? 'keep' : 'close')))
        return
      default:
        return
    }
  }
}

/** The kinds of a Schedule's items (worfy-schedules ticket 06; the spec's table of failures). */
export const SCHEDULE_ITEM_KINDS = ['needs-you', 'missed', 'needs-accept', 'model-not-available', 'paused-after-failures', 'project-not-found'] as const
export type ScheduleItemKind = (typeof SCHEDULE_ITEM_KINDS)[number]

/** One item a Schedule raises: about the Schedule, in its Project — or the Machine's (null) when it has none any more. */
export interface ScheduleEvent {
  scheduleId: string
  /** The Schedule's name: the item names it, never the text of its prompt. */
  name: string
  projectId: string | null
  kind: ScheduleItemKind
  text: string
  /** What tells two events of one kind apart: the run's id, or the time. */
  revision: string
  /** The run that needs a person: only that run closes the item. Absent for an item about the Schedule itself. */
  run?: string
}

const scheduleSubject = (scheduleId: string, name: string, run?: string): AttentionSubject => ({ kind: 'schedule', id: scheduleId, label: name, ...(run === undefined ? {} : { run }) })

/**
 * An event of a Schedule (src/main/schedules/run.ts): an item of the source `schedule` in the Schedule's Project. A
 * Schedule whose Project is gone raises its item in the Machine's scope, where the Limits and the Health check rows of no
 * Project are kept: the core keeps items of no Project.
 */
export function scheduleAttention(core: Pick<Core, 'ingest'>, event: ScheduleEvent): void {
  core.ingest({ source: 'schedule', id: `${event.scheduleId}:${event.kind}`, revision: event.revision, projectId: event.projectId, subject: scheduleSubject(event.scheduleId, event.name, event.run), kind: event.kind, ...lineOf(event.text) })
}

/** Run `run` of a Schedule waits for a person no more: its open items close, those of other runs and of the Schedule stay. */
export function scheduleAttentionResolved(core: Pick<Core, 'resolve'>, scheduleId: string, projectId: string | null, run: string): void {
  core.resolve(projectId, scheduleSubject(scheduleId, '', run))
}

const ticketSubject = (ticket: Pick<Ticket, 'epic' | 'num' | 'title'>): AttentionSubject => ({ kind: 'ticket', id: ticketKey(ticket), label: `${ticket.epic} ${String(ticket.num).padStart(2, '0')} — ${ticket.title}` })

/**
 * A read of a Project's workflow model, or a change of it: a Ticket that waits for a person (the owner or a Machine)
 * is an item of `ticket-waits`, a blocked one of `workflow`; a Ticket that no longer does, or left, closes its items.
 * Unlike the notifications (waits-notify.ts), the first read is not a baseline: what waits at the start is an item
 * unless it was taken before (the key is the wait's, waitKey).
 */
export function workflowAttention(core: Core, projectId: string, read: WorkflowModel | WorkflowDelta): void {
  // One write of the Project's file for the whole read, not one per Ticket (worfy-polish 151).
  core.batch(() => takeWorkflowRead(core, projectId, read))
}

function takeWorkflowRead(core: Core, projectId: string, read: WorkflowModel | WorkflowDelta): void {
  for (const ticket of read.tickets) {
    const subject = ticketSubject(ticket)
    const person = waitsForPerson(ticket.waits)
    if (!person && ticket.state !== 'blocked') {
      core.resolve(projectId, subject)
      continue
    }
    const statusAt = ticket.statusAt !== null && ticket.statusAt !== undefined ? Date.parse(ticket.statusAt) : NaN
    core.ingest({
      source: person ? 'ticket-waits' : 'workflow',
      id: subject.id,
      revision: waitKey(ticket),
      projectId,
      subject,
      kind: person ? 'waits' : 'blocked',
      ...lineOf(person ? waitBody(ticket) : (ticket.blockedReason ?? `${subject.label} is blocked`)),
      ...(Number.isNaN(statusAt) ? {} : { at: statusAt }),
    })
  }
  for (const gone of 'removedTickets' in read ? read.removedTickets : []) core.resolve(projectId, { kind: 'ticket', id: ticketKey(gone), label: '' })
}

/**
 * A read of a Project's PR inbox: a PR in a group that needs the user is an item; one in another group closes its items,
 * and so does one a whole search of a read that went well no longer found — merged or closed (worfy-polish 172). A
 * failed read, a search that filled its page, or a snapshot that does not say what it found closes nothing: the PR may
 * still be open. Neither the end of CI nor a new conflict moves `updatedAt`, so the PR that no longer needs the user is
 * forgotten: needing them again, it waits again (worfy-polish 446).
 */
export function prInboxAttention(core: Core, snapshot: PrInboxSnapshot): void {
  core.batch(() => takePrInbox(core, snapshot))
}

/** The groups a PR of the user's falls into when no conflict is known (groupOf of src/main/github/inbox-groups.ts). */
const MAY_BE_IN_CONFLICT: ReadonlySet<PrInboxGroup> = new Set(['ready', 'waiting'])

/** Whether an item of the PR `subject` says it needs a fix: one still open, or one the person put away. */
const needsFix = (items: readonly AttentionItem[], subject: AttentionSubject): boolean =>
  items.some((item) => item.source === 'pr-inbox' && item.kind === 'needs-fix' && item.subject.id === subject.id && item.state !== 'closed' && item.state !== 'stale')

function takePrInbox(core: Core, snapshot: PrInboxSnapshot): void {
  if (!snapshot.enabled || snapshot.readAt === null) return
  for (const { group, rows } of snapshot.groups) {
    for (const row of rows) {
      const subject: AttentionSubject = { kind: 'pr', id: `${row.repo.toLowerCase()}#${row.number}`, label: `${row.repo}#${row.number} ${row.title}` }
      // GitHub works out mergeability anew (`UNKNOWN`), so a conflict may stand still: a fix the PR needed is neither made
      // nor needed again until a read tells. The inbox reads such a PR again by itself (unsettled of src/main/github/inbox.ts).
      if (row.mergeStateStatus === 'UNKNOWN' && MAY_BE_IN_CONFLICT.has(group) && needsFix(core.items(snapshot.projectId), subject)) continue
      if (!PR_NEED_YOU.has(group)) {
        core.resolveGone(snapshot.projectId, subject, 'pr-inbox', `${subject.id}:`)
        continue
      }
      const at = Date.parse(row.updatedAt)
      core.ingest({ source: 'pr-inbox', id: `${subject.id}:${group}`, revision: row.updatedAt, projectId: snapshot.projectId, subject, kind: group, ...lineOf(`${PR_INBOX_GROUP_TITLES[group]}: ${subject.label}`), ...(Number.isNaN(at) ? {} : { at }) })
    }
  }
  if (snapshot.error !== null || snapshot.search == null || !snapshot.search.complete) return
  const found = new Set(snapshot.search.found)
  for (const item of core.items(snapshot.projectId)) {
    // The keys of its events go too: a PR this one search missed, found again unchanged, waits again.
    if (item.source === 'pr-inbox' && item.subject.kind === 'pr' && OPEN_STATES.includes(item.state) && !found.has(item.subject.id)) core.resolveGone(snapshot.projectId, item.subject, 'pr-inbox', `${item.subject.id}:`)
  }
}

/**
 * Why a Run stopped, in words for the item's line (ticket 23); the words of the reasons that waited for the
 * Orchestrator, of `waits-owner`, `main-red` and `turn-hung` follow the Run history (src/renderer/flight-recorder/span-words.ts).
 */
export const AUTOPILOT_STOP_WORDS: Readonly<Record<AutopilotStopReason, string>> = {
  'no-ready-wave': 'no Wave is ready',
  'tickets-done': 'every Ticket of the Run is done',
  'blocked-tickets': 'the Tickets left are blocked',
  'no-progress': 'the same Wave came back after its continuations',
  'wave-unfinished': 'a Ticket stayed in work after its continuations',
  'session-error': "the Orchestrator's Session failed",
  'turn-error': 'a turn of the Wave ended with an error',
  interrupted: 'a turn of the Wave was interrupted',
  'session-closed': "the Orchestrator's Session closed",
  'send-failed': 'Run wave could not be sent',
  'workflow-error': 'the workflow could not be read',
  'limits-timeout': 'the wait for the Limits or the API ended',
  'vendor-quota': "the Vendor's quota is used",
  'background-stalled': 'background tasks gave no sign of life for an hour',
  'window-too-short': 'the next Wave is longer than the Start window',
  'user-stop': 'stopped by the user',
  'user-force-stop': 'force-stopped by the user',
  'app-quit': 'the app quit',
  'start-cancelled': 'cancelled while it waited for the Orchestrator',
  'start-refused': 'the Run was refused',
  'waits-owner': 'the last Epic of the queue waits for the owner',
  'main-red': 'main was red, so the stuck Ticket was not continued',
  'turn-hung': "the Orchestrator's turn gave no sign of life",
  discarded: 'a Run a restart cut off was discarded',
}

const stopReasonOf = (reason: string): AutopilotStopReason | null => ((AUTOPILOT_STOP_REASONS as readonly string[]).includes(reason) ? (reason as AutopilotStopReason) : null)

/**
 * One line of an Autopilot run journal: a stop, a Ticket set aside or a failure line is an item of the run. A stop
 * carries its reason in `stopReason` and names it in words; a reason this build does not know stays as the journal
 * wrote it, in the text only.
 */
export function autopilotAttention(core: Core, line: JournalEvent): void {
  if (!AUTOPILOT_ITEM_KINDS.has(line.kind)) return
  const finished = line.kind === 'run-stopped' && line.reason === 'tickets-done'
  const stopReason = line.kind === 'run-stopped' ? stopReasonOf(line.reason) : null
  const detail =
    line.kind === 'run-stopped'
      ? stopReason === null
        ? line.reason
        : // The id stays next to the words: a Project's rule matches the item's text (duties/rules.ts, `when.item.text`).
          `${AUTOPILOT_STOP_WORDS[stopReason]} (${stopReason})`
      : line.kind === 'ticket-set-aside'
        ? `Ticket ${line.ticket} set aside`
        : line.kind === 'session-error'
          ? line.message
          : line.kind
  const at = Date.parse(line.at)
  core.ingest({
    source: 'autopilot',
    // One line, by its time, kind and content: two lines of one kind in one run are two events, even in one millisecond.
    id: `${line.run}@${line.at}:${line.kind}`,
    revision: createHash('sha256').update(JSON.stringify(line)).digest('hex').slice(0, 16),
    projectId: line.project,
    subject: { kind: 'run', id: line.run, label: `Autopilot · ${line.epic}` },
    kind: finished ? 'run-finished' : line.kind,
    ...lineOf(`${line.epic}: ${detail}`),
    ...(Number.isNaN(at) ? {} : { at }),
    ...(stopReason === null ? {} : { stopReason }),
  })
}

/**
 * The Health check report: a row that fails or warns is an item of its Project (the Machine's without one); `ok` closes
 * it, and the same failure after that is an item again (worfy-polish 446).
 */
export function healthAttention(core: Core, report: FirstRunReport): void {
  core.batch(() => takeHealth(core, report))
}

function takeHealth(core: Core, report: FirstRunReport): void {
  for (const check of report.checks) {
    if (check.status === 'unknown') continue
    const projectId = check.project?.id ?? null
    const subject: AttentionSubject = { kind: 'check', id: check.subject === undefined ? check.id : `${check.id}:${check.subject.id}`, label: check.title }
    if (check.status === 'ok') {
      // The whole id, up to the revision: a row whose id begins the same keeps its keys.
      core.resolveGone(projectId, subject, 'health', `${subject.id}\0`)
      continue
    }
    core.ingest({ source: 'health', id: subject.id, revision: `${check.status}\0${check.detail}`, projectId, subject, kind: check.status === 'fail' ? 'check-failed' : 'check-warning', ...lineOf(`${check.title}: ${check.detail}`) })
  }
}

/**
 * The Limits: a window that is reached (`rejected`) or warned of is an item of the Machine; allowed again closes it, and
 * reached or warned of after that, it is an item again (worfy-polish 446).
 */
export function limitsAttention(core: Core, state: LimitsState): void {
  core.batch(() => takeLimits(core, state))
}

function takeLimits(core: Core, state: LimitsState): void {
  for (const [name, window] of Object.entries(state.windows)) {
    const subject: AttentionSubject = { kind: 'limit', id: name, label: name }
    const kind = window.status === 'rejected' ? 'limit-reached' : window.status === 'allowed_warning' ? 'limit-warning' : null
    if (kind === null) {
      core.resolveGone(null, subject, 'limits', `${name}\0`)
      continue
    }
    core.ingest({ source: 'limits', id: name, revision: `${kind}\0${window.resetsAt ?? ''}`, projectId: null, subject, kind, text: kind === 'limit-reached' ? `Limits: ${name} reached` : `Limits: ${name} close to its end` })
  }
}
