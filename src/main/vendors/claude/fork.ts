// «Fork from here» of the Claude driver (worfy-polish ticket 180): a copy of a Claude Code transcript up to one of its
// messages, made by the Agent SDK's forkSession, which runs in this process and starts no Claude Code. The SDK gives
// every record a new uuid, ends the copy at the message, takes care of compactions and leaves a Subagent's records out.
//
// The SDK reads and writes through a store of worfy's own instead of by itself: it would look in CLAUDE_CONFIG_DIR of
// this process rather than in worfy's Claude home (src/main/storage/paths.ts). The store reads the source line by line
// and writes one file, the new Session's, next to it: a name that is not taken, readable by the user alone. Nothing
// writes the source (two processes must not write one transcript), so it may be a Session that runs now.
import { createReadStream } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { FORK_REFUSALS } from '../../../shared/ipc/sessions'
import { forkableEvents, parseTranscriptRecord } from '../../../shared/transcript/parse'

/** A record of a transcript as the SDK hands it over: worfy reads nothing of it but the message to fork from. */
type Entry = { type: string; uuid?: string }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** How much of the new transcript one write takes, in characters: main stays free between two. */
const WRITE_CHARS = 256 * 1024

/** The records of the transcript at `path`; a line that is no record — the one Claude Code is writing now — is left out. */
async function readEntries(path: string): Promise<Entry[]> {
  const entries: Entry[] = []
  for await (const line of createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity })) {
    try {
      const record: unknown = JSON.parse(line)
      if (typeof record === 'object' && record !== null && 'type' in record && typeof record.type === 'string') entries.push(record as Entry)
    } catch {
      continue
    }
  }
  return entries
}

/** Writes a new transcript; one that cannot be written to its end is removed again. */
async function writeEntries(path: string, entries: readonly Entry[]): Promise<void> {
  const file = await open(path, 'wx', 0o600)
  try {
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
 */
export async function forkTranscript(path: string, sessionId: string, messageUuid: string): Promise<string> {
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
        if (!UUID.test(key.sessionId) || key.sessionId === sessionId) throw new Error(`the Agent SDK would write the fork as ${key.sessionId}`)
        await writeEntries(join(dirname(path), `${key.sessionId}.jsonl`), copied)
      },
    },
  })
  return fork.sessionId
}
