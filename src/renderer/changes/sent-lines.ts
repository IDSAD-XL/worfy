import { useSyncExternalStore } from 'react'
import { z } from 'zod'
import { ticketKey } from './ticket-key'

// The comments on lines that went to a Session (worfy-changes-view ticket 05): they stay dim on their lines in the
// Changes Node (the spec's walk through the screen, step 8). The Session's own store keeps no sent comment on code
// (quote-store.ts: its block in the bubble is read from the message), so the Node keeps its own short list, per Ticket.
//
// - Kept like the comments not sent yet: in this window's localStorage, which lives in worfy's data folder (ADR-0005),
//   so they stay dim after a restart; nothing is written into the repository.
// - SENT_LINES_KEPT per Ticket, the newest; an entry that does not read as one reads as none.
// - With the commit and the text of its lines (worfy-polish ticket 384), so that it is looked for after a Refresh by the
//   rules of a comment not sent yet (line-comments.tsx, onFileRead). The text is bounded (sentCode): a Ticket keeps up to
//   SENT_LINES_KEPT of them. An entry of a build before has neither; it reads, and is drawn by its line's number.

const PREFIX = 'worfy.changes-sent:'

/** The sent comments kept per Ticket. */
export const SENT_LINES_KEPT = 200

/** What is kept of the text of a sent comment's lines: so many of its last lines, and so many characters of each. */
export const SENT_CODE_LINES = 20
export const SENT_LINE_CHARS = 200

/** A line of code as a sent comment keeps it. */
export const sentCodeLine = (line: string): string => line.slice(0, SENT_LINE_CHARS)

/** The text of a comment's lines as a sent one keeps it: the last ones, since the comment stands under the last of them. */
export const sentCode = (code: string): string => code.split(/\r?\n/u).slice(-SENT_CODE_LINES).map(sentCodeLine).join('\n')

const sentSchema = z.object({
  id: z.string(),
  repository: z.string(),
  path: z.string().min(1),
  side: z.enum(['old', 'new']),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  /** The text of its lines (sentCode); absent, as the commit, in an entry of a build before ticket 384. */
  code: z.string().optional(),
  /** The commit the lines were read at; null for the work tree. */
  commit: z.string().nullable().optional(),
  /** The last search after a Refresh showed the lines' place without them. */
  lost: z.boolean().optional(),
  text: z.string(),
  images: z.number().int().nonnegative(),
  /** Whom it went to, as the list «To» named the Session. */
  to: z.string(),
  at: z.number(),
})
export type SentLine = z.infer<typeof sentSchema>

const entrySchema = z.array(z.unknown())

/** The key of a Ticket's sent comments, on the window's Machine. */
export const sentLinesKey = ticketKey

const EMPTY: readonly SentLine[] = []
const memory = new Map<string, readonly SentLine[]>()
const listeners = new Set<() => void>()

function read(key: string): readonly SentLine[] {
  const kept = memory.get(key)
  if (kept !== undefined) return kept
  let found: readonly SentLine[] = EMPTY
  try {
    const parsed = entrySchema.safeParse(JSON.parse(globalThis.localStorage.getItem(PREFIX + key) ?? 'null'))
    if (parsed.success) found = parsed.data.flatMap((each) => {
      const one = sentSchema.safeParse(each)
      return one.success ? [one.data] : []
    })
  } catch {
    // Not JSON, or no storage: none sent.
  }
  memory.set(key, found)
  return found
}

/** The Ticket's sent comments, oldest first. */
export function readSentLines(key: string): readonly SentLine[] {
  return read(key)
}

/** Adds comments that went; the oldest past SENT_LINES_KEPT go. */
export function addSentLines(key: string, sent: readonly SentLine[]): void {
  if (sent.length === 0) return
  const ids = new Set(sent.map((each) => each.id))
  keep(key, [...read(key).filter((each) => !ids.has(each.id)), ...sent].slice(-SENT_LINES_KEPT))
}

/** Changes the Ticket's sent comments in their order; `change` answers the same object for one that stays as it is. */
export function changeSentLines(key: string, change: (sent: SentLine) => SentLine): void {
  const was = read(key)
  const next = was.map(change)
  if (next.some((each, index) => each !== was[index])) keep(key, next)
}

function keep(key: string, next: readonly SentLine[]): void {
  memory.set(key, next)
  try {
    globalThis.localStorage.setItem(PREFIX + key, JSON.stringify(next))
  } catch (error) {
    // Kept in this window while it is open; the comments themselves went.
    console.error('[changes] could not keep the sent comments of a Ticket', error)
  }
  for (const listener of [...listeners]) listener()
}

/** Forgets what memory holds, so the next read is from the storage: for tests, as a restart. */
export function forgetSentLinesInMemory(): void {
  memory.clear()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The Ticket's sent comments, kept up to date. */
export function useSentLines(key: string): readonly SentLine[] {
  return useSyncExternalStore(subscribe, () => read(key), () => EMPTY)
}
