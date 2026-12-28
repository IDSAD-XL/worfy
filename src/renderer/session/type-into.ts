/** The longest text put in as typed: the browser lays out a typed text line by line, so a long one would hold the window. */
const TYPED_LIMIT = 20_000

/**
 * Puts `text` in place of `start`–`end` of the field the way the person's typing does, so ⌘Z takes it out again; the
 * field's own `input` event then says what is in it (worfy-polish ticket 524). `shows`: the text the field must show, or the
 * places are not its own. False, and nothing changed, when the field cannot be typed into: it is not focused, or it is off.
 *
 * shortcut: a text over TYPED_LIMIT and one from the review sheet (MaskingSheet.tsx, which has the focus) go in as a set
 * value, which ⌘Z does not take out, redo when a person misses it there.
 */
export function typeInto(field: HTMLTextAreaElement | null, shows: string, start: number, end: number, text: string): boolean {
  if (field === null || document.activeElement !== field || field.disabled || field.readOnly) return false
  if (field.value !== shows || text.length > TYPED_LIMIT || typeof document.execCommand !== 'function') return false
  if (text === '' && start === end) return true
  const [from, to] = [field.selectionStart, field.selectionEnd]
  field.setSelectionRange(start, end)
  // The one way to put a text into a field and keep its undo history: no other API of the browser does.
  if (document.execCommand(text === '' ? 'delete' : 'insertText', false, text)) return true
  field.setSelectionRange(from, to)
  return false
}
