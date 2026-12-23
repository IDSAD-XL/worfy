// Where a command line carries a password: the forms that both the redaction of Terminal AI
// (src/shared/terminal-ai/redact.ts) and the detectors of Masking (detectors.ts) look for. This module
// says where a value stands; each caller has its own rule on what to do with it: the redaction hides every
// find, Masking leaves out references (`$TOKEN`) and words with no sign of a secret.
//
// Every reader goes through the text once, or reads a stretch it then steps over, so the time grows with
// the length of the text. No DOM, no Node API.

/** A stretch of a text: `text.slice(start, end)`. */
export interface Span {
  start: number
  end: number
}

// ---- words of a shell ----

/** The end of the line `from` stands on. */
function lineEnd(text: string, from: number): number {
  const end = text.indexOf('\n', from)
  return end === -1 ? text.length : end
}

/** The place of `quote` at or after `from`, on the same line unless `lines`; a backslash hides the next character when `escapes`. -1 when there is none. */
function findQuote(text: string, from: number, quote: string, escapes: boolean, lines: boolean): number {
  for (let at = from; at < text.length; at++) {
    const char = text[at]
    if (char === quote) return at
    if (char === '\n' && !lines) return -1
    if (char === '\\' && escapes) at++
  }
  return -1
}

/**
 * The quote that closes a string whose text starts at `from`, -1 when none does. In `"…"` and `$'…'` a
 * backslash escapes the next character; when that leaves the string open (`"C:\keys\"`), the backslash is
 * a plain character.
 */
export function closingQuote(text: string, from: number, quote: string, escapes: boolean, lines = false): number {
  const close = findQuote(text, from, quote, escapes, lines)
  return close === -1 && escapes ? findQuote(text, from, quote, false, lines) : close
}

/**
 * What a word is: an argument of a command, the value of an option (`--password …`), or of a variable (`NAME=…`). Only
 * the last ends at `;`, `&` and `|`; only an argument may go on with a colon after its quotes (`"user":'password'`).
 */
type WordKind = 'argument' | 'option' | 'variable'

/** Whether a word ends before `text[at]`: a space, a bracket, a separator, the end of the text. */
function wordEndsAt(text: string, at: number, kind: WordKind): boolean {
  return at >= text.length || /[\s;&|),\]}>`+]/.test(text[at] ?? '') || (kind !== 'argument' && text[at] === ':')
}

/** What stands between the quotes of a word. */
const BARE_RUN = /(?:\\[^\n]|\$(?!')|[^\s'"\\$])+/y
const VARIABLE_RUN = /(?:\\[^\n]|\$(?!')|[^\s'"\\$;&|])+/y
const NO_SPACE = /\S+/y

/** What `pattern` (sticky) takes at `at`, as its end. */
function runEnd(text: string, at: number, pattern: RegExp): number {
  pattern.lastIndex = at
  return pattern.test(text) ? pattern.lastIndex : at
}

/** A word of a shell line. `quoted` is the text inside its last quotes, when the word ends with them. */
interface Word extends Span {
  quoted: (Span & { open: number }) | null
}

/**
 * The word that starts at `from`, made of bare characters, `"…"`, `'…'` and `$'…'` (`ab"c d"\&e`); null when
 * there is none.
 *
 * The command itself may stand in quotes (`bash -c "mysql -psecret" && ls`), so a quote may close those: after
 * other characters of the word when nothing of a word follows it, and at the start of an argument when a space
 * follows. A quote that nothing closes takes the rest of the line at the start of a word (the line is still
 * being typed), and the characters up to a space inside one.
 */
export function shellWord(text: string, from: number, kind: WordKind): Word | null {
  const run = kind === 'variable' ? VARIABLE_RUN : BARE_RUN
  let at = from
  let quoted: Word['quoted'] = null
  for (;;) {
    const bare = runEnd(text, at, run)
    if (bare > at) quoted = null
    at = bare
    const open = at
    const dollar = text.startsWith("$'", at)
    const start = at + (dollar ? 2 : 1)
    const quote = text[start - 1]
    if (quote !== '"' && quote !== "'") break
    const spaceNext = start >= text.length || /\s/.test(text[start] ?? '')
    if (!dollar && (at > from ? wordEndsAt(text, start, kind) : spaceNext && kind === 'argument')) break
    const close = closingQuote(text, start, quote, dollar || quote === '"', kind !== 'argument')
    if (close === -1) {
      if (at > from) at = runEnd(text, at, NO_SPACE)
      else if (!spaceNext) {
        at = lineEnd(text, start)
        quoted = { open, start, end: at }
      }
      break
    }
    quoted = { open, start, end: close }
    at = close + 1
    if (wordEndsAt(text, at, kind)) break
  }
  return at > from ? { start: from, end: at, quoted } : null
}

/** The part of `word` from `from` on, without the quotes around it; null when it is empty. */
function valueFrom(word: Word, from: number): Span | null {
  const { quoted } = word
  let span: Span = { start: from, end: word.end }
  if (quoted && quoted.start <= from) span = { start: from, end: quoted.end }
  else if (quoted && quoted.open === from) span = { start: quoted.start, end: quoted.end }
  return span.end > span.start ? span : null
}

// ---- URLs ----

/** `scheme://user:password@host` and `scheme://:password@host`. Neither part takes a `/`, so no two tries read the same text. */
const URL_PASSWORD = /(?<=[A-Za-z0-9+.-]):\/\/[^\s/:@'"]*:([^\s/@'"]+)@/dg

/** The passwords of the URLs in `text`. */
export function findUrlPasswords(text: string): Span[] {
  return [...text.matchAll(URL_PASSWORD)].flatMap(({ indices }) => (indices?.[1] ? [{ start: indices[1][0], end: indices[1][1] }] : []))
}

// ---- options of a command ----

/** What an option of a command holds, and where to read on: null when nothing after it is looked for. */
interface OptionValue {
  value: Span | null
  next: number | null
}

/**
 * The values `read` finds at the options (an argument that starts with `-`) of each command `command` matches. A
 * command ends at `;`, `&`, `|` or a line end that is neither quoted nor escaped, and at the next such command,
 * which is read on its own. A command word inside a quoted argument is read too: those quotes may be the end of one
 * string and the start of another (`bash -c "curl x" && curl -u a:b -d "y"`). With `inQuotes` the options inside a
 * quoted argument count too.
 */
function findInCommands(text: string, command: RegExp, inQuotes: boolean, read: (at: number, name: string) => OptionValue | null): Span[] {
  const found: Span[] = []
  const words = [...text.matchAll(command)]
  words.forEach((word, index) => {
    let next = index + 1
    let at = word.index + word[0].length
    let quotedTo = at
    while (at < text.length) {
      while (words[next] && (words[next]?.index ?? 0) < at) next++
      if (words[next]?.index === at && at >= quotedTo) return
      const from = at
      const char = text[at] ?? ''
      if (/[\n;&|]/.test(char) && at >= quotedTo) return
      const before = text[at - 1] ?? ''
      if (char === '\\') at += 2
      else if ((char === '"' || char === "'") && at >= quotedTo) {
        // After a word and before a space a quote ends the string around the command.
        const closes = !/[\s=$]/.test(before) && wordEndsAt(text, at + 1, 'argument')
        const close = closes ? -1 : closingQuote(text, at + 1, char, char === '"' || before === '$')
        quotedTo = close + 1
        at = close === -1 || inQuotes ? at + 1 : quotedTo
      } else if (char === '-' && /\s/.test(before)) {
        const option = read(at, word[0])
        if (option?.value) found.push(option.value)
        if (option?.next === null) return
        at = option ? option.next : at + 1
      } else at++
      // A command word stepped over reads on from there itself: one reader for each stretch keeps the time linear.
      if (at - from > 1 && (words[next]?.index ?? text.length) < at && !/["']/.test(text.slice(from, at))) return
    }
  })
  return found
}

/**
 * The command word of `curl -u user:password`, `wget --user user:password`, httpie's `http -a user:password`: it
 * starts the line or follows a space, `;`, `&`, `|`, `(`, a quote or a backtick, and may carry a path; not `my-curl`
 * or `https://x.io/curl`.
 */
const USER_COMMAND = /(?<![^\s;&|("'`])(?:[A-Za-z0-9_.~/-]{0,256}\/)?(?:curl|wget|https?)(?=\s)/g
const USER_OPTION = /(?:-u|--user|-a|--auth)(?:=|[^\S\n]+)/y
/** `-uuser:password` and `-su user:password`: the option after flags of curl or httpie that take no value. */
const CURL_USER = /-[0-46BfgGiIjJklLMnNOpqRsSvVZ#]{0,16}u[^\S\n]*/y
const HTTPIE_USER = /-[bdfhjmv]{0,8}a[^\S\n]*/y
const USER_NAME = /[^\s:'"]*:/y

/** The passwords of the user options of curl, wget and httpie. */
export function findUserPasswords(text: string): Span[] {
  return findInCommands(text, USER_COMMAND, false, (at, name) => {
    let from = runEnd(text, at, USER_OPTION)
    if (from === at && !name.endsWith('wget')) from = runEnd(text, at, name.endsWith('curl') ? CURL_USER : HTTPIE_USER)
    if (from === at) return null
    // The colon stands in the word: after a bare name, or inside the quotes the word starts with, or after them.
    const word = shellWord(text, from, 'argument')
    if (!word) return null
    let colon = runEnd(text, from, USER_NAME)
    if (colon === from) colon = text.slice(from, word.end).indexOf(':') + 1 + from
    return { value: colon > from ? valueFrom(word, colon) : null, next: word.end }
  })
}

/**
 * A mysql command word (mysqldump, mysqladmin, mariadb too); not the value of find's `-name`, `-iname`, `-path`,
 * `-wholename` or `-regex` (`find . -name mysql -print`).
 */
const MYSQL_COMMAND = /\b(?<!-(?:i?name|i?path|i?wholename|i?regex)[ \t]+)(?:mysqldump|mysqladmin|mysql|mariadb-dump|mariadb)\b/g
/** The password option. `-port 3306` is a slip for `--port`, and no password. */
const MYSQL_PASSWORD = /-p(?!ort(?:=|[ \t]{1,16})[0-9]+(?!\S))(?=\S)/y

/** `mysql -pSecret`, `mysql -p'secret'`: the password glued to the first `-p` of the command. */
export function findMysqlPasswords(text: string): Span[] {
  return findInCommands(text, MYSQL_COMMAND, true, (at) => {
    const from = runEnd(text, at, MYSQL_PASSWORD)
    const word = from > at ? shellWord(text, from, 'argument') : null
    return word && { value: valueFrom(word, from), next: null }
  })
}

// ---- the Authorization header ----

/**
 * A credential of an Authorization header, and what speaks for it: it stands in the argument of `-H` or `--header`
 * (`header`), it follows a scheme or stands first (`word`), or only the look of the words around it (`guess`).
 */
export interface Credential extends Span {
  by: 'header' | 'word' | 'guess'
}

const AUTHORIZATION = /\bauthorization[ \t]*[:=](\s*)/gi
/** What stands before the name of the header in the argument of `-H` or `--header`. */
const HEADER_OPTION = /(?:^|\s)(?:-H|--header)(?:=|[ \t]{1,16})?\$?["']$/
const SCHEME = /^(?:basic|bearer|token|digest|api-?key|key|bot|oauth|negotiate|ntlm|hawk|splunk)$/i
/** A name no sentence has: `GenieKey`, `SSWS`, `AWS4-HMAC-SHA256`. */
const SCHEME_FORM = /^(?:[A-Za-z]*[a-z][A-Z][A-Za-z]*|[A-Z]{2,}|AWS4-[A-Z0-9-]+)$/
const HEADER_WORD = /[^\s'"]+/y
const SPACES = /[ \t]+/y
const hasDigit = (text: string): boolean => /[0-9]/.test(text)

/**
 * The credentials of the Authorization headers in `text`:
 * - in the argument of `-H` or `--header`: all after the scheme, up to the closing quote;
 * - elsewhere the word after a scheme (`Authorization: ApiKey …`), or the first word when it stands alone, holds a
 *   digit or is glued to the colon (httpie's `Authorization:…`). Other words are a sentence: `Authorization: see
 *   the docs`.
 */
export function findCredentials(text: string): Credential[] {
  const found: Credential[] = []
  const header = new RegExp(AUTHORIZATION.source, AUTHORIZATION.flags)
  for (let match = header.exec(text); match; match = header.exec(text)) {
    let from = header.lastIndex
    const add = (start: number, end: number, by: Credential['by']): void => {
      if (end <= start) return
      found.push({ start, end, by })
      // A guess may hold a header of its own; anything else is read once.
      if (by !== 'guess') header.lastIndex = Math.max(header.lastIndex, end)
    }
    const quote = text[match.index - 1] ?? ''
    if (HEADER_OPTION.test(text.slice(Math.max(0, match.index - 32), match.index))) {
      const close = closingQuote(text, from, quote, quote === '"')
      const end = close === -1 ? lineEnd(text, from) : close
      const first = runEnd(text, from, HEADER_WORD)
      const second = runEnd(text, first, SPACES)
      const scheme = text.slice(from, first)
      const named = second > first && second < end && (/^[A-Za-z-]+$/.test(scheme) || SCHEME_FORM.test(scheme))
      add(named ? second : from, end, 'header')
      continue
    }
    const glued = match[1] === ''
    const by = match[1]?.includes('\n') ? 'guess' : 'word'
    const open = text[from]
    if (open === '"' || open === "'") {
      from++
      add(from, closingQuote(text, from, open, open === '"'), 'guess')
    }
    const first = runEnd(text, from, HEADER_WORD)
    const second = runEnd(text, first, SPACES)
    const end = second > first ? runEnd(text, second, HEADER_WORD) : second
    const word = text.slice(from, first)
    const alone = end === second
    const inner = text[second]
    if (alone && SCHEME.test(word) && (inner === '"' || inner === "'") && !wordEndsAt(text, second + 1, 'argument'))
      add(second + 1, closingQuote(text, second + 1, inner, inner === '"'), by)
    else if (!alone && (SCHEME.test(word) || SCHEME_FORM.test(word))) add(second, end, by)
    else {
      if (alone || glued || hasDigit(word)) add(from, first, by)
      const last = runEnd(text, end, SPACES)
      const lineEnds = last >= text.length || /[\r\n'"]/.test(text[last] ?? '')
      if (!alone && !glued && (hasDigit(text.slice(second, end)) || (/^[A-Z]/.test(word) && lineEnds))) add(second, end, 'guess')
    }
  }
  return found
}
