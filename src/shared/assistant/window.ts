// What the window shows of the Assistant (worfy-assistant ticket 14; spec, implementation decisions, UI; stories 1, 2, 16,
// 21–23, 35, 38 and 39): the section of the rail — what waits, with the reason, the source and the duty of each item;
// the proposals with Dismiss, Snooze, Open and Prepare; like and dislike on every message; the journal; the summary;
// the conversation; the line of usage — and the Assistant's own notifications. main builds the view
// (src/main/assistant/window/view.ts) from the attention core, the duties, the proposals, the journal of actions and the
// usage ledger; the window draws it (src/renderer/assistant/) and changes nothing itself: every click goes back to main.
import { z } from 'zod'
import { agentEvent, permissionRequestEvent } from '../agent/events'
import { accessLevelSchema } from '../ipc/link'
import { LIMITS_SHARE_METHODS } from './budget'
import { attentionSourceSchema, attentionStateSchema, attentionSubjectSchema, isUrgentStop, type AttentionItem } from './attention'
import { offerViewSchema } from './intro'
import { linkedMachineWaitsSchema } from './linked'
import { scheduleProposalSchema } from './schedule-proposal'
import { changeRowSchema } from './settings-change'

/**
 * Where Open takes the user: a Session on the Canvas, the Pull requests view on a PR, the Pipeline board of a Project, a
 * page of a source (a Slack message, a Jira issue, a CI run), the Health check, or the Project itself.
 */
export const openTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), projectId: z.string(), nodeId: z.string() }),
  z.object({ kind: z.literal('pr'), projectId: z.string(), repo: z.string(), number: z.number().int().positive() }),
  z.object({ kind: z.literal('pipeline'), projectId: z.string() }),
  z.object({ kind: z.literal('project'), projectId: z.string() }),
  z.object({ kind: z.literal('url'), url: z.string() }),
  z.object({ kind: z.literal('health') }),
])
export type OpenTarget = z.output<typeof openTargetSchema>

export const RATINGS = ['like', 'dislike'] as const
export const ratingSchema = z.enum(RATINGS)
export type Rating = z.output<typeof ratingSchema>

/**
 * Prepare: the Session the user may start, in a Project of this Machine, with exactly this text — the Assistant's
 * (a proposal of `worfy-app`) or worfy's own (the fix of a red main branch, a text of the duty). Nothing starts it but the
 * user's Start (ADR-0114, boundary 3).
 */
export const prepareViewSchema = z.object({
  projectId: z.string(),
  /** The name of the Project the Session starts in (projectId), which may not be the item's; null for one this Machine lacks. */
  projectName: z.string().nullable(),
  text: z.string(),
  by: z.enum(['assistant', 'worfy']),
})
export type PrepareView = z.output<typeof prepareViewSchema>

/**
 * The Session that was started on a card already, while its Node is there. `again`: Start may be tried all the same — of
 * another text, or because only the Machine of that Node knows whether it is still there, and Start asks it.
 */
export const startedViewSchema = z.object({ open: openTargetSchema, again: z.boolean() })
export type StartedView = z.output<typeof startedViewSchema>

export const windowItemSchema = z.object({
  /** The core's id of the item. */
  id: z.string(),
  /** The id the Assistant names it by in its answers (src/main/assistant/public-id.ts); absent in a view of an older worfy. */
  ref: z.string().optional(),
  /** The item's one line. */
  title: z.string(),
  /** Why it matters: the «why» of the Assistant's proposal for it; null without one. */
  why: z.string().nullable(),
  source: attentionSourceSchema,
  /** The source in words: «Session», «Slack», «CI of the main branch»… */
  sourceLabel: z.string(),
  subject: attentionSubjectSchema,
  kind: z.string(),
  projectId: z.string().nullable(),
  /** The Project's name; null for the Machine's own item or a Project no longer in the list. */
  projectName: z.string().nullable(),
  /** The duty that raised it. */
  duty: z.object({ id: z.string(), title: z.string() }).nullable(),
  urgent: z.boolean(),
  state: attentionStateSchema,
  startedAt: z.number(),
  lastAt: z.number(),
  /** Written by another person (an outside source): the Assistant reads it as data, and the window marks it so. */
  outside: z.object({ author: z.string(), at: z.string(), url: z.string() }).nullable(),
  /** The Assistant's open proposal for the item; null without one. */
  proposalId: z.string().nullable(),
  prepare: prepareViewSchema.nullable(),
  started: startedViewSchema.optional(),
  open: openTargetSchema.nullable(),
  rating: ratingSchema.nullable(),
  /** When it is snoozed: until when (ms), or null for «until something changes». */
  snoozedUntil: z.number().nullable().optional(),
  /**
   * The speech card already told of it (worfy-polish 161): the user closed the card while the item waited for it, and
   * nothing came on the item since. The card tells only of what is not; the item stays in the list as it is.
   */
  cardSeen: z.boolean().optional(),
  /** How many events are glued into the item: what the card showed of it, which its Close marks as told (worfy-polish 161). */
  events: z.number().int().positive().optional(),
  /** Of the other Machine of a pair that cannot be asked now (worfy-assistant-home ticket 02): the item as it was last known. */
  unavailable: z.boolean().optional(),
})
export type WindowItem = z.output<typeof windowItemSchema>

/**
 * A proposal of the Assistant that answers no item shown now (one the user asked for in the conversation), or one that
 * changes a setting: its card is always among the proposals, never on an item.
 */
export const windowProposalSchema = z.object({
  id: z.string(),
  title: z.string(),
  why: z.string(),
  prepare: prepareViewSchema.nullable(),
  started: startedViewSchema.optional(),
  /**
   * The card «before → after» of a change of the settings (ticket 15): each setting as it is now and as it would be;
   * once the user applied it, the rows as they were then and when, and whether Undo may take it back (ticket 25: absent
   * or false for one applied before Undo existed). Null for a proposal that changes no setting.
   */
  change: z.object({ rows: z.array(changeRowSchema), applied: z.number().nullable(), undoable: z.boolean().optional() }).nullable(),
  /**
   * A Schedule the Assistant proposes, or a change of one (worfy-schedules ticket 09): the window draws its card from the
   * Schedules it reads and asks main for the dates; only the person's click on it changes a Schedule. Absent or null: none.
   */
  schedule: scheduleProposalSchema.nullable().optional(),
  /** The card is of a Schedule, and the Assistant works on the other Machine of a pair (worfy-assistant-home ticket 03): it is set up there. */
  scheduleThere: z.boolean().optional(),
  createdAt: z.number(),
  rating: ratingSchema.nullable(),
})
export type WindowProposal = z.output<typeof windowProposalSchema>

/** Who did what a line of the journal tells: main by itself (no model), the Assistant, the user. */
export const JOURNAL_ACTORS = ['worfy', 'assistant', 'you'] as const

export const journalRowSchema = z.object({
  id: z.string(),
  at: z.number(),
  by: z.enum(JOURNAL_ACTORS),
  /** What was done, in words. */
  text: z.string(),
  outcome: z.enum(['done', 'refused', 'escalated']),
  /** The item that caused it: its id, its line, and whether it still waits (a click shows it). */
  cause: z.object({ itemId: z.string(), text: z.string(), open: z.boolean() }),
  duty: z.string().nullable(),
  rating: ratingSchema.nullable(),
})
export type JournalRow = z.output<typeof journalRowSchema>

/**
 * Why a message of the Assistant came: the user wrote, one of its wakes (urgent, a batch, the morning), or its
 * introduction the first time it was turned on (ticket 16).
 */
export const MESSAGE_REASONS = ['user', 'urgent', 'batch', 'morning', 'intro'] as const

/**
 * A line of worfy's own across the conversation (worfy-polish ticket 371): `new-chat` — the person began a new one with
 * New chat; `not-continued` — the one above could not go on, and a new one began by itself. What is above a line the
 * Assistant does not remember.
 */
export const CHAT_LINES = ['new-chat', 'not-continued'] as const
export type ChatLine = (typeof CHAT_LINES)[number]

/** The note a conversation from before worfy-polish ticket 556 gets once, with its first message that may do everything. */
export const CHAT_DOES_MORE =
  'This chat can do more now: read and change files, run commands, use GitHub, the web, your skills and MCP servers. What leaves this machine or cannot be undone, it shows you first. Settings → Assistant → What the chat may do turns this off.'

/** The words of a line. A worfy older than the lines shows them as a message of the Assistant. */
export const CHAT_LINE_TEXT: Readonly<Record<ChatLine, string>> = {
  'new-chat': 'New chat',
  'not-continued': 'The conversation above could not be continued. Assistant does not remember it: a new one starts here.',
}

export const conversationMessageSchema = z.object({
  id: z.string(),
  at: z.number(),
  who: z.enum(['you', 'assistant']),
  text: z.string(),
  /** `pending`: the Assistant has not answered yet; `failed`: it did not answer. */
  state: z.enum(['done', 'pending', 'failed']),
  reason: z.enum(MESSAGE_REASONS),
  rating: ratingSchema.nullable(),
  /** A proposal the message hands over — the first setup of the introduction (ticket 16): its card follows the message. */
  proposalId: z.string().nullable().optional(),
  /** This is no message but a line across the conversation; its words are in `text` too. */
  line: z.enum(CHAT_LINES).optional(),
  /**
   * This is a note of worfy's own in the conversation, which goes on through it (worfy-polish ticket 556): what the chat may
   * do now. No kind of `line`: a worfy that does not know one of those would set the whole file aside.
   */
  note: z.literal(true).optional(),
  /**
   * The user's message waits for the answer before it (worfy-polish ticket 558): it went nowhere yet, and may be taken
   * back. No kind of `state`, for the reason `note` is none of `line`.
   */
  waiting: z.literal(true).optional().catch(undefined),
  /** The answer has steps: `assistant.steps` has them, and while it is under way the view does (`work`). */
  steps: z.literal(true).optional().catch(undefined),
  /** The round of questions in the answer is somebody's that the Assistant read (worfy-live-blocks ticket 08): it is drawn as text. */
  copied: z.literal(true).optional().catch(undefined),
  /**
   * The time `text` names, by the clock of the Machine the Assistant works on (NamedTime; worfy-polish ticket 610): a window
   * writes it by its own. An older worfy, which does not know the field, shows the words of a conversation it is shown; a
   * move of the Assistant to it is refused as a whole ("Update worfy", src/main/assistant/home/set.ts), and nothing is lost.
   */
  time: z.object({ at: z.number(), words: z.string().min(1) }).optional().catch(undefined),
})
export type ConversationMessage = z.output<typeof conversationMessageSchema>

/**
 * An answer of the Assistant to the user, where a list of tasks and a round of questions are drawn with buttons
 * (worfy-live-blocks ticket 08). Not in what it writes by itself: a wake is told nothing of either.
 */
export const isAnswerToUser = ({ who, state, reason, line, note }: ConversationMessage): boolean => who === 'assistant' && state === 'done' && reason === 'user' && line === undefined && note === undefined

/**
 * The steps of one answer in the chat (worfy-polish ticket 558): the events of an ordinary Session, for the one strip of
 * icons both are drawn by. `first`: the number of the first event among all of the answer's. `bare`: the events are those
 * the other Machine of a pair gets, with the name, the state and the time of each step and none of its texts.
 */
export const chatStripSchema = z.object({ messageId: z.string(), first: z.number().int().nonnegative(), events: z.array(agentEvent), bare: z.literal(true).optional() })
export type ChatStrip = z.output<typeof chatStripSchema>

/**
 * Why the text of Summary is not up to date (worfy-polish ticket 370): the Assistant is off, the Limits or the daily limit
 * hold the request, it had no answer in time, or it failed. `until`: when what holds it lets go by itself, ms.
 */
export const summaryProblemSchema = z.object({ kind: z.enum(['off', 'limits', 'daily-limit', 'timed-out', 'failed']), until: z.number().nullable() })
export type SummaryProblem = z.output<typeof summaryProblemSchema>

/** What goes on in worfy now, in plain words, written by a small model while the tab Summary is open (src/main/assistant/summary/). */
export const summaryTextSchema = z.object({
  /** The last text written: plain text, and the moment it holds for. Null while there is none. */
  shown: z.object({ id: z.string(), at: z.number(), text: z.string() }).nullable(),
  /** The state changed and a new text is on its way: «Updating…». */
  writing: z.boolean(),
  /** Why the last try gave no text; null when it did. */
  problem: summaryProblemSchema.nullable(),
  /** The person's rating of the text shown. */
  rating: ratingSchema.nullable(),
})
export type SummaryText = z.output<typeof summaryTextSchema>

/**
 * The summary: worfy's own count of the last SUMMARY_HOURS over every Project of this Machine, without the model, and the
 * text of what goes on now.
 */
export const summaryViewSchema = z.object({
  since: z.number(),
  /** Items that came in the period. */
  came: z.number().int().nonnegative(),
  /** Actions of the closed list done by worfy or the Assistant in the period. */
  done: z.number().int().nonnegative(),
  /** Autopilot runs that stopped in the period. */
  stopped: z.number().int().nonnegative(),
  /** Items that wait for the user now. */
  waiting: z.number().int().nonnegative(),
  projects: z.array(z.object({ projectId: z.string().nullable(), name: z.string(), came: z.number(), waiting: z.number(), urgent: z.number() })),
  /** The items to take first: urgent first, then the oldest. */
  first: z.array(z.string()),
  text: summaryTextSchema,
})
export type SummaryView = z.output<typeof summaryViewSchema>

/** How many hours back the summary looks. */
export const SUMMARY_HOURS = 16

/**
 * What the Assistant spent (ticket 05): tokens today and this week, and its share of each Limits window, always an
 * estimate (worfy sees only the whole percentage of a window).
 */
export const usageViewSchema = z.object({
  today: z.number().nonnegative(),
  week: z.number().nonnegative(),
  /** Percent of the window, 0..100; null when the window is not known. */
  fiveHour: z.number().nonnegative().nullable(),
  sevenDay: z.number().nonnegative().nullable(),
  /**
   * How `sevenDay` was found (worfy-limits-ledger ticket 10, Q8 (a)): by the Limits ledger, or from the Assistant's own
   * cost while the ledger has no estimate; null without a share. Absent in a view of a build before that ticket.
   */
  sevenDayMethod: z.enum(LIMITS_SHARE_METHODS).nullable().optional(),
  estimate: z.literal(true),
})
export type UsageView = z.output<typeof usageViewSchema>

/** The choices of Snooze: an hour, three hours, the next work hours, or until something changes on the item. */
export const SNOOZE_CHOICES = ['hour', 'three-hours', 'next-work-hours', 'change'] as const
export const snoozeChoiceSchema = z.enum(SNOOZE_CHOICES)
export type SnoozeChoice = z.output<typeof snoozeChoiceSchema>

/**
 * Why the other Machine of a pair does not show the Assistant's screen: the home is offline, or gives this Machine no
 * access; the Assistant is on its way there, or here; a worfy of the two does not know what the other says; the screen has not come
 * yet; or the home refused it.
 */
export const homeTroubleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('offline') }),
  z.object({ kind: z.literal('off') }),
  /** `here`: to this Machine, not away from it. `reason`: why its last try failed. */
  z.object({ kind: z.literal('moving'), here: z.literal(true).optional(), reason: z.string().optional() }),
  z.object({ kind: z.literal('reading') }),
  /** The names of the Machines to update. */
  z.object({ kind: z.literal('update'), machines: z.array(z.string()) }),
  z.object({ kind: z.literal('failed'), reason: z.string() }),
])
export type HomeTrouble = z.output<typeof homeTroubleSchema>

/** The pair of Machines that shares this Assistant (worfy-assistant-home ticket 03; ADR-0129), as the window's Machine sees it. */
export const homeViewSchema = z.object({
  /** Whether the Assistant works on this Machine. */
  here: z.boolean(),
  /** The other Machine: where the Assistant works, unless it works here. */
  machine: z.object({ id: z.string(), name: z.string() }),
  online: z.boolean(),
  /** What the other Machine lets this one do. */
  access: accessLevelSchema,
  /** The Assistant works here: when the items of the other Machine were last read, ms; absent before the first read. */
  knownAt: z.number().optional(),
  /** The Assistant works here: the Projects of the other Machine whose items it could not read then, by their names here; absent: it read every one, or did not say. */
  notRead: z.array(z.string()).optional(),
  /** The Assistant works there and its screen is not here: the view then holds the items of this Machine alone. */
  trouble: homeTroubleSchema.optional(),
})
export type HomeView = z.output<typeof homeViewSchema>

/** `ref`: as of a WindowItem. */
export const pastTaskSchema = z.object({ ref: z.string(), title: z.string() })
export type PastTask = z.output<typeof pastTaskSchema>

export const assistantViewSchema = z.object({
  /** Whether the Assistant runs on this Machine: off, it neither wakes nor notifies, and the conversation waits. */
  on: z.boolean(),
  projects: z.number().int().nonnegative(),
  /** What waits now, urgent first, then the newest. */
  items: z.array(windowItemSchema),
  snoozed: z.array(windowItemSchema),
  /** Items the user's dislikes hide, with the rule that hides each. */
  hidden: z.array(z.object({ item: windowItemSchema, rule: z.object({ id: z.string(), text: z.string() }) })),
  proposals: z.array(windowProposalSchema),
  /** Newest first. */
  journal: z.array(journalRowSchema),
  /** Oldest first. */
  conversation: z.array(conversationMessageSchema),
  /** The tasks that lists in the answers of the chat name (worfy-live-blocks ticket 08) and the section does not show any more. */
  past: z.array(pastTaskSchema).optional(),
  summary: summaryViewSchema,
  usage: usageViewSchema,
  /** The work hours now: inside them or not. */
  workHours: z.boolean(),
  /**
   * What waits on each Linked machine (worfy-assistant ticket 18): read-only, kept by that Machine's own Assistant; not in
   * `items`, the summary or the notifications of this one.
   */
  linked: z.array(linkedMachineWaitsSchema),
  /** The one offer to turn the Assistant on (ticket 16): whether it stands, and whether its message for an updated user is owed. */
  offer: offerViewSchema,
  /**
   * The speech card was never closed on this Machine (worfy-polish 161): what waits is a backlog the card has not told
   * of, and it says it in one line, «N waiting in Assistant», instead of telling of each item.
   */
  cardBacklog: z.boolean().optional(),
  /** The conversation is being compacted after a pause (worfy-polish ticket 371): an answer waits for its end. */
  compacting: z.boolean().optional(),
  /** What Claude Code asks before it goes on with an answer in the chat (worfy-polish ticket 556); absent: nothing. */
  questions: z.array(permissionRequestEvent).optional(),
  /** The steps of the answer under way (worfy-polish ticket 558); absent before its first one, and when this worfy does not know one of them. */
  work: chatStripSchema.optional().catch(undefined),
  /**
   * The Assistant works on the other Machine of a pair, and so many questions of its chat wait there. They are answered on
   * that Machine, or on a phone linked with it, so what is asked does not come here.
   */
  asks: z.number().int().positive().optional(),
  /** Set while this Machine shares one Assistant with a Linked machine. */
  home: homeViewSchema.optional(),
  /** Without such a pair: the Machine the Assistant of this one was turned off for, though the pair was not made (PairView.offFor). */
  offFor: z.string().optional(),
})
/** A question of Claude Code in the chat: the permission request of an ordinary Session. */
export type ChatQuestion = z.output<typeof permissionRequestEvent>
export type AssistantView = z.output<typeof assistantViewSchema>

/** How many questions of Claude Code in the chat wait for the person, here or on the Machine where the Assistant works. */
export const openQuestions = ({ questions, asks }: Pick<AssistantView, 'questions' | 'asks'>): number => (questions?.length ?? 0) + (asks ?? 0)

/**
 * Urgent: a run that stopped not by the user (isUrgentStop, the rule the decision to wake reads, ticket 23), or a
 * message an outside source's check marked urgent.
 */
export function isUrgentItem(item: Pick<AttentionItem, 'kind' | 'message' | 'stopReason'>): boolean {
  return isUrgentStop(item) || item.message?.urgent === true
}

/** The source of an item in words. */
export const SOURCE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  session: 'Session',
  'ticket-waits': 'Ticket',
  'pr-inbox': 'Pull requests',
  workflow: 'Workflow',
  autopilot: 'Autopilot',
  health: 'Health check',
  limits: 'Limits',
  ci: 'CI of the main branch',
  rule: 'Rule of the Project',
  slack: 'Slack',
  jira: 'Jira',
})

/** The source of an item in words, with its site when that is told (worfy-polish 564): «Jira · example.atlassian.net». */
export const sourceLabelOf = (source: string, site: string | null): string => `${SOURCE_LABELS[source] ?? source}${site === null ? '' : ` · ${site}`}`

/** The title of a notification of the Assistant outside the window (spec, UI): never a Project's or a Session's name. */
export const ASSISTANT_NOTE_TITLE = 'worfy Assistant'
