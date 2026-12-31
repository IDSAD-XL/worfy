// Retry of a place that could not read the Sessions of a Project (worfy-polish ticket 622): the section Sessions and the
// History popover. The store keeps the refusal until the next answer, so the press alone would change nothing on the
// screen: from the press to that answer the place counts as not read. Every answer is a new one, a second refusal too.
import { useState } from 'react'
import { refreshClaudeHome, type ClaudeHomeEntry } from './useClaudeHome'

interface Retry {
  /** Why the last read failed, until a live list comes. */
  error: string | undefined
  /** Why the history was not read, whatever live list came since. */
  historyError: string | undefined
  /** Reads both again. */
  retry: () => void
}

/** The refusals to show for `entry`, the Sessions of the Project at `root`, and their Retry. */
export function useRetry(root: string, entry: ClaudeHomeEntry): Retry {
  const answer = entry.historyAnswer
  const [asked, setAsked] = useState<ClaudeHomeEntry['historyAnswer']>()
  const again = answer !== undefined && asked === answer
  return {
    error: again ? undefined : entry.error,
    historyError: again ? undefined : (answer?.refused ?? undefined),
    retry: () => {
      setAsked(answer)
      refreshClaudeHome(root)
    },
  }
}
