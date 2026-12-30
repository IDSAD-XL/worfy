// Forms of a secret in a command line that neither the first patterns of the redaction of Terminal AI
// (src/shared/terminal-ai/redact.ts) nor those of Masking (detectors.ts) take. Both sides add these to their
// own, which stay as they are: what was hidden without these patterns stays hidden. Group `value` is the secret.
// Every repeat has a bound, so the time grows with the length of the text.

/** What opens a quoted password: a quote, escaped inside JSON or another string, not one that ends a string there. */
const OPEN = String.raw`(?:\\|\[redacted\])?["'](?![\s;&|),\]}:"'\\])`
const USER = String.raw`[^\s:'"]{1,128}:`
/** A password: up to the quote that closes the one before it or before its user (`"user:two words"`), else up to a space or a quote. */
const PASSWORD = String.raw`(?!\\?["'])(?:(?<=[^\\\]]"(?:${USER})?)(?:\\.|[^"\\\n]){1,512}(?=")|(?<=[^\\\]]'(?:${USER})?)[^'\n]{1,512}(?=')|(?<=[\\\]]["'](?:${USER})?)[^"'\\\n]{1,512}(?=\\["'])|[^\s'"]{1,512})`
/** The arguments before an option. A `;`, `&` or `|` in quotes does not end the command. */
const ARGUMENTS = String.raw`(?:[^\n;&|"']{0,200}(?:"[^"\n]{0,500}"|'[^'\n]{0,500}')){0,6}?[^\n;&|"']{0,200}?\s`
const NOT_BEFORE_COMMAND = String.raw`[^\s;&|("'${'`'}]`
/**
 * Where a command word may start: at the start of the text, after a space, `;`, `&`, `|`, `(`, a quote or a backtick, and
 * after the `+`, `-` or `++` of a line of a diff that stands there itself. Not in `my-curl`, `--curl` or `https://x.io/curl`.
 */
export const COMMAND_START = String.raw`(?:(?<!${NOT_BEFORE_COMMAND})|(?<=(?<!${NOT_BEFORE_COMMAND})(?:\+{1,2}|-)))`
const CURL = String.raw`${COMMAND_START}(?:[A-Za-z0-9_.~/-]{0,128}\/)?curl(?=\s)`

/**
 * The password of `scheme://user:password@host`, the user possibly empty (`redis://:password@host`) or an email. It ends at the
 * last `@` before a `/`, `?`, `#`, a space or a quote, where Node ends it too: `Kq9x@7Wz2` of `://u:Kq9x@7Wz2@host`, and not
 * `p@host?to=a` of `://u:p@host?to=a@b`. Node refuses the last two forms, and people paste them all the same:
 * - with a `?` or `#` before its first `@` it ends at that `@`;
 * - with a `/` or a `'` in it (URL_WITH_SLASH) what stands before that mark is no port (NO_PORT), and the `'` closes no string
 *   (`'http://db:x','a@b'`). A dev server has many such addresses (`localhost:5173/@vite/client`), so in doubt it is one.
 * Nothing starts inside the brackets of an IPv6 address (`http://[::1]:5173/@vite/client`).
 * No part takes `//`, so no two URLs are read as one, and each character is read a fixed number of times.
 */
const URL_AS_NODE = String.raw`[^\s/:'"?#]*:(?=[^\s/'"?#]+@)`
/**
 * What stands for a port: up to five digits and a mark behind them (`3000](/docs/@scope`), a word with `port` in it (`PORT`,
 * `devPort`), a word of capitals or of small letters alone (`XXXX`), or a reference (`$PORT`, `${port}`, `<port>`, `%d`).
 * Both cases of each letter of `port` stand there: Hermes, the engine of the phone app, knows no `(?i:...)` (scripts/hermes-check.mjs).
 */
const NO_PORT = String.raw`(?![0-9]{1,5}(?![A-Za-z0-9])|(?:[A-Za-z_-]{0,32}[Pp][Oo][Rr][Tt][A-Za-z0-9_]{0,32}|[A-Z_-]{1,64}|[a-z_-]{1,64})[/'\])}>,;]|[$<{\[(\u2039${'`'}]|%(?![0-9A-Fa-f]{2}))`
const URL_WITH_SLASH = String.raw`${NO_PORT}[^\s/@'"?#]+(?:(?:/(?!/)|'(?![\s,;:.)\]}+&|'"\\]|$))[^\s/@'"?#]*)+(?:@[^\s/@'"?#]*)*(?=@[\w[$\u2039{<%])`
export const URL_PASSWORD = new RegExp(
  String.raw`(?<=[A-Za-z0-9+.-])://(?!\[[0-9A-Fa-f.]*:)(?:${URL_AS_NODE}|[^\s/:@'"]*:)(?<value>[^\s/'"?#]+(?=@)|[^\s/@'"]+(?=@)|${URL_WITH_SLASH})`,
  'dg',
)
/** Flags of curl that take no value and may stand before the letter of an option. */
const FLAGS = '-[BfgGiIjJkLlnNOqRsSvV#0-3]{0,8}'
const curlPassword = (option: string): RegExp =>
  new RegExp(String.raw`${CURL}${ARGUMENTS}${option}(?:\\?["'])?${USER}(?:${OPEN})?(?<value>${PASSWORD})`, 'dg')
/** `curl -uuser:password`, `-su user:password`, `-u user:"password"`. */
export const CURL_PASSWORD = curlPassword(String.raw`${FLAGS}u[^\S\n]{0,8}`)
/** `curl -Uuser:password`, `-U user:password`, `--proxy-user user:password`. Apart from `-u`: one command may have both. */
export const CURL_PROXY_PASSWORD = curlPassword(String.raw`(?:${FLAGS}U[^\S\n]{0,8}|--proxy-user(?:=|[^\S\n]{1,8}))`)
/** `mysql -p'password'`, `mysql -p"password"`. */
export const MYSQL_QUOTED_PASSWORD = new RegExp(String.raw`\b(?:mysql(?:dump|admin)?|mariadb(?:-dump)?)\b${ARGUMENTS}-p${OPEN}(?<value>${PASSWORD})`, 'dg')
/** The options of sshpass that may stand before `-p`: none after its command begins, so the port of `sshpass -e ssh -p 22` is none. */
const SSHPASS_OPTIONS = String.raw`(?:[^\S\n]{1,8}(?:-[vV]|-P[^\S\n]{0,8}(?:"[^"\n]{0,64}"|'[^'\n]{0,64}'|[^\s'"]{1,64}))){0,4}`
/** What follows an option in prose, not in quotes: marks alone (`-p, -f`), or after a space one of these words (`-p is insecure`). Any other word may be a password. */
const PROSE = String.raw`(?:[!#-&(-/:-@[\]^_{-~\u2013\u2014\u2026]{1,512}(?![^\s'"])|(?<=\s)(?:is|to|and|or|with|for)(?=[,.;:!?)]{0,8}(?:[\s'"]|$)))`
/** `sshpass -p password ssh …`, `sshpass -ppassword`, `redis-cli -a password`, `redis-cli --pass password`, quoted too; not `sshpass -p` in backticks or in prose. */
export const TOOL_PASSWORD = new RegExp(
  String.raw`${COMMAND_START}(?:[A-Za-z0-9_.~/-]{0,128}\/)?(?:sshpass${SSHPASS_OPTIONS}[^\S\n]{1,8}-v?p[^\S\n]{0,8}|redis-cli(?=\s)${ARGUMENTS}(?:-a|--pass)[^\S\n]{1,8})(?!${'`'}|${PROSE})(?:${OPEN})?(?<value>${PASSWORD})`,
  'dg',
)
/** Whether TOOL_PASSWORD may find anything in `text`: few texts name these commands, and the look for one costs a pass over the text. */
export const namesTool = (text: string): boolean => /sshpass|redis-cli/.test(text)

/**
 * `Authorization: ApiKey …`: the word after a scheme of these names, or after one with a capital letter when the word has
 * a digit. `Authorization: see the docs` names no scheme.
 */
export const AUTHORIZATION_SCHEME =
  /\b(?:[Aa]uthorization|AUTHORIZATION)[ \t]{0,8}[:=][ \t]{1,8}(?:(?:[Aa]pi-?[Kk]ey|[Kk]ey|[Bb]ot|[Oo][Aa]uth)[ \t]{1,8}|[a-z0-9-]{0,31}[A-Z][A-Za-z0-9-]{0,31}[ \t]{1,8}(?=[^\s'"]{0,511}[0-9]))(?<value>[^\s'"`,;\\]{1,512})/dg

/**
 * The value of a variable that goes on past a character the first patterns stop at: `NAME=$'…'`, `NAME="a\"b"`,
 * `NAME=ab\&c`. Group `tail` is the part from there on, and `tail` finds that part alone.
 */
const escapedValue = (before: string, tail: string): { whole: RegExp; tail: string } => ({
  whole: new RegExp(String.raw`(?<![A-Za-z0-9_])(?<name>[A-Za-z_][A-Za-z0-9_]{0,127})=${before.replace('TAIL', () => `(?<tail>${tail})`)}`, 'dg'),
  tail,
})
export const ESCAPED_VALUES = [
  escapedValue(String.raw`\$'(?<value>TAIL)(?=')`, String.raw`(?:\\.|[^'\\\n]){1,512}`),
  escapedValue(String.raw`"(?<value>[^"\n]{0,512}\\"TAIL)(?=")`, String.raw`(?:\\.|[^"\\\n]){1,512}`),
  escapedValue(String.raw`(?<value>[^\s'"&;|]{0,256}\\TAIL)`, String.raw`[&;|](?:\\.|[^\s'"${'`'},;&|)\]}\\]){1,512}`),
]

/**
 * `"name":"value"` of JSON, and of JSON that stands in a string of other JSON, there once more, and so on: each time a
 * quote gets one backslash more than twice as many as it had. Group `name` decides whether the value is a secret. The
 * value goes on over the quotes and backslashes of its own and ends at a quote with as many backslashes as the first.
 */
export const JSON_VALUES = [0, 1, 3, 7].map((slashes) => {
  const quote = String.raw`\\{${slashes}}"`
  const own = String.raw`\\{${2 * slashes + 2}}|\\{${2 * slashes + 1}}"|\\{${slashes + 1}}(?=[^\\"])`
  return new RegExp(
    String.raw`(?<!\\)${quote}(?<name>[A-Za-z_][A-Za-z0-9_.-]{0,127})${quote}[ \t]{0,8}:[ \t]{0,8}${quote}(?<value>(?:[^\\"\n]|${own}){1,8192})(?=${quote})`,
    'dg',
  )
})
