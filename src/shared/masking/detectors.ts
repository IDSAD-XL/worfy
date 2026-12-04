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
  find: (text: string) => Found[]
}

/**
 * A detector of one regular expression (flags `g` and `d`): the whole match, or its group `group` (the first
 * of `group` that took part in the match, for alternatives), when `ok` takes the value.
 */
function byPattern(type: ValueType, pattern: RegExp, group: number | readonly number[] = 0, ok?: (value: string) => boolean): Detector {
  const groups = typeof group === 'number' ? [group] : group
  return {
    type,
    find(text) {
      const found: Found[] = []
      for (const match of text.matchAll(pattern)) {
        const span = groups.map((index) => match.indices?.[index]).find((indices) => indices !== undefined)
        if (!span) continue
        const [start, end] = span
        if (end > start && (!ok || ok(text.slice(start, end)))) found.push({ start, end, type })
      }
      return found
    },
  }
}

// ---- checks of a value ----

/** Not a reference to a value: `$VAR`, `${VAR}`, `{{ secrets.X }}`, `<password>`, `%s`, a template string. */
function isLiteral(value: string): boolean {
  return !/^[$<%{`[(]/.test(value) && !value.includes('${') && !value.includes('{{')
}

/** Words that stand where a secret would, in examples, types and empty settings. */
const NOT_A_SECRET = /^(?:null|none|nil|undefined|true|false|string|number|boolean|bool|any|unknown|object|str|int|bytes|required|optional|x{3,}|\*+|\.+)$/i
/** `config.webhookSecret`, `process.env.API_KEY`: an expression of code, not a value. */
const DOTTED_IDENTIFIER = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/

/** A value that may be a secret: a literal of four characters or more, not a word of code. */
function plausibleSecret(value: string): boolean {
  // `process.env.JWT_SECRET!`: the non-null assertion of TypeScript is no part of a value.
  const bare = value.replace(/!+$/, '')
  return value.length >= 4 && isLiteral(value) && !/[()[\]]/.test(value) && !NOT_A_SECRET.test(bare) && !DOTTED_IDENTIFIER.test(bare)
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
 * line such as `a=a=a=…`; a bare value at its bound is read on to its end by BARE_REST.
 */
const ASSIGNMENT =
  /(?<![A-Za-z0-9_.$-])(["']?)([A-Za-z_][A-Za-z0-9_.-]{0,127})\1([ \t]*)([:=])([ \t]*)(?:"([^"\n]{0,512})"|'([^'\n]{0,512})'|([^\s"'`,;&|})\]]{1,256}))/dg
const BARE_LIMIT = 256
const BARE_REST = /[^\s"'`,;&|})\]]*/y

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

/** The values of assignments to a secret name. Code (`password: string`, `token = await …`) is left alone. */
function findAssignments(text: string): Found[] {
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
    if (!type || !span || !plausibleSecret(value)) continue
    if (value.replace(/[_.-]/g, '').toLowerCase() === name.replace(/[_.-]/g, '').toLowerCase()) continue
    if (bare === undefined && !environment && /\s/.test(value)) continue // a caption or a sentence of code, not a secret
    if (bare !== undefined && !environment && /^[A-Za-z_]+$/.test(value.replace(/!+$/, ''))) continue // a type or a variable of code
    if (/^pwd$/i.test(name) && /^(?:[/~.]|[A-Za-z]:\\)/.test(value)) continue // the working folder of a shell
    let end = span[1]
    if (bare !== undefined && bare.length === BARE_LIMIT) {
      BARE_REST.lastIndex = end
      end += BARE_REST.exec(text)?.[0].length ?? 0
    }
    found.push({ start: span[0], end, type })
    // A masked value is not read again for names: each character is read once.
    pattern.lastIndex = end
  }
  return found
}

/** `curl -u user:password`, `wget --user user:password`, `http -a user:password` (redactSecrets): group 4 is the password. */
const USER_OPTION =
  /((?<![^\s;&|("'`])(?:[A-Za-z0-9_.~/-]*\/)?(?:curl|wget|https?)(?=\s)(?:"[^"\n]*"|'[^'\n]*'|[^\n;&|"'])*?\s(?:-u|--user|-a|--auth)(?:=|\s+))(["']?)([^\s:'"]+):([^\s'"]+)\2/dg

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
  byPattern('PRIVATE_KEY', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/dg),
  byPattern('API_KEY', KEY),
  // `sk-…` keys (Anthropic `sk-ant-…`, OpenAI `sk-proj-…`): a digit keeps a branch such as `sk-learn-upgrade-for-models`.
  byPattern('API_KEY', /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/dg, 0, hasDigit),
  byPattern('TOKEN', /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/dg),
  byPattern('SECRET', /(?<![A-Za-z0-9_-])hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9+/_-]{20,}/dg),
  byPattern('TOKEN', /\bBearer[ \t]+([A-Za-z0-9._~+/-]{16,}=*)/dgi, 1, hasDigit),
  byPattern('TOKEN', /\bBasic[ \t]+([A-Za-z0-9+/]{8,}={0,2})(?![A-Za-z0-9+/=])/dg, 1, isBase64Credential),
  byPattern(
    'TOKEN',
    /\bauthorization[ \t]*[:=][ \t]*["']?(?:(?:basic|bearer|token|digest)[ \t]+)?([^\s'"`,;]{8,})/dgi,
    1,
    (value) => plausibleSecret(value) && hasDigit(value),
  ),
  // `scheme://user:password@`. The scheme starts a word and is short, so the search is linear on a long line of letters.
  byPattern('PASSWORD', /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/[^\s/:@'"]{1,256}:([^\s/@'"]{1,256})@/dg, 1, isLiteral),
  byPattern('PASSWORD', USER_OPTION, 4, isLiteral),
  // `mysql -pSecret`; not `find . -name mysql -print`, where mysql is the value of an option.
  byPattern('PASSWORD', /\b(?<!-[\w-]+[ \t]+)(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)\b[^\n|;&]*?\s-p([^\s'"]+)/dg, 1, isLiteral),
  // `--password value`, `--password "a passphrase"`: a quoted value whole, as in redactSecrets.
  byPattern('PASSWORD', /(?<![A-Za-z0-9-])--(?:password|passwd)(?:=|[ \t]+)(?:"([^"\n]{1,512})"|'([^'\n]{1,512})'|([^\s'"]+))/dg, [1, 2, 3], plausibleSecret),
  byPattern(
    'SECRET',
    /(?<![A-Za-z0-9-])--(?:token|secret|api-key|apikey)(?:=|[ \t]+)(?:"([^"\n]{1,512})"|'([^'\n]{1,512})'|([^\s'"]+))/dg,
    [1, 2, 3],
    plausibleSecret,
  ),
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
    /(?<![0-9])[0-9]{1,5} (?:[A-Z][a-z]+ ){1,3}(?:Street|Avenue|Road|Lane|Boulevard|Drive|Way|Court|Place|Terrace|(?:St|Ave|Rd|Ln|Blvd|Dr|Ct|Pl)\.?)(?:, [A-Z][a-z]+)?(?![A-Za-z])/dg,
  ),
  byPattern(
    'ADDRESS',
    new RegExp(`${RU_STREET} ?${RU_UPPER}${RU_LOWER}+(?: ${RU_UPPER}${RU_LOWER}+)?,? ?(?:${RU_HOUSE} ?)?[0-9]+${RU_LOWER}?(?:,? ?${RU_FLAT} ?[0-9]+)?`, 'dg'),
  ),
  byPattern('UUID', /(?<![0-9A-Fa-f-])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9A-Fa-f-])/dgi),
  byPattern('HEX', /(?<![0-9A-Za-z])[0-9a-f]{20,}(?![0-9A-Za-z])/dgi, 0, (value) => /[a-f]/i.test(value) && hasDigit(value)),
]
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
 * overlap, the one of the earlier detector wins, then the longer one. A placeholder ‹TYPE_N› is never part of a find.
 */
export function findValues(text: string, categories: ReadonlySet<MaskingCategory>, ownWords: readonly string[]): Found[] {
  const detectors: readonly Detector[] = [...DETECTORS, { type: 'WORD', find: (all) => findWords(all, ownWords) }]
  const candidates = detectors.flatMap((detector, rank) =>
    categories.has(VALUE_TYPES[detector.type]) ? detector.find(text).map((found) => ({ ...found, rank })) : [],
  )
  candidates.sort((a, b) => a.rank - b.rank || b.end - b.start - (a.end - a.start) || a.start - b.start)

  const taken = [...text.matchAll(PLACEHOLDER)].map((match) => ({ start: match.index, end: match.index + match[0].length }))
  const found: Found[] = []
  for (const { start, end, type } of candidates) {
    if (taken.some((span) => start < span.end && span.start < end)) continue
    taken.push({ start, end })
    found.push({ start, end, type })
  }
  return found.sort((a, b) => a.start - b.start)
}
