// The GitHub account of a Project being connected (worfy-harness ticket 25; ADR-0042, ADR-0045):
// which accounts gh knows for the hosts of the folder's `origin` remotes, and whether each of them
// may push to every such repository.
//
// - The accounts: one `gh auth status --json hosts` (never `--show-token`). A remote counts as on
//   GitHub when its host is github.com or a host gh has accounts for (GitHub Enterprise), or a name of the
//   ssh config that stands for one of them (./ssh-host.ts, worfy-polish ticket 490). gh before
//   2.81 answers "unknown flag: --json": then `gh --version` and the text of `gh auth status`
//   (./auth-text.ts, worfy-polish ticket 76); a gh before 2.40 is "too old", with the update command.
// - The access: per account, its token from `gh auth token -u <login> [--hostname <host>]` through accountAuth
//   (src/main/github/prs.ts, worfy-week ticket 01), then per repository
//   `gh api repos/<owner>/<repo> --jq .permissions.push` with that token as GH_TOKEN, or as GH_ENTERPRISE_TOKEN on a
//   GitHub Enterprise Server host, where gh does not read GH_TOKEN (worfy-polish 148). Only `true`
//   is write access; `false`, 403, 404 and any other failure are not, and the account's finish is
//   local (ADR-0045: no PR without write access to origin).
//
// The token lives only in the environment of that one `gh api` child: it is not in the answer, not
// in a reason (gh's own messages and accountAuth's never carry it) and not logged. gh runs with
// GH_PROMPT_DISABLED (ghRunner), and nothing here signs in, switches or logs out an account or
// changes gh's config: the global account belongs to the user.
import { z } from 'zod'
import type { GithubAccount, GithubAccountsStep, WorkflowFinish } from '../../shared/ipc/projects'
import { fileOrAlias, findOnPath, type Env, type FileExists } from '../agent/env'
import { programStartInPty, windowsProgramPath, type ProgramStart } from '../program'
import type { GitRunner } from '../projects/store'
import { spawnShellPty, TerminalRegistry, type SpawnPty } from '../terminal/pty'
import type { SignInBlock } from '../../shared/ipc/projects'
import { removeVariableCommand, TOKEN_VARIABLES, variableHome } from './auth-diagnosis'
import { ghVersion, parseAuthText } from './auth-text'
import { accountAuth, appGhOverride, GhExitError, type GhRunner } from './prs'
import { parseRemote, type RemoteRepo } from './remote'
import { remoteOnGithub, type SshHost } from './ssh-host'

// The parsing of a remote URL lives in ./remote.ts, a module with no imports, so readers outside the terminal
// (src/main/workflow/reader.ts, which the e2e specs load outside vite) take it without pty.
export { parseRemote, type RemoteRepo } from './remote'

const hostAccountSchema = z.object({ login: z.string().min(1), host: z.string().min(1), active: z.boolean().catch(false), state: z.string().catch('') }).loose()
const authStatusSchema = z.object({ hosts: z.record(z.string(), z.array(z.unknown()).catch([])) }).loose()

/** A login gh knows for a host. */
export type HostAccount = Pick<GithubAccount, 'login' | 'host' | 'active' | 'state'>

/** The accounts of `gh auth status --json hosts`, host by host as gh lists them; entries it cannot read are skipped. */
export function parseAuthStatus(stdout: string): HostAccount[] {
  let json: unknown
  try {
    json = JSON.parse(stdout)
  } catch {
    throw new Error('gh auth status --json hosts printed no JSON')
  }
  const status = authStatusSchema.safeParse(json)
  if (!status.success) throw new Error('gh auth status --json hosts printed no hosts')
  const accounts: HostAccount[] = []
  for (const [host, entries] of Object.entries(status.data.hosts)) {
    for (const entry of entries) {
      const account = hostAccountSchema.safeParse(entry)
      if (account.success) accounts.push({ login: account.data.login, host: account.data.host.toLowerCase() || host, active: account.data.active, state: account.data.state })
    }
  }
  return accounts
}

/** A repository of the folder (connect.ts, ConnectFolder.repos). */
export interface FolderRepo {
  name: string
  path: string
}

export interface AccountsDeps {
  git: GitRunner
  /** The app's gh: the same executable and environment as its other gh calls. */
  gh: GhRunner
  /** The host an ssh name stands for; the ssh of the Machine by default. */
  sshHost?: SshHost
  /** Which command installs or updates gh in a reason (brew, or winget on win32); process.platform by default. For tests. */
  platform?: NodeJS.Platform
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** ghRunner's rejection for a gh that cannot be started. */
const isMissingGh = (error: unknown): boolean => /^gh not found\b/u.test(messageOf(error))

/** gh before 2.81 refuses `auth status --json` with "unknown flag: --json". */
const isUnknownFlag = (error: unknown): boolean => /\bunknown flag\b/u.test(messageOf(error))

/** The gh the text of `gh auth status` is enough for: several accounts per host and `gh auth token -u` came in 2.40. */
const TEXT_MIN = [2, 40] as const

const olderThanTextMin = (version: string): boolean => {
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return major < TEXT_MIN[0] || (major === TEXT_MIN[0] && minor < TEXT_MIN[1])
}

/** gh says so when no host has an account. */
const NOT_SIGNED_IN = /not logged into any GitHub hosts/u

const onWindows = (deps: AccountsDeps): boolean => (deps.platform ?? process.platform) === 'win32'

/**
 * The accounts of a gh without `auth status --json`, from the text of `gh auth status` (stdout and
 * stderr: gh before 2.40 prints it to stderr; gh exits 1 when an account failed or none is signed in).
 * A reason instead: for a gh before 2.40 — it has no `gh auth token -u` the access check needs — the
 * version and the command that updates gh; for a text that names no account and does not say that
 * no one is signed in, gh's first line when it failed, else the update to the gh that prints JSON.
 */
async function textAccounts(deps: AccountsDeps, cwd: string): Promise<HostAccount[] | { reason: string }> {
  const version = ghVersion(await deps.gh(['--version'], cwd).catch(() => ''))
  const named = `gh ${version ?? '(unknown version)'}`
  const update = onWindows(deps) ? 'winget upgrade GitHub.cli' : 'brew upgrade gh'
  if (version !== null && olderThanTextMin(version)) return { reason: `${named} is too old to list accounts: update it with ${update} (gh ${TEXT_MIN.join('.')} or later)` }
  let text: string
  let failed: string | null = null
  try {
    text = await deps.gh(['auth', 'status'], cwd, undefined, 'all')
  } catch (error) {
    if (!(error instanceof GhExitError)) throw error
    text = error.output
    failed = text.split(/\r?\n/u).map((line) => line.trim()).find((line) => line !== '') ?? error.message
  }
  const accounts = parseAuthText(text).map((account) => ({ ...account, host: account.host.toLowerCase() }))
  if (accounts.length > 0 || NOT_SIGNED_IN.test(text)) return accounts
  if (failed !== null) return { reason: `gh auth status failed: ${failed}` }
  return { reason: `${named} printed no account worfy can read: update it with ${update} (gh 2.81 or later lists them as JSON)` }
}

/** `git remote get-url origin`, or null without an origin. */
async function originOf(git: GitRunner, path: string): Promise<string | null> {
  try {
    const url = await git(['-C', path, 'remote', 'get-url', 'origin'])
    return url === '' ? null : url
  } catch {
    return null
  }
}

/** Whether `login` may push to the repository: `push` only on gh's `true`; else gh's reason. */
async function pushAccess(gh: GhRunner, cwd: string, remote: RemoteRepo, token: Readonly<Record<string, string>>): Promise<{ push: boolean; detail: string | null }> {
  try {
    const answer = await gh(['api', `repos/${remote.owner}/${remote.repo}`, '--jq', '.permissions.push', '--hostname', remote.host], cwd, token)
    return answer.trim() === 'true' ? { push: true, detail: null } : { push: false, detail: null }
  } catch (error) {
    return { push: false, detail: messageOf(error) }
  }
}

const finishOf = (push: boolean): WorkflowFinish => (push ? 'pr-green-ci' : 'local-green')

/** The account step of a folder's repositories: reads git and gh, writes nothing. */
export async function readGithubAccounts(repos: readonly FolderRepo[], deps: AccountsDeps): Promise<GithubAccountsStep> {
  const origins = await Promise.all(repos.map(async (repo) => ({ repo, url: await originOf(deps.git, repo.path) })))
  const withOrigin = origins.filter((each): each is { repo: FolderRepo; url: string } => each.url !== null)
  if (withOrigin.length === 0) {
    const names = repos.map((repo) => repo.name).join(', ')
    return { status: 'no-origin', reason: `No GitHub origin: ${names} ${repos.length === 1 ? 'has' : 'have'} no origin remote.` }
  }
  const cwd = withOrigin[0]?.repo.path ?? repos[0]?.path ?? '.'

  let known: HostAccount[]
  try {
    known = parseAuthStatus(await deps.gh(['auth', 'status', '--json', 'hosts'], cwd))
  } catch (error) {
    if (isMissingGh(error)) return { status: 'no-gh', reason: `${messageOf(error)}: install it with ${onWindows(deps) ? 'winget install GitHub.cli' : 'brew install gh'}; the first-run screen checks it.` }
    if (!isUnknownFlag(error)) return { status: 'failed', reason: `gh auth status failed: ${messageOf(error)}` }
    let fromText: HostAccount[] | { reason: string }
    try {
      fromText = await textAccounts(deps, cwd)
    } catch (fallback) {
      return { status: 'failed', reason: `gh auth status failed: ${messageOf(fallback)}` }
    }
    if (!Array.isArray(fromText)) return { status: 'failed', reason: fromText.reason }
    known = fromText
  }
  const githubHosts = new Set(['github.com', ...known.map((account) => account.host)])
  const isGithub = (host: string): boolean => githubHosts.has(host)
  const onGithub: { name: string; path: string; remote: RemoteRepo }[] = []
  const skipped: string[] = []
  for (const { repo, url } of origins) {
    const remote = url === null ? null : await remoteOnGithub(url, isGithub, deps.sshHost)
    if (remote !== null && isGithub(remote.host)) onGithub.push({ ...repo, remote })
    else skipped.push(repo.name)
  }
  if (onGithub.length === 0) {
    const hosts = withOrigin.map(({ repo, url }) => `${repo.name}: ${parseRemote(url)?.host ?? url}`).join(', ')
    return { status: 'no-origin', reason: `No GitHub origin: the origin is not on a GitHub host (${hosts}).` }
  }

  const hosts = new Set(onGithub.map((repo) => repo.remote.host))
  const candidates = known.filter((account) => hosts.has(account.host))
  const accounts = await Promise.all(
    candidates.map(async (account): Promise<GithubAccount> => {
      let token: Readonly<Record<string, string>>
      try {
        // GH_ENTERPRISE_TOKEN for a GitHub Enterprise Server host: gh reads GH_TOKEN for github.com only.
        token = await accountAuth({ account: () => Promise.resolve(account.login), host: () => Promise.resolve(account.host), run: deps.gh })(cwd)
      } catch (error) {
        return { ...account, push: false, finish: 'local-green', reason: `${messageOf(error)}. Tickets will close with the local finish.` }
      }
      const missing: string[] = []
      for (const repo of onGithub) {
        const slug = `${repo.remote.owner}/${repo.remote.repo}`
        if (repo.remote.host !== account.host) {
          missing.push(`${slug} (on ${repo.remote.host})`)
          continue
        }
        const access = await pushAccess(deps.gh, repo.path, repo.remote, token)
        if (!access.push) missing.push(access.detail === null ? slug : `${slug} (${access.detail})`)
      }
      const push = missing.length === 0
      return {
        ...account,
        push,
        finish: finishOf(push),
        reason: push ? null : `${account.login} has no write access to ${missing.join(', ')}: Tickets will close with the local finish.`,
      }
    }),
  )
  const withPush = accounts.filter((account) => account.push)
  const selected = withPush.find((account) => account.active) ?? withPush[0] ?? null
  return {
    status: 'accounts',
    repos: onGithub.map((repo) => ({ name: repo.name, host: repo.remote.host, slug: `${repo.remote.owner}/${repo.remote.repo}` })),
    skipped,
    accounts,
    selected: selected?.login ?? null,
  }
}

/**
 * How "Sign in with gh" starts `gh auth login`: the pseudo-terminal's process is the app's gh itself
 * with exactly those two arguments, so its exit is the end of the sign-in. Nothing is typed into it
 * by worfy. Outside Windows `/bin/sh` execs gh (`gh` from the login shell's PATH, or WORFY_GH).
 * Windows has no `/bin/sh`, and node-pty there looks a bare name up only in worfy's own Path, without
 * adding `.exe`: gh starts by its full path, the first gh.exe in the Path of `env` (the environment
 * the pseudo-terminal gets). A full-path WORFY_GH (`C:\…`, `\\server\share\…`) is that file, with `.exe` added
 * when it has no extension; a relative one (`tools\gh.exe`, `\opt\gh`) is refused rather than looked
 * up in every Path entry. Throws, with what to do, when there is no such file.
 */
export function signInCommand(gh: string, platform: NodeJS.Platform = process.platform, env: Readonly<Env> = {}, exists?: FileExists): { file: string; args: string[]; env?: Record<string, string> } {
  // A `.mjs` stand-in (tests), started by its absolute path: off Windows under the Node of
  // scriptRunner (src/main/program.ts), on Windows under node.exe of the Path of `env` (programStartInPty).
  let start: ProgramStart
  try {
    start = programStartInPty(gh, 'gh', { platform, env, exists })
  } catch (error) {
    throw new Error(`WORFY_GH: ${(error as Error).message}`, { cause: error })
  }
  if (start.args.length > 0) return { file: start.file, args: [...start.args, 'auth', 'login'], env: start.env }
  if (platform !== 'win32') return { file: '/bin/sh', args: ['-c', 'exec "$0" auth login', gh] }
  // The rule the first-run checks read WORFY_GH by too (src/main/program.ts).
  const path = windowsProgramPath(gh, exists ?? fileOrAlias)
  if (path.kind === 'full') {
    if (path.file === null) throw new Error(`${gh} was not found: WORFY_GH must name gh.exe by its full path`)
    return { file: path.file, args: ['auth', 'login'] }
  }
  if (path.kind === 'relative') throw new Error(`WORFY_GH must be a full path (C:\\… or \\\\server\\share\\…), not ${gh}`)
  const file = findOnPath(gh, env, exists)
  if (file === null) throw new Error(`${gh} was not found in the Path: install GitHub CLI or add its folder to the Path, then restart worfy`)
  return { file, args: ['auth', 'login'] }
}

/**
 * Why "Sign in with gh" would not change whose token gh takes (worfy-auth-check ticket 07, the owner's decision Q5 of
 * 2026-11-19): GH_TOKEN or GITHUB_TOKEN set, and not empty, in the environment worfy runs gh with. gh takes such a
 * variable over every account it stores, and `gh auth login` refuses while it is set; so the sign-in does not start,
 * and the step shows why and the command that removes the variable. Null when no such variable is set. Only the
 * names of the variables are read, never a value.
 */
export function signInBlock(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): SignInBlock | null {
  // An empty variable counts as unset, as gh reads it.
  const variables = TOKEN_VARIABLES.filter((name) => (valueOf(env, name, platform) ?? '') !== '')
  if (variables.length === 0) return null
  const names = variables.join(' and ')
  const it = variables.length === 1 ? 'it' : 'them'
  return {
    variables: [...variables],
    command: variables.map((name) => removeVariableCommand(name, platform)).join('; '),
    why: `${names} ${variables.length === 1 ? 'is' : 'are'} set in the environment worfy runs gh with. gh uses ${it} over every account it stores, so a sign-in would not change whose token gh takes, and gh auth login refuses while ${it} ${variables.length === 1 ? 'is' : 'are'} set. Run the command, remove ${it} from ${variableHome(platform)} too, then restart worfy and sign in.`,
  }
}

/** The value of `name` in `env`; on Windows the name compares without case, as the system does. */
function valueOf(env: Readonly<Record<string, string | undefined>>, name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== 'win32') return env[name]
  const key = Object.keys(env).find((each) => each.toUpperCase() === name)
  return key === undefined ? undefined : env[key]
}

/** The app's gh: its executable and the environment it runs in. */
export interface GhProgram {
  /** The program WORFY_GH names in place of gh; without it, `gh` from the PATH of `env`. */
  command?: string
  env: () => Promise<Record<string, string | undefined>>
}

/**
 * The pseudo-terminals of "Sign in with gh": the Terminal Nodes' registry (output kept for a
 * redraw, the size, SIGHUP then SIGKILL on close), but its process is `gh auth login` of the app's
 * gh instead of the user's shell.
 */
export function signInRegistry(
  gh: GhProgram,
  // As the Terminal Nodes' shells: on Windows the console of the node-pty package, so a gh that
  // exits leaves no console host behind (spawnShellPty, ADR-0063).
  spawn: SpawnPty = spawnShellPty,
  system: { platform?: NodeJS.Platform; exists?: FileExists } = {},
): TerminalRegistry {
  const platform = system.platform ?? process.platform
  return new TerminalRegistry({
    env: async () => Object.fromEntries(Object.entries(await gh.env()).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    platform,
    // The command is chosen for each sign-in: on Windows gh is looked for in the Path it will get.
    spawn: (_shell, _args, options) => {
      // No program of its own: WORFY_GH, as ghRunner takes it, so a caller that forgets it still runs the stand-in.
      const command = signInCommand(gh.command ?? appGhOverride() ?? 'gh', platform, options.env, system.exists)
      return spawn(command.file, command.args, command.env === undefined ? options : { ...options, env: { ...options.env, ...command.env } })
    },
  })
}
