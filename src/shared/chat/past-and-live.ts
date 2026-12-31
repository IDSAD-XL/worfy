// The turns before the live events (worfy-daily ticket 22): what a Session's transcript file holds, joined with what came
// live. The window joins them each time it draws a chat (src/renderer/session/SessionView.tsx).
import { typedText } from '../agent/attachments'
import type { AgentEvent } from '../agent/events'

/**
 * What only one event carries: the ids Claude Code gave to a message, a tool call and a task. Both
 * the transcript file and the live Session carry them, so they tell where one starts in the other.
 */
export function identity(event: AgentEvent): string | null {
  switch (event.type) {
    case 'text':
    case 'thinking':
      return `message:${event.messageId}`
    case 'tool_use':
      return `tool:${event.id}`
    case 'tool_result':
      return `result:${event.toolUseId}`
    case 'subagent':
      return `task:${event.taskId}:${event.phase}`
    default:
      return null
  }
}

/**
 * The text the user typed, for an event that opens a turn: a prompt (`notice` of kind `user`), or a
 * slash command, which a transcript file records as a `command` event and the live Session as the
 * prompt the user typed. Without the leading slash, and without the lines naming attachments, which
 * a transcript of an older worfy may still carry in the text (typedText), so the two compare equal. Claude Code's own `[Request interrupted by user]` is a prompt here too: it
 * closes a turn in the file.
 */
export function typed(event: AgentEvent): string | null {
  // Codex keeps a skill called by `/name` as `$name`.
  if (event.type === 'notice' && event.kind === 'user') return typedText(event.text).trim().replace(/^[/$]/, '')
  if (event.type === 'command') return `${event.name.replace(/^\//, '')} ${event.args}`.trim()
  return null
}

/**
 * The events of a Session's transcript file (`past`) followed by its live events, with no turn
 * twice. The Session writes its transcript while a turn runs, so the file read after Resume may
 * already hold turns the live events bring as well; those are shown from the live events.
 *
 * The live part starts in the file at the first event that carries an id one of the live events
 * carries too (`identity`), or else at its end. The file records a prompt before its answer, so
 * the live part starts earlier, at the prompts the live events bring before that event (all of
 * theirs when the file has none of their ids) that lie right before that point, after the last
 * event with an id. A prompt in the file that already has an answer,
 * that an interruption closed, or whose turn has a `result` older than the live events (the thread of a
 * Codex Session, worfy-polish ticket 529) is a turn from before Resume and stays, even when the user typed
 * the same text again. A prompt from before Resume that got neither and reads like a live one the
 * live events bring before that event cannot be told from it and is shown once. While the file has
 * none of the live ids yet, that is any live prompt: such a prompt from before Resume is shown
 * once, from the live events, until the file catches up with them.
 *
 * The id of a Codex Subagent is its thread, which gets one task after another: an event of it from before the live ones
 * is of an earlier task and tells no place (worfy-polish ticket 601). Live, its `toolUseId` is that thread too
 * (src/main/vendors/codex/subagent-events.ts); an id of Claude Code's is of one task.
 */
export function joinPastAndLive(past: readonly AgentEvent[], live: readonly AgentEvent[]): readonly AgentEvent[] {
  if (live.length === 0) return past
  if (past.length === 0) return live
  const liveFrom = live.find((event) => event.at !== undefined)?.at ?? -Infinity
  // Codex tells the end of a turn in whole seconds: one of the second the live events began in may be theirs.
  const older = (event: AgentEvent): boolean => event.at !== undefined && event.at + 1000 <= liveFrom
  const ids = new Set<string>()
  const lasting = new Set<string>()
  for (const event of live) {
    const id = identity(event)
    if (id !== null) ids.add(id)
    if (id !== null && event.type === 'subagent' && event.taskId === event.toolUseId) lasting.add(id)
  }
  let cut = past.findIndex((event) => {
    const id = identity(event)
    return id !== null && ids.has(id) && !(lasting.has(id) && older(event))
  })
  if (cut < 0) cut = past.length
  // The prompts the live events open with, each as often as it comes: those before the live event
  // the file has at `cut`. A live event with an id the file never records — the end of a background
  // task Claude Code took in without a turn — may come first; it does not end the opening
  // (worfy-link ticket 41).
  const anchor = cut < past.length ? identity(past[cut] as AgentEvent) : null
  const anchorAt = anchor === null ? -1 : live.findIndex((event) => identity(event) === anchor)
  const opening = new Map<string, number>()
  for (const event of anchorAt < 0 ? live : live.slice(0, anchorAt)) {
    const text = typed(event)
    if (text !== null) opening.set(text, (opening.get(text) ?? 0) + 1)
  }
  // Back to the last event with an id: the prompts in between are live ones as long as each is one
  // the live events open with. Any other — a prompt from before Resume, the interruption that
  // closed one — ends the live part there.
  let start = cut
  for (let at = cut - 1; at >= 0; at -= 1) {
    const event = past[at] as AgentEvent
    if (identity(event) !== null) break
    if (event.type === 'result' && older(event)) break
    const text = typed(event)
    if (text === null) continue
    const left = opening.get(text) ?? 0
    if (left === 0) break
    opening.set(text, left - 1)
    start = at
  }
  return [...past.slice(0, start), ...live]
}

/**
 * Whether `kept`, the events joinPastAndLive keeps of the file before the live ones, holds a turn
 * from before Resume for sure: an event with an id (none of the live events has it: the live part
 * starts at the first that has), or a prompt (one that opened the live part would not be kept). Events
 * without an id — an added notice, a hook's output, a local command — may be from after Resume:
 * joinPastAndLive keeps those that come before the first live event with an id.
 */
export function keepsTurnBeforeResume(kept: readonly AgentEvent[]): boolean {
  return kept.some((event) => identity(event) !== null || typed(event) !== null)
}
