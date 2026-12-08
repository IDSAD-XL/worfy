// The events of a Claude Code transcript file as the model of a turn takes them (worfy-agent-turn ticket 01): the
// Session's own thread, each event with its record's time (mainThreadEvents), and Claude Code's summary of a
// compacted conversation — a `user` record marked `isCompactSummary`, no message of the person — read as the line a
// live Session gives for a compaction. Pure; the reader of the files is the worker of the index (ticket 04).
import { COMPACTED_PREFIX } from './model'
import type { AgentEvent } from '../agent/events'
import { mainThreadEvents, type TranscriptEntry } from '../transcript/parse'

export function turnEventsOf(entries: readonly TranscriptEntry[]): AgentEvent[] {
  return mainThreadEvents(entries.map((entry) => (entry.compactSummary === true ? { ...entry, event: { type: 'notice', kind: 'notification', text: COMPACTED_PREFIX } } : entry)))
}
