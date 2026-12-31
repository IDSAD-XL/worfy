// The `acceptance` domain (worfy-acceptance ticket 01): the checks that wait for the owner in every Project of the
// Machine, in one answer and in groups — the manual items of the Tickets' done sections that have no `[x]` and are not
// verified, and the Tickets blocked with `Waits: owner` that have none, or a `Question:` beside them. main keeps one service for all of it
// (src/main/acceptance/service.ts) over the workflow hub, which watches the Ticket files; the renderer only draws
// what it is sent. Read-only (ADR-0002, ADR-0005); the main process side is src/main/ipc/acceptance.ts.
//
// A Sitting (worfy-guided-acceptance ticket 03): the checks worfy opens one after another, with the owner's answers that
// are not sent yet. Its channels, `acceptance.sitting.*`, are `local`: the words of the owner stay on this Machine until
// they are sent. main keeps it in src/main/acceptance/sitting.ts.
import { z } from 'zod'
import { RECIPE_CANNOT, RECIPE_THEMES, RECIPE_VIEWS } from '../acceptance/recipe'
import { epicNameSchema } from '../binding/resolve'
import { evidenceItemSchema, ticketStateSchema } from '../workflow/types'
import { eventChannel, invokeChannel } from './channels'

/**
 * The groups, in the order the owner sees them (spec, "Groups"):
 *   ready   — Ready to check: the item waits and its change can be looked at (merged, or the Ticket waits for the owner);
 *   update  — Update first: the same, but the Stable copy is older than the change (the row's `stable` line says so);
 *   waits   — Waits for you: a Ticket blocked with `Waits: owner` that asks a `Question:` or has no item waiting: a
 *             decision, not a check;
 *   failed  — Failed: a manual item whose last Evidence line is `fail`;
 *   work    — In work: the item waits, and the change is not merged;
 *   older   — Older: items of Tickets closed more than 14 days ago (spec Q1).
 */
export const ACCEPTANCE_GROUPS = ['ready', 'update', 'waits', 'failed', 'work', 'older'] as const
export const acceptanceGroupNameSchema = z.enum(ACCEPTANCE_GROUPS)
export type AcceptanceGroupName = z.infer<typeof acceptanceGroupNameSchema>

/** A decision the owner sent that no `owner-check` line in the checkout records yet (src/main/acceptance/sent-store.ts). */
export const acceptanceSentSchema = z.object({
  verdict: z.enum(['pass', 'fail']),
  /** When it was sent (ISO). */
  at: z.iso.datetime(),
  /** `sent`: waits for the line; `not-recorded`: 24 hours have passed without it ("Not recorded yet", Send again), or `changed`. */
  state: z.enum(['sent', 'not-recorded']),
  /**
   * The Ticket file changed after the decision: the item has another number, so the skill refuses the decision
   * (worfy-polish ticket 457). Always with `not-recorded`, which is what a window of an earlier build shows. Absent
   * otherwise.
   */
  changed: z.literal(true).optional(),
})
export type AcceptanceSent = z.infer<typeof acceptanceSentSchema>

/**
 * The Stable copy line of an item (worfy-acceptance ticket 02, src/main/acceptance/stable-line.ts), for a Ticket of
 * Ready to check or Update first. In a Project whose repository is worfy's own:
 *   in          — the merge is in the Stable copy: "In your Stable copy 0.4.N — the change is there since 0.4.M";
 *   out         — it is not yet: "Not in your Stable copy yet: it runs 0.4.K, the change is in 0.4.M"; the item is in Update first;
 *   not-checked — no answer: a commit not in the checkout (worfy never fetches), no Stable copy, or GitHub refused.
 * Any other Project has no Stable copy: `merged` ("merged #N") or `not-merged`.
 */
export const acceptanceStableSchema = z.object({
  state: z.enum(['in', 'out', 'not-checked', 'merged', 'not-merged']),
  /** The line as the view shows it. */
  text: z.string(),
  /**
   * Only for `out`: `available` — an Available update has the change, the view offers Update worfy; `waits-ci` — none
   * has it yet, the view says MAIN_WAITS_FOR_CI; `no-update-check` — this copy does not check for updates (a dev run:
   * Update is on only in the Stable copy), so it cannot know, and the view says NO_UPDATE_CHECK; `update-not-here` — the
   * Available update's commit is not in this checkout, so whether it has the change is not known (UPDATE_NOT_HERE).
   * Null for the other states.
   */
  update: z.enum(['available', 'waits-ci', 'no-update-check', 'update-not-here']).nullable(),
})
export type AcceptanceStable = z.infer<typeof acceptanceStableSchema>

/** What Update first says of an item whose change no Available update has yet. */
export const MAIN_WAITS_FOR_CI = '`main` waits for a green CI'

/** What Update first says in a copy that does not check for updates: whether one is there is not known here. */
export const NO_UPDATE_CHECK = 'This copy does not check for updates: update from your Stable copy'

/** What Update first says when the Available update's commit is not in this checkout (worfy never fetches). */
export const UPDATE_NOT_HERE = "The update's commit is not in this checkout: fetch to check"

/** The Ticket a row belongs to, and its Project. */
export const acceptanceTicketSchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string(),
  epic: z.string().min(1),
  num: z.number().int().nonnegative(),
  title: z.string(),
  state: ticketStateSchema,
  /** The `PR: #N` line; null without one. */
  pr: z.number().int().positive().nullable(),
  /** The `Blocked reason:` line; null without one. */
  blockedReason: z.string().nullable(),
})
export type AcceptanceTicket = z.infer<typeof acceptanceTicketSchema>

/** Why worfy cannot open a check: the reasons a Check recipe names itself; `newer` — the recipe is for a newer worfy. */
export const RECIPE_REASONS = [...RECIPE_CANNOT, 'newer'] as const
export type RecipeReason = (typeof RECIPE_REASONS)[number]

const readyShared = {
  state: z.literal('ready'),
  /** The recipe below the Tickets root, `<epic>/checks/<NN>-<item>.json`. */
  file: z.string(),
  /** The commit of the main branch the recipe was read from; null: from the disk. */
  commit: z.string().nullable(),
  /** The commit the recipe was written for: the build the pictures show. */
  writtenFor: z.string(),
  title: z.string(),
  look: z.array(z.object({ do: z.string(), see: z.string() })),
  prepared: z.array(z.string()),
  notReal: z.string().nullable(),
}
/** A place worfy opens in the Acceptance view (worfy-guided-acceptance ticket 03). */
export const acceptanceReadySchema = z.discriminatedUnion('place', [
  z.object({
    ...readyShared,
    place: z.literal('text'),
    /** `section`: the whole heading line; `epic`: the other checks of the Epic in place of a section. */
    open: z.discriminatedUnion('from', [
      z.object({ from: z.literal('spec'), section: z.string() }),
      z.object({ from: z.literal('ticket'), ticket: z.number().int(), section: z.string() }),
      z.object({ from: z.literal('adr'), adr: z.number().int(), section: z.string() }),
      z.object({ from: z.literal('epic') }),
    ]),
  }),
  /** `file` below the Tickets root, `<epic>/evidence/...`. */
  z.object({ ...readyShared, place: z.literal('pictures'), pictures: z.array(z.object({ file: z.string(), theme: z.enum(RECIPE_THEMES) })) }),
  /** A screen of worfy, in a second worfy on made-up data (ticket 06). `data`: the folder of it below the Epic's `checks/`; null: an empty Project. */
  z.object({ ...readyShared, place: z.literal('app'), open: z.object({ view: z.enum(RECIPE_VIEWS), session: z.string().optional() }), data: z.string().nullable() }),
])
export type AcceptanceReady = z.infer<typeof acceptanceReadySchema>

/** What the Check recipe of an item says of it now (src/main/acceptance/recipes.ts). `title` null: the recipe does not read. */
export const acceptanceRecipeSchema = z.union([
  acceptanceReadySchema,
  z.object({ state: z.literal('cannot'), title: z.string().nullable(), reason: z.enum(RECIPE_REASONS), why: z.string() }),
  /** `step`: the field of the recipe, `file` or `item`; `error`: what is wrong with it. */
  z.object({ state: z.literal('broken'), title: z.string().nullable(), file: z.string(), step: z.string(), error: z.string() }),
  /** Nothing can be looked at now, and `why`: the Ticket is not ready for it, or the recipe could not be read this time. */
  z.object({ state: z.literal('later'), why: z.string() }),
])
export type AcceptanceRecipe = z.infer<typeof acceptanceRecipeSchema>

export const acceptanceItemRowSchema = z.object({
  kind: z.literal('item'),
  ticket: acceptanceTicketSchema,
  /** The manual item that waits, with its Evidence lines and state. */
  item: evidenceItemSchema,
  /** The items of the Ticket that are not manual: what the agents and the Orchestrator prepared. */
  prepared: z.array(evidenceItemSchema),
  /** The decision sent and not recorded yet; null when none is. */
  sent: acceptanceSentSchema.nullable(),
  /** The Stable copy line of the item in Ready to check and Update first; null in the other groups, and while not known yet. */
  stable: acceptanceStableSchema.nullable(),
  /**
   * What the Check recipe of the item says, for an item that did not fail and has no decision on its way; `later` for one that
   * cannot be looked at now (whyNotChecked), with a recipe or without. Otherwise absent without a recipe, while it is read,
   * and always in the answer for a Linked machine.
   */
  recipe: acceptanceRecipeSchema.optional(),
})

export const acceptanceTicketRowSchema = z.object({
  kind: z.literal('ticket'),
  ticket: acceptanceTicketSchema,
  /** The `Question:` line, whole; absent without one, and from a worfy of before worfy-polish ticket 565. */
  question: z.string().optional(),
})

export const acceptanceRowSchema = z.discriminatedUnion('kind', [acceptanceItemRowSchema, acceptanceTicketRowSchema])
export type AcceptanceRow = z.infer<typeof acceptanceRowSchema>
export type AcceptanceItemRow = z.infer<typeof acceptanceItemRowSchema>

/** One group with its rows, by Project (in the order of the Project list), Epic, Ticket number and item number. */
export const acceptanceGroupSchema = z.object({ group: acceptanceGroupNameSchema, rows: z.array(acceptanceRowSchema) })
export type AcceptanceGroup = z.infer<typeof acceptanceGroupSchema>

/** Why a check of an Epic offered by use stays with the owner (src/shared/acceptance/by-use.ts, STAY_TEXT). */
export const stayReasonSchema = z.enum(['machine', 'decision', 'security', 'money', 'setup', 'loss', 'copy', 'unread'])
export type StayReason = z.infer<typeof stayReasonSchema>

/** One check of such an Epic: its Ticket, its number there and its text as the owner sees it. */
export const byUseItemSchema = z.object({ num: z.number().int().nonnegative(), item: z.number().int().positive(), text: z.string().min(1) })
export type ByUseItem = z.infer<typeof byUseItemSchema>

/**
 * An Epic of worfy itself that ran in the Stable copy for two weeks without a complaint: "Accept by use"
 * (worfy-guided-acceptance ticket 08; the rule is src/shared/acceptance/by-use.ts).
 */
export const byUseCardSchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string(),
  epic: z.string().min(1),
  /** Days in the Stable copy; 30 reads "30 days or more". */
  days: z.number().int().positive(),
  /** On how many of them worfy was used. */
  used: z.number().int().positive(),
  /** The checks one click may close. */
  items: z.array(byUseItemSchema),
  /** The line that the owner accepted the Epic: it goes last, and only with every other check; null while a check stays. */
  epicLine: byUseItemSchema.nullable(),
  stay: z.array(byUseItemSchema.extend({ reason: stayReasonSchema })),
})
export type ByUseCard = z.infer<typeof byUseCardSchema>

/**
 * A Project whose Tickets could not be read at the last read; `reason` says why. With `kept` it was read well before, and
 * its checks in the groups are of that read (worfy-polish ticket 572); without, none of its checks is in the groups.
 */
export const acceptanceUnreadSchema = z.object({ projectId: z.string().min(1), projectName: z.string(), reason: z.string(), kept: z.boolean().optional() })
export type AcceptanceUnread = z.infer<typeof acceptanceUnreadSchema>

export const acceptanceStateSchema = z.object({
  /** Every group of ACCEPTANCE_GROUPS, in that order, an empty one too; its count is the number of its rows. */
  groups: z.array(acceptanceGroupSchema),
  /**
   * The commit of this Machine's Stable copy, as the Stable copy line reads it (stableSources): this run's own commit when
   * it is the Stable copy, else the file next to the copy. The `sha` of a decision checked in the Stable copy (ticket 05).
   * Absent without a Stable copy line, from an older worfy, and while no commit is known.
   */
  stableCommit: z.string().min(1).optional(),
  /** The Epics offered for "Accept by use"; absent when there are none, and always in the answer for a Linked machine. */
  byUse: z.array(byUseCardSchema).optional(),
  /** The Projects whose last read failed (worfy-polish ticket 543); absent when there is none, and from an older worfy. */
  unread: z.array(acceptanceUnreadSchema).optional(),
})
export type AcceptanceState = z.infer<typeof acceptanceStateSchema>

/**
 * The queue of every Project of the Machine, and from now on `acceptance.changed` to the calling window whenever it
 * changes, until the window is gone. No Project in the request: the view is over every Project, as `projectPulse.get`.
 */
export const acceptanceGet = invokeChannel('acceptance.get', z.void(), acceptanceStateSchema, 'project', 'read')

/** The whole queue again, after a change of any Project's Tickets or of a Sent mark. */
export const acceptanceChanged = eventChannel('acceptance.changed', acceptanceStateSchema, 'project', 'read')

/**
 * "Accept N checks by use" of one card: each check goes to the Project's Orchestrator as "Record owner check", with words
 * that say it was not checked. main computes the card again first and refuses a click on one that no longer holds.
 * `sent` of `total` went; `refused` says why the rest did not. `local`: only on the Machine the Stable copy ran on.
 */
export const acceptanceByUseAccept = invokeChannel(
  'acceptance.byUseAccept',
  z.object({ projectId: z.string().min(1), epic: epicNameSchema, items: z.array(byUseItemSchema).min(1).max(500) }),
  z.object({ sent: z.number().int().nonnegative(), total: z.number().int().positive(), refused: z.string().nullable() }),
  'local',
)

/** "Not yet": the card of the Epic goes for 14 days, or until new work of the Epic is merged. */
export const acceptanceByUseNotYet = invokeChannel('acceptance.byUseNotYet', z.object({ projectId: z.string().min(1), epic: epicNameSchema }), z.void(), 'local')

// ── the Sitting ──────────────────────────────────────────────────────────────

/** An item of a Ticket, by the number it has. */
const itemKey = { projectId: z.string().min(1), epic: epicNameSchema, num: z.number().int().nonnegative(), item: z.number().int().positive() }
/** The longest words of an answer: the message adds the place to them, and actions.ownerCheck takes 10,000 characters. */
export const SITTING_WORDS_MAX = 9_000
const wordsSchema = z.string().max(SITTING_WORDS_MAX)
const stepSchema = z.number().int().min(1).max(3).nullable()

/** One check of a Sitting: an item of a Ticket. `item` is the number it had; `text` says which item it is. */
export const sittingCheckSchema = z.object({
  /** Its own name in the Sitting: two checks may have the number of one item, once the items have moved. */
  id: z.string().min(1),
  ...itemKey,
  /** The item's text as the owner answered it, or as it was when the Sitting began. */
  text: z.string().min(1),
  /** The numbers of the items of its Ticket that had this text then; absent for a text of its own. */
  twins: z.array(z.number().int().positive()).optional(),
  projectName: z.string(),
  /** `broken`: its place did not open; null: not answered yet. */
  answer: z.enum(['yes', 'wrong', 'skip', 'broken']).nullable(),
  /** The words of `wrong`; '' otherwise. */
  words: z.string(),
  /** Which step of "Look here" is wrong, when the owner said it. */
  step: stepSchema,
  /** The name of the picture of the Check copy that goes with the words; absent without one. No window gets the picture. */
  picture: z.string().min(1).optional(),
  /** What the owner saw (shownText of src/shared/acceptance/sitting.ts), '' before an answer, and its commit. */
  shown: z.string(),
  commit: z.string().nullable(),
  /** Why the answer did not go, or why the place did not open; also beside an answer that stays. */
  problem: z.string().nullable(),
})
export type SittingCheck = z.infer<typeof sittingCheckSchema>

export const sittingStateSchema = z.object({
  /** Grows with every change of `checks`: an answer names the one it saw, and main refuses an older one. */
  version: z.number().int().nonnegative(),
  /** The checks of the Sitting in their order; empty without one. */
  checks: z.array(sittingCheckSchema),
  /** Answers sent while Autopilot ran in their Project: they go by themselves once it stops. */
  held: z.array(sittingCheckSchema),
  /** The answers are on their way to the Orchestrators. */
  sending: z.boolean(),
  /** The Projects whose kept answers could not be read from the disk: their checks wait until they can. */
  unread: z.array(z.object({ projectId: z.string().min(1), projectName: z.string(), reason: z.string() })),
  /**
   * The checks an Orchestrator was asked to prepare since worfy started (acceptance.askToPrepare), each by its text, and when
   * (ISO); absent without one. In memory only.
   */
  asked: z.array(z.object({ ...itemKey, text: z.string().min(1), twins: z.array(z.number().int().positive()).optional(), at: z.iso.datetime() })).optional(),
})
export type SittingState = z.infer<typeof sittingStateSchema>

/** The Sitting that is kept; also after a restart of worfy. */
export const sittingGet = invokeChannel('acceptance.sitting.get', z.void(), sittingStateSchema, 'local')

/** Begins a Sitting with the checks that are ready, SITTING_MAX at most; with one kept already, answers that one. */
export const sittingStart = invokeChannel('acceptance.sitting.start', z.void(), sittingStateSchema, 'local')

/**
 * The answer to one check, in place of the one before. `itemText`: the item's text as the owner saw it; `shown`: what stood on
 * the screen (shownText). Nothing is sent. Refused for an older `version`, while the answers are sent, and for `yes` and
 * `wrong` on an item with other words or a place that is another one by now. `wrong` with `shown` null changes the words of an
 * answer given before, when its place does not open any more. `broken` takes no `yes` or `wrong` away: only its reason
 * stands beside the answer.
 */
export const sittingAnswer = invokeChannel(
  'acceptance.sitting.answer',
  z.object({
    id: z.string().min(1),
    version: z.number().int().nonnegative(),
    answer: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('yes'), itemText: z.string().min(1), shown: z.string(), commit: z.string().nullable() }),
      z.object({ kind: z.literal('wrong'), itemText: z.string().min(1), shown: z.string().nullable(), commit: z.string().nullable(), words: wordsSchema.refine((words) => words.trim() !== ''), step: stepSchema }),
      z.object({ kind: z.literal('skip') }),
      z.object({ kind: z.literal('broken'), itemText: z.string().min(1), step: z.string().min(1).max(200), error: z.string().min(1).max(1000) }),
    ]),
  }),
  sittingStateSchema,
  'local',
)

/**
 * Sends every `yes` and `wrong` to the Orchestrator of its Project as "Record owner check"; those of a Project where
 * Autopilot runs are held until it stops. What was not answered or skipped goes back to the list. An answer that was
 * refused stays in `checks` with its `problem`. `sent`, `held`, `refused`: how many. With nothing to send it ends the Sitting.
 */
export const sittingSend = invokeChannel(
  'acceptance.sitting.send',
  z.object({ version: z.number().int().nonnegative() }),
  z.object({ state: sittingStateSchema, sent: z.number().int().nonnegative(), held: z.number().int().nonnegative(), refused: z.number().int().nonnegative() }),
  'local',
)

/** Takes a held answer back into the Sitting, to change it. */
export const sittingTakeBack = invokeChannel('acceptance.sitting.takeBack', z.object({ id: z.string().min(1) }), sittingStateSchema, 'local')

/** The Sitting again, after each change, to every window of this Machine. */
export const sittingChanged = eventChannel('acceptance.sitting.changed', sittingStateSchema, 'local')

/** "Ask the agent to fix it": the item, the file, the step and the error of a recipe that did not open go to the Project's Orchestrator. */
export const acceptanceAskToFix = invokeChannel('acceptance.askToFix', z.object(itemKey), z.void(), 'local')

/** The most checks of one request to prepare them. */
export const PREPARE_MAX = 20

/**
 * "Prepare older checks": asks the Project's Orchestrator, in one message, to write the Check recipes of these items, which wait
 * for the owner without one (toPrepare of src/shared/acceptance/sitting.ts). Refused with the reason and nothing sent while
 * Autopilot runs in the Project, for an item that changed, and for one asked about already.
 */
export const acceptanceAskToPrepare = invokeChannel(
  'acceptance.askToPrepare',
  z.object({ projectId: itemKey.projectId, items: z.array(z.object({ epic: itemKey.epic, num: itemKey.num, item: itemKey.item, itemText: z.string().min(1) })).min(1).max(PREPARE_MAX) }),
  z.void(),
  'local',
)

declare module './channels' {
  interface IpcContract {
    'acceptance.askToPrepare': typeof acceptanceAskToPrepare
    'acceptance.sitting.get': typeof sittingGet
    'acceptance.sitting.start': typeof sittingStart
    'acceptance.sitting.answer': typeof sittingAnswer
    'acceptance.sitting.send': typeof sittingSend
    'acceptance.sitting.takeBack': typeof sittingTakeBack
    'acceptance.sitting.changed': typeof sittingChanged
    'acceptance.askToFix': typeof acceptanceAskToFix
    'acceptance.get': typeof acceptanceGet
    'acceptance.changed': typeof acceptanceChanged
    'acceptance.byUseAccept': typeof acceptanceByUseAccept
    'acceptance.byUseNotYet': typeof acceptanceByUseNotYet
  }
}
