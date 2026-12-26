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
const REFERENCE_PART = String.raw`\$(?:[A-Za-z_]\w*|\d|[@*#?])|\$env:[A-Za-z_]\w*|\$\{[^{}]*\}|\$\([^()]*\)|\$?\{\{[^{}]*\}\}|#\{[^{}]*\}|\{[\w.]*\}|%[A-Za-z_]\w*%|%(?:\([A-Za-z_]\w*\))?[-+ 0#]{0,8}\d{0,8}(?:\.\d{1,8})?[sdvqifxXeEgGurcbp]|%\{[\w.]*\}|<[A-Za-z][\w .-]*>|${'`'}[^${'`'}]*${'`'}|\[[^[\]]*\]|\([^()]*\)`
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

/**
 * A value that may be a secret: a literal of four characters or more, not a word of code. A password may read as a path
 * or a call too (`Tr0u.Kq9`, `"ab(c1)"`): one with a digit that is a path, or in quotes, is code only when `isCode` says so.
 */
function plausibleSecret(value: string, quoted = false, isCode: (value: string) => boolean = () => true): boolean {
  // `process.env.JWT_SECRET!`: the non-null assertion of TypeScript is no part of a value.
  const bare = value.replace(/!+$/, '')
  if (value.length < 4 || !isLiteral(value) || NOT_A_SECRET.test(bare)) return false
  const isPath = DOTTED_IDENTIFIER.test(bare)
  if (!isPath && !looksLikeCode(value, quoted)) return true
  return (quoted || isPath) && hasDigit(value) && !/\s/.test(value) && !isCode(bare)
}

const isWordOfCode = (value: string): boolean => NOT_A_SECRET.test(value) || DOTTED_IDENTIFIER.test(value)

const hasDigit = (value: string): boolean => /[0-9]/.test(value)

/** `value` with `word` for each placeholder: what a placeholder is made of says nothing of the text around it, and a masked text is read as it was. */
const readAround = (value: string, word: string): string => (value.includes('\u2039') ? value.replace(PLACEHOLDER, word) : value)

/**
 * What stays code in a line `NAME=value` though it has a digit (worfy-polish ticket 459): a path or a call that starts as
 * those of settings do (`config.auth.v2`, `process.env.OAUTH2_KEY`), an index or a call with a quoted name
 * (`os.getenv('A','b1')`), a small index (`tokens[0]`). Any other may be a password: `Tr0u.Kq9`, `ab(c1)`.
 */
const CODE_WITH_DIGIT =
  /^(?:(?:process|config|settings|env|os|self|this|secrets|vars|var|local)(?:\.|\(|\[)|[A-Za-z_.]+(?:[([]["'`]|\[\d{1,2}\]$))/

/** Names of what is said about a secret, not of one: `passwordLabel`, `POSTGRES_PASSWORD_FILE`. */
const ABOUT_A_SECRET = /(?:file|path|url|uri|host|name|label|hint|text|title|message|placeholder|version|type|field|pattern|regexp?|format|rules?|length)$/i
/** `id_ed25519.pem`, `suite1.test.ts`. */
const FILE_NAME = /\.(?:pem|p8|key|crt|cer|p12|pfx|jks|gpg|asc|env|txt|json|ya?ml|toml|ini|conf|xml|html|md|log|csv|sh|py|rb|go|rs|java|cjs|m?[jt]sx?)$/
/** Whether a small letter follows a digit in `value`, as in `Tr0u` and not in `form2` or `oauth2Token`; a few words of code have one. */
const hasBrokenWord = (value: string): boolean => /[0-9][a-z]/.test(value.replace(/\b(?:k8s|i18n|l10n|a11y|e2e)\b/g, ''))

/** The last word of a key of an i18n file (`auth.step2.title`), or the first of a path a compiler wrote (`messages_1.Messages.X`). */
const PATH_OF_CODE = /\.(?:title|label|hint|text|message|placeholder|description|error)$|^[a-z]{3,}_\d\./

/**
 * What stays code or text in a pair `name: value` though it has a digit (worfy-polish ticket 475): CODE_WITH_DIGIT, what
 * stands under a name of ABOUT_A_SECRET, the name of a file, a PATH_OF_CODE, and a path whose last word names the secret
 * again, a variable or a key of an i18n file (`form2.password`, `login.step2.passwordHint`).
 */
function isCodeOfPair(name: string, value: string): boolean {
  if (CODE_WITH_DIGIT.test(value) || ABOUT_A_SECRET.test(name)) return true
  if (!DOTTED_IDENTIFIER.test(value) || hasBrokenWord(value)) return false
  const last = value.slice(value.lastIndexOf('.') + 1)
  const secret = /.*(password|passwd|pwd|pass|token|secret|key)/i.exec(name)?.[1] ?? ''
  return FILE_NAME.test(value) || PATH_OF_CODE.test(value) || (secret !== '' && !hasDigit(last) && last.toLowerCase().includes(secret.toLowerCase()))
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
/**
 * An anchor and a type of YAML before a value: `password: &db_password !!str …`. Another `!!word` is a value, and so is one
 * that no value follows but the next name (`password: !!str token: …`). The `=` at the end of Base64 ends no name.
 */
const YAML_TAGS =
  String.raw`(?:(?<=:[ \t]{1,64})(?:(?:&[\w.-]{1,64}|!!(?:str|int|float|bool|null|binary|timestamp))[ \t]{1,8}` +
  String.raw`(?!["']?[A-Za-z_][\w.-]{0,127}["']?[ \t]{0,8}(?::|=(?![=\s]|$)))){1,2})?`
const ASSIGNMENT = new RegExp(
  String.raw`(?:(?<![A-Za-z0-9_.$-])|(?<=(?:^|\n)-))(["']?)([A-Za-z_][A-Za-z0-9_.-]{0,127})\1([ \t]{0,64})([:=])([ \t]{0,64})${YAML_TAGS}` +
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
 * `*PASSWORD*`, `*PWD`, an API, access or private key; `pass` and `*_PASS` too (isWordPass). Any `*_KEY` counts only in
 * an environment line (`NAME=value`): in code `cache_key` or `primary_key` is no secret.
 */
function secretType(name: string, environment: boolean): ValueType | null {
  const upper = name.toUpperCase().replace(/[.-]/g, '_')
  if (/PASSWORD|PASSWD|(?:^|_)(?:PWD|PASS)$/.test(upper)) return 'PASSWORD'
  if (upper.endsWith('TOKEN')) return 'TOKEN'
  if (upper.includes('SECRET') || /(?:API|ACCESS|PRIVATE|AUTH|SIGNING|ENCRYPTION|MASTER|LICENSE|CLIENT)_?KEY$/.test(upper)) return 'SECRET'
  return environment && upper.endsWith('_KEY') ? 'SECRET' : null
}

/** Whether the value of `name` is the name itself (`"password": "password"`) or the working folder of a shell (`PWD=/srv`). */
function isNameOrFolder(name: string, value: string): boolean {
  const plain = (text: string): string => text.replace(/[_.-]/g, '').toLowerCase()
  return plain(value) === plain(name) || (/^pwd$/i.test(name) && /^(?:[/~.]|[A-Za-z]:\\)/.test(value))
}

/** `12`, `1024/1024`, `98.5%`, `1m20s`, `2026-12-25`: how many passed, how long it took, when. A longer number may be a password. */
const COUNT = /^(?:\d{1,3}[hm])*\d{1,5}(?:[.,:/%-]\d{0,5}){0,6}(?:ms|min|sec|[smhkx%])?$/
/** What else a check says of itself: `{ pass: 'green', fail: 'failed' }`. */
const OUTCOME = /^(?:pass(?:ed)?|fail(?:ed|ure)?|skip(?:ped)?|succe(?:ss|eded)|error|warn(?:ing)?|green)$/i
/** A path of a file, a version (`v2.1.0`), a time of ISO 8601. */
const FILE_OR_VERSION_OR_TIME = /\/[^/]*\.[a-z]{1,4}$|^v\d{1,3}(?:\.\d{1,4}){1,3}$|^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)?$/

/**
 * Whether `pass` is the word and not the name of `value` (worfy-polish ticket 459): `pass: 1024 tests`, `PASS: test_login2`,
 * `pass: test/a1.test.ts`, `ok ? 'pass' : 'fail'`. Only the bare word may be one: `DB_PASS` names a password. A value
 * without quotes needs a digit then, but in an environment line. `before`: the text the name and its quote stand after.
 */
function isWordPass(name: string, value: string, quoted: boolean, environment: boolean, before = ''): boolean {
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
    const isCode = (word: string): boolean => {
      if (environment) return CODE_WITH_DIGIT.test(word)
      return isCodeOfPair(name, word) || (bare !== undefined && (separator === '=' || isPathOfCode(word)))
    }
    if (!type || !span || !plausibleSecret(value, bare === undefined, isCode)) continue
    // `DB2_PASSWORD="db2.password"`: with a digit it is no name of itself.
    const isOwnName = isNameOrFolder(name, value) && !(environment && bare === undefined && hasDigit(value) && DOTTED_IDENTIFIER.test(value))
    if (isOwnName || isWordPass(name, value, bare === undefined, environment, text.slice(Math.max(0, match.index - 8), match.index))) continue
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
 * A name with a type, before a quoted value: `: string =`, `?: string =`, `: Optional[str] =`, `: &'static str =`. A type
 * is a word of this list or starts with a capital: in `if token: mode = "x"` `mode` is none.
 */
const TYPE_NAME = String.raw`(?:&(?:'static )?)?(?:(?:[a-z]\w{0,31}\.)?[A-Z][\w.<>[\]]{0,63}|string|str|bytes|any|unknown|null|undefined)[?!]?`
const TYPED = String.raw`[?!]?:[ \t]{0,8}${TYPE_NAME}(?:[ \t]?\|[ \t]?${TYPE_NAME}){0,3}[ \t]{0,8}=[ \t]{0,64}`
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
    const isCode = (word: string): boolean => bare !== undefined || isCodeOfPair(name, word)
    if (!type || !span || !plausibleSecret(readAround(value, 'word'), bare === undefined, isCode) || isNameOrFolder(name, value) || isWordPass(name, value, bare === undefined, false)) continue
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

/** The number the agent's tool for reading a file puts before each line: `     3→`. */
const LINE_NUMBER = String.raw`(?:[ \t]{0,8}\d{1,7}[\t\u2192])?`
const NUMBER_BEFORE = new RegExp(LINE_NUMBER, 'y')

/**
 * `NAME=value` that starts a line, as in an `.env` file, maybe after `export`, a quote (group 1), its LINE_NUMBER or the
 * mark of a diff, a list, a comment or a quotation. The value goes up to a space or the end of the line, so a mark ASSIGNMENT
 * stops at is a part of it, but for the marks at its end. A `-` right before the name is the mark of a removed line, not of an option.
 */
const LINE_ASSIGNMENT = new RegExp(
  String.raw`^${LINE_NUMBER}[ \t>#+*-]{0,64}(?<!.-)(["']?)(?:export[ \t]{1,16})?([A-Za-z_][A-Za-z0-9_.-]{0,127})=` + '([^\\s"\'`]\\S*)',
  'gm',
)
/** `$(cmd …`, `${X:-y}`, `$'…'`, `{{ x }}`, `f"…"`, `=="…"`, `redis://user:password@host`: left to the other patterns, which know their ends. */
const HAS_OWN_END = /^(?:\$[({'"]|\{\{|[bfru=]{1,2}["']|[a-z][a-z0-9+.-]{0,31}:\/\/[^\s/]{0,512}@)/i
/** `$X;export`, `null&&run`, `$X|B=1`: a shell line that goes on after the first word (group 1). */
const SHELL_GOES_ON = /^([^;&|]*)(?:;|&&|\|\|?)(?:[A-Za-z_./-]*$|[A-Za-z_]\w*=)/
/** A whole call or index, or one of a quoted name: `issue(a,b)`, `config['x']+y`. */
const CALL = /^[A-Za-z_][\w.]*(?:\[[^[\]]*\]$|\([^()]*\)$|[([]["'`])/
/** Marks that may follow a value; `!` is the non-null assertion of TypeScript. */
const MARKS_AT_END = ',;&|)}!'
/** The marks ASSIGNMENT stops at: at the end of a value they stay in the text, so `x;` and `x` are one value. */
const SEPARATORS = ',;&|)}]'

/** `value` without the characters of `marks` at its end. */
function trimEnd(value: string, marks: string): string {
  let end = value.length
  while (end > 0 && marks.includes(value[end - 1] ?? '')) end--
  return value.slice(0, end)
}

/** Whether `value`, the whole value of a line `name=value`, is code or a reference: `$X;`, `null`, `os.environ["X"]`, `self.token)`. */
function isLineOfCode(name: string, value: string, upper: boolean, cutBySpace: boolean): boolean {
  const isEmpty = (word: string): boolean => !isLiteral(word) || NOT_A_SECRET.test(word) || isNameOrFolder(name, word)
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

/**
 * The value of a line read up to a space, without the SEPARATORS at its end when 4 characters are left. A quote or a
 * backtick at the end closes one opened on a line before; a cut text ends with an ellipsis.
 */
function valueOfLine(read: string): string {
  const inner = trimEnd(read, `${MARKS_AT_END}\u2026`)
  const whole = /["'`]/.test(inner.slice(-1)) ? trimEnd(inner, '"\'`') : trimEnd(read, '\u2026')
  const bare = trimEnd(whole, SEPARATORS)
  return bare.length < 4 ? whole : bare
}

/** The values of the lines `NAME=value`, each read whole but for the SEPARATORS at its end. */
function findLineAssignments(text: string): Found[] {
  const found: Found[] = []
  for (const match of text.matchAll(LINE_ASSIGNMENT)) {
    const [line, quote = '', name = '', rest = ''] = match
    // `- "A_TOKEN=x"`: a quote opened before the name ends the value.
    const read = quote === '' ? rest : (rest.split(quote, 1)[0] ?? '')
    const upper = name === name.toUpperCase()
    const type = secretType(name, upper)
    if (!type) continue
    const value = valueOfLine(read)
    if (value.length < 4) continue
    const end = match.index + line.length - rest.length + read.length
    const cutBySpace = /^[ \t]+[^\s#]/.test(text.slice(end, end + 64))
    const start = end - read.length
    if (!isLineOfCode(name, read, upper, cutBySpace) && !isWordPass(name, value, false, upper)) found.push({ start, end: start + value.length, type })
  }
  return found
}

/**
 * `name: value` that is a line of its own, as in YAML, maybe with a comment after it; a prefix as in LINE_ASSIGNMENT. Groups:
 * the number of the line (1), the indent (2), the quote around the name (3), the name (4), what stands before the value (5),
 * and the value (6), not one in quotes or an anchor.
 */
const PAIR_LINE = new RegExp(
  String.raw`^(${LINE_NUMBER})([ \t>#+*-]{0,64})(["']?)([A-Za-z_][A-Za-z0-9_.-]{0,127})\3([ \t]{0,8}:[ \t]{1,64}${YAML_TAGS})` + '([^\\s"\'`&]\\S*)(?:[ \\t]+(?:#.*)?)?$',
  'gm',
)
/** What findAssignments takes for code, or ends a value at. */
const HAS_MARK = /["'`,;&|(){}[\]<.]/
/** A list or a map of YAML on one line, the start of a template, a type cast. */
const OTHER_VALUE = /^(?:\[.*\]$|\{.*\}$|\{[{%]|<[A-Za-z][^<>]*>)/
/** The indent of a line; the marks are of a diff, a list, a comment or a quotation. */
const INDENT = /[ \t>#+*-]{0,64}/y
/** A line that opens a type of code whose fields stand under it, with no bracket at its end (Python). */
const OPENS_TYPE = /(?:class|def|interface|struct)[ \t]/y
const CLOSES_BLOCK = /[})\]]/y
/** How many lines up the parent of a line is looked for: more than most types have fields. */
const PARENT_LINES = 200

/** The line a block was last looked for from, and whether it stands in code: the next line of the same block asks no further than it. */
interface LastLine {
  start: number
  indent: number
  inCode: boolean
}

/** The start of the line `end` is on, by the line ends `^` knows. */
function lineStart(text: string, end: number): number {
  let at = end
  while (at > 0 && !/[\n\r\u2028\u2029]/.test(text[at - 1] ?? '')) at--
  return at
}

/** Whether the nearest line above `start` with a smaller indent than `indent` opens a block of code: with a bracket or as a type. */
function isBlockOfCode(text: string, start: number, indent: number, last: LastLine): boolean {
  let end = endBefore(text, start)
  for (let lines = 0; lines < PARENT_LINES && indent > 0 && end > 0; lines++) {
    const from = lineStart(text, end)
    if (from === last.start && indent === last.indent) return last.inCode
    const first = readOn(text, from, NUMBER_BEFORE)
    const at = readOn(text, first, INDENT)
    // An empty line is no parent, nor is one of nothing but an indent.
    if (at - first < indent && at < end) return matchesAt(text, OPENS_TYPE, at) || '{(['.includes(lastMark(text, end))
    end = endBefore(text, from)
  }
  return false
}

/** The end of the line before the one that starts at `start`; `\r\n` is one end. */
const endBefore = (text: string, start: number): number => start - (text.startsWith('\r\n', start - 2) && start > 1 ? 2 : 1)

/** The last character but for spaces before `end`; the end of a line when the line is empty. */
const lastMark = (text: string, end: number): string => /[^ \t][ \t]*$/.exec(text.slice(Math.max(0, end - 64), end))?.[0][0] ?? '\n'

/**
 * Whether the line from `start` to `end`, with `indent` characters before its text, is a field of an object or a type of
 * code: a bracket or a class opens its block, a bracket closes it, or the line before ends with a comma or a semicolon.
 */
function standsInCode(text: string, start: number, end: number, indent: number, last: LastLine): boolean {
  const inCode = isBlockOfCode(text, start, indent, last)
  Object.assign(last, { start, indent, inCode })
  if (inCode || (start > 0 && (indent > 0 ? '{([,;' : '{([').includes(lastMark(text, endBefore(text, start))))) return true
  const next = readOn(text, end + (text.startsWith('\r\n', end) ? 2 : 1), NUMBER_BEFORE)
  return matchesAt(text, CLOSES_BLOCK, readOn(text, next, INDENT))
}

/** `z.string().min(8)`, `varchar(64)`: a call of a word, with no digits but whole numbers and those in quotes. */
const isCallWithNumbers = (value: string): boolean =>
  /^[A-Za-z_][\w.]*\(.*\)$/.test(value) && /[A-Za-z]{4}/.test(value) && !hasDigit(value.replace(/(["'`])[^"'`]*\1|\b\d{1,4}\b/g, ''))

/** A type of code with a digit in it: `u8[32]`, `list[Token2]`, `Buffer|Uint8Array`; and a number with its thousands apart: `12,345`. */
const TYPE_OR_NUMBER =
  /^(?:(?:[iuf]\d{1,3}|u?int\d{1,3}|bytes?\d{0,2})\[\d{1,4}\]|(?:list|set|dict|tuple|optional|union|sequence|type)\[[\w.,[\]]*\]|(?:\w+\|)+(?:string|number|null|undefined|str|bytes|none|buffer|uint8array)|\d{1,3}(?:[.,]\d{3})+)$/i

/**
 * The values with a digit of the lines `name: value` of a file of settings, each read as findLineAssignments reads one
 * (worfy-polish ticket 475). In code such a line may hold a path or a call, so what stands in code is left to findAssignments.
 */
function findPairLines(text: string): Found[] {
  const found: Found[] = []
  const last: LastLine = { start: -1, indent: 0, inCode: false }
  for (const match of text.matchAll(PAIR_LINE)) {
    const [line, number = '', indent = '', quote = '', name = '', before = '', read = ''] = match
    const type = secretType(name, false)
    const own = readAround(read, '')
    if (!type || own.length < 4 || !hasDigit(own) || !HAS_MARK.test(own) || /[,;]$/.test(read) || HAS_OWN_END.test(read) || OTHER_VALUE.test(read)) continue
    const value = valueOfLine(read)
    const around = readAround(read, 'word')
    // `user1.password||x`: what the value starts with says whether it is code.
    const head = trimEnd(/^[^,;&|)}]*/.exec(around)?.[0] ?? '', '!"\'`\u2026')
    if (!isLiteral(value) || isNameOrFolder(name, value) || isWordPass(name, value, false, false)) continue
    const isCode = isCodeOfPair(name, head) && !plausibleSecret(head, false)
    if (isCode || isCallWithNumbers(around) || TYPE_OR_NUMBER.test(around)) continue
    if (standsInCode(text, match.index, match.index + line.length, indent.length, last)) continue
    const start = match.index + number.length + indent.length + quote.length * 2 + name.length + before.length
    found.push({ start, end: start + value.length, type })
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
    if (!type || !span || value.length < 4 || !isLiteral(value) || isWordOfCode(value) || isNameOrFolder(name, value)) continue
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
        if (!span || !plausibleSecret(doubleQuoted ?? singleQuoted ?? bare ?? '', bare === undefined)) continue
        if (bare !== undefined && wordIsText && text[span[0] - 1] !== '=' && /^(?:--.*|[A-Za-z_]+[`.,:;!?)\]|]{0,4})$/.test(bare)) continue
        const end = bare !== undefined ? bareEnd(span[0], span[1]) : quotedEnd(text, doubleQuoted !== undefined ? '"' : "'", span[0], span[1])
        if (end === null) continue
        found.push({ start: span[0], end, type })
        pattern.lastIndex = end
      }
      return found
    },
  }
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

/** Detectors of Secrets that only add to the finds of the others: what they read past one is a find of its own (findValues). */
const ADDING_DETECTORS: readonly Detector[] = [
  { type: 'SECRET', find: findLineAssignments },
  { type: 'SECRET', find: findPairLines },
  { type: 'SECRET', find: findDeclarations },
  { type: 'SECRET', find: findDefines },
  optionValues('PASSWORD', 'db-password', true),
  optionValues('TOKEN', '(?:access|api|auth)-token', true),
  optionValues('SECRET', 'client-secret', true),
]

/** The values of command-forms.ts. They only widen or add to the finds of DETECTORS (findValues). */
function findCommandForms(text: string, bareEnd: BareEnd): Found[] {
  const found: Found[] = []
  /** `mayBeBare`: the value of the pattern is cut where it ends, unless a quote opens it or its user before it. */
  const add = (pattern: RegExp, typeOf: (value: string, name: string, before: string) => ValueType | null, mayBeBare = false): void => {
    for (const { indices, groups, index } of text.matchAll(pattern)) {
      const span = indices?.groups?.value
      const type = span ? typeOf(groups?.value ?? '', groups?.name ?? '', text.slice(Math.max(0, index - 8), index)) : null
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
    add(pattern, (value, name, before) =>
      plausibleSecret(value, true, (word) => isCodeOfPair(name, word)) && !/\s/.test(value) && !isNameOrFolder(name, value) && !isWordPass(name, value, true, false, before) ? secretType(name, false) : null,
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

/** The parts of `more` that no flag of `taken` covers, each a find, a `rest` when it is not the whole; their flags are set. */
function untakenParts(text: string, taken: Uint8Array, more: readonly Found[]): Found[] {
  const parts: Found[] = []
  for (const { start, end, type } of more) {
    for (let at = start; at < end; at++) {
      const from = at
      while (at < end && taken[at] === 0) at++
      if (MARKS_ONLY.test(text.slice(from, at))) continue
      parts.push(from === start && at === end ? { start, end, type } : { start: from, end: at, type, rest: true })
      taken.fill(1, from, at)
    }
  }
  return parts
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
 * placeholder ‹TYPE_N› is never part of a find. A find of command-forms.ts is joined with those it overlaps. One of
 * ADDING_DETECTORS leaves them as they are and takes the rest of its value: `DB_PASSWORD=ab12)cd` is `ab12` and `)cd`. The
 * table then has `ab12` alone too, and HistoryMasker finds it in a later text.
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
  const joined = joinFinds(found, forms)
  if (!categories.has('secrets')) return joined
  for (const { start, end } of joined) taken.fill(1, start, end)
  const more = ADDING_DETECTORS.flatMap((detector) => detector.find(text, bareEnd))
  return [...joined, ...untakenParts(text, taken, more)].sort((a, b) => a.start - b.start)
}
