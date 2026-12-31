// Retry of a place that could not read the Sessions of a Project (worfy-polish ticket 622): the section Sessions and the
// History popover. The store keeps the refusal until the next answer, so the press alone would change nothing on the
// screen: from the press to that answer the place counts as not read. Every answer makes a new entry, a second refusal too.
import { useState } from 'react'
import { refreshClaudeHome, type ClaudeHomeEntry } from './useClaudeHome'

/** The refusal to show for `entry`, the Sessions of the Project at `root`, and the Retry that reads them again. */
export function useRetry(root: string, entry: ClaudeHomeEntry): { error: string | undefined; retry: () => void } {
  const [asked, setAsked] = useState<ClaudeHomeEntry | null>(null)
  return {
    error: asked === entry ? undefined : entry.error,
    retry: () => {
      setAsked(entry)
      refreshClaudeHome(root)
    },
  }
}
