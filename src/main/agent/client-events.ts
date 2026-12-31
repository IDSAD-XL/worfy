// What every client of the app hears of a live Session (audit-2026-12-21 ticket 11): the one sink of `agent.event` for
// the Sessions of `agent.start` (src/main/ipc/agent.ts), of Session Nodes (app-node-sessions.ts) and of the
// Orchestrators (app-orchestrators.ts), and the same way out for a side answer.
//
// A window of this Machine gets the event as the agent gave it. A Linked machine — a client without a window
// (isRemoteCall) — gets it masked by the Session's table and the Project's detectors, as it gets the history
// (HistoryMasker, src/main/agent/session/masking.ts): the output of a tool holds what the agent read itself, which
// Masking never saw. Nothing is masked while no Linked machine listens. When the masking of an event fails, the event
// does not go to a Linked machine, the log says so, and every window still gets it. Settings or a table that cannot be read
// are no such failure: the event goes with NOT_SHOWN for each text, so a permission request is still seen there. The words
// of its buttons are worfy's own and stay (labelForLinked): three buttons that read alike cannot be answered.
//
// A `delta` is a piece of a text still being written, and a value may be cut between two of them, so no piece is masked
// alone (LinkedBlocks): a Linked machine gets the text by whole lines, masked from the start of the block, the last line
// held back. The `text` or `thinking` event that ends the block carries all of it. Each gets the block from its start: one
// that comes in the middle, over a new connection or by a new `agent.follow`, lacks nothing.
//
// A Linked machine that called `agent.follow` hears the events of the Sessions it named alone (follow.ts), and with
// `brief` the inputs and the output of tools cut (brief.ts). An event it does not hear is masked all the same while it is
// connected, but for a `delta`: a value found there is known then, and hidden in a request that waits for the person.
//
// What is told of a Session outside its events goes the same way (worfy-polish ticket 272): an Ask, a notification, the
// error on a view (textForLinked). Such a text stands in a line beside others, so when its masking fails the line still
// goes, with NOT_SHOWN in the text's place. An answer made of many such texts — the Assistant's items, a Run's timeline,
// the history of a Schedule, the state of Autopilot — goes through linkedAnswer, and the error of a call through
// errorTextForLinked (ticket 290).
import { isAbsolute } from 'node:path'
import { OWN_OPTION_LABELS, type AgentEvent, type OpenRequestEvent, type PermissionOption, type PermissionOptionKind } from '../../shared/agent/events'
import { messageText } from '../../shared/agent/attachments'
import type { QuestionPick } from '../../shared/agent/questions'
import { agentEvent } from '../../shared/ipc/agent'
import type { EventName, IpcContract } from '../../shared/ipc/channels'
import type { ReturnedMessage } from '../../shared/ipc/sessions'
import { PLACEHOLDER, PlaceholderTable } from '../../shared/masking/placeholders'
import { isNotMasked, NOT_MASKED_THERE } from '../../shared/masking/unreadable'
import { DEFAULT_MASKING } from '../../shared/projects/action-templates'
import { UNNAMED_VENDOR, VENDOR_IDS } from '../../shared/vendors/vendor'
import { emit, type EventTarget } from '../ipc/index'
import { isRemoteCall } from '../link/caller'
import { sharedRegistry } from './app-registry'
import { briefEvent } from './brief'
import { hears, listenerOf } from './follow'
import type { EventSink, Session, SessionRegistry } from './session'
import { EVENT_SHAPE, historyMaskers, newMaskingMemory, NOT_SHOWN, settingsForLinked, type HistoryMasker, type HistoryMasking, type HistoryShape, type MaskText, type SessionMasking } from './session/masking'

/** Sends one event to every client of the app; tests pass their own clients. */
export type Broadcast = (send: (target: EventTarget) => void) => void

/** What the live Sessions of a registry are masked with. */
export type MaskedSessions = Pick<SessionRegistry, 'get' | 'find' | 'vendorOf' | 'masking'>

const record = (keep: readonly string[], nested: Readonly<Record<string, HistoryShape>> = {}): HistoryShape => ({ keep: new Set(keep), nested })
/** The shape of an event only a live Session sends: what EVENT_SHAPE keeps, and `keep` and `nested` of its own. */
const live = (keep: readonly string[], nested: Readonly<Record<string, HistoryShape>> = {}): HistoryShape => record([...EVENT_SHAPE.keep, ...keep], { ...EVENT_SHAPE.nested, ...nested })

const SETTINGS_SHAPE = record(['model', 'effort', 'permissionMode'])
const QUEUED_SHAPE = record(['id'])
/** The rows of a Session's MCP servers (mcpServerRowSchema). */
const MCP_ROWS_SHAPE = record(['status', 'source', 'integrationId', 'actions'])
/** The shape of the answers of `agent.mcp` and of the actions on a server: the rows, and the Vendor's error. */
export const MCP_ANSWER_SHAPE = record([], { servers: MCP_ROWS_SHAPE })
/** The shape of a text, or of a record whose every field is one: a side answer, an error. */
export const TEXT_SHAPE = record([])
/** The shape of what `agent.controls` answers. */
export const CONTROLS_SHAPE = record([], { settings: SETTINGS_SHAPE, queue: record([], { items: QUEUED_SHAPE }), backgroundTasks: record(['taskId', 'taskType']) })

/**
 * What stays of the events only a live Session sends: the ids a Linked machine answers with, and worfy's own words,
 * which the event's schema would refuse as placeholders; and each record that schema names, whose keys are worfy's. Every
 * other text of them is masked, as in EVENT_SHAPE, and so are the keys of a tool's `input` and of `answers`.
 */
const LIVE_SHAPES: Partial<Record<AgentEvent['type'], HistoryShape>> = {
  queue: live([], { items: QUEUED_SHAPE }),
  settings: live([], { settings: SETTINGS_SHAPE }),
  context: live([], { usage: record([], { breakdown: record([], { parts: record(['part'], { items: record([], { items: record([]) }) }) }) }) }),
  cache: live(['lifetime']),
  mcp: live([], { servers: MCP_ROWS_SHAPE }),
  permission_request: live([], { options: record(['id', 'kind']), suggestions: record([]), parked: record([]), productWrite: record([]) }),
  question_request: live([], { questions: record([], { options: record([]) }) }),
  permission_resolved: live(['decision']),
  question_resolved: live(['outcome']),
  refused_dialog: live(['dialog']),
  auto_approval: live(['mode', 'outcome', 'rule', 'answer'], { productWrite: record([]) }),
  init: live(['sdkSessionId'], { plugins: record([]), pluginErrors: record([]) }),
  renamed: live(['from', 'after']),
  limits: live([], { windows: record(['vendor', 'provider', 'id', 'state']), status: record(['state', 'windowId']) }),
  limit_reached: live(['windowId', 'reason']),
}

const shapeOf = (event: AgentEvent): HistoryShape => LIVE_SHAPES[event.type] ?? EVENT_SHAPE

/** Whether the Sessions of the registry have Masking at all: the app's do, a test's registry may have none. */
export const masks = (sessions: MaskedSessions): sessions is MaskedSessions & { masking: SessionMasking } => sessions.masking !== null

/** What a text of a live Session is masked with for a Linked machine: its masker, and the values its table holds now. */
interface LinkedMasking {
  masker: HistoryMasker
  values: readonly string[]
}

/** The LinkedMasking of a live Session, by the settings and the table as they are now. */
function linkedMasking(sessions: MaskedSessions & { masking: SessionMasking }, session: Session): LinkedMasking {
  const vendor = sessions.vendorOf(session)
  if (vendor === undefined) throw new Error('the Vendor of the Session is not known')
  const own = session.inputMasking()
  // Until a Codex thread has its id, the Session's table waits in memory: it is read there, and nothing is saved.
  const waiting: HistoryMasking['store'] = { table: () => PlaceholderTable.restore(own?.masker.snapshot(null) ?? { values: {}, foreign: [] }), saveTable: () => undefined }
  const id = own?.id ?? null
  const store = id === null ? waiting : sessions.masking.store
  const named = { vendor, id: id ?? '' }
  const masker = historyMaskers({ settings: (cwd) => sessions.masking.settings(cwd, own?.masker.memory), store }, session.cwd)(named)
  return { masker, values: masker.values }
}

/** `value` of `session`, a record of `shape`, as a Linked machine gets it: masked, and the values found saved in the Session's table. */
export function maskedForLinked<T>(sessions: MaskedSessions, session: Session, value: T, shape: HistoryShape): T {
  if (!masks(sessions)) return value
  const { masker } = linkedMasking(sessions, session)
  const masked = masker.masked(value, shape)
  masker.save()
  return masked
}

export { NOT_SHOWN }

/**
 * The messages of a Session about to close, for the field of a Linked machine: masked as its queue is there. A file whose
 * path Masking changes is named in the text, as in the queue: a chip of that path could not be sent again. Throws when
 * the texts cannot be shown there: the field would get NOT_SHOWN in the place of what the person wrote.
 */
export function returnedForLinked(sessions: MaskedSessions, session: Session, messages: readonly ReturnedMessage[]): ReturnedMessage[] {
  if (!masks(sessions) || messages.length === 0) return [...messages]
  const { masker } = linkedMasking(sessions, session)
  if (masker.showsNothing) throw new Error('The queued messages cannot be shown on this Machine: close the Session on its own, or remove them first')
  const returned = messages.map(({ text, attachments }) => {
    const all = attachments.map(({ attachment }) => attachment)
    const told = all.filter((each) => each.kind === 'file' && masker.text(each.path) !== each.path)
    const chips = all.filter((each) => !told.includes(each)).map((attachment) => ({ attachment: { ...attachment, name: masker.text(attachment.name) } }))
    return { text: masker.text(messageText(text, told)), attachments: chips }
  })
  masker.save()
  return returned
}

/** Whose text it is: the Session's id, null for a text of no Session, and its folder, which names the Project; null when not known. */
export interface TextOwner {
  id: string | null
  cwd: string | null
}

/** Words of worfy's own around a text of someone else, which goes through `mask`. */
export type Words = (mask: MaskText) => string

/**
 * What masks a text of `owner`. A live Session's is masked as its events are, by the table in memory too while the
 * Session has no id. A closed one's by the table the store keeps under its id, whichever Vendor's; a text of no Session
 * by the detectors of the Project alone, so not at all when the Project's settings cannot be read: its own words are
 * known from there only. What the detectors find in those two is not saved: no chat shows it.
 */
export function maskerOf(sessions: MaskedSessions & { masking: SessionMasking }, owner: TextOwner): HistoryMasker {
  const { id, cwd } = owner
  const live = id === null ? undefined : sessions.find(id)
  if (live !== undefined) return linkedMasking(sessions, live).masker
  if (cwd === null) throw new Error('the folder of the Session is not known')
  if (id?.startsWith('pending-') === true) throw new Error('the Session closed before it had an id, and its table went with it')
  const { store } = sessions.masking
  let { settings } = sessions.masking
  if (id === null) {
    // Read here, where a failure is a failure: the masker of historyMaskers would answer NOT_SHOWN for each text.
    const own = settingsForLinked(cwd, () => settings(cwd))
    settings = () => own
  }
  const tables = id === null ? [] : VENDOR_IDS.map((vendor) => store.table({ vendor, id }))
  const table = tables.find((each) => Object.keys(each.snapshot().values).length > 0) ?? new PlaceholderTable()
  // A closed Session's memory is gone with it: what is left is whether it had a table (MaskingMemory).
  const read = settings
  settings = (at) => read(at, newMaskingMemory(Object.keys(table.snapshot().values).length > 0))
  return historyMaskers({ settings, store: { table: () => table, saveTable: () => undefined } }, cwd)({ vendor: UNNAMED_VENDOR, id: id ?? '' })
}

/** `words` about `owner` as a Linked machine gets them: the text in them masked, or NOT_SHOWN when that fails. */
export function textForLinked(sessions: MaskedSessions, owner: TextOwner, words: Words): string {
  try {
    if (!masks(sessions)) return words((text) => text)
    const masker = maskerOf(sessions, owner)
    // Once, not in place of each text among worfy's words.
    if (masker.showsNothing) return NOT_SHOWN
    const text = words((each, name) => masker.text(each, name))
    masker.save()
    return text
  } catch (error) {
    console.warn('[masking] a text was not sent to a Linked machine', error)
    return NOT_SHOWN
  }
}

/** Gives the text `words` makes of an owner's texts, as a Linked machine gets it: masked, or NOT_SHOWN when that fails. */
export type LinkedText = (words: Words) => string

/**
 * An answer for a Linked machine that quotes many texts: `make` builds it with the LinkedText of each owner it names.
 * One masker serves all the texts of an owner, so a value has one name in the whole answer, and its table is read and
 * saved once. No await inside `make` (HistoryMasker).
 */
export function linkedAnswer<T>(sessions: MaskedSessions, make: (textsOf: (owner: TextOwner) => LinkedText) => T): T {
  const plain: LinkedText = (words) => words((text) => text)
  if (!masks(sessions)) return make(() => plain)
  const maskers = new Map<string, HistoryMasker>()
  const texts = new Map<string, LinkedText>()
  const failed = (error: unknown): string => {
    console.warn('[masking] a text was not sent to a Linked machine', error)
    return NOT_SHOWN
  }
  const answer = make((owner) => {
    const key = JSON.stringify([owner.id, owner.cwd])
    let text = texts.get(key)
    if (text === undefined) {
      let refused = false
      text = (words) => {
        // Told once: what failed for one text of the owner fails for each.
        if (refused) return NOT_SHOWN
        try {
          let masker = maskers.get(key)
          if (masker === undefined) maskers.set(key, (masker = maskerOf(sessions, owner)))
          const own = masker
          if (own.showsNothing) return NOT_SHOWN
          return words((each, name) => own.text(each, name))
        } catch (error) {
          refused = true
          return failed(error)
        }
      }
      texts.set(key, text)
    }
    return text
  })
  for (const masker of maskers.values()) masker.save()
  return answer
}

/** The live Session `id` names: by the id it has, or by one it had before, as `pending-...` and the one before `/clear`. */
export function sessionUnder(sessions: Pick<SessionRegistry, 'get' | 'find'>, id: string): Session | undefined {
  const session = sessions.find(id)
  if (session !== undefined) return session
  try {
    return sessions.get(id)
  } catch {
    return undefined
  }
}

/**
 * As a LinkedText of linkedAnswer, for texts each of which may hold a value of any of the Sessions `ids` of the Project at
 * `cwd`. Every table names its values from 1 on, so they are joined into one for the answer: two values have two names in
 * it, and one value one. The first Session's names stay as they are. `of`: the Session whose text it is, when that is
 * known; a placeholder that stands in the text already is one of that Session. `quoted`: the texts of the answer; a
 * placeholder in them that means nothing becomes the name of no value. What the detectors find is not saved.
 */
export function textsOfSeveral(sessions: MaskedSessions, ids: readonly string[], cwd: string, quoted: readonly string[] = []): (words: Words, of: string | null) => string {
  if (!masks(sessions)) return (words) => words((text) => text)
  const failed = (error: unknown): string => {
    console.warn('[masking] a text was not sent to a Linked machine', error)
    return NOT_SHOWN
  }
  try {
    const own = ids.map((id) => maskerOf(sessions, { id, cwd }))
    if (own.some((masker) => masker.showsNothing)) return () => NOT_SHOWN
    const table = PlaceholderTable.restore(own[0]?.snapshot() ?? { values: {}, foreign: [] })
    for (const text of quoted) table.noteForeign(text)
    const names = new Map(ids.slice(1).map((id, at) => [id, table.join(own[at + 1]!.snapshot())]))
    const masker = historyMaskers({ settings: (at) => sessions.masking.settings(at), store: { table: () => table, saveTable: () => undefined } }, cwd)({ vendor: UNNAMED_VENDOR, id: '' })
    return (words, of) => {
      const nameOf = of === null ? undefined : names.get(of)
      try {
        return words((text, name) => masker.text(nameOf === undefined ? text : text.replaceAll(PLACEHOLDER, (placeholder) => nameOf(placeholder)), name))
      } catch (error) {
        return failed(error)
      }
    }
  } catch (error) {
    const said = failed(error)
    return () => said
  }
}

/** What masks one text of LinkedNames.answer; `of`: the Session whose text it is, null when that is not known. */
export type NamedText = (words: Words, of: string | null) => string

/**
 * The names of the masked values in an answer that goes on, as the timeline of an open Run does (worfy-polish ticket 599).
 * Every table names its values from 1 on, so the values of two Sessions may have one name. The tables are joined into one that
 * lives as long as this object: what a value is called stays, while the tables grow and Sessions come. A value keeps the name
 * it has in the chat of its Session, unless one of another Session has it here already.
 *
 * A text of a Session is masked by its own masker, which saves what it finds, and its placeholders are then renamed. A text of
 * no known Session may hold a value of any of them: the joined table masks it, as textsOfSeveral does, and what the detectors find
 * there is known here alone. A Session whose table cannot be read hides its own texts and these, for its values are not known.
 */
export class LinkedNames {
  private readonly table = new PlaceholderTable()
  /** What each placeholder of a Session is called here. */
  private readonly named = new Map<string, Map<string, string>>()

  /** As linkedAnswer, for texts of the Sessions `ids` of the Project at `cwd`. No await inside `make`. */
  answer<T>(sessions: MaskedSessions, ids: readonly string[], cwd: string | null, make: (textOf: NamedText) => T): T {
    if (!masks(sessions)) return make((words) => words((text) => text))
    const failed = (error: unknown): null => {
      console.warn('[masking] a text was not sent to a Linked machine', error)
      return null
    }
    const maskers = new Map<string, HistoryMasker | null>()
    /** The masker of a Session; null: none of its texts is shown. */
    const maskerFor = (id: string): HistoryMasker | null => {
      let masker = maskers.get(id)
      if (masker === undefined) {
        try {
          masker = maskerOf(sessions, { id, cwd })
        } catch (error) {
          masker = failed(error)
        }
        maskers.set(id, (masker = masker?.showsNothing === true ? null : masker))
      }
      return masker
    }
    const joins = new Map<string, { values: Set<string>; nameOf: (placeholder: string) => string }>()
    /** Joins the table of a Session as it is now. */
    const join = (id: string, masker: HistoryMasker): ((placeholder: string) => string) => {
      const names = this.named.get(id) ?? new Map<string, string>()
      this.named.set(id, names)
      const snapshot = masker.snapshot()
      const nameOf = this.table.join(snapshot, names)
      joins.set(id, { values: new Set(Object.keys(snapshot.values)), nameOf })
      return nameOf
    }
    const own = (id: string, words: Words): string => {
      const masker = maskerFor(id)
      if (masker === null) return NOT_SHOWN
      const text = words((each, name) => masker.text(each, name))
      // The table grows with what the masker finds: it is joined again when it may have a value the last time did not.
      return text.replaceAll(PLACEHOLDER, (placeholder) => {
        const known = joins.get(id)
        return (known?.values.has(placeholder) === true ? known.nameOf : join(id, masker))(placeholder)
      })
    }
    /** The masker of the joined table; null: no text of no known Session is shown. */
    let shared: HistoryMasker | null | undefined
    const sharedMasker = (): HistoryMasker | null => {
      if (cwd === null) return failed(new Error('the folder of the Project is not known'))
      for (const id of ids) {
        const masker = maskerFor(id)
        if (masker === null) return null
        join(id, masker)
      }
      const memory = newMaskingMemory(Object.keys(this.table.snapshot().values).length > 0)
      const masker = historyMaskers({ settings: (at) => sessions.masking.settings(at, memory), store: { table: () => this.table, saveTable: () => undefined } }, cwd)({ vendor: UNNAMED_VENDOR, id: '' })
      return masker.showsNothing ? null : masker
    }
    const ofAny = (words: Words): string => {
      if (shared === undefined) shared = sharedMasker()
      const masker = shared
      if (masker === null) return NOT_SHOWN
      return words((text, name) => {
        this.table.noteForeign(text)
        return masker.text(text, name)
      })
    }
    const answer = make((words, of) => {
      try {
        const id = of ?? (ids.length === 1 ? ids[0]! : null)
        return id === null ? ofAny(words) : own(id, words)
      } catch (error) {
        return failed(error) ?? NOT_SHOWN
      }
    })
    for (const masker of maskers.values()) masker?.save()
    return answer
  }
}

/**
 * `text` masked, when it was put together before it came here: words of worfy's may stand before what it quotes
 * (`session-error: password,id` and a row under it), and a table is known by its first line. So what follows each `: ` of
 * the first line is masked alone too; a placeholder is never masked again.
 */
export function maskedQuote(mask: (text: string) => string, text: string): string {
  let masked = mask(text)
  for (let at = masked.indexOf(': '); at !== -1 && at < masked.indexOf('\n'); at = masked.indexOf(': ', at + 2)) masked = masked.slice(0, at + 2) + mask(masked.slice(at + 2))
  return masked
}

/** A Project as a call from a Linked machine names it. */
export interface NamedProject {
  readonly id?: string
  readonly path: string
}

/** The fields of a call's input that name a folder in a Project. */
const FOLDER_KEYS = ['projectRoot', 'root', 'cwd', 'path', 'project'] as const

/** Whether the Masking of a Project holds in the folder `path`; so when its settings cannot be read, and the text is then not shown. */
function inProject(sessions: MaskedSessions, path: string): boolean {
  try {
    return sessions.masking === null || sessions.masking.settings(path) !== null
  } catch {
    return true
  }
}

/**
 * The error of a call from a Linked machine, as it gets it: masked by the Session the call's input names, else by the
 * Project it names. A call that names neither (`schedules.pause`), or a folder of no Project (a relative one names none),
 * may fail with a text of any of `projects`: it is masked by each in turn. That a message did not go, as the Masking
 * settings cannot be read, is worfy's own to say: without the reason, which names a file of this Machine, and with where to
 * send it as is, which a Linked machine cannot.
 */
export function errorTextForLinked(sessions: MaskedSessions, projects: readonly NamedProject[], input: unknown, error: string): string {
  if (isNotMasked(error)) return NOT_MASKED_THERE
  const fields = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const id = typeof fields.sessionId === 'string' ? fields.sessionId : null
  const project = projects.find((each) => each.id !== undefined && (each.id === fields.projectId || each.id === fields.id))
  const folder = FOLDER_KEYS.map((key) => fields[key]).find((path): path is string => typeof path === 'string' && isAbsolute(path) && inProject(sessions, path))
  const cwd = project?.path ?? folder ?? null
  const owners: TextOwner[] = cwd !== null || (id !== null && sessions.find(id) !== undefined) ? [{ id, cwd }] : projects.map(({ path }) => ({ id: null, cwd: path }))
  return owners.reduce((text, owner) => textForLinked(sessions, owner, (mask) => maskedQuote(mask, text)), error)
}

/** The texts of a Session Node's or an Orchestrator's view that are not worfy's own. */
interface ViewTexts {
  error: string | null
  restart?: { at: number; reason: string } | undefined
}

/** `view` of the Session `owner` as a Linked machine gets it: its error and why a restart cut it off, masked. */
export function viewForLinked<V extends ViewTexts>(sessions: MaskedSessions, owner: TextOwner, view: V): V {
  const masked = (text: string): string => textForLinked(sessions, owner, (mask) => mask(text))
  return {
    ...view,
    error: view.error === null ? null : masked(view.error),
    ...(view.restart === undefined ? {} : { restart: { ...view.restart, reason: masked(view.restart.reason) } }),
  }
}

/** What the button of an option says when its label quotes a text that cannot be shown. */
const LABEL_OF_KIND: Record<PermissionOptionKind, string> = { allow: 'Allow', allow_always: 'Always allow', deny: 'Deny' }

/**
 * The label of an option as a Linked machine gets it. One worfy wrote whole goes as it is, whatever the Project hides.
 * One that quotes the agent (a host, a skill, a folder) goes `masked`; when that is NOT_SHOWN, by the option's kind.
 */
function labelForLinked({ label, kind }: PermissionOption, masked: string): string {
  if (OWN_OPTION_LABELS.has(label)) return label
  return masked === NOT_SHOWN ? LABEL_OF_KIND[kind] : masked
}

/** `masked`, made of `event`, with the labels of its options as a Linked machine gets them. */
function withLabels<E extends AgentEvent>(event: E, masked: E): E {
  if (event.type !== 'permission_request' || masked.type !== 'permission_request') return masked
  return { ...masked, options: masked.options.map((option, index) => ({ ...option, label: labelForLinked(event.options[index]!, option.label) })) }
}

/** `event` of `session` as a Linked machine gets it. */
const eventForLinked = <E extends AgentEvent>(sessions: MaskedSessions, session: Session, event: E): E => withLabels(event, maskedForLinked(sessions, session, event, shapeOf(event)))

/**
 * `request` of a chat that is no Session of the registry and of no Project, the Assistant's, as a Linked machine gets the same
 * one of a new Session whose Project has DEFAULT_MASKING. A command inside a value stays in sight, `TOKEN="$(rm -rf $DIR)"`,
 * as redactSecrets() would not leave it: the person allows what they read. Each request names its values from 1 on.
 */
export function requestOfNoSession<E extends OpenRequestEvent>(request: E): E {
  const store: HistoryMasking['store'] = { table: () => new PlaceholderTable(), saveTable: () => undefined }
  const masker = historyMaskers({ settings: () => DEFAULT_MASKING, store }, '')({ vendor: UNNAMED_VENDOR, id: '' })
  return withLabels(request, masker.masked(request, shapeOf(request)))
}

/** The open requests of `session` as a Linked machine gets them. */
export const requestsForLinked = (sessions: MaskedSessions, session: Session): OpenRequestEvent[] =>
  session.openRequests().map((request) => eventForLinked(sessions, session, request))

/**
 * What the agent calls `name`, one of the `real` names as a Linked machine was shown them masked. A name it was not shown
 * stays, for the Session to refuse. Refused here when two names look alike masked (a word of the Project's list in
 * another case): nothing says which one the person meant.
 */
function fromLinked(sessions: MaskedSessions, session: Session, name: string, real: readonly string[]): string {
  const [found, ...others] = new Set(real.filter((each) => maskedForLinked(sessions, session, each, TEXT_SHAPE) === name))
  if (others.length > 0) throw new Error(`${name} names more than one thing of this Session once masked: choose it in worfy on the Machine of the Session`)
  return found ?? name
}

/**
 * `text` a person wrote on a Linked machine about `request`, with the real value in place of each placeholder that hid one
 * there: the agent wrote that value in the request itself, so its answer gives it nothing new. A placeholder the agent
 * wrote itself stands for a value hidden from it, and one the request does not show may do so: both stay.
 */
function openedAnswer(sessions: MaskedSessions, session: Session, request: OpenRequestEvent, text: string): string {
  if (!masks(sessions) || text.match(PLACEHOLDER) === null) return text
  const { masker } = linkedMasking(sessions, session)
  const shown = JSON.stringify(masker.masked(request, shapeOf(request)))
  masker.save()
  const written = JSON.stringify(request)
  return text.replace(PLACEHOLDER, (placeholder) => (shown.includes(placeholder) && !written.includes(placeholder) ? (masker.valueOf(placeholder) ?? placeholder) : placeholder))
}

/**
 * The answers a Linked machine gave to the question request `requestId` as the agent wrote the question: the labels it
 * offered — the Linked machine picked among masked ones (requestsForLinked), and the Session takes only its own — and the
 * typed answer masked (Session.maskedAnswer), then with the values it names of the question (openedAnswer).
 */
export function picksFromLinked(sessions: MaskedSessions, session: Session, requestId: string, picks: readonly QuestionPick[]): QuestionPick[] {
  const request = session.openRequests().find((each) => each.requestId === requestId)
  if (request?.type !== 'question_request') return [...picks]
  return picks.map((pick, index) => {
    const labels = request.questions[index]?.options.map((option) => option.label) ?? []
    const other = session.maskedAnswer(pick.other)
    return {
      selected: pick.selected.map((label) => fromLinked(sessions, session, label, labels)),
      other: other === null ? null : openedAnswer(sessions, session, request, other),
    }
  })
}

/** The names of the MCP servers a Linked machine asked an action for, as the Session has them: it was shown them masked (MCP_ANSWER_SHAPE). */
export async function serversFromLinked(sessions: MaskedSessions, session: Session, names: readonly string[]): Promise<string[]> {
  const real = ((await session.mcp()) ?? []).map((row) => row.name)
  return names.map((name) => fromLinked(sessions, session, name, real))
}

/**
 * Sends one event to every client: `payload` to a window, and what `linked` makes of it to a Linked machine, asked once
 * however many listen. Null: nothing goes to a Linked machine. A failure there is logged, and stops no other client.
 * `takes`: what one Linked machine gets of what `linked` made, null for nothing; all of it by default.
 */
export function sendToClients<C extends IpcContract[EventName]>(clients: Broadcast, channel: C, payload: Parameters<typeof emit<C>>[2], linked: () => typeof payload | null, takes: (client: EventTarget, made: () => typeof payload | null) => typeof payload | null = (_client, made) => made()): void {
  let made: { payload: typeof payload | null } | undefined
  const once = (): typeof payload | null => {
    if (made === undefined) {
      // Set first: what failed once is not tried again for the next Linked machine.
      made = { payload: null }
      made = { payload: linked() }
    }
    return made.payload
  }
  clients((target) => {
    if (!isRemoteCall({ sender: target })) {
      emit(target, channel, payload)
      return
    }
    try {
      const taken = takes(target, once)
      if (taken !== null) emit(target, channel, taken)
    } catch (error) {
      console.warn(`[masking] an event of ${channel.name} was not sent to a Linked machine`, error)
    }
  })
}

type DeltaEvent = Extract<AgentEvent, { type: 'delta' }>

/** A text the agent is writing: all of it so far, how much of it was masked last, and what of that each listener has (listenerOf). */
interface Block {
  text: string
  read: number
  sent: WeakMap<object, string>
}

/** Whether a value over several lines may have begun in `text`: its first line stands there. */
function longValueBegan(text: string, values: readonly string[]): boolean {
  return values.some((value) => {
    const lines = value.split('\n').map((line) => line.trim()).filter((line) => line !== '')
    return lines.length > 1 && text.includes(lines[0]!)
  })
}

/**
 * The texts being written in the Sessions of one sink. They are gathered whether a Linked machine listens or not: one
 * that connects in the middle of a value must not get the rest of it as plain text.
 */
class LinkedBlocks {
  private readonly bySession = new Map<string, Map<string, Block>>()

  private key(parentToolUseId: string | null, kind: DeltaEvent['kind']): string {
    return JSON.stringify([parentToolUseId, kind])
  }

  /** Takes each event in its order, before it is sent. */
  take(sessionId: string, event: AgentEvent): void {
    if (event.type === 'renamed') {
      // /clear, or the Session learned its id: a Subagent goes on with what it was writing, and its next piece may be the rest of a value.
      const blocks = this.bySession.get(event.from)
      this.bySession.delete(event.from)
      if (blocks !== undefined) this.bySession.set(sessionId, blocks)
    } else if (event.type === 'delta') {
      let blocks = this.bySession.get(sessionId)
      if (blocks === undefined) this.bySession.set(sessionId, (blocks = new Map()))
      const key = this.key(event.parentToolUseId, event.kind)
      const block = blocks.get(key)
      if (block === undefined) blocks.set(key, { text: event.text, read: 0, sent: new WeakMap() })
      else block.text += event.text
    } else if (event.type === 'thinking' || (event.type === 'text' && !event.synthetic)) {
      // The block is whole, and this event carries it. A text Claude Code wrote itself ends no block.
      this.bySession.get(sessionId)?.delete(this.key(event.parentToolUseId, event.type))
    } else if (event.type === 'result') {
      // The Session's own turn ended; a Subagent in the background writes on. A message is no such end: it may come while
      // the agent writes, and the rest of a value would go out alone.
      this.drop(sessionId, null)
    } else if (event.type === 'subagent' && event.phase === 'finished' && event.toolUseId !== null) {
      this.drop(sessionId, event.toolUseId)
    } else if (event.type === 'state' && (event.state === 'closed' || event.state === 'error')) {
      this.bySession.delete(sessionId)
    }
  }

  /** Lets go what the Session (null) or its Subagent was writing: no event will end it. */
  private drop(sessionId: string, parentToolUseId: string | null): void {
    for (const kind of ['text', 'thinking'] as const) this.bySession.get(sessionId)?.delete(this.key(parentToolUseId, kind))
  }

  private block(sessionId: string, event: DeltaEvent): Block | undefined {
    return this.bySession.get(sessionId)?.get(this.key(event.parentToolUseId, event.kind))
  }

  /**
   * `event` with all the masked text of its block that may be out now, for `rest`; null when it brought no new line. That is
   * the block's whole lines but the last one: a value of the Project's word list may go on over a line's end. Once a longer
   * value may have begun, the rest of the block waits for its `text` event.
   *
   * shortcut: each new line masks the block from its start, redo when a block of many thousand lines holds main up.
   */
  settled(sessionId: string, event: DeltaEvent, masking: () => LinkedMasking): DeltaEvent | null {
    const block = this.block(sessionId, event)
    if (block === undefined) return null
    const whole = block.text.slice(0, block.text.lastIndexOf('\n') + 1)
    if (whole.length === block.read) return null
    block.read = whole.length
    const { masker, values } = masking()
    if (longValueBegan(whole, values)) return null
    // Not saved: a key still being written would leave one value in the table for each of its lines.
    const masked = masker.text(whole)
    return { ...event, text: masked.slice(0, masked.lastIndexOf('\n', masked.length - 2) + 1) }
  }

  /**
   * What `listener` lacks of `settled`; null for nothing. One that came in the middle of the block gets it from its start.
   * When a later line changed how an earlier one is masked, one that has the earlier waits for the `text` event.
   */
  rest(sessionId: string, settled: DeltaEvent, listener: object): DeltaEvent | null {
    const block = this.block(sessionId, settled)
    const sent = block?.sent.get(listener) ?? ''
    if (block === undefined || settled.text.length <= sent.length || !settled.text.startsWith(sent)) return null
    block.sent.set(listener, settled.text)
    return { ...settled, text: settled.text.slice(sent.length) }
  }
}

/** A Session's events, each sent to every client `clients` reaches; to a Linked machine masked (see the top of the file). */
export function everyClientSink(clients: Broadcast, sessions: () => MaskedSessions = sharedRegistry): EventSink {
  const blocks = new LinkedBlocks()
  const linked = (sessionId: string, event: AgentEvent): AgentEvent | null => {
    const registry = sessions()
    const session = registry.get(sessionId)
    if (event.type !== 'delta') return eventForLinked(registry, session, event)
    return masks(registry) ? blocks.settled(sessionId, event, () => linkedMasking(registry, session)) : event
  }
  return (sessionId, event) => {
    blocks.take(sessionId, event)
    const made = () => {
      const masked = linked(sessionId, event)
      return masked === null ? null : { sessionId, event: masked }
    }
    sendToClients(clients, agentEvent, { sessionId, event }, made, (client, masked) => {
      const heard = hears(client, sessionId, event, (id) => sessionUnder(sessions(), id))
      if (heard === 'none' && event.type === 'delta') return null
      // Also when it is not heard: a value found in this event is hidden from now on, in a request that comes later too.
      const whole = masked()
      if (whole === null || heard === 'none') return null
      if (whole.event.type === 'delta' && masks(sessions())) {
        const rest = blocks.rest(sessionId, whole.event, listenerOf(client))
        return rest === null ? null : { sessionId, event: rest }
      }
      // Cut once it is masked: a value cut before would show its first part.
      return heard === 'brief' ? { sessionId, event: briefEvent(whole.event) } : whole
    })
  }
}
