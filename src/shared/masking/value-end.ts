// Where the value of a secret ends in a command line (worfy-polish ticket 618). The patterns of the detectors read a value up to a
// space or a quote, and what runs right behind it with no space between went into its placeholder: `rm` of
// `DB_PASSWORD=x1y2;rm -rf .`. A person who is asked to allow a command must see each word that runs.
//
// One rule for every detector, partsOf: what a shell reads as the next command, a redirection or a command substitution is no
// part of a value. A `;`, `&` or `|` in single quotes or behind a backslash is one of the password.
//
// People also paste passwords with such marks and no quotes, from an `.env` file or a chat. So what stands behind a mark
// counts as a command only when it reads as the name of one (isCommand): `;rm`, `&&./x1`, `|sh`, not `;7Wz2`.
// In doubt the value goes on.
//
// No DOM, no Node API: the phone app runs this module too.
import { FILE_NAME, MIN_LETTERS } from './words'

export interface Span {
  start: number
  end: number
}

/** How far behind a value, and into a substitution, is read. The bound keeps the time linear on a line of many values. */
const LOOK = 500
/** Whether a value may have an end inside it: most have none of these marks. */
const HAS_MARK = /[;&|<>()`]/

// ---- whether a word is the name of a command ----

/** A word with its quotes and escapes: `"rm"`, `r\m`. */
const WORD = /(?:\\[^\n]|'[^'\n]{0,200}'|"[^"\n]{0,200}"|[^\s;&|<>()`'"\\]){1,300}/y
/** `rm`, `python3`, `md5sum`, `k9s`, `mkfs.ext4`, `python3.11`: small letters, two or more, and digits in one place. */
const SMALL_NAME = /^(?!.\d+$)[a-z][a-z_.+-]*(?:\d{1,4}[a-z_.+-]*|\d{1,4}(?:\.\d{1,4}){1,3})?$/
/** More letters together than a name of a command has: `correcthorsebattery` (MIN_LETTERS). */
const LONG_WORD = new RegExp(`[A-Za-z]{${MIN_LETTERS}}`)
/** `Remove-Item`, `SetFile`, `DEL`: words that start with a capital, or are of capitals. Other letters, `KqWz` or `Kq`, may be a piece of a password. */
const LETTERS_NAME = /^(?:[A-Z]?[a-z]{2,}|[A-Z]{3,})(?:[A-Z][a-z]{2,}|[_-](?:[A-Z]?[a-z]{2,}|[A-Z]{3,}))*$/
/** Names of commands that start with a digit. */
const DIGIT_NAME = /^(?:7z[arz]?|2to3)$/
const PROGRAM_FILE = /^[\w.+-]+\.(?:exe|bat|cmd|com|ps1|vbs)$/i
/** What stands behind the name of a command and is none of it: a bracket, the end of a sentence or a string of JSON. */
const BEHIND_NAME = /[}\],.:!?]{1,8}$/
/** An option, a path from the root or a reference right behind a word: it is the word of a command, whatever it looks like. Not `./run`, which may be the command itself. */
const ARGUMENT = /[ \t]{1,64}(?:--?[A-Za-z0-9]|~?\/[\w.]|\$[\w({])/y
const SPACES = /[ \t]{1,64}/y
/** An entity of HTML: `&amp;` is a mark of the password in a page. */
const ENTITY = /&(?:amp|lt|gt|quot|apos|nbsp|#\d{1,6}|#x[0-9a-fA-F]{1,6});/y

function matchesAt(text: string, pattern: RegExp, at: number): boolean {
  pattern.lastIndex = at
  return pattern.test(text)
}

const isName = (name: string): boolean =>
  ((SMALL_NAME.test(name) || LETTERS_NAME.test(name)) && !LONG_WORD.test(name)) || DIGIT_NAME.test(name) || PROGRAM_FILE.test(name)

/** Whether `word`, without its quotes, names a program or a file by its path or its name, or is a variable that holds one. */
function namesCommand(word: string): boolean {
  if (/^(?:~|\.{1,2})[\\/]|^[A-Za-z]:[\\/]/.test(word)) return true
  const variable = /^(?:\$\{?(?:env:)?|%)([A-Za-z_]\w*)/.exec(word)?.[1]
  if (variable !== undefined) return isName(variable) || /^[A-Z][A-Z_]*\d{0,2}$/.test(variable)
  if (/^\$[\d@*]$/.test(word)) return true
  // `rm${IFS}-rf`: the name ends where a variable starts.
  const name = word.replace(/^([a-z]+)\$[^]*$/, '$1').replace(BEHIND_NAME, '')
  if (name.includes('/')) {
    const parts = name.split('/')
    if (parts[0] === '') return parts.length > 2 ? parts.every((part) => /^[\w.+-]*$/.test(part)) : isName(parts[1] ?? '')
    // Base64 has such marks too: digits make `d/x1y2` more likely a piece of a password, but in the name of a file.
    return parts.every((part, at) => isName(part) && (!/\d/.test(part) || (at === parts.length - 1 && FILE_NAME.test(part))))
  }
  return isName(name)
}

/** A setting before the name of a command, and how many there may be: `A=1 B=2 rm`. */
const SETTING = /^(?:[A-Z_][A-Z0-9_]*|[a-z_]+)\+?=/
const MAX_SETTINGS = 8

/** Whether what stands at `at`, behind a mark, reads as a command: its name, or any word with an argument of one. */
function isCommand(text: string, at: number): boolean {
  let start = at
  for (let settings = 0; settings < MAX_SETTINGS; settings++) {
    WORD.lastIndex = start
    const read = WORD.exec(text)?.[0]
    if (read === undefined) return false
    const end = start + read.length
    const word = read.replace(/\\(?=[^\\/\w])|["']/g, '').replace(/^[!{]+(?=\w)/, '')
    if (!SETTING.test(word)) {
      // `[ -f x ]`, `. ./x`, `{ rm`
      if (/^[[.:{!]$/.test(word)) return matchesAt(text, SPACES, end)
      if (word.includes('@')) return false
      // `;NAME=Alice Smith` is a list of settings.
      if (settings > 0 && /^[A-Z]/.test(word)) return false
      return namesCommand(word) || namesCommand(word.replaceAll('\\', '')) || matchesAt(text, ARGUMENT, end)
    }
    if (!matchesAt(text, SPACES, end)) return false
    start = SPACES.lastIndex
  }
  return true
}

/** What the mark at `at` (`;`, `&&`, `>`) ends: the value and all behind it, only what stands right before it, or nothing. */
type Ends = 'all' | 'here' | 'nothing'

/**
 * Whether a command or the name of a file stands behind the mark at `at`. With a space between, the mark alone is cut off:
 * `x1&7Wz2& is the one` is as likely a sentence.
 */
function endsAt(text: string, at: number): Ends {
  let start = at
  while (start - at < 8 && ';&|<>('.includes(text[start] ?? ' ')) start++
  if (/[<>]&?$/.test(text.slice(at, start))) {
    WORD.lastIndex = start
    const target = WORD.exec(text)?.[0] ?? ''
    // `>&2`, `>&-`, `>x1.log`
    if (/&$/.test(text.slice(at, start)) ? /^(?:\d|-)$/.test(target) : FILE_NAME.test(target)) return 'all'
    // Nothing runs there, so a short word is left to the value: `>uk`.
    if (/^\w{1,2}$/.test(target)) return 'nothing'
  }
  if (matchesAt(text, SPACES, start)) return isCommand(text, SPACES.lastIndex) ? 'here' : 'nothing'
  return isCommand(text, start) ? 'all' : 'nothing'
}

// ---- the words of a shell ----

/** Where the quoted text that opens at `at` ends, past its closing quote; null when none closes it before `limit`. */
function quotedEnd(text: string, at: number, limit: number, depth: number): number | null {
  const quote = text[at] ?? ''
  if (depth === 0 && !text.slice(at + 1, limit).includes(quote)) return null
  for (let i = at + 1; i < limit; i++) {
    const char = text[i]
    if (char === '\n') return null
    if (char === quote) return i + 1
    if (quote === "'") continue
    if (char === '\\') i++
    else if (char === '$' && text[i + 1] === '(') {
      const end = bracketEnd(text, i + 1, limit, depth + 1)
      if (end === null) return null
      i = end - 1
    }
  }
  return null
}

const DEEPEST = 20

/** Where the bracket that opens at `at` is closed, past it; null when it is not on its line, before `limit`. */
function bracketEnd(text: string, at: number, limit: number, depth: number): number | null {
  if (depth > DEEPEST || (depth === 0 && !text.slice(at, limit).includes(')'))) return null
  let open = 0
  for (let i = at; i < limit; i++) {
    const char = text[i]
    if (char === '\n') return null
    if (char === '\\') i++
    else if (char === '(') open++
    else if (char === ')') {
      if (--open === 0) return i + 1
    } else if (char === '"' || char === "'") {
      const end = quotedEnd(text, i, limit, depth + 1)
      if (end === null) return null
      i = end - 1
    }
  }
  return null
}

/** Whether a command stands in `text.slice(start, end)`, what a substitution runs. */
function runsInside(text: string, start: number, end: number): boolean {
  if (/^\s/.test(text.slice(start, start + 1)) || isCommand(text, start)) return true
  for (let at = start; at < end; at++) if (';&|<(`'.includes(text[at] ?? ' ') && endsAt(text, at) !== 'nothing') return true
  return false
}

/** `set NAME=` of cmd before a value: a backslash is a character of the value there. */
const SET_OF_CMD = /(?:^|[\s&|(])set[ \t]{1,16}(?:\/[ap][ \t]{1,16})?"?[A-Za-z_]\w{0,100}=$/i
/** An opening bracket before a value on its line, or a branch of `case`: a `)` behind the value closes it. */
const OPEN_BEFORE = /(?:\(|\sin\s)[^\n]*$/

/** What the quote before a value makes of it: `"` lets a substitution run, `'` lets nothing. */
export type Quote = '' | '"' | "'"

/**
 * The value that a pattern read from `start` to `end`, bare or behind `quote`, without what runs in it: its parts, in the order
 * of the text. There is one, as it was, for a value with no command in it. A word goes on behind a substitution, so the parts
 * may reach past `end`: `7Wz2` of `x1y2$(rm -rf .)7Wz2`.
 */
export function partsOf(text: string, start: number, end: number, quote: Quote): Span[] {
  if (quote === "'" || !HAS_MARK.test(text.slice(start, end))) return [{ start, end }]
  const limit = Math.min(text.length, end + LOOK)
  const before = text.slice(Math.max(0, start - 200), start)
  const hasBackslash = !SET_OF_CMD.test(before)
  let isInBracket: boolean | undefined
  const parts: Span[] = []
  /** Where the part that is read starts, and the first mark in it that may end the value. */
  let from = start
  let mark: number | null = null
  /** How far the value is read: past `end` when a substitution in it goes on there. */
  let last = end
  let inQuotes = quote === '"'
  // What is not closed once is not looked for again: each look costs a pass over LOOK characters.
  let [quotesClose, bracketsClose] = [true, true]
  const upTo = (at: number): Span[] => [...parts, { start: from, end: at }].filter((part) => part.end > part.start)
  /** Leaves out the substitution from `at` to `to`. */
  const leaveOut = (at: number, to: number): void => {
    parts.push({ start: from, end: at })
    from = to
    mark = null
    last = Math.max(last, to)
  }

  let i = start
  for (; i < limit; i++) {
    const char = text[i] ?? ''
    if (i >= end && (last === end || char === '\n' || (quote === '"' && inQuotes ? char === '"' : !inQuotes && /[\s,;&|)}\]`]/.test(char)))) break
    const near = Math.min(limit, i + LOOK)
    if (char === '\\') {
      if (hasBackslash) i++
    } else if (char === '"' && quote === '') {
      if (inQuotes) inQuotes = false
      else if (quotesClose) quotesClose = inQuotes = quotedEnd(text, i, near, 0) !== null
    } else if (text[i + 1] === '(' && (char === '$' || (!inQuotes && '<>='.includes(char)))) {
      const closed = bracketsClose ? bracketEnd(text, i + 1, near, 0) : null
      bracketsClose = closed !== null
      if (closed === null) {
        if (/\s/.test(text[i + 2] ?? '') || isCommand(text, i + 2)) return upTo(i)
        i++
      } else {
        if (runsInside(text, i + 2, closed - 1)) leaveOut(i, closed)
        i = closed - 1
      }
    } else if (char === '`') {
      const closed = text.slice(i + 1, near).search(/[`\n]/) + i + 1
      if (text[closed] !== '`' || closed === i) continue
      // The backtick behind the quote that closes the value ends inline code; a command with a quoted argument has a space.
      if (inQuotes && /^[^\s"]*"/.test(text.slice(i + 1, closed))) continue
      // A space behind the backtick is as likely of a text between two pieces of inline code.
      const inside = matchesAt(text, SPACES, i + 1) ? SPACES.lastIndex : i + 1
      if (runsInside(text, inside, closed)) leaveOut(i, closed + 1)
      i = closed
    } else if (inQuotes) continue
    else if (char === "'") {
      const closed = quotesClose ? quotedEnd(text, i, near, 0) : null
      quotesClose = closed !== null
      if (closed !== null) i = closed - 1
    } else if (char === '&' && matchesAt(text, ENTITY, i)) i = ENTITY.lastIndex - 1
    else if (';&|<>'.includes(char)) {
      mark ??= i
      const ends = endsAt(text, i)
      if (ends !== 'nothing') return upTo(ends === 'all' ? mark : i)
    } else if (char === '(') {
      // PowerShell runs a bracket behind a word: `x1y2(rm -rf .)`. In a password it is as good as any other mark.
      WORD.lastIndex = i + 1
      if (WORD.test(text) && matchesAt(text, ARGUMENT, WORD.lastIndex)) return upTo(i)
    } else if (char === ')' && isCommand(text, i + 1) && (isInBracket ??= OPEN_BEFORE.test(before))) return upTo(i)
  }
  if (parts.length === 0) return [{ start, end }]
  return upTo(last === end ? end : Math.min(i, text.length))
}

// ---- the quote before a value ----

/** What may stand between a quote and a value it quotes: a user of curl, a header with its scheme, or the start of a URL. */
const QUOTE_BEFORE = /(["'])(?:[^\s:'"]{0,128}:[ \t]{0,8}(?:[A-Za-z-]{1,32}[ \t]{1,8})?|[A-Za-z][A-Za-z0-9+.-]{0,30}:\/\/[^\s'"/]{0,128}:)?$/
/** A string behind the name of a field of JSON or YAML, whose quotes have no backslash: no shell reads it. */
const STRING_OF_DATA = /(?:(?:^|[^\\])["']:[ \t]{0,64}|:[ \t]{1,64})["']$/

/**
 * A name with a colon and a space before a value without quotes, maybe with tags of YAML between: `password: `, `"token": !!str `.
 * Where it stands in a command line, `echo password: x1y2;rm`, the detectors of such pairs end the value at the mark themselves.
 */
const PAIR_BEFORE = /[\w"'`*.-][ \t]{0,8}:[ \t]{1,64}(?:[!&*]\S{0,64}[ \t]{1,64}){0,2}$/

/** The quote the value at `start` stands in; `'`, in which nothing runs, for a value of JSON or YAML. */
function quoteBefore(text: string, start: number): Quote {
  const before = text.slice(Math.max(0, start - 200), start)
  if (STRING_OF_DATA.test(before)) return "'"
  const quote = QUOTE_BEFORE.exec(before)?.[1] as Quote | undefined
  return quote ?? (PAIR_BEFORE.test(before) ? "'" : '')
}

/** The parts of the value from `start` to `end` (partsOf), in the quote it stands in. */
export const valueParts = (text: string, start: number, end: number): Span[] =>
  HAS_MARK.test(text.slice(start, end)) ? partsOf(text, start, end, quoteBefore(text, start)) : [{ start, end }]

/** Where the first command in the value from `start` to `end` begins; `end` when none runs there. */
export const commandAfter = (text: string, start: number, end: number): number => valueParts(text, start, end)[0]?.end ?? start
