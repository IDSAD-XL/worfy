// The unsaved edits of Claude memory entries in this window (worfy-memory ticket 05). They live outside the panel, so a
// re-read of the list, a search, another section of Settings or a closed Settings window does not lose the text: only
// Save and Cancel drop it. Kept in memory only, not across a restart of worfy.
import { create } from 'zustand'

/** A file as the section has shown it. */
export interface Stamp {
  mtimeMs: number
  size: number
}

export interface MemoryDraft {
  /** The repository's checkout and the file name: what the draft is of. */
  root: string
  file: string
  text: string
  /** The file as it was when the edit began. */
  base: Stamp
  /** The stamp a save was refused for, as «changed»; null before one. */
  refused: Stamp | null
}

export const sameStamp = (a: Stamp | null, b: Stamp): boolean => a !== null && a.mtimeMs === b.mtimeMs && a.size === b.size

export const draftKey = (projectId: string, root: string, file: string): string => JSON.stringify([projectId, root, file])

/** `writes` grows with each save and delete of this window: a panel shown meanwhile reads the memory again. */
export const useMemoryDrafts = create<{ drafts: Readonly<Record<string, MemoryDraft>>; writes: number }>(() => ({ drafts: {}, writes: 0 }))

export const memoryWritten = (): void => useMemoryDrafts.setState(({ writes }) => ({ writes: writes + 1 }))

/** Sets the draft under `key`; null drops it. */
export function setMemoryDraft(key: string, draft: MemoryDraft | null): void {
  useMemoryDrafts.setState(({ drafts }) => {
    const next = { ...drafts }
    if (draft === null) delete next[key]
    else next[key] = draft
    return { drafts: next }
  })
}

/** What a save that sent `sent` does to the draft, when the draft still is that text: a newer one is left alone. */
export function settleMemoryDraft(key: string, sent: string, settled: (draft: MemoryDraft) => MemoryDraft | null): void {
  const draft = useMemoryDrafts.getState().drafts[key]
  if (draft?.text === sent) setMemoryDraft(key, settled(draft))
}
