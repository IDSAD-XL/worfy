// git that worfy itself runs over the network in a Project's repository, under the GitHub account the Project's Profile
// names (`github.account`; worfy-polish ticket 578). Without this git asks the credential helper of the person's own
// configuration, and gh's answers with the account that is active on the computer: GitHub then says "Repository not found"
// for a repository only the Project's account sees. Every such call takes its environment here: the scheduled runs
// (src/main/schedules/run.ts), the fetch of the main branch (src/main/workflow/fetch.ts), the look for a release tag
// (src/main/workflow/release.ts); the app's own instance is ./account-git-app.ts.
//
// - Which remote: an https address, on the usual port and with no password of its own, whose host is github.com or one gh
//   has a login of that account on (GitHub Enterprise Server). Any other - ssh, a folder, http, another server - and a Project
//   without an account run in the environment they had. The address is the one git goes to, after `url.<base>.insteadOf`
//   (`git remote get-url`).
// - The token (accountAuth, ./prs.ts) stands in one variable of that one git command and its children. The settings beside
//   it (GIT_CONFIG_COUNT) hold a credential helper that prints the variable, by its name. git asks that helper for
//   `https://<host>` alone: after a redirect, for a submodule or for a second remote on another host it goes by the person's
//   own helpers. Those are off for this host, so none of them stores the token, and none answers in its place.
// - What would write the token down or pass it on is off for that command: git's trace variables, hooks, the fsmonitor and
//   the maintenance that outlives it.
// - Refused with that token, the same command runs once more by the person's own settings (withAccess), as it does without an
//   account: the token gh keeps may be revoked, a repository of the Project or a submodule may be open to the person's own
//   helper alone. The reason that names the account is told when that is refused too.
// - A Profile that cannot be read, or an account gh has no login of: git runs as it did, since a public repository and one
//   the person's own helper reaches do not need the account, and what it reads is the same under any. The reason is told
//   only when the server refuses.
// shortcut: a ~/.netrc entry and an `http.extraHeader` of the person for the same host go before any helper, so git asks
// under them; set http.proactiveAuth when somebody has one for another account.
import { parseRemote } from './remote'
import { accountAuth, type GhRunner } from './prs'

type Env = Readonly<Record<string, string | undefined>>

/** What one git command over the network runs with, and how its words are read. */
export interface GitAccess {
  env: Env
  /** The person's own environment, for the second try of a command refused with the token; null where `env` is that one already. */
  own: Env | null
  /** `text` that git wrote, without the token. */
  clean(text: string): string
  /** What to tell the person when `stderr` of git says that the server refused; null for any other failure, and where git ran as it would without worfy. */
  refusal(stderr: string): Promise<string | null>
}

/** The access of a git command that runs in the repository at `root` with `env` and talks to `url`; null: a remote without an address. */
export type GitAccountAccess = (root: string, url: string | null, env: Env) => Promise<GitAccess>

export interface AccountGitDeps {
  /** The Project's account, null when its Profile names none; rejects when the Profile could not be read. */
  account: (root: string) => Promise<string | null>
  gh: GhRunner
}

const GITHUB = 'github.com'
/** The variable the token stands in: worfy's own, which no other program reads. */
export const GIT_TOKEN_VARIABLE = 'WORFY_GIT_TOKEN'
const USER = 'x-access-token'
/** Answers git's question for a password; `store` and `erase` do nothing. printf is of the shell itself: the token is no argument of a program. */
const HELPER = `!f() { test "$1" = get && printf '%s\\n' username=${USER} "password=$${GIT_TOKEN_VARIABLE}"; }; f`
/** With one of these git writes what it sends and with which variables; GIT_TRACE_REDACT may show the password in it. */
const TRACE = /^GIT_(?:TRACE|CURL_VERBOSE$)/iu

/** How a server says no to who asks: by GitHub's words, by git's own untranslated ones (LANGUAGE below), by the status, by Git LFS. */
const REFUSED =
  /repository not found|repository '[^']*' not found|repository or object not found|returned error: 40[134]\b|authorization error:|permission to \S+ denied|authentication failed|could not read (?:username|password)|write access to repository not granted/iu
/** The server did not take the token itself. */
const BAD_TOKEN = /authentication failed|returned error: 401\b|invalid username or (?:token|password)/iu
/** What a fetch says of the submodules it walked into and could not fetch: a heading, then a line with the name of each. */
const SUBMODULES = /^errors during submodule fetch:?((?:\r?\n\t[^\r\n]+)*)/imu
/** What accountAuth says of an account gh has no login of. */
const NO_LOGIN = /^no gh login for /u

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The repository of `url` that a token of gh may open; null for every other address. */
function githubAddress(url: string): { host: string; repo: string } | null {
  if (!/^https:\/\//iu.test(url) || !URL.canParse(url)) return null
  const { port, password } = new URL(url)
  const remote = parseRemote(url)
  return port !== '' || password !== '' || remote === null ? null : { host: remote.host, repo: `${remote.owner}/${remote.repo}` }
}

/**
 * The repository a refusal is about, by the address git (or Git LFS) names in the line that says so: a fetch walks into the
 * submodules too. `ours` is the one of the remote; null: another one, which git does not name.
 */
function refusedRepository(stderr: string, ours: { host: string; repo: string }): { host: string; repo: string } | null {
  for (const line of stderr.split(/\r?\n/u)) {
    // Not the server's own text, which may name anything.
    const url = REFUSED.test(line) && !/^\s*remote:/iu.test(line) ? /https?:\/\/[^'"\s]+/iu.exec(line)?.[0] : undefined
    if (url === undefined || !URL.canParse(url)) continue
    const { host, pathname } = new URL(url)
    const repo = pathname.replace(/\.git(?:\/.*)?$/iu, '').replace(/^\/+|\/+$/gu, '')
    // `could not read Username for 'https://<host>'` names no repository.
    if (repo === '') continue
    return host === ours.host && repo.toLowerCase() === ours.repo.toLowerCase() ? ours : { host, repo }
  }
  return SUBMODULES.test(stderr) ? null : ours
}

/** `env` with the settings `pairs` after those it has: git reads them after every file. */
function withSettings(env: Env, pairs: readonly (readonly [string, string])[]): Env {
  const held = /^\d+$/u.test(env.GIT_CONFIG_COUNT ?? '') ? Number(env.GIT_CONFIG_COUNT) : 0
  const added = pairs.flatMap(([key, value], n) => [
    [`GIT_CONFIG_KEY_${held + n}`, key],
    [`GIT_CONFIG_VALUE_${held + n}`, value],
  ])
  return { ...env, ...Object.fromEntries(added), GIT_CONFIG_COUNT: String(held + pairs.length) }
}

/** `env` in which git answers `https://<host>` with `token`, and nothing else learns it. */
function withToken(env: Env, host: string, token: string): Env {
  const quiet = Object.fromEntries(Object.entries(env).filter(([name]) => !TRACE.test(name)))
  const helper = `credential.https://${host}.helper`
  return {
    ...withSettings(quiet, [
      // The empty one first: it drops the helpers of the person's configuration for this host.
      [helper, ''],
      [helper, HELPER],
      ['core.hooksPath', '/dev/null'],
      ['core.fsmonitor', 'false'],
      ['gc.auto', '0'],
      ['maintenance.auto', 'false'],
    ]),
    [GIT_TOKEN_VARIABLE]: token,
  }
}

/**
 * `own` for the second try after `stderr`. The first one brought the repository's own new commits, so git would not look at its
 * submodules again: it is told to, for those it could not fetch and no other.
 */
function secondEnv(own: Env, stderr: string): Env {
  const names = (SUBMODULES.exec(stderr)?.[1] ?? '').split(/\r?\n\t/u).slice(1)
  return names.length === 0 ? own : withSettings(own, names.map((name) => [`submodule.${name}.fetchRecurseSubmodules`, 'true']))
}

/** The access git has by itself. */
const asItIs = (env: Env): GitAccess => ({ env, own: null, clean: (text) => text, refusal: () => Promise.resolve(null) })

/** One try of a git command: whether it did its part, what it wrote, and whether it was stopped at its limit. */
interface GitTry {
  ok: boolean
  stderr: string
  stopped: boolean
}

/**
 * Runs a git command under `as`: `attempt` starts it with an environment and a limit. Refused with the token of the account, it
 * runs once more by the person's own settings, in what is left of `limitMs`, once `ready` says that nothing of the first try is
 * in its way. That try's result is the command's, unless it is refused as well or says nothing until the limit: then the first
 * one stands, with `refusal`, what to tell the person. Any other failure (no network, no such branch, a full disk) is not tried
 * again. `byOwn`: the result is that of the person's own settings, after a refusal.
 */
export async function withAccess<T extends GitTry>(as: GitAccess, limitMs: number, attempt: (env: Env, limitMs: number) => Promise<T>, ready: () => Promise<boolean> = () => Promise.resolve(true)): Promise<{ run: T; refusal: string | null; byOwn: boolean }> {
  const started = performance.now()
  const run = await attempt(as.env, limitMs)
  if (run.ok || !REFUSED.test(run.stderr)) return { run, refusal: null, byOwn: false }
  if (as.own !== null && (await ready())) {
    const left = Math.round(limitMs - (performance.now() - started))
    const second = left > 0 ? await attempt(secondEnv(as.own, run.stderr), left) : null
    if (second !== null && (second.ok || !(second.stopped || REFUSED.test(second.stderr)))) return { run: second, refusal: null, byOwn: true }
  }
  return { run, refusal: await as.refusal(run.stderr), byOwn: false }
}

export function accountGit({ account, gh }: AccountGitDeps): GitAccountAccess {
  /** Whether gh has any login on `host`: one it has none on is no GitHub server as far as worfy knows. */
  const known = (host: string, root: string): Promise<boolean> =>
    // The variables off: gh would answer with them for every host.
    gh(['auth', 'token', '--hostname', host], root, { GH_ENTERPRISE_TOKEN: '', GITHUB_ENTERPRISE_TOKEN: '' }).then(
      () => true,
      () => false,
    )

  return async (root, url, env) => {
    const address = url === null ? null : githubAddress(url)
    if (address === null) return asItIs(env)
    const { host } = address
    const server = host === GITHUB ? 'GitHub' : host
    // git's own words untranslated, for REFUSED: this name goes before LC_ALL and changes nothing but the words.
    const plain: Env = { ...env, LANGUAGE: 'en' }
    let login: string | null
    let token: string | undefined
    try {
      login = await account(root)
      if (login === null) return asItIs(env)
      token = Object.values(await accountAuth({ account: () => Promise.resolve(login), host: () => Promise.resolve(host), run: gh })(root))[0]
      if (token === undefined) return asItIs(env)
    } catch (error) {
      const why = messageOf(error)
      return {
        env: plain,
        own: null,
        clean: (text) => text,
        refusal: async (stderr) => {
          if (!REFUSED.test(stderr)) return null
          if (host !== GITHUB && NO_LOGIN.test(why) && !(await known(host, root))) return null
          const refused = refusedRepository(stderr, address)
          // Another server has nothing to do with this account: git's own words name it.
          if (refused !== null && refused.host !== host) return null
          return `${server} did not show ${refused?.repo ?? 'a submodule'}: ${why}`
        },
      }
    }
    const secrets = [Buffer.from(`${USER}:${token}`).toString('base64'), token]
    const signIn = `\`gh auth login${host === GITHUB ? '' : ` --hostname ${host}`}\``
    const clean = (text: string): string => secrets.reduce((rest, secret) => rest.replaceAll(secret, '[token]'), text)
    return {
      env: withToken(plain, host, token),
      own: plain,
      clean,
      refusal: (stderr) => {
        const refused = REFUSED.test(stderr) ? refusedRepository(clean(stderr), address) : undefined
        // Another server never got the token: git's own words name it.
        if (refused === undefined || (refused !== null && refused.host !== host)) return Promise.resolve(null)
        return Promise.resolve(
          BAD_TOKEN.test(stderr)
            ? `${server} did not accept the token gh keeps for ${login}: run ${signIn} and sign in as ${login}`
            : `${server} did not show ${refused?.repo ?? 'a submodule'} to ${login}: check the account of the Project (Edit profile, GitHub account)`,
        )
      },
    }
  }
}
