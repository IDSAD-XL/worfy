// Claude Code transcript lines (~/.claude/projects/<dir>/<sessionId>.jsonl) → worfy's events.
//
// The events are those of a live Session (src/shared/agent/events.ts, `AgentEvent`): one schema
// for both sources, so the transcript view draws a file the way it draws a running Session. Two
// kinds exist only in files — `command` (a slash command the user typed) and `title` — and are
// part of that schema too. What a record says about itself and not about its content (uuid, time,
// whether a Subagent wrote it) travels next to the event, in a `TranscriptEntry`.
//
// The transcript format is internal to Claude Code and changes between versions (ticket 09,
// its result section). The core has been stable from 2.1.222 to 2.1.286: `type`, `uuid`, `timestamp`,
// `isSidechain`, `message.content[]` with `text`, `thinking`, `tool_use`, `tool_result` blocks.
// Everything else is optional here: a record or a content block this module does not know
// becomes an `unknown` event, and parsing goes on. Nothing in this file throws on input.
//
// A user message worfy sent with attachments (worfy-ui ticket 28) is read back as one `notice` of
// kind `user`: its text as the user typed it, and its attachments — the image blocks as images
// named by the sha256 of their bytes (the copy main keeps; the bytes stay out of the event), the
// paths of its `Attached files: …` line as files named by their last segment.
//
// The function is pure and runs in any process; the main process reads the files (tail.ts).
import { z } from 'zod'
import { attachmentLines, baseName, IMAGE_EXTENSIONS, imageMediaTypeSchema, shownFile, type ImageMediaType, type MessageAttachment } from '../agent/attachments'
import { agentEvent, type AgentEvent } from '../agent/events'
import { hookSide } from '../agent/hook-calls'
import { commandArgsWithoutModelLine, withoutModelLine } from '../masking/model-line'
import { hookSaidSomething, LOCAL_COMMAND, toolResultText } from '../vendors/claude/events'

/** What a reader of transcripts adds to the parse. */
export interface ParseOptions {
  /**
   * The name of the copy of an image, from its base64 data: the sha256 of its bytes (main,
   * src/main/agent/attachments.ts, imageRef). Without it an image is shown by its name alone.
   */
  imageRef?: (data: string) => string | null
}

/** What Claude Code writes as a user message when a turn is interrupted; not a prompt. */
export const INTERRUPT_NOTICE = /^\[Request interrupted by user/

/**
 * The tokens of one answer of the model, as an `assistant` record's `message.usage` counts them (worfy-agent-turn
 * ticket 01). Claude Code writes an answer one block per record, each record with the answer's usage so far: the
 * answer's own is that of its records together (responseUsages). A count that is not a number reads as 0.
 */
export const responseUsageSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  cacheCreationInputTokens: z.number(),
  cacheReadInputTokens: z.number(),
})
export type ResponseUsage = z.infer<typeof responseUsageSchema>

/** One event of a transcript and the record it came from. */
export const transcriptEntrySchema = z.object({
  /** `uuid` of the record the event came from, when the record has one. */
  uuid: z.string().optional(),
  /** ISO time of the record, when it has one. */
  timestamp: z.string().optional(),
  /** True for records written by a Subagent (`isSidechain`); its tree is built by ticket 15. */
  sidechain: z.boolean(),
  /** The Subagent that wrote the record (`agentId`), when there is one. */
  agentId: z.string().optional(),
  /** Claude Code's summary of a compacted conversation (`isCompactSummary`): no one's message to fork from (forkPoint). */
  compactSummary: z.literal(true).optional(),
  /** The usage of the answer of the model an `assistant` record is part of, when the record has one. */
  usage: responseUsageSchema.optional(),
  event: agentEvent,
})

export type TranscriptEntry = z.infer<typeof transcriptEntrySchema>

type Json = Record<string, unknown>
type Meta = Omit<TranscriptEntry, 'event'>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

/** Drops keys whose value is undefined, so entries compare and serialise cleanly. */
function compact<T extends Json>(value: T): T {
  for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key]
  return value
}

function metaOf(record: Json): Meta {
  return compact({
    uuid: str(record.uuid),
    timestamp: str(record.timestamp),
    sidechain: record.isSidechain === true,
    agentId: str(record.agentId),
    compactSummary: record.isCompactSummary === true ? (true as const) : undefined,
    usage: record.type === 'assistant' ? usageOf(record.message) : undefined,
  })
}

/** The usage of an assistant record's message; undefined when it has none. */
function usageOf(message: unknown): ResponseUsage | undefined {
  const usage = isObject(message) ? message.usage : undefined
  if (!isObject(usage)) return undefined
  return {
    inputTokens: num(usage.input_tokens) ?? 0,
    outputTokens: num(usage.output_tokens) ?? 0,
    cacheCreationInputTokens: num(usage.cache_creation_input_tokens) ?? 0,
    cacheReadInputTokens: num(usage.cache_read_input_tokens) ?? 0,
  }
}

/** The id of the answer of the model an event is part of; undefined for an event of no answer. */
function answerOf(event: AgentEvent): string | undefined {
  const id = event.type === 'text' || event.type === 'thinking' || event.type === 'tool_use' ? event.messageId : undefined
  return id === '' ? undefined : id
}

/**
 * The usage of each answer of the model in `entries`, by its `message.id`, in the order the answers first come. An
 * answer written on several records counts once: the largest of each number its records give, as the accounting of
 * the Limits ledger counts copies of one answer (src/main/usage/transcript-responses.ts, ResponseList).
 */
export function responseUsages(entries: readonly TranscriptEntry[]): Map<string, ResponseUsage> {
  const usages = new Map<string, ResponseUsage>()
  for (const { event, usage } of entries) {
    const id = answerOf(event)
    if (id === undefined || usage === undefined) continue
    const seen = usages.get(id)
    usages.set(
      id,
      seen === undefined
        ? usage
        : {
            inputTokens: Math.max(seen.inputTokens, usage.inputTokens),
            outputTokens: Math.max(seen.outputTokens, usage.outputTokens),
            cacheCreationInputTokens: Math.max(seen.cacheCreationInputTokens, usage.cacheCreationInputTokens),
            cacheReadInputTokens: Math.max(seen.cacheReadInputTokens, usage.cacheReadInputTokens),
          },
    )
  }
  return usages
}

/**
 * An event worfy does not know. `sdkType` names what it was: the record's type and the content
 * block, system subtype or attachment type (`attachment/invoked_skills`), `<type>:invalid` for a
 * known record of an unexpected shape, `line:unparsable` for a line that is not JSON.
 */
const unknown = (sdkType: string): AgentEvent => ({ type: 'unknown', sdkType })
const unknownType = (recordType: string, subtype?: string): AgentEvent => unknown(subtype === undefined ? recordType || 'untyped' : `${recordType}/${subtype}`)
const invalid = (recordType: string): AgentEvent => unknown(`${recordType || 'record'}:invalid`)

/** Text inside `<tag>…</tag>`, trimmed; undefined when the tag is absent. */
function tag(text: string, name: string): string | undefined {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)
  return match?.[1]?.trim()
}

const orNull = (value: string | undefined): string | null => value ?? null

function userString(record: Json, text: string): AgentEvent[] {
  const trimmed = text.trimStart()
  if (trimmed.startsWith('<task-notification>')) {
    const taskId = tag(trimmed, 'task-id')
    if (taskId !== undefined) {
      return [
        {
          type: 'subagent',
          phase: 'finished',
          taskId,
          toolUseId: orNull(tag(trimmed, 'tool-use-id')),
          description: null,
          subagentType: null,
          status: orNull(tag(trimmed, 'status')),
          summary: orNull(tag(trimmed, 'summary')),
          result: orNull(tag(trimmed, 'result')),
        },
      ]
    }
  }
  const command = tag(trimmed, 'command-name')
  // A slash command's arguments are the rest of the message, the line Masking added for the model too (worfy-habits ticket 04).
  if (command !== undefined) return [{ type: 'command', name: command, args: commandArgsWithoutModelLine(command, tag(trimmed, 'command-args') ?? '') }]
  const local = LOCAL_COMMAND.exec(text)
  if (local) return [{ type: 'notice', kind: 'local_command', text: local[2] ?? '' }]
  // Text the harness injected (a skill's body, a reminder) is marked `isMeta`, its summary of a compacted conversation
  // `isCompactSummary`: the SDK marks both synthetic, so a live Session has them of that kind too. The user's own message is
  // shown without the line Masking added for the model (worfy-habits ticket 04).
  return [record.isMeta === true || record.isCompactSummary === true ? { type: 'notice', kind: 'synthetic', text } : { type: 'notice', kind: 'user', text: withoutModelLine(text) }]
}

/** Statuses of the Agent tool's result that say the Subagent is still running. */
const STILL_RUNNING = new Set(['async_launched', 'running'])

/** The Agent tool's result names the Subagent it started (ticket 09, "Subagents"). */
function subagentStarted(toolUseId: string, outcome: Json): AgentEvent[] {
  const taskId = str(outcome.agentId)
  if (taskId === undefined) return []
  const status = str(outcome.status)
  const started: AgentEvent = {
    type: 'subagent',
    phase: 'started',
    taskId,
    toolUseId,
    description: orNull(str(outcome.description)),
    subagentType: orNull(str(outcome.agentType)),
    status: null,
    summary: null,
  }
  // A synchronous call returns when the Subagent is done: the same record says how it ended.
  if (status === undefined || STILL_RUNNING.has(status)) return [started]
  return [started, { ...started, phase: 'finished', description: null, subagentType: null, status }]
}

/** An image block of a user message, as the Messages API takes it: base64 data of a known type. */
interface ImageBlock {
  mediaType: ImageMediaType
  data: string
}

function imageBlock(block: Json): ImageBlock | null {
  const source = block.source
  if (block.type !== 'image' || !isObject(source) || source.type !== 'base64' || typeof source.data !== 'string') return null
  const mediaType = imageMediaTypeSchema.safeParse(source.media_type)
  return mediaType.success ? { mediaType: mediaType.data, data: source.data } : null
}

/** The name of an image's copy; null when there is none to name, or naming it fails: the image is then a chip, the transcript still reads. */
function refOf(data: string, options: ParseOptions): string | null {
  try {
    return options.imageRef?.(data) ?? null
  } catch {
    return null
  }
}

/** The images of a message, named from its `Attached images: …` line, in order; one the line does not name is `image-<n>.<ext>`. */
function shownImages(images: readonly ImageBlock[], names: readonly string[], options: ParseOptions): MessageAttachment[] {
  return images.map(({ mediaType, data }, at) => ({
    kind: 'image',
    name: names[at] ?? `image-${at + 1}.${IMAGE_EXTENSIONS[mediaType]}`,
    mediaType,
    ref: refOf(data, options),
  }))
}

/**
 * The user's message of a record with its attachments: its first `notice` of kind `user` gets the
 * text the user typed and the attachments its lines and its image blocks name. A record with
 * images and no such notice (an image sent without text, before worfy-ui ticket 28 or from a
 * terminal) gets a notice of its own, with no text.
 */
function withAttachments(events: AgentEvent[], images: readonly ImageBlock[], options: ParseOptions): AgentEvent[] {
  const at = events.findIndex((event) => event.type === 'notice' && event.kind === 'user')
  const notice = events[at]
  if (notice === undefined || notice.type !== 'notice') {
    return images.length === 0 ? events : [...events, { type: 'notice', kind: 'user', text: '', attachments: shownImages(images, [], options) }]
  }
  // An images line counts only with as many image blocks as it names: otherwise the user wrote it.
  const lines = attachmentLines(notice.text, images.length)
  const attachments = [...shownImages(images, lines.images, options), ...lines.files.map((path) => shownFile(baseName(path)))]
  if (attachments.length === 0) return events
  return events.map((event, index) => (index === at ? { ...notice, text: lines.typed, attachments } : event))
}

function userRecord(record: Json, options: ParseOptions): AgentEvent[] {
  const message = record.message
  if (!isObject(message)) return [invalid('user')]
  const content = message.content
  if (typeof content === 'string') return withAttachments(userString(record, content), [], options)
  if (!Array.isArray(content)) return [invalid('user')]

  const events: AgentEvent[] = []
  const images: ImageBlock[] = []
  for (const block of content) {
    const image = isObject(block) ? imageBlock(block) : null
    if (!isObject(block)) {
      events.push(invalid('user'))
    } else if (image !== null) {
      images.push(image)
    } else if (block.type === 'text' && typeof block.text === 'string') {
      events.push(...userString(record, block.text))
    } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      events.push({ type: 'tool_result', toolUseId: block.tool_use_id, content: toolResultText(block.content), isError: block.is_error === true, parentToolUseId: null })
      const outcome = record.toolUseResult
      if (isObject(outcome)) events.push(...subagentStarted(block.tool_use_id, outcome))
    } else {
      events.push(unknownType('user', str(block.type)))
    }
  }
  return withAttachments(events, images, options)
}

function assistantRecord(record: Json): AgentEvent[] {
  const message = record.message
  const content = isObject(message) ? message.content : undefined
  if (!isObject(message) || !Array.isArray(content)) return [invalid('assistant')]
  const messageId = str(message.id) ?? str(record.uuid) ?? ''
  const synthetic = message.model === '<synthetic>'

  const events: AgentEvent[] = []
  for (const block of content) {
    if (!isObject(block)) {
      events.push(invalid('assistant'))
    } else if (block.type === 'text' && typeof block.text === 'string') {
      events.push({ type: 'text', text: block.text, messageId, parentToolUseId: null, synthetic })
    } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
      events.push({ type: 'thinking', text: block.thinking, messageId, parentToolUseId: null })
    } else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
      events.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input, parentToolUseId: null, ...(messageId === '' ? {} : { messageId }) })
    } else {
      events.push(unknownType('assistant', str(block.type)))
    }
  }
  return events
}

/**
 * A hook, kept only when it said something (hookSaidSomething, the rule of a live Session): the
 * transcript records every hook that ran, twice for a Stop hook from 2.1.247 on.
 */
function hookEvent(hook: Omit<Extract<AgentEvent, { type: 'hook' }>, 'type'>): AgentEvent[] {
  return hookSaidSomething(hook) ? [{ type: 'hook', ...hook }] : []
}

function systemRecord(record: Json): AgentEvent[] {
  const subtype = str(record.subtype)
  if (subtype === 'stop_hook_summary') {
    const infos = Array.isArray(record.hookInfos) ? record.hookInfos.filter(isObject) : []
    const errors = Array.isArray(record.hookErrors) ? record.hookErrors.map((error) => (typeof error === 'string' ? error : JSON.stringify(error))) : []
    const commands = infos.flatMap((info) => (typeof info.command === 'string' ? [info.command] : []))
    const outcome = errors.length > 0 ? 'error' : record.preventedContinuation === true ? 'blocked' : 'success'
    return hookEvent({
      hookEvent: 'Stop',
      hookName: commands.join(', ') || 'Stop',
      exitCode: null,
      outcome,
      stdout: str(record.stopReason) ?? '',
      stderr: errors.join('\n'),
    })
  }
  return [unknownType('system', subtype)]
}

function attachmentRecord(record: Json, options: ParseOptions): AgentEvent[] {
  const attachment = record.attachment
  if (!isObject(attachment)) return [invalid('attachment')]
  const type = str(attachment.type)
  // A message the user sent while Claude Code was in a turn — one worfy did not count as a turn, as the
  // turn a task-notification starts — is taken into that turn: the file has it only here, with no
  // `user` record (worfy-polish ticket 114). It reads as the user record it stands for. A message from
  // another Session or agent (`origin.kind: "peer"`) comes the same way, marked `isMeta`: it stays synthetic.
  if (type === 'queued_command' && attachment.commandMode === 'prompt') {
    return userRecord({ ...record, type: 'user', isMeta: record.isMeta === true || attachment.isMeta === true, message: { role: 'user', content: attachment.prompt } }, options)
  }
  if (type?.startsWith('hook_')) {
    const kind = type.slice('hook_'.length)
    const blocking = isObject(attachment.blockingError) ? attachment.blockingError : {}
    const said = contentText(attachment.content)
    // What a hook said goes to stdout when it is its output and to stderr when it is an error.
    const output = HOOK_OUTPUTS.has(kind) ? said : kind === 'stopped_continuation' ? (str(attachment.message) ?? '') : ''
    const error = kind === 'error_during_execution' ? said : kind === 'blocking_error' ? (str(attachment.blockingError) ?? str(blocking.blockingError) ?? '') : ''
    const event = str(attachment.hookEvent) ?? str(attachment.hookName) ?? ''
    // Every attachment has an id in this field; only a hook of a tool call has the call's (worfy-polish ticket 579).
    const toolUseId = hookSide(event) === null ? undefined : str(attachment.toolUseID)
    return hookEvent({
      hookEvent: event,
      hookName: str(attachment.command) ?? str(blocking.command) ?? str(attachment.hookName) ?? '',
      exitCode: num(attachment.exitCode) ?? null,
      outcome: HOOK_OUTPUTS.has(kind) ? 'success' : kind,
      stdout: str(attachment.stdout) ?? output,
      stderr: str(attachment.stderr) ?? error,
      ...(toolUseId === undefined ? {} : { toolUseId }),
    })
  }
  return [unknownType('attachment', type)]
}

/**
 * Attachments that carry the output of a hook that ran fine, in `content` (Claude Code 2.1.291):
 * a SessionStart hook's `systemMessage` and its `additionalContext` (worfy-daily ticket 25). The owner's Habits, which
 * worfy's UserPromptSubmit hook gives the model (worfy-habits ticket 03), read back as such a row too: the attachment
 * names no command, so it cannot be told from a Harness hook's, and hiding it would hide those as well.
 */
const HOOK_OUTPUTS = new Set(['system_message', 'additional_context'])

/** The text of an attachment's `content`: a string, or the strings of an array one per line. */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter((each): each is string => typeof each === 'string').join('\n')
}

const TITLE_FIELDS = {
  'custom-title': ['custom', 'customTitle'],
  'ai-title': ['ai', 'aiTitle'],
  'agent-name': ['agent', 'agentName'],
} as const

function recordEvents(record: Json, options: ParseOptions): AgentEvent[] {
  const type = str(record.type) ?? ''
  switch (type) {
    case 'user':
      return userRecord(record, options)
    case 'assistant':
      return assistantRecord(record)
    case 'system':
      return systemRecord(record)
    case 'attachment':
      return attachmentRecord(record, options)
    case 'custom-title':
    case 'ai-title':
    case 'agent-name': {
      const [source, field] = TITLE_FIELDS[type]
      const title = str(record[field])
      return title === undefined ? [invalid(type)] : [{ type: 'title', source, title }]
    }
    default:
      return [unknownType(type)]
  }
}

/** One parsed transcript record (a JSON value) → its events, each with the record's facts. Never throws. */
export function parseTranscriptRecord(record: unknown, options: ParseOptions = {}): TranscriptEntry[] {
  if (!isObject(record)) return [{ sidechain: false, event: invalid('') }]
  const meta = metaOf(record)
  return recordEvents(record, options).map((event) => ({ ...meta, event }))
}

/** One JSONL line → its entries. A line that is not JSON gives one `unknown` event. */
export function parseTranscriptLine(line: string, options: ParseOptions = {}): TranscriptEntry[] {
  let record: unknown
  try {
    record = JSON.parse(line)
  } catch {
    return [{ sidechain: false, event: unknown('line:unparsable') }]
  }
  return parseTranscriptRecord(record, options)
}

/** Many lines → their entries, in order. */
export function parseTranscriptLines(lines: readonly string[], options: ParseOptions = {}): TranscriptEntry[] {
  return lines.flatMap((line) => parseTranscriptLine(line, options))
}

/**
 * The events of the Session's own thread: what a Subagent wrote into the Session's file
 * (`isSidechain`, older versions) is left out, as a live Session's transcript leaves out the
 * events of its Subagents.
 */
export function mainThreadEvents(entries: readonly TranscriptEntry[]): AgentEvent[] {
  return entries.flatMap((entry) => (entry.sidechain ? [] : [timedEvent(entry)]))
}

/**
 * mainThreadEvents of a Claude Code transcript as the windows show it: a message the Session can be forked after
 * («Fork from here», worfy-polish ticket 180) carries the `uuid` of its record, `recordUuid`. `entries`: those of
 * whole records, as a record with a tool call among its blocks is no such message.
 */
export function forkableEvents(entries: readonly TranscriptEntry[]): AgentEvent[] {
  const calls = new Set(entries.flatMap((entry) => (entry.event.type === 'tool_use' ? [entry.uuid] : [])))
  return entries.flatMap((entry) => {
    if (entry.sidechain) return []
    const event = timedEvent(entry)
    const forkable = entry.uuid !== undefined && forkPoint(entry) && !calls.has(entry.uuid)
    return [forkable && (event.type === 'text' || event.type === 'notice') ? { ...event, recordUuid: entry.uuid } : event]
  })
}

/**
 * Whether the record of `entry` is a message of the person or of the agent, where a conversation may end: not what
 * Claude Code wrote itself (a reminder, its own answer, the summary of a compaction, the mark of an interrupted
 * turn), nor a tool call or its result.
 */
function forkPoint({ event, compactSummary }: TranscriptEntry): boolean {
  if (compactSummary) return false
  if (event.type === 'text') return !event.synthetic
  return event.type === 'notice' && event.kind === 'user' && !INTERRUPT_NOTICE.test(event.text)
}

/**
 * The event of an entry with the record's time in `at`, so a row read from the file shows when it
 * was written, the same after every restart (ticket 14). A record without a readable time leaves
 * the event as it is.
 */
export function timedEvent(entry: TranscriptEntry): AgentEvent {
  const at = entry.timestamp === undefined ? Number.NaN : Date.parse(entry.timestamp)
  return Number.isFinite(at) ? { ...entry.event, at } : entry.event
}
