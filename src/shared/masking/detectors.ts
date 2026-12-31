// The detectors of Masking: where in a text the values of each category stand. No DOM, no Node API:
// the renderer and main run the same code.
//
// Secrets: the families of redactSecrets (src/shared/terminal-ai/redact.ts, which stays as it is: Terminal
// AI keeps its own redaction) and the prefixes of known key formats from the rule sets of gitleaks
// (github.com/gitleaks/gitleaks, config/gitleaks.toml, MIT) and secretlint (github.com/secretlint/secretlint,
// MIT). No entropy measure: it is the main source of false finds in code and logs.
// Finance: card numbers with a right Luhn sum and a card prefix, IBANs with right check digits.
// Contacts and Network: emails, phones, IPv4 addresses, hosts of internal domains.
// People: addresses, document numbers and birth dates after their keywords. Names in free text are not
// looked for (owner decision Q6): a name is masked only when it is in the Project's own word list.
// Identifiers: UUIDs and long hex strings, off on every level.
import { execAll } from '../exec-all'
import { type MaskingCategory, VALUE_TYPES, type ValueType } from './categories'
import {
  AUTHORIZATION_SCHEME,
  COMMAND_START,
  CURL_PASSWORD,
  CURL_PROXY_PASSWORD,
  ESCAPED_VALUES,
  JSON_VALUES,
  MYSQL_QUOTED_PASSWORD,
  namesTool,
  TOOL_PASSWORD,
  URL_PASSWORD,
} from './command-forms'
import { findDumpValues } from './dumps'
import { decoded } from './encoded'
import { PLACEHOLDER } from './placeholders'
import { commandAfter, type KnownAt, partsOf, valueParts } from './value-end'
import { FILE_OR_VERSION_OR_TIME, isNameOfSecret, MARK_AFTER_CODE, NOT_A_SECRET, spellingPattern, withoutClosingMarks } from './words'

/** A value found in a text: `text.slice(start, end)`. */
export interface Found {
  start: number
  end: number
  type: ValueType
  /** Only a part of what a detector read: the rest beside another find or a placeholder, no value by itself. */
  rest?: true
}

/** A detector runs only when the category of `type` is on; its finds are of that category. */
interface Detector {
  type: ValueType
  find: (text: string, bareEnd: BareEnd) => Found[]
}

/** Where a value without quotes, read from `start` to `end`, ends (bareEnds); null when no value is left. */
type BareEnd = (start: number, end: number) => number | null

/**
 * A detector of one regular expression (flags `g` and `d`): the whole match, or its group `group`, when
 * `ok` takes the value. A `bare` value is cut where it ends (bareEnds).
 */
function byPattern(type: ValueType, pattern: RegExp, group = 0, ok?: (value: string, text: string, end: number) => boolean, bare = false): Detector {
  return {
    type,
    find(text, bareEnd) {
      const found: Found[] = []
      for (const match of text.matchAll(pattern)) {
        const span = match.indices?.[group]
        if (!span) continue
        const [start, last] = span
        if (last <= start || (ok && !ok(text.slice(start, last), text, last))) continue
        const end = bare ? bareEnd(start, last) : last
        if (end !== null) found.push({ start, end, type })
      }
      return found
    },
  }
}

// ---- checks of a value ----

/**
 * One reference to a value: `$VAR`, `$1`, `${…}` (`${VAR:-x}`, `${var.db_password}`, `${process.env.X}`), `$env:VAR`,
 * `$(command)`, `{{ … }}`, `${{ … }}`, Ruby's `#{…}`, a format field (`{}`, `{0}`, `{password}`, `{settings.X}`),
 * `%VAR%`, a printf conversion (`%s`, `%v`, `%-5d`, `%(name)s`), `%{name}`, `<password>`, a template string, and a
 * placeholder in brackets (`[REDACTED]`, `(none)`). A character is read in one way only (the `0` of `%0d` is a flag, never a
 * width): one that is read in two doubles the time of the search with each reference in a value.
 */
const REFERENCE_PART = String.raw`\$(?:[A-Za-z_]\w*|\d|[@*#?])|\$env:[A-Za-z_]\w*|\$\{[^{}]*\}|\$\([^()]*\)|\$?\{\{[^{}]*\}\}|#\{[^{}]*\}|\{[\w.]*\}|%[A-Za-z_]\w*%|%(?:\([A-Za-z_]\w*\))?[-+ 0#]{0,8}(?:[1-9]\d{0,7})?(?:\.\d{1,8})?[sdvqifxXeEgGurcbp]|%\{[\w.]*\}|<[A-Za-z][\w .-]*>|${'`'}[^${'`'}]*${'`'}|\[[^[\]]*\]|\([^()]*\)`
/**
 * The same, cut where a value ends: a bare value ends before a space, `)` or `}`, a quoted one before a quote inside it,
 * so `${VAR:-x}`, `$(cat file)`, `${{secrets.X}}`, `<your secret>` and `${System.getenv("X")}` may come here cut.
 */
const CUT_REFERENCE_PART = String.raw`\$\{[^{}]*|\$\([^()]*|\$?\{\{[^{}]*|#\{[^{}]*|%\{[\w.]*|<[A-Za-z][\w .-]*`
/**
 * A value made wholly of references: one or more, joined by spaces or `: / @ . , + -` (`$DB_USER:$DB_PASS`, `%s:%s`,
 * `${A}${B}`, `{0}{1}`), the last of them possibly cut or followed by a path (`$HOME/.secrets/app`).
 */
const REFERENCE = new RegExp(
  String.raw`^(?:(?:${REFERENCE_PART})[\s:/@.,+-]*)*(?:(?:${REFERENCE_PART})(?:/[\w.-]*)*|${CUT_REFERENCE_PART})$`,
)

/** The end of inline code, with the marks after it: what `mysql -p` or `curl -u bob:` in backticks has in place of a value. */
const CLOSING_BACKTICK = new RegExp(`^\`+${MARK_AFTER_CODE}*$`)

/** Not a reference to a value. A value where a reference only starts or stands inside (`$ecr3t!x`, `%40dm1n`) is a literal. */
export function isLiteral(value: string): boolean {
  return !REFERENCE.test(value) && !CLOSING_BACKTICK.test(value)
}

/** Marks of the text around a command that a bare value takes in: a table cell, a brace, a tag, a cut text, a list by `/`. */
const MARKS_AFTER_VALUE = '|}>/\u2026'

/**
 * The inline code of `text` on each line, in text order: `from` is where the code starts, `to` where its closing backticks
 * do. As many backticks close it as opened it; escaped ones (`--body "run \`curl …\`"`) close escaped ones.
 */
function inlineCode(text: string): { from: number; to: number }[] {
  const code: { from: number; to: number }[] = []
  let open: { from: number; length: number; escaped: boolean } | null = null
  for (const { 0: run, index } of text.matchAll(/`+|\n/g)) {
    if (run === '\n') {
      open = null
      continue
    }
    let to = index
    while (to > (open?.from ?? 0) && text[to - 1] === '\\') to--
    const escaped = to < index
    if (open === null) open = { from: index + run.length, length: run.length, escaped }
    else if (open.length === run.length && open.escaped === escaped) {
      code.push({ from: open.from, to })
      open = null
    }
  }
  return code
}

/**
 * The BareEnd of `text`. A pattern reads a bare value up to a space or a quote, so it takes in what the text around the
 * command puts right after it. The value ends at the backtick that closes the inline code it stands in, else before the
 * MARKS_AFTER_VALUE at its end; not when it has a `{` or `<` of its own, or a quote or a backtick follows it. No value is
 * left of those marks alone, or when the rest is a reference: `$PW` in inline code.
 */
export function bareEnds(text: string): BareEnd {
  const code = inlineCode(text)
  const endOf = (start: number, end: number): number => {
    // The last inline code that starts at `start` or before it.
    let [low, high] = [0, code.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((code[middle]?.from ?? 0) <= start) low = middle + 1
      else high = middle
    }
    const to = code[low - 1]?.to ?? -1
    if (to >= start) return Math.min(to, end)
    if (/["'\\`]/.test(text[end] ?? '') || /[{<]/.test(text.slice(start, end))) return end
    let last = end
    while (last > start && MARKS_AFTER_VALUE.includes(text[last - 1] ?? '')) last--
    return last
  }
  return (start, end) => {
    const last = endOf(start, end)
    return last > start && isLiteral(text.slice(start, last)) ? last : null
  }
}

/** `config.webhookSecret`, `process.env.API_KEY`: an expression of code, not a value. */
export const DOTTED_IDENTIFIER = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/

/**
 * Whether a value reads as code: brackets in a value without quotes (`os.environ["X"]`, `issueToken(a, b)`) or in a
 * quoted value with spaces, and a value without quotes that starts as an object, a type cast or a template
 * (`{value:`, `<string>x`). A quoted value that is wholly an index or a call (`"a[0]"`, `"f(x)"`) is code too. Other
 * brackets inside a quoted value without spaces (`"Ab(1)x9Z"`) are part of a password.
 */
export function looksLikeCode(value: string, quoted: boolean): boolean {
  if (quoted) return (/\s/.test(value) && /[()[\]]/.test(value)) || /^[A-Za-z_][\w.]*(?:\[[^[\]]*\]|\([^()]*\))$/.test(value)
  return /[()[\]]/.test(value) || /^[{<`]/.test(value)
}

/**
 * A value that may be a secret: a literal of four characters or more, not a word of code nor one secrets are called by.
 * `cut`: more of a password may stand behind it (goesOn), so such a word may be its first part.
 */
export function plausibleSecret(value: string, quoted = false, cut = false): boolean {
  // `process.env.JWT_SECRET!`: the non-null assertion of TypeScript is no part of a value.
  const bare = value.replace(/!+$/, '')
  return value.length >= 4 && isLiteral(value) && !looksLikeCode(value, quoted) && !isWordOfCode(bare) && (cut || !isNameOfSecret(quoted ? value : withoutClosingMarks(value)))
}

/** What stands right behind a value that ended at its first mark. */
const BEHIND_VALUE = /[^\s"'`]{0,256}/y
/** The next command, setting or words behind a value: `;`, `&&run`, `&user=bob`. A separator starts each, so the search is linear. */
const TEXT_BEHIND = /^[)\]}]*(?:[,;&|]+(?:[A-Za-z_][A-Za-z_.-]*=[^,;&|)\]}]*|[a-z_./-]+|[A-Z][A-Z_]*))*[,;&|]*$/

/** Whether `rest`, what stands right behind a value, is text and closing marks (`)}`, `.`), not more of a password. */
const isTextBehind = (rest: string): boolean => TEXT_BEHIND.test(trimEnd(rest, ')]}.:!?\u2026>'))

/**
 * Whether what stands at `end`, where a value without quotes ended at a mark, may be the rest of a password: `,Kq9` of
 * `DB_PASSWORD=test,Kq9`. Such a value is hidden as it was before it was known to be a word (worfy-polish ticket 512).
 */
function goesOn(text: string, end: number): boolean {
  return !isTextBehind(text.slice(end, readOn(text, end, BEHIND_VALUE)))
}

/** What stands behind a quoted value of a union: its quote, `|` and the next string, the quotes escaped in a string of JSON too. */
const NEXT_OF_UNION = /\\{0,15}["'][ \t]{0,64}(?:\r?\n[ \t]{0,64})?\|[ \t]{0,64}\\{0,15}["'`]/y
/** The end of a row of a Markdown table. */
const ROW_END = /[^\n]{0,400}\|[ \t]{0,64}(?:\r?\n|$)/y
/**
 * A row of one up to a value in it, after the mark of a quotation or a diff or the number of a line: `| password: '`. A member
 * of a type with a name in it is an object, whose bracket is still open there: `| { secretKind: '`.
 */
const ROW_BEFORE = /^[ \t>#+*\d\u2192-]{0,64}\|(?:[^{(]|\([^(){}]{0,200}\)|\{[^(){}]{0,200}\}){0,500}$/
/** A row without a bar at its start: the name of the value follows a bar, as no name does in code. No statement ends in it. */
const CELL_BEFORE =
  /^(?:[^;{(]|\([^(){}]{0,200}\)|\{[^(){}]{0,200}\}){1,500}\|[ \t]{0,64}["'`*]{0,3}[\w.-]{1,128}["'`*]{0,3}[ \t]{0,64}[:=][ \t]{0,64}\\{0,15}["']$/
/** The number of a line and a bar, as eslint and Babel print code: `> 12 | type SecretKind = '`. Groups: the number (1), the code (2). */
const FRAME = /^[ \t>+-]{0,64}(\d{1,7})[ \t]{0,8}\|(.*)$/
/** The start of a line of code that no cell of a table starts with. */
const DECLARES = /^[ \t]*(?:export|declare|type|interface|let|const|var|readonly|public|private|protected|static|abstract|function)[ \t]/
const LINE_AROUND = 500

/**
 * Whether a line of code is printed with its number in `frame`, and not the first cell of a row: it declares something, or is
 * indented and beside a line with the number next to its own.
 */
function isFrame(frame: RegExpExecArray, lineBefore: string, lineAfter: string): boolean {
  const [, number = '', code = ''] = frame
  const isNext = (line: string, by: number): boolean => Number(FRAME.exec(line)?.[1] ?? Number.NaN) === Number(number) + by
  return (DECLARES.test(code) && !code.includes(';')) || (/^[ \t]{3}/.test(code) && (isNext(lineBefore, -1) || isNext(lineAfter, 1)))
}

/** Whether `line`, a line up to the start of a value, is one of a table. */
function isRow(line: string, lineBefore: string, lineAfter: string): boolean {
  const frame = FRAME.exec(line)
  if (frame !== null && isFrame(frame, lineBefore, lineAfter)) return isRow(frame[2] ?? '', '', '')
  return ROW_BEFORE.test(line) || CELL_BEFORE.test(line)
}

/**
 * Whether `value`, a quoted one that ends at `end`, is a member of a type: `type SecretPart = 'access' | 'refresh'`. With a
 * digit or a mark in it it may be a password all the same.
 */
function isInUnion(text: string, end: number, value: string): boolean {
  if (!/^[\p{L}\p{M}_-]+$/u.test(value) || !matchesAt(text, NEXT_OF_UNION, end)) return false
  const next = NEXT_OF_UNION.lastIndex
  // The row may be the line of the value or the next one, where the `|` stands.
  if (matchesAt(text, ROW_END, next)) return false
  const start = end - value.length
  const from = Math.max(0, start - LINE_AROUND)
  const before = text.slice(from, start).split('\n')
  // Of a longer line the start is not known: what is read of it starts with no mark of a row.
  const line = before.length === 1 && from > 0 ? `x${before[0] ?? ''}` : (before.at(-1) ?? '')
  const after = text.slice(end, end + LINE_AROUND).split('\n')
  if (isRow(line, before.at(-2) ?? '', after[1] ?? '')) return false
  // On the next line a type goes on behind an indent; a row stands as far left as the value's line, and may have no bar at its end.
  return !text.slice(end, next).includes('\n') || /\btype[ \t]/.test(line) || indentOf(after[1] ?? '') > indentOf(line)
}

const indentOf = (line: string): number => line.length - line.trimStart().length

const isWordOfCode = (value: string): boolean => NOT_A_SECRET.test(value) || DOTTED_IDENTIFIER.test(value)

export const hasDigit = (value: string): boolean => /[0-9]/.test(value)

/**
 * Whether the word after `Basic` is a credential: base64 with a digit, `+`, `/` or `=` in it, or base64
 * that decodes to printable `user:password` (as in redactSecrets). `Basic configuration` is a word.
 */
function isBase64Credential(word: string): boolean {
  if (/[0-9+/=]/.test(word)) return true
  if (word.length % 4 !== 0) return false
  try {
    const decoded = atob(word)
    return /^[\x20-\x7e]+$/.test(decoded) && decoded.includes(':')
  } catch {
    return false
  }
}

/** The Luhn sum of a card number's digits. */
function luhn(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

/** A card number: 13 to 19 digits, the first of a card network (Visa, Mastercard, Amex, JCB, Discover, UnionPay, Mir), and a right Luhn sum. */
function isCard(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  return digits.length >= 13 && digits.length <= 19 && /^(?:4|5[1-5]|2[2-7]|3[457]|6)/.test(digits) && !/^(\d)\1+$/.test(digits) && luhn(digits)
}

/** The ISO 13616 check: the IBAN with its first four characters moved to the end, letters as numbers, mod 97 is 1. */
function isIban(value: string): boolean {
  const compact = value.replace(/ /g, '')
  if (compact.length < 15 || compact.length > 34) return false
  const moved = compact.slice(4) + compact.slice(0, 4)
  let rest = 0
  for (const char of moved) {
    const number = char >= 'A' ? String(char.charCodeAt(0) - 55) : char
    for (const digit of number) rest = (rest * 10 + Number(digit)) % 97
  }
  return rest === 1
}

/** A phone in groups of digits, with a `+` or without, has 10 to 15 digits and is not a date (`2026-11-30 08…`). */
function isPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '').length
  return digits >= 10 && digits <= 15 && !/^\d{4}-\d\d-\d\d/.test(value)
}

// ---- Secrets ----

/** The prefixes of known key formats; each key is a whole word of key characters. */
const KEY_FORMATS = [
  'gh[pousr]_[A-Za-z0-9]{20,}', // GitHub tokens
  'github_pat_[A-Za-z0-9_]{20,}', // GitHub fine-grained tokens
  '(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}', // AWS access key ids
  '[sr]k_(?:live|test)_[A-Za-z0-9]{10,}', // Stripe
  'AIza[0-9A-Za-z_-]{35}', // Google API keys
  'xox[abposr]-[A-Za-z0-9-]{10,}', // Slack tokens
  'xapp-[0-9]-[A-Za-z0-9-]{10,}', // Slack app-level tokens
  'glpat-[A-Za-z0-9_-]{20,}', // GitLab personal access tokens
  'npm_[A-Za-z0-9]{36}', // npm
  'pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}', // PyPI
  'SG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}', // SendGrid
  'hf_[A-Za-z]{34}', // Hugging Face
  'shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}', // Shopify
  'do[opr]_v1_[a-f0-9]{64}', // DigitalOcean
  'dckr_pat_[A-Za-z0-9_-]{27,}', // Docker Hub
  'hv[sb]\\.[A-Za-z0-9_-]{24,}', // HashiCorp Vault
  'PMAK-[a-f0-9]{24}-[a-f0-9]{34}', // Postman
  'GOCSPX-[A-Za-z0-9_-]{28}', // Google OAuth client secrets
  'lin_api_[A-Za-z0-9]{40}', // Linear
  'AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}', // age
  'SK[0-9a-fA-F]{32}', // Twilio API keys
  'key-[0-9a-f]{32}', // Mailgun
  'dapi[a-f0-9]{32}(?:-[0-9]+)?', // Databricks
  'LTAI[A-Za-z0-9]{20}', // Alibaba Cloud
  '[0-9]{8,10}:AA[A-Za-z0-9_-]{33}', // Telegram bot tokens
]
const KEY = new RegExp(`(?<![A-Za-z0-9_-])(?:${KEY_FORMATS.join('|')})(?![A-Za-z0-9_-])`, 'gd')

/**
 * `NAME=value`, `name: value`, `"name": "value"`, `name = 'value'`. Groups: the quote around the name (1),
 * the name (2), the spaces and the separator (3–5), and the value in double quotes (6), in single quotes (7)
 * or bare (8). Every part has a bound, so a search that starts again after each separator stays linear on a
 * line such as `a=a=a=…`. A value its bound cut is read on past it (readOn, quotedEnd); a quoted value counts only
 * with its closing quote. A `-` before the name starts it only as the mark of a removed line of a diff.
 */
const QUOTED_LIMIT = 512
const BARE_LIMIT = 256
const ASSIGNMENT = new RegExp(
  String.raw`(?:(?<![A-Za-z0-9_.$-])|(?<=(?:^|\n)-))(["']?)([A-Za-z_][A-Za-z0-9_.-]{0,127})\1([ \t]{0,64})([:=])([ \t]{0,64})` +
    String.raw`(?:"([^"\n]{0,${QUOTED_LIMIT}})|'([^'\n]{0,${QUOTED_LIMIT}})|([^\s"'${'`'},;&|})\]]{1,${BARE_LIMIT}}))`,
  'dg',
)
const BARE_REST = /[^\s"'`,;&|})\]]*/y
const DOUBLE_QUOTED_REST = /[^"\n]*/y
const SINGLE_QUOTED_REST = /[^'\n]*/y

/** `end` moved on over what `rest` (a sticky pattern) takes there. */
export function readOn(text: string, end: number, rest: RegExp): number {
  rest.lastIndex = end
  return end + (rest.exec(text)?.[0].length ?? 0)
}

/**
 * The end of a quoted value its pattern read from `start` to `end`, at most QUOTED_LIMIT characters: read on to
 * the closing quote when the bound cut the value; null when no closing quote ends it on its line.
 */
function quotedEnd(text: string, quote: '"' | "'", start: number, end: number): number | null {
  const last = end - start < QUOTED_LIMIT ? end : readOn(text, end, quote === '"' ? DOUBLE_QUOTED_REST : SINGLE_QUOTED_REST)
  return text[last] === quote ? last : null
}

/**
 * Whether a name says its value is a secret, as redactSecrets reads it: `*TOKEN`, `*SECRET*`,
 * `*PASSWORD*`, `*PWD`, an API, access or private key; `pass` and `*_PASS` too (isWordPass). Any `*_KEY` counts only in
 * an environment line (`NAME=value`): in code `cache_key` or `primary_key` is no secret.
 */
export function secretType(name: string, environment: boolean): ValueType | null {
  const upper = name.toUpperCase().replace(/[.-]/g, '_')
  if (/PASSWORD|PASSWD|(?:^|_)(?:PWD|PASS)$/.test(upper)) return 'PASSWORD'
  if (upper.endsWith('TOKEN')) return 'TOKEN'
  if (upper.includes('SECRET') || /(?:API|ACCESS|PRIVATE|AUTH|SIGNING|ENCRYPTION|MASTER|LICENSE|CLIENT)_?KEY$/.test(upper)) return 'SECRET'
  return environment && upper.endsWith('_KEY') ? 'SECRET' : null
}

/** Whether the value of `name` is the name itself (`"password": "password"`) or the working folder of a shell (`PWD=/srv`). */
export function isNameOrFolder(name: string, value: string): boolean {
  const plain = (text: string): string => text.replace(/[_.-]/g, '').toLowerCase()
  return plain(value) === plain(name) || (/^pwd$/i.test(name) && /^(?:[/~.]|[A-Za-z]:\\)/.test(value))
}

/** `12`, `1024/1024`, `98.5%`, `1m20s`, `2026-12-25`: how many passed, how long it took, when. A longer number may be a password. */
export const COUNT = /^(?:\d{1,3}[hm])*\d{1,5}(?:[.,:/%-]\d{0,5}){0,6}(?:ms|min|sec|[smhkx%])?$/
/** What else a check says of itself: `{ pass: 'green', fail: 'failed' }`. */
const OUTCOME = /^(?:pass(?:ed)?|fail(?:ed|ure)?|skip(?:ped)?|succe(?:ss|eded)|error|warn(?:ing)?|green)$/i

/**
 * Whether `pass` is the word and not the name of `value` (worfy-polish ticket 459): `pass: 1024 tests`, `PASS: test_login2`,
 * `pass: test/a1.test.ts`, `ok ? 'pass' : 'fail'`. Only the bare word may be one: `DB_PASS` names a password. A value
 * without quotes needs a digit then, but in an environment line. `before`: the text the name and its quote stand after.
 */
export function isWordPass(name: string, value: string, quoted: boolean, environment: boolean, before = ''): boolean {
  if (!/^pass$/i.test(name)) return false
  if (quoted) return OUTCOME.test(value) || /\?\s*$/.test(before)
  if (COUNT.test(value)) return true
  return !environment && (name.startsWith('P') || !hasDigit(value) || FILE_OR_VERSION_OR_TIME.test(value))
}

/** The values of assignments to a secret name. Code (`password: string`, `token = await …`) is left alone. */
function findAssignments(text: string, bareEnd: BareEnd): Found[] {
  const found: Found[] = []
  const pattern = new RegExp(ASSIGNMENT.source, ASSIGNMENT.flags)
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const indices = match.indices
    // A rejected match searches on after its separator: its value may itself be the name of the next assignment.
    pattern.lastIndex = indices?.[4]?.[1] ?? pattern.lastIndex
    const [, , name = '', before, separator, after, doubleQuoted, singleQuoted, bare] = match
    const group = doubleQuoted !== undefined ? 6 : singleQuoted !== undefined ? 7 : 8
    const span = indices?.[group]
    const value = doubleQuoted ?? singleQuoted ?? bare ?? ''
    // `NAME=value` as in an environment file or a shell line: upper case, no spaces around `=`.
    const environment = separator === '=' && before === '' && after === '' && name === name.toUpperCase()
    const type = secretType(name, environment)
    if (!type || !span || !plausibleSecret(value, bare === undefined, bare !== undefined && goesOn(text, span[1]))) continue
    if (isNameOrFolder(name, value) || isWordPass(name, value, bare === undefined, environment, text.slice(Math.max(0, match.index - 8), match.index))) continue
    if (bare === undefined && !environment && isInUnion(text, span[1], value)) continue
    if (bare === undefined && !environment && /\s/.test(value)) continue // a caption or a sentence of code, not a secret
    if (bare !== undefined && !environment && /^[A-Za-z_]+$/.test(value.replace(/!+$/, ''))) continue // a type or a variable of code
    const end =
      bare !== undefined
        ? bareEnd(span[0], bare.length < BARE_LIMIT ? span[1] : readOn(text, span[1], BARE_REST))
        : quotedEnd(text, doubleQuoted !== undefined ? '"' : "'", span[0], span[1])
    if (end === null) continue
    found.push({ start: span[0], end, type })
    // A masked value is not read again for names, each character is read once, but for a command in it.
    pattern.lastIndex = commandAfter(text, span[0], end)
  }
  return found
}

/**
 * A name with a type, before a quoted value: `: string =`, `?: string =`, `: Optional[str] =`, `: &'static str =`. A type
 * is a word of this list or starts with a capital: in `if token: mode = "x"` `mode` is none.
 */
const TYPE_NAME = String.raw`(?:&(?:'static )?)?(?:(?:[a-z]\w{0,31}\.)?[A-Z][\w.<>[\]]{0,63}|string|str|bytes|any|unknown|null|undefined)[?!]?`
export const TYPED = String.raw`[?!]?:[ \t]{0,8}${TYPE_NAME}(?:[ \t]?\|[ \t]?${TYPE_NAME}){0,3}[ \t]{0,8}=[ \t]{0,64}`
/**
 * `name: string = "value"`, `name := "value"` of Go, `NAME := value` of a Makefile. Groups: the name (1), its separator (2),
 * the value in double (3) or in single quotes (4), or bare (5). A `:=` right before a bare value is read by ASSIGNMENT.
 */
const DECLARATION = new RegExp(
  String.raw`(?<![A-Za-z0-9_.$-])([A-Za-z_][A-Za-z0-9_.-]{0,127})([ \t]{0,64}(?:${TYPED}|:=[ \t]{0,64}))` +
    String.raw`(?:"([^"\n]{0,${QUOTED_LIMIT}})|'([^'\n]{0,${QUOTED_LIMIT}})|(?<=:=[ \t]{1,64})([^\s"'${'`'},;&|})\]]{1,${BARE_LIMIT}}))`,
  'dg',
)

function findDeclarations(text: string, bareEnd: BareEnd): Found[] {
  const found: Found[] = []
  const pattern = new RegExp(DECLARATION.source, DECLARATION.flags)
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const [, name = '', separator = '', doubleQuoted, singleQuoted, bare] = match
    // After a rejected match the search goes on in its value.
    pattern.lastIndex = match.index + name.length + separator.length
    const span = match.indices?.[doubleQuoted !== undefined ? 3 : singleQuoted !== undefined ? 4 : 5]
    const value = doubleQuoted ?? singleQuoted ?? bare ?? ''
    const type = secretType(name, false)
    if (!type || !span || !plausibleSecret(value, bare === undefined, bare !== undefined && goesOn(text, span[1]))) continue
    if (isNameOrFolder(name, value) || isWordPass(name, value, bare === undefined, false) || (bare === undefined && isInUnion(text, span[1], value))) continue
    // A caption; a variable of Go (`token := token2`) or a word.
    if (bare === undefined ? /\s/.test(value) : name !== name.toUpperCase() || /^[A-Za-z_]+$/.test(value)) continue
    const end =
      bare !== undefined
        ? bareEnd(span[0], bare.length < BARE_LIMIT ? span[1] : readOn(text, span[1], BARE_REST))
        : quotedEnd(text, doubleQuoted !== undefined ? '"' : "'", span[0], span[1])
    if (end === null) continue
    found.push({ start: span[0], end, type })
    pattern.lastIndex = end
  }
  return found
}

/**
 * `NAME=value` that starts a line, as in an `.env` file, maybe after `export` or the mark of a diff, a list, a comment or
 * a quotation. The value goes up to a space or the end of the line, so a mark ASSIGNMENT stops at is a part of it, but
 * for the marks at its end. A `-` right before the name is the mark of a removed line, not of an option.
 */
const LINE_ASSIGNMENT = /^[ \t>#+*-]{0,64}(?<!.-)(?:export[ \t]{1,16})?([A-Za-z_][A-Za-z0-9_.-]{0,127})=([^\s"'`]\S*)/gm
/** `$(cmd …`, `${X:-y}`, `$'…'`, `{{ x }}`, `f"…"`, `=="…"`, `redis://user:password@host`: left to the other patterns, which know their ends. */
export const HAS_OWN_END = /^(?:\$[({'"]|\{\{|[bfru=]{1,2}["']|[a-z][a-z0-9+.-]{0,31}:\/\/[^\s/]{0,512}@)/i
/** `$X;export`, `null&&run`, `$X|B=1`: a shell line that goes on after the first word (group 1). */
const SHELL_GOES_ON = /^([^;&|]*)(?:;|&&|\|\|?)(?:[A-Za-z_./-]*$|[A-Za-z_]\w*=)/
/** A whole call or index, or one of a quoted name: `issue(a,b)`, `config['x']+y`. */
const CALL = /^[A-Za-z_][\w.]*(?:\[[^[\]]*\]$|\([^()]*\)$|[([]["'`])/
/** Marks that may follow a value; `!` is the non-null assertion of TypeScript. */
export const MARKS_AT_END = ',;&|)}!'
/**
 * What stays code in a line `NAME=value` though it has a digit (worfy-polish ticket 459): a path or a call that starts as
 * those of settings do (`config.auth.v2`, `process.env.OAUTH2_KEY`), an index or a call with a quoted name
 * (`os.getenv('A','b1')`), a small index (`tokens[0]`). Any other may be a password: `Tr0u.Kq9`, `ab(c1)`.
 */
export const CODE_WITH_DIGIT =
  /^(?:(?:process|config|settings|env|os|self|this|secrets|vars|var|local)(?:\.|\(|\[)|[A-Za-z_.]+(?:[([]["'`]|\[\d{1,2}\]$))/
/** The marks ASSIGNMENT stops at: at the end of a value they stay in the text, so `x;` and `x` are one value. */
export const SEPARATORS = ',;&|)}]'

/** `value` without the characters of `marks` at its end. */
export function trimEnd(value: string, marks: string): string {
  let end = value.length
  while (end > 0 && marks.includes(value[end - 1] ?? '')) end--
  return value.slice(0, end)
}

/** Whether `value`, the whole value of a line `name=value`, is code or a reference: `$X;`, `null`, `os.environ["X"]`, `self.token)`. */
export function isLineOfCode(name: string, value: string, upper: boolean, cutBySpace: boolean): boolean {
  /** `word` is what the value starts with. A word secrets are called by may be the start of a password too. */
  const isEmpty = (word: string): boolean =>
    !isLiteral(word) || NOT_A_SECRET.test(word) || isNameOrFolder(name, word) || (isNameOfSecret(word) && isTextBehind(value.slice(word.length)))
  // In an environment line few values are code, and a password may look like it.
  const mayBeCode = (word: string): boolean => !upper || !hasDigit(word) || CODE_WITH_DIGIT.test(word)
  const isCode = (word: string): boolean => isEmpty(word) || (DOTTED_IDENTIFIER.test(word) && mayBeCode(word))
  // `{token}` and `issue(a)` end with a mark of their own.
  const whole = trimEnd(value, ',;!')
  if (HAS_OWN_END.test(value) || isCode(whole) || (CALL.test(whole) && mayBeCode(whole))) return true
  const word = trimEnd(whole, MARKS_AT_END)
  if (word !== whole && isCode(word)) return true
  const first = SHELL_GOES_ON.exec(value)?.[1]
  if (first && isEmpty(first)) return true
  // `issue(a, b)` and the array `(a b)`, cut at their space.
  if (cutBySpace && (mayBeCode(value) ? /^[\w.]*\([^()]*$/ : /^(?:[\w.]*\([^()]*,|\([^()]*)$/).test(value)) return true
  if (upper) return false
  // In code, a form body or a connection string a name in lower case may start a line too: `token=make(x)`,
  // `password=pw,`, `password=abc1&user=bob`. A name with a dot is of a .properties file, unless its value is a word.
  if (/^[A-Za-z_]+$/.test(word) || /[,;&|][A-Za-z_][\w.-]*=/.test(value) || /^\{\w+:/.test(value)) return true
  if (name.includes('.') && !/^(?:this|self)\./.test(name)) return false
  const head = /^[^,;&|)}]*/.exec(value)?.[0] ?? ''
  return /[([]|^[{<]/.test(value) || /^[A-Za-z_]+!*$/.test(head) || isCode(head)
}

/** `NAME="value"` at the start of a line, for a value findAssignments takes for code. Groups: the name (2), the value (4). */
const QUOTED_LINE = /^([ \t>#+*-]{0,64}(?<!.-)(?:export[ \t]{1,16})?)([A-Z_][A-Z0-9_]{0,127})=(["'])([^\s"'`]{4,512})\3/gm

/**
 * The values of the lines `NAME=value`, each read whole but for the SEPARATORS at its end; one in quotes when it only looks
 * like code (CODE_WITH_DIGIT).
 */
function findLineAssignments(text: string): Found[] {
  const found: Found[] = []
  for (const { 0: line, 2: name = '', 4: value = '', index } of text.matchAll(QUOTED_LINE)) {
    const type = secretType(name, true)
    if (!type || !hasDigit(value) || CODE_WITH_DIGIT.test(value) || !(DOTTED_IDENTIFIER.test(value) || CALL.test(value))) continue
    const end = index + line.length - 1
    found.push({ start: end - value.length, end, type })
  }
  for (const match of text.matchAll(LINE_ASSIGNMENT)) {
    const [line, name = '', read = ''] = match
    const upper = name === name.toUpperCase()
    const type = secretType(name, upper)
    if (!type) continue
    // A quote or a backtick at the end closes one opened on a line before; a cut text ends with an ellipsis.
    const inner = trimEnd(read, `${MARKS_AT_END}\u2026`)
    const whole = /["'`]/.test(inner.slice(-1)) ? trimEnd(inner, '"\'`') : trimEnd(read, '\u2026')
    if (whole.length < 4) continue
    const bare = trimEnd(whole, SEPARATORS)
    const value = bare.length < 4 ? whole : bare
    const end = match.index + line.length
    const cutBySpace = /^[ \t]+[^\s#]/.test(text.slice(end, end + 64))
    const start = end - read.length
    if (!isLineOfCode(name, read, upper, cutBySpace) && !isWordPass(name, value, false, upper)) found.push({ start, end: start + value.length, type })
  }
  return found
}

/** `define('NAME', 'value')` of PHP. Groups: the name (2), the value in double (3) or in single quotes (4). */
const DEFINE =
  /\bdefine\([ \t]{0,8}(["'])([A-Za-z_]\w{0,127})\1[ \t]{0,8},[ \t]{0,8}(?:"((?:[^"\\\n]|\\.){1,8192})"|'((?:[^'\\\n]|\\.){1,8192})')/dg

function findDefines(text: string): Found[] {
  const found: Found[] = []
  for (const match of text.matchAll(DEFINE)) {
    const [, , name = '', doubleQuoted, singleQuoted] = match
    const value = doubleQuoted ?? singleQuoted ?? ''
    const span = match.indices?.[doubleQuoted !== undefined ? 3 : 4]
    const environment = name === name.toUpperCase()
    const type = secretType(name, environment)
    // The value is a string of PHP, so brackets in it are its own.
    if (!type || !span || value.length < 4 || !isLiteral(value) || isWordOfCode(value) || isNameOfSecret(value) || isNameOrFolder(name, value)) continue
    if (!environment && /\s/.test(value)) continue // a caption, as in findAssignments
    found.push({ start: span[0], end: span[1], type })
  }
  return found
}

/**
 * The command word of `curl -u user:password`, `wget --user user:password`, httpie's `http -a user:password`
 * (redactSecrets), where a command may start; it may carry a path.
 */
const USER_COMMAND = new RegExp(String.raw`${COMMAND_START}(?:[A-Za-z0-9_.~/-]{0,256}\/)?(?:curl|wget|https?)(?=\s)`, 'g')
/**
 * One argument of that command, read from where the last one ended: a quoted argument whole (so `-H "x -u a:b"` is
 * no option), the user option with the password in group 4, a word, or a space. Nothing here takes `;`, `&`, `|`, a
 * line end or an unclosed quote: they end the command.
 */
const USER_ARGUMENT = /"[^"\n]*"|'[^'\n]*'|([^\S\n](?:-u|--user|-a|--auth)(?:=|[^\S\n]+)(["']?)([^\s:'"]+):([^\s'"]+)\2)|[^\s;&|"']+|[^\S\n]/dy

/** Whether the password of a command from `start` to `end` is a word secrets are called by; a `bare` one takes in the marks after it. */
function isNameAt(text: string, start: number, end: number, bare: boolean): boolean {
  const value = text.slice(start, end)
  return isNameOfSecret(bare ? withoutClosingMarks(value) : value)
}

/** The password of a URL from `start` to `end`. `first`: where the part of it ends that is a value by itself. */
interface UrlPassword {
  start: number
  first: number
  end: number
  hasUser: boolean
}

/**
 * The passwords of the URLs of `text` that are no reference. The part before its first `@` is a value by itself, for a later
 * text may have it alone; a password with a `/` or a `'` in it, or with no value before the `@` (`@Kq9`, `$PW@2024`), has none.
 * One with a placeholder in that part, or anywhere when it has none, is left out: a masked text gives nothing more to hide.
 */
function urlPasswords(text: string): UrlPassword[] {
  return [...execAll(text, URL_PASSWORD)].flatMap(({ 0: url, indices }) => {
    const [start, end] = indices?.groups?.value ?? [0, 0]
    const value = text.slice(start, end)
    if (value === '' || !isLiteral(value)) return []
    const before = /[/']/.test(value) ? '' : (value.split('@', 1)[0] ?? '')
    const first = before !== '' && isLiteral(before) ? before.length : 0
    if ((first > 0 ? before : value).match(PLACEHOLDER) !== null) return []
    return [{ start, first: start + first, end, hasUser: !url.startsWith('://:') }]
  })
}

/** The passwords of the URLs with a user, or of those without: of each the part that is a value by itself. */
function findUrlPasswords(text: string, hasUser: boolean): Found[] {
  return urlPasswords(text).flatMap((url) => {
    // `token` is a password when more of one follows it: `token@2024`.
    const isName = url.first === url.end && isNameOfSecret(text.slice(url.start, url.end))
    return url.first === url.start || url.hasUser !== hasUser || isName ? [] : [{ start: url.start, end: url.first, type: 'PASSWORD' }]
  })
}

/** What the passwords of the URLs have behind that part, as what goes on past a mark in a line `NAME=value`, or the whole of one without it. */
function findUrlRests(text: string): Found[] {
  return urlPasswords(text).flatMap(({ start, first, end }): Found[] =>
    first === end ? [] : [{ start: first, end, type: 'PASSWORD', ...(first > start && { rest: true }) }],
  )
}

/** The passwords of the user options of curl, wget and httpie. Each argument is read once, so the search is linear. */
function findUserPasswords(text: string, bareEnd: BareEnd): Found[] {
  const found: Found[] = []
  const command = new RegExp(USER_COMMAND.source, 'g')
  const argument = new RegExp(USER_ARGUMENT.source, 'dy')
  for (let match = command.exec(text); match; match = command.exec(text)) {
    let end = command.lastIndex
    argument.lastIndex = end
    for (let part = argument.exec(text); part; part = argument.exec(text)) {
      end = argument.lastIndex
      const span = part.indices?.[4]
      if (!span || !isLiteral(text.slice(span[0], span[1]))) continue
      const last = part[2] === '' ? bareEnd(span[0], span[1]) : span[1]
      if (last !== null && !isNameAt(text, span[0], last, part[2] === '')) found.push({ start: span[0], end: last, type: 'PASSWORD' })
    }
    // A `curl` among the arguments read is no command of its own.
    command.lastIndex = end
  }
  return found
}

/**
 * A mysql command word (mysqldump, mysqladmin, mariadb too); not the value of find's `-name`, `-iname`, `-path`,
 * `-wholename` or `-regex` (`find . -name mysql -print`).
 */
const MYSQL_COMMAND = /\b(?<!-(?:i?name|i?path|i?wholename|i?regex)[ \t]+)(?:mysqldump|mysqladmin|mysql|mariadb-dump|mariadb)\b/g
const COMMAND_REST = /[^\n|;&]*/y

/** `mysql -pSecret`: the password glued to the first `-p` of the command. The command is read once. */
function findMysqlPasswords(text: string, bareEnd: BareEnd): Found[] {
  const found: Found[] = []
  const command = new RegExp(MYSQL_COMMAND.source, 'g')
  for (let match = command.exec(text); match; match = command.exec(text)) {
    const start = command.lastIndex
    const end = readOn(text, start, COMMAND_REST)
    const option = /\s-p([^\s'"]+)/d.exec(text.slice(start, end))
    const span = option?.indices?.[1]
    const last = span && isLiteral(option[1] ?? '') ? bareEnd(start + span[0], start + span[1]) : null
    if (span && last !== null && !isNameAt(text, start + span[0], last, true)) found.push({ start: start + span[0], end: last, type: 'PASSWORD' })
    // Another mysql word in the same command is an argument of this one.
    command.lastIndex = Math.max(end, start)
  }
  return found
}

/**
 * The value of `--password`, `--token` and the like (`names`): bare, or quoted whole and read on to its closing
 * quote past QUOTED_LIMIT, as in redactSecrets. With `wordIsText`, a word of letters or another option after a space is no value:
 * `the --client-secret option`, `--client-secret CLIENT_SECRET`, `--client-secret --verbose`.
 */
function optionValues(type: ValueType, names: string, wordIsText = false): Detector {
  const source = String.raw`(?<![A-Za-z0-9-])--(?:${names})(?:=|[ \t]{1,64})(?:"([^"\n]{1,${QUOTED_LIMIT}})|'([^'\n]{1,${QUOTED_LIMIT}})|([^\s'"]+))`
  return {
    type,
    find(text, bareEnd) {
      const found: Found[] = []
      const pattern = new RegExp(source, 'dg')
      for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        const [, doubleQuoted, singleQuoted, bare] = match
        const span = match.indices?.[doubleQuoted !== undefined ? 1 : singleQuoted !== undefined ? 2 : 3]
        if (!span) continue
        let read = span[1]
        if (!plausibleSecret(doubleQuoted ?? singleQuoted ?? bare ?? '', bare === undefined)) {
          if (bare === undefined) continue
          // A bracket of the shell behind the value says nothing of code: `x1y2;(rm -rf .)`, `(cd x; tool --password x1y2)`.
          const value = text.slice(span[0], commandAfter(text, span[0], span[1]))
          read = span[0] + (value.includes('(') ? value : trimEnd(value, ')')).length
          if (!plausibleSecret(text.slice(span[0], read))) continue
        }
        if (bare !== undefined && wordIsText && text[span[0] - 1] !== '=' && /^(?:--.*|[A-Za-z_]+[`.,:;!?)\]|]{0,4})$/.test(bare)) continue
        const end = bare !== undefined ? bareEnd(span[0], read) : quotedEnd(text, doubleQuoted !== undefined ? '"' : "'", span[0], span[1])
        if (end === null) continue
        found.push({ start: span[0], end, type })
        pattern.lastIndex = commandAfter(text, span[0], end)
      }
      return found
    },
  }
}

/** A name or an option before a value that a substitution stands in or right behind: `NAME=x1y2$(…`, `--password "x1y2$(…`. Groups: the name (1), the option (2), the quote (3). */
const BEFORE_SUBSTITUTION =
  /(?:(?<![A-Za-z0-9_.$-])([A-Za-z_][A-Za-z0-9_.-]{0,127})=|(?<![A-Za-z0-9-])--((?:db-)?password|passwd|(?:(?:access|api|auth)-)?token|(?:client-)?secret|api-?key)(?:=|[ \t]{1,64}))("?)(?=[^\s"'`;&|]{0,200}(?:\$\(|`))/g
const VALUE_WITH_ONE = /[^\s"']{0,256}/y
const QUOTED_WITH_ONE = /[^"\n]{0,256}/y

/**
 * The parts of a value beside a command substitution, when the detectors take the whole of it for code: `x1y2z3w4` of
 * `PASSWORD="x1y2z3w4$(rm -rf .)"`. One of them has to look like a secret with a digit: `TOKEN="build-$(date)"` has none.
 */
function findAroundSubstitutions(text: string, bareEnd: BareEnd): Found[] {
  if (!/\$\(|`/.test(text)) return []
  const found: Found[] = []
  let readTo = 0
  for (const { 0: head, 1: name = '', 2: option, 3: quote = '', index } of text.matchAll(BEFORE_SUBSTITUTION)) {
    const type = secretType(option ?? name, option === undefined && name === name.toUpperCase())
    if (type === null || index < readTo) continue
    const start = index + head.length
    const end = quote === '' ? bareEnd(start, readOn(text, start, VALUE_WITH_ONE)) : readOn(text, start, QUOTED_WITH_ONE)
    if (end === null) continue
    const parts = partsOf(text, start, end, quote === '' ? '' : '"')
    const isWhole = parts.length === 1 && parts[0]?.start === start && parts[0].end === end
    const isSecret = ({ start: from, end: to }: { start: number; end: number }): boolean => {
      const value = text.slice(from, to)
      return hasDigit(value) && !/\s/.test(value) && plausibleSecret(value, quote !== '')
    }
    // Nothing runs in it, so a name inside is one of the same text: each character is read once.
    if (isWhole) readTo = end
    if (isWhole || !parts.some(isSecret)) continue
    found.push(...parts.map((part) => ({ ...part, type, ...(!isSecret(part) && { rest: true as const }) })))
  }
  return found
}

// ---- Private keys ----

const KEY_HEADER = /-----BEGIN [A-Z0-9 ]{0,64}PRIVATE KEY( BLOCK)?-----/g
const NEXT_MARKER = /-----(?:BEGIN |(END [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)?-----))/g
/**
 * From the end of a line of a key to the start of the next: a line end, maybe with what code puts around a string
 * (`\n' +`, `',`) and with the mark of a diff or a quotation or a line number, or the `\n` of a string of code or JSON.
 */
const ESCAPED_LINE_END = String.raw`(?:\\{1,8}r)?\\{1,8}n`
const LINE_END = String.raw`["'${'`'}]?[ \t]{0,64}[+,.;\\]?[ \t]{0,64}\r{0,2}\n(?:[ \t]{0,8}[0-9]{1,6}[\t:|\u2192])?[ \t>+*|-]{0,64}["'${'`'}]?`
const KEY_LINE_END = new RegExp(`(?:${ESCAPED_LINE_END})?${LINE_END}|${ESCAPED_LINE_END}`, 'y')
/** A header inside a key block: of an encrypted PEM key, and of a PGP block. */
const PEM_FIELD = /(?:Proc-Type|DEK-Info): [^\n\\"'`]{0,256}/y
const PGP_FIELD = /(?:Version|Comment|Hash|Charset|MessageID): [^\n\\"'`]{0,256}/y
/** Base64, also with the `\/` JSON may write for `/`. */
const BASE64_RUN = /[A-Za-z0-9+/=]*(?:\\{1,8}\/[A-Za-z0-9+/=]*)*/y
const LONG_BASE64 = /[A-Za-z0-9+/=](?:[A-Za-z0-9+/=]|\\{1,8}\/){39}/g
/** How far from the header, or from the piece before it, the next piece of a key may stand. */
const KEY_GAP = 500
/** What may stand after a short last line of a key: the line's end, or a quote, `\n` or an ellipsis. */
const AFTER_KEY_LINE = /[ \t]{0,64}(?:$|[\r\n\\"'`\u2026]|\.\.\.)/y
/** `Please`, `EOF`, `src/main`: words, not a piece of base64. */
const PLAIN_WORDS = /^(?:(?:[A-Z]?[a-z]+|[A-Z]+)(?:\/|$))+$/

/** Whether `pattern`, a sticky one, matches at `at`. */
function matchesAt(text: string, pattern: RegExp, at: number): boolean {
  pattern.lastIndex = at
  return pattern.test(text)
}

/** Whether a long run is base64 of a key, not a git SHA or a path. */
const readsAsKey = (run: string): boolean => /[a-z]/.test(run) && /[A-Z]/.test(run) && /[0-9+]|[A-Z]{3}/.test(run)

/**
 * Whether the base64 from `start` to `end` is a line of a key, where one is due. A long run is; a shorter one with a digit
 * or two capitals together; a few characters, the cut last line, only at the end of
 * their line (`mayBeShort`).
 */
function isKeyLine(text: string, start: number, end: number, mayBeShort: boolean): boolean {
  if (end - start >= 40) return true
  const run = text.slice(start, end)
  if (run === '' || PLAIN_WORDS.test(run)) return false
  return (run.length >= 16 && /[0-9]|[A-Z]{2}/.test(run)) || (mayBeShort && matchesAt(text, AFTER_KEY_LINE, end))
}

/**
 * The end of the lines of base64, and of the fields before them, that follow `start`: the end of a private key header,
 * or, with `inBody`, of a piece of its key. `start` itself when none does.
 */
function keyLinesEnd(text: string, start: number, pgp: boolean, inBody: boolean): number {
  let end = start
  for (;;) {
    let at = end
    let onNewLine = false
    // An empty line stands before the body only.
    while (matchesAt(text, KEY_LINE_END, at) && !(inBody && onNewLine)) {
      at = KEY_LINE_END.lastIndex
      onNewLine = true
    }
    if (!onNewLine) at = readOn(text, end, /[ \t]{0,64}/y)
    const field = inBody || !onNewLine ? undefined : [PEM_FIELD, ...(pgp ? [PGP_FIELD] : [])].find((each) => matchesAt(text, each, at))
    if (field) {
      end = field.lastIndex
      continue
    }
    const last = readOn(text, at, BASE64_RUN)
    if (!isKeyLine(text, at, last, onNewLine || inBody)) return end
    end = last
    inBody = true
  }
}

/** The start of the next long piece of base64 after `from`, at most KEY_GAP further and before `limit`; -1 for none. */
function nextKeyPiece(text: string, from: number, limit: number): number {
  for (const { 0: run, index } of text.slice(from, Math.min(limit, from + KEY_GAP + 40)).matchAll(LONG_BASE64)) {
    if (readsAsKey(run)) return from + index
  }
  return -1
}

/**
 * `gap`, the text between two lines of a key, as a pattern for the next one: another word where one has a digit (a line
 * number, a time, a commit) and as many spaces as it takes.
 */
function sameGap(gap: string): RegExp {
  const source = gap.replace(/\w+|[ \t]+|[^\w\s]/g, (part) => (/^\w/.test(part) ? (/\d/.test(part) ? '\\w{1,64}' : part) : /\s/.test(part) ? '[ \\t]{1,64}' : `\\${part}`))
  return new RegExp(source, 'y')
}

/**
 * The end of a key that has no end line, from the end of its header to at most `limit`. Its lines may carry any prefix
 * (`2-`, `web-1 | `, a timestamp) and have a cut (`[...]`) between them: the key goes on to the last long piece of base64,
 * and from there over shorter ones with the same text between them. `start` itself when no key follows the header: it is
 * named in a sentence or in code.
 */
function keyBodyEnd(text: string, start: number, limit: number, pgp: boolean): number {
  let end = keyLinesEnd(text, start, pgp, false)
  let gap: string | null = null
  for (let piece = nextKeyPiece(text, end, limit); piece !== -1; piece = nextKeyPiece(text, end, limit)) {
    if (gap === null || piece - end < gap.length) gap = text.slice(end, piece)
    end = keyLinesEnd(text, readOn(text, piece, BASE64_RUN), pgp, true)
  }
  if (!gap) return end
  const between = sameGap(gap)
  while (matchesAt(text, between, end)) {
    const at = between.lastIndex
    const last = readOn(text, at, BASE64_RUN)
    if (last === at || PLAIN_WORDS.test(text.slice(at, last)) || !(gap.startsWith(text.slice(last, last + 2)) || matchesAt(text, AFTER_KEY_LINE, last))) break
    end = last
  }
  return end
}

/**
 * PEM private keys and PGP private key blocks (gitleaks private-key): up to the end line, or without one, before the
 * next block or the end of the text, as far as the text reads as a key.
 */
function findPrivateKeys(text: string): Found[] {
  const found: Found[] = []
  const header = new RegExp(KEY_HEADER.source, 'g')
  const marker = new RegExp(NEXT_MARKER.source, 'g')
  for (let match = header.exec(text); match; match = header.exec(text)) {
    const bodyStart = header.lastIndex
    marker.lastIndex = bodyStart
    const next = marker.exec(text)
    const end = next?.[1] !== undefined ? marker.lastIndex : keyBodyEnd(text, bodyStart, next?.index ?? text.length, match[1] !== undefined)
    if (end > bodyStart) found.push({ start: match.index, end, type: 'PRIVATE_KEY' })
    header.lastIndex = end
  }
  return found
}

// ---- Finance ----

const IBAN = /(?<![A-Za-z0-9])[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?(?![A-Za-z0-9])/dg

/** IBANs with right check digits. The pattern may take in the next word, so a candidate is cut back to its longest valid prefix. */
function findIbans(text: string): Found[] {
  const found: Found[] = []
  for (const match of text.matchAll(IBAN)) {
    const start = match.index
    for (let end = start + match[0].length; end - start >= 15; end = text.lastIndexOf(' ', end - 1)) {
      if (isIban(text.slice(start, end))) {
        found.push({ start, end, type: 'IBAN' })
        break
      }
    }
  }
  return found
}

const CARD_NUMBER =
  /(?<![0-9A-Za-z])(?:[0-9]{13,19}|[0-9]{4}([ -])[0-9]{4}\1[0-9]{4}\1[0-9]{1,7}|[0-9]{4}([ -])[0-9]{6}\2[0-9]{4,5})(?![0-9A-Za-z])/g

/** A number with a `+` up to the place where a card starts: at most 15 digits with their separators. */
const PLUS_BEFORE = /\+[1-9][0-9 .()\u00a0\u202f\u2011-]{0,40}$/

/** Whether a phone with a country code ends right before `start`. */
function isBehindPhone(text: string, start: number): boolean {
  const run = PLUS_BEFORE.exec(text.slice(Math.max(0, start - 42), start))?.[0]
  if (run === undefined) return false
  return !hasDigit(text.slice(phoneEnd(text, start - run.length, run, start), start))
}

/**
 * Card numbers. Digits that make none are passed over whole, but for a card right behind a phone, whose last groups they may
 * be (`+44 7700 900123 4111 1111 …`): in a row of any numbers some four groups have the sum of a card too often.
 */
function findCards(text: string): Found[] {
  const found: Found[] = []
  const pattern = new RegExp(CARD_NUMBER.source, 'g')
  let passed = 0
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const inPassed = match.index < passed
    if (isCard(match[0]) && (!inPassed || isBehindPhone(text, match.index))) found.push({ start: match.index, end: pattern.lastIndex, type: 'CARD' })
    else {
      if (!inPassed) passed = pattern.lastIndex
      pattern.lastIndex = match.index + 1
    }
  }
  return found
}

// ---- Contacts ----

/** A phone in groups of 2 to 4 digits after the first one, with a country code or without. */
const PHONE_IN_GROUPS = byPattern(
  'PHONE',
  /(?<![A-Za-z0-9+_.-])(?:\+[0-9]{1,3}[ .-]?)?(?:\([0-9]{2,5}\)[ .-]?)?[0-9]{2,5}(?:[ .-][0-9]{2,4}){1,4}(?![0-9]|[.-][0-9])/dg,
  0,
  isPhone,
)
/** What may stand between two groups of a phone: a space, one that does not break, a full stop, a hyphen. */
const PHONE_SPACE = String.raw`[ .\u00a0\u202f\u2011-]`
/**
 * `+` and groups of digits, a group in brackets among them: `+14155550132`, `+33 6 12 34 56 78`, `+44 (0)20 7946 0958`. Not
 * after a letter, a digit or a bracket, as in the sum `f(x)+1234567890`, but after the mark of a line of a diff. Nothing has to
 * follow it, so each character is read once; phoneEnd says how much of it is a phone.
 */
const INTERNATIONAL = new RegExp(
  String.raw`(?:(?<![\w+)\]$\u20ac\u00a3])|(?<=(?:^|\n)[+-]))\+[1-9][0-9]*(?:${PHONE_SPACE}?\([0-9]{1,5}\)${PHONE_SPACE}?[0-9]+|${PHONE_SPACE}[0-9]+)*`,
  'g',
)
/** A group that starts a date or a time: `+79123456789 2026-12-28 05:30`. */
const DATE_OR_TIME = /^(?:\d{4}-\d\d-\d\d(?!\d)|\d{1,2}:\d)/
/** What stands after a number that is no phone: a name goes on (not an extension, `x12`), or a unit or a currency follows. */
const AFTER_NO_PHONE = /^(?:(?!x\d|ext)[a-z_]|[ \u00a0]?(?:[%$\u20ac\u00a3\u20bd]|(?:usd|eur|rub|gbp|ms|bytes|tokens)\b))/i
/** The country codes in use. The number `4294967295` starts with none of them. */
const COUNTRY =
  /^(?:1|7|2(?:0|7|1[12368]|[2-46]\d|5[0-8]|9[01789])|3(?:[0-469]|[57]\d|8[0-35-79])|4(?:[013-9]|2[013])|5(?:[1-8]|[09]\d)|6(?:[0-6]|7[02-9]|8[0-35-9]|9[0-2])|8(?:[1246]|5[02356]|7[08]|8[0-368])|9(?:[0-58]|6[0-8]|7[0-79]|9[2-68]))/
/** The offset of a time zone after a time: `05:30 +1200 1234567`. */
const ZONE = /^\+1[0-4](?:00|15|30|45)(?!\d)/
const TIME_BEFORE_ZONE = /(?:\d|GMT|UTC) ?$/
/** One full stop and nothing else between the digits is a decimal number: `+3.1415926535`. */
const DECIMAL = /^\+\d+\.\d+$/
/** As many digits at once are the end of a phone: what stands behind them is another number. */
const LONG_GROUP = 7

/** Whether `digits`, with their country code, may be a phone: 10 to 15 of them, a code in use, and 11 with the code 1 or 7, so no time in seconds or milliseconds. */
const isInternational = (digits: string): boolean =>
  digits.length >= 10 && digits.length <= 15 && COUNTRY.test(digits) && (digits.startsWith('1') ? /^1[2-9]\d{9}$/.test(digits) : !digits.startsWith('7') || digits.length === 11)

/** The end of the phone that `run`, a match of INTERNATIONAL at `start`, begins with, at most `limit`; `start` when it is none. */
function phoneEnd(text: string, start: number, run: string, limit: number): number {
  if (ZONE.test(run) && TIME_BEFORE_ZONE.test(text.slice(Math.max(0, start - 4), start))) return start
  let digits = ''
  let end = start
  for (const { 0: read, 1: group = '', index } of run.matchAll(/[^0-9]+([0-9]+)/g)) {
    const at = start + index + read.length
    if (at > limit) break
    if (digits !== '' && DATE_OR_TIME.test(text.slice(at - group.length, at + 7))) break
    digits += group
    if (digits.length > 15) break
    const isDecimal = group.length >= LONG_GROUP && /^\.\d/.test(text.slice(at, at + 2))
    if (isInternational(digits) && !isDecimal && !AFTER_NO_PHONE.test(text.slice(at, at + 8))) end = at
    if (group.length >= LONG_GROUP && digits.length >= 10) break
  }
  return DECIMAL.test(text.slice(start, end)) ? start : end
}

const CARD: Detector = { type: 'CARD', find: findCards }
// The local part has at most 64 characters (RFC 5321), a label at most 63: the bounds keep the search linear.
const EMAIL = byPattern('EMAIL', /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,63}(?![A-Za-z0-9-])/dg)
const IP = byPattern(
  'IP',
  /(?<![0-9.])(?:(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])(?![0-9]|\.[0-9])/dg,
  0,
  (value) => !value.startsWith('127.') && value !== '0.0.0.0',
)

/** What may be a name of a host: a run of letters, digits, dots and hyphens from its start on. */
const HOST_RUN = /(?<![A-Za-z0-9.-])[a-z0-9][a-z0-9.-]*/gi
const INTERNAL_DOMAIN = /\.(?:internal|intranet|intra|corp|lan|local|home\.arpa)$/i

/**
 * The hosts of internal domains. The labels are checked here and not in one expression: on five long ones that one ran out of
 * stack in Hermes, the engine of the phone app, and the whole search failed (worfy-mobile ticket 01).
 */
function findHosts(text: string): Found[] {
  const found: Found[] = []
  for (const { 0: run, index: start } of text.matchAll(HOST_RUN)) {
    // The name ends at a dot with no letter or digit behind it: the full stop of a sentence.
    const dot = run.search(/\.(?![a-z0-9])/i)
    const host = dot < 0 ? run : run.slice(0, dot)
    if (INTERNAL_DOMAIN.test(host) && host.split('.').every((label) => label.length <= 63 && !label.endsWith('-'))) found.push({ start, end: start + host.length, type: 'HOST' })
  }
  return found
}

/**
 * The cards, emails and addresses of `text` for the phones, which are found before them and take nothing of theirs:
 * `+34 612 345 678 4111 1111 1111 1111`, `89123456789@example.com`. Asked for places in the order of the text.
 */
function otherValues(text: string, bareEnd: BareEnd): (start: number, end: number) => Found[] {
  const all = [CARD, EMAIL, IP].flatMap((detector) => detector.find(text, bareEnd)).sort((a, b) => a.start - b.start)
  let next = 0
  return (start, end) => {
    while (next < all.length && (all[next]?.end ?? 0) <= start) next++
    const over: Found[] = []
    for (let at = next; at < all.length && (all[at]?.start ?? end) < end; at++) {
      const one = all[at]
      if (one !== undefined && one.end > start) over.push(one)
    }
    return over
  }
}

/**
 * The starts of the lines `+123…` of `text` that are lines of a diff, so their `+` belongs to no number: in a hunk (from its
 * `@@ -1,2 +1,3 @@` on), or beside other changed lines, one of which is an added line of no number or a removed number.
 */
function changedNumbers(text: string): Set<number> {
  const changed = new Set<number>()
  let inHunk = false
  let numbers: number[] = []
  let isDiff = false
  for (let at = 0; at <= text.length; ) {
    const next = text.indexOf('\n', at)
    const end = next === -1 ? text.length : next
    const mark = text[at] ?? ''
    if (text.startsWith('@@ -', at)) inHunk = true
    else if (end > at && !' +-\\\r'.includes(mark)) inHunk = false
    if (end > at && (mark === '+' || mark === '-')) {
      const isNumber = hasDigit(text[at + 1] ?? '')
      if (inHunk || isNumber === (mark === '-')) isDiff = true
      if (isNumber && mark === '+') numbers.push(at)
    } else {
      if (isDiff) for (const each of numbers) changed.add(each)
      numbers = []
      isDiff = false
    }
    at = end + 1
  }
  if (isDiff) for (const each of numbers) changed.add(each)
  return changed
}

/**
 * A phone with no `+`: with the 8 or 7 of Russia before its ten digits (`89123456789`, `8(912)345-67-89`), or with the code of
 * Ukraine or Belarus. Of no other country: a number of bytes or an id looks the same (17179869184).
 */
const NO_PLUS = new RegExp(
  String.raw`(?<![\w.+-]|\d,)(?:[78]${PHONE_SPACE}?(?:\([3489][0-9]{2}\)|[3489][0-9]{2})${PHONE_SPACE}?[0-9]{3}${PHONE_SPACE}?[0-9]{2}${PHONE_SPACE}?[0-9]{2}|380[3-9][0-9]{8}|375[1-4][0-9]{8})(?![\w-]|\.\d)`,
  'g',
)

/**
 * Phones with a country code, in any form (worfy-polish ticket 532), each with what PHONE_IN_GROUPS reads of it. They stand
 * before the card numbers: some of these digits have the sum of one too. A phone ends before another value that starts in it
 * (otherValues), and an email or an address that starts with it, or a longer card, is no phone.
 */
function findCodedPhones(text: string, bareEnd: BareEnd): Found[] {
  const found: Found[] = []
  let changed: Set<number> | null = null
  let others: ReturnType<typeof otherValues> | null = null
  for (const { 0: run, index: start } of text.matchAll(INTERNATIONAL)) {
    if (phoneEnd(text, start, run, text.length) === start) continue
    const over = (others ??= otherValues(text, bareEnd))(start, start + run.length)
    // The `+` is a part of an email, and stands right before the digits of a card or an address.
    const inside = over.find((other) => other.start > start + 1)
    const end = phoneEnd(text, start, run, inside?.start ?? text.length)
    if (end === start || over.some((other) => other.start <= start + 1 && (other.type !== 'CARD' || other.end > end))) continue
    if ((start === 0 || text[start - 1] === '\n') && (changed ??= changedNumbers(text)).has(start)) continue
    found.push({ start, end, type: 'PHONE' })
  }
  others = null
  for (const { 0: phone, index: start } of text.matchAll(NO_PLUS)) {
    const end = start + phone.length
    if ((others ??= otherValues(text, bareEnd))(start, end).length === 0) found.push({ start, end, type: 'PHONE' })
  }
  if (found.length === 0) return []
  const free = otherValues(text, bareEnd)
  const inGroups = PHONE_IN_GROUPS.find(text, bareEnd).filter(({ start, end }) => free(start, end).length === 0)
  const known = new Map(inGroups.map(({ start, end }) => [start, end]))
  return joinFinds(inGroups, found).filter(({ start, end }) => known.get(start) !== end)
}

// ---- People: keywords in English and in Russian (written as escapes: code is ASCII) ----

const RU_UPPER = '[\\u0410-\\u042f\\u0401]'
const RU_LOWER = '[\\u0430-\\u044f\\u0451-]'
/** ul. | ulitsa | pr-t | prospekt | per. | nab. — the kinds of Russian streets. */
const RU_STREET = '(?:\\u0443\\u043b\\.|\\u0443\\u043b\\u0438\\u0446\\u0430|\\u043f\\u0440-\\u0442|\\u043f\\u0440\\u043e\\u0441\\u043f\\u0435\\u043a\\u0442|\\u043f\\u0435\\u0440\\.|\\u043d\\u0430\\u0431\\.)'
/** d. (house), kv. (flat), ofis (office). */
const RU_HOUSE = '\\u0434\\.'
const RU_FLAT = '(?:\\u043a\\u0432\\.|\\u043e\\u0444\\u0438\\u0441)'
/** pasport | INN | SNILS: the letters themselves, not escapes of the expression, for anyCase. */
const RU_DOCUMENT = '\u043f\u0430\u0441\u043f\u043e\u0440\u0442|\u0418\u041d\u041d|\u0421\u041d\u0418\u041b\u0421'
/** The older shapes of o, s and t in Cyrillic, which `(?i:...)` takes for the same letters. */
const OLDER_SHAPES: Readonly<Record<string, string>> = { '\u043e': '\u1c82', '\u0441': '\u1c83', '\u0442': '\u1c84\u1c85' }
/**
 * The words of DOCUMENT in any case of their letters, as `(?i:...)` takes them: Hermes, the engine of the phone app, does not
 * know it (scripts/hermes-check.mjs). A new word may need more: `(?i:...)` takes three forms or more of the Cyrillic letters
 * with an older shape at U+1C80-1C88 (ve, de and the hard sign besides those above) and of many Greek ones, such as sigma.
 * The German sharp s has one form there, and its capital here, `SS`, would take an `S` too.
 */
const anyCase = (words: string): string =>
  words.replace(/\p{L}/gu, (letter) => `[${letter.toUpperCase()}${letter.toLowerCase()}${OLDER_SHAPES[letter.toLowerCase()] ?? ''}]`)
/** data rozhdeniya | d.r. | rodilsya | rodilas'. */
const RU_BIRTH = '\\u0434\\u0430\\u0442\\u0430 \\u0440\\u043e\\u0436\\u0434\\u0435\\u043d\\u0438\\u044f|\\u0434\\.\\u0440\\.|\\u0440\\u043e\\u0434\\u0438\\u043b(?:\\u0441\\u044f|\\u0430\\u0441\\u044c)'
const NOT_A_LETTER_BEFORE = '(?<![A-Za-z\\u0400-\\u04ff])'

/** A month in words, in English and in Russian (yanvarya … dekabrya). */
const MONTH =
  '(?:(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)[a-z]{0,6}\\.?|(?:\\u044f\\u043d\\u0432|\\u0444\\u0435\\u0432|\\u043c\\u0430|\\u0430\\u043f\\u0440|\\u0438\\u044e|\\u0430\\u0432\\u0433|\\u0441\\u0435\\u043d|\\u043e\\u043a\\u0442|\\u043d\\u043e\\u044f|\\u0434\\u0435\\u043a)[\\u0430-\\u044f]{1,6})'
const DAY = '[0-9]{1,2}(?:st|nd|rd|th)?'
const DATE = `[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{4}-[0-9]{2}-[0-9]{2}|${DAY}(?: of)? ${MONTH},? [0-9]{4}|${MONTH} ${DAY},? [0-9]{4}`

const DOCUMENT = `${NOT_A_LETTER_BEFORE}(?:${anyCase(`passport|SSN|tax id|${RU_DOCUMENT}`)})`
const DOCUMENT_OF_DIGITS = byPattern('DOCUMENT', new RegExp(`${DOCUMENT}[^0-9\\n]{0,30}([0-9][0-9 -]{5,16}[0-9])`, 'dg'), 1)
/** `AB1234567`, `AB 123456`, `C01X00T47`: capital letters before the digits, or among at least five of them. */
const DOCUMENT_WITH_LETTERS = byPattern(
  'DOCUMENT',
  new RegExp(
    `${DOCUMENT}[^0-9\\n]{0,30}?(?<![A-Za-z0-9\\u0400-\\u04ff])((?:[A-Z]{1,3}|[\\u0410-\\u042f]{1,3}) ?[0-9]{6,9}|(?=(?:[A-Z]{0,9}[0-9]){5})[A-Z0-9]{6,14})(?![A-Za-z0-9])`,
    'dg',
  ),
  1,
)
const findDocuments = (text: string, bareEnd: BareEnd): Found[] => joinFinds(DOCUMENT_OF_DIGITS.find(text, bareEnd), DOCUMENT_WITH_LETTERS.find(text, bareEnd))

/** The detectors in order of priority: when two finds overlap, the earlier one wins. */
const DETECTORS: readonly Detector[] = [
  { type: 'PRIVATE_KEY', find: findPrivateKeys },
  byPattern('API_KEY', KEY),
  // `sk-…` keys (Anthropic `sk-ant-…`, OpenAI `sk-proj-…`): a digit keeps a branch such as `sk-learn-upgrade-for-models`.
  byPattern('API_KEY', /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/dg, 0, hasDigit),
  byPattern('TOKEN', /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/dg),
  byPattern('SECRET', /(?<![A-Za-z0-9_-])hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9+/_-]{20,}/dg),
  byPattern('TOKEN', /\bBearer[ \t]{1,16}([A-Za-z0-9._~+/-]{16,}=*)/dgi, 1, hasDigit),
  byPattern('TOKEN', /\bBasic[ \t]{1,16}([A-Za-z0-9+/]{8,}={0,2})(?![A-Za-z0-9+/=])/dg, 1, isBase64Credential),
  byPattern(
    'TOKEN',
    /\bauthorization[ \t]{0,16}[:=][ \t]{0,16}["']?(?:(?:basic|bearer|token|digest)[ \t]{1,16})?([^\s'"`,;]{8,})/dgi,
    1,
    (value) => plausibleSecret(value) && hasDigit(value),
    true,
  ),
  // The passwords of the URLs with no user come after all these (findCommandForms).
  { type: 'PASSWORD', find: (text) => findUrlPasswords(text, true) },
  { type: 'PASSWORD', find: findUserPasswords },
  { type: 'PASSWORD', find: findMysqlPasswords },
  optionValues('PASSWORD', 'password|passwd'),
  // Not SECRET, the type of a piece hidden by hand: a word given as a token is not looked for elsewhere (HistoryMasker).
  optionValues('TOKEN', 'token'),
  optionValues('SECRET', 'secret|api-key|apikey'),
  { type: 'SECRET', find: findAssignments },
  { type: 'IBAN', find: findIbans },
  { type: 'PHONE', find: findCodedPhones },
  CARD,
  EMAIL,
  IP,
  { type: 'HOST', find: findHosts },
  PHONE_IN_GROUPS,
  { type: 'DOCUMENT', find: findDocuments },
  byPattern(
    'BIRTH_DATE',
    new RegExp(`${NOT_A_LETTER_BEFORE}(?:date of birth|DOB|born(?: on)?|birthday|${RU_BIRTH})[^0-9\\n]{0,6}(${DATE})`, 'dgi'),
    1,
  ),
  byPattern(
    'ADDRESS',
    /(?<![0-9])[0-9]{1,5} (?:[A-Z][a-z]{1,40} ){1,3}(?:Street|Avenue|Road|Lane|Boulevard|Drive|Way|Court|Place|Terrace|(?:St|Ave|Rd|Ln|Blvd|Dr|Ct|Pl)\.?)(?:, [A-Z][a-z]{1,40})?(?![A-Za-z])/dg,
  ),
  byPattern(
    'ADDRESS',
    new RegExp(
      `${RU_STREET} ?${RU_UPPER}${RU_LOWER}{1,40}(?: ${RU_UPPER}${RU_LOWER}{1,40})?,? ?(?:${RU_HOUSE} ?)?[0-9]{1,5}${RU_LOWER}?(?:,? ?${RU_FLAT} ?[0-9]{1,5})?`,
      'dg',
    ),
  ),
  byPattern('UUID', /(?<![0-9A-Fa-f-])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9A-Fa-f-])/dgi),
  byPattern('HEX', /(?<![0-9A-Za-z])[0-9a-f]{20,}(?![0-9A-Za-z])/dgi, 0, (value) => /[a-f]/i.test(value) && hasDigit(value)),
]

/** Detectors of Secrets that only add to the finds of the others: what they read past one is a find of its own (findValues). */
const ADDING_DETECTORS: readonly Detector[] = [
  { type: 'SECRET', find: findLineAssignments },
  { type: 'SECRET', find: findDeclarations },
  { type: 'SECRET', find: findDefines },
  { type: 'PASSWORD', find: findUrlRests },
  optionValues('PASSWORD', 'db-password', true),
  optionValues('TOKEN', '(?:access|api|auth)-token', true),
  optionValues('SECRET', 'client-secret', true),
  { type: 'SECRET', find: findAroundSubstitutions },
]

/** The values of command-forms.ts. They only widen or add to the finds of DETECTORS (findValues). */
function findCommandForms(text: string, bareEnd: BareEnd): Found[] {
  const found = findUrlPasswords(text, false)
  /** `mayBeBare`: the value of the pattern is cut where it ends, unless a quote opens it or its user before it. */
  const add = (pattern: RegExp, typeOf: (value: string, name: string, before: string, end: number) => ValueType | null, mayBeBare = false): void => {
    for (const { indices, groups, index } of execAll(text, pattern)) {
      const span = indices?.groups?.value
      const type = span ? typeOf(groups?.value ?? '', groups?.name ?? '', text.slice(Math.max(0, index - 8), index), span[1]) : null
      if (!span || !type) continue
      const bare = mayBeBare && !/["'](?:[^\s:'"]{1,128}:)?$/.test(text.slice(Math.max(index, span[0] - 130), span[0]))
      const end = bare ? bareEnd(span[0], span[1]) : span[1]
      if (end !== null && !isNameAt(text, span[0], end, bare)) found.push({ start: span[0], end, type })
    }
  }
  const password = (value: string): ValueType | null => (isLiteral(value) ? 'PASSWORD' : null)
  add(MYSQL_QUOTED_PASSWORD, password)
  for (const pattern of [CURL_PASSWORD, CURL_PROXY_PASSWORD, ...(namesTool(text) ? [TOOL_PASSWORD] : [])]) add(pattern, password, true)
  add(AUTHORIZATION_SCHEME, (value) => (value.length >= 8 && plausibleSecret(value) && hasDigit(value) ? 'TOKEN' : null), true)
  // A quoted text with spaces is a caption, as in findAssignments.
  for (const pattern of JSON_VALUES) {
    add(pattern, (value, name, before, end) =>
      plausibleSecret(value, true) && !/\s/.test(value) && !isNameOrFolder(name, value) && !isWordPass(name, value, true, false, before) && !isInUnion(text, end, value)
        ? secretType(name, false)
        : null,
    )
  }
  for (const { whole } of ESCAPED_VALUES) {
    add(whole, (value, name) => {
      const environment = name === name.toUpperCase()
      return plausibleSecret(value, true) && (environment || !/\s/.test(value)) ? secretType(name, environment) : null
    })
  }
  return found
}

/**
 * `found` (none overlapping) in text order, joined with `more`: finds that overlap become one, so nothing of `found`
 * is lost.
 */
function joinFinds(found: readonly Found[], more: readonly Found[]): Found[] {
  const joined: Found[] = []
  for (const find of [...found, ...more].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = joined.at(-1)
    if (!last || find.start >= last.end) joined.push({ ...find })
    else if (find.end > last.end) last.end = find.end
  }
  return joined
}

/** What stands after a value, not a piece of one: `;`, `.`, `)/`. */
const MARKS_ONLY = /^[,;&|)}\]>/.:!\u2026]*$/

/**
 * `found` without what runs in the values of a command line (partsOf in value-end.ts): `rm` of `DB_PASSWORD=x1y2;rm -rf .` stays
 * in sight. What stands behind a substitution in a value is a rest of it. Nothing is cut from a value that `knownAt` tells.
 */
export function withoutCommands<T extends Found>(text: string, found: readonly T[], knownAt?: KnownAt): T[] {
  return found.flatMap((find): T[] => {
    const { start, end, type } = find
    if (VALUE_TYPES[type] !== 'secrets' || type === 'PRIVATE_KEY') return [find]
    const parts = valueParts(text, start, end, knownAt)
    if (parts.length === 1 && parts[0]?.start === start && parts[0].end === end) return [find]
    return parts
      .filter((part) => !MARKS_ONLY.test(text.slice(part.start, part.end)))
      .map((part) => ({ ...find, start: part.start, end: part.end, ...(part.start > start && { rest: true as const }) }))
  })
}

/** The parts of `more` that no flag of `taken` covers, each a find, a `rest` when it is not the whole; their flags are set. */
export function untakenParts(text: string, taken: Uint8Array, more: readonly Found[]): Found[] {
  const parts: Found[] = []
  for (const { start, end, type, rest } of more) {
    for (let at = start; at < end; at++) {
      const from = at
      while (at < end && taken[at] === 0) at++
      if (MARKS_ONLY.test(text.slice(from, at))) continue
      parts.push(from === start && at === end ? { start, end, type, ...(rest && { rest }) } : { start: from, end: at, type, rest: true })
      taken.fill(1, from, at)
    }
  }
  return parts
}

/** So many characters of an own word go into one pattern: RegExp refuses one of tens of thousands, with the word in its error. */
const PATTERN_LENGTH = 1000
const WORD_BEFORE = String.raw`(?<![\p{L}\p{N}_])`
const WORD_AFTER = String.raw`(?![\p{L}\p{N}_])`

/**
 * The Project's own words, each as a whole word in any case and any Unicode form; spaces inside an entry match any spaces. A
 * very long one is looked for by its start, and the rest of it is read on from there.
 */
function wordsIn(text: string, words: readonly string[]): Found[] {
  const found: Found[] = []
  for (const word of words) {
    const pieces = spellingPattern(word)
    if (pieces.length === 0) continue
    const isLast = (from: number): boolean => from + PATTERN_LENGTH >= pieces.length
    const source = (from: number): string => pieces.slice(from, from + PATTERN_LENGTH).join('') + (isLast(from) ? WORD_AFTER : '')
    const rests: RegExp[] = []
    const head = new RegExp(WORD_BEFORE + source(0), 'giu')
    for (let match = head.exec(text); match; match = head.exec(text)) {
      let end: number | null = head.lastIndex
      for (let from = PATTERN_LENGTH, at = 0; end !== null && from < pieces.length; from += PATTERN_LENGTH, at++) {
        const rest = (rests[at] ??= new RegExp(source(from), 'iuy'))
        end = matchesAt(text, rest, end) ? rest.lastIndex : null
      }
      if (end !== null) found.push({ start: match.index, end, type: 'WORD' })
      // The start of a long word may stand inside another start of it.
      head.lastIndex = end ?? match.index + 1
    }
  }
  return found
}

/** The own words of `text`, those with a character written as `%40` or `\u041a` too. */
function findWords(text: string, words: readonly string[]): Found[] {
  const plain = words.length > 0 ? decoded(text) : null
  const encoded = plain === null ? [] : wordsIn(plain.text, words).map((found) => ({ ...found, start: plain.at(found.start), end: plain.at(found.end) }))
  return [...wordsIn(text, words), ...encoded]
}

/**
 * The values of the enabled categories in `text`, in text order, none overlapping another. Of two finds that
 * overlap, a dump column's value (dumps.ts) wins, then the one of the earlier detector, then the longer one. A
 * placeholder ‹TYPE_N› is never part of a find. A find of command-forms.ts is joined with those it overlaps. One of
 * ADDING_DETECTORS leaves them as they are and takes the rest of its value: `DB_PASSWORD=ab12)cd` is `ab12` and `)cd`. The
 * table then has `ab12` alone too, and HistoryMasker finds it in a later text. The commands in a find are cut off first
 * (withoutCommands), but for a value that `knownAt` tells.
 */
export function findValues(text: string, categories: ReadonlySet<MaskingCategory>, ownWords: readonly string[], knownAt?: KnownAt): Found[] {
  const bareEnd = bareEnds(text)
  const detectors: readonly Detector[] = [...DETECTORS, { type: 'WORD', find: (all) => findWords(all, ownWords) }]
  const columns = findDumpValues(text)
    .filter(({ start, end, type }) => categories.has(VALUE_TYPES[type]) && !(VALUE_TYPES[type] === 'secrets' && isNameOfSecret(text.slice(start, end))))
    .map((found) => ({ ...found, rank: -1 }))
  const candidates: (Found & { rank: number })[] = columns.concat(
    detectors.flatMap((detector, rank) =>
      categories.has(VALUE_TYPES[detector.type]) ? withoutCommands(text, detector.find(text, bareEnd), knownAt).map((found) => ({ ...found, rank })) : [],
    ),
  )
  // `Kq9x@7Wz2@db.example.com` of a URL has no email in it: of `7Wz2@db.example.com` the part from the `@` on is left, a rest.
  const closing = new Set(categories.has('secrets') ? urlPasswords(text).flatMap(({ first, end }) => (first < end ? [end] : [])) : [])
  for (const email of closing.size > 0 ? candidates.filter(({ type }) => type === 'EMAIL') : []) {
    const at = text.indexOf('@', email.start)
    if (closing.has(at)) Object.assign(email, { start: at, rest: true })
  }
  candidates.sort((a, b) => a.rank - b.rank || b.end - b.start - (a.end - a.start) || a.start - b.start)

  // One flag per character of the text: taken by a placeholder or a kept find. A list of spans would be compared with
  // every kept find, quadratic on a text of thousands of finds.
  const taken = new Uint8Array(text.length)
  for (const match of text.matchAll(PLACEHOLDER)) taken.fill(1, match.index, match.index + match[0].length)
  const forms = categories.has('secrets') ? withoutCommands(text, findCommandForms(text, bareEnd), knownAt).filter(({ start, end }) => !taken.subarray(start, end).includes(1)) : []
  const found: Found[] = []
  for (const { start, end, type, rest } of candidates) {
    if (taken.subarray(start, end).includes(1)) continue
    taken.fill(1, start, end)
    found.push({ start, end, type, ...(rest && { rest }) })
  }
  const joined = joinFinds(found, forms)
  if (!categories.has('secrets')) return joined
  for (const { start, end } of joined) taken.fill(1, start, end)
  const more = withoutCommands(
    text,
    ADDING_DETECTORS.flatMap((detector) => detector.find(text, bareEnd)),
    knownAt,
  )
  return [...joined, ...untakenParts(text, taken, more)].sort((a, b) => a.start - b.start)
}
