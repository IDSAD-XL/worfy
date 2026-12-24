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
import { type MaskingCategory, VALUE_TYPES, type ValueType } from './categories'
import {
  AUTHORIZATION_SCHEME,
  COMMAND_START,
  CURL_PASSWORD,
  CURL_PROXY_PASSWORD,
  ESCAPED_VALUES,
  JSON_VALUES,
  MYSQL_QUOTED_PASSWORD,
  URL_WITHOUT_USER,
} from './command-forms'
import { findDumpValues } from './dumps'
import { PLACEHOLDER } from './placeholders'

/** A value found in a text: `text.slice(start, end)`. */
export interface Found {
  start: number
  end: number
  type: ValueType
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
function byPattern(type: ValueType, pattern: RegExp, group = 0, ok?: (value: string) => boolean, bare = false): Detector {
  return {
    type,
    find(text, bareEnd) {
      const found: Found[] = []
      for (const match of text.matchAll(pattern)) {
        const span = match.indices?.[group]
        if (!span) continue
        const [start, last] = span
        if (last <= start || (ok && !ok(text.slice(start, last)))) continue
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
 * placeholder in brackets (`[REDACTED]`, `(none)`).
 */
const REFERENCE_PART = String.raw`\$(?:[A-Za-z_]\w*|\d|[@*#?])|\$env:[A-Za-z_]\w*|\$\{[^{}]*\}|\$\([^()]*\)|\$?\{\{[^{}]*\}\}|#\{[^{}]*\}|\{[\w.]*\}|%[A-Za-z_]\w*%|%(?:\([A-Za-z_]\w*\))?[-+ 0#]*\d*(?:\.\d+)?[sdvqifxXeEgGurcbp]|%\{[\w.]*\}|<[A-Za-z][\w .-]*>|${'`'}[^${'`'}]*${'`'}|\[[^[\]]*\]|\([^()]*\)`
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

/** A mark of the sentence that may follow inline code; a straight quote ends a value before it. */
export const MARK_AFTER_CODE = String.raw`[.,:;!?*)\]|}>/\u2026\u2019\u201d\u00bb\u2013\u2014-]`
/** The end of inline code, with the marks after it: what `mysql -p` or `curl -u bob:` in backticks has in place of a value. */
const CLOSING_BACKTICK = new RegExp(`^\`+${MARK_AFTER_CODE}*$`)

/** Not a reference to a value. A value where a reference only starts or stands inside (`$ecr3t!x`, `%40dm1n`) is a literal. */
function isLiteral(value: string): boolean {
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
function bareEnds(text: string): BareEnd {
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

/** Words that stand where a secret would, in examples, types and empty settings. */
const NOT_A_SECRET = /^(?:null|none|nil|undefined|true|false|string|number|boolean|bool|any|unknown|object|str|int|bytes|required|optional|x{3,}|\*+|\.+)$/i
/** `config.webhookSecret`, `process.env.API_KEY`: an expression of code, not a value. */
const DOTTED_IDENTIFIER = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/

/**
 * Whether a value reads as code: brackets in a value without quotes (`os.environ["X"]`, `issueToken(a, b)`) or in a
 * quoted value with spaces, and a value without quotes that starts as an object, a type cast or a template
 * (`{value:`, `<string>x`). A quoted value that is wholly an index or a call (`"a[0]"`, `"f(x)"`) is code too. Other
 * brackets inside a quoted value without spaces (`"Ab(1)x9Z"`) are part of a password.
 */
function looksLikeCode(value: string, quoted: boolean): boolean {
  if (quoted) return (/\s/.test(value) && /[()[\]]/.test(value)) || /^[A-Za-z_][\w.]*(?:\[[^[\]]*\]|\([^()]*\))$/.test(value)
  return /[()[\]]/.test(value) || /^[{<`]/.test(value)
}

/** A value that may be a secret: a literal of four characters or more, not a word of code. */
function plausibleSecret(value: string, quoted = false): boolean {
  // `process.env.JWT_SECRET!`: the non-null assertion of TypeScript is no part of a value.
  const bare = value.replace(/!+$/, '')
  return value.length >= 4 && isLiteral(value) && !looksLikeCode(value, quoted) && !NOT_A_SECRET.test(bare) && !DOTTED_IDENTIFIER.test(bare)
}

const hasDigit = (value: string): boolean => /[0-9]/.test(value)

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

/** A phone has 10 to 15 digits and is not a date (`2026-11-30 08…`). */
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
function readOn(text: string, end: number, rest: RegExp): number {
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
 * `*PASSWORD*`, `*PWD`, an API, access or private key. Any `*_KEY` counts only in an environment line
 * (`NAME=value`): in code `cache_key` or `primary_key` is no secret.
 */
function secretType(name: string, environment: boolean): ValueType | null {
  const upper = name.toUpperCase().replace(/[.-]/g, '_')
  if (/PASSWORD|PASSWD|(?:^|_)PWD$/.test(upper)) return 'PASSWORD'
  if (upper.endsWith('TOKEN')) return 'TOKEN'
  if (upper.includes('SECRET') || /(?:API|ACCESS|PRIVATE|AUTH|SIGNING|ENCRYPTION|MASTER|LICENSE|CLIENT)_?KEY$/.test(upper)) return 'SECRET'
  return environment && upper.endsWith('_KEY') ? 'SECRET' : null
}

/** Whether the value of `name` is the name itself (`"password": "password"`) or the working folder of a shell (`PWD=/srv`). */
function isNameOrFolder(name: string, value: string): boolean {
  const plain = (text: string): string => text.replace(/[_.-]/g, '').toLowerCase()
  return plain(value) === plain(name) || (/^pwd$/i.test(name) && /^(?:[/~.]|[A-Za-z]:\\)/.test(value))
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
    if (!type || !span || !plausibleSecret(value, bare === undefined)) continue
    if (isNameOrFolder(name, value)) continue
    if (bare === undefined && !environment && /\s/.test(value)) continue // a caption or a sentence of code, not a secret
    if (bare !== undefined && !environment && /^[A-Za-z_]+$/.test(value.replace(/!+$/, ''))) continue // a type or a variable of code
    const end =
      bare !== undefined
        ? bareEnd(span[0], bare.length < BARE_LIMIT ? span[1] : readOn(text, span[1], BARE_REST))
        : quotedEnd(text, doubleQuoted !== undefined ? '"' : "'", span[0], span[1])
    if (end === null) continue
    found.push({ start: span[0], end, type })
    // A masked value is not read again for names: each character is read once.
    pattern.lastIndex = end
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
      if (last !== null) found.push({ start: span[0], end: last, type: 'PASSWORD' })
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
    if (span && last !== null) found.push({ start: start + span[0], end: last, type: 'PASSWORD' })
    // Another mysql word in the same command is an argument of this one.
    command.lastIndex = Math.max(end, start)
  }
  return found
}

/**
 * The value of `--password`, `--token` and the like (`names`): bare, or quoted whole and read on to its closing
 * quote past QUOTED_LIMIT, as in redactSecrets.
 */
function optionValues(type: ValueType, names: string): Detector {
  const source = String.raw`(?<![A-Za-z0-9-])--(?:${names})(?:=|[ \t]{1,64})(?:"([^"\n]{1,${QUOTED_LIMIT}})|'([^'\n]{1,${QUOTED_LIMIT}})|([^\s'"]+))`
  return {
    type,
    find(text, bareEnd) {
      const found: Found[] = []
      const pattern = new RegExp(source, 'dg')
      for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        const [, doubleQuoted, singleQuoted, bare] = match
        const span = match.indices?.[doubleQuoted !== undefined ? 1 : singleQuoted !== undefined ? 2 : 3]
        if (!span || !plausibleSecret(doubleQuoted ?? singleQuoted ?? bare ?? '', bare === undefined)) continue
        const end = bare !== undefined ? bareEnd(span[0], span[1]) : quotedEnd(text, doubleQuoted !== undefined ? '"' : "'", span[0], span[1])
        if (end === null) continue
        found.push({ start: span[0], end, type })
        pattern.lastIndex = end
      }
      return found
    },
  }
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

// ---- People: keywords in English and in Russian (written as escapes: code is ASCII) ----

const RU_UPPER = '[\\u0410-\\u042f\\u0401]'
const RU_LOWER = '[\\u0430-\\u044f\\u0451-]'
/** ul. | ulitsa | pr-t | prospekt | per. | nab. — the kinds of Russian streets. */
const RU_STREET = '(?:\\u0443\\u043b\\.|\\u0443\\u043b\\u0438\\u0446\\u0430|\\u043f\\u0440-\\u0442|\\u043f\\u0440\\u043e\\u0441\\u043f\\u0435\\u043a\\u0442|\\u043f\\u0435\\u0440\\.|\\u043d\\u0430\\u0431\\.)'
/** d. (house), kv. (flat), ofis (office). */
const RU_HOUSE = '\\u0434\\.'
const RU_FLAT = '(?:\\u043a\\u0432\\.|\\u043e\\u0444\\u0438\\u0441)'
/** pasport | INN | SNILS. */
const RU_DOCUMENT = '\\u043f\\u0430\\u0441\\u043f\\u043e\\u0440\\u0442|\\u0418\\u041d\\u041d|\\u0421\\u041d\\u0418\\u041b\\u0421'
/** data rozhdeniya | d.r. | rodilsya | rodilas'. */
const RU_BIRTH = '\\u0434\\u0430\\u0442\\u0430 \\u0440\\u043e\\u0436\\u0434\\u0435\\u043d\\u0438\\u044f|\\u0434\\.\\u0440\\.|\\u0440\\u043e\\u0434\\u0438\\u043b(?:\\u0441\\u044f|\\u0430\\u0441\\u044c)'
const NOT_A_LETTER_BEFORE = '(?<![A-Za-z\\u0400-\\u04ff])'

const DATE = '[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{4}-[0-9]{2}-[0-9]{2}'

/** The detectors in order of priority: when two finds overlap, the earlier one wins. */
const DETECTORS: readonly Detector[] = [
  // PEM private keys and PGP private key blocks (gitleaks private-key).
  byPattern('PRIVATE_KEY', /-----BEGIN [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)?-----|$)/dg),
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
  // `scheme://user:password@`. The scheme starts a word and is short, so the search is linear on a long line of letters.
  byPattern('PASSWORD', /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/[^\s/:@'"]{1,256}:([^\s/@'"]{1,256})@/dg, 1, isLiteral),
  { type: 'PASSWORD', find: findUserPasswords },
  { type: 'PASSWORD', find: findMysqlPasswords },
  optionValues('PASSWORD', 'password|passwd'),
  // Not SECRET, the type of a piece hidden by hand: a word given as a token is not looked for elsewhere (HistoryMasker).
  optionValues('TOKEN', 'token'),
  optionValues('SECRET', 'secret|api-key|apikey'),
  { type: 'SECRET', find: findAssignments },
  { type: 'IBAN', find: findIbans },
  byPattern(
    'CARD',
    /(?<![0-9A-Za-z])(?:[0-9]{13,19}|[0-9]{4}([ -])[0-9]{4}\1[0-9]{4}\1[0-9]{1,7}|[0-9]{4}([ -])[0-9]{6}\2[0-9]{4,5})(?![0-9A-Za-z])/dg,
    0,
    isCard,
  ),
  // The local part has at most 64 characters (RFC 5321), a label at most 63: the bounds keep the search linear.
  byPattern('EMAIL', /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,63}(?![A-Za-z0-9-])/dg),
  byPattern(
    'IP',
    /(?<![0-9.])(?:(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])(?![0-9]|\.[0-9])/dg,
    0,
    (value) => !value.startsWith('127.') && value !== '0.0.0.0',
  ),
  byPattern(
    'HOST',
    /(?<![A-Za-z0-9.-])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:internal|intranet|intra|corp|lan|local|home\.arpa)(?![A-Za-z0-9-]|\.[A-Za-z0-9])/dgi,
  ),
  byPattern(
    'PHONE',
    /(?<![A-Za-z0-9+_.-])(?:\+[0-9]{1,3}[ .-]?)?(?:\([0-9]{2,5}\)[ .-]?)?[0-9]{2,5}(?:[ .-][0-9]{2,4}){1,4}(?![0-9]|[.-][0-9])/dg,
    0,
    isPhone,
  ),
  byPattern('DOCUMENT', new RegExp(`${NOT_A_LETTER_BEFORE}(?:passport|SSN|tax id|${RU_DOCUMENT})[^0-9\\n]{0,30}([0-9][0-9 -]{5,16}[0-9])`, 'dgi'), 1),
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

/** The values of command-forms.ts. They only widen or add to the finds of DETECTORS (findValues). */
function findCommandForms(text: string, bareEnd: BareEnd): Found[] {
  const found: Found[] = []
  /** `mayBeBare`: the value of the pattern is cut where it ends, unless a quote opens it or its user before it. */
  const add = (pattern: RegExp, typeOf: (value: string, name: string) => ValueType | null, mayBeBare = false): void => {
    for (const { indices, groups, index } of text.matchAll(pattern)) {
      const span = indices?.groups?.value
      const type = span ? typeOf(groups?.value ?? '', groups?.name ?? '') : null
      if (!span || !type) continue
      const bare = mayBeBare && !/["'](?:[^\s:'"]{1,128}:)?$/.test(text.slice(Math.max(index, span[0] - 130), span[0]))
      const end = bare ? bareEnd(span[0], span[1]) : span[1]
      if (end !== null) found.push({ start: span[0], end, type })
    }
  }
  const password = (value: string): ValueType | null => (isLiteral(value) ? 'PASSWORD' : null)
  for (const pattern of [URL_WITHOUT_USER, MYSQL_QUOTED_PASSWORD]) add(pattern, password)
  for (const pattern of [CURL_PASSWORD, CURL_PROXY_PASSWORD]) add(pattern, password, true)
  add(AUTHORIZATION_SCHEME, (value) => (value.length >= 8 && plausibleSecret(value) && hasDigit(value) ? 'TOKEN' : null), true)
  // A quoted text with spaces is a caption, as in findAssignments.
  for (const pattern of JSON_VALUES) {
    add(pattern, (value, name) => (plausibleSecret(value, true) && !/\s/.test(value) && !isNameOrFolder(name, value) ? secretType(name, false) : null))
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

/** The Project's own words, each as a whole word in any case; spaces inside an entry match any spaces. */
function findWords(text: string, words: readonly string[]): Found[] {
  const found: Found[] = []
  for (const word of words) {
    const parts = word.trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0) continue
    const body = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
    for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, 'giu'))) {
      found.push({ start: match.index, end: match.index + match[0].length, type: 'WORD' })
    }
  }
  return found
}

/**
 * The values of the enabled categories in `text`, in text order, none overlapping another. Of two finds that
 * overlap, a dump column's value (dumps.ts) wins, then the one of the earlier detector, then the longer one. A
 * placeholder ‹TYPE_N› is never part of a find. A find of command-forms.ts is joined with those it overlaps.
 */
export function findValues(text: string, categories: ReadonlySet<MaskingCategory>, ownWords: readonly string[]): Found[] {
  const bareEnd = bareEnds(text)
  const detectors: readonly Detector[] = [...DETECTORS, { type: 'WORD', find: (all) => findWords(all, ownWords) }]
  const columns = findDumpValues(text)
    .filter((found) => categories.has(VALUE_TYPES[found.type]))
    .map((found) => ({ ...found, rank: -1 }))
  const candidates = columns.concat(
    detectors.flatMap((detector, rank) =>
      categories.has(VALUE_TYPES[detector.type]) ? detector.find(text, bareEnd).map((found) => ({ ...found, rank })) : [],
    ),
  )
  candidates.sort((a, b) => a.rank - b.rank || b.end - b.start - (a.end - a.start) || a.start - b.start)

  // One flag per character of the text: taken by a placeholder or a kept find. A list of spans would be compared with
  // every kept find, quadratic on a text of thousands of finds.
  const taken = new Uint8Array(text.length)
  for (const match of text.matchAll(PLACEHOLDER)) taken.fill(1, match.index, match.index + match[0].length)
  const forms = categories.has('secrets') ? findCommandForms(text, bareEnd).filter(({ start, end }) => !taken.subarray(start, end).includes(1)) : []
  const found: Found[] = []
  for (const { start, end, type } of candidates) {
    if (taken.subarray(start, end).includes(1)) continue
    taken.fill(1, start, end)
    found.push({ start, end, type })
  }
  return joinFinds(found, forms)
}
