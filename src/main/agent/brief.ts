// The events of a Session for a screen on a slow connection (worfy-mobile ticket 18): the input and the output of a tool cut
// to BRIEF_MAX characters. `agent.follow` and the reads of a transcript ask for it with `brief`.
//
// It cuts what Masking has made already, never before it, and at the places cutMasked allows: outside a placeholder and
// between whole characters. A cut event says so in `cut` (src/shared/agent/events.ts), and how to read the rest stands at
// `claudeHome.transcript` (src/shared/ipc/claude-home.ts). The requests that wait for the person are other events and stay
// whole; so does the call that asks them, from whose input a chat draws the questions.
import type { AgentEvent } from '../../shared/agent/events'
import { ASK_USER_QUESTION } from '../../shared/agent/questions'
import { cutMasked } from './session/masking'

/** The most characters of a tool's output, and of the texts of its input together, a brief event holds. */
export const BRIEF_MAX = 2000

/** The most characters each of the texts of `lengths` may keep, so that all of them together keep `max`: the short ones stay whole. */
function shareOf(lengths: readonly number[], max: number): number {
  const sorted = [...lengths].sort((a, b) => a - b)
  let left = max
  for (const [at, length] of sorted.entries()) {
    const share = Math.floor(left / (sorted.length - at))
    if (length > share) return share
    left -= length
  }
  return Infinity
}

/** The lengths of the texts in `value`, and how long its JSON is without them: the names, the numbers and the brackets. */
function measured(value: unknown): { lengths: number[]; frame: number } {
  const lengths: number[] = []
  const frame = JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item !== 'string') return item
    lengths.push(item.length)
    return ''
  })
  return { lengths, frame: frame?.length ?? 0 }
}

/** `value` with each text in it cut to `max`; Object.fromEntries keeps a field named `__proto__` a field. */
function cutTexts(value: unknown, max: number): unknown {
  if (typeof value === 'string') return cutMasked(value, max)
  if (Array.isArray(value)) return value.map((item) => cutTexts(item, max))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cutTexts(item, max)]))
  return value
}

/** The fields of `input` that are no lists and no records. */
const ownFields = (input: unknown): unknown => (typeof input !== 'object' || input === null || Array.isArray(input) ? {} : Object.fromEntries(Object.entries(input).filter(([, item]) => typeof item !== 'object')))

/**
 * `input` with its long texts cut, the same object when nothing is too long. One too long without its texts, a table of
 * numbers say, keeps the fields that are no lists and no records, or none.
 */
function briefInput(input: unknown): unknown {
  for (const [at, kept] of [input, ownFields(input)].entries()) {
    const { lengths, frame } = measured(kept)
    if (frame > BRIEF_MAX) continue
    const share = shareOf(lengths, BRIEF_MAX)
    return share === Infinity && at === 0 ? input : cutTexts(kept, share)
  }
  return {}
}

/** `event`, masked already, as a brief reader gets it; the same object when nothing of it is cut. */
export function briefEvent(event: AgentEvent): AgentEvent {
  if (event.type === 'tool_result') {
    const content = cutMasked(event.content, BRIEF_MAX)
    return content === event.content ? event : { ...event, content, cut: event.content.length - content.length }
  }
  if (event.type !== 'tool_use' || event.name === ASK_USER_QUESTION) return event
  const input = briefInput(event.input)
  return input === event.input ? event : { ...event, input, cut: JSON.stringify(event.input).length - JSON.stringify(input).length }
}

/** `answer` with its events brief when the call asked for it. */
export function briefAnswer<T extends { events: AgentEvent[] }>(answer: T, brief: boolean | undefined): T {
  return brief === true ? { ...answer, events: answer.events.map(briefEvent) } : answer
}
