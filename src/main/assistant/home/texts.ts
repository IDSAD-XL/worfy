// How the texts of an item and of a line of the journal go to the other Machine of the pair (worfy-assistant-home; ADR-0129):
// both the snapshot of a Machine's items (src/main/ipc/assistant-home.ts) and the Assistant's screen (screen.ts) go by it.
import type { ActionJournalLine } from '../../../shared/assistant/actions'
import { ITEM_LINE_MAX, type AttentionItem } from '../../../shared/assistant/attention'
import { cutMasked, NOT_SHOWN } from '../../agent/session/masking'

/** Masks a text. */
export type Hide = (text: string) => string

/** `text`, masked already, cut to `max` with a mark of the cut. */
export const cut = (text: string, max: number): string => (text.length > max ? `${cutMasked(text, max - 1)}…` : text)

/** The line of an item, or of the journal about it: made from the whole text, for a value the cut splits is not known by its piece. */
export const lineOf = (text: string, whole: string | undefined, hide: Hide): string => (whole === undefined ? hide(text) : cut(hide(whole), ITEM_LINE_MAX))

/** The Session whose table masks the texts of an item; null: the detectors of its Project do. */
export const sessionOfItem = (item: Pick<AttentionItem, 'subject'>): string | null => (item.subject.kind === 'session' ? item.subject.id : null)

/** The Session a line of the journal is about: of its item, or of the item's id once the item is gone (attention-core.ts). */
export const sessionOfLine = (line: ActionJournalLine, item: AttentionItem | undefined): string | null => {
  if (item !== undefined) return sessionOfItem(item) ?? line.sessionId
  const [, kind, id] = line.item.split('|')
  return kind === 'session' && id !== undefined ? id : line.sessionId
}

/** The item's line as the journal has it; null: the line names none. */
export function journalItemText(itemText: string | null, item: AttentionItem | undefined, hide: Hide): string | null {
  if (itemText === null) return null
  // The line was cut for the list and what it was cut from is gone, or tells of a later event: a value split by the cut may stand at its end.
  if (itemText.length >= ITEM_LINE_MAX && itemText !== item?.text) return NOT_SHOWN
  return lineOf(itemText, itemText === item?.text ? item.whole : undefined, hide)
}
