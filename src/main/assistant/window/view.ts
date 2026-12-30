// The Assistant's section of the rail in main (worfy-assistant ticket 14; spec, implementation decisions, UI; boundaries 3
// and 6): the view the window draws, and what each click of the user does.
//
// - The view: the items the duties show now (ticket 07) over every Project of this Machine, each with its reason (the
//   «why» of the Assistant's proposal for it, ticket 09), its source, its Project and its duty; urgent first. The snoozed
//   items, the items the user's dislikes hide (with the rule), the proposals of no item, the journal of actions (ticket 08)
//   with the item that caused each line, the conversation, worfy's own count of the last hours with the text of what goes on
//   now (../summary/, worfy-polish 370) and the line of usage (ticket 05: the share of the Limits is always an estimate).
// - The clicks: Open, Dismiss and Snooze change the item in the attention core (ticket 03) and are counted by its duty;
//   like and dislike reach the duty (Duties.rate), and taking one back uncounts it (Duties.unrate); Start of a prepared
//   Session starts a new Session with exactly the text the user read, and nothing else starts one (boundary 3); a message
//   of the user goes on with their conversation with the Assistant (ticket 10; worfy-polish 371), refused while the
//   Assistant is off; New chat begins another below a line, and a conversation that could not go on has its line too.
//   Apply under a card
//   «before → after» applies the change of the settings a proposal carries (ticket 15): nothing else does. Undo under an
//   applied card puts those settings back as they were, unless one of them changed since (ticket 25).
// - Two machines (worfy-assistant ticket 18; boundary 5): every item and every click is of this Machine's Projects. What
//   waits on a Linked machine comes as it answered (linked.ts) and is shown beside, read-only: a click on it finds no
//   item here, and a Session starts only in a Project of this Machine. waiting() is what a Linked machine reads of this
//   one: this Machine's own items, words and times only, never what it read from another Machine.
// - One Assistant for two machines (worfy-assistant-home ticket 02; ADR-0129): the core then holds the items of the other
//   Machine of the pair too (../home/joined-core.ts). A mark on one of them is that Machine's to make: it may be refused, or
//   its answer lost. So a Snooze is written before the mark, `unconfirmed`, and goes only when the item is known to be no
//   longer snoozed; a duty counts a Dismiss once it is made; and a click that did not come through says why.
// - The other Machine of the pair shows this same section (ticket 03): view({ shared: true }) is what it may see of it, and
//   sources() what its texts are masked by (../home/screen.ts). Start in one of its Projects is that Machine's to make
//   (../home/start-there.ts), with exactly the text the user read; without Full access there is no Prepare.
//
// - The speech card (worfy-polish 161): Close closes the card as a whole. Every item it would tell of then counts as told
//   by the card until a new event comes on it or it turns urgent; the item itself stays as it was. Until the first Close
//   the view says the card has a backlog, and the card sums it up in one line.
//
// Nothing here runs a model or sends anything out of worfy. The snoozes, the ratings, the conversation, the last
// text of Summary and what the card told of are kept in the section's own file (store.ts).
import { randomUUID } from 'node:crypto'
import type { ActionJournalLine, ActionRefusal } from '../../../shared/assistant/actions'
import type { LimitsShareMethod } from '../../../shared/assistant/budget'
import { LINKED_ITEMS_MAX, linkedItemOf, type LinkedItem, type LinkedMachineWaits, type LinkedWaits } from '../../../shared/assistant/linked'
import { asksNothing, ITEM_LINE_MAX, OPEN_STATES, type AttentionItem, type AttentionState } from '../../../shared/assistant/attention'
import type { DutyLook, MemoryRule, ShownItem } from '../../../shared/assistant/duties'
import { foreignOf } from '../../../shared/assistant/foreign'
import { NO_OFFER, type OfferView } from '../../../shared/assistant/intro'
import type { AssistantProposal } from '../../../shared/assistant/proposals'
import { changeBefore, changedSince, changeRows, type SettingsChange, type SettingsNow, type SettingsRestore } from '../../../shared/assistant/settings-change'
import { inWorkHours, nextWorkHoursStart, type WorkHours } from '../../../shared/assistant/schedule/work-hours'
import { liveBlocksIn, parseLiveBlock } from '../../../shared/live-blocks/parse'
import { parseRound } from '../../../shared/polls/round'
import {
  CHAT_DOES_MORE,
  CHAT_LINE_TEXT,
  isAnswerToUser,
  isUrgentItem,
  sourceLabelOf,
  SUMMARY_HOURS,
  type AssistantView,
  type ChatLine,
  type ChatQuestion,
  type ChatStrip,
  type ConversationMessage,
  type JournalRow,
  type OpenTarget,
  type PastTask,
  type PrepareView,
  type Rating,
  type SnoozeChoice,
  type StartedView,
  type SummaryText,
  type SummaryView,
  type WindowItem,
  type WindowProposal,
} from '../../../shared/assistant/window'
import type { RatingTarget } from '../../../shared/ipc/assistant'
import { cutMasked, NOT_SHOWN } from '../../agent/session/masking'
import { ScopeReads } from '../core/scope-reads'
import { digestOf, isForeign, projectOfDuty } from '../home/ids'
import { publicItemId } from '../public-id'
import type { MessageFollower } from '../session/chat'
import type { StepEvent } from '../session/chat-steps'
import { chatWorkStarted } from '../session/chat-work'
import type { AssistantRun } from '../session/runner'
import { noAnswerText, noAnswerTime, stuckText } from './no-answer'
import { AnswerSteps, memoryChatSteps, type StepsStore } from './steps'
import { CONVERSATION_KEEP, type Snooze, type StartedOf, type WindowState, type WindowStateStore } from './store'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** The reason a message to the Assistant is refused while it is off. */
export const ASSISTANT_OFF = 'Assistant is off on this machine'
/** The reason a click is refused on an item the core no longer keeps. */
export const ITEM_GONE = 'This item is no longer there'
/** The reason a click is refused while the answer to the one before it on the same item is not here. */
export const MARK_ON_ITS_WAY = 'Another change of this item is on its way: try again in a moment'
/** The reason a click is refused on a proposal that was started, dismissed or closed: on the other Machine of a pair too. */
export const PROPOSAL_GONE = 'This proposal is no longer there'
/** The reason a second Start of one proposal is refused while the first has no answer yet. */
export const START_ON_ITS_WAY = 'A Session of this proposal is being started already'
/** And while the Node of its Session is there, whose text may not be: the proposal stays for its text. */
export const START_MADE = 'A Session of this proposal was made already: check it on the Canvas, and send this text there if it has none'
/** A prepared Session names a Project this Machine does not have: a Linked machine's, which only its own Assistant acts in. */
export const NOT_THIS_MACHINE = 'A Session starts only in a Project of this Machine'
/** How long tick() waits after a mark that failed before it tries the item again: the next look of the minute does. */
export const WAKE_RETRY_MS = 55_000
/** How many journal lines the view carries, newest first. */
export const JOURNAL_SHOWN = 200
/** How many items the summary names to take first. */
export const SUMMARY_FIRST = 3

/** How one Session of the Assistant ended, as far as the window needs it (ticket 10, AssistantRun). */
export type AssistantRunLike = Pick<AssistantRun, 'outcome' | 'text' | 'trouble' | 'acted'>

/** The Assistant once it runs (ticket 10, Assistant): the user's conversation with it. */
export interface AssistantConversation {
  /**
   * The conversation goes on with the user's text once the texts before it are answered; null once stopped. `follow`
   * (session/chat.ts) hears when its turn comes, what goes on in the answer, and that a new Session took it; its signal
   * takes back a text that waits and stops the answer to one that does not.
   */
  userMessage(text: string, follow: MessageFollower): Promise<AssistantRunLike> | null
  /** The next text begins a new conversation. */
  newChat(): void
  /** The conversation learns with the next text of what the Assistant said beside it. */
  tell(news: { at: number; reason: 'intro'; text: string }): void
  /** Whether the conversation is being compacted: a text waits for its end. */
  compacting(): boolean
}

/** Why a mark did not come through, when it may have been made all the same: the link lost the answer to it. */
export class MarkLost extends Error {}

export interface WindowCore {
  items(scope: string | null): readonly AttentionItem[]
  /**
   * An own item is marked when this returns. A mark on an item of the other Machine of the pair resolves once that Machine
   * made it, and rejects with the reason when it did not: with MarkLost when that is not known.
   */
  mark(scope: string | null, id: string, state: AttentionState): void | Promise<void>
  subscribe(listener: () => void): () => void
  /** Whether what items() says of `id` may be old, its absence too: an item, or a Project, of a Machine that cannot be asked now. Never, when absent. */
  away?(id: string): boolean
}

export interface WindowDuties {
  look(items: readonly AttentionItem[], options?: { countShown?: boolean }): DutyLook
  rate(item: AttentionItem, rating: 'like' | 'dislike'): MemoryRule | null
  unrate(duty: string, itemId: string, rating: 'like' | 'dislike', ruleId: string | null, run?: number): void
  runOf(duty: string): number
  react(item: AttentionItem, reaction: 'accepted' | 'declined'): void
  rules(): MemoryRule[]
  deleteRule(id: string): void
  onChange(listener: () => void): () => void
}

export interface WindowProposals {
  list(): AssistantProposal[]
  subscribe(listener: () => void): () => void
  remove(id: string): void
  /** Notes the user's Apply of a proposal's change (ticket 15), and its Undo (null, ticket 25). */
  update(id: string, change: { applied: AssistantProposal['applied'] }): unknown
}

/** The settings a card «before → after» reads and its Apply changes (ticket 15). */
export interface WindowSettings {
  /** The app settings and the duties as they are now: the «before» of the rows. */
  now(): SettingsNow
  /** Applies the change, or the settings as they were before one (Undo), whole; or throws, with the reason, and changes nothing. */
  apply(change: SettingsChange | SettingsRestore): void
}

export interface WindowProject {
  id: string
  name: string
  path: string | null
  localOnly?: true
  machine?: string
  starts?: boolean
}

/** A Session started on the other Machine; `problem`: its text did not reach it, or that is not known. */
export interface StartedThere {
  nodeId: string
  sessionId: string
  problem?: string
}

export interface AssistantWindowDeps {
  now(): number
  /** The app's attention core; null while it does not run. */
  core(): WindowCore | null
  duties: WindowDuties
  /**
   * The Projects of this Machine; `localOnly` — never seen by a Linked machine (the Demo project, worfy-onboarding 11). And
   * those of the other Machine of the pair, with its name in `machine` and no path here; `starts` — it lets this one start
   * a Session there.
   */
  projects(): readonly WindowProject[]
  /** Whether the Assistant of a pair works on the other Machine: the Snoozes are kept there. Never, when absent. */
  elsewhere?(): boolean
  proposals: WindowProposals
  /** The journal of actions, oldest first. */
  journal(): readonly ActionJournalLine[]
  /** Adds a line to the journal of actions (the user's Undo of a card, ticket 25); absent: Undo writes none. */
  record?(line: ActionJournalLine): void
  /** The Assistant's tokens today and this week, and its estimated share (0..1) of each Limits window. */
  usage(): { today: number; week: number; shares: readonly { window: string; share: number; method?: LimitsShareMethod }[] }
  workHours(): WorkHours
  /** What Claude Code asks in the chat now (session/question.ts); nothing when absent. */
  questions?: { open(): ChatQuestion[]; answer(requestId: string, optionId: string): boolean }
  /** The settings Apply changes; absent: a card shows no rows and Apply is refused. */
  settings?: WindowSettings
  store: WindowStateStore
  /** Where the steps of the answers in the chat are kept (steps.ts); in memory alone when absent. */
  steps?: StepsStore
  /** The Assistant while it runs; null while it is off. */
  assistant(): AssistantConversation | null
  /** The Node of a live Session of a Project; null when it has none on the Canvas. */
  nodeOf(projectId: string, sessionId: string): string | null
  /** A new Session Node of the Project whose first message is `text`; throws, with the reason, when it cannot start. */
  start(projectId: string, text: string): { nodeId: string; sessionId: string }
  /** The same in a Project of the other Machine of the pair, by its name here; refused, when absent. */
  startThere?(projectId: string, text: string): Promise<StartedThere>
  /** Whether the Canvas of a Project of this Machine still has the Node, archived or not; every one is there, when absent. */
  hasNode?(projectId: string, nodeId: string): boolean
  /** The same of a Project of the other Machine of the pair, by its name here: asks that Machine, and rejects when it does not say. */
  nodeThere?(projectId: string, nodeId: string): Promise<boolean>
  /** The name of the site of an item, when it is to be shown (worfy-polish 564); never, when absent. */
  siteOf?(item: AttentionItem): string | null
  /** The Project of a Schedule of this Machine; null for one that is gone. */
  projectOfSchedule?(scheduleId: string): string | null
  newId?(): string
  log?(message: string, error: unknown): void
  /** What each Linked machine last answered of what waits there (worfy-assistant ticket 18, linked.ts); none when absent. */
  linked?(): readonly LinkedMachineWaits[]
  /** The text of Summary as its writer has it (worfy-polish 370, src/main/assistant/summary/); none when absent. */
  summaryText?(): Omit<SummaryText, 'rating'>
  /** The one offer to turn the Assistant on (worfy-assistant ticket 16, src/main/assistant/intro/); none when absent. */
  offer?(): OfferView
  /** The Machine for which the Assistant here was turned off, though the pair was not made (worfy-polish 591); null, or absent: none. */
  offFor?(): string | null
}

/** The first moment of the next work hours after the ones `moment` is in; the next start when it is outside them. */
export function nextWorkHoursAfter(moment: number, hours: WorkHours): number {
  let at = moment
  // Out of the window `moment` is in, in steps of five minutes: a window is at most a day long.
  for (let steps = 0; inWorkHours(at, hours) && steps < (8 * 24 * 60) / 5; steps++) at += 5 * MINUTE
  return nextWorkHoursStart(at, hours)
}

const REFUSALS: Record<ActionRefusal, string> = {
  'not-in-list': 'it is not in the closed list',
  'no-item': 'the item no longer waits',
  'not-proposed': 'its duty does not propose it',
  mode: 'the mode of its duty does not allow it',
  'no-target': 'the Session is not running',
  paused: 'the Project is paused',
  'run-owns': 'an Autopilot run owns the Session',
  busy: 'the Session is busy',
  limits: 'the Limits still refuse',
  cap: 'it was done too often today',
  failed: 'the Session did not take the message',
}

/** The action of the journal line of an Undo under a card «before → after» (ticket 25): the user's, not the closed list's. */
export const SETTINGS_UNDO_ACTION = 'settings-undo'

const DONE: Record<string, string> = {
  'wake-orchestrator': "Woke the Orchestrator with worfy's fixed message",
  'continue-session': 'Continued the Session after the Limits reset',
  [SETTINGS_UNDO_ACTION]: 'Undid the settings change',
}

const VERB: Record<string, string> = {
  'wake-orchestrator': 'wake the Orchestrator',
  'continue-session': 'continue the Session',
}

function journalText(line: ActionJournalLine): string {
  if (line.change !== undefined) return line.detail === undefined ? line.change : `${line.change}: ${line.detail}`
  if (line.outcome === 'escalated') return 'Woke Assistant: the fixed steps of worfy did not help'
  if (line.outcome === 'done') return DONE[line.action] ?? `Did «${line.action}»`
  const reason = line.reason === undefined ? (line.detail ?? 'refused') : REFUSALS[line.reason]
  return `Did not ${VERB[line.action] ?? `do «${line.action}»`}: ${reason}`
}

export const journalId = (line: ActionJournalLine): string => `${line.at}|${line.action}|${line.by}|${line.item}`

/** Where Open takes the user for an item. */
export function openTargetOf(item: AttentionItem, nodeOf: (projectId: string, sessionId: string) => string | null): OpenTarget | null {
  const { projectId, subject } = item
  if (subject.kind === 'message') return item.message?.url.startsWith('https://') === true ? { kind: 'url', url: item.message.url } : null
  if (subject.kind === 'check' && item.source === 'health') return { kind: 'health' }
  if (projectId === null) return null
  switch (subject.kind) {
    case 'session': {
      const nodeId = nodeOf(projectId, subject.id)
      return nodeId === null ? { kind: 'project', projectId } : { kind: 'session', projectId, nodeId }
    }
    case 'pr': {
      const [, repo, number] = /^(.+)#(\d+)$/u.exec(subject.id) ?? []
      return repo === undefined || number === undefined ? { kind: 'project', projectId } : { kind: 'pr', projectId, repo, number: Number(number) }
    }
    case 'check':
      return item.pr === undefined ? { kind: 'project', projectId } : { kind: 'pr', projectId, repo: item.pr.repo, number: item.pr.number }
    case 'ticket':
    case 'run':
      return { kind: 'pipeline', projectId }
    default:
      return { kind: 'project', projectId }
  }
}

/** Urgent first, then the newest. */
const byUrgency = (a: WindowItem, b: WindowItem): number => Number(b.urgent) - Number(a.urgent) || b.lastAt - a.lastAt

const ruleHides = (rule: MemoryRule, item: AttentionItem): boolean => rule.duty === item.duty && rule.projectId === item.projectId && rule.source === item.source && rule.kind === item.kind

const ratingKey = (target: RatingTarget): string => `${target.kind}:${target.id}`

function withoutWaiting(message: ConversationMessage): ConversationMessage {
  const rest = { ...message }
  delete rest.waiting
  return rest
}

/** Whether the speech card told of the item as it is now: closed over it, and no event came on it nor did it turn urgent since. */
const cardTold = (told: { events: number; urgent: boolean } | undefined, item: AttentionItem): boolean => told !== undefined && told.events === item.events && told.urgent === isUrgentItem(item)

interface StartRequest {
  projectId: string
  text: string
  itemId: string | null
  proposalId: string | null
}
type StartedSession = { projectId: string } & StartedThere
/** What a Start is of, before its Session has a Node. */
type Suggestion = Omit<StartedOf, 'node'>

const suggestedText = (id: string, text: string): Suggestion => ({ kind: 'proposal', id, version: digestOf(text) })

export class AssistantWindow {
  private readonly listeners = new Set<() => void>()
  private readonly reloads = new Set<() => void>()
  private pending = false
  private state: WindowState | null = null
  /** The items whose mark has no answer yet. */
  private readonly marking = new Set<string>()
  /** The suggestions whose Start is under way; those whose Session was made are in the file (WindowState.starts). */
  private readonly starting = new Set<string>()
  /** When tick() last failed to wake an item, by its id. */
  private readonly wakeFailed = new Map<string, number>()
  private readonly reads: ScopeReads
  private readonly steps: AnswerSteps
  /** The user's messages with no answer yet, by their id: the id of the answer, and what stops it or takes the message back. */
  private readonly open = new Map<string, { answer: string; stop: AbortController }>()

  constructor(private readonly deps: AssistantWindowDeps) {
    this.reads = new ScopeReads((message, error) => deps.log?.(message, error))
    this.steps = new AnswerSteps(deps.steps ?? memoryChatSteps(), (message, error) => deps.log?.(message, error))
  }

  /**
   * The first read of the state closes every answer still pending: it was left by an earlier process, whose run went
   * with it. What it did until then, its steps tell. A message that waited for its turn went nowhere, and says so too. No
   * run of this process can be behind either — send() reads the state through here before it adds its own. The closed
   * answers reach the file with the next save.
   */
  private load(): WindowState {
    if (this.state === null) {
      const state = this.deps.store.read()
      state.conversation = state.conversation.flatMap((message): ConversationMessage[] => {
        if (message.state === 'pending') return [{ ...message, text: noAnswerText({ outcome: 'stopped', acted: true }, message.at), state: 'failed' }]
        if (message.waiting !== true) return [message]
        return [withoutWaiting(message), { ...this.answerTo(this.newId(), message.at), text: noAnswerText({ outcome: 'stopped' }, message.at), state: 'failed' }]
      })
      this.state = state
      this.steps.keepOnly(new Set(state.conversation.map((message) => message.id)))
    }
    return this.state
  }

  /** The file was written over by a move of the Assistant (worfy-assistant-home ticket 05): what is in memory goes. */
  reload(): void {
    this.state = null
    for (const listener of [...this.reloads]) listener()
    this.changed()
  }

  /** Calls `listener` at each reload: for who keeps something of the file in memory. Answers the function that stops it. */
  onReload(listener: () => void): () => void {
    this.reloads.add(listener)
    return () => this.reloads.delete(listener)
  }

  private save(edit: (state: WindowState) => void): void {
    const next = structuredClone(this.load())
    edit(next)
    this.deps.store.write(next)
    this.state = next
    this.changed()
  }

  /** Told after each change, once per turn of the event loop; answers the function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** A change: the listeners hear of it once, after the work of this turn. */
  changed(): void {
    if (this.pending) return
    this.pending = true
    queueMicrotask(() => {
      this.pending = false
      for (const listener of [...this.listeners]) listener()
    })
  }

  /** Follows the attention core, the duties and the proposals; answers the function that stops it. */
  watch(): () => void {
    const core = this.deps.core()
    const stops = [
      this.deps.duties.onChange(() => this.changed()),
      this.deps.proposals.subscribe(() => this.changed()),
      ...(core === null
        ? []
        : [
            core.subscribe(() => {
              // The core has others to tell after this one.
              try {
                this.tick()
              } catch (error) {
                this.deps.log?.('[assistant] the snoozes could not be looked at', error)
              }
              this.changed()
            }),
          ]),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }

  private scopes(projects = this.deps.projects()): (string | null)[] {
    return [null, ...projects.map((project) => project.id)]
  }

  private allItems(projects = this.deps.projects()): AttentionItem[] {
    const core = this.deps.core()
    if (core === null) return []
    return this.reads.all(core, this.scopes(projects), this.scopes())
  }

  /**
   * What the view is made of. `shared`: as the other Machine of the pair may see it, without the Projects local to this one
   * and what is of them; nor a line of a Project no longer in the list, for nothing says how its texts are masked.
   */
  sources({ shared = false }: { shared?: boolean } = {}): { projects: readonly WindowProject[]; items: AttentionItem[]; lines: readonly ActionJournalLine[]; proposals: AssistantProposal[] } {
    const all = this.deps.projects()
    const projects = shared ? all.filter((project) => project.localOnly !== true) : all
    const ids = new Set(projects.map((project) => project.id))
    const seen = (projectId: string | null | undefined): boolean => !shared || projectId == null || ids.has(projectId)
    const scheduleSeen = (schedule: AssistantProposal['schedule']): boolean => !shared || schedule == null || (seen(schedule.fields?.projectId) && ids.has(this.projectOfSchedule(schedule) ?? ''))
    // A card of a rule names the Project of that rule in its rows.
    const rulesSeen = (change: AssistantProposal['change']): boolean => Object.keys(change?.duties ?? {}).every((duty) => seen(projectOfDuty(duty)))
    const items = this.allItems(projects)
    const left = shared ? new Set(this.allItems(all.filter((project) => project.localOnly === true)).map((item) => item.id)) : new Set<string>()
    return {
      projects,
      items,
      lines: this.deps.journal().filter((line) => seen(line.projectId)),
      proposals: this.deps.proposals.list().filter((proposal) => seen(proposal.prepare?.projectId) && scheduleSeen(proposal.schedule) && rulesSeen(proposal.change) && !(proposal.item !== null && left.has(proposal.item))),
    }
  }

  /** The Project of the Schedule a card proposes or changes; null for a change of one that is gone. */
  projectOfSchedule(schedule: NonNullable<AssistantProposal['schedule']>): string | null {
    return schedule.kind === 'new' ? schedule.fields.projectId : (this.deps.projectOfSchedule?.(schedule.scheduleId) ?? null)
  }

  private find(itemId: string): AttentionItem {
    const found = this.allItems().find((item) => item.id === itemId)
    if (found === undefined) throw new Error(ITEM_GONE)
    return found
  }

  /** What waits for the person, as Waits for you shows it: open, and neither snoozed, hidden by a rule nor of a paused duty. */
  openItems(): AttentionItem[] {
    return this.deps.duties.look(this.allItems(), { countShown: false }).shown.map((shown) => shown.item)
  }

  /** The last text of Summary as the file keeps it. */
  keptSummary(): WindowState['summary'] {
    return this.load().summary
  }

  /** Keeps the text of Summary; undefined: none any more. Throws when the file cannot be written. */
  keepSummary(text: WindowState['summary']): void {
    this.save((state) => {
      if (text === undefined) delete state.summary
      else state.summary = text
    })
  }

  /** A reaction to an item reaches its duty — and counts it as shown — only while the Assistant is on, as shown() does. */
  private react(item: AttentionItem, reaction: 'accepted' | 'declined'): void {
    if (this.deps.assistant() !== null) this.deps.duties.react(item, reaction)
  }

  private away(id: string): boolean {
    return this.deps.core()?.away?.(id) ?? false
  }

  /** Whether an item missing from allItems() may be there all the same: its Machine cannot be asked, or its file not read. */
  private mayBeThere(id: string): boolean {
    return this.away(id) || this.reads.missed(id)
  }

  /**
   * Marks an item, and then does `made`: at once for an own item, once the other Machine confirmed it for one of its own. A
   * mark that did not come through throws, or rejects, with the reason, after `failed`. One mark of an item at a time.
   */
  private mark<T>(item: AttentionItem, state: AttentionState, made: () => T, failed: (error: unknown) => void = () => undefined): T | Promise<T> {
    if (this.marking.has(item.id)) throw new Error(MARK_ON_ITS_WAY)
    this.marking.add(item.id)
    const ended = (): void => void this.marking.delete(item.id)
    const refused = (error: unknown): never => {
      ended()
      failed(error)
      throw error
    }
    let asked: void | Promise<void>
    try {
      asked = this.deps.core()?.mark(item.projectId, item.id, state)
    } catch (error) {
      return refused(error)
    }
    if (asked === undefined) {
      ended()
      return made()
    }
    return asked.then(() => {
      ended()
      return made()
    }, refused)
  }

  /** The user opened what the item is about: it is seen, and when that cannot be marked nothing is lost. */
  private seen(item: AttentionItem): void {
    if (item.state !== 'new' || this.marking.has(item.id)) return
    const quiet = (error: unknown): void => this.deps.log?.('[assistant] an opened item was not marked as seen', error)
    try {
      const asked = this.mark(item, 'seen', () => undefined)
      if (asked instanceof Promise) asked.catch(quiet)
    } catch (error) {
      quiet(error)
    }
  }

  private rating(target: RatingTarget): Rating | null {
    return this.load().ratings.find((each) => each.key === ratingKey(target))?.rating ?? null
  }

  /**
   * The window showed these items to the user: in the open section or on a speech card. Their duties count them as shown
   * — once each, and only while the Assistant is on, so that nothing counts, ignores or pauses a duty before the user
   * turned it on. An id no longer there is skipped.
   */
  shown(itemIds: readonly string[]): void {
    if (this.deps.assistant() === null || itemIds.length === 0) return
    const ids = new Set(itemIds)
    const items = this.allItems().filter((item) => ids.has(item.id))
    if (items.length > 0) this.deps.duties.look(items)
  }

  /**
   * The user closed the speech card over these items (`assistant.cardClosed`): each counts as told by the card with the
   * count of events the card showed of it — an event that came after the card was drawn keeps the item untold; without a
   * count, as the item is now. Nothing else of the item changes — its state, its duty's counts, the list. Marks of items
   * no longer there go, but for those of a Machine that cannot be asked now.
   */
  cardClosed(closed: readonly { id: string; events?: number | undefined }[]): void {
    const shown = new Map(closed.map((each) => [each.id, each.events]))
    const items = this.allItems()
    const before = this.load().card?.told ?? {}
    const told: Record<string, { events: number; urgent: boolean }> = {}
    for (const item of items) {
      if (shown.has(item.id)) told[item.id] = { events: shown.get(item.id) ?? item.events, urgent: isUrgentItem(item) }
      else if (before[item.id] !== undefined) told[item.id] = before[item.id]!
    }
    for (const [id, mark] of Object.entries(before)) if (told[id] === undefined && this.mayBeThere(id)) told[id] = mark
    this.save((state) => void (state.card = { told }))
  }

  /** The ids of the items the system notifications need not tell of again (notices.ts). */
  noticed(): readonly string[] {
    return this.load().notices?.told ?? []
  }

  /** Adds `ids` to them and drops those of items the core no longer has, as cardClosed does. Throws when the file cannot be written. */
  keepNoticed(ids: readonly string[]): void {
    const told = new Set([...this.noticed(), ...ids])
    const present = new Set(this.allItems().map((item) => item.id))
    const kept = [...told].filter((id) => present.has(id) || this.mayBeThere(id))
    this.save((state) => void (state.notices = { told: kept }))
  }

  /** The ids of the proposals the view shows now: each of its own, or on its item. An item a rule hides shows none. */
  cardsShown(): Set<string> {
    const { proposals, items, snoozed } = this.view()
    return new Set([...proposals.map((card) => card.id), ...[...items, ...snoozed].flatMap((item) => item.proposalId ?? [])])
  }

  /** The view the window draws; `shared`: sources(). */
  view({ shared = false }: { shared?: boolean } = {}): AssistantView {
    const now = this.deps.now()
    const { projects, items, lines, proposals } = this.sources({ shared })
    // The view counts no item as shown: the background loop and the notifications ask for it too. shown() counts.
    const look = this.deps.duties.look(items, { countShown: false })
    const names = new Map(projects.map((project) => [project.id, project.name]))
    // Where start() can start a Session.
    const startable = new Set(projects.filter((project) => project.machine === undefined || project.starts === true).map((project) => project.id))
    const known = new Set(projects.filter((project) => project.machine !== undefined).map((project) => project.id))
    const prepareOf = (prepare: { projectId: string; text: string }, by: PrepareView['by']): PrepareView | null =>
      (known.has(prepare.projectId) && !startable.has(prepare.projectId)) || this.leftPair(prepare.projectId) ? null : { ...prepare, projectName: names.get(prepare.projectId) ?? null, by }
    const titles = new Map(look.duties.map((duty) => [duty.id, duty.title]))
    const proposalOf = new Map<string, AssistantProposal>()
    // A proposal that changes a setting has its card among the proposals, never on its item (ticket 15).
    for (const proposal of proposals) if (proposal.item !== null && proposal.change == null && !proposalOf.has(proposal.item)) proposalOf.set(proposal.item, proposal)
    const snoozes = new Map(this.load().snoozes.map((snooze) => [snooze.itemId, snooze]))
    const card = this.load().card

    /** The Session `suggestion` started, or else that of another text of its item; of a Project this view has. */
    const startedOf = (suggestion: Suggestion, item?: AttentionItem): { started?: StartedView } => {
      const own = this.madeOf(suggestion)
      const made = own ?? (item === undefined ? undefined : this.madeOf({ kind: 'item', id: item.id, version: item.revision }))
      if (made === undefined || !names.has(made.projectId)) return {}
      return { started: { open: { kind: 'session', projectId: made.projectId, nodeId: made.nodeId }, again: own === undefined || isForeign(made.projectId) } }
    }

    const windowItem = (item: AttentionItem, shown?: ShownItem): WindowItem => {
      const about = proposalOf.get(item.id)
      // One that nothing can start any more says why the item matters, and leaves the rest of it to worfy.
      const proposal = about?.prepare != null && this.leftPair(about.prepare.projectId) ? undefined : about
      const fix = shown?.proposals.find((each) => each.action === 'fix-session')
      const prepare =
        proposal?.prepare != null
          ? prepareOf(proposal.prepare, 'assistant')
          : fix !== undefined && item.projectId !== null && startable.has(item.projectId)
            ? prepareOf({ projectId: item.projectId, text: fix.text }, 'worfy')
            : null
      const duty = item.duty === null ? null : { id: item.duty, title: titles.get(item.duty) ?? item.duty }
      const snooze = snoozes.get(item.id)
      return {
        id: item.id,
        ref: publicItemId(item.id),
        title: item.text,
        why: about?.why ?? null,
        source: item.source,
        sourceLabel: sourceLabelOf(item.source, this.deps.siteOf?.(item) ?? null),
        subject: item.subject,
        kind: item.kind,
        projectId: item.projectId,
        projectName: item.projectId === null ? null : (names.get(item.projectId) ?? null),
        duty,
        urgent: isUrgentItem(item),
        state: item.state,
        startedAt: item.startedAt,
        lastAt: item.lastAt ?? item.startedAt,
        events: item.events,
        outside: item.message === undefined ? null : { author: item.message.author, at: item.message.at, url: item.message.url },
        proposalId: proposal?.id ?? null,
        prepare,
        ...startedOf(proposal?.prepare == null ? { kind: 'item', id: item.id, version: item.revision } : suggestedText(proposal.id, proposal.prepare.text), item),
        open: openTargetOf(item, this.deps.nodeOf),
        rating: this.rating({ kind: 'item', id: item.id }),
        ...(item.state === 'snoozed' ? { snoozedUntil: snooze?.until ?? null } : {}),
        ...(cardTold(card?.told[item.id], item) ? { cardSeen: true } : {}),
        ...(this.away(item.id) ? { unavailable: true } : {}),
      }
    }

    const shownItems = look.shown.map((shown) => windowItem(shown.item, shown)).sort(byUrgency)
    const shownIds = new Set(shownItems.map((item) => item.id))
    // Waits lists them; Summary does not count them as waiting, as its text does not (summary/digest.ts).
    const idle = new Set(items.filter(asksNothing).map((item) => item.id))
    const snoozed = items
      .filter((item) => item.state === 'snoozed' && item.duty !== null)
      .map((item) => windowItem(item))
      .sort(byUrgency)
    const rules = this.deps.duties.rules()
    const hidden = items.flatMap((item) => {
      if (item.state !== 'new' && item.state !== 'seen') return []
      const rule = rules.find((each) => ruleHides(each, item))
      return rule === undefined ? [] : [{ item: windowItem(item), rule: { id: rule.id, text: this.ruleText(rule, names) } }]
    })
    const openIds = new Set(items.filter((item) => OPEN_STATES.includes(item.state)).map((item) => item.id))
    const free: WindowProposal[] = proposals
      .filter((proposal) => proposal.item === null || proposal.change != null || (!shownIds.has(proposal.item) && openIds.has(proposal.item)))
      .map((proposal) => ({
        id: proposal.id,
        title: proposal.title,
        why: proposal.why,
        prepare: proposal.prepare === null ? null : prepareOf(proposal.prepare, 'assistant'),
        ...(proposal.prepare === null ? {} : startedOf(suggestedText(proposal.id, proposal.prepare.text), items.find((item) => item.id === proposal.item))),
        change: this.changeCard(proposal),
        // A card of a Schedule (worfy-schedules ticket 09): the window reads the Schedule and asks main for the dates.
        ...(proposal.schedule == null ? {} : { schedule: proposal.schedule }),
        createdAt: proposal.createdAt,
        rating: this.rating({ kind: 'proposal', id: proposal.id }),
      }))

    const byId = new Map(items.map((item) => [item.id, item]))
    const journal: JournalRow[] = lines
      .slice(-JOURNAL_SHOWN)
      .reverse()
      .map((line) => {
        const id = journalId(line)
        const item = byId.get(line.item)
        return {
          id,
          at: line.at,
          by: line.by === 'main' ? ('worfy' as const) : line.by === 'assistant' ? ('assistant' as const) : ('you' as const),
          text: journalText(line),
          outcome: line.outcome,
          cause: { itemId: line.item, text: item?.text ?? line.itemText ?? line.item, open: item !== undefined && openIds.has(item.id) },
          duty: line.duty === null ? null : (titles.get(line.duty) ?? line.duty),
          rating: this.rating({ kind: 'journal', id }),
        }
      })

    const conversation = this.load().conversation.map((message) => ({ ...message, rating: this.rating({ kind: 'message', id: message.id }) }))

    const past = this.past(items, new Set([...shownItems, ...snoozed].map((item) => item.id)))

    const usage = this.deps.usage()
    const share = (window: string): number | null => {
      const found = usage.shares.find((each) => each.window === window)
      return found === undefined ? null : Math.round(found.share * 1000) / 10
    }
    const questions = this.deps.questions?.open() ?? []
    const answering = conversation.find((message) => message.state === 'pending')
    const work = answering === undefined ? null : this.steps.now(answering.id)
    const offFor = this.deps.offFor?.() ?? null

    return {
      on: this.deps.assistant() !== null,
      projects: projects.length,
      items: shownItems,
      snoozed,
      hidden,
      proposals: free,
      journal,
      conversation,
      ...(past.length === 0 ? {} : { past }),
      summary: this.summary(now, items, shownItems.filter((item) => !idle.has(item.id)), lines, names, shared),
      // The week's share by the Limits ledger once it has an estimate (worfy-limits-ledger ticket 10, Q8 (a)).
      usage: { today: usage.today, week: usage.week, fiveHour: share('five_hour'), sevenDay: share('seven_day'), sevenDayMethod: usage.shares.find((each) => each.window === 'seven_day')?.method ?? null, estimate: true },
      workHours: inWorkHours(now, this.deps.workHours()),
      linked: [...(this.deps.linked?.() ?? [])],
      offer: this.deps.offer?.() ?? { ...NO_OFFER },
      ...(card === undefined ? { cardBacklog: true } : {}),
      ...(this.deps.assistant()?.compacting() === true ? { compacting: true } : {}),
      ...(questions.length === 0 ? {} : { questions }),
      ...(work === null ? {} : { work }),
      ...(offFor === null ? {} : { offFor }),
    }
  }

  /**
   * The tasks the answers of the chat list (worfy-live-blocks ticket 08) that are not among `listed`: done, dismissed, or
   * not shown for another reason. One the core has dropped since is not known any more.
   */
  private past(items: readonly AttentionItem[], listed: ReadonlySet<string>): PastTask[] {
    const named = new Set(
      this.load()
        .conversation.filter(isAnswerToUser)
        .flatMap(({ text }) => liveBlocksIn(text))
        .flatMap((source) => {
          const read = parseLiveBlock(source)
          return read.kind === 'blocks' ? read.blocks.flatMap((block) => block.ids) : []
        }),
    )
    if (named.size === 0) return []
    return items.flatMap((item) => {
      const ref = publicItemId(item.id)
      return named.has(ref) && !listed.has(item.id) ? [{ ref, title: item.text }] : []
    })
  }

  /**
   * What a Linked machine reads of this one (`assistant.waiting`): the Projects of this Machine and the items the section
   * shows now, urgent first, as words and times — no prepared text, proposal, target or rating. An item's id is a digest
   * of the core's, which may hold a source's text. Reading counts nothing as shown, and nothing of a third Machine goes.
   * A Project local to this Machine (`localOnly`, as ProjectStore.states() leaves it out of a Linked machine's list) and
   * its items stay here, and so do the items of no Project (Limits, a message tied to none): only the items of a Project
   * the Linked machine may see go, the first LINKED_ITEMS_MAX of them. `maskOf` answers what masks the texts of an item of
   * the Project at `cwd`; a line cut for the section is masked whole and cut again (worfy-polish ticket 290).
   */
  waiting(maskOf: (item: WindowItem, cwd: string | null) => (text: string) => string = () => (text) => text): LinkedWaits {
    const shared = this.deps.projects().filter((project) => project.localOnly !== true && project.machine === undefined)
    const ids = new Set(shared.map((project) => project.id))
    const wholes = new Map(this.allItems().map((item) => [item.id, item.whole]))
    const linked = (item: WindowItem): LinkedItem => {
      const mask = maskOf(item, shared.find((project) => project.id === item.projectId)?.path ?? null)
      const whole = wholes.get(item.id)
      const title = mask(whole ?? item.title)
      return linkedItemOf(item, mask, whole !== undefined && title.length > ITEM_LINE_MAX ? `${cutMasked(title, ITEM_LINE_MAX - 1)}…` : title)
    }
    return {
      projects: shared.map((project) => ({ id: project.id, name: project.name })),
      items: this.view()
        .items.filter((item) => item.projectId !== null && ids.has(item.projectId))
        .slice(0, LINKED_ITEMS_MAX)
        .map((item) => ({ ...linked(item), id: digestOf(item.id) })),
    }
  }

  /** The text of a rule, which names a Project of the other Machine by its id, with the name of that Project. */
  private ruleText(rule: MemoryRule, names: ReadonlyMap<string, string>): string {
    const { projectId, text } = rule
    const name = projectId === null || foreignOf(projectId) === null ? undefined : names.get(projectId)
    return projectId === null || name === undefined ? text : text.split(projectId).join(name)
  }

  /** The text of Summary; `shared`: as it is kept, with the names of its hidden values, which the window of this Machine shows opened. */
  private summaryText(shared: boolean): Omit<SummaryText, 'rating'> {
    const text = this.deps.summaryText?.() ?? { shown: null, writing: false, problem: null }
    if (!shared || text.shown === null) return text
    const kept = this.keptSummary()
    return { ...text, shown: { ...text.shown, text: kept?.id === text.shown.id ? kept.text : NOT_SHOWN } }
  }

  private summary(
    now: number,
    items: readonly AttentionItem[],
    shown: readonly WindowItem[],
    lines: readonly ActionJournalLine[],
    names: ReadonlyMap<string, string>,
    shared: boolean,
  ): SummaryView {
    const since = now - SUMMARY_HOURS * HOUR
    const came = items.filter((item) => item.startedAt >= since)
    const projects = new Map<string | null, SummaryView['projects'][number]>()
    const row = (projectId: string | null) => {
      let found = projects.get(projectId)
      if (found === undefined) {
        found = { projectId, name: projectId === null ? 'This machine' : (names.get(projectId) ?? projectId), came: 0, waiting: 0, urgent: 0 }
        projects.set(projectId, found)
      }
      return found
    }
    for (const item of came) row(item.projectId).came += 1
    for (const item of shown) {
      const each = row(item.projectId)
      each.waiting += 1
      if (item.urgent) each.urgent += 1
    }
    const text = this.summaryText(shared)
    return {
      since,
      came: came.length,
      done: lines.filter((line) => line.at >= since && line.outcome === 'done' && line.by !== 'user').length,
      stopped: came.filter((item) => item.kind === 'run-stopped').length,
      waiting: shown.length,
      projects: [...projects.values()],
      first: shown.slice(0, SUMMARY_FIRST).map((item) => item.id),
      text: { ...text, rating: text.shown === null ? null : this.rating({ kind: 'summary', id: text.shown.id }) },
    }
  }

  /** Open, Dismiss or Wake now on an item. A Promise for an item of the other Machine of the pair, which has to confirm it. */
  item(itemId: string, op: 'open' | 'dismiss' | 'wake'): void | Promise<void> {
    const item = this.find(itemId)
    if (op === 'open') {
      this.seen(item)
      this.react(item, 'accepted')
      return this.changed()
    }
    const made = (): void => {
      // The user saw the item to dismiss it: the view counts nothing as shown, so the reaction counts it here.
      if (op === 'dismiss') this.react(item, 'declined')
      this.dropSnoozes(new Set([itemId]))
      this.changed()
    }
    if (op === 'dismiss') return this.mark(item, 'dismissed', made)
    if (item.state === 'snoozed') return this.mark(item, 'new', made)
    made()
  }

  private dropSnoozes(ids: ReadonlySet<string>): void {
    if (this.load().snoozes.some((snooze) => ids.has(snooze.itemId))) this.save((state) => void (state.snoozes = state.snoozes.filter((snooze) => !ids.has(snooze.itemId))))
  }

  /** Puts `snooze` in place of the one its item has; null: none in its place. */
  private putSnooze(itemId: string, snooze: Snooze | null): void {
    this.save((state) => void (state.snoozes = [...state.snoozes.filter((each) => each.itemId !== itemId), ...(snooze === null ? [] : [snooze])]))
  }

  /**
   * Snoozes an item; answers until when, or null for «until something changes». The Snooze is written first, `unconfirmed`:
   * an item snoozed without one waits again (tick), and one whose mark has no answer keeps it until tick() can tell.
   */
  snooze(itemId: string, choice: SnoozeChoice): number | null | Promise<number | null> {
    const item = this.find(itemId)
    if (this.marking.has(itemId)) throw new Error(MARK_ON_ITS_WAY)
    const now = this.deps.now()
    const until = choice === 'hour' ? now + HOUR : choice === 'three-hours' ? now + 3 * HOUR : choice === 'next-work-hours' ? nextWorkHoursAfter(now, this.deps.workHours()) : null
    const before = this.load().snoozes.find((snooze) => snooze.itemId === itemId) ?? null
    const snooze: Snooze = { itemId, scope: item.projectId, until, revision: item.revision }
    this.putSnooze(itemId, { ...snooze, unconfirmed: true })
    return this.mark(
      item,
      'snoozed',
      () => {
        this.confirmSnoozes(new Set([itemId]))
        return until
      },
      (error) => {
        if (!(error instanceof MarkLost)) this.putSnooze(itemId, before)
      },
    )
  }

  private confirmSnoozes(ids: ReadonlySet<string>): void {
    if (ids.size === 0) return
    try {
      this.save((state) => {
        for (const snooze of state.snoozes) if (ids.has(snooze.itemId)) delete snooze.unconfirmed
      })
    } catch (error) {
      // The item is snoozed and its Snooze is in the file: the next tick() confirms it.
      this.deps.log?.('[assistant] a Snooze was not confirmed yet', error)
    }
  }

  /**
   * Wakes the snoozed items that are due, whose subject changed since, or that have no Snooze: so come back those a pair
   * found snoozed when it was made. A Snooze goes only once its item is known to be snoozed no longer. An item of a Machine
   * that cannot be asked keeps everything as it is; one whose mark failed is tried again in a minute. Nothing on the
   * Machine of a pair where the Assistant does not work: the Snoozes of its items are on the other one. A Project whose
   * items cannot be read costs only its own; the file of the section is cleaned last, so that a disk that refuses it does
   * not keep an item asleep.
   */
  tick(): void {
    if (this.deps.elsewhere?.() === true) return
    const core = this.deps.core()
    if (core === null) return
    const now = this.deps.now()
    const waits = (id: string): boolean => this.marking.has(id) || this.away(id)
    const read = new Map<string | null, readonly AttentionItem[] | null>()
    const itemsOf = (scope: string | null): readonly AttentionItem[] | null => {
      if (!read.has(scope)) read.set(scope, this.reads.items(core, scope))
      return read.get(scope) ?? null
    }
    const { snoozes } = this.load()
    const listed = new Set(this.scopes())
    const over = new Set<string>()
    const confirmed = new Set<string>()
    const due: AttentionItem[] = []
    for (const snooze of snoozes) {
      if (waits(snooze.itemId)) continue
      // An item of the other Machine and of no Project (its Limits) is not known here: its Snooze waits for a move back.
      if (snooze.scope === null && foreignOf(snooze.itemId) !== null) continue
      // Nor is one of a Project removed from the list, on either Machine: its Snooze waits for the Project (worfy-polish 591).
      if (!listed.has(snooze.scope)) continue
      const items = itemsOf(snooze.scope)
      if (items === null) continue
      const item = items.find((each) => each.id === snooze.itemId)
      if (item === undefined || item.state !== 'snoozed') over.add(snooze.itemId)
      else {
        if (snooze.unconfirmed === true) confirmed.add(snooze.itemId)
        if (snooze.until === null ? item.revision !== snooze.revision : now >= snooze.until) due.push(item)
      }
    }
    const held = new Set(snoozes.map((snooze) => snooze.itemId))
    for (const item of this.scopes().flatMap((scope) => itemsOf(scope) ?? [])) if (item.state === 'snoozed' && !held.has(item.id) && !waits(item.id)) due.push(item)
    for (const item of due) this.wake(item, now)
    this.dropSnoozes(over)
    this.confirmSnoozes(confirmed)
  }

  private wake(item: AttentionItem, now: number): void {
    const since = now - (this.wakeFailed.get(item.id) ?? Number.NEGATIVE_INFINITY)
    if (since >= 0 && since < WAKE_RETRY_MS) return
    const made = (): void => {
      this.wakeFailed.delete(item.id)
      this.dropSnoozes(new Set([item.id]))
      this.changed()
    }
    const failed = (error: unknown): void => {
      this.wakeFailed.set(item.id, now)
      this.deps.log?.('[assistant] a snoozed item was not woken: it is tried again in a minute', error)
    }
    try {
      // `failed` heard of it: what is left of a rejection says nothing new.
      const asked = this.mark(item, 'new', made, failed)
      if (asked instanceof Promise) asked.catch(() => undefined)
    } catch {
      // The same.
    }
  }

  /** Like, dislike, or take the rating back (null); answers the rule a dislike of an item wrote. */
  rate(target: RatingTarget, rating: Rating | null): { id: string; text: string } | null {
    const key = ratingKey(target)
    const before = this.load().ratings.find((each) => each.key === key)
    const item = this.ratedItem(target)
    if (before?.rating === rating) {
      const rule = before?.rule === undefined ? undefined : this.deps.duties.rules().find((each) => each.id === before.rule)
      return rule === undefined ? null : { id: rule.id, text: this.ruleText(rule, this.names()) }
    }
    // Taking a rating back uncounts it at its duty; a dislike's rule goes with it, and the items it hid wait again —
    // unless another rating still holds that rule (a dislike of the item and one of a journal row it caused).
    const held = before?.rule !== undefined && this.load().ratings.some((each) => each.key !== key && each.rule === before.rule)
    const ruleId = before?.rule === undefined || held ? null : before.rule
    if (before?.counted !== undefined) this.deps.duties.unrate(before.counted.duty, before.counted.item, before.rating, ruleId, before.counted.run)
    else if (ruleId !== null) this.deps.duties.deleteRule(ruleId)
    let rule: MemoryRule | null = null
    if (rating !== null && item !== null) rule = this.deps.duties.rate(item, rating)
    const counted = rating !== null && item !== null && item.duty !== null ? { duty: item.duty, item: item.id, run: this.deps.duties.runOf(item.duty) } : undefined
    this.save((state) => {
      state.ratings = state.ratings.filter((each) => each.key !== key)
      if (rating !== null) state.ratings.push({ key, rating, at: this.deps.now(), ...(rule === null ? {} : { rule: rule.id }), ...(counted === undefined ? {} : { counted }) })
    })
    return rule === null ? null : { id: rule.id, text: this.ruleText(rule, this.names()) }
  }

  private names(): Map<string, string> {
    return new Map(this.deps.projects().map((project) => [project.id, project.name]))
  }

  /** The item whose duty a rating reaches; null for a message, a proposal or the summary, which have none. */
  private ratedItem(target: RatingTarget): AttentionItem | null {
    switch (target.kind) {
      case 'item':
        return this.find(target.id)
      case 'journal': {
        const line = this.deps.journal().find((each) => journalId(each) === target.id)
        if (line === undefined) throw new Error('This line is no longer in the journal')
        return this.allItems().find((item) => item.id === line.item) ?? null
      }
      case 'message':
        if (!this.load().conversation.some((message) => message.id === target.id)) throw new Error('This message is no longer there')
        return null
      case 'proposal':
        if (!this.deps.proposals.list().some((proposal) => proposal.id === target.id)) throw new Error(PROPOSAL_GONE)
        return null
      case 'summary':
        if (this.deps.summaryText?.().shown?.id !== target.id) throw new Error('This text is no longer shown')
        return null
    }
  }

  /** Deletes a rule of the user's dislikes (Show again): the items it hid wait again. */
  forgetRule(ruleId: string): void {
    this.deps.duties.deleteRule(ruleId)
    this.save((state) => {
      state.ratings = state.ratings.filter((each) => each.rule !== ruleId)
    })
  }

  dismissProposal(proposalId: string): void {
    this.deps.proposals.remove(proposalId)
    this.changed()
  }

  /** The card «before → after» of a proposal: its rows now, or as they were when the user applied it; null without a change. */
  private changeCard(proposal: AssistantProposal): WindowProposal['change'] {
    if (proposal.change == null) return null
    if (proposal.applied != null) return { rows: proposal.applied.rows, applied: proposal.applied.at, undoable: proposal.applied.before !== undefined }
    if (this.deps.settings === undefined) return { rows: [], applied: null }
    try {
      return { rows: changeRows(proposal.change, this.deps.settings.now()), applied: null }
    } catch (error) {
      this.deps.log?.('[assistant] the rows of a change could not be read', error)
      return { rows: [], applied: null }
    }
  }

  /**
   * Apply under a card «before → after» (ticket 15; story 26): the only way a change the Assistant proposed reaches the
   * settings. Applied once; the card keeps its rows as they were and when. A change the settings refuse throws, with the
   * reason, and the card stays as it was.
   */
  apply(proposalId: string): void {
    const proposal = this.deps.proposals.list().find((each) => each.id === proposalId)
    if (proposal === undefined) throw new Error(PROPOSAL_GONE)
    if (proposal.change == null) throw new Error('This proposal changes no setting')
    if (proposal.applied != null) throw new Error('This change is applied already')
    const settings = this.deps.settings
    if (settings === undefined) throw new Error('Settings cannot be changed here')
    const now = settings.now()
    const rows = changeRows(proposal.change, now)
    // What Undo puts back (ticket 25): each setting the change names, as it is before this Apply.
    const before = changeBefore(proposal.change, now)
    settings.apply(proposal.change)
    this.deps.proposals.update(proposalId, { applied: { at: this.deps.now(), rows, before } })
    this.changed()
  }

  /**
   * Undo under an applied card «before → after» (ticket 25; the prototype's `undoapply`): each setting the change named
   * goes back to the value it had before the Apply, through the same path as Apply, and the card is not applied again
   * (Apply shows once more). Refused whole, changing nothing, when any of those settings no longer holds the value the
   * Apply gave it — the user or another card changed it since — and the refusal names them: Undo never overwrites a
   * later choice. Writes the line «Undid the settings change» to the journal.
   */
  undo(proposalId: string): void {
    const proposal = this.deps.proposals.list().find((each) => each.id === proposalId)
    if (proposal === undefined) throw new Error(PROPOSAL_GONE)
    if (proposal.change == null || proposal.applied == null) throw new Error('This change is not applied')
    if (proposal.applied.before === undefined) throw new Error('This change was applied before Undo existed: change it back in Settings → Assistant')
    const settings = this.deps.settings
    if (settings === undefined) throw new Error('Settings cannot be changed here')
    const moved = changedSince(proposal.change, settings.now())
    if (moved.length > 0) throw new Error(`Changed since Apply, so Undo would overwrite it: ${moved.join(', ')}. Change it in Settings → Assistant`)
    settings.apply(proposal.applied.before)
    this.deps.proposals.update(proposalId, { applied: null })
    const ofRules = new Set(Object.keys(proposal.change.duties ?? {}).map(projectOfDuty))
    this.deps.record?.({
      at: this.deps.now(),
      action: SETTINGS_UNDO_ACTION,
      by: 'user',
      item: `proposal:${proposal.id}`,
      duty: null,
      // Of a Project local to this Machine when the card is: its line then stays here too (sources).
      projectId: this.deps.projects().find((project) => project.localOnly === true && ofRules.has(project.id))?.id ?? null,
      itemKind: null,
      itemText: `Before → after card: ${proposal.title}`,
      mode: null,
      sessionId: null,
      outcome: 'done',
      detail: proposal.applied.rows.map((row) => `${row.label}: ${row.after} → ${row.before}`).join('; '),
    })
    this.changed()
  }

  /**
   * Start of a prepared Session, on the user's click, with exactly the text they read. A Promise for a Project of the other
   * Machine of the pair; one whose text may not have reached the Session comes with `problem`, and its proposal stays.
   *
   * A suggestion starts one Session, whoever clicks: a proposal no longer in the book is refused, as a suggestion whose
   * Start is under way on either Machine is, or whose Session has its Node still: another Machine is asked for one of its
   * own. After a Start that made none, or whose answer the link lost ("May have been started: check the Canvas"), the
   * person may press it again.
   */
  start(request: StartRequest): StartedSession | Promise<StartedSession> {
    const { projectId, text } = request
    const project = this.deps.projects().find((each) => each.id === projectId)
    const startThere = this.deps.startThere?.bind(this.deps)
    if (project === undefined || (project.machine !== undefined && startThere === undefined)) throw new Error(`${NOT_THIS_MACHINE}: ${projectId} is not one`)
    const of = this.suggestionsOf(request)
    const keys = of.map(({ kind, id }) => `${kind}:${id}`)
    if (keys.some((key) => this.starting.has(key))) throw new Error(START_ON_ITS_WAY)
    const made = of[0] === undefined ? undefined : this.madeOf(of[0])
    const there = made !== undefined && isForeign(made.projectId) ? this.deps.nodeThere?.(made.projectId, made.nodeId) : undefined
    if (made !== undefined && there === undefined) throw new Error(START_MADE)
    if (there === undefined && (project.machine === undefined || startThere === undefined)) return this.started(request, of, this.deps.start(projectId, text))
    const run = async (): Promise<StartedThere> => {
      if (there !== undefined && (await there)) throw new Error(START_MADE)
      return project.machine === undefined || startThere === undefined ? this.deps.start(projectId, text) : startThere(projectId, text)
    }
    for (const key of keys) this.starting.add(key)
    return run()
      .then((started) => this.started(request, of, started))
      .finally(() => {
        for (const key of keys) this.starting.delete(key)
      })
  }

  /**
   * What a Start is of, as it stands now: first the suggestion it may be refused for — the Assistant's proposal, or the item
   * worfy itself prepared the text for — then the item of that proposal, whose own text would start the same work again.
   * Empty: of nothing. Throws for a proposal that is gone.
   */
  private suggestionsOf({ itemId, proposalId }: StartRequest): Suggestion[] {
    const proposal = proposalId === null ? undefined : this.deps.proposals.list().find((each) => each.id === proposalId)
    if (proposalId !== null && proposal === undefined) throw new Error(PROPOSAL_GONE)
    const about = itemId ?? proposal?.item ?? null
    const item: Suggestion[] = about === null ? [] : [{ kind: 'item', id: about, version: this.allItems().find((each) => each.id === about)?.revision ?? '' }]
    // A proposal without a text of its own stands on an item beside worfy's text.
    return proposal === undefined || (proposal.prepare === null && itemId !== null) ? item : [suggestedText(proposal.id, proposal.prepare?.text ?? ''), ...item]
  }

  /**
   * The Node of the Session a suggestion started, unless it is known to be gone. One of the other Machine may be gone: only
   * that Machine knows, while it is in the pair and has the Project.
   */
  private madeOf({ kind, id, version }: Suggestion): StartedOf['node'] {
    const node = this.load().starts?.find((made) => made.kind === kind && made.id === id && made.version === version)?.node
    if (node === undefined) return undefined
    const gone = isForeign(node.projectId) ? this.leftPair(node.projectId) : this.deps.hasNode?.(node.projectId, node.nodeId) === false
    return gone ? undefined : node
  }

  /** Whether `projectId` is of a Machine this one is in no pair with any more, or a Project the other Machine no longer has. */
  private leftPair(projectId: string): boolean {
    return isForeign(projectId) && !this.away(projectId) && !this.deps.projects().some((project) => project.id === projectId)
  }

  /** The Session is there: whatever cannot be written after it, the answer says so, and no second one starts. */
  private started(request: StartRequest, of: readonly Suggestion[], started: StartedThere): StartedSession {
    const { projectId, itemId, proposalId } = request
    const quietly = (run: () => void): boolean => {
      try {
        run()
        return true
      } catch (error) {
        this.deps.log?.('[assistant] what a started Session changes was not kept', error)
        return false
      }
    }
    let gone = false
    if (started.problem === undefined) {
      quietly(() => {
        const item = itemId === null ? undefined : this.allItems().find((each) => each.id === itemId)
        if (item === undefined) return
        this.seen(item)
        this.react(item, 'accepted')
      })
      gone = quietly(() => {
        if (proposalId !== null && this.deps.proposals.list().some((proposal) => proposal.id === proposalId)) this.deps.proposals.remove(proposalId)
      })
    }
    const node = { projectId, nodeId: started.nodeId }
    this.made(of.filter(({ kind }) => kind === 'item' || !gone).map((each) => ({ ...each, node })))
    this.changed()
    return { projectId, ...started }
  }

  /** Notes the Session of the suggestions that still stand; the notes of suggestions that are gone go. */
  private made(of: readonly StartedOf[]): void {
    if (of.length === 0) return
    const proposals = new Set(this.deps.proposals.list().map((proposal) => proposal.id))
    const items = new Set(this.allItems().map((item) => item.id))
    const stands = ({ kind, id }: StartedOf): boolean => (kind === 'proposal' ? proposals.has(id) : items.has(id) || this.mayBeThere(id))
    this.keep((state) => void (state.starts = [...(state.starts ?? []).filter((each) => stands(each) && !of.some(({ kind, id }) => each.kind === kind && each.id === id)), ...of]), 'the note of a started Session')
  }

  private newId(): string {
    return this.deps.newId?.() ?? randomUUID()
  }

  private lineOf(line: ChatLine): ConversationMessage {
    return { id: this.newId(), at: this.deps.now(), who: 'assistant', text: CHAT_LINE_TEXT[line], state: 'done', reason: 'user', rating: null, line }
  }

  /**
   * New chat (worfy-polish 371): the user's next message begins a new conversation. The messages stay, above a line: one
   * line, however often it is asked for — a second click, another window — while the user wrote nothing below it. An
   * answer under way comes where it was asked for.
   */
  newChat(): void {
    const assistant = this.deps.assistant()
    if (assistant === null) throw new Error(ASSISTANT_OFF)
    assistant.newChat()
    if (this.sinceLine(this.load().conversation).some((message) => message.who === 'you')) this.save((state) => void state.conversation.push(this.lineOf('new-chat')))
  }

  /** The messages below the last line. */
  private sinceLine(messages: readonly ConversationMessage[]): readonly ConversationMessage[] {
    return messages.slice(messages.findLastIndex((message) => message.line !== undefined) + 1)
  }

  /**
   * A new Session took the message `id`: a line above it when the conversation the user sees there is not the one the
   * Assistant remembers — it could not go on (`lost`), or worfy knows no Session of it (messages of a worfy that started
   * one for each).
   */
  private startedAnew(id: string, lost: boolean): void {
    const { conversation } = this.load()
    const at = conversation.findIndex((message) => message.id === id)
    if (at < 0) return
    const above = this.sinceLine(conversation.slice(0, at))
    const answered = above.some((message) => message.who === 'assistant' && message.reason === 'user' && message.state === 'done')
    if (lost || answered) this.save((state) => void state.conversation.splice(at, 0, this.lineOf('not-continued')))
  }

  /** The note above the message `id` that the chat may do everything now (worfy-polish ticket 556); the conversation goes on. */
  private doesMore(id: string): void {
    this.save(({ conversation }) => {
      const at = conversation.findIndex((message) => message.id === id)
      // Not of the reason `user`: it is no answer the Assistant remembers (startedAnew).
      if (at >= 0) conversation.splice(at, 0, { id: this.newId(), at: this.deps.now(), who: 'assistant', text: CHAT_DOES_MORE, state: 'done', reason: 'intro', rating: null, note: true })
    })
  }

  /** The user's Allow or Deny to what Claude Code asks in the chat; false when it is no longer open. */
  answerQuestion(requestId: string, optionId: string): boolean {
    return this.deps.questions?.answer(requestId, optionId) ?? false
  }

  private answerTo(id: string, at: number): ConversationMessage {
    return { id, at, who: 'assistant', text: '', state: 'pending', reason: 'user', rating: null }
  }

  /**
   * The user writes to the Assistant: their message, then the Assistant's answer when it comes. While another answer is
   * under way the message waits (`waiting`), with no answer of its own until its turn comes.
   */
  send(text: string): void {
    const assistant = this.deps.assistant()
    if (assistant === null) throw new Error(ASSISTANT_OFF)
    const now = this.deps.now()
    const [id, answer] = [this.newId(), this.newId()]
    const waits = this.load().conversation.some((message) => message.state === 'pending' || message.waiting === true)
    const mine: ConversationMessage = { id, at: now, who: 'you', text, state: 'done', reason: 'user', rating: null, ...(waits ? { waiting: true } : {}) }
    this.save((state) => void state.conversation.push(mine, ...(waits ? [] : [this.answerTo(answer, now)])))
    this.steps.keepOnly(new Set(this.load().conversation.slice(-CONVERSATION_KEEP).map((message) => message.id)))
    const stop = new AbortController()
    this.open.set(id, { answer, stop })
    const settle = (run: AssistantRunLike): void | Promise<void> => {
      this.open.delete(id)
      // One that was taken back is gone from the chat; any other has an answer, whatever it says.
      this.begin(id, answer)
      const said = run.outcome === 'answered' && run.text !== null && run.text.trim() !== '' ? run.text : null
      if (said === null) {
        const now = this.deps.now()
        const time = noAnswerTime(run, now)
        return this.answer(answer, { text: noAnswerText(run, now), state: 'failed', ...(time === null ? {} : { time }) })
      }
      const round = parseRound(said)
      if (round.kind !== 'round') return this.answer(answer, { text: said, state: 'done' })
      // Known before the answer shows: no button stands on somebody else's questions, not for a moment.
      return this.steps.read(this.sinceLine(this.load().conversation).map((message) => message.id), round).then((copied) => this.answer(answer, { text: said, state: 'done', ...(copied ? { copied } : {}) }))
    }
    const run = assistant.userMessage(text, {
      signal: stop.signal,
      onStart: () => this.begin(id, answer),
      onSteps: (steps) => this.wentOn(answer, steps),
      onNew: ({ lost, doesMore }) => (doesMore === true ? this.doesMore(id) : this.startedAnew(id, lost)),
    })
    if (run === null) return void settle({ outcome: 'stopped', text: null })
    // Its own work ends with the run: until the answer is written, a quit or a restart would lose it.
    const workOver = chatWorkStarted()
    void run
      .then(settle, (error: unknown) => {
        this.deps.log?.('[assistant] a message of the user got no answer', error)
        return settle({ outcome: 'failed', text: null })
      })
      .finally(workOver)
  }

  /** The turn of the message `id` came: its answer is on its way, under it. */
  private begin(id: string, answer: string): void {
    if (!this.load().conversation.some((message) => message.id === id && message.waiting === true)) return
    this.keep(({ conversation }) => {
      const at = conversation.findIndex((message) => message.id === id)
      conversation.splice(at, 1, withoutWaiting(conversation[at]!), this.answerTo(answer, this.deps.now()))
    })
  }

  /** What went on in the answer `id`. */
  private wentOn(id: string, steps: readonly StepEvent[]): void {
    this.steps.add(id, steps)
    const message = this.load().conversation.find((each) => each.id === id)
    // Once: the steps themselves are not in the file of the section.
    if (message !== undefined && message.steps !== true) this.keep(({ conversation }) => void Object.assign(conversation.find((each) => each.id === id)!, { steps: true }))
    else this.changed()
  }

  /** The user's Stop of the answer `id`: it ends as it is, and what was written after it goes on. False when it ended already. */
  stopAnswer(id: string): boolean {
    const open = [...this.open.values()].find(({ answer }) => answer === id)
    if (open === undefined || !this.load().conversation.some((message) => message.id === id && message.state === 'pending')) return false
    open.stop.abort()
    return true
  }

  /** The user takes back their message `id`, which still waits: it leaves the chat and goes nowhere. False when its turn came. */
  unsend(id: string): boolean {
    const open = this.open.get(id)
    if (open === undefined || !this.load().conversation.some((message) => message.id === id && message.waiting === true)) return false
    this.save((state) => void (state.conversation = state.conversation.filter((message) => message.id !== id)))
    open.stop.abort()
    return true
  }

  /** The steps of the answers `ids`, for the strips above them; with `index` that one step of the first answer, whole. */
  async stepsOf(ids: readonly string[], index?: number): Promise<ChatStrip[]> {
    const known = new Set(this.load().conversation.flatMap((message) => (message.steps === true ? [message.id] : [])))
    const asked = ids.filter((id) => known.has(id))
    if (index === undefined) return this.steps.strips(asked)
    const step = asked[0] === undefined ? null : await this.steps.step(asked[0], index)
    return step === null ? [] : [step]
  }

  /** The pending answer ends in any case. */
  private answer(id: string, change: Pick<ConversationMessage, 'text' | 'state' | 'copied' | 'time'>): void {
    this.keep((state) => {
      const message = state.conversation.find((each) => each.id === id)
      if (message !== undefined) Object.assign(message, change, { at: this.deps.now() })
    })
  }

  /** The edit shows in any case: a file that cannot be written has it with the next save. `what` it is, for the log. */
  private keep(edit: (state: WindowState) => void, what = 'an answer in the chat'): void {
    try {
      this.save(edit)
    } catch (error) {
      this.deps.log?.(`[assistant] ${what} was not kept in the file of the section`, error)
      edit(this.load())
      this.changed()
    }
  }

  /**
   * A finished run of the Assistant (ticket 10, onAssistantRun): the text of a wake that answered joins the conversation.
   * The run of the user's message is not posted again — send() shows its answer — and a run without an answer posts
   * nothing, but for the one that says that the wakes break one after another.
   */
  noteWakeRun(run: { reason: 'urgent' | 'batch' | 'morning' | 'user'; outcome: AssistantRunLike['outcome']; text: string | null; stuck?: AssistantRun['stuck'] }): void {
    if (run.stuck != null) {
      const { stuck } = run
      const text = stuckText(stuck, this.allItems().find((item) => item.id === stuck.itemId)?.text ?? null)
      this.keep((state) => void state.conversation.push({ id: this.newId(), at: this.deps.now(), who: 'assistant', text, state: 'failed', reason: run.reason, rating: null }))
    }
    if (run.reason === 'user' || run.outcome !== 'answered' || run.text === null) return
    this.noteAssistantMessage(run.reason, run.text)
  }

  /**
   * A message of the Assistant from one of its wakes (ticket 10), or one of its introduction (ticket 16), whose last
   * message hands over the proposal of the first setup: its card follows it.
   */
  noteAssistantMessage(reason: 'urgent' | 'batch' | 'morning' | 'intro', text: string, proposalId: string | null = null): void {
    if (text.trim() === '') return
    const message: ConversationMessage = { id: this.newId(), at: this.deps.now(), who: 'assistant', text, state: 'done', reason, rating: null, ...(proposalId === null ? {} : { proposalId }) }
    const post = (state: WindowState): void => void state.conversation.push(message)
    if (reason === 'intro') this.save(post)
    else this.keep(post)
    // A wake's own message reaches the conversation from its run (session/runner.ts).
    if (reason === 'intro') this.deps.assistant()?.tell({ at: message.at, reason, text })
  }
}
