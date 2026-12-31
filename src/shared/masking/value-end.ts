// Where the value of a secret ends in a command line (worfy-polish ticket 618). The patterns of the detectors read a value up to a
// space or a quote, and what runs right behind it with no space between went into its placeholder: `rm` of
// `DB_PASSWORD=x1y2;rm -rf .`. A person who is asked to allow a command must see each word that runs.
//
// One rule for every detector, partsOf: a command behind a mark of the shell, a redirection to a file and a command substitution are
// no part of a value. A `;`, `&` or `|` in single quotes or behind a backslash is one of the password.
//
// Masking does not know whether a shell reads the text. People paste passwords with such marks and no quotes, from an `.env` file or a
// chat, so only a sure sign ends a value (isCommand): the name of a known command, any name with an argument behind it, a path or a
// variable. In doubt, `;7Wz2`, `&rain&2024`, `;deploy`, the value goes on. The share of random passwords this opens is tested.
//
// No DOM, no Node API: the phone app runs this module too.
import { isCommandName } from './command-names'

export interface Span {
  start: number
  end: number
}

/** How far behind a value, and into a substitution, is read. The bound keeps the time linear on a line of many values. */
const LOOK = 500
/** Whether a value may have an end inside it: most have none of these marks. */
export const HAS_MARK = /[;&|<>()`]/

function matchesAt(text: string, pattern: RegExp, at: number): boolean {
  pattern.lastIndex = at
  return pattern.test(text)
}

// ---- whether a command stands behind a mark ----

/** A word with its quotes and escapes: `"rm"`, `r\m`. What ends it is a space, a mark, a closing quote or the end. */
const WORD = /(?:\\[^\n]|'[^'\n]{0,200}'|"[^"\n]{0,200}"|[^\s;&|<>()`'"\\]){1,300}/y
/** `./x1`, `~/x1`, `/usr/bin/x1`, `C:\x1`. `/x1` alone may be a piece of a password. */
const PATH = /^(?:(?:~|\.{1,2}|[A-Za-z]:)[\\/]|\/[\w.+-]{2,}\/)[\w.$*-]/
/** `$CMD`, `${cmd}`, `$env:CMD`, `%CMD%`, `$HOME/x1`. A `$` with other letters, `$kQ` or `$kqx`, may be a piece of a password. */
const VARIABLE = /^(?:\$[A-Z_]{3,}|\$\{(?:env:)?\w{2,}\}|\$env:\w{2,}|%[A-Za-z_]{2,}%)(?:[\\/][\w.$*-]|$)|^\$[a-z_]{3,}[\\/][\w.$*-]/
/** What may be the name of a command, by itself no sign of one: `Kq8x`, `bin/deploy`, `$X`. */
const ANY_NAME = /^(?:[A-Za-z_][\w.+/-]+|\$\{?\w+\}?|\$[@*])$/
/** An option, a path from the root or a reference right behind a word: it is the word of a command, whatever it looks like. */
const ARGUMENT = /[ \t]{1,64}(?:--?[A-Za-z0-9]|~?\/[\w.]|\$[\w({])/y
const SPACES = /[ \t]{1,64}/y
/** More of the line, but for a comment: `DB_PASSWORD=x1&date # old`. */
const GOES_ON = /[ \t]{1,64}[^\s#]/y
/** A setting before the name of a command, and how many there may be: `A=1 B=2 rm`. */
const SETTING = /^(?:[A-Z_][A-Z0-9_]*|[a-z_]+)\+?=/
const MAX_SETTINGS = 8

/** Whether what stands at `at`, behind a mark, is a command by a sure sign. */
function isCommand(text: string, at: number): boolean {
  let start = at
  for (let settings = 0; settings < MAX_SETTINGS; settings++) {
    WORD.lastIndex = start
    const read = WORD.exec(text)?.[0]
    if (read === undefined) return false
    const end = start + read.length
    if (!SETTING.test(read)) {
      const word = withoutQuotes(read)
      // `[ -f x ]`, `. ./x`
      if (/^(?:\[\[?|\.)$/.test(word)) return matchesAt(text, ARGUMENT, end) || (matchesAt(text, SPACES, end) && isPath(text, SPACES.lastIndex))
      if (PATH.test(word) || VARIABLE.test(word)) return true
      // `rm${IFS}-rf`, and `rm\nls` in a string of JSON. `r\m` is `rm` for a shell.
      const names = [word.replace(/\$\{?IFS\b[^]*$|(?<=\w)\\+[nrt][^]*$/, ''), word.replaceAll('\\', '')]
      const goesOn = matchesAt(text, GOES_ON, end)
      return names.some((name) => isCommandName(name, goesOn)) || (goesOn && /^\$[a-z_]{3,}$/.test(word)) || (ANY_NAME.test(word) && matchesAt(text, ARGUMENT, end))
    }
    if (!matchesAt(text, SPACES, end)) return false
    start = SPACES.lastIndex
  }
  return false
}

/** `word` of a shell without its quotes and the brackets that close behind it. */
const withoutQuotes = (word: string): string => word.replace(/\\(?=[^\\/\w])|["']/g, '').replace(/^([^{[]*\w)[}\]]{1,8}$/, '$1')

/** Whether the word at `at` is a path or a variable. */
function isPath(text: string, at: number): boolean {
  WORD.lastIndex = at
  const word = withoutQuotes(WORD.exec(text)?.[0] ?? '')
  return PATH.test(word) || VARIABLE.test(word)
}

/** A mark a command may stand behind, with others and with spaces: `;`, `&&`, `; (`, `;{ `, `|& `. */
const MARKS = /[;&|()](?:[ \t]{0,64}[;&|({!]){0,7}[ \t]{0,64}/y
const REDIRECTION = /&?[<>]{1,2}[ \t]{0,64}/y
/** `>&2`, `>&-` */
const TO_STREAM = />&(?:\d|-)(?![^\s;&|<>()`'"])/y
/** `dump.sql`, `out.txt`: a name with a kind of file behind it. `process.env` is code. */
const FILE = /^(?!process\.env$)[\w-][\w.-]*\.[a-z]{2,4}$/
/** A word with more of its line behind it. */
const WORD_WITH_MORE = /[^\s;&|<>()]{1,300}[ \t]{1,64}\S/y
/** An opening bracket before a `)` on its line, or a branch of `case`. */
const OPEN_BEFORE = /(?:\(|\sin\s)[^\n]*$/

/** Whether the value ends before the mark at `at`: a command stands behind it, or the file of a redirection. */
function endsAt(text: string, at: number): boolean {
  if (matchesAt(text, REDIRECTION, at)) {
    const target = REDIRECTION.lastIndex
    WORD.lastIndex = target
    return matchesAt(text, TO_STREAM, at) || FILE.test(withoutQuotes(WORD.exec(text)?.[0] ?? '')) || isPath(text, target)
  }
  if (!matchesAt(text, MARKS, at)) return false
  const start = MARKS.lastIndex
  if (!isCommand(text, start)) return false
  if (/[;&|]/.test(text.slice(at, start))) return true
  // Few commands stand right behind a bracket: `$(tool -p x1y2)rm x`, `x1y2(rm x)` in PowerShell. Without more of a line it may be a password.
  return matchesAt(text, WORD_WITH_MORE, start) && (text[at] === '(' || OPEN_BEFORE.test(text.slice(Math.max(0, at - LOOK), at)))
}

/**
 * Whether the mark at `at` stands in the password of a URL, before its `@host`: `postgres://bob:x1&rm&y2@db.example.com`. People write
 * one without quotes, and all of it is the password.
 */
function isInUrl(text: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - LOOK), at)
  const url = before.lastIndexOf('://')
  // From the user on, with no space and no path of a host between.
  return url !== -1 && /^:\/\/[^\s/:@'"]*:(?!\S*@\S*\/)\S*$/.test(before.slice(url)) && /^[^\s"]*@[\w[$\u2039{<%]/.test(text.slice(at, at + LOOK))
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
  if (isCommand(text, matchesAt(text, SPACES, start) ? SPACES.lastIndex : start)) return true
  for (let at = start; at < end; at++) if (';&|<(`'.includes(text[at] ?? ' ') && endsAt(text, at)) return true
  return false
}

/** `set NAME=` of cmd before a value: a backslash is a character of the value there. */
const SET_OF_CMD = /(?:^|[\s&|(])set[ \t]{1,16}(?:\/[ap][ \t]{1,16})?"?[A-Za-z_]\w{0,100}=$/i

/** What the quote before a value makes of it: `"` lets a substitution run, `'` lets nothing. */
export type Quote = '' | '"' | "'"

/**
 * The value that a pattern read from `start` to `end`, bare or behind `quote`, without what runs in it: its parts, in the order
 * of the text. There is one, as it was, for a value with no command in it. A word goes on behind a substitution, so the parts
 * may reach past `end`: `7Wz2` of `x1y2$(rm -rf .)7Wz2`. `known`: so many characters at `start` are a value for sure.
 */
export function partsOf(text: string, start: number, end: number, quote: Quote, known = 0): Span[] {
  if (quote === "'" || !HAS_MARK.test(text.slice(start + known, end))) return [{ start, end }]
  const limit = Math.min(text.length, end + LOOK)
  const hasBackslash = !SET_OF_CMD.test(text.slice(Math.max(0, start - 200), start))
  const parts: Span[] = []
  /** Where the part that is read starts. */
  let from = start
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
    last = Math.max(last, to)
  }

  let i = start + known
  for (; i < limit; i++) {
    const char = text[i] ?? ''
    if (i >= end && (last === end || char === '\n' || (quote === '"' && inQuotes ? char === '"' : !inQuotes && /[\s,;&|)}\]`]/.test(char)))) break
    const near = Math.min(limit, i + LOOK)
    if (char === '\\') {
      if (hasBackslash) i++
    } else if (char === '"' && quote === '') {
      if (inQuotes) inQuotes = false
      else if (quotesClose) quotesClose = inQuotes = quotedEnd(text, i, near, 0) !== null
    } else if (text[i + 1] === '(' && (char === '$' || (!inQuotes && '<>'.includes(char)))) {
      const closed = bracketsClose ? bracketEnd(text, i + 1, near, 0) : null
      bracketsClose = closed !== null
      if (closed === null) {
        if (isCommand(text, matchesAt(text, SPACES, i + 2) ? SPACES.lastIndex : i + 2) && !isInUrl(text, i)) return upTo(i)
        i++
      } else {
        if (runsInside(text, i + 2, closed - 1) && !isInUrl(text, i)) leaveOut(i, closed)
        i = closed - 1
      }
    } else if (char === '`') {
      const closed = text.slice(i + 1, near).search(/[`\n]/) + i + 1
      if (text[closed] !== '`' || closed === i) continue
      if (runsInside(text, i + 1, closed) && !isInUrl(text, i)) leaveOut(i, closed + 1)
      i = closed
    } else if (inQuotes) continue
    else if (char === "'") {
      const closed = quotesClose ? quotedEnd(text, i, near, 0) : null
      quotesClose = closed !== null
      if (closed !== null) i = closed - 1
    } else if (';&|<>()'.includes(char) && endsAt(text, i) && !isInUrl(text, i)) return upTo(i)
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

/** How many characters at `at` of a text are a value the reader knows whole, such as one the table of the Session has; 0 for none. */
export type KnownAt = (text: string, at: number) => number

/** The parts of the value from `start` to `end` (partsOf), in the quote it stands in. */
export const valueParts = (text: string, start: number, end: number, knownAt?: KnownAt): Span[] =>
  HAS_MARK.test(text.slice(start, end)) ? partsOf(text, start, end, quoteBefore(text, start), knownAt?.(text, start)) : [{ start, end }]

/** Where the first command in the value from `start` to `end` begins; `end` when none runs there. */
export const commandAfter = (text: string, start: number, end: number): number => valueParts(text, start, end)[0]?.end ?? start
