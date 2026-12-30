// worfy's own events of a Session: the neutral model every Vendor's agent is translated into
// (ADR-0094 item 1). The renderer never sees a Vendor's own message: the driver of each Vendor turns
// its messages into these events — Claude's in src/shared/vendors/claude/events.ts — and main sends
// them on `agent.event`.
import { z } from 'zod'
import { messageAttachmentSchema } from './attachments'
import { AUTO_APPROVAL_LINE_MODES, AUTO_APPROVAL_OUTCOMES } from './auto-approval'
import { limitStateSchema, limitWindowSchema } from './limits'
import { mcpServerRowSchema } from './mcp-status'
import { questionSchema } from './questions'
import { sessionSettingsSchema } from './settings'

/** Lifecycle of a Session as the renderer shows it. */
export const sessionState = z.enum(['starting', 'busy', 'idle', 'needs_permission', 'error', 'closed'])
export type SessionState = z.infer<typeof sessionState>

/** How many background tasks a person agreed to end with the Session's process (closeRefusal, src/main/agent/resume.ts). */
export const endTasksSchema = z.number().int().nonnegative()

const nullableString = z.string().nullable()

/** One live background task (BackgroundTask, src/shared/agent/background-tasks.ts), as `background_tasks` and `agent.controls` name it. */
export const backgroundTaskSchema = z.object({ taskId: z.string(), taskType: nullableString, description: nullableString })

/**
 * Strings keyed by any text, "__proto__" too. z.record builds its output by assignment into a plain
 * {}, where "__proto__" sets the prototype and the key is lost; this keeps the input object, whose
 * keys come from JSON or a structured clone as own keys.
 */
const stringMap = z.custom<Record<string, string>>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every((each) => typeof each === 'string'),
  'Expected an object of strings',
)

/**
 * A message waiting in a Session's queue; `id` tells two messages with the same text apart.
 * `run`: the id of the Autopilot run that put the message there (a continuation, a Wave, the text of a Stop), by which the
 * run takes it out when it stops (worfy-polish ticket 298); absent for every other sender, a person among them.
 * `own`: worfy sent it by itself: it neither goes to another conversation nor back to a person (worfy-polish ticket 568).
 * `wave`: the Epic whose Wave a person sent with "Run wave" it is, for the Binding of the conversation it runs in.
 * `gateQueue`: it is the text of "Process gate queue", which goes once (worfy-polish ticket 581).
 */
export const queuedMessageSchema = z.object({ id: z.string().min(1), text: z.string(), run: z.string().min(1).optional(), own: z.literal(true).optional(), wave: z.string().min(1).optional(), gateQueue: z.literal(true).optional() })
export type QueuedMessage = z.output<typeof queuedMessageSchema>

/** The messages of a queue a person sent: what a close gives back, and a new Orchestrator Session takes along. */
export const personsQueued = (queue: { items: readonly QueuedMessage[] } | null): QueuedMessage[] => queue?.items.filter(({ own, run }) => own !== true && run === undefined) ?? []

/**
 * A Session's queue: its messages, oldest first, and whether it is held; `interrupted`: by an Interrupt. Without it the
 * queue is held for another reason: a crash, a restart of worfy, a change of hands.
 */
export const queueSnapshotSchema = z.object({ items: z.array(queuedMessageSchema), paused: z.boolean(), interrupted: z.literal(true).optional() })
export type QueueSnapshot = z.output<typeof queueSnapshotSchema>

/**
 * The parts a context window is made of, in their fixed order (worfy-agent-activity ticket 07): the
 * order of the list and of the colours, never the order by size. `other` is a part Claude Code
 * names that worfy does not know; it keeps Claude Code's name.
 */
export const CONTEXT_PARTS = ['messages', 'system_tools', 'memory_files', 'mcp_tools', 'system_prompt', 'skills', 'custom_agents', 'other'] as const
export type ContextPartId = (typeof CONTEXT_PARTS)[number]

const contextLeafSchema = z.object({ name: z.string(), tokens: z.number() })

/** An item inside a part: a memory file, an MCP server (with its largest tools), a skill, a kind of message. */
export const contextItemSchema = contextLeafSchema.extend({ items: z.array(contextLeafSchema).optional() })
export type ContextItem = z.output<typeof contextItemSchema>

/** One part of the window: its tokens and its largest items, largest first. */
export const contextPartSchema = z.object({ part: z.enum(CONTEXT_PARTS), name: z.string(), tokens: z.number(), items: z.array(contextItemSchema) })
export type ContextPart = z.output<typeof contextPartSchema>

/**
 * What the context window is made of: its parts in the order of CONTEXT_PARTS and the free space
 * Claude Code counts (null when its answer has no free row).
 */
export const contextBreakdownSchema = z.object({ parts: z.array(contextPartSchema), freeTokens: z.number().nullable() })
export type ContextBreakdown = z.output<typeof contextBreakdownSchema>

/**
 * How full a Session's context window is, as Claude Code's getContextUsage() reports it — the
 * numbers of `/context` (worfy-polish ticket 23). `windowTokens` is the window the percentage is
 * measured against: the autocompact window, which on a 1M model may be smaller than the model's
 * own. `autoCompactThreshold`: the tokens at which Claude Code compacts; null when it does not say.
 * `breakdown`: what the window is made of, from the same answer; absent when the answer has none
 * and for Codex, whose adapter gets only the total (worfy-agent-activity ticket 07).
 */
export const contextUsageSchema = z.object({
  percentage: z.number(),
  totalTokens: z.number(),
  windowTokens: z.number(),
  autoCompactThreshold: z.number().nullable(),
  autoCompactEnabled: z.boolean(),
  breakdown: contextBreakdownSchema.optional(),
})
export type ContextUsage = z.output<typeof contextUsageSchema>

/**
 * What an option of a permission request does: lets this one request through (`allow`), lets it and
 * every later request of the same operation in this Session through (`allow_always`: Claude — the same
 * command, file, host or tool, worfy-polish ticket 253; Codex — the same subject), or refuses it
 * (`deny`). The transcript styles the option's button by it.
 */
export const permissionOptionKindSchema = z.enum(['allow', 'allow_always', 'deny'])
export type PermissionOptionKind = z.infer<typeof permissionOptionKindSchema>

/**
 * One answer a Vendor offers to a permission request, in its own words (ADR-0094 item 2): `id` goes
 * back to the Vendor through `agent.permission`, `label` is the button's text. Claude offers Allow,
 * Always allow with what it remembers (this command, edits of this file, host <host>, skill <name>,
 * this tool…), and Deny (claudeAlwaysScope of src/main/vendors/claude/session.ts).
 */
export const permissionOptionSchema = z.object({ id: z.string().min(1), label: z.string().min(1), kind: permissionOptionKindSchema })
export type PermissionOption = z.output<typeof permissionOptionSchema>

/**
 * The labels worfy wrote whole, of every Vendor: nothing of the agent or the person stands in them, so a Linked machine reads
 * them whatever Masking hides (src/main/agent/client-events.ts, worfy-polish ticket 518). A label that quotes something is
 * never here. One left out is masked there like any text.
 */
export const OWN_OPTION_LABELS: ReadonlySet<string> = new Set([
  'Allow',
  'Allow once',
  'Always allow this command',
  'Always allow this command without sandbox',
  'Always allow edits of this file',
  'Always allow this tool',
  'Deny',
  'Accept',
  'Accept for this Session',
  'Accept this tool for this Session',
  'Decline',
  'Decline and stop the turn',
])

/** The id of the option the user picked for a permission request (ticket 21; worfy-multi-vendor ticket 14). */
export const permissionOptionIdSchema = z.string().min(1)

/**
 * When an event happened, in ms since the epoch: the record's `timestamp` for an event read from a
 * transcript file (src/shared/transcript/parse.ts), the time the renderer received a live event
 * (src/renderer/session/store.ts). Absent when nothing says; the transcript then shows no time.
 */
const at = z.number().optional()

/**
 * The `uuid` of the transcript record a message came from (src/shared/transcript/parse.ts, forkableEvents): what
 * «Fork from here» names the message by (worfy-polish ticket 180). Only an event read from a file has it.
 */
const recordUuid = z.string()

/** How many characters of a tool's text were left out for a reader that asked for `brief`; absent: it is whole. */
const cutBy = z.number().int().positive().optional()

/** The write of a Product Session outside its folder: the file's real path and its folder. */
const productWriteSchema = z.object({ path: z.string().min(1), folder: z.string().min(1) })

/** A member of `agentEvent`: its own fields, and when it happened. */
const timed = <Shape extends z.ZodRawShape>(shape: Shape) => z.object({ ...shape, at })

/**
 * The Vendor's agent asks before it acts (src/main/agent/permissions.ts; Claude Code's canUseTool,
 * src/main/vendors/claude/session.ts); the Session is `needs_permission` until every open request
 * is resolved. `subject`: what is asked about, as the card names it (Claude: the tool's name).
 * `options`: the answers the Vendor offers, in the order the card shows them. `suggestions`: what
 * Claude Code proposed and where it would write; worfy applies none of them. `parked`: the approval
 * policy of an unattended Session left the request to the owner (worfy-auto-approve ticket 07,
 * src/main/agent/auto-approve/park.ts) — the id of its rule and the paths it judged; absent otherwise.
 * `productWrite`: a Product Session wants to write a file outside its folder (worfy-polish ticket 82,
 * src/main/agent/product-guard.ts) — the file's real path and its folder, which the `allow_always`
 * option adds to the Project's list «Product Session may also write here» instead of this Session's
 * memory; absent otherwise. `background`: a Subagent asks beside which the main agent goes on working, as main
 * knew it when it asked (worfy-polish ticket 413): the status line names the work and the request; absent otherwise.
 * `begun`: the call it is about runs already and asks in the middle of it (Codex: input for a running command, network
 * access, a command inside the command), so it is no call that waits for its permission to start (worfy-polish ticket
 * 504, src/main/agent/waiting-calls.ts); absent otherwise. `reason`: why the Vendor asks about it, in the words of its
 * driver (worfy-polish ticket 507; Claude: src/main/vendors/claude/ask-reason.ts), not the agent's; absent when it does not
 * say, and for Codex, whose reason is the `description`.
 */
export const permissionRequestEvent = timed({
  type: z.literal('permission_request'),
  requestId: z.string().min(1),
  subject: z.string(),
  toolName: z.string(),
  toolUseId: nullableString,
  input: z.unknown(),
  title: nullableString,
  description: nullableString,
  blockedPath: nullableString,
  suggestions: z.array(z.object({ type: z.string(), destination: nullableString })),
  options: z.array(permissionOptionSchema).min(1),
  parked: z.object({ rule: z.string().min(1), targets: z.array(z.string()) }).optional(),
  productWrite: productWriteSchema.optional(),
  background: z.boolean().optional(),
  begun: z.literal(true).optional(),
  reason: z.string().min(1).optional(),
})

/**
 * Claude Code asks the user questions with answer options (its AskUserQuestion tool, through
 * canUseTool; worfy-ui ticket 17, src/shared/agent/questions.ts). Counts as an open request: the
 * Session is `needs_permission` until it is resolved. Never offers "Always allow". `background`: as a permission request's.
 */
const questionRequestEvent = timed({
  type: z.literal('question_request'),
  requestId: z.string().min(1),
  toolUseId: nullableString,
  questions: z.array(questionSchema).min(1),
  background: z.boolean().optional(),
})

/**
 * The events that open a request the user answers: what `agent.requests` answers for a window that did not see
 * them go out (worfy-product-session ticket 30).
 */
export const openRequestEvent = z.discriminatedUnion('type', [permissionRequestEvent, questionRequestEvent])
export type OpenRequestEvent = z.infer<typeof openRequestEvent>

export const agentEvent = z.discriminatedUnion('type', [
  // Events of worfy itself, not of an SDK message (ticket 19).
  /**
   * worfy gave Claude Code a message of the user: sent at once, or taken from the queue when the
   * turn before it ended. Not sent for a message that only went into the queue. `text` is what the
   * user typed; `attachments`, what went with it, shown without paths or bytes (worfy-ui ticket 28). `own`: worfy goes on
   * with the work the Session has already (its "continue", a message of before a restart given back) or asks for something
   * beside it (to save docs/product), so no person and no Autopilot run sent it now; not for one a person let go with "Send
   * queued". `waited`, beside it: the message is the person's, and waited in the queue of before a restart. `update`, beside
   * it: the version of the Update the message is the word of (worfy-polish ticket 462). `wave` and `gateQueue`: as in the queue
   * (queuedMessageSchema).
   */
  timed({ type: z.literal('prompt'), text: z.string(), attachments: z.array(messageAttachmentSchema).optional(), own: z.literal(true).optional(), waited: z.literal(true).optional(), update: z.string().optional(), wave: z.string().optional(), gateQueue: z.literal(true).optional() }),
  /** The Session's message queue (src/main/agent/queue.ts) changed; the whole queue, oldest first. */
  timed({ type: z.literal('queue'), ...queueSnapshotSchema.shape }),
  /** The model, effort and permission mode the Session now runs with, as worfy set them. */
  timed({ type: z.literal('settings'), settings: sessionSettingsSchema }),
  /**
   * How full the context window is, asked after each `result` and each compaction; `usage` null:
   * no data (the ask failed). Sent only when it differs from the Session's last one.
   */
  timed({ type: z.literal('context'), usage: contextUsageSchema.nullable() }),
  /**
   * What Claude Code told about the Session's prompt cache (worfy-limits-ledger ticket 11), through the hooks of
   * its query (cacheHooks, src/main/vendors/claude/options.ts): `resume` — the SessionStart hook of a resumed
   * Session; `model-switch` — the PostModelSwitch hook. `contextTokens`: what the next request sends again;
   * `warm`: whether the cache is likely still alive, null when not told; `sinceLastResponseMs`: of a resume, the
   * time since the transcript's last response; `lifetime`: of a model switch, the lifetime the Session's cache is
   * written with; `model`: the model the next request runs on, when told. Not part of the transcript: the window
   * keeps only the latest, as it does a `context` event.
   */
  timed({
    type: z.literal('cache'),
    source: z.enum(['resume', 'model-switch']),
    contextTokens: z.number().nonnegative(),
    warm: z.boolean().nullable(),
    sinceLastResponseMs: z.number().nonnegative().nullable(),
    lifetime: z.enum(['5m', '1h']).nullable(),
    model: nullableString,
  }),
  /**
   * The MCP servers of the Session (worfy-mcp-live ticket 02, src/shared/agent/mcp-status.ts), asked
   * after each system/init, each `result`, each action on a server and when a window asks (agent.mcp);
   * `servers` null: no data (the ask failed). Sent only when it differs from the Session's last one.
   * Shown on the user's screen only: no journal or log writes it.
   */
  timed({ type: z.literal('mcp'), servers: z.array(mcpServerRowSchema).nullable() }),
  /**
   * The live summary of a Product Session's turn (worfy-product-session ticket 32, src/main/agent/narrator.ts):
   * the lines to show under the status line now, oldest first; empty when the turn ended. `first` numbers the first
   * of them among the lines of the turn, from 0, so each line keeps its number — and the window its element — as the
   * oldest go. Not part of the transcript: the window keeps only the latest, as it does a `queue` or `context` event.
   */
  timed({ type: z.literal('narration'), lines: z.array(z.string()), first: z.number().int().nonnegative() }),
  permissionRequestEvent,
  /**
   * A permission request was answered — `decision` is the id of the option picked — or `cancelled`
   * by Interrupt, by closing the Session or by the Vendor.
   */
  timed({ type: z.literal('permission_resolved'), requestId: z.string().min(1), decision: permissionOptionIdSchema }),
  questionRequestEvent,
  /**
   * A question request was `answered` (`answers`: question text → the answer Claude Code got),
   * `declined` by the user, or `cancelled` by Interrupt, by closing the Session or by Claude Code;
   * `answers` is empty unless answered.
   */
  timed({ type: z.literal('question_resolved'), requestId: z.string().min(1), outcome: z.enum(['answered', 'declined', 'cancelled']), answers: stringMap }),
  /**
   * An unattended Session (Autopilot, src/main/agent/session-settings.ts) refused something that
   * would have waited for a person, and showed nothing: a permission request (`subject`: the tool's
   * name) or a Card's `session.ask` (`subject`: the Card's id). `message`: the refusal given. For a
   * permission request, `agent`: the Subagent that asked (Claude Code's agentID), absent for the
   * Session's own turn; `reason`: why Claude Code asked (its decisionReason), when it said. A
   * `card_ask` has neither. The journal of an Autopilot run records it as `refused-dialog`.
   */
  timed({
    type: z.literal('refused_dialog'),
    dialog: z.enum(['permission_request', 'card_ask']),
    subject: z.string(),
    message: z.string(),
    agent: z.string().min(1).optional(),
    reason: z.string().min(1).optional(),
  }),
  /**
   * The approval policy judged a permission request of an unattended Session while Auto-approval was
   * Shadow or On (worfy-auto-approve ticket 04, src/main/agent/auto-approve/policy.ts); at Off it is not
   * asked, and the refusal is `refused_dialog` as before. `mode`: the mode at the request; `outcome`:
   * what the agent got in On (`park`: the request waits for the owner on the Session's gate, ticket 07;
   * it ends with `park-answered` — `answer`: the kind of the option the owner picked — or with
   * `park-expired`: the wait limit or a stop of the run), what it would have got in Shadow (`would-*`;
   * a hard deny stays `hard-deny`), where the agent got the refusal of Off; `rule`: the id of the rule
   * that decided; `tool`; `targets`: the paths judged; `command`: the Bash command as asked, null for
   * another tool; `agent` and `reason` as in `refused_dialog`. The journal of an Autopilot run records
   * it as `auto-approval`, cleaned (journalCommand).
   *
   * In mode `all` (worfy-polish ticket 497) it comes from any Session, one with a person at it too: a permission request
   * was answered "yes" without the policy (src/main/agent/permissions.ts, approveAll). `toolUseId`: the call it was about,
   * by which the transcript marks that call. `productWrite`: as in `permission_request`, the write of a Product Session
   * outside its folder that was allowed so; its chat draws no tool calls, so it says this one by itself.
   */
  timed({
    type: z.literal('auto_approval'),
    mode: z.enum(AUTO_APPROVAL_LINE_MODES),
    outcome: z.enum(AUTO_APPROVAL_OUTCOMES),
    rule: z.string().min(1),
    tool: z.string(),
    targets: z.array(z.string()),
    command: z.string().nullable(),
    agent: z.string().min(1).optional(),
    reason: z.string().min(1).optional(),
    answer: z.enum(['allow', 'deny']).optional(),
    toolUseId: z.string().min(1).optional(),
    productWrite: productWriteSchema.optional(),
  }),
  /** system/init: arrives at the start of every turn with the current model and mode. */
  timed({
    type: z.literal('init'),
    sdkSessionId: z.string(),
    model: z.string(),
    permissionMode: z.string(),
    /** For display only: it is `none` both with a subscription login and without any (ADR-0009). */
    apiKeySource: z.string(),
    cwd: z.string(),
    claudeCodeVersion: nullableString,
    slashCommands: z.array(z.string()),
    /**
     * The plugins Claude Code loaded (worfy-harness-guarantees ticket 07); absent when the init did not list them,
     * and from a Vendor that does not tell (Codex).
     */
    plugins: z.array(z.object({ name: z.string(), path: nullableString })).optional(),
    /** Claude Code's load-time errors of those plugins, with `plugins`; `plugin` is `<name>@<marketplace>`, of an inline plugin `<folder>@inline`. */
    pluginErrors: z.array(z.object({ plugin: z.string(), type: z.string(), message: z.string() })).optional(),
  }),
  /**
   * The Session got another id; `from` is the old one. `newConversation`: false — its temporary id was replaced by the
   * Vendor's, the conversation is the same; true — another conversation began in the Session (`/clear`, also as the first
   * message after a restart). What was written on the messages of the old one stays with it (worfy-polish ticket 359).
   * Absent: an older main, which does not say. `after`: the conversation the new one took the place of, where `from` is the
   * temporary id of a Session resumed (worfy-polish ticket 568).
   */
  timed({ type: z.literal('renamed'), from: z.string(), newConversation: z.boolean().optional(), after: z.string().optional() }),
  /** Login of Claude Code, from accountInfo() (ADR-0009). */
  timed({
    type: z.literal('account'),
    loggedIn: z.boolean(),
    subscriptionType: nullableString,
    apiProvider: nullableString,
    tokenSource: nullableString,
  }),
  /** A whole text block of an assistant message. `synthetic`: written by Claude Code, not the model. */
  timed({ type: z.literal('text'), text: z.string(), messageId: z.string(), parentToolUseId: nullableString, synthetic: z.boolean(), recordUuid: recordUuid.optional() }),
  timed({ type: z.literal('thinking'), text: z.string(), messageId: z.string(), parentToolUseId: nullableString }),
  /** A piece of text or thinking while the block is still being written (partial messages). */
  timed({ type: z.literal('delta'), kind: z.enum(['text', 'thinking']), text: z.string(), parentToolUseId: nullableString }),
  /**
   * A tool call. `messageId`: the answer of the model it came in, as `text` and `thinking` carry it — several calls
   * of one answer share it, which says nothing of whether they ran at the same time (worfy-agent-turn ticket 01).
   * Absent when the Vendor names no answer (Codex). `skills`: the skills whose instructions the call reads, where the
   * Vendor has no tool that calls a skill (Codex, src/main/vendors/codex/items.ts); absent when it reads none. `cut`: the
   * input is not whole, and its JSON lacks so many characters; only a reader that asked for `brief` gets one
   * (src/main/agent/brief.ts), and claudeHome.transcript says how it reads the rest.
   */
  timed({ type: z.literal('tool_use'), id: z.string(), name: z.string(), input: z.unknown(), parentToolUseId: nullableString, messageId: z.string().optional(), skills: z.array(z.string()).optional(), cut: cutBy }),
  /**
   * The end of a tool call. `cutOff`: the call was cut off and its Vendor's history has no result of it (Codex,
   * src/main/vendors/codex/history.ts): it does not run any more, but nobody knows what it did, so it counts as a call
   * without a result (externalActions of continue-plan.ts). Absent otherwise. `cut`: `content` lacks so many characters at
   * its end, as in `tool_use`.
   */
  timed({ type: z.literal('tool_result'), toolUseId: z.string(), content: z.string(), isError: z.boolean(), parentToolUseId: nullableString, cutOff: z.literal(true).optional(), cut: cutBy }),
  /** A hook that said something: a non-zero exit, a failed outcome, or output (e.g. a Stop hook blocking the turn). */
  timed({
    type: z.literal('hook'),
    hookEvent: z.string(),
    hookName: z.string(),
    exitCode: z.number().nullable(),
    outcome: z.string(),
    stdout: z.string(),
    stderr: z.string(),
    /** The tool call it ran for, as a transcript file names it; a live Session tells the tool's name alone (`PreToolUse:Bash`). */
    toolUseId: z.string().optional(),
  }),
  /**
   * Text in the transcript that the model did not write. Of kind `user`: the user's message, its
   * text as typed and, read from a transcript file, its attachments (src/shared/transcript/parse.ts).
   */
  timed({
    type: z.literal('notice'),
    kind: z.enum(['synthetic', 'user', 'local_command', 'notification']),
    text: z.string(),
    attachments: z.array(messageAttachmentSchema).optional(),
    recordUuid: recordUuid.optional(),
    /**
     * A link under a notice of worfy's own: `open-health-check` opens Settings → Health (a Codex Session
     * that starts without GH_TOKEN, worfy-auth-check ticket 08); `open-health` does the same under a notice
     * with a `title` (a Claude Session whose Harness did not load, worfy-harness-guarantees ticket 07).
     */
    action: z.enum(['open-health-check', 'open-health']).optional(),
    /** On `user`: a message of worfy's own, as its `prompt` said (`own` there). A transcript does not tell. */
    own: z.literal(true).optional(),
    /** With `own`: the person's message all the same, as its `prompt` said. */
    waited: z.literal(true).optional(),
    /** The heading of a notice of worfy's own that stands as a block: `text` goes under it. */
    title: z.string().min(1).optional(),
    /** What "Copy details" under the notice copies; absent: no such button. */
    details: z.string().min(1).optional(),
    /**
     * `text` quotes another side (an MCP server's name, a command) as it came: whoever shows it spells its hidden characters
     * out (src/shared/agent/quoting-notices.ts). A build that does not know the field drops it.
     */
    quotes: z.literal(true).optional(),
    /** On `user`, from the history of a Codex Session: the skills the message calls. A live chat has the `/name` the person typed. */
    skills: z.array(z.string()).optional(),
    /**
     * The time `text` names, in ms, and its words there, by the clock of the Machine the Session runs on: a window writes
     * it by its own (shownNotice). A build that does not know the field shows the words.
     */
    time: z.object({ at: z.number(), words: z.string().min(1) }).optional(),
  }),
  /**
   * A task of the Session started (task_started: a subagent of the Agent tool, a Bash or a workflow
   * script), or its task-notification arrived. The fields from `isBackgrounded` on come only from
   * the live Session's SDK messages (worfy-daily ticket 29), not from a transcript file.
   */
  timed({
    type: z.literal('subagent'),
    phase: z.enum(['started', 'finished']),
    taskId: z.string(),
    toolUseId: nullableString,
    description: nullableString,
    subagentType: nullableString,
    status: nullableString,
    summary: nullableString,
    /** The Subagent's final answer, as a transcript file's task-notification records it. */
    result: nullableString.optional(),
    /** Started in the background: the turn does not wait for it. */
    isBackgrounded: z.boolean().nullable().optional(),
    /** `local_agent`, `local_bash`, `local_workflow`, … */
    taskType: nullableString.optional(),
    /** Housekeeping, not work: it holds nothing (ADR-0029). */
    ambient: z.boolean().nullable().optional(),
    /** Why a task ended other than normally: `worker_restart` — the process restarted and the task was orphaned. */
    reason: nullableString.optional(),
  }),
  /**
   * system/background_tasks_changed: every live background task of the Claude Code process after a
   * change, ambient ones included. A level: it replaces the set before it (ADR-0029).
   */
  timed({
    type: z.literal('background_tasks_changed'),
    tasks: z.array(z.object({ taskId: z.string(), taskType: nullableString, description: nullableString, ambient: z.boolean() })),
  }),
  /**
   * system/task_progress or system/task_updated: a task of the Session is still at work. Shown
   * nowhere; Autopilot counts it as a sign of life. `backgrounded`: the task moved to the background.
   * Main-process only (isMainOnlyEvent): it never goes to a window.
   */
  timed({ type: z.literal('task_activity'), taskId: z.string(), backgrounded: z.boolean() }),
  /**
   * The agent works where worfy shows nothing (worfy-stuck-agents ticket 03, src/shared/agent/quiet.ts): a
   * hook run started or runs (`running`) or ended (`ended`) — `hook.id` names the run — or, with `hook`
   * null, Claude Code counts thinking tokens. A sign of life of the turn, never a line of the transcript:
   * the Session takes it in, and it is main-process only (isMainOnlyEvent).
   */
  timed({ type: z.literal('alive'), hook: z.object({ id: z.string(), phase: z.enum(['running', 'ended']) }).nullable() }),
  /**
   * The Session's turn went quiet (worfy-stuck-agents ticket 03): `quietSince` is when its last sign of life
   * was, once the turn has gone QUIET_MARK_MS without one (src/shared/agent/quiet.ts); null again at the next
   * sign of life or when the turn ends. Main looks once a minute, so it goes out at most that often; and once more
   * after a `state` within the turn that leaves it quiet, since a window ends the quiet at any state but `busy`.
   * After the computer slept it goes out again, later by that sleep, which is no quiet (worfy-polish ticket 420).
   */
  timed({ type: z.literal('quiet'), quietSince: z.number().nullable() }),
  /**
   * worfy's own count of the Session's live background tasks, ambient ones left out
   * (src/shared/agent/background-tasks.ts): sent by the Session whenever it changes, also when a
   * new Claude Code process empties it. Never made from an SDK message or a transcript record.
   */
  timed({
    type: z.literal('background_tasks'),
    tasks: z.array(backgroundTaskSchema),
  }),
  /** A slash command the user typed (`/name args`); only a transcript file records it as such. */
  timed({ type: z.literal('command'), name: z.string(), args: z.string() }),
  /** The Session got a title (`custom-title`, `ai-title`, `agent-name` records of a transcript file). */
  timed({ type: z.literal('title'), source: z.enum(['custom', 'ai', 'agent']), title: z.string() }),
  /**
   * What a Vendor told about its Limits (ADR-0094): the windows it named, in the neutral view, and
   * the status it reported with them, if any — in its own word (`text`), the state that word means,
   * the window it named and the reset time it gave, each as the Vendor sent it (null when absent).
   * The status may name no window, and its reset time may differ from that of its window.
   */
  timed({
    type: z.literal('limits'),
    vendor: z.string(),
    windows: z.array(limitWindowSchema),
    status: z.object({ text: z.string(), state: limitStateSchema.nullable(), windowId: nullableString, resetsAt: z.number().nullable() }).nullable(),
  }),
  /**
   * A Vendor refused a request by its Limits. `window`: a window ran out and resets (`windowId` and
   * `resetsAt` when the Vendor said which and when), so waiting helps; `quota`: a quota without a
   * reset, so waiting does not.
   */
  timed({
    type: z.literal('limit_reached'),
    vendor: z.string(),
    windowId: nullableString,
    resetsAt: z.number().nullable(),
    reason: z.enum(['window', 'quota']),
  }),
  /** system/status: `requesting`, `compacting` or null, and the permission mode after a change. */
  timed({ type: z.literal('status'), status: nullableString, permissionMode: nullableString }),
  /** system/commands_changed: the slash commands now available. */
  timed({ type: z.literal('commands'), slashCommands: z.array(z.string()) }),
  /** The end of a turn, after every Stop hook continuation. */
  timed({
    type: z.literal('result'),
    subtype: z.string(),
    isError: z.boolean(),
    /** The error text of a failed turn; null when the turn succeeded. */
    error: nullableString,
    /** The final answer of a successful turn. */
    text: nullableString,
    costUsd: z.number(),
    durationMs: z.number(),
    numTurns: z.number(),
    usage: z.object({
      inputTokens: z.number(),
      outputTokens: z.number(),
      cacheCreationInputTokens: z.number(),
      cacheReadInputTokens: z.number(),
    }),
    terminalReason: nullableString,
    /** The turn was stopped by agent.interrupt. */
    interrupted: z.boolean(),
    /**
     * worfy ended the turn before its agent had started (Session.interruptStart), or background tasks between two turns
     * (Session.stopWork): no request was made, so it is no response of the model.
     */
    beforeAgent: z.literal(true).optional(),
  }),
  timed({ type: z.literal('state'), state: sessionState, error: nullableString }),
  /**
   * An SDK message or a transcript record worfy does not know (or whose shape changed): visible
   * for debugging only. For a transcript record `sdkType` names the record (src/shared/transcript/parse.ts).
   */
  timed({ type: z.literal('unknown'), sdkType: z.string() }),
])
export type AgentEvent = z.infer<typeof agentEvent>

/** What a `cache` event tells, without its type and time: what the Claude driver's cache hooks hand on. */
export type SessionCacheFacts = Omit<Extract<AgentEvent, { type: 'cache' }>, 'type' | 'at'>

/**
 * Whether an event stays in the main process: the Session's observers get it (Autopilot), its
 * sink — the windows — does not. `task_activity` comes with every tool use of every background
 * task and is shown nowhere; in a window it would only push the Session's earlier events out of
 * the renderer's bounded event list. `alive` comes as often, with every hook and thinking frame.
 */
export function isMainOnlyEvent(event: AgentEvent): boolean {
  return event.type === 'task_activity' || event.type === 'alive'
}

/** What travels on `agent.event`: one event of one Session. */
export const agentEventEnvelope = z.object({ sessionId: z.string(), event: agentEvent })
export type AgentEventEnvelope = z.infer<typeof agentEventEnvelope>

/** Whether two context usages are the same numbers and the same breakdown; null is "no data". */
export function sameContextUsage(a: ContextUsage | null, b: ContextUsage | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.percentage === b.percentage &&
    a.totalTokens === b.totalTokens &&
    a.windowTokens === b.windowTokens &&
    a.autoCompactThreshold === b.autoCompactThreshold &&
    a.autoCompactEnabled === b.autoCompactEnabled &&
    // Both breakdowns come from contextUsageOf, which builds them in one fixed key order.
    JSON.stringify(a.breakdown) === JSON.stringify(b.breakdown)
  )
}
