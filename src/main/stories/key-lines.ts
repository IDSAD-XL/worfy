// The lines of a private key in a text that may show only a part of it (worfy-polish ticket 563). The rule is strict: a line hidden
// here is hidden in the whole request, and code between a BEGIN and an END in quotes, as a check of a key has it, stays readable.

/** What may stand before the text of a line: the mark of a diff, a line number, the indent, the mark of a comment, the quote of a string. */
const BEFORE = String.raw`^[ \t>+*|-]{0,64}(?:[0-9]{1,6}[\t:|][ \t]{0,64})?(?:(?:#|//)[ \t]{1,8})?`
/** What may stand after it: a line end written as text, and what code puts behind a string. A bare line has no comma: a name would. */
const LINE_END = String.raw`(?:\\{1,2}r)?(?:\\{1,2}n)?`
const AFTER = String.raw`${LINE_END}(?:["'${'`'}][ \t]{0,64}[+,.;)\]\\]{0,4}|\\)?[ \t]{0,64}\r?$`
const QUOTE = String.raw`["'${'`'}]?`

/** One piece of base64 and nothing else; the checksum of a PGP block starts with `=`. */
const PIECE = new RegExp(`${BEFORE}${QUOTE}((?=[A-Za-z0-9+/=]{4})=?[A-Za-z0-9+/]{2,}={0,2})${AFTER}`, 'u')
const BEGIN = new RegExp(`-----BEGIN [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)?-----${AFTER}`, 'u')
const END = new RegExp(`${BEFORE}${QUOTE}-----END [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)?-----`, 'u')
/** What may stand between the BEGIN and the first line of an encrypted key or a PGP block. */
const FIELD = new RegExp(`${BEFORE}${QUOTE}(?:(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset|MessageID): .{0,256})?${AFTER}`, 'u')

/** A line so long is of a key wherever it stands in one. */
const LONG_CHARS = 40
/** A shorter one has to look like base64, not like a word of the code: `else`, `keyBody`, `REDACTED`. */
const NOT_A_WORD = /[0-9+=]|[a-z][A-Z]{2}|[A-Z]{2}[a-z]/u

/**
 * The base64 of the lines of a private key in `text`: those that stand, one after the other, right below a BEGIN or right above
 * an END, which has to be the end or the start of its line. `isKey`: `text` is a key itself, and a long line counts anywhere.
 */
export function keyLinesOf(text: string, isKey = false): string[] {
  const lines = text.split('\n')
  const found = new Set<string>()
  const take = (at: number): boolean => {
    const piece = PIECE.exec(lines[at] ?? '')?.[1]
    if (piece !== undefined && (piece.length >= LONG_CHARS || NOT_A_WORD.test(piece))) found.add(piece)
    return piece !== undefined
  }
  for (const [at, line] of lines.entries()) {
    if (isKey && (PIECE.exec(line)?.[1] ?? '').length >= LONG_CHARS) take(at)
    if (BEGIN.test(line)) {
      let next = at + 1
      while (next < lines.length && FIELD.test(lines[next]!)) next += 1
      while (take(next)) next += 1
    }
    if (END.test(line)) for (let above = at - 1; take(above); ) above -= 1
  }
  return [...found]
}
