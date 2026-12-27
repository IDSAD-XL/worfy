// The pairs of a secret's name and a value that detectors.ts takes for code (worfy-polish ticket 475): `password: Tr0u.Kq9` and
// `"password": "ab(c1)"`, a value after a tag of YAML, the marks of a value on a line of its own, a line with the number the
// agent's tool for reading files puts before it. And three forms of a pair detectors.ts does not know at all (worfy-polish
// ticket 482): a value in a block of YAML, on the line under `password: |`; one after a name in bold or as inline code of
// Markdown; YAML with its quotes escaped, in a string of JSON. What is found here is only added to the finds of detectors.ts, none of which
// changes. No DOM, no Node API, as in detectors.ts.
//
// A masked text is read as it was: a placeholder counts as one mark that says nothing of the text around it, and the search
// goes on until the text with all its finds hidden gives no more. So a second pass over it has nothing to add.
import type { MaskingCategory } from './categories'
import {
  bareEnds,
  CODE_WITH_DIGIT,
  DOTTED_IDENTIFIER,
  FILE_OR_VERSION_OR_TIME,
  findValues,
  type Found,
  HAS_OWN_END,
  hasDigit,
  isLineOfCode,
  isLiteral,
  isNameOrFolder,
  isWordPass,
  looksLikeCode,
  MARKS_AT_END,
  plausibleSecret,
  readOn,
  secretType,
  SEPARATORS,
  trimEnd,
  TYPED,
  untakenParts,
} from './detectors'
import { PLACEHOLDER } from './placeholders'
import { NOT_A_SECRET } from './words'

// ---- the text with what is hidden ----

/** What stands for hidden characters in the text the pairs are looked for in. */
const HIDDEN = '\uFFFC'

interface Span {
  start: number
  end: number
}

/** A text with each hidden span as one HIDDEN, and where its characters stand in the text itself. */
interface ReadText {
  text: string
  /** `find`, an offset of `text`, as one of the text itself. */
  span: (find: Span) => Span
}

/** `text` with each of `hidden` (in text order, none overlapping) as HIDDEN. */
function readWith(text: string, hidden: readonly Span[]): ReadText {
  if (hidden.length === 0) return { text, span: (find) => find }
  /** Where each of them stands in the text that is read. */
  const at: number[] = []
  let read = ''
  let from = 0
  for (const { start, end } of hidden) {
    read += text.slice(from, start)
    at.push(read.length)
    read += HIDDEN
    from = end
  }
  /** The last of them at `offset` or before it. */
  const lastAt = (offset: number): number => {
    let [low, high] = [0, at.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((at[middle] ?? 0) <= offset) low = middle + 1
      else high = middle
    }
    return low - 1
  }
  const place = (offset: number, after: boolean): number => {
    const index = lastAt(after ? offset - 1 : offset)
    const span = hidden[index]
    const start = at[index]
    if (span === undefined || start === undefined) return offset
    if (after ? offset === start + 1 : offset === start) return after ? span.end : span.start
    return span.end + offset - start - 1
  }
  return { text: read + text.slice(from), span: ({ start, end }) => ({ start: place(start, false), end: place(end, true) }) }
}

// ---- checks of a value ----

/** Names of what is said about a secret, not of one: `passwordLabel`, `POSTGRES_PASSWORD_FILE`. */
const ABOUT_A_SECRET = /(?:file|path|url|uri|host|name|label|hint|text|title|message|placeholder|version|type|field|pattern|regexp?|format|rules?|length)$/i
/** `id_ed25519.pem`, `suite1.test.ts`. */
const FILE_NAME = /\.(?:pem|p8|key|crt|cer|p12|pfx|jks|gpg|asc|env|txt|json|ya?ml|toml|ini|conf|xml|html|md|log|csv|lock|sh|py|rb|go|rs|java|cjs|m?[jt]sx?)$/
/** The last word of a key of an i18n file (`auth.step2.title`), or the first of a path a compiler wrote (`messages_1.Messages.X`). */
const PATH_OF_CODE = /\.(?:title|label|hint|text|message|placeholder|description|error)$|^[a-z]{3,}_\d\./
/** Whether a small letter follows a digit in `value`, as in `Tr0u` and not in `form2` or `oauth2Token`; a few words of code have one. */
const hasBrokenWord = (value: string): boolean => /[0-9][a-z]/.test(value.replace(/\b(?:k8s|i18n|l10n|a11y|e2e)\b/g, ''))

/**
 * What stays code or text in a pair though it has a digit: CODE_WITH_DIGIT, what stands under a name of ABOUT_A_SECRET, the name
 * of a file. In a line `NAME=value` of an environment nothing else does. Elsewhere so do a PATH_OF_CODE and a path whose last
 * word names the secret again, a variable or a key of an i18n file (`form2.password`, `login.step2.passwordHint`).
 */
function isCodeOfPair(name: string, value: string, environment = false): boolean {
  if (CODE_WITH_DIGIT.test(value) || ABOUT_A_SECRET.test(name)) return true
  if (!DOTTED_IDENTIFIER.test(value) || (!environment && hasBrokenWord(value))) return false
  if (FILE_NAME.test(value)) return true
  if (environment) return false
  const last = value.slice(value.lastIndexOf('.') + 1)
  const secret = /.*(password|passwd|pwd|pass|token|secret|key)/i.exec(name)?.[1] ?? ''
  return PATH_OF_CODE.test(value) || (secret !== '' && !hasDigit(last) && last.toLowerCase().includes(secret.toLowerCase()))
}

/** The words paths of code are made of: `creds2.value`, `api.TokenV2`. */
const CODE_WORDS = new Set(
  (
    'args auth body client code config context cookie cookies cred credential credentials creds ctx data env form header headers input key keys model models oauth opts options params ' +
    'password passwords payload props req request res response result schema secret secrets session settings state token tokens type types user value values'
  ).split(' '),
)

/** Whether the path `value`, which stands beside other text and not on a line of its own, is one of code: its words are. */
const isPathOfCode = (value: string): boolean =>
  !hasBrokenWord(value) && value.split(/[._$0-9]+|(?<=[a-z])(?=[A-Z])/).some((word) => CODE_WORDS.has(word.toLowerCase()))

/** A type or a variable of code, or a word of a text. */
const LETTERS_ONLY = /^[A-Za-z_]+!*$/

/** What the text around the hidden parts of `value` says: with a word for each of them, and without them. */
const around = (value: string): string => value.replaceAll(HIDDEN, 'word')
const beside = (value: string): string => value.replaceAll(HIDDEN, '')
/** Whether `value` has a hidden part and nothing beside it that may be a piece of a password. */
const isHidden = (value: string): boolean => value.includes(HIDDEN) && (beside(value).length < 4 || !hasDigit(beside(value)))

/** A pair as it stands in the text that is read. */
interface Pair {
  name: string
  /** `NAME=value` as in an environment file or a shell line: upper case, no spaces around `=`. */
  environment: boolean
  separator: string
  /** What stands before the name, for isWordPass. */
  before: string
}

/** Whether the value of `pair`, in quotes or without, is a secret. `tagged`: after a tag of YAML, past which detectors.ts does not read. */
function isSecretOf({ name, environment, separator, before }: Pair, value: string, quoted: boolean, tagged: boolean): boolean {
  const read = around(value)
  if (value.length < 4 || isHidden(value) || isNameOrFolder(name, value) || isWordPass(name, value, quoted, environment, before)) return false
  if (tagged && plausibleSecret(read, quoted)) return quoted || !LETTERS_ONLY.test(value)
  const bare = trimEnd(read, '!')
  if (!hasDigit(beside(value)) || !(DOTTED_IDENTIFIER.test(bare) || (quoted && looksLikeCode(read, true)))) return false
  return !isCodeOfPair(name, bare, environment) && (quoted || environment || (separator === ':' && !isPathOfCode(bare)))
}

/**
 * Whether `value` in quotes, after a name without them in a string of JSON, is a secret: as detectors.ts takes one in `name: value`,
 * or by its marks. A word of letters alone is code or a message: `token: \"extends\"` of a source map.
 */
function isSecretInString(pair: Pair, value: string, tagged: boolean): boolean {
  if (value.length < 4 || isHidden(value) || isNameOrFolder(pair.name, value) || isWordPass(pair.name, value, true, false, pair.before)) return false
  return (plausibleSecret(around(value), true) && !LETTERS_ONLY.test(value)) || (isSecretOf(pair, value, true, tagged) && !isPathOfCode(around(value)))
}

// ---- where a pair stands ----

/** The number the agent's tool for reading a file puts before each line: `     3→`. */
const LINE_NUMBER = /[ \t]{0,8}\d{1,7}[\t\u2192]/y
/** The indent of a line; the marks are of a diff, a list, a comment or a quotation. */
const INDENT = /[ \t>#+*-]{0,64}/y
/** The rest of a line up to its end, which `.` knows as `^` does, and the end itself. */
const LINE_REST = /.*/y
const LINE_END = /\r\n|[\n\r\u2028\u2029]/y
/** What stands before the text of a line that is indented by spaces: them, and maybe a mark of a diff, a comment or a quotation. */
const SPACES = /^[+>#-]?[ \t]+$/
/** A line that opens a type of code whose fields stand under it, with no bracket at its end (Python). */
const OPENS_TYPE = /(?:class|def|interface|struct)[ \t]/y

function matchesAt(text: string, pattern: RegExp, at: number): boolean {
  pattern.lastIndex = at
  return pattern.test(text)
}

interface Line {
  start: number
  /** Where its indent begins, past a LINE_NUMBER, and where the indent ends. */
  indentStart: number
  textStart: number
  end: number
}

/** The lines of a text, read once from its start to the last one that was asked for. */
class Lines {
  private line: Line | null = null
  /** The lines above `line` that may be a parent of a later one: each has a smaller indent than the next. */
  private readonly open: Line[] = []
  private before: Line | null = null

  /** `hiddenEnds`: where the finds end so far; a bracket there is a piece of a password. */
  constructor(
    private readonly text: string,
    private readonly hiddenEnds: ReadonlySet<number>,
  ) {}

  private read(start: number): Line {
    const indentStart = readOn(this.text, start, LINE_NUMBER)
    const textStart = readOn(this.text, indentStart, INDENT)
    return { start, indentStart, textStart, end: readOn(this.text, textStart, LINE_REST) }
  }

  /** The line `at` stands on. No earlier one can be asked for after it. */
  private lineOf(at: number): Line {
    let line = (this.line ??= this.read(0))
    while (at > line.end) {
      // An empty line is no parent, nor is one of nothing but an indent.
      if (line.textStart < line.end) {
        const indent = indentOf(line)
        while (this.open.length > 0 && indentOf(this.open.at(-1) ?? line) >= indent) this.open.pop()
        this.open.push(line)
      }
      this.before = line
      this.line = line = this.read(readOn(this.text, line.end, LINE_END))
    }
    return line
  }

  /** The last character of `line` but for spaces; none when it is empty or hidden. */
  private lastMark({ start, end }: Line): string {
    const mark = /([^ \t])[ \t]*$/.exec(this.text.slice(Math.max(start, end - 64), end))
    return mark === null || this.hiddenEnds.has(end - mark[0].length + 1) ? '' : (mark[1] ?? '')
  }

  /**
   * Whether the line `at` stands on is a field of an object or a type of code: a bracket or a class opens its block (the
   * nearest line above with a smaller indent), a bracket closes it, or the line before ends with a comma or a semicolon.
   */
  isInCode(at: number): boolean {
    const line = this.lineOf(at)
    const indent = indentOf(line)
    const parent = this.open.findLast((above) => indentOf(above) < indent)
    if (parent !== undefined && (matchesAt(this.text, OPENS_TYPE, parent.textStart) || endsWithOneOf(this.lastMark(parent), '{(['))) return true
    if (this.before !== null && endsWithOneOf(this.lastMark(this.before), indent > 0 ? '{([,;' : '{([')) return true
    const next = this.read(readOn(this.text, line.end, LINE_END))
    return next.start > line.end && endsWithOneOf(this.text[next.textStart] ?? '', '})]')
  }

  /** Where the text of the next line starts when it is indented more than the one `at` stands on; null when it is not. */
  startUnder(at: number): number | null {
    const line = this.lineOf(at)
    const next = this.read(readOn(this.text, line.end, LINE_END))
    let start = next.textStart
    // A mark right before the text is of the text: `-Tr0u`.
    while (start > next.indentStart && !/[ \t]/.test(this.text[start - 1] ?? '')) start--
    return next.start > line.end && start - next.indentStart > indentOf(line) && SPACES.test(this.text.slice(next.indentStart, start)) ? start : null
  }
}

const indentOf = ({ indentStart, textStart }: Line): number => textStart - indentStart
const endsWithOneOf = (mark: string, marks: string): boolean => mark !== '' && marks.includes(mark)

// ---- the pairs ----

/** The word that makes a name one of a secret, with the rest of the name (secretType in detectors.ts). */
const NAME_WORD = /(?:pass|pwd|token|secret|key)[A-Za-z0-9_.-]{0,127}/gi
const NAME_CHARACTER = /[A-Za-z0-9_.-]/
/** After a name: the quote that closes it, in JSON inside a string with backslashes (1); a type and `=`, or `:=`, before a quote (2); or the separator (3–5). */
const AFTER_NAME = new RegExp(String.raw`(\\{0,15}["'])?(?:([ \t]{0,64}(?:${TYPED}|:=[ \t]{0,64})(?=\\{0,15}["']))|([ \t]{0,64})([:=])([ \t]{0,64}))`, 'y')
/**
 * After a name: a value of letters, digits and marks no detector takes for code or ends a value at, all of which detectors.ts
 * reads, a path without a digit, or a value that is hidden whole. There is nothing to look for in it, and most values are such.
 * Not the `>` of a block of YAML, nor a quote with a backslash after a name without one, which detectors.ts does not read.
 */
const PLAIN_VALUE =
  /(?:\\{0,15}["'][ \t]{0,64}(?::(?!=)|=)[ \t]{0,64}|[ \t]{0,64}(?::(?!=)|=)[ \t]{0,64}(?!\\))(?!>)(?:(\\{0,15}["'])(?:\uFFFC|[^\s"'`\\.([\uFFFC]{0,256})\1|(?:\uFFFC|[^\s"'`,;&|(){}[\]<.\\!\uFFFC]{1,256}|[A-Za-z_$.]{1,256}[,;)}]{0,3})(?=[\n\r]|$|[ \t]+[^ \t=|]))/y
/** An anchor and a type of YAML before a value: `password: &db_password !!str …`. Another `!!word` is a value. */
const YAML_TAGS = /(?:(?:&[\w.-]{1,64}|!!(?:str|int|float|bool|null|binary|timestamp))[ \t]{1,8}){1,2}/y
/** After a tag: the next name, so the pair has no value. The `=` at the end of Base64 ends no name. */
const NEXT_NAME = /[*!&]?(["']?)[A-Za-z_][\w.-]{0,127}\1(?:[ \t]{0,8}:(?:\s|$)|[ \t]{1,8}=|=[^=\s])|(["'])[^"'\n]{0,128}\2[ \t]{0,8}[:=]/y
const QUOTED_VALUE = /(\\{0,15})(["'])([^\s"'`\\]{4,8192})\1\2/y
/** A value without quotes beside other text, up to the first mark, and the rest of one the bound cut. */
const BARE_VALUE = /[^\s"'`,;&|})\]]{1,256}/y
const BARE_REST = /[^\s"'`,;&|})\]]*/y
/** A value without quotes on a line of its own, up to a space. */
const VALUE_OF_LINE = /[^\s"'`&]\S*/y
/** What may stand after it: a comment. */
const AFTER_VALUE = /(?:[ \t]+(?:#.*)?)?(?=[\n\r\u2028\u2029]|$)/y
/** The end of a line, with nothing but spaces before it. */
const REST_IS_EMPTY = /[ \t]*(?=[\n\r\u2028\u2029]|$)/y
/** `|` or `>` in place of a value, which stands on the next line: `|`, `>-`, `|2+`. */
const BLOCK = /[|>](?:[1-9][+-]?|[+-][1-9]?)?(?=\s)/y
/** What a line of such a block is when it is another setting: `NODE_ENV=production1`, `url:port1`; `Kq9=` may end a password. */
const OTHER_SETTING = /^[A-Za-z][A-Za-z_-]*[=:](?!=*$)/
/** After a name in bold (`**password**: …`) or as inline code. */
const AFTER_MARKDOWN = /(\*\*|`):[ \t]{1,8}/y
/** A value of Markdown: not a list, a link, a text in bold or in quotes, a tag, an address, a path or a price. */
const MARKDOWN_VALUE = /(?!(?:[.~]{0,2}\/|[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/|\$\d))[^\s"'`&*[(<\\][^\s`\\]*/y
/**
 * `4096`, `45.2k`, `~1.2M`, `98.5%`, `10:30`, `2026-12-25`: an amount, a share, a time, in a string of code too (`45.2k'],`);
 * a longer number may be a password.
 */
const AMOUNT = /^[~<>=+\u2248-]{0,2}\d{1,5}(?:[.,:/x-]\d{1,5})*(?:ms|min|sec|h|[smdkbx%]|[kmg]b?)?["'\])},;*]*$/i
/** What a page of Markdown says a value is, with a digit in its name: a type, a hash, an encoding. A closed list: a password looks the same. */
const TYPE_IN_MARKDOWN =
  /^(?:(?:u?int(?:8|16|32|64|128|256)|[iu]128)(?:\[\])?|float(?:16|32|64)|bytes(?:16|32|64)|(?:hmac-?)?sha-?(?:1|256|384|512)|[hrep]s(?:256|384|512)|aes-?(?:128|256)(?:-?gcm)?|base(?:32|58|64|64url)|utf-?(?:8|16)|oauth-?[12](?:\.0)?|uuidv?[1-7]|ed25519|x\.?509|argon2(?:id?)?|pbkdf2)$/i
/** What findAssignments of detectors.ts takes for code, or ends a value at. */
const HAS_MARK = /["'`,;&|(){}[\]<.]/
/** A list or a map of YAML on one line, the start of a template, a type cast. */
const OTHER_VALUE = /^(?:\[.*\]$|\{.*\}$|\{[{%]|<[A-Za-z][^<>]*>)/

/** `z.string().min(8)`, `varchar(64)`: a call of a word, with no digits but whole numbers and those in quotes. */
const isCallWithNumbers = (value: string): boolean =>
  /^[A-Za-z_][\w.]*\(.*\)$/.test(value) && /[A-Za-z]{4}/.test(value) && !hasDigit(value.replace(/(["'`])[^"'`]*\1|\b\d{1,4}\b/g, ''))

/** A type of code with a digit in it: `u8[32]`, `list[Token2]`, `Buffer|Uint8Array`; and a number with its thousands apart: `12,345`. */
const TYPE_OR_NUMBER =
  /^(?:(?:[iuf]\d{1,3}|u?int\d{1,3}|bytes?\d{0,2})\[\d{1,4}\]|(?:list|set|dict|tuple|optional|union|sequence|type)\[[\w.,[\]]*\]|(?:\w+\|)+(?:string|number|null|undefined|str|bytes|none|buffer|uint8array)|\d{1,3}(?:[.,]\d{3})+)$/i

/** The value of a line read up to a space, as findLineAssignments of detectors.ts takes it: without the marks at its end. */
function valueOfLine(read: string): string {
  const inner = trimEnd(read, `${MARKS_AT_END}\u2026`)
  const whole = /["'`]/.test(inner.slice(-1)) ? trimEnd(inner, '"\'`') : trimEnd(read, '\u2026')
  const bare = trimEnd(whole, SEPARATORS)
  return bare.length < 4 ? whole : bare
}

/** Whether `read`, all that stands after `name: ` on a line of its own, is a secret by its marks; in code it is not asked. */
function isSecretLine(name: string, read: string): boolean {
  const own = beside(read)
  if (own.length < 4 || !hasDigit(own) || !HAS_MARK.test(own) || /[,;]$/.test(read) || HAS_OWN_END.test(read) || OTHER_VALUE.test(read)) return false
  const value = valueOfLine(read)
  if (!isLiteral(around(value)) || isNameOrFolder(name, value) || isWordPass(name, value, false, false)) return false
  // `user1.password||x`: what the value starts with says whether it is code.
  const head = trimEnd(/^[^,;&|)}]*/.exec(around(read))?.[0] ?? '', '!"\'`\u2026')
  return (!isCodeOfPair(name, head) || plausibleSecret(head)) && !isCallWithNumbers(around(read)) && !TYPE_OR_NUMBER.test(around(read))
}

const CLOSERS = ')]}'
const CLOSES_TEXT = `${CLOSERS}.,;*"'\`\u2026`

/**
 * `read` without what closes the text around it: the marks of a sentence, a quote, a bracket opened before it. The bracket of
 * its own stays, which tells `varchar(255)` from a password.
 */
function wordOf(read: string): string {
  if (!endsWithOneOf(read.slice(-1), CLOSES_TEXT)) return read
  const open = new Map([...CLOSERS].map((close, at) => [close, read.split(close).length - read.split('([{'[at] ?? '').length]))
  let end = read.length
  for (; end > 0; end--) {
    const last = read[end - 1] ?? ''
    const unopened = open.get(last) ?? 0
    if (unopened > 0) open.set(last, unopened - 1)
    else if (CLOSERS.includes(last) || !CLOSES_TEXT.includes(last)) break
  }
  return read.slice(0, end)
}

/** `read` up to the first of `marks` behind its `word` (wordOf): what closes the text around it begins there (worfy-polish ticket 487). */
function upToMark(read: string, word: string, marks: RegExp): string {
  const at = read.slice(word.length).search(marks)
  return at === -1 ? read : read.slice(0, word.length + at)
}

/** Whether `word`, alone on a line (wordOf), is a secret of `name`: detectors.ts would take it after `name: `, or isSecretLine. */
function isSecretWord(name: string, word: string): boolean {
  if (HAS_MARK.test(word)) return isSecretLine(name, word)
  return !isHidden(word) && plausibleSecret(around(word)) && !LETTERS_ONLY.test(word) && !isNameOrFolder(name, word) && !isWordPass(name, word, false, false)
}

/** A word that is code or text by itself, and with a `*` behind it a password: `Summer*`, `$ecret*`, as detectors.ts reads one after `name: `. */
const WORD_BEFORE_STAR = /^(?:[\p{L}_]+!*|\$\w+)$/u

/** Where the value of a block of YAML stands that starts at `start`: one word, alone on its line. */
function valueOfBlock(text: string, name: string, start: number): Span | null {
  const end = readOn(text, start, VALUE_OF_LINE)
  const read = text.slice(start, end)
  const word = wordOf(read)
  const hasStar = read[word.length] === '*' && WORD_BEFORE_STAR.test(word) && !NOT_A_SECRET.test(word) && !isNameOrFolder(name, word)
  if (!matchesAt(text, REST_IS_EMPTY, end) || OTHER_SETTING.test(read) || !isSecretWord(name, hasStar ? `${word}*` : word)) return null
  // A bracket the value opens takes the one of the text for its own: `['Tr0u[Kq9xWm']` leaves the quote.
  return { start, end: start + trimEnd(valueOfLine(upToMark(read, word, /["'`]/)), '"\'`').length }
}

/**
 * The value after the name in Markdown whose last characters are `text.slice(at, nameEnd)`: one word with a digit that ends
 * its line. Without a digit, or with other text after it, it is what a page says of the name.
 */
function valueInMarkdown(text: string, at: number, nameEnd: number): Found | null {
  AFTER_MARKDOWN.lastIndex = nameEnd
  const after = AFTER_MARKDOWN.exec(text)
  const nameAt = after && nameStart(text, at, nameEnd)
  if (!after || nameAt === null || !text.endsWith(after[1] ?? '', nameAt)) return null
  const name = text.slice(nameAt, nameEnd)
  const type = secretType(name, false)
  // `**pass**: run2` is of a report.
  if (type === null || /^pass$/i.test(name)) return null
  const start = nameEnd + after[0].length
  const end = readOn(text, start, MARKDOWN_VALUE)
  const read = trimEnd(text.slice(start, end), '.')
  const value = trimEnd(valueOfLine(read), '."\'')
  if (!matchesAt(text, REST_IS_EMPTY, end) || !hasDigit(beside(value))) return null
  if (AMOUNT.test(value) || FILE_OR_VERSION_OR_TIME.test(value)) return null
  const word = wordOf(read)
  if (TYPE_IN_MARKDOWN.test(word) || !isSecretWord(name, word)) return null
  return { start, end: start + trimEnd(valueOfLine(upToMark(read, word, /["'*]/)), '*."\'').length, type }
}

/** The start of the name whose last characters are `text.slice(at, end)`; null when they are part of no name. */
function nameStart(text: string, at: number, end: number): number | null {
  let start = at
  while (start > 0 && end - start <= 129 && NAME_CHARACTER.test(text[start - 1] ?? '')) start--
  // The mark of a removed line of a diff.
  if (text[start] === '-' && /^[\n\r\u2028\u2029\u2192]?$/.test(text[start - 1] ?? '')) start++
  return end - start <= 128 && /[A-Za-z_]/.test(text[start] ?? '') && text[start - 1] !== '$' ? start : null
}

/**
 * What stands before a pair that is the first of its line: a LINE_NUMBER (1), an INDENT, a quote the pair stands in (2) and
 * the `export` of a shell.
 */
const LINE_START = /[\n\r\u2028\u2029]([ \t]{0,8}\d{1,7}[\t\u2192])?[ \t>#+*-]{0,64}(["']?)(?:export[ \t]{1,16})?$/
const LONGEST_START = 110

/** LINE_START of the pair at `at`; null for one with other text before it. */
function startOfLine(text: string, at: number): RegExpExecArray | null {
  if (at > 0 && !/[\s>#+*\-"'\u2192]/.test(text[at - 1] ?? '')) return null
  return LINE_START.exec((at < LONGEST_START ? '\n' : '') + text.slice(Math.max(0, at - LONGEST_START), at))
}

/** Where a value without quotes stands that starts at `at`, on a line that starts with the pair `name: value`; null when it is code. */
function valueOfPairLine(text: string, name: string, at: number, isInCode: () => boolean): Span | null {
  const end = readOn(text, at, VALUE_OF_LINE)
  const read = text.slice(at, end)
  if (!matchesAt(text, AFTER_VALUE, end) || !isSecretLine(name, read) || isInCode()) return null
  return { start: at, end: at + valueOfLine(read).length }
}

/** The same on a line that starts with `NAME=value`, as findLineAssignments of detectors.ts reads one. `opening`: a quote before the name ends the value. */
function valueOfAssignmentLine(text: string, name: string, at: number, opening: string): Span | null {
  const all = text.slice(at, readOn(text, at, VALUE_OF_LINE))
  const read = opening === '' ? all : (all.split(opening, 1)[0] ?? '')
  const value = valueOfLine(read)
  if (value.length < 4 || isHidden(value)) return null
  const upper = name === name.toUpperCase()
  const cutBySpace = /^[ \t]+[^\s#]/.test(text.slice(at + read.length, at + read.length + 64))
  if (isLineOfCode(name, around(read), upper, cutBySpace) || isWordPass(name, value, false, upper)) return null
  return DOTTED_IDENTIFIER.test(around(value)) && isCodeOfPair(name, around(value), true) ? null : { start: at, end: at + value.length }
}

/** The values of the pairs of `text`, where each hidden part is HIDDEN. */
function findPairs(text: string): Found[] {
  const found: Found[] = []
  const hiddenEnds = new Set<number>()
  const lines = new Lines(text, hiddenEnds)
  let bareEnd: ReturnType<typeof bareEnds> | undefined
  /** Where the last value read to its end stops, a secret or not: read again from each name in it, a long one takes quadratic time. */
  let readTo = 0
  for (const word of text.matchAll(NAME_WORD)) {
    const nameEnd = word.index + word[0].length
    if (word.index < readTo || matchesAt(text, PLAIN_VALUE, nameEnd)) continue
    AFTER_NAME.lastIndex = nameEnd
    const after = AFTER_NAME.exec(text)
    if (!after) {
      const inMarkdown = valueInMarkdown(text, word.index, nameEnd)
      if (inMarkdown === null) continue
      found.push(inMarkdown)
      hiddenEnds.add(inMarkdown.end)
      readTo = inMarkdown.end
      continue
    }
    const start = nameStart(text, word.index, nameEnd)
    if (start === null) continue
    const [whole, closing = '', typed, spaceBefore = '', separator = ':', spaceAfter = ''] = after
    if (closing !== '' && !text.endsWith(closing, start)) continue
    const name = text.slice(start, nameEnd)
    const environment = separator === '=' && spaceBefore === '' && spaceAfter === '' && name === name.toUpperCase()
    const type = secretType(name, environment)
    if (type === null) continue

    const pairStart = start - closing.length
    const pair: Pair = { name, environment, separator, before: text.slice(Math.max(0, pairStart - 8), pairStart) }
    const add = (span: Span | null): void => {
      if (span === null) return
      found.push({ ...span, type })
      hiddenEnds.add(span.end)
    }
    const afterName = nameEnd + whole.length
    const at = separator === ':' && typed === undefined && spaceAfter !== '' ? readOn(text, afterName, YAML_TAGS) : afterName
    const tagged = at > afterName
    if (tagged && matchesAt(text, NEXT_NAME, at)) continue

    if (separator === ':' && spaceAfter !== '' && matchesAt(text, BLOCK, at)) {
      const headEnd = BLOCK.lastIndex
      if (startOfLine(text, pairStart)?.[2] !== '' || !matchesAt(text, AFTER_VALUE, headEnd) || lines.isInCode(start)) continue
      const under = lines.startUnder(start)
      const value = under === null ? null : valueOfBlock(text, name, under)
      add(value)
      readTo = value?.end ?? readTo
      continue
    }

    QUOTED_VALUE.lastIndex = at
    const quoted = QUOTED_VALUE.exec(text)
    if (quoted) {
      const [, slashes = '', quote, value = ''] = quoted
      const from = at + slashes.length + 1
      // `\"`, `\\\"`: a quote in a string of JSON, and in one inside another.
      const inString = closing === '' && quote === '"' && separator === ':' && typed === undefined && spaceAfter !== '' && [1, 3, 7].includes(slashes.length)
      const secret = inString ? isSecretInString(pair, value, tagged) : slashes.length === Math.max(0, closing.length - 1) && isSecretOf(pair, value, true, tagged)
      if (secret) add({ start: from, end: from + value.length })
      continue
    }

    const bare = readOn(text, at, BARE_VALUE)
    if ((separator === ':' || environment) && isSecretOf(pair, text.slice(at, bare), false, tagged)) {
      bareEnd ??= bareEnds(text)
      readTo = readOn(text, bare, BARE_REST)
      const end = bareEnd(at, readTo)
      add(end === null ? null : { start: at, end })
      // Only for speed: all that stands there is found, so the line would give the same value.
      if (end !== null && /^\s?$/.test(text[end] ?? '')) continue
    }
    const first = startOfLine(text, pairStart)
    if (first === null) continue
    const [, number, opening = ''] = first
    if (separator === ':' && spaceAfter !== '' && opening === '') add(valueOfPairLine(text, name, at, () => lines.isInCode(start)))
    // Without a quote or a number before it the line is one of findLineAssignments.
    if (separator === '=' && closing + spaceBefore + spaceAfter === '' && (opening !== '' || number !== undefined)) add(valueOfAssignmentLine(text, name, at, opening))
  }
  return found
}

// ---- the finds of both ----

const inTextOrder = (a: Span, b: Span): number => a.start - b.start

/** How often the text is read at most. Two times is the rule; a third one is for a find that made another pair readable. */
const PASSES = 4

/**
 * The values of the enabled categories in `text`, in text order, none overlapping another: those of findValues as they are,
 * and with Secrets on those of the pairs. Where a pair's value holds another find, only the parts beside that one are added,
 * each a `rest`: a password findValues reads alone stays a value by itself, which the next texts of a Session are searched for.
 * A placeholder ‹TYPE_N› is never part of a find.
 */
export function findAllValues(text: string, categories: ReadonlySet<MaskingCategory>, ownWords: readonly string[]): Found[] {
  let found = findValues(text, categories, ownWords)
  if (!categories.has('secrets')) return found
  const placeholders = Array.from(text.matchAll(PLACEHOLDER), ({ 0: placeholder, index }) => ({ start: index, end: index + placeholder.length }))
  const taken = new Uint8Array(text.length)
  for (const { start, end } of [...placeholders, ...found]) taken.fill(1, start, end)
  let hidden: Span[] = placeholders
  for (let pass = 0; pass < PASSES; pass++) {
    const read = readWith(text, hidden)
    const pairs = findPairs(read.text).map(({ type, ...find }) => ({ ...read.span(find), type }))
    // In the order they were found: a value up to its first mark comes before the whole line, so it stays one by itself too.
    const more = untakenParts(text, taken, pairs)
    found = [...found, ...more].sort(inTextOrder)
    // The first time the finds of findValues stood in the text as they are.
    if (found.length === 0 || (pass > 0 && more.length === 0)) break
    hidden = [...placeholders, ...found].sort(inTextOrder)
  }
  return found
}
