// The last item of an acceptance Ticket: the owner accepts the Epic as a whole (worfy-guided-acceptance tickets 03, 08).
// It is not a check of its own: it may be closed only after every other check of the Epic, and never while one of them
// stays with the owner. Pure: no Node, no DOM.

/** The text of an item without the manual mark it starts with. */
export const withoutMark = (text: string): string => text.replace(/^\([^)]*\)\s*/u, '')

// shortcut: accepts the old Russian token of the Tickets of this repository, remove once their documents are English
const EPIC_LINE = /^(?:владелец принял|(?:the )?owner (?:has )?accept(?:s|ed)(?: the)?) epic(?![\p{L}\p{N}])/iu

/** Whether an item is the line that the owner accepted the Epic. */
export const isEpicLine = (text: string): boolean => EPIC_LINE.test(withoutMark(text))
