// The `claudeHome` domain: Sessions of a Project as Claude Code records them under ~/.claude
// (WORFY_CLAUDE_HOME), wherever they were started. worfy only reads these files (ADR 0002,
// ADR 0005); the main process side is src/main/claude-home/ and src/main/ipc/claude-home.ts.
// The history and the transcripts also carry the Project's Codex threads (worfy-multi-vendor
// ticket 27), read through the Codex driver (src/main/vendors/codex/sessions-on-canvas.ts).
import { z } from 'zod'
import { agentEvent } from '../agent/events'
import { absolutePathSchema } from '../paths'
import { arrayPatchSchema, patched, patchOf, pushClosedSchema, pushFields, pushPatchFields } from '../push'
import { findNeedle, MIN_TRANSCRIPT_FIND } from '../transcript/find'
import { subagentFileSchema, subagentSignalSchema, type SubagentInfo } from '../transcript/subagents'
import { eventChannel, invokeChannel } from './channels'

/** An absolute path, POSIX or Windows; the main process resolves it again before use. */
const absolutePath = absolutePathSchema

/** A Session id names a file: letters, digits and dashes only, so it can never leave its folder. */
export const sessionIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/, 'not a session id')

/** A Subagent id names a file too (`agent-<id>.jsonl`): letters, digits, `-` and `_`. */
export const agentIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/, 'not an agent id')

/** A Session whose Claude Code process runs now (~/.claude/sessions/<pid>.json, process alive). */
export const liveSessionSchema = z.object({
  pid: z.number().int().positive(),
  sessionId: z.string(),
  cwd: z.string(),
  /** `idle | busy` as Claude Code writes it; anything else is `unknown`. */
  status: z.enum(['idle', 'busy', 'unknown']),
  /** Where it was started: `cli`, `claude-desktop`, … */
  entrypoint: z.string().optional(),
  name: z.string().optional(),
  kind: z.string().optional(),
  version: z.string().optional(),
  /** Milliseconds since the epoch. */
  startedAt: z.number().optional(),
  updatedAt: z.number().optional(),
  /**
   * The Vendor account whose folder holds the Session (worfy-accounts ticket 02; src/main/storage/vendor-homes.ts): the
   * id of an account of the Machine, by which the interface shows its label; absent for the first account's folders.
   */
  account: z.string().min(1).max(64).optional(),
})

/** A transcript of the Project's root or one of its worktrees (~/.claude/projects/<dir>/<id>.jsonl). */
export const historySessionSchema = z.object({
  sessionId: z.string(),
  /** Last `custom-title`, else last `ai-title`, else the first prompt (`/name` for a command). */
  title: z.string().optional(),
  /** ISO time of the first and of the last record that has a time. */
  firstAt: z.string().optional(),
  lastAt: z.string().optional(),
  /** cwd of the first record: where the Session was started. */
  cwd: z.string().optional(),
  /** Branch of the last record that names one. */
  gitBranch: z.string().optional(),
  /** Where it was started, as the first record that names it says: `cli`, `claude-desktop`, `sdk-ts`, … */
  entrypoint: z.string().optional(),
  /** File size in bytes and modification time in ms, for sorting and change detection. */
  size: z.number(),
  modifiedAt: z.number(),
  /** True when a live Session with this id is in the registry right now. */
  live: z.boolean(),
  /**
   * The Vendor whose agent ran it (worfy-multi-vendor ticket 27): `codex` for a Codex thread of the
   * Project (src/main/vendors/codex/sessions-on-canvas.ts); absent for a transcript of Claude Code.
   * Any short string, so a Linked machine of a later build may name a Vendor this build does not know.
   */
  vendor: z.string().min(1).max(64).optional(),
  /** Where a Codex thread was started: in worfy or outside it (a terminal, another app); absent when unknown. */
  origin: z.enum(['worfy', 'external']).optional(),
  /** The Vendor account whose folder holds the transcript, as on a live Session (liveSessionSchema); absent for the first account's. */
  account: z.string().min(1).max(64).optional(),
})

export const tailCursorSchema = z.object({
  offset: z.number().int().nonnegative(),
  fileId: z.string().nullable(),
})

/**
 * How often a window asks for a Project's Sessions again while Codex answers (worfy-multi-vendor
 * ticket 27): Codex keeps no file of its live Sessions to watch, so its new threads show only when
 * asked. main asks Codex at most this often for a Project, however often the window asks.
 */
export const CODEX_SESSIONS_POLL_MS = 30_000

/** How soon a window asks again while main's first ask of Codex for the Project runs (`codexLoading`). */
export const CODEX_LOADING_RETRY_MS = 2_000

/** The `fileId` of the cursor of a Codex thread's transcript: read whole each time, its `offset` counts events, not bytes. */
export const CODEX_THREAD_FILE = 'codex-thread'

export type LiveSession = z.infer<typeof liveSessionSchema>
export type HistorySession = z.infer<typeof historySessionSchema>

/** The longest `codexElsewhere`: a path and the words around it. */
export const CODEX_ELSEWHERE_MAX = 5000

/**
 * Live Sessions and the history of a Project. The call also subscribes the calling window to
 * `claudeHome.changed` for this Project, until `claudeHome.close` (or until the window is gone),
 * the way `workflow.open` does. The subscription starts before the files are read, so no change
 * falls between the answer and the first event.
 */
export const claudeHomeSessions = invokeChannel(
  'claudeHome.sessions',
  z.object({ projectRoot: absolutePath }),
  z.object({
    live: z.array(liveSessionSchema),
    history: z.array(historySessionSchema),
    /**
     * True when Codex answered for this Project: its threads are in `history` (with `vendor: 'codex'`),
     * and the window asks again every CODEX_SESSIONS_POLL_MS. Absent without a Codex to ask.
     */
    codex: z.boolean().optional(),
    /**
     * True while main's first ask of Codex for this Project has not answered: the answer never waits for
     * Codex, so the window asks again after CODEX_LOADING_RETRY_MS to show its threads.
     */
    codexLoading: z.boolean().optional(),
    /**
     * Where a Codex thread `history` lacks may be, in the words the window shows with an empty transcript: Codex runs in
     * another folder than `~/.codex`, or in one that is a guess (worfy-polish ticket 586). Masked for a Linked machine. Absent when there is nothing to say.
     */
    codexElsewhere: z.string().max(CODEX_ELSEWHERE_MAX).optional(),
  }),
  'project',
  'read',
)

/**
 * Only the live Sessions of a Project, without reading the history: what the Canvas asks again
 * when the registry changed, and every few seconds while a Session is live, because a process
 * that died without removing its registry file changes no file. No subscription.
 */
export const claudeHomeLive = invokeChannel('claudeHome.live', z.object({ projectRoot: absolutePath }), z.object({ live: z.array(liveSessionSchema) }), 'project', 'read')

/**
 * Subscribes the calling window to the answers of `claudeHome.live` (src/main/push/scheduler.ts): answers the one there
 * is now; each change comes as `claudeHome.livePushed`, until `claudeHome.unwatchLive` with the same input or the window
 * is gone. The input names the subscription: a window has one of each.
 */
export const claudeHomeWatchLive = invokeChannel('claudeHome.watchLive', claudeHomeLive.input, z.object(pushFields(claudeHomeLive.output)), 'project', 'read')
export const claudeHomeUnwatchLive = invokeChannel('claudeHome.unwatchLive', claudeHomeLive.input, pushClosedSchema, 'project', 'read')
export const claudeHomeLivePushed = eventChannel('claudeHome.livePushed', claudeHomeLive.input.extend(pushFields(claudeHomeLive.output)), 'project', 'read')

/** Stops `claudeHome.changed` for this Project in the calling window. `closed` is false if it was not subscribed. */
export const claudeHomeClose = invokeChannel('claudeHome.close', z.object({ projectRoot: absolutePath }), z.object({ closed: z.boolean() }), 'project', 'read')

/**
 * Bytes of a transcript one read from its end takes (worfy-ui ticket 21): the Session view opens
 * on this window of the file and «Load earlier» brings the window before it. An Orchestrator's
 * transcript grows to tens of megabytes; read whole, it kept the view half-drawn for seconds.
 */
export const TRANSCRIPT_WINDOW_BYTES = 4 * 1024 * 1024

const transcriptBytes = z
  .number()
  .int()
  .positive()
  .max(16 * 1024 * 1024)

/**
 * Events of a Session's transcript after `cursor` (from the start without one). They are the
 * events of a live Session (src/shared/agent/events.ts), of the Session's own thread only
 * (src/shared/transcript/parse.ts), so one transcript view draws both. `reset` means the file was
 * truncated or replaced and the events start over; `more` means call again.
 *
 * With `back`, the events of the window of `back.bytes` that ends at `back.before` — at the end of
 * the file without it — instead, read from the end (src/main/claude-home/tail.ts,
 * readLinesBefore); `cursor` is ignored. `earlier` is where the window's first line starts, the
 * `before` of the window ahead of it; 0 means the start of the file. The answer's `cursor` is
 * where the window ends: after a read at the end of the file, the cursor to follow it from.
 * `reset` means `back.before` no longer names a line of this file: read from the end again.
 *
 * `offsets` gives, for each event, the byte offset of the line it came from: a reader that drops
 * its oldest events knows where the window before the kept ones ends.
 *
 * `brief` (worfy-mobile ticket 18): a tool's output, and the texts of its input, cut to 2 000 characters after Masking, for a
 * phone; the same file is read, less is sent. A cut event says so in `cut`. The rest of it: this call without `brief`, with
 * a `cursor` at the event's place in `offsets` (`fileId`: the answer's cursor's) and a small `maxBytes`. The first events of
 * that answer are those of its line. In a Codex thread the place is the event's number from 0 on, and all after it comes
 * too. Compare the event's id: at the place 0 a file replaced meanwhile is not told by `reset`. An event cut on
 * `agent.event` has no place: it is found by its id in a brief read of the end; one of a Subagent (`parentToolUseId`) in
 * such a read of `claudeHome.subagentTranscript`, whose answer is read on in the same way. A worfy before this sends the
 * events whole.
 */
export const claudeHomeTranscript = invokeChannel(
  'claudeHome.transcript',
  z.object({
    projectRoot: absolutePath,
    sessionId: sessionIdSchema,
    cursor: tailCursorSchema.optional(),
    maxBytes: transcriptBytes.optional(),
    back: z.object({ bytes: transcriptBytes, before: tailCursorSchema.optional() }).optional(),
    brief: z.boolean().optional(),
  }),
  z.object({
    found: z.boolean(),
    events: z.array(agentEvent),
    cursor: tailCursorSchema,
    reset: z.boolean(),
    more: z.boolean(),
    earlier: z.number().int().nonnegative().optional(),
    offsets: z.array(z.number().int().nonnegative()).optional(),
  }),
  'project',
  'read',
)

/** Where a file ends, and which file it is (`fileId`, as in a cursor). */
export const transcriptEndSchema = z.object({ size: z.number().int().nonnegative(), fileId: z.string().nullable() })
export type TranscriptEnd = z.infer<typeof transcriptEndSchema>

const readNameSchema = z.string().min(1).max(64)

const shortText = z.string().max(500).nullable()

/**
 * One entry of a Subagent tree built in main (SubagentInfo, src/shared/transcript/subagents.ts): a Vendor
 * that keeps no `subagents/` folder gives the tree itself (worfy-multi-vendor ticket 34).
 */
export const subagentInfoSchema: z.ZodType<SubagentInfo> = z.lazy(() =>
  z.object({
    id: z.string().min(1).max(200),
    agentId: shortText,
    toolUseId: shortText,
    parentAgentId: shortText,
    name: shortText,
    subagentType: shortText,
    model: shortText,
    description: shortText,
    status: z.enum(['running', 'done', 'error', 'interrupted']),
    background: z.boolean(),
    startedAt: z.number().nullable(),
    durationMs: z.number().nullable(),
    summary: shortText,
    verdict: z.enum(['VERIFIED', 'REJECTED']).nullable(),
    depth: z.number().int().positive(),
    transcript: z.boolean(),
    children: z.array(subagentInfoSchema),
  }),
)

/**
 * What the Session's transcript and its `subagents/` folder say about its Subagents (ticket 15):
 * the signals of the Session's own thread and a summary of each Subagent's files. The renderer
 * builds the tree from them (src/shared/transcript/subagents.ts), together with the events of a
 * live Session. `found` is false when the Session has no transcript yet. No subscription: the
 * Session's transcript changes come on `claudeHome.changed`.
 *
 * `truncated` is set when the answer to a Linked machine was shortened to fit a link connection
 * (LINK_MAX_PAYLOAD, src/main/link/messages.ts): the texts of results and answers are cut, and in
 * the last resort the oldest signals and files are left out (src/main/ipc/claude-home.ts,
 * fitSubagentsAnswer). A Codex Session of the Project gets its tree in `tree` instead (worfy-multi-vendor ticket 34).
 */
export const claudeHomeSubagents = invokeChannel(
  'claudeHome.subagents',
  z.object({ projectRoot: absolutePath, sessionId: sessionIdSchema }),
  z.object({
    found: z.boolean(),
    signals: z.array(subagentSignalSchema),
    files: z.array(subagentFileSchema),
    truncated: z.boolean().optional(),
    /**
     * When the Session's running process started, ms since the epoch (`startedAt` of its
     * `sessions/<pid>.json`; ADR-0085). A field of its own, not a signal: a Linked machine of an
     * older build drops a field it does not know, but refuses a signal it does not know (ADR-0079).
     */
    processStartedAt: z.number().optional(),
    /**
     * The tree itself, for a Session whose Vendor keeps no `subagents/` folder (a Codex Session: its
     * Subagents are threads of Codex, src/main/vendors/codex/subagents.ts); the renderer shows it as it
     * is. `signals` and `files` are empty then.
     */
    tree: z.array(subagentInfoSchema).optional(),
  }),
  'project',
  'read',
)

/** The id of a Subagent entry of a tree (SubagentInfo.id): its call's id, `agent:<agentId>` or `workflow:<runId>`. */
export const subagentEntryIdSchema = z.string().min(1).max(200)

/** At most this many entries are hidden by one call; a Session keeps at most HIDDEN_PER_SESSION. */
export const HIDE_SUBAGENTS_MAX = 5000
export const HIDDEN_PER_SESSION = 20_000

/** The hidden Subagent entries of a Project, by Session id. */
export const hiddenSubagentsSchema = z.object({ sessions: z.record(sessionIdSchema, z.array(subagentEntryIdSchema)) })
export type HiddenSubagents = z.infer<typeof hiddenSubagentsSchema>

/**
 * The Subagent entries the user hid with «Hide» (worfy-polish ticket 45, ADR-0085), by Session id.
 * main keeps them in the Project's own data folder, never under ~/.claude; the Canvas and the
 * Session rail leave them out.
 */
export const claudeHomeHiddenSubagents = invokeChannel('claudeHome.hiddenSubagents', z.object({ projectId: z.string().min(1) }), hiddenSubagentsSchema, 'project', 'read')

/** Hides Subagent entries of a Session, of any status; answers every hidden entry of the Project. Writes worfy's data. */
export const claudeHomeHideSubagents = invokeChannel(
  'claudeHome.hideSubagents',
  z.object({ projectId: z.string().min(1), sessionId: sessionIdSchema, ids: z.array(subagentEntryIdSchema).min(1).max(HIDE_SUBAGENTS_MAX) }),
  hiddenSubagentsSchema,
  'project',
  'write',
)

/** «Show hidden Subagents»: shows every hidden entry of a Session again; answers what stays hidden in the Project. */
export const claudeHomeShowSubagents = invokeChannel(
  'claudeHome.showSubagents',
  z.object({ projectId: z.string().min(1), sessionId: sessionIdSchema }),
  hiddenSubagentsSchema,
  'project',
  'write',
)

/**
 * Events of one Subagent's transcript (`<sessionId>/subagents/agent-<agentId>.jsonl`) after
 * `cursor`, like `claudeHome.transcript`: every record of the file is the Subagent's own.
 */
export const claudeHomeSubagentTranscript = invokeChannel(
  'claudeHome.subagentTranscript',
  claudeHomeTranscript.input.extend({
    agentId: agentIdSchema,
    /** Where the file ended at the caller's last read of its end (`back`): one that still ends there is not read. An older machine reads it. */
    known: transcriptEndSchema.optional(),
    /** Names the read for `claudeHome.cancelTranscript`: a string of the caller's own. */
    read: readNameSchema.optional(),
  }),
  claudeHomeTranscript.output.extend({
    /** Of a read of the end (`back` without `before`): where the file ends. */
    end: transcriptEndSchema.optional(),
    /** The file still ends where `known` says: no events. */
    unchanged: z.boolean().optional(),
  }),
  'project',
  'read',
)

/** Stops the read of the calling window named `read`, if it is under way: it fails, and reads and parses no more of the file. */
export const claudeHomeCancelTranscript = invokeChannel('claudeHome.cancelTranscript', z.object({ read: readNameSchema }), z.object({ canceled: z.boolean() }), 'project', 'read')

/** Bounds of `claudeHome.search`: query length, snippet length, Sessions per answer. */
export const TRANSCRIPT_SEARCH = { minQuery: 3, maxQuery: 200, snippet: 120, hits: 20 } as const

/** A Session whose conversation contains the searched text (`claudeHome.search`). No file path. */
export const transcriptHitSchema = z.object({
  sessionId: sessionIdSchema,
  /** The Session's title, as `claudeHome.sessions` gives it in `history`. */
  title: z.string().optional(),
  /** Last change of the transcript, in ms since the epoch. */
  at: z.number(),
  /** Up to 120 characters of the first message that matches, around the match; `…` where cut. */
  snippet: z.string().max(TRANSCRIPT_SEARCH.snippet),
  /**
   * The Vendor whose agent ran the Session (worfy-multi-vendor ticket 28): `codex` for a Codex thread of
   * the Project; absent for a transcript of Claude Code, as in `historySessionSchema`. Any short string,
   * so a Linked machine of a later build may name a Vendor this build does not know.
   */
  vendor: z.string().min(1).max(64).optional(),
})

export type TranscriptHit = z.infer<typeof transcriptHitSchema>

/**
 * Sessions of a Project whose transcript contains `query` (at least 3 characters, case ignored)
 * in the user's messages or the agent's replies — not in tool calls or their output: the transcripts
 * of Claude Code and the Project's Codex threads (worfy-multi-vendor ticket 28). Newest first,
 * at most 20; `limited` says a limit of the search (src/main/claude-home/search.ts) left some of
 * the Project's transcripts unsearched. Reads only; no subscription.
 */
export const claudeHomeSearch = invokeChannel(
  'claudeHome.search',
  z.object({
    projectRoot: absolutePath,
    query: z
      .string()
      .max(TRANSCRIPT_SEARCH.maxQuery)
      .refine((query) => query.trim().length >= TRANSCRIPT_SEARCH.minQuery, `a query of at least ${TRANSCRIPT_SEARCH.minQuery} characters`),
  }),
  z.object({ hits: z.array(transcriptHitSchema).max(TRANSCRIPT_SEARCH.hits), limited: z.boolean() }),
  'project',
  'read',
)

/** Bounds of `claudeHome.transcriptFind`: query length and lines given back. */
export const TRANSCRIPT_FIND = { maxQuery: 200, hits: 20_000 } as const

/**
 * Find in the part of a Session's transcript before byte `before` (worfy-ui ticket 26): the part the
 * Session view has not read yet, behind «Load earlier» (`earlier` of `claudeHome.transcript`). The
 * matches are counted in what the view searches (src/shared/transcript/find.ts), case ignored, for
 * `query` of at least 2 characters after trimming. `hits`: the lines with matches, the byte where
 * each starts and its count, oldest first — the latest 20 000 of them; `skipped` counts the
 * matches in the lines before those. With `from`, only the lines from that byte on: the view asks
 * for the part its window gave up since its last answer. With `agentId`, in that Subagent's
 * transcript. The placeholders of Masking count as the chat of a window on this Machine shows them: as their real
 * values, from the Session's table in main, or with `asModel` («As the model saw it») as they are. No answer names a
 * value, and a Linked machine's find never looks in one (worfy-polish ticket 524). Reads only.
 */
export const claudeHomeTranscriptFind = invokeChannel(
  'claudeHome.transcriptFind',
  z.object({
    projectRoot: absolutePath,
    sessionId: sessionIdSchema,
    agentId: agentIdSchema.optional(),
    query: z
      .string()
      .max(TRANSCRIPT_FIND.maxQuery)
      .refine((query) => findNeedle(query) !== '', `a query of at least ${MIN_TRANSCRIPT_FIND} characters`),
    before: z.number().int().nonnegative(),
    /** Where to start: a line start the view searched up to before (the part before it was searched then); 0 by default. */
    from: z.number().int().nonnegative().optional(),
    /** The chat shows the placeholders of Masking, not the real values. */
    asModel: z.boolean().optional(),
  }),
  z.object({
    found: z.boolean(),
    hits: z.array(z.object({ offset: z.number().int().nonnegative(), count: z.number().int().positive() })).max(TRANSCRIPT_FIND.hits),
    total: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
  }),
  'project',
  'read',
)

/**
 * Something changed under ~/.claude for a Project: the registry of live Sessions (`sessions`)
 * and/or the transcripts named in `transcripts` (Session ids). Debounced in main.
 */
export const claudeHomeChanged = eventChannel(
  'claudeHome.changed',
  z.object({ projectRoot: z.string(), sessions: z.boolean(), transcripts: z.array(z.string()) }),
  'project',
  'read',
)

/** Subscribes the calling window to the answers of `claudeHome.subagents` for one Session, as `claudeHome.watchLive` does. */
export const claudeHomeWatchSubagents = invokeChannel('claudeHome.watchSubagents', claudeHomeSubagents.input, z.object(pushFields(claudeHomeSubagents.output)), 'project', 'read')
export const claudeHomeUnwatchSubagents = invokeChannel('claudeHome.unwatchSubagents', claudeHomeSubagents.input, pushClosedSchema, 'project', 'read')

/** An answer of `claudeHome.subagents` against the one before it: its signals and files as patches, its other fields whole. */
const subagentsPatchSchema = z.object({
  signals: arrayPatchSchema(subagentSignalSchema),
  files: arrayPatchSchema(subagentFileSchema),
  rest: claudeHomeSubagents.output.omit({ signals: true, files: true }),
})
type SubagentsAnswer = z.output<typeof claudeHomeSubagents.output>
export type SubagentsPatch = z.output<typeof subagentsPatchSchema>

/** `after` against `before`, both answers of `claudeHome.subagents`: a signal or file that is the same object is its index. */
export function subagentsPatchOf(before: SubagentsAnswer, after: SubagentsAnswer): SubagentsPatch {
  const { signals, files, ...rest } = after
  return { signals: patchOf(before.signals, signals), files: patchOf(before.files, files), rest }
}

/** The answer `patch` makes of `before`; null when it names a signal or file `before` does not have. */
export function patchedSubagents(before: SubagentsAnswer, patch: SubagentsPatch): SubagentsAnswer | null {
  const signals = patched(before.signals, patch.signals)
  const files = patched(before.files, patch.files)
  return signals === null || files === null ? null : { ...patch.rest, signals, files }
}

/**
 * The changes of a subscription of `claudeHome.watchSubagents`. A window of this Machine that has the answer before is
 * sent only what changed (pushPatchFields): with a long Session the whole answer is tens of MB (worfy-polish ticket 216).
 * So is a Linked machine whose `hello` names `claudeHome.watchSubagents` in `patches` (worfy-polish ticket 248); one of a
 * build before is sent the answer whole.
 */
export const claudeHomeSubagentsPushed = eventChannel(
  'claudeHome.subagentsPushed',
  z.union([claudeHomeSubagents.input.extend(pushFields(claudeHomeSubagents.output)), claudeHomeSubagents.input.extend(pushPatchFields(subagentsPatchSchema))]),
  'project',
  'read',
)

/**
 * Which turn of a Session (worfy-agent-turn ticket 04): the one that starts at `at` — the time of the person's message
 * that starts it, ms; the first one that starts at or after it — or the one that starts with the record `uuid`.
 */
export const turnQuestionSchema = z.union([z.object({ at: z.number().finite() }), z.object({ uuid: z.string().min(1).max(200) })])
export type TurnQuestion = z.infer<typeof turnQuestionSchema>

const nullableTime = z.number().nullable()

/**
 * One call of a turn as a window gets it (TurnCall, src/shared/agent-turn/model.ts) — with no input: the view shows its
 * main argument, and the input of a Write or an Edit would make the turn of a Session as large as the files it wrote.
 * Its argument and the first line of its result are cut (turnForWindow, src/main/usage/transcript-index/turns.ts).
 */
const turnCallReadSchema = z.object({
  id: z.string(),
  name: z.string(),
  argument: z.string(),
  messageId: z.string().nullable(),
  start: nullableTime,
  end: nullableTime,
  isError: z.boolean().nullable(),
  resultLine: z.string().nullable(),
})

const turnWaitSchema = z.object({ start: z.number(), end: nullableTime, toolUseId: z.string().nullable() })

const turnSectionReadSchema = z.object({
  index: z.number().int().nonnegative(),
  origin: z.union([z.object({ kind: z.literal('human') }), z.object({ kind: z.literal('report'), taskId: z.string(), toolUseId: z.string().nullable() }), z.object({ kind: z.literal('other') })]),
  start: nullableTime,
  end: nullableTime,
  calls: z.array(turnCallReadSchema),
  responses: z.array(z.object({ messageId: z.string(), calls: z.array(z.string()) })),
  parallel: z.array(z.array(z.string())),
  retries: z.array(z.array(z.string())),
  result: z.object({ subtype: z.string(), isError: z.boolean(), durationMs: z.number(), interrupted: z.boolean() }).nullable(),
  waits: z.array(turnWaitSchema),
  /** Its numbers from the journal of states (SectionNumbers; worfy-agent-turn ticket 07); null without one. */
  numbers: z
    .object({
      durationMs: z.number(),
      numTurns: z.number(),
      tokens: z.object({ input: z.number(), output: z.number(), cacheCreation: z.number(), cacheRead: z.number() }),
      costUsd: z.number(),
    })
    .nullable(),
})

/** A turn of the model (AgentTurn, src/shared/agent-turn/model.ts) as a window gets it: its calls with no input (turnCallReadSchema). */
export const agentTurnReadSchema = z.object({
  index: z.number().int().nonnegative(),
  prompt: z.string().nullable(),
  start: nullableTime,
  end: nullableTime,
  sections: z.array(turnSectionReadSchema),
  subagents: z.array(
    z.object({
      taskId: z.string(),
      toolUseId: z.string().nullable(),
      description: z.string().nullable(),
      subagentType: z.string().nullable(),
      background: z.boolean(),
      start: nullableTime,
      end: nullableTime,
      status: z.string().nullable(),
      afterTurnEnd: z.boolean(),
    }),
  ),
  compactions: z.array(z.object({ start: nullableTime, end: nullableTime })),
  waits: z.array(turnWaitSchema),
  /** The journal of states covers the turn (worfy-agent-turn ticket 07): false for a Session from before the journal. */
  journal: z.boolean(),
  /** The stretches the Agent went quiet (events `quiet`): live only. */
  quiet: z.array(z.object({ start: z.number(), end: nullableTime })),
})
export type AgentTurnRead = z.infer<typeof agentTurnReadSchema>

/**
 * An old turn of a Session read from its files (worfy-agent-turn ticket 04): the model of the turn, built where the
 * transcript index runs (src/main/usage/transcript-index/turns.ts), never in the main thread; and the steps of each of
 * its Subagents — the turns of its own transcript — or none (`turns` null): a Codex Subagent has no transcript, and is
 * one lane with no steps. `next` is when the next turn starts, null after the last. `found` is false when the Session
 * or the turn is not there.
 */
export const agentTurnAnswerSchema = z.object({
  found: z.boolean(),
  vendor: z.enum(['claude', 'codex']),
  turn: agentTurnReadSchema.nullable(),
  next: nullableTime,
  subagents: z.array(z.object({ taskId: z.string(), agentId: z.string().nullable(), turns: z.array(agentTurnReadSchema).nullable() })),
})
export type AgentTurnAnswer = z.infer<typeof agentTurnAnswerSchema>

/**
 * A turn of a Session (worfy-agent-turn ticket 04) for the Sequence view: the finished model, not the events. A Codex
 * Session's turn is read by a short `codex app-server` (src/main/vendors/codex/history.ts) only here, at the person's
 * ask. `local`: the spec of worfy-agent-turn leaves the Sequence of a Linked machine out — the size of the answer of a
 * long turn over a link connection is not measured.
 */
export const claudeHomeAgentTurn = invokeChannel(
  'claudeHome.agentTurn',
  z.object({ projectRoot: absolutePath, sessionId: sessionIdSchema, turn: turnQuestionSchema }),
  agentTurnAnswerSchema,
  'local',
)

/**
 * Subscribes the calling window to the answers of `claudeHome.agentTurn` for a turn of a Claude Code Session, read again
 * when its files change, at most once a second (GAP_MS, src/main/push/scheduler.ts). A Codex Session's turn is never
 * read for it (`found` false): Codex is asked only by `claudeHome.agentTurn`.
 */
export const claudeHomeWatchAgentTurn = invokeChannel('claudeHome.watchAgentTurn', claudeHomeAgentTurn.input, z.object(pushFields(agentTurnAnswerSchema)), 'local')
export const claudeHomeUnwatchAgentTurn = invokeChannel('claudeHome.unwatchAgentTurn', claudeHomeAgentTurn.input, pushClosedSchema, 'local')
export const claudeHomeAgentTurnPushed = eventChannel('claudeHome.agentTurnPushed', claudeHomeAgentTurn.input.extend(pushFields(agentTurnAnswerSchema)), 'local')

declare module './channels' {
  interface IpcContract {
    'claudeHome.agentTurn': typeof claudeHomeAgentTurn
    'claudeHome.watchAgentTurn': typeof claudeHomeWatchAgentTurn
    'claudeHome.unwatchAgentTurn': typeof claudeHomeUnwatchAgentTurn
    'claudeHome.agentTurnPushed': typeof claudeHomeAgentTurnPushed
    'claudeHome.sessions': typeof claudeHomeSessions
    'claudeHome.live': typeof claudeHomeLive
    'claudeHome.watchLive': typeof claudeHomeWatchLive
    'claudeHome.unwatchLive': typeof claudeHomeUnwatchLive
    'claudeHome.livePushed': typeof claudeHomeLivePushed
    'claudeHome.close': typeof claudeHomeClose
    'claudeHome.transcript': typeof claudeHomeTranscript
    'claudeHome.subagents': typeof claudeHomeSubagents
    'claudeHome.watchSubagents': typeof claudeHomeWatchSubagents
    'claudeHome.unwatchSubagents': typeof claudeHomeUnwatchSubagents
    'claudeHome.subagentsPushed': typeof claudeHomeSubagentsPushed
    'claudeHome.subagentTranscript': typeof claudeHomeSubagentTranscript
    'claudeHome.cancelTranscript': typeof claudeHomeCancelTranscript
    'claudeHome.hiddenSubagents': typeof claudeHomeHiddenSubagents
    'claudeHome.hideSubagents': typeof claudeHomeHideSubagents
    'claudeHome.showSubagents': typeof claudeHomeShowSubagents
    'claudeHome.search': typeof claudeHomeSearch
    'claudeHome.transcriptFind': typeof claudeHomeTranscriptFind
    'claudeHome.changed': typeof claudeHomeChanged
  }
}
