// The `agent` domain: Sessions of Claude Code run by main (src/main/agent/session.ts).
//
// A Session is started with `agent.start` and gets a temporary id; once Claude Code reports its
// own session id (system/init), events carry that id and a `renamed` event names the old one.
// Both ids are accepted by the other channels. Every event of every Session arrives on
// `agent.event`, tagged with its Session's id.
//
// Ticket 19: `agent.send` during a turn puts the message in the Session's queue; the queue, the
// settings (model, effort, permission mode) and their changes arrive as `queue` and `settings`
// events, and `agent.controls` answers both for a view that opens later.
//
// Ticket 20: `agent.send` takes the message's attachments, checked beforehand by `agent.attach`
// (what the renderer has: a pasted image, a dropped file) or `agent.attachPick` (main's own file
// dialog, behind "+"); `agent.commands` lists the slash commands and skills of the Session.
//
// worfy-polish ticket 368: `agent.attach` keeps a copy of an image for the draft it is attached to, and
// `agent.draftImages` tells main which of those copies the drafts still have.
//
// Ticket 21: outside bypassPermissions Claude Code asks before tools; the request arrives as a
// `permission_request` event and `agent.permission` answers it.
//
// worfy-ui ticket 17: Claude Code's questions with answer options arrive as a `question_request`
// event and `agent.answerQuestion` answers them.
//
// worfy-product-session ticket 30: `agent.requests` answers the requests still open, for a window that did
// not see their events go out.
//
// worfy-flight-recorder ticket 22: an Autopilot command typed in a chat starts Autopilot instead of
// reaching the agent, and `agent.send` answers what became of it.
//
// worfy-polish ticket 181: `agent.sideQuestion` asks a side question (`/btw`), and `agent.sideAnswer` brings its answer:
// not the call itself, since a call over the link waits 30 s at most (src/main/link/connection.ts).
//
// worfy-mcp-live ticket 02: `agent.mcp` reads the MCP servers of the Session, the `mcp` event brings
// their changes, and `agent.mcpAction` does what a server's row offers (Reconnect).
//
// worfy-stuck-agents ticket 03: a turn that has gone QUIET_MARK_MS without a sign of life
// (src/shared/agent/quiet.ts) brings a `quiet` event with `quietSince`, the time of its last sign; the
// next sign or the end of the turn brings it null. Main looks once a minute; `agent.controls` answers it too.
// worfy-stuck-agents ticket 06: `agent.restart`, the Restart of the hint line of a quiet turn.
//
// worfy-prompt-privacy ticket 08: `agent.maskingTable` answers the real values behind the placeholders of a Session,
// for the chat of a window on this Machine.
//
// worfy-prompt-privacy ticket 06: the input field masks a paste at once (`agent.maskPaste`), a selection by hand
// (`agent.maskPiece`), reads the table and the Project's Masking (`agent.maskingInput`), puts a value on the own word
// list (`agent.maskAlways`) and shows the text as the driver gets it (`agent.maskPreview`); every one is `local`, as the
// real values they carry. `agent.send` takes the field's choices — the shield's level and the placeholders sent as is —
// from a window of this Machine only, and so does `agent.sideQuestion` (worfy-polish ticket 309).
//
// worfy-prompt-privacy ticket 07: a long paste opens the review sheet, which asks main what the paste holds
// (`agent.maskReview`, `local` too) and pastes by the categories it chose with `agent.maskPaste`.
import { z } from 'zod'
import { attachmentSchema, attachmentSourceSchema, attachResultSchema, MAX_ATTACHMENTS } from '../agent/attachments'
import { slashCommandSchema } from '../agent/commands'
import { agentEventEnvelope, backgroundTaskSchema, endTasksSchema, openRequestEvent, permissionOptionIdSchema, queueSnapshotSchema, sessionState } from '../agent/events'
import { mcpServerActionSchema, mcpServerRowSchema } from '../agent/mcp-status'
import { questionPickSchema } from '../agent/questions'
import { modelOptionSchema, sessionSettingsSchema, settingsChangeSchema } from '../agent/settings'
import { MAX_SIDE_QUESTION } from '../agent/side-question'
import { CATEGORIES } from '../masking/categories'
import { projectMaskingSchema } from '../projects/action-templates'
import { capabilitiesSchema } from '../vendors/capabilities'
import { vendorIdSchema } from '../vendors/vendor'
import { absolutePathSchema } from '../paths'
import { eventChannel, invokeChannel } from './channels'

const sessionId = z.string().min(1)

/** The longest text the input field's Masking channels take: a pasted log of about a megabyte. */
export const MAX_MASKED_INPUT = 1_000_000

/** One placeholder of Masking, ‹TYPE_N› (src/shared/masking/placeholders.ts). */
const placeholderSchema = z.string().regex(/^‹[A-Z][A-Z_]{0,40}_[0-9]{1,9}›$/u)

/**
 * The most values one message sends as is by way of a paste: the review sheet refuses one that would pass it
 * (MaskingSheet.tsx, worfy-polish ticket 432). main opens them one by one over the whole text, so they are not without end.
 */
export const MAX_SENT_AS_IS = 2_000

/**
 * The person's Masking choices for one message of the input field (worfy-prompt-privacy ticket 06): the level,
 * categories and mode the shield's menu chose in place of the Project's, and the placeholders sent as is: more than a
 * paste may bring, so that one more by hand, or a refused message back in the field, is not refused at the send.
 */
export const messageMaskingSchema = z.object({ override: projectMaskingSchema.optional(), reveal: z.array(placeholderSchema).max(2 * MAX_SENT_AS_IS).default([]) })
export type MessageMaskingChoice = z.input<typeof messageMaskingSchema>

export const agentStart = invokeChannel(
  'agent.start',
  z.object({
    /** Root of the Project: an absolute path to an existing directory. */
    cwd: absolutePathSchema,
    /** SDK session id to continue. */
    resume: sessionId.optional(),
  }),
  z.object({ sessionId }),
  'project',
  'write',
)

/**
 * What became of an Autopilot command typed in a chat (worfy-flight-recorder ticket 22): the run
 * started, it waits for the busy Orchestrator (kind `after-turn`, a name kept from ADR-0091), or it
 * was refused; `message` says it in words.
 */
export const chatCommandAnswerSchema = z.object({ kind: z.enum(['started', 'after-turn', 'refused']), epic: z.string(), message: z.string() })
export type ChatCommandAnswer = z.infer<typeof chatCommandAnswerSchema>

/**
 * Sends a message the person typed. A message that is an Autopilot command (`/worfy:epic-wave …`,
 * src/shared/autopilot/chat-command.ts) does not reach the agent: it starts Autopilot, and the
 * answer says what became of it. Any other message answers nothing, unless the caller asks for its text.
 */
export const agentSend = invokeChannel(
  'agent.send',
  z
    .object({
      sessionId,
      text: z.string(),
      attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS).default([]),
      /** The input field's Masking choices (ticket 06 of worfy-prompt-privacy); only a window of this Machine sends them. */
      masking: messageMaskingSchema.optional(),
      /**
       * Answer `text`: the message as the agent gets it, its values hidden by Masking as placeholders. The queue and the
       * transcript show that text, and the sender of comments finds its message by it (worfy-polish ticket 359). Asked
       * for, not always answered: a Linked machine on an older worfy refuses an answer with it. An older main answers nothing.
       */
      answerText: z.boolean().optional(),
    })
    .refine((message) => message.text.trim() !== '' || message.attachments.length > 0, 'the message is empty'),
  z.object({ autopilot: chatCommandAnswerSchema.optional(), text: z.string().optional() }).optional(),
  'project',
  'write',
)

/**
 * Asks a side question of the Session: answered from its conversation and kept out of it. `id` is the caller's, and
 * comes back with the answer. `refused`: nothing was asked, and why; null: the answer comes as agent.sideAnswer.
 */
export const agentSideQuestion = invokeChannel(
  'agent.sideQuestion',
  z.object({
    sessionId,
    id: z.string().min(1).max(100),
    question: z.string().max(MAX_SIDE_QUESTION),
    /** The input field's Masking choices, as agent.send takes them; only a window of this Machine sends them. */
    masking: messageMaskingSchema.optional(),
  }),
  z.object({ refused: z.string().nullable() }),
  'project',
  'write',
)

/** What came of a side question: the answer, or why there is none. Every window gets it; only the one that asked knows its `id`. */
export const agentSideAnswer = eventChannel(
  'agent.sideAnswer',
  z.object({ sessionId, id: z.string(), answer: z.string().nullable(), error: z.string().nullable() }),
  'project',
  'read',
)

/** What main makes of each thing attached, in the order given: an attachment, or why it was refused. */
const attachResults = z.object({ results: z.array(attachResultSchema) })

/** Whose drafts hold an image: a uuid the storage of the window has (src/renderer/session/drafts.ts). */
const holder = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, 'the holder must be a uuid')

/** Checks pasted and dropped things, and copies what needs copying (src/main/agent/attachments.ts). */
/**
 * `holder`: main keeps a copy of each image for the draft of a message, and names it in `ref`, until agent.draftImages
 * says no draft of that holder has it (worfy-polish ticket 368); an image whose copy it could not write is attached all
 * the same, with no `ref`. `keep`: main also keeps a copy of each image it answers, `<sha256>.<ext>` in its images folder, and
 * refuses an image whose copy it could not write; a `kept` source reads such a copy back (the images
 * of comments on quotes, worfy-polish ticket 102).
 */
export const agentAttach = invokeChannel(
  'agent.attach',
  z.object({ sessionId, sources: z.array(attachmentSourceSchema).min(1).max(MAX_ATTACHMENTS), keep: z.boolean().default(false), holder: holder.optional() }),
  attachResults,
  'project',
  'write',
)

/** "+": main's file dialog; no results when the user cancels it. `holder` as in agent.attach. */
export const agentAttachPick = invokeChannel('agent.attachPick', z.object({ sessionId, holder: holder.optional() }), attachResults, 'desktop')

/**
 * Every image the drafts of `holder` have now, by its `ref`: main deletes the copies it kept for that holder's drafts
 * and no draft has any more (src/main/agent/draft-images.ts; worfy-polish ticket 368).
 */
export const agentDraftImages = invokeChannel('agent.draftImages', z.object({ holder, refs: z.array(z.string().regex(/^[0-9a-f]{64}$/)) }), z.object({}), 'project', 'write')

/** The slash menu's rows: the slash commands and skills Claude Code reports for the Session. */
export const agentCommands = invokeChannel('agent.commands', z.object({ sessionId }), z.object({ commands: z.array(slashCommandSchema) }), 'project', 'read')

/**
 * Stops the turn; Claude Code ends the Session's background tasks with it (ADR-0050). A window asks the person before it
 * calls (src/renderer/session/useInterruptQuestion.tsx). A caller that has not asked sends `endTasks`, how many the person
 * agreed to end: while more of them live, nothing stops, and the refusal says how many (the card of the Assistant's chat,
 * worfy-polish ticket 582).
 */
export const agentInterrupt = invokeChannel('agent.interrupt', z.object({ sessionId, endTasks: endTasksSchema.optional() }), z.object({ interrupted: z.boolean() }), 'project', 'write')

/**
 * «Move to background» (worfy-polish ticket 205): the foreground command or Subagent the tool call `toolUseId` runs
 * goes on as a background task and the turn goes on. `refused`: nothing was moved, and why.
 */
export const agentMoveToBackground = invokeChannel(
  'agent.moveToBackground',
  z.object({ sessionId, toolUseId: z.string().min(1) }),
  z.object({ refused: z.string().nullable() }),
  'project',
  'write',
)

/**
 * Restart of the hint line of a quiet turn (worfy-stuck-agents ticket 06): the turn is interrupted, the old
 * process exits, and a new one resumes the same conversation in the same Session (ADR-0064). Refused with an
 * error for an unattended or stopped Session. Background tasks of the Session end with its process, so the person says
 * yes to them first (worfy-polish ticket 561): while more of them live than `endTasks` nothing restarts, `restarted` is
 * false, and `reason` says why.
 */
export const agentRestart = invokeChannel('agent.restart', z.object({ sessionId, endTasks: endTasksSchema.optional() }), z.object({ restarted: z.boolean(), reason: z.string().nullable() }), 'project', 'write')

export const agentClose = invokeChannel('agent.close', z.object({ sessionId, endTasks: endTasksSchema.optional() }), z.void(), 'project', 'write')

export const agentList = invokeChannel('agent.list', z.void(), z.array(z.object({ sessionId, cwd: z.string(), state: sessionState })), 'project', 'read')

/**
 * The Session's settings and queue as they are now, and since when its running turn has been quiet (null:
 * it is not; worfy-stuck-agents ticket 03) — what the `settings`, `queue` and `quiet` events last said.
 * A Linked machine on a worfy that knows no quiet turns (v0.4.0) answers without `quietSince`.
 * `backgroundTasks`: its live background tasks, as its `background_tasks` event last listed them; what Interrupt asks
 * about (worfy-polish ticket 561). `turn`: a turn runs or waits for an answer. `restarts`: agent.restart is not refused
 * for what the Session is, an unattended one say (ticket 582). Absent: a Linked machine on an older worfy.
 */
export const agentControls = invokeChannel(
  'agent.controls',
  z.object({ sessionId }),
  z.object({ settings: sessionSettingsSchema, queue: queueSnapshotSchema, quietSince: z.number().nullable().default(null), backgroundTasks: z.array(backgroundTaskSchema).optional(), turn: z.boolean().optional(), restarts: z.boolean().optional() }),
  'project',
  'read',
)

/**
 * The permission and question requests of the Session still open, as their `permission_request` and
 * `question_request` events went out (worfy-product-session ticket 30): a window that opened or reloaded
 * after a request went out never got its event, so its view asks for them to draw the cards.
 */
export const agentRequests = invokeChannel('agent.requests', z.object({ sessionId }), z.object({ requests: z.array(openRequestEvent) }), 'project', 'read')

/** Changes some of the model, effort and permission mode; answers the settings now in force. */
export const agentConfigure = invokeChannel('agent.configure', z.object({ sessionId, change: settingsChangeSchema }), sessionSettingsSchema, 'project', 'write')

/** The model picker's rows: supportedModels() of the live Session, or the model of its last system/init. */
export const agentModels = invokeChannel('agent.models', z.object({ sessionId }), z.object({ models: z.array(modelOptionSchema) }), 'project', 'read')

/**
 * What the Session's Vendor can do (worfy-multi-vendor ticket 25): the pickers' presets and effort
 * levels, the flags, and the reason of each one it lacks, for a tooltip.
 */
export const agentCapabilities = invokeChannel('agent.capabilities', z.object({ sessionId }), capabilitiesSchema, 'project', 'read')

/** Takes a queued message out before it is sent; `removed` is false when it was no longer queued. */
export const agentQueueRemove = invokeChannel('agent.queueRemove', z.object({ sessionId, id: z.string().min(1) }), z.object({ removed: z.boolean() }), 'project', 'write')

/** "Send queued": a queue held by Interrupt goes again, starting now when no turn runs. */
export const agentQueueSend = invokeChannel('agent.queueSend', z.object({ sessionId }), z.void(), 'project', 'write')

/**
 * Answers an open permission request with one of the options its `permission_request` offered
 * (`decision`: the option's id; Claude's are "Allow", "Always allow" — this tool, for the rest of
 * this Session — and "Deny"). An id the request does not offer is refused. `answered` is false when
 * the request is no longer open (already answered, or refused by Interrupt or by closing the Session).
 */
export const agentPermission = invokeChannel(
  'agent.permission',
  z.object({ sessionId, requestId: z.string().min(1), decision: permissionOptionIdSchema }),
  z.object({ answered: z.boolean() }),
  'project',
  'write',
)

/**
 * Answers an open question request (Claude Code's AskUserQuestion, worfy-ui ticket 17): one pick
 * per question in the questions' order, or `answers: null` for "Decline". `answered` is false when
 * the request is no longer open; picks that do not answer every question with its own options are
 * refused with an error, and the request stays open. `asIs`: what was typed goes to the agent unmasked, by «Send as is»
 * of a window of this Machine (worfy-polish ticket 437); refused to a Linked machine.
 */
export const agentAnswerQuestion = invokeChannel(
  'agent.answerQuestion',
  z.object({ sessionId, requestId: z.string().min(1), answers: z.array(questionPickSchema).min(1).max(4).nullable(), asIs: z.literal(true).optional() }),
  z.object({ answered: z.boolean() }),
  'project',
  'write',
)

const mcpServers = z.array(mcpServerRowSchema).nullable()

/**
 * The MCP servers of the Session as they are now, asked of its agent (worfy-mcp-live ticket 02);
 * `servers` null: no data — no process runs, or its agent did not answer. A change also goes out as an
 * `mcp` event. `pickUp` (worfy-mcp-live ticket 03): take in a server added to the user's config while
 * the Session runs first — the chip's popover asks it when it opens; nothing is taken in during a turn
 * or in an unattended Session.
 */
export const agentMcp = invokeChannel('agent.mcp', z.object({ sessionId, pickUp: z.boolean().optional() }), z.object({ servers: mcpServers }), 'project', 'read')

/**
 * Does `action` on the MCP server `name` of the Session: one its row offers. Ticket 02 does
 * `reconnect`; any other action is refused with an error, and an action the schema does not know is
 * no valid input. Answers the rows after it and, when the agent refused the action, its `error`.
 *
 * With `follow` (worfy-polish ticket 435) nothing is done: the call answers how the action asked for before under
 * `actionId` ends, or ended. A window on a Linked machine sends it once the link stopped waiting for the answer: a sign-in
 * takes up to 10 minutes. That input has no `action`, so an older worfy refuses it and opens no second page.
 */
export const agentMcpAction = invokeChannel(
  'agent.mcpAction',
  z.union([
    z.object({ sessionId, actionId: z.string().min(1).max(100), follow: z.literal(true) }),
    z.object({ sessionId, name: z.string().min(1), action: mcpServerActionSchema, actionId: z.string().min(1).max(100).optional() }),
  ]),
  z.object({ servers: mcpServers, error: z.string().nullable() }),
  'project',
  'write',
)

/**
 * Allow all (worfy-mcp-live ticket 09): puts every server of `names` — the rows of the group «Not allowed in
 * this Project», each offering `allow` — on the Profile's list with one write, then restarts the Session once.
 * Answers as agent.mcpAction does: the rows after it and, when a server did not join, the error.
 */
export const agentMcpAllowAll = invokeChannel(
  'agent.mcpAllowAll',
  z.object({ sessionId, names: z.array(z.string().min(1)).min(1).max(100) }),
  z.object({ servers: mcpServers, error: z.string().nullable() }),
  'project',
  'write',
)

export const agentEvent = eventChannel('agent.event', agentEventEnvelope, 'project', 'read')

/**
 * From now on the calling Linked machine hears `agent.event` of the Sessions `sessions` alone (worfy-mobile ticket 18): a
 * phone shows one chat. A new call takes the place of the last one. Without a call, and over each new connection or after a
 * change of its access level, it hears every Session. A window of this Machine hears them all, and is refused.
 *
 * The requests that wait for the person, permissions and questions, and what became of them come whole from every Session.
 * An id a Session had before names it too, and a followed Session stays followed under a new id (its `renamed` event). An id
 * that no Session has now is no error: it is heard once it runs.
 *
 * To open a chat and miss nothing, after each new connection too: first this call; then read the end of the transcript with
 * `claudeHome.transcript` (`back`), and `agent.requests` and `agent.controls`; drop what both brought by its id (`id` of a
 * `tool_use`, `toolUseId` of a `tool_result`; the texts of one answer share a `messageId`, so compare the text too); then
 * read once more from the `cursor` of the answer, and drop doubles again: the file is written a little after the events, so
 * what happened right before this call may not have been in it yet. src/shared/chat/followed-chat.ts keeps a chat by these steps.
 *
 * Each call starts the text being written anew: its first `delta` brings the whole lines of the block from its beginning. So
 * with the answer of this call the reader drops the unfinished text it has.
 *
 * `brief`: a tool's output, and the texts of its input, cut to 2 000 characters after Masking; a cut event says so in `cut`,
 * and the rest is read as `claudeHome.transcript` says. A worfy before this refuses the call and sends every event whole.
 */
export const agentFollow = invokeChannel('agent.follow', z.object({ sessions: z.array(sessionId).max(20), brief: z.boolean().default(false) }), z.object({}), 'project', 'read')

/**
 * The table "placeholder → value" of a Session's Masking (worfy-prompt-privacy ticket 08): the real values the chat
 * of a window on this Machine shows in place of the placeholders its events carry. The Session is named as the
 * Masking store keys it (src/main/masking/store.ts): its Vendor and the Vendor's id of it. `local`, so a Linked
 * machine never reaches it (advisor's decision 5): neither the events nor any `project` channel carry a real value,
 * and a chat on a Linked machine shows the placeholders. No values for a Session without a table.
 */
export const agentMaskingTable = invokeChannel(
  'agent.maskingTable',
  z.object({ vendor: vendorIdSchema, id: sessionId }),
  z.object({ values: z.record(z.string(), z.string()) }),
  'local',
)

/** The Masking state of a Session for its input field: the Project's level, categories and mode, and the table. */
export const agentMaskingInput = invokeChannel(
  'agent.maskingInput',
  z.object({ sessionId }),
  z.object({
    /** The Masking of the Project the Session is in; null outside a Project. */
    settings: projectMaskingSchema.nullable(),
    /** The real values of the Session's table, by placeholder: what the field shows of a masked piece. */
    values: z.record(z.string(), z.string()),
  }),
  'local',
)

/** A paste into the input field, masked into the Session's table: by the Project's settings, or by the shield's (`override`). */
export const agentMaskPaste = invokeChannel('agent.maskPaste', z.object({ sessionId, text: z.string().max(MAX_MASKED_INPUT), override: projectMaskingSchema.optional() }), z.object({ text: z.string() }), 'local')

/** «Mask» on a selection of the input field: the piece's placeholder in this Session. */
export const agentMaskPiece = invokeChannel('agent.maskPiece', z.object({ sessionId, value: z.string().trim().min(1).max(MAX_MASKED_INPUT) }), z.object({ placeholder: z.string() }), 'local')

/** «Always mask» on a masked piece: its real value goes on the own word list of the Session's Project. */
export const agentMaskAlways = invokeChannel('agent.maskAlways', z.object({ sessionId, placeholder: placeholderSchema }), z.object({}), 'local')

/** Preview for the model: the text exactly as the driver would get it, sent now with the field's choices; nothing is written. */
export const agentMaskPreview = invokeChannel('agent.maskPreview', z.object({ sessionId, text: z.string().max(MAX_MASKED_INPUT), masking: messageMaskingSchema.default({ reveal: [] }) }), z.object({ text: z.string() }), 'local')

const reviewedValueSchema = z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative(), category: z.enum(CATEGORIES) })

/**
 * The review sheet of a long paste (ticket 07): the values of every category, where each stands in `text`, and those of
 * `categories` with the placeholder `agent.maskPaste` by exactly them gives each now. Written nowhere. `ownWordsLost`: why
 * the own words were not looked for (worfy-polish ticket 437).
 */
export const agentMaskReview = invokeChannel(
  'agent.maskReview',
  z.object({ sessionId, text: z.string().max(MAX_MASKED_INPUT), categories: z.array(z.enum(CATEGORIES)).max(CATEGORIES.length) }),
  z.object({ found: z.array(reviewedValueSchema), planned: z.array(reviewedValueSchema.extend({ placeholder: placeholderSchema })), ownWordsLost: z.string().optional() }),
  'local',
)

declare module './channels' {
  interface IpcContract {
    'agent.maskReview': typeof agentMaskReview
    'agent.maskingInput': typeof agentMaskingInput
    'agent.maskPaste': typeof agentMaskPaste
    'agent.maskPiece': typeof agentMaskPiece
    'agent.maskAlways': typeof agentMaskAlways
    'agent.maskPreview': typeof agentMaskPreview
    'agent.start': typeof agentStart
    'agent.send': typeof agentSend
    'agent.sideQuestion': typeof agentSideQuestion
    'agent.sideAnswer': typeof agentSideAnswer
    'agent.attach': typeof agentAttach
    'agent.attachPick': typeof agentAttachPick
    'agent.draftImages': typeof agentDraftImages
    'agent.commands': typeof agentCommands
    'agent.interrupt': typeof agentInterrupt
    'agent.moveToBackground': typeof agentMoveToBackground
    'agent.restart': typeof agentRestart
    'agent.close': typeof agentClose
    'agent.list': typeof agentList
    'agent.controls': typeof agentControls
    'agent.requests': typeof agentRequests
    'agent.configure': typeof agentConfigure
    'agent.models': typeof agentModels
    'agent.capabilities': typeof agentCapabilities
    'agent.queueRemove': typeof agentQueueRemove
    'agent.queueSend': typeof agentQueueSend
    'agent.permission': typeof agentPermission
    'agent.answerQuestion': typeof agentAnswerQuestion
    'agent.mcp': typeof agentMcp
    'agent.mcpAction': typeof agentMcpAction
    'agent.mcpAllowAll': typeof agentMcpAllowAll
    'agent.event': typeof agentEvent
    'agent.follow': typeof agentFollow
    'agent.maskingTable': typeof agentMaskingTable
  }
}
