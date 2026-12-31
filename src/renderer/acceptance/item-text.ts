// The text of a check as the Acceptance view shows it. What is sent to main is always the item's own text.
import { withoutMark } from '../../shared/acceptance/epic-line'
import { markdownText } from '../../shared/markdown/visible-text'
import type { EvidenceItem } from '../../shared/workflow/types'

/** Under the words of a decision in a Full mode Project: the `owner-check` line carries them into the repository. */
export const WORDS_GO_PUBLIC = 'Your words go into the repository with the owner-check line'

/** What an answer given in the check window may have with it. */
export const PICTURE = 'a picture of the check window'

/** The item's text without the manual mark it starts with: the pane says "manual" itself. */
export function shownText(item: Pick<EvidenceItem, 'text' | 'manual'>): string {
  return item.manual ? withoutMark(item.text) : item.text
}

/** The item as plain text, without the manual mark and the markdown markers. */
export function plainText(item: Pick<EvidenceItem, 'text' | 'manual'>): string {
  return markdownText(shownText(item)).replace(/\s+/g, ' ').trim()
}
