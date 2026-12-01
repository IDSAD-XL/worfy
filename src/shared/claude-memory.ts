// Claude memory (worfy-memory): the auto memory files Claude Code keeps per git repository and machine. What both
// sides need: the types of an entry and the limits of the index (main reads them, src/main/claude-home/memory.ts),
// and what the Claude memory section shows of them — the warning about the index and the search
// (src/renderer/claude-memory/ClaudeMemoryPanel.tsx). Free of node and of zod: the renderer imports it.

export const MEMORY_TYPES = ['user', 'feedback', 'project', 'reference'] as const
export type MemoryType = (typeof MEMORY_TYPES)[number]

/** Claude Code loads the index MEMORY.md up to 200 lines and 25 000 characters after trim; past either, it cuts. */
export const INDEX_LINE_LIMIT = 200
export const INDEX_CHAR_LIMIT = 25_000

/** The share of a limit from which the section warns that the index is close to it. */
export const INDEX_NEAR_SHARE = 0.8

export interface IndexMeasure {
  lines: number
  /** UTF-16 characters after trim, as Claude Code measures the index: not UTF-8 bytes. */
  chars: number
  overLines: boolean
  overChars: boolean
}

/**
 * What the section says about the size of an index: `over` once Claude Code cuts it, `near` from 80 % of either
 * limit, else null. Characters, not bytes: a Cyrillic index is not near the limit at half its byte count.
 */
export function indexWarning(index: IndexMeasure): 'over' | 'near' | null {
  if (index.overLines || index.overChars) return 'over'
  if (index.lines >= INDEX_LINE_LIMIT * INDEX_NEAR_SHARE || index.chars >= INDEX_CHAR_LIMIT * INDEX_NEAR_SHARE) return 'near'
  return null
}

/** The fields of an entry the search reads. */
export interface SearchableEntry {
  file: string
  name: string | null
  description: string | null
  text: string
}

/** Whether an entry has `query` in its name, its description, its text or its file name; case does not count. */
export function entryMatches(entry: SearchableEntry, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase()
  if (needle === '') return true
  return [entry.name, entry.description, entry.text, entry.file].some((field) => field !== null && field.toLocaleLowerCase().includes(needle))
}
