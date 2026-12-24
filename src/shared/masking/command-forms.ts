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
const CURL = String.raw`(?<![^\s;&|("'${'`'}])(?:[A-Za-z0-9_.~/-]{0,128}\/)?curl(?=\s)`

/** `redis://:password@host`: a URL with no user. */
export const URL_WITHOUT_USER = /(?<=[A-Za-z0-9]):\/\/:(?<value>[^\s/@'"]{1,512})(?=@)/dg
/** `curl -uuser:password`, `-su user:password`, `-u user:"password"`. The flags before `u` take no value. */
export const CURL_PASSWORD = new RegExp(
  String.raw`${CURL}${ARGUMENTS}-[BfgGiIjJkLlnNOqRsSvV#0-3]{0,8}u[^\S\n]{0,8}(?:\\?["'])?${USER}(?:${OPEN})?(?<value>${PASSWORD})`,
  'dg',
)
/** `mysql -p'password'`, `mysql -p"password"`. */
export const MYSQL_QUOTED_PASSWORD = new RegExp(String.raw`\b(?:mysql(?:dump|admin)?|mariadb(?:-dump)?)\b${ARGUMENTS}-p${OPEN}(?<value>${PASSWORD})`, 'dg')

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
