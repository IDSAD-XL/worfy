// Redaction of what Terminal AI sends to the model (ADR-0058, point 5): every field of the context
// passes through redactSecrets() before the request text is built (src/shared/terminal-ai/context.ts).
//
// Replaced with REDACTED:
// - AWS access key ids (`AKIA…`, `ASIA…`);
// - GitHub tokens (`ghp_…`, `gho_…`, `ghu_…`, `ghs_…`, `ghr_…`, `github_pat_…`);
// - `sk-…` keys of key shape (Anthropic `sk-ant-…`, OpenAI), Stripe `sk_live_…`/`rk_live_…`, Google `AIza…`;
// - Slack tokens (`xoxb-…`, `xoxp-…`, `xapp-…`, …);
// - JWTs (`eyJ….….…`);
// - the credential after `Bearer`, `Authorization:`, and after `Basic` when it is base64-shaped;
// - the value of a variable whose name says it is a secret: `*TOKEN=` (npm's `:_authToken=` too),
//   `*_KEY=`, `*APIKEY=`, `*ACCESSKEY=`, `*SECRET*=`, `*PASSWORD*=`, `*PASSWD*=` (any case, also inside
//   `export …` and a query string);
// - the value of `--password`, `--token`, `--secret`, `--api-key` options;
// - behind a name that says less, only a value that looks like a secret, as Masking reads it (mayBeSecret):
//   `*_PASS=`, `*_PWD=`, `*PASSPHRASE*=`, a header `X-Api-Key:`, `X-Auth-Token:`, `Private-Token:`, and `--db-password`,
//   `--access-token`, `--api-token`, `--auth-token`, `--client-secret`. So `pass=12 fail=1`, `id-token: write` and
//   `--max-token 4096` stay: this function cleans texts worfy keeps, too. A key of parts joined by dots goes (`hvs.…`);
// - the password of `curl -u user:pass`, `wget --user user:pass`, `http -a user:pass` and of `mysql -pSecret`;
// - the password of a `user:pass@` URL, with a user or without, up to its last `@` (URL_PASSWORD of command-forms.ts);
// - a PEM private key block;
// - after all these, the forms of src/shared/masking/command-forms.ts: another
//   scheme of `Authorization:`, `curl -uuser:pass` and `-su`, `curl -U user:pass`, a quoted password of curl and mysql,
//   the password of `sshpass -p` and `redis-cli -a`, a
//   value with an escaped character, `"token":"…"` of JSON, escaped too. They only hide more of what the patterns above left.
//
// It errs on the side of hiding: a command that only looks like a secret loses a word, a secret that
// does not look like one still goes out. Environment variables are never part of the context at all.

import { execAll } from '../exec-all'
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
} from '../masking/command-forms'
import { CODE_WITH_DIGIT, COUNT, DOTTED_IDENTIFIER, isLiteral, isNameOrFolder, isWordPass, plausibleSecret, SEPARATORS, trimEnd } from '../masking/detectors'
import { FILE_NAME, FILE_OR_VERSION_OR_TIME } from '../masking/words'

export const REDACTED = '[redacted]'

/** A variable name whose value is a secret. */
function isSecretName(name: string): boolean {
  const upper = name.toUpperCase()
  return (
    upper.endsWith('TOKEN') ||
    upper.endsWith('_KEY') ||
    upper.endsWith('APIKEY') ||
    upper.endsWith('ACCESSKEY') ||
    upper.includes('SECRET') ||
    upper.includes('PASSWORD') ||
    upper.includes('PASSWD')
  )
}

/** A name that says less: `pass` counts tests too, and the value has to look like a secret (mayBeSecret). */
const MAYBE_SECRET_NAME = /(?:^|_)PASS$|_PWD$|PASSPHRASE/i

/**
 * Whether `value`, which reads as code, is a secret all the same, as Masking takes it in a line `NAME=value`: a key of parts
 * joined by dots with a digit in it (`hvs.CAES1a`), where `brackets` may be a part of a password `Kq9x[7Wz2`, and where a
 * `brace` may start one `{Kq9x7Wz2`. Not `process.env.TOKEN2`, `tokens[0]`, `$((n+1))`.
 */
function isKeyLikeCode(value: string, brackets: boolean, brace: boolean): boolean {
  const bare = trimEnd(value, SEPARATORS)
  if (bare.length < 4 || !/\d/.test(bare) || /\s/.test(bare) || !isLiteral(bare) || CODE_WITH_DIGIT.test(value)) return false
  // One `{` at its start: `{{x1}}` and `{PW1}` are references, and `{passed:12` is an object.
  if (brace && /^\{(?!\{|\w+:)/.test(value)) return isLiteral(value)
  return DOTTED_IDENTIFIER.test(bare) || (brackets && /^[^$<{`].*[()[\]]/.test(value))
}

/** Whether `value` adds to the count `name` itself: `pass=pass+1`, `((pass=pass+1))`, `pass=$pass+1`. */
function isSumOfName(name: string, value: string): boolean {
  const sum = value.startsWith('$') ? value.slice(1) : value
  return sum.startsWith(name) && /^[+*/-]\d{1,5}$/.test(sum.slice(name.length))
}

/** A word of a path of code, with a number behind it: `count2`, `sha256`, `V2`. A key has its digits and letters mixed. */
const WORD_OF_PATH = /^(?:[A-Za-z]?[a-z]*|[A-Z]+)\d{0,3}$/
/** Whether `path` is one of code: `test2.spec`, `result.oauth2Token`. */
const isPath = (path: string): boolean => DOTTED_IDENTIFIER.test(path) && path.split(/[._$]+|(?<=[a-z])(?=[A-Z])|(?<=\d)(?=[A-Z][a-z])/).every((word) => WORD_OF_PATH.test(word))
/** Whether `value` is an expression with a path of code in it: `stats.p95`, `result.count2+1`. */
function isExpression(value: string): boolean {
  const parts = value.split(/[+*/%-]/)
  return parts.some(isPath) && parts.every((part) => /^\d{0,5}$/.test(part) || /^[A-Za-z_]+$/.test(part) || isPath(part))
}

/**
 * Whether `raw`, a value with its quotes, looks like a secret behind `name`: no reference, no count, no word of code. In lower
 * case the name stands in code and in data (`"pass": "All roles are supported"`), and the value needs a digit.
 */
function mayBeSecret(name: string, raw: string): boolean {
  const quoted = /^["']/.test(raw)
  // A bare value takes in the end of the inline code it stands in: `DB_PASS=$PW`.
  const value = quoted ? raw.slice(1, -1) : raw.replace(/(?<=.)`.*$/, '')
  const environment = name === name.toUpperCase()
  if (!plausibleSecret(value, quoted) && !isKeyLikeCode(value, environment || quoted, environment && !quoted)) return false
  // `(PASS=1024/1024)`: the marks behind a bare value are no part of it.
  const bare = quoted ? value : trimEnd(value, SEPARATORS)
  // `pass=test2.spec.ts`, `pass=stats.p95`: `pass` alone counts tests too. After `db_pass=` such a value is a password.
  if (/^pass$/i.test(name) && (FILE_NAME.test(bare) || (!quoted && isExpression(bare)))) return false
  if (isNameOrFolder(name, bare) || isWordPass(name, bare, quoted, environment) || isSumOfName(name, bare)) return false
  return environment || (/\d/.test(value) && !/\s/.test(value))
}

/** Whether the value `raw` of a variable or a pair `name` goes. */
const isSecret = (name: string, raw: string): boolean => isSecretName(name) || (MAYBE_SECRET_NAME.test(name) && mayBeSecret(name, raw))

// The characters a token is made of; a secret ends at anything else (a space, a quote, a slash).
const GITHUB_TOKENS: readonly RegExp[] = [/(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{20,}/g, /(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{20,}/g]

const PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,
  ...GITHUB_TOKENS,
  /(?<![A-Za-z0-9_])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])xox[abposr]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9_-])xapp-[0-9]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
]

/**
 * `sk-…` keys (Anthropic `sk-ant-…`, OpenAI `sk-proj-…`): a token of key shape — at least 16
 * characters after `sk-` and a digit among them — also after `/` or `.` (a key file's path, a URL).
 * The digit keeps a word such as `feature/sk-learn-upgrade-for-models`.
 */
const SK_KEY = /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g
/** `Bearer <credential>`, as in an Authorization header. */
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi
/** `Basic <credential>` wherever it stands; isBase64Credential() decides whether the word is one. */
const BASIC = /\b(Basic)\s+([A-Za-z0-9+/]{8,}={0,2})(?![A-Za-z0-9+/=])/g
/** `Authorization: <scheme> <credential>` or `Authorization: <credential>` (`token …` of GitHub, `Digest …`). */
const AUTH_HEADER = /(\bauthorization\s*[:=]\s*(?:(?:basic|bearer|token|digest)\s+)?)("[^"]*"|[^\s'"]+)/gi
/** `NAME=value`, `NAME="value"`, `NAME='value'`; the name decides (isSecretName). npm's `:_authToken=` too. */
const ASSIGNMENT = /(?<![A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s'"&;|]+)/g
/**
 * `X-Api-Key: value` and the like: a name of words with `-` between them, the last of which says it is a secret. Right behind a
 * quote it is an argument, as of `curl -H`, and its value goes up to a space or a quote. Else it may be a line of YAML
 * (`id-token: write`) or stand before another command, and its value ends at a `;`, `|` or `&` too.
 */
const secretHeader = (before: string, value: string): RegExp =>
  new RegExp(String.raw`${before}((?:api-key|(?:[A-Za-z0-9]+-){1,6}(?:api-?key|access-key|secret-key|token|secret|password))[ \t]{0,8}:[ \t]{0,8})("[^"]*"|${value}+)`, 'gi')
const HEADER_ARGUMENT = secretHeader(String.raw`(?<=["'])`, String.raw`[^\s'"]`)
const HEADER_LINE = secretHeader(String.raw`(?<![A-Za-z0-9_'"-])`, String.raw`[^\s'";|&]`)
/** `--password value`, `--token=value` and the like. */
const SECRET_OPTION = /(--(?:password|passwd|token|secret|api-key|apikey)(?:=|\s+))("[^"]*"|'[^']*'|[^\s'"]+)/gi
/** `--db-password value`, `--access-token=value`: the options Masking adds, whose name stands in ordinary texts too. */
const NAMED_OPTION = /(?<![A-Za-z0-9-])(--(?:db-password|(?:access|api|auth)-token|client-secret)(=|[ \t]{1,64}))("[^"]*"|'[^']*'|[^\s'";|&]+)/gi
/**
 * `curl -u user:password`, `wget --user user:password`, httpie's `http -a user:password`: the part
 * after the first colon goes. Only in the arguments of those commands, so `docker run -u 1000:1000`
 * or `sort -u a:b` keep theirs:
 * - the command word stands where a command starts (COMMAND_START): also in `$(curl …)`, `bash -c "curl …"`,
 *   `` `curl …` `` and a line `+curl …` of a diff, and may carry a path (`/usr/bin/curl`, `./curl`);
 * - between the command and the option: arguments up to a `;`, `&`, `|` or line end that ends the
 *   command; one inside quotes (`-H "Content-Type: a; b"`, `"https://x?a=1&b=2"`) does not.
 */
const USER_OPTION = new RegExp(
  String.raw`(${COMMAND_START}(?:[A-Za-z0-9_.~/-]*\/)?(?:curl|wget|https?)(?=\s)(?:"[^"\n]*"|'[^'\n]*'|[^\n;&|"'])*?\s(?:-u|--user|-a|--auth)(?:=|\s+))(["']?)([^\s:'"]+):([^\s'"]+)\2`,
  'g',
)
/** `mysql -pSecret` (and mysqldump, mysqladmin, mariadb): the password glued to `-p`. */
const MYSQL_PASSWORD = /(\b(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)\b[^\n|;&]*?\s-p)([^\s'"]+)/g

/**
 * Whether the word after `Basic` is a credential: base64 with a digit, `+`, `/` or `=` in it, or base64
 * that decodes to printable `user:password`. `Basic configuration` and `Basic Requirements` are words.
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

/**
 * `result`, the redacted `text`, without what followed a value the patterns above cut: they turn `NAME=ab\&c` into
 * `NAME=[redacted]&c` and `Authorization: ApiKey key` into `Authorization: [redacted] key`. What is left there is
 * hidden when `text` has it after the escape or the scheme.
 */
function hideTails(text: string, result: string): string {
  const keys = new Set([...execAll(text, AUTHORIZATION_SCHEME)].map((match) => match.groups?.value))
  let hidden = result.replace(/(\bauthorization[ \t]{0,8}[:=][ \t]{1,8}\[redacted\][ \t]{1,8})([^\s'"`,;\\]{1,512})/gi, (match, head: string, key: string) =>
    keys.has(key) ? `${head}${REDACTED}` : match,
  )
  for (const { whole, tail } of ESCAPED_VALUES) {
    const tails = new Set([...execAll(text, whole)].map(({ groups }) => `${groups?.name}=${groups?.tail}`))
    if (tails.size === 0) continue
    hidden = hidden.replace(new RegExp(String.raw`([A-Za-z_][A-Za-z0-9_]{0,127}=)\[redacted\]('?)(${tail})`, 'g'), (match, name: string, _quote: string, rest: string) =>
      tails.has(name + rest) ? name + REDACTED : match,
    )
  }
  return hidden
}

/** Whether the value of a header goes: letters alone only in an argument, a count or a version nowhere. */
function isSecretHeader(value: string, isArgument: boolean): boolean {
  const quoted = value.startsWith('"')
  const inner = quoted ? value.slice(1, -1) : value
  if (isKeyLikeCode(inner, false, !quoted)) return true
  if (!plausibleSecret(inner, quoted)) return false
  // `max-token: 4096, then`: the mark behind a count is no part of it.
  const bare = value.replace(/[.,;]{1,3}$/, '')
  return isArgument || (/\d/.test(value) && !COUNT.test(bare) && !FILE_OR_VERSION_OR_TIME.test(bare))
}

/** Whether the value of a NAMED_OPTION goes: a word of letters or another option after a space is text. */
function isSecretOption(separator: string, value: string): boolean {
  const quoted = /^["']/.test(value)
  const inner = quoted ? value.slice(1, -1) : value
  if (isKeyLikeCode(inner, false, !quoted)) return true
  return plausibleSecret(inner, quoted) && (quoted || separator === '=' || !/^(?:--.*|[A-Za-z_]+[`.,:;!?)\]|]{0,4})$/.test(value))
}

/** `text` with only the tokens of GitHub replaced by REDACTED: the answers of the Assistant's chat, which quote code as it is. */
export const withoutGithubTokens = (text: string): string => GITHUB_TOKENS.reduce((result, pattern) => result.replace(pattern, REDACTED), text)

/** `text` with every secret this module recognises replaced by REDACTED. */
export function redactSecrets(text: string): string {
  let result = text
  for (const pattern of PATTERNS) result = result.replace(pattern, REDACTED)
  result = result.replace(SK_KEY, (match) => (/\d/.test(match) ? REDACTED : match))
  result = result.replace(URL_PASSWORD, (match, value: string) => match.slice(0, -value.length) + REDACTED)
  result = result.replace(BEARER, (_match, word: string) => `${word} ${REDACTED}`)
  result = result.replace(BASIC, (match, word: string, credential: string) => (isBase64Credential(credential) ? `${word} ${REDACTED}` : match))
  result = result.replace(AUTH_HEADER, (_match, head: string) => `${head}${REDACTED}`)
  // A name that says less is decided by its whole value, before ASSIGNMENT cuts it at the quote or the mark behind a `\\`.
  for (const { whole } of ESCAPED_VALUES) {
    result = result.replace(whole, (...match) => {
      const { name = '', value = '' } = match.at(-1) as { name?: string; value?: string }
      return !isSecretName(name) && isSecret(name, `"${value}"`) ? match[0].slice(0, -value.length) + REDACTED : match[0]
    })
  }
  result = result.replace(ASSIGNMENT, (match, name: string, value: string) => (isSecret(name, value) ? `${name}=${REDACTED}` : match))
  result = result.replace(HEADER_ARGUMENT, (match, head: string, value: string) => (isSecretHeader(value, true) ? `${head}${REDACTED}` : match))
  result = result.replace(HEADER_LINE, (match, head: string, value: string) => (isSecretHeader(value, false) ? `${head}${REDACTED}` : match))
  result = result.replace(SECRET_OPTION, (_match, option: string) => `${option}${REDACTED}`)
  result = result.replace(NAMED_OPTION, (match, option: string, separator: string, value: string) => (isSecretOption(separator, value) ? `${option}${REDACTED}` : match))
  result = result.replace(USER_OPTION, (_match, option: string, quote: string, user: string) => `${option}${quote}${user}:${REDACTED}${quote}`)
  result = result.replace(MYSQL_PASSWORD, (_match, head: string) => `${head}${REDACTED}`)
  result = hideTails(text, result)
  for (const pattern of [CURL_PASSWORD, CURL_PROXY_PASSWORD, MYSQL_QUOTED_PASSWORD, ...(namesTool(text) ? [TOOL_PASSWORD] : []), ...JSON_VALUES]) {
    result = result.replace(pattern, (...match) => {
      const { name, value } = match.at(-1) as { name?: string; value: string }
      return name === undefined || isSecret(name, `"${value}"`) ? match[0].slice(0, -value.length) + REDACTED : match[0]
    })
  }
  return result
}
