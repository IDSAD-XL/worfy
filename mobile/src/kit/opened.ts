// What a person opened on a page whose list draws one row into the place of another: it stays open while its row is out of sight, and
// does not open the row that comes into its place. A code block (markdown/markdown.tsx) finds itself here by the key of its row.
import { createContext } from 'react'

export interface OpenedThings {
  all: ReadonlySet<string>
  onOpen: (key: string) => void
}
/** Null: a page without such a list. Then each thing keeps this by itself. */
export const Opened = createContext<OpenedThings | null>(null)
