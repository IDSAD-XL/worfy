// The command line of a custom server that worfy starts itself (worfy-polish ticket 612): the words of the field Arguments, and
// a whole line pasted as the command. No shell runs the line, so `;`, `&`, `$` and `*` are letters like any other; only
// quotes and `\` are read, as a shell reads them. A quote without its pair is a letter too, and in a path of Windows, which
// begins with a drive or `\\`, so is every `\`. Nothing here looks at the disk.

interface Word {
  /** As it stands in the line. */
  written: string
  /** As the program gets it. */
  text: string
  /** Where it ends in the line. */
  end: number
}

const WINDOWS_PATH = /^["']?(?:[A-Za-z]:\\|\\\\)/u
/** The parts of a word: a text in quotes, an escaped letter, a plain one. */
const PART = /"(?<double>(?:[^"\\]|\\[\s\S])*)"|'(?<single>[^']*)'|\\(?<escaped>["'\s])|(?<plain>\S)/uy
const PART_OF_WINDOWS = /"(?<single>[^"]*)"|'(?<escaped>[^']*)'|(?<plain>\S)/uy

function wordsOf(line: string): Word[] {
  const words: Word[] = []
  let at = 0
  for (;;) {
    at += /^\s*/u.exec(line.slice(at))![0].length
    if (at === line.length) return words
    const start = at
    const part = WINDOWS_PATH.test(line.slice(at)) ? PART_OF_WINDOWS : PART
    let text = ''
    for (;;) {
      part.lastIndex = at
      const found = part.exec(line)
      if (found === null) break
      const { double, single, escaped, plain } = found.groups!
      text += double?.replace(/\\(["\\])/gu, '$1') ?? single ?? escaped ?? plain ?? ''
      at += found[0].length
    }
    words.push({ written: line.slice(start, at), text, end: at })
  }
}

/** The words of `line`, as the field Arguments gives them to the program. */
export const commandWords = (line: string): string[] => wordsOf(line).map(({ text }) => text)

/**
 * The program and what stands after it, as it was typed, when `command` is a whole line; null when it is not, or when that is
 * not sure. A path without quotes stays whole: a folder may have a space in its name, and only the disk knows where the
 * path ends. So does a line that begins with a variable (`LEVEL=info npx …`), which only a shell reads.
 */
export function splitCommand(command: string): { command: string; args: string } | null {
  const [program, next] = wordsOf(command)
  if (program === undefined || next === undefined) return null
  const { written, text, end } = program
  // Quotes around it, or a space in it that is escaped, say where the path ends.
  const ends = /^["']|\\\s/u.test(written)
  if (/^\w+=/u.test(text) || (!ends && /[\\/]/u.test(text))) return null
  return { command: text, args: command.slice(end).trim() }
}
