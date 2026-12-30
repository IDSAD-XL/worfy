// The command line of a custom server that worfy starts itself (worfy-polish ticket 612): the words of the field Arguments, and
// a whole line pasted as the command. No shell runs the line, so `;`, `&`, `$` and `*` are letters like any other; only
// quotes and `\` are read. Nothing here looks at the disk.
//
// - A quote opens a quoted part at the beginning of a word or right after `=` or `:`, when it has its pair. Any other is a
//   letter, and makes letters of the quotes after it in the word: `O'Brien` and `{"a":"b"}` stay as they are.
// - `\` before a quote or a space makes a letter of it. Before a line break, and as a word of its own, it goes: a README breaks a
//   long command so, and an input field makes a space of each line break in what is pasted.
// - In a path of Windows, which begins where a quoted part may, with a drive or `\\`, every `\` is a letter.

interface Word {
  /** As the program gets it. */
  text: string
  /** Where it stands in the line. */
  start: number
  end: number
  /** It begins with a quote that has no pair, as while the person types the rest. */
  unclosed: boolean
  /** Quotes around its beginning, or an escaped space in it, say where a path ends. */
  ends: boolean
}

/** What stands between words. */
const GAP = /(?:\s|\\(?=\s|$))*/uy
const WINDOWS_PATH = /[A-Za-z]:\\|\\\\/uy
const QUOTED = /"(?<double>(?:[^"\\]|\\[\s\S])*)"|'(?<single>[^']*)'/uy
const QUOTED_OF_WINDOWS = /"(?<double>[^"]*)"|'(?<single>[^']*)'/uy
const ESCAPED = /\\(?:\r?\n|(?<letter>["'\s]))/uy

/** What `pattern`, a sticky one, finds in `line` at `at`. */
function found(pattern: RegExp, line: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at
  return pattern.exec(line)
}

function wordsOf(line: string): Word[] {
  const words: Word[] = []
  let at = 0
  for (;;) {
    at += found(GAP, line, at)![0].length
    if (at === line.length) return words
    const word: Word = { text: '', start: at, end: at, unclosed: false, ends: false }
    // Whether a quoted part may begin here, whether a quote was a letter already, and whether this is a path of Windows.
    let opens = true
    let letters = false
    let windows = false
    while (at < line.length && !/\s/u.test(line[at]!)) {
      const quote = line[at] === '"' || line[at] === "'"
      if (opens) windows ||= found(WINDOWS_PATH, line, quote ? at + 1 : at) !== null
      const quoted = quote && opens && !letters ? found(windows ? QUOTED_OF_WINDOWS : QUOTED, line, at) : null
      opens = false
      if (quoted !== null) {
        const { double, single } = quoted.groups!
        word.text += single ?? (windows ? double! : double!.replace(/\\(?:(["\\])|\r?\n)/gu, '$1'))
        word.ends ||= at === word.start
        at += quoted[0].length
        continue
      }
      const escaped = windows ? null : found(ESCAPED, line, at)
      const letter = escaped?.groups!.letter ?? ''
      if (escaped !== null && !(letters && /["']/u.test(letter))) {
        word.text += letter
        word.ends ||= /\s/u.test(letter)
        at += escaped[0].length
        continue
      }
      if (quote) {
        letters = true
        word.unclosed ||= at === word.start
      }
      opens = line[at] === '=' || line[at] === ':'
      word.text += line[at]!
      at += 1
    }
    word.end = at
    words.push(word)
  }
}

/** The words of `line`, as the field Arguments gives them to the program. */
export const commandWords = (line: string): string[] => wordsOf(line).map(({ text }) => text)

/**
 * The program and what stands after it, as it was typed, when `command` is a whole line; null when it is not, or when that is
 * not sure. A path without quotes stays whole: a folder may have a space in its name, and only the disk knows where the
 * path ends. So does one whose quote is not closed, and a line that begins with a variable (`LEVEL=info npx …`), which only
 * a shell reads.
 */
export function splitCommand(command: string): { command: string; args: string } | null {
  const [program, ...rest] = wordsOf(command)
  if (program === undefined || rest.length === 0) return null
  const { text, unclosed, ends } = program
  if (unclosed || /^\w+=/u.test(text) || (!ends && /[\\/]/u.test(text))) return null
  return { command: text, args: command.slice(rest[0]!.start, rest.at(-1)!.end) }
}
