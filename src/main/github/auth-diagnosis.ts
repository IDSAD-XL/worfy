// What stands between gh and a Project's repositories (worfy-auth-check ticket 05; spec, implementation
// decisions, 3): whose token gh takes, and what GitHub answered to it, with an organization's SAML SSO
// (the X-GitHub-SSO header, ticket 06). No imports beyond the text of `gh auth status`, nothing run:
// the Health check rows (src/main/first-run/checks.ts) run gh and hand its output here.
//
// Whose token gh takes (`gh help environment`; spike of ticket 01, "who wins"):
// - a caller that goes through accountAuth (src/main/github/prs.ts) with the Profile's `github.account`
//   gives gh GH_TOKEN of that account from gh's keyring (`gh auth token -u <login>`); it overrides
//   any variable of the environment;
// - otherwise GH_TOKEN, then GITHUB_TOKEN of gh's environment, when set and not empty, over the stored
//   accounts. The environment is the login shell's on macOS (a variable reaches it only through an rc
//   file, even after `launchctl setenv`) and the registry's on Windows (`setx`, ADR-0057);
// - otherwise the active account gh stores (the keyring).
// Only the name of a variable is ever returned, never its value.
//
// What GitHub answered, from `gh api -i repos/<owner>/<repo>` (status line, headers, blank line, body):
// 2xx — access; 401 — the token does not work; 404 — no access (GitHub answers 404, not 403, for a
// private repository the token cannot see); no status line with gh's "gh auth login" text (exit 4) —
// gh has no token at all; no network, a timeout, 5xx, 429 and a 403 of the rate limit — unknown, never a
// failure (the PR inbox reads a 403 the same way, src/main/github/inbox-notifications.ts). The body is
// never quoted: a reason names the status and nothing gh printed beyond its last line when no
// status came.
import { environmentTokens, type EnvironmentToken } from './auth-text'

/** The variables gh takes a github.com token from, in gh's order. */
export const TOKEN_VARIABLES = ['GH_TOKEN', 'GITHUB_TOKEN'] as const
export type TokenVariable = (typeof TOKEN_VARIABLES)[number]

type Env = Readonly<Record<string, string | undefined>>

/** The value of `name` in `env`; on Windows the name compares without case, as the system does. */
function valueOf(env: Env, name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== 'win32') return env[name]
  const key = Object.keys(env).find((each) => each.toUpperCase() === name)
  return key === undefined ? undefined : env[key]
}

/** The variable of `env` gh takes its github.com token from, or null when none is set: an empty one counts as unset, as gh reads it. */
export function environmentToken(env: Env, platform: NodeJS.Platform = process.platform): TokenVariable | null {
  for (const name of TOKEN_VARIABLES) {
    const value = valueOf(env, name, platform)
    if (value !== undefined && value !== '') return name
  }
  return null
}

/** Where the token gh uses comes from. */
export type TokenSource =
  /** The Profile's `github.account`, its token from gh's keyring through accountAuth. */
  | { kind: 'account'; login: string }
  /** A variable of gh's environment. */
  | { kind: 'environment'; variable: TokenVariable }
  /** The active account gh stores. */
  | { kind: 'keyring' }

/** Whose token gh takes for a call: the account's when the caller passes one through accountAuth, else the environment's, else the keyring's. */
export function tokenSource(options: { account: string | null; env: Env; platform?: NodeJS.Platform }): TokenSource {
  if (options.account !== null) return { kind: 'account', login: options.account }
  const variable = environmentToken(options.env, options.platform)
  return variable === null ? { kind: 'keyring' } : { kind: 'environment', variable }
}

/** The source in words, for a row's detail: never a value. */
export function sourceText(source: TokenSource): string {
  if (source.kind === 'account') return `the token of ${source.login} from gh's keyring`
  if (source.kind === 'environment') return `${source.variable} from the environment`
  return "the token of gh's active account"
}

/**
 * The entry of `gh auth status` whose token comes from the environment and that gh uses: the active one, else
 * the first; null when gh took no token from a variable.
 */
export function environmentEntry(authStatus: string): EnvironmentToken | null {
  const entries = environmentTokens(authStatus)
  return entries.find((entry) => entry.active) ?? entries[0] ?? null
}

/** What GitHub answered to `gh api -i repos/<owner>/<repo>`. */
export type RepoAccess =
  | { kind: 'ok' }
  /** 401: the token does not work — invalid, revoked or expired. */
  | { kind: 'bad-token' }
  /** 404: the repository is not there for this token. */
  | { kind: 'no-access' }
  /** gh has no token at all (exit 4, "gh auth login"). */
  | { kind: 'no-token' }
  /**
   * 403 of SAML single sign-on: the token is not authorized for the organization (ticket 06). `organization` and `url`
   * come from a link that passed ssoLink(); null when the header has none, or one worfy does not open.
   */
  | { kind: 'sso'; organization: string | null; url: string | null }
  /** Another 4xx, a 403 that is neither the rate limit's nor SSO's. */
  | { kind: 'refused'; status: number }
  /** It could not be checked: no network, a timeout, GitHub 5xx or its rate limit (429, or a 403 of it). */
  | { kind: 'unknown'; reason: string }

const STATUS_LINE = /^HTTP\/[\d.]+ (\d{3})\b/mu
/** gh's words, or GitHub's message, of a refusal by the primary or the secondary rate limit (as the PR inbox reads them). */
const RATE_LIMITED = /\brate limit\b/iu
/** Below this share of the rate limit left, a 403 is the rate limit's (NOTIFICATIONS_RATE_FLOOR of the PR inbox). */
const RATE_FLOOR = 0.1

/** The headers of a `gh api -i` answer, the names in lower case: the lines after the status line up to the blank one. */
function headersOf(output: string, from: number): Map<string, string> {
  const headers = new Map<string, string>()
  for (const line of output.slice(from).split(/\r?\n/u).slice(1)) {
    if (line.trim() === '') break
    const colon = line.indexOf(':')
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
  }
  return headers
}

/**
 * Whether a 403 is GitHub's rate limit, by the rule of the PR inbox: a `Retry-After`, less than RATE_FLOOR of
 * `X-Ratelimit-Limit` left, or a message that names a rate limit ("You have exceeded a secondary rate limit").
 */
function rateLimited(output: string, headers: ReadonlyMap<string, string>): boolean {
  if (headers.has('retry-after')) return true
  const limit = Number(headers.get('x-ratelimit-limit'))
  const remaining = Number(headers.get('x-ratelimit-remaining'))
  if (headers.has('x-ratelimit-remaining') && Number.isFinite(limit) && limit > 0 && Number.isFinite(remaining) && remaining < limit * RATE_FLOOR) return true
  return RATE_LIMITED.test(output)
}
/** gh's text when it has no token at all (fixture api-no-auth of ticket 01). */
const NO_TOKEN = /\bgh auth login\b/u
/** The longest reason taken from gh's own words. */
const REASON_MAX = 160

/** The last line of gh's text, at most REASON_MAX characters; without the token-shaped words gh never prints there anyway. */
function lastWords(text: string): string {
  const line =
    text
      .split(/\r?\n/u)
      .map((each) => each.trim())
      .filter((each) => each !== '')
      .at(-1) ?? ''
  const words = line.replace(/\b(?:gh[pousr]_|github_pat_)\S+/gu, '[token]')
  return words.length > REASON_MAX ? `${words.slice(0, REASON_MAX - 1)}…` : words
}

/**
 * The answer of `gh api -i repos/<owner>/<repo>`: `output` — what gh printed (stdout and stderr) when it
 * exited, with any exit code; `failure` — why it did not finish (a timeout, a signal, gh not found), with
 * nothing printed to read.
 */
export function repoAccess(answer: { output: string } | { failure: string }): RepoAccess {
  if ('failure' in answer) return { kind: 'unknown', reason: lastWords(answer.failure) || 'gh did not answer' }
  const status = STATUS_LINE.exec(answer.output)
  if (status === null) {
    if (NO_TOKEN.test(answer.output)) return { kind: 'no-token' }
    return { kind: 'unknown', reason: lastWords(answer.output) || 'gh printed no answer of GitHub' }
  }
  const code = Number(status[1])
  if (code >= 200 && code < 300) return { kind: 'ok' }
  if (code === 401) return { kind: 'bad-token' }
  if (code === 404) return { kind: 'no-access' }
  if (code >= 500 || code === 429) return { kind: 'unknown', reason: `GitHub answered HTTP ${code}` }
  if (code === 403 && rateLimited(answer.output, headersOf(answer.output, status.index))) return { kind: 'unknown', reason: "GitHub's rate limit (HTTP 403)" }
  if (code === 403) {
    const sso = ssoOf(answer.output)
    if (sso?.kind === 'required') return { kind: 'sso', organization: sso.organization, url: sso.url }
    if (SAML.test(answer.output)) return { kind: 'sso', organization: null, url: null }
  }
  return { kind: 'refused', status: code }
}

// ── SAML single sign-on (worfy-auth-check ticket 06) ──────────────────────────
//
// GitHub's REST answers a token that is not authorized for an organization with SAML SSO with 403 and
// `X-GitHub-SSO: required; url=<the page that authorizes it>`, and a list that leaves such organizations out
// with `X-GitHub-SSO: partial-results; organizations=<their ids>` (GitHub's REST documentation, "Authenticating
// with SAML single sign-on"). gh prints the headers with `-i`, and "Resource protected by organization SAML
// enforcement" as its own line. Read from the header, as `gh api -i` prints it; without the header, gh's words
// alone make an SSO refusal without a link.
// shortcut: written from GitHub's documentation, not from a recorded answer; when ticket 02's tester answer comes,
// check these against its fixtures.

/** What the `X-GitHub-SSO` header of an answer says. */
export type Sso =
  /** The token is not authorized for an organization's SSO: the organization and the link that authorizes it, when both pass ssoLink(). */
  | { kind: 'required'; organization: string | null; url: string | null }
  /** The answer leaves out what organizations the token is not authorized for hold: their ids, as GitHub gives them. */
  | { kind: 'partial-results'; organizations: string[] }

/** gh's and GitHub's words of an organization's SAML enforcement. */
const SAML = /\bSAML\b/u
/** The value of `X-GitHub-SSO: required; url=…`. */
const SSO_REQUIRED = /^required\b(?:\s*;\s*url=(\S+))?/iu
/** The value of `X-GitHub-SSO: partial-results; organizations=…`. */
const SSO_PARTIAL = /^partial-results\b(?:\s*;\s*organizations=([\d,\s]*))?/iu
/** The SSO page of an organization or an enterprise on github.com, and its name (GitHub's login rule). */
const SSO_PAGE = /^\/(?:orgs|enterprises)\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/sso\/?$/u
/** The longest link the report takes (`url` of a row's button, src/shared/ipc/first-run.ts). */
const LINK_MAX = 2000

/**
 * The link of `X-GitHub-SSO: required` when worfy may show it and open it in the browser, with the organization it
 * names; null otherwise. The header comes from the network through gh: only GitHub's own https page of an
 * organization's or an enterprise's SSO passes — no other scheme, host, port or credentials.
 */
function ssoLink(raw: string): { organization: string; url: string } | null {
  if (!URL.canParse(raw)) return null
  const link = new URL(raw)
  if (link.protocol !== 'https:' || link.hostname !== 'github.com' || link.port !== '' || link.username !== '' || link.password !== '') return null
  const page = SSO_PAGE.exec(link.pathname)
  if (page?.[1] === undefined || link.href.length > LINK_MAX) return null
  return { organization: page[1], url: link.href }
}

/** The `X-GitHub-SSO` header of a `gh api -i` answer, or null when it has none (the header, never the body). */
export function ssoOf(output: string): Sso | null {
  const status = STATUS_LINE.exec(output)
  if (status === null) return null
  const value = headersOf(output, status.index).get('x-github-sso')
  if (value === undefined) return null
  const partial = SSO_PARTIAL.exec(value)
  if (partial !== null) return { kind: 'partial-results', organizations: (partial[1] ?? '').split(',').map((each) => each.trim()).filter((each) => each !== '') }
  const required = SSO_REQUIRED.exec(value)
  if (required === null) return null
  const link = required[1] === undefined ? null : ssoLink(required[1])
  return { kind: 'required', organization: link?.organization ?? null, url: link?.url ?? null }
}

/**
 * The command that removes a variable from the user's environment, for the user to copy: worfy never
 * changes the environment itself (spec, the repair). macOS: the variable of launchd (`launchctl setenv`);
 * an rc file that exports it is the user's to edit. Windows: the user's variable in the registry.
 */
export function removeVariableCommand(variable: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return `[Environment]::SetEnvironmentVariable('${variable}', $null, 'User')`
  if (platform === 'darwin') return `launchctl unsetenv ${variable}`
  return `unset ${variable}`
}

/**
 * `gh auth login` with the token variables out of its environment, for the user to copy: gh refuses to
 * sign in while GH_TOKEN or GITHUB_TOKEN is set ("The value of the GH_TOKEN environment variable is being
 * used for authentication"), and a Terminal Node gets the same environment gh does.
 */
export function signInWithoutVariables(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'Remove-Item Env:GH_TOKEN, Env:GITHUB_TOKEN -ErrorAction SilentlyContinue; gh auth login'
  return 'env -u GH_TOKEN -u GITHUB_TOKEN gh auth login'
}

/** Where else the variable may be set, said next to the command. */
export function variableHome(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'your user variables (setx)'
  return 'your shell startup files (~/.zshrc, ~/.zprofile)'
}
