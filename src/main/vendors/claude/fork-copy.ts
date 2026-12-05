// «Fork from here» of the Claude driver (worfy-polish ticket 180): a copy of a Claude Code transcript up to one of its
// messages, made by the Agent SDK's forkSession, a function that starts no Claude Code. The SDK gives every record a new
// uuid, ends the copy at the message, takes care of compactions and leaves a Subagent's records out. It parses and
// copies the whole transcript in one piece, so the app runs this in a worker thread (fork-worker.ts): no Electron here.
//
// The SDK reads and writes through a store of worfy's own instead of by itself: it would look in CLAUDE_CONFIG_DIR of
// this process rather than in worfy's Claude home (src/main/storage/paths.ts). The store writes one file, the new
// Session's, next to the source: a name that is not taken, readable by the user alone. Nothing writes the source (two
// processes must not write one transcript), so it may be a Session that runs now.
import { open, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { FORK_REFUSALS } from '../../../shared/ipc/sessions'
import { forkableEvents, parseTranscriptRecord } from '../../../shared/transcript/parse'
import { readNewLines, type TailChunk } from '../../claude-home/tail'

/** A record of a transcript as the SDK hands it over: worfy reads nothing of it but the message to fork from. */
type Entry = { type: string; uuid?: string }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** How much of the new transcript one write takes, in characters: never the whole text at once. */
const WRITE_CHARS = 256 * 1024

/** The file of the fork `forkId` of the transcript at `path`; null when that is no new file next to it. */
export const forkFile = (path: string, sessionId: string, forkId: string): string | null => (UUID.test(forkId) && forkId !== sessionId ? join(dirname(path), `${forkId}.jsonl`) : null)

/** The records of the transcript at `path`: neither the line Claude Code is writing now (tail.ts) nor one that is no record. */
async function readEntries(path: string): Promise<Entry[]> {
  const entries: Entry[] = []
  let chunk: TailChunk | undefined
  do {
    chunk = await readNewLines(path, chunk?.cursor)
    // The file was replaced while it was read: its lines start over.
    if (chunk.reset) entries.length = 0
    for (const line of chunk.lines) {
      const record = recordOf(line)
      if (record !== null) entries.push(record)
    }
  } while (chunk.more)
  return entries
}

function recordOf(line: string): Entry | null {
  try {
    const record: unknown = JSON.parse(line)
    return typeof record === 'object' && record !== null && 'type' in record && typeof record.type === 'string' ? (record as Entry) : null
  } catch {
    return null
  }
}

/** Writes a new transcript and tells `made` once its file is there; one that cannot be written to its end is removed again. */
async function writeEntries(path: string, entries: readonly Entry[], made: () => void): Promise<void> {
  const file = await open(path, 'wx', 0o600)
  try {
    made()
    let text = ''
    for (const entry of entries) {
      text += `${JSON.stringify(entry)}\n`
      if (text.length < WRITE_CHARS) continue
      await file.appendFile(text)
      text = ''
    }
    await file.appendFile(text)
    await file.close()
  } catch (error) {
    await file.close().catch(() => undefined)
    await rm(path, { force: true })
    throw error
  }
}

/**
 * Copies the transcript at `path`, of the Session `sessionId`, up to the message of record `messageUuid`, that message
 * included; answers the id of the new Session. Refused when the record is no message the reader offers the fork on.
 * `writing` is told the id once the copy's file is made: a caller that stops this half way removes that file.
 */
export async function copyTranscript(path: string, sessionId: string, messageUuid: string, writing: (forkId: string) => void): Promise<string> {
  const entries = await readEntries(path)
  // The rule of the transcript the person sees: the windows offer «Fork from here» on these messages alone.
  const record = entries.find((entry) => entry.uuid === messageUuid)
  const offered = forkableEvents(parseTranscriptRecord(record)).some((event) => 'recordUuid' in event && event.recordUuid === messageUuid)
  if (!offered) throw new Error(FORK_REFUSALS.message)
  const { forkSession } = await import('@anthropic-ai/claude-agent-sdk')
  const fork = await forkSession(sessionId, {
    upToMessageId: messageUuid,
    sessionStore: {
      load: (key) => Promise.resolve(key.sessionId === sessionId ? entries : null),
      append: async (key, copied) => {
        const file = forkFile(path, sessionId, key.sessionId)
        if (file === null) throw new Error(`the Agent SDK would write the fork as ${key.sessionId}`)
        await writeEntries(file, copied, () => writing(key.sessionId))
      },
    },
  })
  return fork.sessionId
}
