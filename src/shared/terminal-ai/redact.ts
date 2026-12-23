// Redaction of what Terminal AI sends to the model (ADR-0058, point 5): every field of the context
// passes through redactSecrets() before the request text is built (src/shared/terminal-ai/context.ts).
//
// Replaced with REDACTED:
// - AWS access key ids (`AKIA…`, `ASIA…`);
// - GitHub tokens (`ghp_…`, `gho_…`, `ghu_…`, `ghs_…`, `ghr_…`, `github_pat_…`);
// - `sk-…` keys of key shape (Anthropic `sk-ant-…`, OpenAI), Stripe `sk_live_…`/`rk_live_…`, Google `AIza…`;
// - Slack tokens (`xoxb-…`, `xoxp-…`, …);
// - JWTs (`eyJ….….…`);
// - the credential after `Bearer`, and after `Basic` when it is base64-shaped;
// - the credential of an Authorization header under any scheme (`ApiKey …`, `Bot …`), not a sentence
//   (`Authorization: see the docs`);
// - the value of a variable whose name says it is a secret: `*TOKEN=` (npm's `:_authToken=` too),
//   `*_KEY=`, `*APIKEY=`, `*ACCESSKEY=`, `*SECRET*=`, `*PASSWORD*=`, `*PASSWD*=` (any case, also inside
//   `export …` and a query string);
// - the value of `--password`, `--token`, `--secret`, `--api-key` options;
// - the password of `curl -u user:pass` (`-uuser:pass`, `-su user:pass`), `wget --user user:pass`,
//   `http -a user:pass` and of `mysql -pSecret`;
// - the password of a `user:pass@` or `:pass@` URL;
// - a PEM private key block.
//
// A value goes whole, as a shell reads it: `"a\"b"`, `$'…'`, `ab\&c`. The forms of a command line are read by
// src/shared/masking/command-line.ts, the same for Masking.
//
// It errs on the side of hiding: a command that only looks like a secret loses a word, a secret that
// does not look like one still goes out. Environment variables are never part of the context at all.

import { findCredentials, findMysqlPasswords, findUrlPasswords, findUserPasswords, shellWord, type Span } from '../masking/command-line'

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

// The characters a token is made of; a secret ends at anything else (a space, a quote, a slash).
const PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{20,}/g,
  /(?<![A-Za-z0-9_])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])xox[abposr]-[A-Za-z0-9-]{10,}/g,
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
/** The name of `NAME=value`; it decides (isSecretName). npm's `:_authToken=` too. */
const ASSIGNMENT = /(?<![A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]*)=/g
/** `--password value`, `--token=value` and the like. */
const SECRET_OPTION = /--(?:password|passwd|token|secret|api-key|apikey)(?:=|\s+)/gi

/** The values that follow a match of `pattern`, when `ok` takes the match. */
function valuesAfter(text: string, pattern: RegExp, kind: 'option' | 'variable', ok: (match: RegExpExecArray) => boolean = () => true): Span[] {
  const found: Span[] = []
  const before = new RegExp(pattern.source, pattern.flags)
  for (let match = before.exec(text); match; match = before.exec(text)) {
    const word = ok(match) ? shellWord(text, before.lastIndex, kind) : null
    if (!word) continue
    found.push(word)
    before.lastIndex = word.end
  }
  return found
}

/** `text` with REDACTED in place of each of `spans`; spans that overlap are one. */
function hide(text: string, spans: readonly Span[]): string {
  let result = ''
  let at = 0
  for (const { start, end } of [...spans].sort((a, b) => a.start - b.start)) {
    if (start >= at) result += text.slice(at, start) + REDACTED
    at = Math.max(at, end)
  }
  return result + text.slice(at)
}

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

/** `text` with every secret this module recognises replaced by REDACTED. */
export function redactSecrets(text: string): string {
  let result = text
  for (const pattern of PATTERNS) result = result.replace(pattern, REDACTED)
  result = result.replace(SK_KEY, (match) => (/\d/.test(match) ? REDACTED : match))
  result = result.replace(BEARER, (_match, word: string) => `${word} ${REDACTED}`)
  result = result.replace(BASIC, (match, word: string, credential: string) => (isBase64Credential(credential) ? `${word} ${REDACTED}` : match))
  // All of them read the same text: a value hidden first may hold the name that gives the next one away.
  return hide(result, [
    ...findUrlPasswords(result),
    ...findCredentials(result),
    ...valuesAfter(result, ASSIGNMENT, 'variable', (match) => isSecretName(match[1] ?? '')),
    ...valuesAfter(result, SECRET_OPTION, 'option'),
    ...findUserPasswords(result),
    ...findMysqlPasswords(result),
  ])
}
