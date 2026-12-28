// What a test reads of a live-sessions.json that worfy wrote: its records, by the reader of the app (liveSessionsIn). `log`
// gets a line for each record the app would leave out, and one for a text that is no such file.
import { liveSessionsIn, liveSessionsListsSchema, type LiveSession } from '../src/shared/agent/live-sessions'

export function parseLiveSessionsFile(text: string | null, log: (line: string) => void): { sessions: LiveSession[]; runs: LiveSession[] } {
  if (text === null) return { sessions: [], runs: [] }
  try {
    const { refused, ...records } = liveSessionsIn(liveSessionsListsSchema.parse(JSON.parse(text)))
    refused.forEach(log)
    return records
  } catch (error) {
    log(String(error))
    return { sessions: [], runs: [] }
  }
}

export const parseLiveSessions = (text: string | null, log: (line: string) => void): LiveSession[] => parseLiveSessionsFile(text, log).sessions
