// The MCP server `worfy-app` (worfy-assistant ticket 09; ADR-0114, points 3 and 5; spec, the MCP server `worfy-app`):
// the one server of the Assistant's Session (ticket 10), built like worfy-canvas and worfy-mind-map — zod shapes
// (src/shared/assistant/app-tools.ts), the arguments parsed again here, a refusal is a result with `isError`, never an
// exception, and the server is described in worfy's terms (src/main/vendors/mcp.ts).
//
// - Bound to the app, not to a Session's cwd: the Assistant's Session runs in worfy's data folder, outside every
//   Project, where worfy-canvas and worfy-mind-map are not given (worfyAppForSession takes no cwd).
// - Reading: Projects and machines, the items the duties show, the workflow of a Project, the threads of a PR, the tail
//   of a Session, the Autopilot runs, Limits, and the feature pages of the build (ticket 17: features_search and
//   features_read, src/main/assistant/help/feature-pages.ts) in the language of the Guide, which the Assistant speaks.
//   Reading changes nothing but the duties' «shown» counters.
// - Proposals: create, update, remove (ProposalBook); Prepare keeps and answers the exact text of the future Session,
//   which only the user's click starts (boundary 3). A Prepare names a Project of this Machine, or of `partner` (boundary 5).
// - Closing what is done (worfy-polish 172): proposal_remove with a why keeps the proposal closed with it; item_close
//   closes an open item worfy cannot check again itself (Slack, Jira, Autopilot) with its why, and refuses any other.
//   Neither writes a line of the journal of actions: the closed proposal or item is the trace.
// - Two machines, each with its own Assistant (ticket 18; boundary 5): each acts only in its own Projects. projects_list names
//   the Linked machine and its Projects, read-only; items_list gives what waits there (src/shared/assistant/linked.ts)
//   under `linked`, its text — and every name, title and refusal that came over the link — as outside text, with ids of
//   their own (`linked-…`). An action, a proposal or a Prepare on them, and a read of a Linked machine's workflow, PRs or
//   runs, is refused with the Machine it is of.
// - One Assistant for two machines (worfy-assistant-home ticket 04): the Projects and items of `partner` stand among this
//   Machine's, with its name and the access it gives. With Full access an action of the closed list, a Prepare, a proposal
//   and item_close go through, and that Machine's main does them; else they are refused as above. Autopilot and Schedules
//   are confirmed on the screen of their own Machine, so there they are always refused.
// - Actions: only APP_ACTIONS, only when the mode of that action in the item's duty is `self` or `pre-approved`
//   (ticket 07), and only through main's own functions, which check for themselves: the closed list of ticket 08
//   (ClosedListSeam: the action and the item, `by: 'assistant'`, no text — main sets it and writes the journal line)
//   and autopilot_start's starter (it only opens the Start Autopilot dialog), whose line of the journal is written here
//   (`journal`): in the app, a line of the Assistant's journal of ticket 08 (journalTo), as the closed list's own are.
//   Each action that reached main is a journal line with the item that caused it (boundary 6). pr-follow is not an
//   action here: its mode is only ask or hand-over (ticket 26), so the Assistant proposes it and the user starts it.
// - Memory (ticket 10): memory_note keeps a commitment of the Assistant or an answer of the user in its memory file,
//   memory_forget drops one; each new Session of the Assistant gets that file in its first message.
// - Outside text — what worfy did not write: an item's text, a PR comment, a Ticket title, a Session's line, an
//   Autopilot journal's details — is never a bare string of an answer: it is an OutsideText block with its source and
//   author (boundary 2), and the instructions tell the agent it is data.
// - No secrets: every string of every answer passes redactSecrets (src/shared/terminal-ai/redact.ts), and so does the
//   text of a proposal before it is kept, so the kept text and the answered one are the same.
// - Nothing goes out: no tool replies to a PR, posts or sends (boundary 4).
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AttentionItem } from '../../shared/assistant/attention'
import type { LinkedItem } from '../../shared/assistant/linked'
import { ASSISTANT_RECHECKED_SOURCES, ITEM_CLOSE_WHY_MAX, OPEN_STATES } from '../../shared/assistant/attention'
import {
  APP_TOOL_NAMES,
  appToolDescriptions,
  appToolShapes,
  ITEMS_LIST_ANSWER_MAX_CHARS,
  ITEMS_LIST_LIMIT_DEFAULT,
  parseAppToolArgs,
  WORFY_APP_SERVER_NAME,
  type AppAction,
  type AppToolArgs,
  type AppToolName,
} from '../../shared/assistant/app-tools'
import type { ActionJournalLine, ActionResult, ClosedAction } from '../../shared/assistant/actions'
import { dutyActionModeAllowed, type DutyActionMode, type DutyLook } from '../../shared/assistant/duties'
import { isUrgentItem } from '../../shared/assistant/window'
import type { JournalEvent } from '../../shared/autopilot/journal'
import type { LimitsState } from '../../shared/agent/limits'
import type { PrInboxComment, PrInboxSnapshot } from '../../shared/ipc/pr-inbox'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import type { WorkflowModel } from '../../shared/workflow/types'
import type { AssistantProposal } from '../../shared/assistant/proposals'
import { changedFields, consentChanges, fieldsAfter, needsAcceptLine, scheduleChangeRows, type ScheduleChangeFields } from '../../shared/assistant/schedule-proposal'
import { dutyChangeProblems } from '../../shared/assistant/settings-change'
import { NEXT_RUNS } from '../../shared/ipc/schedules'
import { codexSkillsLine, scheduleRefusal, type AcceptProject, type ScheduleClick } from '../../shared/schedules/acceptance'
import { describeRule, nextOccurrences, parseRule, type RecurrenceRule } from '../../shared/schedules/recurrence'
import { missedReasonWords, pauseReasonText, scheduleFieldsSchema, type Schedule, type ScheduledRun, type ScheduleFields, type ScheduleState } from '../../shared/schedules/schedule'
import type { ActionJournal } from '../assistant/actions/journal'
import type { PartnerAccess } from '../assistant/home/access'
import type { ProposalBook } from '../assistant/proposals/book'
import { FeaturePageMissing, readFeaturePage, searchFeaturePages, type FeaturePageFile } from '../assistant/help/feature-pages'
import type { GuideLanguage } from '../../shared/settings/app-settings'
import type { SessionMemory } from '../assistant/session/memory'
import type { AutopilotStarter } from '../autopilot/chat-confirm'
import { claudeMcpServer, type ClaudeMcpServer } from '../vendors/claude/mcp'
import type { McpServer, McpToolResult } from '../vendors/mcp'
import instructions from './agent-instructions-app.md?raw'
import { instructionsFor } from './app-instructions'

/** Text worfy did not write, given to the agent as data: where it came from and who wrote it (null: not known). */
export interface OutsideText {
  kind: 'outside-text'
  source: string
  author: string | null
  text: string
}

export const outsideText = (text: string, source: string, author: string | null = null): OutsideText => ({ kind: 'outside-text', source, author, text })

/**
 * A machine and its Projects; only this Machine's may be acted on. A Linked machine carries what waits there, read-only,
 * and why it answered nothing (`problem`); this Machine's items come from `items()`.
 */
export interface AppMachine {
  id: string
  name: string
  thisMachine: boolean
  projects: readonly { id: string; name: string }[]
  items: readonly LinkedItem[]
  problem: string | null
}

/**
 * The other Machine of the pair this Assistant is shared with (worfy-assistant-home ticket 04; boundary 5): its Projects
 * and items stand beside this Machine's, and may be acted on while `access` is `full`. That Machine's main does it and
 * checks everything again.
 */
export interface AppPartner {
  name: string
  access: PartnerAccess
  /** Under this Machine's names of them (src/main/assistant/home/ids.ts), as last known. */
  projects: readonly { id: string; name: string }[]
  /** Has its closed list do an action on an item of it; rejects with the reason when it did not say what came of it. */
  act(action: ClosedAction, itemId: string): Promise<ActionResult>
  /** Closes an open item of it by the Assistant, with why, as `closeItem` does here; rejects with the reason when it did not. */
  close(item: AttentionItem, why: string): Promise<void>
}

/** One line of a Session's tail. */
export interface TailLine {
  /** ISO time; null when the transcript does not say. */
  at: string | null
  who: 'user' | 'agent'
  text: string
}

/** A request to main's closed list (ticket 08, ActionRequest of src/shared/assistant/actions.ts): no text in it. */
export interface ClosedListRequest {
  action: string
  itemId: string
  by: 'assistant'
}

/**
 * What main's closed list answers (ticket 08, ActionResult): done, with the line of the Assistant's journal it wrote
 * and the text it sent, or refused with its reason (`mode`, `busy`, `limits`…); the line is written either way.
 */
export type ClosedListResult = { ok: true; line: { text?: string | undefined } } | { ok: false; reason: string; line: { text?: string | undefined } }

/**
 * The seam of the closed list of actions in main (ticket 08: `appClosedList()`, whose act() has this shape). It checks
 * the duty's mode and the Session again, sends the text main sets and writes the journal line itself. `appClosedList()`
 * answers null before the closed list starts: the wiring that takes it guards that null and refuses with a reason.
 */
export interface ClosedListSeam {
  act(request: ClosedListRequest): ClosedListResult | Promise<ClosedListResult>
}

/** The actions done by main's own functions outside the closed list. */
type MainAction = Exclude<AppAction, 'wake-orchestrator' | 'continue-session'>

/** A line of the Assistant's journal: an action that reached main, the item that caused it, and what came of it. */
export interface AssistantActionEntry {
  at: number
  action: MainAction
  item: AttentionItem
  /** The mode of the action in the item's duty that let it go (`self` or `pre-approved`), or the mode it may not have that was refused. */
  mode: DutyActionMode
  outcome: 'done' | 'refused'
  /** What main's function answered: what it did, or why it refused. */
  text: string
}

/** The line of the Assistant's journal (ticket 08's) of an action done by main's own function at the Assistant's request. */
export function actionJournalLineOf(entry: AssistantActionEntry): ActionJournalLine {
  return {
    at: entry.at,
    action: entry.action,
    by: 'assistant',
    item: entry.item.id,
    duty: entry.item.duty,
    projectId: entry.item.projectId,
    itemKind: entry.item.kind,
    itemText: entry.item.text,
    mode: entry.mode,
    sessionId: null,
    outcome: entry.outcome,
    detail: redactSecrets(entry.text),
  }
}

/** The journal of `worfy-app`'s own actions into `journal`; a line that cannot be written is logged, the action stands. */
export function journalTo(journal: ActionJournal, log: (message: string, error: unknown) => void = (message, error) => console.warn(message, error)): (entry: AssistantActionEntry) => void {
  return (entry) => {
    try {
      journal.append(actionJournalLineOf(entry))
    } catch (error) {
      log('[assistant] a line of the journal of actions could not be written', error)
    }
  }
}

/**
 * The closed list as `worfy-app` reaches it: the one `current` answers now (ticket 08's appClosedList()), or a refusal
 * while none runs — the Assistant is off.
 */
export function closedListOf(current: () => ClosedListSeam | null): ClosedListSeam {
  return {
    act: (request) => current()?.act(request) ?? { ok: false, reason: 'the closed list of actions is not running: the Assistant is off', line: {} },
  }
}

/** What the server reads and calls; the app's parts in the app (appWorfyAppDeps), stand-ins in tests. */
export interface WorfyAppDeps {
  now(): number
  /** This Machine and the Linked machines but `partner`, with their Projects; a Linked machine with what waits there, read afresh. */
  machines(): Promise<readonly AppMachine[]>
  /** The other Machine of the pair; null, or absent: none. */
  partner?(): AppPartner | null
  /** This Machine's Projects. An action or a Prepare may name one of them, or one of `partner`. */
  projects(): readonly { id: string; name: string }[]
  /** The items of the attention core, every scope of this Machine that can be read, and those of `partner`. */
  items(): readonly AttentionItem[]
  /** The Projects the last items() left out, for their items could not be read; null: the Machine's own. None, when absent. */
  leftOut?(): readonly (string | null)[]
  /** The name of the site of an item, when more than one is read (worfy-polish 564); never, when absent. */
  siteOf?(item: AttentionItem): string | null
  /** Closes an open item of the attention core by the Assistant, with why (AttentionCore.close; worfy-polish 172). */
  closeItem(item: AttentionItem, why: string): void
  duties: { look(items: readonly AttentionItem[], options?: { countShown?: boolean }): DutyLook }
  workflow(projectId: string): Promise<Pick<WorkflowModel, 'epics' | 'tickets' | 'error'>>
  /** The PR inbox of a Project; null when it has none. */
  prInbox(projectId: string): PrInboxSnapshot | null
  sessionTail(sessionId: string, lines: number): Promise<readonly TailLine[]>
  /** The newest runs of a Project, newest first, each its journal's events. */
  autopilotRuns(projectId: string, runs: number): Promise<readonly (readonly JournalEvent[])[]>
  limits(): LimitsState
  proposals: Pick<ProposalBook, 'list' | 'create' | 'update' | 'remove'>
  closedList: ClosedListSeam
  /** autopilot_start's starter: asks the person in the Start Autopilot dialog first. */
  autopilotStart: AutopilotStarter
  /** The Assistant's own Session: the one autopilot_start's dialog names. */
  sessionId(): string | null
  /** Writes a line of the Assistant's journal for autopilot-start; the closed list writes its own. */
  journal(entry: AssistantActionEntry): void
  /** The feature pages of the build, English and Russian (ticket 17). */
  featurePages(): Promise<readonly FeaturePageFile[]>
  /** The language of the Guide: the person's choice, else the system's. The Assistant speaks it. */
  guideLanguage(): GuideLanguage
  /** The build version `<semver>+<SHA>`, whose commit a page's link names; null when not known. */
  buildVersion(): string | null
  /** The Assistant's part of its memory file (ticket 10): commitments and the user's answers. */
  memory: Pick<SessionMemory, 'note' | 'forget'>
  /** The Schedules of this Machine, to read (worfy-schedules ticket 09); absent: the Schedules tools refuse. */
  schedules?: AppSchedules
}

/**
 * The Schedules as the tools read them: only reading functions, those of the store (src/main/schedules/store.ts) and
 * projectOf. No tool makes, changes or deletes a Schedule: the person's click on a card does, through the window's own
 * channels.
 */
export interface AppSchedules {
  list(): readonly Schedule[]
  stateOf(schedule: Schedule): ScheduleState
  /** The runs of a Schedule, newest first. */
  history(id: string): readonly ScheduledRun[]
  /** What the check of an Accept reads of a Project (src/shared/schedules/acceptance.ts); undefined: this Machine has none of this id. */
  projectOf(id: string): Promise<AcceptProject | undefined>
}

/** A refusal the agent reads; anything else thrown is answered the same way. */
class ToolError extends Error {
  /** `reason`: text worfy did not write that the refusal rests on; answered beside the message as data. */
  constructor(
    message: string,
    readonly reason?: OutsideText,
  ) {
    super(message)
  }
}

const DEFAULT_TAIL_LINES = 20
/** The pages features_search answers without a limit. */
const DEFAULT_FEATURE_HITS = 5
/** The most events of one run an answer carries: the newest. */
const RUN_EVENTS_MAX = 40
/** The keys every journal event has, answered beside its details. */
const RUN_KEYS: ReadonlySet<string> = new Set(['at', 'kind', 'run', 'project', 'epic'])

const iso = (ms: number): string => new Date(ms).toISOString()

/** `ms` on the wall clock of `timeZone`, `YYYY-MM-DDTHH:MM <timeZone>`: a Schedule's date as its rule names it, so the Assistant repeats it and never converts it. */
function wallDate(ms: number, timeZone: string): string {
  const part: Record<string, string> = {}
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  for (const { type, value } of format.formatToParts(ms)) part[type] = value
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute} ${timeZone}`
}

/** Every string of `value` with its secrets hidden; keys and shape as they were. */
function redacted(value: unknown): unknown {
  if (typeof value === 'string') return redactSecrets(value)
  if (Array.isArray(value)) return value.map(redacted)
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, redacted(inner)]))
  return value
}

const text = (value: unknown, isError = false): McpToolResult => ({ content: [{ type: 'text', text: typeof value === 'string' ? redactSecrets(value) : JSON.stringify(redacted(value)) }], ...(isError ? { isError: true } : {}) })

const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

/**
 * The id the agent knows an item by: worfy's own, made from the core's. The core's id holds its subject's id, and the
 * subject of a message of Slack or Jira is the message's id as the Haiku check wrote it — free text (ticket 11). The
 * server finds the item again by making the id of each one (itemOfPublicId); main keeps the core's id.
 */
export const publicItemId = (id: string): string => `item-${digest(id)}`

/** The id the agent knows an item of a Linked machine by: its own, so it never names an item of this Machine. */
export const linkedItemId = (machineId: string, id: string): string => `linked-${digest(`${machineId}\n${id}`)}`

/** Text a Linked machine sent — a Project's name, a duty's title, its refusal: data, with the Machine as its author. */
const fromLinked = (machine: { readonly name: string }, text: string): OutsideText => outsideText(text, 'linked machine', machine.name)

/** An item of a Linked machine as the agent reads it: read-only, every word of it as outside text. */
function linkedItemView(machine: AppMachine, item: LinkedItem) {
  const author = item.outside?.author ?? null
  const block = (text: string): OutsideText => outsideText(text, item.source, author)
  return {
    id: linkedItemId(machine.id, item.id),
    readOnly: true,
    projectId: item.projectId,
    projectName: item.projectName === null ? null : fromLinked(machine, item.projectName),
    source: item.source,
    kind: item.kind,
    duty: item.duty === null ? null : fromLinked(machine, item.duty),
    urgent: item.urgent,
    startedAt: iso(item.startedAt),
    lastAt: iso(item.lastAt),
    subject: { kind: item.subject.kind, label: block(item.subject.label) },
    text: block(item.title),
    ...(item.outside === null ? {} : { message: { at: item.outside.at, url: block(item.outside.url) } }),
  }
}

/** A subject's id as the agent reads it: a message's id is a source's text, so worfy makes one of its own. */
const subjectId = (subject: AttentionItem['subject']): string => (subject.kind === 'message' ? `message-${digest(subject.id)}` : subject.id)

/** An item as the agent reads it: what the core and the duties say, the outside text in blocks. */
function itemView(item: AttentionItem, actions: DutyLook['shown'][number]['proposals']) {
  const message = item.message
  // A message of a source names its own source and author; the core's other items have no author it knows.
  const source = message?.source ?? item.source
  const author = message?.author ?? null
  const block = (text: string): OutsideText => outsideText(text, source, author)
  return {
    id: publicItemId(item.id),
    projectId: item.projectId,
    source: item.source,
    kind: item.kind,
    state: item.state,
    duty: item.duty,
    startedAt: iso(item.startedAt),
    lastAt: iso(item.lastAt ?? item.startedAt),
    events: item.events,
    subject: { kind: item.subject.kind, id: subjectId(item.subject), label: block(item.subject.label) },
    text: block(item.text),
    ...(message === undefined
      ? {}
      : {
          message: {
            at: message.at,
            url: block(message.url),
            concernsUser: message.concernsUser,
            urgent: message.urgent,
            project: message.project === null ? null : block(message.project),
            ticket: message.ticket === null ? null : block(message.ticket),
          },
        }),
    ...(item.pr === undefined ? {} : { pr: { repo: item.pr.repo, number: item.pr.number, title: outsideText(item.pr.title, 'github') } }),
    // An action's text may quote the item (`Open <label>`): a block too.
    actions: actions.map((each) => ({ action: each.action, mode: each.mode, text: block(each.text) })),
  }
}

/** The most characters of an item's title in its short record: the whole text is read with full: true. */
export const ITEM_TITLE_MAX = 300

/**
 * `value` with its secrets hidden, then cut to `max`: hidden first, since a token the cut splits no longer matches
 * redactSecrets, and its head would leave in the answer.
 */
const cut = (value: string, max: number): string => {
  const clean = redactSecrets(value)
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

/**
 * An item as items_list lists it and the first message of a Session names it (worfy-polish ticket 164): short, its
 * title cut, no link, no text of its actions. `actions` — each action of its duty with its mode — when the caller knows
 * them; the first message gives none.
 */
export function compactItemView(item: AttentionItem, actions?: DutyLook['shown'][number]['proposals']) {
  return {
    id: publicItemId(item.id),
    projectId: item.projectId,
    source: item.source,
    kind: item.kind,
    state: item.state,
    urgent: isUrgentItem(item),
    duty: item.duty,
    startedAt: iso(item.startedAt),
    lastAt: iso(item.lastAt ?? item.startedAt),
    subject: { kind: item.subject.kind, id: subjectId(item.subject) },
    ...(item.pr === undefined ? {} : { pr: { repo: item.pr.repo, number: item.pr.number } }),
    title: outsideText(cut(item.text, ITEM_TITLE_MAX), item.message?.source ?? item.source, item.message?.author ?? null),
    ...(actions === undefined ? {} : { actions: actions.map((each) => ({ action: each.action, mode: each.mode })) }),
  }
}

/** The site of an item, beside its source: two sites may have an issue of the same key (worfy-polish 564). */
const siteField = (site: string | null): { site?: string } => (site === null ? {} : { site })

/** The record of an item the first message of a Session carries: its short record, secrets hidden. */
export const wakeItemRecord = (item: AttentionItem, site: string | null = null): { id: string } => redacted({ ...compactItemView(item), ...siteField(site) }) as { id: string }

/** An item of a Linked machine, short: read-only, its title cut, as outside text. */
function compactLinkedItemView(machine: AppMachine, item: LinkedItem) {
  return {
    id: linkedItemId(machine.id, item.id),
    readOnly: true,
    machine: machine.name,
    projectId: item.projectId,
    source: item.source,
    kind: item.kind,
    urgent: item.urgent,
    startedAt: iso(item.startedAt),
    lastAt: iso(item.lastAt),
    subject: { kind: item.subject.kind },
    title: outsideText(cut(item.title, ITEM_TITLE_MAX), item.source, item.outside?.author ?? null),
  }
}

/** The states items_list takes without ids: the duties show new and seen items only. */
const LISTED_STATES: ReadonlySet<string> = new Set(['open', 'all', 'new', 'seen'])

/** One item of the listing of items_list: what its filters and its order read, and its two views. */
interface ListedItem {
  id: string
  projectId: string | null
  kind: string
  /** null: an item of a Linked machine, which waits there, so it is open. */
  state: AttentionItem['state'] | null
  urgent: boolean
  lastAt: number
  compact(): unknown
  full(): unknown
}

/** Why nothing may be done on the other Machine of the pair now. */
const NO_ACTION_THERE: Readonly<Record<Exclude<PartnerAccess, 'full'>, (name: string) => string>> = {
  'read-only': (name) => `${name} gives this Machine Read only access: its Projects are read-only`,
  off: (name) => `the access ${name} gives this Machine is Off: nothing is done in its Projects`,
  offline: (name) => `${name} is offline: nothing is done in its Projects until it is connected`,
  unknown: (name) => `${name} has not said yet what this Machine may do in its Projects: try again in a moment`,
}

const commentView = (comment: PrInboxComment) => ({ author: comment.author, at: comment.createdAt, url: comment.url, body: outsideText(comment.body, 'github', comment.author) })

type Handlers = { [Name in AppToolName]: (args: AppToolArgs[Name]) => Promise<unknown> | unknown }

function handlers(deps: WorfyAppDeps): Handlers {
  const partner = (): AppPartner | null => deps.partner?.() ?? null
  /** The other Machine of the pair, when the Project is one of it. */
  const partnerOf = (projectId: string | null): AppPartner | null => {
    const there = partner()
    return there?.projects.some((project) => project.id === projectId) === true ? there : null
  }
  /** Refuses what would act on `there` unless it gives Full access now; its own main checks that again. */
  const fullAccess = (there: AppPartner, what: string): void => {
    if (there.access !== 'full') throw new ToolError(`${NO_ACTION_THERE[there.access](there.name)}. ${what}`)
  }
  /** What the agent reads of an item beside the item: its site when there are several, and the other Machine of the pair, when the item is there. */
  const placeOf = (item: AttentionItem): { site?: string; machine?: string; access?: PartnerAccess; readOnly?: boolean } => {
    const there = partnerOf(item.projectId)
    const site = siteField(deps.siteOf?.(item) ?? null)
    return there === null ? site : { ...site, machine: there.name, access: there.access, readOnly: there.access !== 'full' }
  }
  const isOwn = (projectId: string): boolean => deps.projects().some((project) => project.id === projectId)
  const ownProject = (projectId: string, what: string): void => {
    if (isOwn(projectId)) return
    const there = partnerOf(projectId)
    if (there !== null) throw new ToolError(`${what}: ${projectId} is a Project of ${there.name}, and the user confirms it there. Start it on ${there.name}.`)
    throw new ToolError(`${what}: ${projectId} is not a Project of this Machine. The Projects of a Linked machine that has its own Assistant are read-only.`)
  }
  const linkedMachines = async (): Promise<AppMachine[]> => (await deps.machines()).filter((machine) => !machine.thisMachine)
  /** A read of a Project this Machine does not have: refused, with the Linked machine it is of when it is one's. */
  const readableProject = async (projectId: string): Promise<void> => {
    if (isOwn(projectId)) return
    const there = partnerOf(projectId)
    if (there !== null) throw new ToolError(`${projectId} is a Project of ${there.name}: read what waits there with items_list; its workflow, PRs, runs and Schedules are read on that machine.`)
    const machine = (await linkedMachines()).find((each) => each.projects.some((project) => project.id === projectId))
    if (machine === undefined) throw new ToolError(`${projectId} is not a Project of this Machine: projects_list lists them`)
    throw new ToolError(`${projectId} is a Project of the Linked machine ${machine.name}: read what waits there with items_list; its workflow, PRs, runs and Schedules are read on that machine.`)
  }
  /**
   * Why the PR inbox holds no row of a PR: it is off, its last read failed or waits, it was never read, the PR's
   * details did not read, or the search gave a full page and more PRs may be open. Only an inbox whose whole search
   * did not find the PR says that it is not an open one of it.
   */
  const missingPr = (snapshot: PrInboxSnapshot, repo: string, number: number): ToolError => {
    const inbox = `the PR inbox of ${snapshot.projectId}`
    const unknown = `so worfy cannot tell whether ${repo}#${number} is open`
    if (!snapshot.enabled) return new ToolError(`${inbox} is off, ${unknown}: the Project's settings turn it off, or none of its repositories is on GitHub`)
    if (snapshot.error !== null) return new ToolError(`${inbox} could not be read last time, ${unknown}`, outsideText(snapshot.error, 'github'))
    if (snapshot.readAt === null) return new ToolError(`${inbox} is not read yet, ${unknown}: try again in a few minutes`)
    if (snapshot.search?.found.includes(`${repo}#${number}`.toLowerCase()) === true) return new ToolError(`${repo}#${number} is an open PR of ${inbox}, but its threads and comments are not read: try again in a few minutes`)
    if (snapshot.search?.complete !== true) return new ToolError(`the last search of ${inbox} gave as many PRs as one page holds and ${repo}#${number} is not among them, ${unknown}`)
    return new ToolError(`${repo}#${number} is not an open PR of ${inbox}`)
  }
  /** An id of an item of a Linked machine (linkedItemId): refused, with the Machine; anything else goes on. */
  const refuseLinkedItem = async (id: string, what: string): Promise<void> => {
    if (!id.startsWith('linked-')) return
    for (const machine of await linkedMachines()) {
      if (machine.items.some((item) => linkedItemId(machine.id, item.id) === id)) {
        throw new ToolError(`Item ${id} waits on the Linked machine ${machine.name}: its Projects are read-only, and its own Assistant keeps them. ${what}`)
      }
    }
  }
  /** The core's id of the item the agent names by its id (publicItemId), to propose a step on. */
  const itemOfPublicId = (id: string): string => {
    const found = deps.items().find((item) => publicItemId(item.id) === id)
    if (found === undefined) throw new ToolError(`No item ${id}: items_list lists them`)
    const there = partnerOf(found.projectId)
    if (there !== null) fullAccess(there, 'Propose without item, and tell the user it waits there. Nothing was kept.')
    return found.id
  }
  /** A proposal as the agent reads it: its item by worfy's id. */
  const proposalView = (proposal: AssistantProposal): AssistantProposal => ({ ...proposal, item: proposal.item === null ? null : publicItemId(proposal.item) })
  /** The text a proposal keeps: its secrets hidden before it is kept, so what the user sees is what was answered. */
  const clean = <T extends { title?: string | undefined; why?: string | undefined; prepare?: { projectId: string; text: string } | null | undefined }>(draft: T): T => ({
    ...draft,
    ...(draft.title === undefined ? {} : { title: redactSecrets(draft.title) }),
    ...(draft.why === undefined ? {} : { why: redactSecrets(draft.why) }),
    ...(draft.prepare === undefined || draft.prepare === null ? {} : { prepare: { projectId: draft.prepare.projectId, text: redactSecrets(draft.prepare.text) } }),
  })
  const checkPrepare = (prepare: { projectId: string } | null | undefined): void => {
    if (prepare === undefined || prepare === null) return
    const there = partnerOf(prepare.projectId)
    if (there === null) ownProject(prepare.projectId, 'A Session is prepared only in a Project of this Machine')
    else fullAccess(there, 'No Session was prepared.')
  }

  const schedulesHere = (): AppSchedules => {
    if (deps.schedules === undefined) throw new ToolError('The Schedules cannot be read here. Nothing was proposed.')
    return deps.schedules
  }
  /** The rule as main checks it whole (worfy-schedules ticket 02), or the refusal the Assistant reads. */
  const checkedRule = (rule: unknown): RecurrenceRule => {
    const parsed = parseRule(rule)
    if (!parsed.ok) throw new ToolError(`The rule is refused: ${parsed.error}. Nothing was proposed.`)
    return parsed.rule
  }
  /** The next dates of a rule after `after`, counted by main: the Assistant never counts them (the spec, its section on the recurrence rule). */
  const nextDates = (rule: RecurrenceRule, after: number): string[] => nextOccurrences(rule, after, NEXT_RUNS).map((ms) => wallDate(ms, rule.timeZone))
  /** The Project's private skills a run on Claude Code gets, as a prompt calls them (worfy-polish ticket 369); nothing when it has none. */
  const skillsAnswer = (project: AcceptProject | undefined): { skills?: string[] } => {
    const names = project?.place?.ok === true ? (project.place.skills ?? []) : []
    return names.length === 0 ? {} : { skills: names.map((name) => `/${name}`) }
  }
  /**
   * Refuses a card whose Accept could not go: the check of the card and the editor, so the Assistant tells the user the
   * same reason. Answers what else the Assistant should know of the Project: its skills, and that Codex does not have them.
   */
  const refuseUnacceptable = async (fields: ScheduleFields, click: ScheduleClick): Promise<{ skills?: string[]; warning?: string }> => {
    const project = click.accepts ? await schedulesHere().projectOf(fields.projectId) : undefined
    const reason = scheduleRefusal({ ...fields, next: { ok: true, dates: nextOccurrences(fields.rule, deps.now(), 1) } }, project, click)
    if (reason !== null) throw new ToolError(`The user could not accept this schedule: ${reason} Nothing was proposed; tell the user why.`)
    const warning = codexSkillsLine(fields, project?.place ?? null)
    return { ...skillsAnswer(project), ...(warning === null ? {} : { warning }) }
  }

  /**
   * Runs autopilot-start through main's function; a refusal of main is journaled and answered as the refusal. (The
   * closed list journals its own actions.) A mode the action may not have (DUTY_ACTION_ALLOWED_MODES) that came around
   * Duties.configure and the memory file is refused and journaled before anything runs (ticket 24).
   */
  const act = async (args: AppToolArgs['action_run'] & { action: MainAction }, item: AttentionItem, mode: DutyActionMode): Promise<string> => {
    if (!dutyActionModeAllowed(args.action, mode)) {
      const reason = `The mode of ${args.action} in the duty ${item.duty} is ${mode}, which ${args.action} may not have: propose it with proposal_create and let the user decide. Nothing was done.`
      deps.journal({ at: deps.now(), action: args.action, item, mode, outcome: 'refused', text: reason })
      throw new ToolError(reason)
    }
    const run = (): Promise<string> => {
      if (args.epic === undefined) throw new ToolError('autopilot-start needs epic: the Epic the dialog offers to run')
      return deps.autopilotStart({ projectId: item.projectId!, epic: args.epic, session: deps.sessionId(), assistant: true })
    }
    let done: string
    try {
      done = await run()
    } catch (error) {
      if (error instanceof ToolError) throw error
      const reason = error instanceof Error ? error.message : String(error)
      deps.journal({ at: deps.now(), action: args.action, item, mode, outcome: 'refused', text: reason })
      throw new ToolError(reason)
    }
    deps.journal({ at: deps.now(), action: args.action, item, mode, outcome: 'done', text: done })
    return done
  }

  return {
    projects_list: async () => {
      const machines = (await deps.machines()).map((machine) => ({
        name: machine.name,
        thisMachine: machine.thisMachine,
        readOnly: !machine.thisMachine,
        problem: machine.problem === null ? null : fromLinked(machine, machine.problem),
        // A Linked machine's names came over the link: data.
        projects: machine.projects.map((project) => ({ id: project.id, name: machine.thisMachine ? project.name : fromLinked(machine, project.name) })),
      }))
      const there = partner()
      if (there === null) return { machines }
      const shared = { name: there.name, thisMachine: false, sharesAssistant: true, access: there.access, readOnly: there.access !== 'full', problem: null, projects: there.projects.map((project) => ({ id: project.id, name: fromLinked(there, project.name) })) }
      return { machines: [...machines.filter((machine) => machine.thisMachine), shared, ...machines.filter((machine) => !machine.thisMachine)] }
    },

    // The Assistant's reads count nothing as shown: only what the user saw does (worfy-assistant ticket 14, assistant.shown).
    // One listing of this Machine's items and the Linked machines', in pages that stay well below the size Claude Code
    // saves to a file (worfy-polish ticket 164, CLAUDE_CODE_RESULT_TO_FILE_CHARS).
    items_list: async (args) => {
      if (args.full === true && args.ids === undefined) throw new ToolError('full: true reads only the items named by ids: list them, then read the ones you need with ids and full: true.')
      // Without ids the listing is what the duties show, new and seen items only: another state would always answer none.
      if (args.ids === undefined && args.state !== undefined && !LISTED_STATES.has(args.state)) {
        throw new ToolError(`state ${args.state} reads only the items named by ids: without ids the list holds what the duties show now, new and seen items. Use open, all, new or seen, or name the items by ids.`)
      }
      const wanted = args.ids === undefined ? null : new Set(args.ids)
      const shown = deps.duties.look(deps.items(), { countShown: false }).shown
      const shownOf = new Map(shown.map((each) => [each.item.id, each]))
      // With ids, any item of the core: one a wake handed over may be one no duty shows (a Session that ended its turn).
      const own = wanted === null ? shown.map((each) => each.item) : deps.items().filter((item) => wanted.has(publicItemId(item.id)))
      const leftOut = deps.leftOut?.() ?? []
      const machines = await linkedMachines()
      const listed: ListedItem[] = [
        ...own.map((item): ListedItem => {
          const actions = shownOf.get(item.id)?.proposals ?? []
          return {
            id: publicItemId(item.id),
            projectId: item.projectId,
            kind: item.kind,
            state: item.state,
            urgent: isUrgentItem(item),
            lastAt: item.lastAt ?? item.startedAt,
            compact: () => ({ ...compactItemView(item, actions), ...placeOf(item) }),
            full: () => ({ ...itemView(item, actions), ...placeOf(item) }),
          }
        }),
        ...machines.flatMap((machine) =>
          machine.items
            .filter((item) => wanted === null || wanted.has(linkedItemId(machine.id, item.id)))
            .map(
              (item): ListedItem => ({
                id: linkedItemId(machine.id, item.id),
                projectId: item.projectId,
                kind: item.kind,
                state: null,
                urgent: item.urgent,
                lastAt: item.lastAt,
                compact: () => compactLinkedItemView(machine, item),
                full: () => ({ ...linkedItemView(machine, item), machine: machine.name }),
              }),
            ),
        ),
      ]
      const state = args.state ?? (wanted === null ? 'open' : 'all')
      const stateMatches = (each: ListedItem): boolean => {
        if (state === 'all') return true
        if (each.state === null) return state === 'open'
        return state === 'open' ? OPEN_STATES.includes(each.state) : each.state === state
      }
      const matching = listed
        .filter((each) => stateMatches(each) && (args.project === undefined || each.projectId === args.project) && (args.kind === undefined || each.kind === args.kind))
        // Urgent first, then the newest; the id keeps the order of the pages the same between calls.
        .sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.lastAt - a.lastAt || a.id.localeCompare(b.id))
      const found = new Set(listed.map((each) => each.id))
      const missing = args.ids?.filter((each) => !found.has(each)) ?? []
      const answer = (items: unknown[], nextCursor: string | null) => ({
        total: matching.length,
        nextCursor,
        items,
        ...(missing.length === 0 ? {} : { missing }),
        ...(leftOut.length === 0 ? {} : { notRead: leftOut.map((projectId) => ({ projectId, problem: 'Its items could not be read now: some that wait may be missing here.' })) }),
        linked: machines.map((machine) => ({ machine: machine.name, readOnly: true, problem: machine.problem === null ? null : fromLinked(machine, machine.problem), waiting: machine.items.length })),
      })
      // A page ends at its limit, or before the answer would pass its size; it holds one item at least.
      const start = Math.min(Number(args.cursor ?? '0'), matching.length)
      const page: unknown[] = []
      let size = JSON.stringify(redacted(answer([], String(matching.length)))).length
      for (const each of matching.slice(start, start + (args.limit ?? ITEMS_LIST_LIMIT_DEFAULT))) {
        const view = redacted(args.full === true ? each.full() : each.compact())
        const more = JSON.stringify(view).length + 1
        if (page.length > 0 && size + more > ITEMS_LIST_ANSWER_MAX_CHARS) break
        page.push(view)
        size += more
      }
      const end = start + page.length
      return answer(page, end < matching.length ? String(end) : null)
    },

    workflow_read: async ({ projectId, epic }) => {
      await readableProject(projectId)
      const model = await deps.workflow(projectId)
      const tickets = model.tickets.filter((ticket) => (epic === undefined ? ticket.state !== 'done' : ticket.epic === epic))
      return {
        projectId,
        error: model.error === null ? null : outsideText(model.error.message, 'workflow'),
        epics: model.epics.filter((each) => epic === undefined || each.epic === epic).map((each) => ({ epic: each.epic, title: each.title === null ? null : outsideText(each.title, 'workflow') })),
        tickets: tickets.map((ticket) => ({
          epic: ticket.epic,
          num: ticket.num,
          title: outsideText(ticket.title, 'workflow'),
          state: ticket.state,
          pr: ticket.pr ?? null,
          blockedBy: ticket.blockedNums,
          blockedReason: ticket.blockedReason == null ? null : outsideText(ticket.blockedReason, 'workflow'),
          waits: ticket.waits == null ? null : outsideText(ticket.waits, 'workflow'),
        })),
      }
    },

    pr_threads_read: async ({ projectId, repo, number }) => {
      await readableProject(projectId)
      const snapshot = deps.prInbox(projectId)
      if (snapshot === null) throw new ToolError(`Project ${projectId} has no PR inbox`)
      const row = snapshot.groups.flatMap((group) => group.rows).find((each) => each.repo.toLowerCase() === repo.toLowerCase() && each.number === number)
      if (row === undefined) throw missingPr(snapshot, repo, number)
      return {
        repo: row.repo,
        number: row.number,
        url: row.url,
        author: row.author,
        title: outsideText(row.title, 'github', row.author),
        // A path is the PR author's text too.
        threads: row.threads.map((thread) => ({ path: thread.path === null ? null : outsideText(thread.path, 'github', row.author), line: thread.line, resolved: thread.isResolved, outdated: thread.isOutdated, comments: thread.comments.map(commentView) })),
        comments: row.comments.map(commentView),
      }
    },

    session_tail_read: async ({ sessionId, lines }) => ({
      sessionId,
      lines: (await deps.sessionTail(sessionId, lines ?? DEFAULT_TAIL_LINES)).map((line) => ({ at: line.at, who: line.who, text: outsideText(line.text, 'session', `Session ${sessionId} · ${line.who}`) })),
    }),

    autopilot_runs_read: async ({ projectId, runs }) => {
      await readableProject(projectId)
      return {
        runs: (await deps.autopilotRuns(projectId, runs ?? 1)).flatMap((events) => {
          const first = events[0]
          if (first === undefined) return []
          return [
            {
              run: first.run,
              epic: first.epic,
              startedAt: first.at,
              events: events.slice(-RUN_EVENTS_MAX).map((event) => {
                const { at, kind } = event
                const details = Object.fromEntries(Object.entries(event).filter(([key]) => !RUN_KEYS.has(key)))
                return { at, kind, details: Object.keys(details).length === 0 ? null : outsideText(JSON.stringify(details), 'autopilot', 'Autopilot journal') }
              }),
            },
          ]
        }),
      }
    },

    limits_read: () => ({
      windows: Object.fromEntries(Object.entries(deps.limits().windows).map(([name, window]) => [name, { utilization: window.utilization, resetsAt: window.resetsAt === null ? null : iso(window.resetsAt * 1000), status: window.status }])),
    }),

    // The pages are worfy's own text, shipped in the build: not outside text. They pass redactSecrets like every answer.
    features_search: async ({ query, limit }) => {
      const options = { language: deps.guideLanguage(), version: deps.buildVersion() }
      return { guideLanguage: options.language, results: searchFeaturePages(await deps.featurePages(), query, limit ?? DEFAULT_FEATURE_HITS, options) }
    },

    features_read: async ({ page, section }) => {
      const files = await deps.featurePages()
      try {
        return readFeaturePage(files, page, section, { language: deps.guideLanguage(), version: deps.buildVersion() })
      } catch (error) {
        if (error instanceof FeaturePageMissing) throw new ToolError(error.message)
        throw error
      }
    },

    proposals_list: () => ({ proposals: deps.proposals.list().map(proposalView) }),

    proposal_create: async (args) => {
      if (args.item !== undefined) await refuseLinkedItem(args.item, 'Propose without item, and tell the user it waits there. Nothing was kept.')
      const item = args.item === undefined ? null : itemOfPublicId(args.item)
      checkPrepare(args.prepare)
      // A change of the settings is only kept for its card «before → after»: the user's Apply in the window applies it
      // (worfy-assistant ticket 15). One that could never apply is refused now, not at the user's click.
      if (args.change !== undefined) {
        const problems = dutyChangeProblems(args.change, deps.duties.look([], { countShown: false }).duties)
        if (problems.length > 0) throw new ToolError(`The change cannot apply: ${problems.join('; ')}. Nothing was proposed.`)
      }
      const draft = clean({ title: args.title, why: args.why, prepare: args.prepare ?? null })
      return { proposal: proposalView(deps.proposals.create({ title: draft.title, why: draft.why, item, prepare: draft.prepare, ...(args.change === undefined ? {} : { change: args.change }) })) }
    },

    proposal_update: (args) => {
      checkPrepare(args.prepare)
      const { id, ...change } = clean(args)
      try {
        return { proposal: proposalView(deps.proposals.update(id, change)) }
      } catch (error) {
        throw new ToolError(error instanceof Error ? error.message : String(error))
      }
    },

    // With why, the Assistant read that it is done: kept closed with that why (worfy-polish 172), not removed.
    proposal_remove: ({ id, why }) => {
      try {
        deps.proposals.remove(id, ...(why === undefined ? [] : [{ by: 'assistant' as const, why: redactSecrets(why.trim()) }]))
      } catch (error) {
        throw new ToolError(error instanceof Error ? error.message : String(error))
      }
      return { removed: id }
    },

    // Only what worfy cannot check again itself (ASSISTANT_RECHECKED_SOURCES); no line of the journal of actions: the
    // closed item with its why is the trace (owner's decision 2026-11-28).
    item_close: async ({ id, why }) => {
      await refuseLinkedItem(id, 'Nothing was closed.')
      const item = deps.items().find((each) => publicItemId(each.id) === id)
      if (item === undefined) throw new ToolError(`No item ${id}: items_list lists them. Nothing was closed.`)
      if (!ASSISTANT_RECHECKED_SOURCES.includes(item.source)) {
        throw new ToolError(`Item ${id} is of ${item.source}: worfy re-checks such items itself and closes them when their cause goes. Only items of ${ASSISTANT_RECHECKED_SOURCES.join(', ')} are closed with item_close. Nothing was closed.`)
      }
      if (!OPEN_STATES.includes(item.state)) throw new ToolError(`Item ${id} is not open (${item.state}). Nothing was closed.`)
      // Hidden first, then cut: a hidden secret may make the line longer than the item keeps.
      const line = redactSecrets(why.trim()).slice(0, ITEM_CLOSE_WHY_MAX)
      const there = partnerOf(item.projectId)
      if (there !== null) {
        fullAccess(there, 'Nothing was closed.')
        await there.close(item, line)
        return { closed: id, machine: there.name }
      }
      deps.closeItem(item, line)
      return { closed: id }
    },

    action_run: async (args) => {
      const shown = deps.duties.look(deps.items(), { countShown: false }).shown.find((each) => publicItemId(each.item.id) === args.item)
      if (shown === undefined) await refuseLinkedItem(args.item, 'Nothing was done.')
      if (shown === undefined) throw new ToolError(`No item ${args.item} is shown now: items_list lists the items you may act on. Nothing was done.`)
      const there = partnerOf(shown.item.projectId)
      if (there !== null) {
        if (args.action === 'autopilot-start') ownProject(shown.item.projectId!, 'Autopilot starts only in a Project of this Machine')
        fullAccess(there, 'Nothing was done.')
      }
      const proposal = shown.proposals.find((each) => each.action === args.action)
      if (proposal === undefined) throw new ToolError(`The duty ${shown.duty} has no action ${args.action} for item ${args.item}. Nothing was done.`)
      if (proposal.mode === 'ask') throw new ToolError(`The mode of ${args.action} in the duty ${shown.duty} is ask: propose it with proposal_create and let the user decide. Nothing was done.`)
      if (proposal.mode === 'hand-over') throw new ToolError(`The mode of ${args.action} in the duty ${shown.duty} is hand-over: the user does it; tell them. Nothing was done.`)
      const item = shown.item
      if (item.projectId === null && args.action !== 'wake-orchestrator' && args.action !== 'continue-session') throw new ToolError(`${args.action} needs an item of a Project. Nothing was done.`)
      if (item.projectId !== null && there === null) ownProject(item.projectId, `${args.action} is done only in a Project of this Machine`)
      if (args.action === 'wake-orchestrator' || args.action === 'continue-session') {
        // main checks again, sends its own text and writes the journal line itself: that of the Project's Machine.
        const result = there === null ? await deps.closedList.act({ action: args.action, itemId: item.id, by: 'assistant' }) : await there.act(args.action, item.id)
        if (!result.ok) throw new ToolError(`main${there === null ? '' : ` of ${there.name}`} refused ${args.action} (${result.reason}). Nothing was sent.`)
        return { action: args.action, item: args.item, done: result.line.text ?? args.action }
      }
      return { action: args.action, item: args.item, done: await act({ ...args, action: args.action }, item, proposal.mode) }
    },

    memory_note: ({ kind, text: said, topic, due }) => {
      const clean = redactSecrets(said)
      try {
        if (kind === 'commitment') return { commitment: deps.memory.note({ kind, text: clean, due: due === undefined ? null : Date.parse(due) }) }
        if (topic === undefined) throw new ToolError('An answer needs its topic: what you asked the user about')
        return { answer: deps.memory.note({ kind, topic: redactSecrets(topic), text: clean }) }
      } catch (error) {
        throw error instanceof ToolError ? error : new ToolError(error instanceof Error ? error.message : String(error))
      }
    },

    memory_forget: ({ id }) => {
      try {
        deps.memory.forget(id)
      } catch (error) {
        throw new ToolError(error instanceof Error ? error.message : String(error))
      }
      return { forgotten: id }
    },

    // worfy-schedules ticket 09: reading; the prompt is text a person or the Assistant wrote, so it comes as data.
    schedules_list: async ({ projectId }) => {
      const store = schedulesHere()
      if (projectId !== undefined) await readableProject(projectId)
      return {
        ...(projectId === undefined ? {} : skillsAnswer(await store.projectOf(projectId))),
        schedules: store
          .list()
          .filter((schedule) => projectId === undefined || schedule.projectId === projectId)
          .map((schedule) => {
            const state = store.stateOf(schedule)
            return {
              id: schedule.id,
              name: schedule.name,
              projectId: schedule.projectId,
              vendor: schedule.vendor,
              model: schedule.model,
              prompt: outsideText(schedule.prompt, 'schedule'),
              rule: schedule.rule,
              when: describeRule(schedule.rule),
              limits: schedule.limits,
              state,
              paused: schedule.paused === null ? null : pauseReasonText(schedule.paused),
              // As the store counts the next date: one that passed unhandled is not the next one.
              next: state === 'Active' ? nextDates(schedule.rule, Math.max(schedule.handledUntil, deps.now())) : [],
              lastRuns: lastRunsOf(store, schedule.id),
            }
          }),
      }
    },

    // A card of a new Schedule: main checks the fields and counts the dates; only the person's Accept on the card makes it.
    schedule_propose: async ({ title, why, schedule }) => {
      schedulesHere()
      ownProject(schedule.projectId, 'A Schedule is proposed only in a Project of this Machine')
      const rule = checkedRule(schedule.rule)
      const fields = scheduleFieldsSchema.parse({ ...schedule, prompt: redactSecrets(schedule.prompt), rule, limits: schedule.limits ?? 'global', modelAlias: null })
      const known = await refuseUnacceptable(fields, { accepts: true, ruleChanged: true })
      const draft = clean({ title, why })
      const proposal = deps.proposals.create({ title: draft.title, why: draft.why, item: null, prepare: null, schedule: { kind: 'new', fields } })
      return { proposal: proposalView(proposal), when: describeRule(rule), next: nextDates(rule, deps.now()), ...known, accept: 'Nothing is scheduled until the user presses Accept on its card.' }
    },

    // A card «before → after»: the Schedule stays as it is until the person's click on the card.
    schedule_change_propose: async ({ title, why, id, action, fields }) => {
      const store = schedulesHere()
      const schedule = store.list().find((each) => each.id === id)
      if (schedule === undefined) throw new ToolError(`No schedule ${id}: schedules_list lists them. Nothing was proposed.`)
      let change: ScheduleChangeFields | undefined
      let known: Awaited<ReturnType<typeof refuseUnacceptable>> = {}
      if (action === 'edit') {
        const named: ScheduleChangeFields = {
          ...fields,
          ...(fields?.prompt === undefined ? {} : { prompt: redactSecrets(fields.prompt) }),
          ...(fields?.rule === undefined ? {} : { rule: checkedRule(fields.rule) }),
        }
        if (named.projectId !== undefined) ownProject(named.projectId, 'A Schedule moves only to a Project of this Machine')
        change = changedFields(schedule, named)
        if (Object.keys(change).length === 0) throw new ToolError('This edit changes nothing: name the fields that change, with their new values. Nothing was proposed.')
        known = await refuseUnacceptable(fieldsAfter(schedule, change), { accepts: consentChanges(schedule, change).length > 0, ruleChanged: change.rule !== undefined })
      } else {
        if (fields !== undefined) throw new ToolError(`${action} takes no fields. Nothing was proposed.`)
        if (action === 'pause' && schedule.paused !== null) throw new ToolError(`The schedule ${schedule.name} is already paused. Nothing was proposed.`)
        if (action === 'resume' && schedule.paused === null) throw new ToolError(`The schedule ${schedule.name} is not paused. Nothing was proposed.`)
      }
      const draft = clean({ title, why })
      const proposal = deps.proposals.create({ title: draft.title, why: draft.why, item: null, prepare: null, schedule: { kind: 'change', scheduleId: id, action, ...(change === undefined ? {} : { fields: change }) } })
      const names = new Map(deps.projects().map((project) => [project.id, project.name]))
      const rows = scheduleChangeRows({ ...schedule, state: store.stateOf(schedule) }, { action, ...(change === undefined ? {} : { fields: change }) }, (projectId) => names.get(projectId) ?? projectId)
      return {
        proposal: proposalView(proposal),
        // A prompt is text a person or the Assistant wrote: data, before and after.
        rows: rows.map((row) => (row.label === 'Prompt' ? { ...row, before: outsideText(row.before, 'schedule'), after: outsideText(row.after, 'schedule') } : row)),
        needsAccept: change === undefined ? null : needsAcceptLine(consentChanges(schedule, change)),
        ...(change?.rule === undefined ? {} : { when: describeRule(change.rule), next: nextDates(change.rule, deps.now()) }),
        ...known,
      }
    },
  }
}

/** The runs of a Schedule the list answers: the newest. */
const LAST_RUNS = 5

/** The newest runs of a Schedule; a history that cannot be read does not keep the list from the Assistant. */
function lastRunsOf(store: AppSchedules, id: string): { plannedAt: string; kind: ScheduledRun['kind']; outcome: object | null }[] {
  try {
    return store
      .history(id)
      .slice(0, LAST_RUNS)
      .map(({ plannedAt, kind, outcome }) => ({ plannedAt: iso(plannedAt), kind, outcome: outcome?.kind === 'missed' ? { ...outcome, reason: missedReasonWords(outcome.reason) } : outcome }))
  } catch {
    return []
  }
}

export type WorfyAppToolCaller = (name: AppToolName, args: unknown) => Promise<McpToolResult>

/** The tools as one function: parse the arguments, apply, answer with secrets hidden. Never throws. */
export function worfyAppToolCaller(deps: WorfyAppDeps): WorfyAppToolCaller {
  const table = handlers(deps)
  return async (name, args) => {
    const parsed = parseAppToolArgs(name, args)
    if (!parsed.success) return text(`Invalid arguments for ${name}:\n${z.prettifyError(parsed.error)}`, true)
    try {
      const handler = table[name] as (input: unknown) => unknown
      return text(await handler(parsed.data))
    } catch (error) {
      if (error instanceof ToolError && error.reason !== undefined) return text({ error: error.message, reason: error.reason }, true)
      return text(error instanceof Error ? error.message : String(error), true)
    }
  }
}

/** The server in worfy's terms. */
export function worfyAppServer(deps: WorfyAppDeps): McpServer {
  const call = worfyAppToolCaller(deps)
  return {
    name: WORFY_APP_SERVER_NAME,
    version: '1.0.0',
    tools: APP_TOOL_NAMES.map((name) => ({ name, description: appToolDescriptions[name], shape: appToolShapes[name] as z.ZodRawShape, call: (args: unknown) => call(name, args) })),
  }
}

const LANGUAGE_NAMES: Readonly<Record<GuideLanguage, string>> = { en: 'English', ru: 'Russian' }

/**
 * The agent instructions of `worfy-app`, appended to the Assistant Session's system prompt (ticket 10), and the language
 * the Assistant speaks: the Guide's (ticket 17). A new Session starts on each wake-up, so a change of the Guide's
 * language is heard from the next one.
 */
export const worfyAppInstructions = (language: GuideLanguage = 'en', full = false): string =>
  `${instructionsFor(instructions, full).trimEnd()}\n\n## Language\n\nThe user reads worfy's Guide in ${LANGUAGE_NAMES[language]}. Speak ${LANGUAGE_NAMES[language]} to the user, whatever language the text you read is in; the feature pages come in it too. The names of worfy's actions and views stay as the app shows them, in English.\n`

export interface WorfyAppRequest {
  /** The Assistant's Session: the one autopilot_start's dialog names. */
  sessionId: string | null
  /** The Chat that may do everything (worfy-polish ticket 556): its instructions name its other tools. */
  full?: boolean
}

/**
 * The server of the Assistant's Session, for Claude Code's options (ticket 10). It takes no cwd: it is the app's, and
 * answers wherever the Session runs.
 */
export async function worfyAppForSession(request: WorfyAppRequest, deps?: WorfyAppDeps): Promise<{ server: ClaudeMcpServer; instructions: string }> {
  const base = deps ?? (await appWorfyAppDeps())
  // The Session's language, taken once: its rules and its tools' pages stay in it, whatever the Guide switches to.
  const language = base.guideLanguage()
  return { server: await claudeMcpServer(worfyAppServer({ ...base, sessionId: () => request.sessionId, guideLanguage: () => language })), instructions: worfyAppInstructions(language, request.full) }
}

/**
 * The app's parts, loaded at the call: they load the attention core and the Autopilot starter, which
 * load much of main.
 */
export async function appWorfyAppDeps(): Promise<WorfyAppDeps> {
  const [
    { appNow },
    { projectStore },
    { appAttentionCore },
    { appDuties },
    { readWorkflow },
    { claudeHome, dataRoot },
    { harnessScriptEnv },
    { sharedPrInbox },
    { sharedRegistry },
    { vendorDriver },
    { VENDOR_IDS },
    { readRecentRuns },
    { appLimits },
    { appProposals },
    { appAutopilotStarter },
    { appClosedList },
    { actionJournalFile, actionJournalPath },
    { appSessionMemory },
    { appLinkedWaits },
    { scheduleStore },
    { appJoinedCore, appJoinedItems, appJoinedLeftOut, appPartnerItems },
    { appActThere, appPartner },
    { appJiraSiteOf },
  ] = await Promise.all([
      import('../clock'),
      import('../projects/store'),
      import('../assistant/core/app'),
      import('../assistant/duties/app'),
      import('../workflow/reader'),
      import('../storage/paths'),
      import('../harness/script-env'),
      import('../ipc/pr-inbox'),
      import('../agent/app-registry'),
      import('../vendors/registry'),
      import('../../shared/vendors/vendor'),
      import('../autopilot/journal'),
      import('../agent/limits'),
      import('../assistant/proposals/book'),
      import('../autopilot/chat-confirm'),
      import('../assistant/actions/app'),
      import('../assistant/actions/journal'),
      import('../assistant/session/app'),
      import('../assistant/window/app'),
      import('../schedules/store'),
      import('../assistant/home/joined-app'),
      import('../assistant/home/serve-app'),
      import('../assistant/sources/jira-sites-app'),
    ])
  const projects = (): { id: string; name: string }[] => projectStore().list().map((project) => ({ id: project.id, name: project.name }))
  return {
    now: appNow,
    // This Machine, and each Linked machine as it answers now (worfy-assistant ticket 18): read-only.
    machines: async () => [
      { id: 'this-machine', name: 'This machine', thisMachine: true, projects: projects(), items: [], problem: null },
      ...(await appLinkedWaits().refresh()).map((machine) => ({ ...machine, thisMachine: false })),
    ],
    projects,
    items: () => {
      const core = appJoinedCore()
      return core === null ? [] : appJoinedItems(core)
    },
    partner: () => {
      const there = appPartner()
      if (there === null) return null
      return {
        name: there.name,
        access: there.access,
        projects: appPartnerItems().projects(),
        act: appActThere,
        close: (item, why) => appPartnerItems().close(item.id, item.state, why),
      }
    },
    leftOut: () => appJoinedLeftOut(),
    siteOf: appJiraSiteOf,
    closeItem: (item, why) => {
      const core = appAttentionCore()
      if (core === null || core.close(item.projectId, item.id, { by: 'assistant', why }) === null) throw new Error(`The item could not be closed: the attention core is not running or the item is no longer open`)
    },
    duties: appDuties(),
    workflow: async (projectId) => (await readWorkflow({ root: projectStore().get(projectId).path, claudeHome: claudeHome(), env: harnessScriptEnv })).model,
    prInbox: (projectId) => sharedPrInbox().snapshot(projectId),
    sessionTail: async (sessionId, lines) => {
      const { sdkSessionId, cwd } = sharedRegistry().get(sessionId).info()
      if (sdkSessionId === null) return []
      for (const vendor of VENDOR_IDS) {
        const entries = await vendorDriver(vendor)
          .history.read(sdkSessionId, cwd)
          .catch(() => null)
        if (entries === null) continue
        return entries
          .filter((entry) => !entry.sidechain)
          .flatMap((entry): TailLine[] => {
            const event = entry.event
            if (event.type === 'text' && !event.synthetic) return [{ at: entry.timestamp ?? null, who: 'agent', text: event.text }]
            if (event.type === 'notice' && event.kind === 'user') return [{ at: entry.timestamp ?? null, who: 'user', text: event.text }]
            return []
          })
          .slice(-lines)
      }
      throw new Error(`The transcript of Session ${sessionId} cannot be read`)
    },
    autopilotRuns: (projectId, runs) => readRecentRuns(projectId, { limit: runs }),
    limits: () => appLimits().snapshot(),
    proposals: appProposals(),
    // The closed list of ticket 08 the Assistant started; a refusal while it is off.
    closedList: closedListOf(appClosedList),
    autopilotStart: appAutopilotStarter(),
    sessionId: () => null,
    // The Assistant's journal of ticket 08: the same file the closed list writes its lines to.
    journal: journalTo(actionJournalFile(actionJournalPath(dataRoot()), appNow)),
    memory: appSessionMemory(),
    // Only the store's reading functions are handed over: no tool can reach one that writes.
    schedules: { list: () => scheduleStore().list(), stateOf: (schedule) => scheduleStore().stateOf(schedule), history: (id) => scheduleStore().history(id), projectOf: async (id) => (await import('../schedules/app')).acceptProject(id) },
    ...(await appHelpDeps()),
  }
}

/** The feature pages of the build, read once per server on first use, the Guide's language and the build version. */
async function appHelpDeps(): Promise<Pick<WorfyAppDeps, 'featurePages' | 'guideLanguage' | 'buildVersion'>> {
  const [{ app }, { featurePagesDir, readFeaturePages }, { appSettingsStore }, { guideLanguage }, { bundledHarnessVersion }] = await Promise.all([
    import('electron'),
    import('../assistant/help/feature-pages'),
    import('../settings/store'),
    import('../../shared/guide/language'),
    import('../harness/bundled'),
  ])
  let pages: Promise<readonly FeaturePageFile[]> | undefined
  return {
    featurePages: () => (pages ??= readFeaturePages(featurePagesDir()).catch((error: unknown) => {
      pages = undefined
      throw error
    })),
    guideLanguage: () => guideLanguage(appSettingsStore().get().guideLanguage, app.getPreferredSystemLanguages()),
    // The version the Guide's links use too (main's `app.version`).
    buildVersion: () => bundledHarnessVersion() ?? app.getVersion(),
  }
}
