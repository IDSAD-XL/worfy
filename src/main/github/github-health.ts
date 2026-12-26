// What the GitHub features of main tell Health check (worfy-auth-check ticket 07; spec, the solution, points 4
// and 5): the PR inbox, the PR badges, the gate queue, Flight recorder, the review offer's probe and Send of the
// drafts of replies run gh as a Project's GitHub account, and a sign-in GitHub refused there used to go to the log
// only. Now such a failure puts the Project's GitHub access row (src/main/first-run/checks.ts) out of `ok` at
// once (HealthReports.reportFailure), and the first answer of gh after it takes the row back (reportOk).
//
// - Only a refused sign-in is reported: no gh login for the account, a token GitHub does not take (HTTP 401,
//   "Bad credentials"), gh without any token ("gh auth login"), an organization's SAML enforcement. No network, a
//   timeout, GitHub's 5xx and its rate limit are not the sign-in's fault and change no row.
// - Once per failure: the same reason of a feature for a Project is reported once, so a view that asks every few
//   seconds does not start a re-check each time; the first answer after it reports the success once. It is a repeat only
//   while the row is red: once "Check again" has taken the row out of `fail`, the next refusal counts as new.
// - A Project over several repositories is refused repository by repository (worfy-polish 490; Send and Submit review:
//   498): the row goes back to `ok` when none of its folders is refused any more. A folder the Project no longer has counts
//   no longer. A refusal of the account itself (signInFailed) is of no folder: any answer ends it.
// - The reason is gh's first line with the feature's name, through redactSecrets(), as HealthReports passes it
//   again: a login, a variable's name, an organization's name — never a token.
// - A folder of no Project of this Machine reports nothing.
import { relative, isAbsolute, resolve } from 'node:path'
import type { Check, CheckProject, FirstRunReport } from '../../shared/ipc/first-run'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { healthReports, type HealthReports } from '../first-run/health-reports'
import { realpathOrSelf } from '../projects/real-path'
import { projectStore } from '../projects/store'
import { projectLayouts } from '../workflow/folder'

/** gh's and accountAuth's words of a sign-in GitHub refused. */
const SIGN_IN_FAILURE = [
  // accountAuth (src/main/github/prs.ts): the Profile's account has no gh login, or gh printed no token for it.
  /\bno gh login for\b/u,
  /\bprinted no token\b/u,
  /\bno oauth token found\b/u,
  // A token GitHub does not take: invalid, revoked or expired.
  /\bBad credentials\b/iu,
  /\bHTTP 401\b/u,
  // gh has no token at all (exit 4): "To get started with GitHub CLI, please run: gh auth login".
  /\bgh auth login\b/u,
  // An organization with SAML single sign-on the token is not authorized for.
  /\bSAML\b/u,
]

/** Whether gh's reason is a sign-in GitHub refused, and not the network, a timeout or a rate limit. */
export function isSignInFailure(reason: string | null | undefined): boolean {
  if (reason == null || reason === '') return false
  return SIGN_IN_FAILURE.some((pattern) => pattern.test(reason))
}

/**
 * gh's words when GitHub gave no answer at all (worfy-polish 233): the network after the Mac's sleep, Wi-Fi, a VPN.
 * gh prints its own "error connecting to <host>" when the request could not be sent, else Go's net and net/http
 * errors as they are ("Post \"https://…\": dial tcp: lookup …: no such host").
 */
const CONNECTION_FAILURE = [
  // gh's own reason, followed by "check your internet connection or https://githubstatus.com".
  /\berror connecting to\b/u,
  // Go's net: the connection could not be made, or the name could not be resolved.
  /\bdial tcp\b/u,
  /\bno such host\b/u,
  /\bconnection refused\b/u,
  /\bnetwork is unreachable\b/u,
  /\bno route to host\b/u,
  // Go's net: the connection broke or stayed silent.
  /\bconnection reset by peer\b/u,
  /\bi\/o timeout\b/u,
  // The system's ETIMEDOUT as macOS words it: "read tcp …: read: operation timed out".
  /\boperation timed out\b/u,
  // Go's net/http: the TLS handshake or the headers did not come in time.
  /\bTLS handshake timeout\b/u,
  /\bClient\.Timeout exceeded\b/u,
]

/** An HTTP status in gh's reason: GitHub answered, whatever words follow. */
const HTTP_STATUS = /\bHTTP [1-5]\d\d\b/u

/** Whether gh's reason says GitHub gave no answer — not a status GitHub answered, a refused sign-in or a rate limit. */
export function isConnectionFailure(reason: string | null | undefined): boolean {
  if (reason == null || reason === '' || isSignInFailure(reason) || HTTP_STATUS.test(reason)) return false
  return CONNECTION_FAILURE.some((pattern) => pattern.test(reason))
}

/**
 * What a GitHub feature tells Health check about the Project at `root`. `folder` — the repository gh ran in, for a feature
 * that reads those of a Project one by one; `root` by default.
 */
export interface GithubHealth {
  /**
   * gh failed in the Project at `root`: reported when it is a refused sign-in (isSignInFailure), else nothing. `at` — when
   * gh ran, for a feature that keeps a failure and shows it again: that run is reported once, whatever became of the row.
   */
  failed(root: string, reason: string, folder?: string, at?: number): void
  /** The account itself is refused, whatever the repository (Send without `github.account` or without a gh login for it): any answer ends it. */
  signInFailed(root: string, reason: string): void
  /** gh answered as the Project's account: the row goes back to `ok` when this feature reported it and no other folder is refused. */
  answered(root: string, folder?: string): void
  /** The detail of the Project's GitHub access row while it is not `ok`; null otherwise. */
  reason(root: string): string | null
}

/** Reports nothing: a feature built without Health check (most tests). */
export const NO_GITHUB_HEALTH: GithubHealth = { failed: () => undefined, signInFailed: () => undefined, answered: () => undefined, reason: () => null }

export interface GithubHealthOptions {
  /** The feature, as the reason names it ("PR inbox"). */
  feature: string
  reports: Pick<HealthReports, 'reportFailure' | 'reportOk' | 'current'>
  /** The Project of this Machine whose folder `root` is, or lies in; undefined for none. */
  project: (root: string) => CheckProject | undefined
  /** The folders of the Project's repositories now; null when they could not be read. Without it none is known to be gone. */
  folders?: (project: CheckProject) => Promise<readonly string[] | null>
}

/**
 * The words of Send and Submit review (noAccountReason, src/main/github/pr-reply-send.ts) for a Profile without a usable
 * `github.account`. A row at `warn` says that already, and a re-check would say it again.
 */
const NO_ACCOUNT = /\bnames no GitHub account\b|\bgithub\.account is not a GitHub login\b/u

/** The key of a refusal of the account itself, in place of a folder's. */
const ACCOUNT = ''

/** One folder is one key, whatever path names it. */
const folderKey = (folder: string): string => realpathOrSelf(resolve(folder))

/** The first line of gh's reason, without a token. */
const firstLine = (text: string): string => redactSecrets(text.trim().split(/\r?\n/u)[0]?.trim() ?? '')

/** The step of a reported row: what the user does next. */
const stepOf = (feature: string): string => `GitHub refused the sign-in of the ${feature}. Health check checks this row again: follow the fix it then names`

export function githubHealth(options: GithubHealthOptions): GithubHealth {
  /** The last reason of each refused folder, by the Project's id; a Project with none is not in it. */
  const refused = new Map<string, Map<string, string>>()
  /**
   * The run of gh whose failure was reported last, by Project and folder. It outlives the refusal: a feature shows a
   * failure again until its next run of gh, also after an answer elsewhere or a check has taken the row back.
   */
  const reportedAt = new Map<string, number>()
  const report = (root: string, reason: string, key: string, at?: number): void => {
    const project = options.project(root)
    if (project === undefined) return
    const text = `${options.feature}: ${firstLine(reason)}`
    if (at !== undefined) {
      const run = `${project.id}\u0000${key}`
      if (reportedAt.get(run) === at) return
      reportedAt.set(run, at)
    }
    const folders = refused.get(project.id) ?? new Map<string, string>()
    refused.set(project.id, folders)
    const status = accessRow(options.reports.current(), project.id)?.status
    // The sign-in was good meanwhile (`warn`: gh works without a github.account): what was refused before is over.
    if (status === 'ok' || status === 'warn') folders.clear()
    const told = (status !== 'unknown' && [...folders.values()].includes(text)) || (status === 'warn' && NO_ACCOUNT.test(text))
    folders.set(key, text)
    if (!told) options.reports.reportFailure('github-access', project, text, stepOf(options.feature))
  }
  /** The refused folders of `project` that `is` takes are refused no longer; the last one takes the row back. */
  const over = (project: CheckProject, is: (key: string) => boolean): void => {
    const folders = refused.get(project.id)
    if (folders === undefined) return
    for (const key of [...folders.keys()]) if (is(key)) folders.delete(key)
    if (folders.size > 0) return
    refused.delete(project.id)
    options.reports.reportOk('github-access', project)
  }
  /**
   * A repository taken out of the Project is read no more, so nothing else would end its refusal. Nor would it end for the
   * common folder of a Project over several, which the badges read too: once the sign-in is back, gh finds no repository there.
   */
  const forgetGone = async (project: CheckProject): Promise<void> => {
    const now = await options.folders?.(project).catch(() => null)
    if (now == null) return
    const known = new Set(now.map(folderKey))
    over(project, (key) => !known.has(key))
  }
  return {
    failed: (root, reason, folder = root, at) => {
      if (isSignInFailure(reason)) report(root, reason, folderKey(folder), at)
    },
    signInFailed: (root, reason) => report(root, reason, ACCOUNT),
    answered: (root, folder = root) => {
      const project = options.project(root)
      if (project === undefined || !refused.has(project.id)) return
      const answered = folderKey(folder)
      over(project, (key) => key === answered || key === ACCOUNT)
      if (refused.has(project.id)) void forgetGone(project)
    },
    reason: (root) => {
      const project = options.project(root)
      if (project === undefined) return null
      return accessDetail(options.reports.current(), project.id)
    },
  }
}

const accessRow = (report: FirstRunReport | null, projectId: string): Check | undefined => report?.checks.find((check) => check.id === 'github-access' && check.project?.id === projectId)

/** The detail of the GitHub access row of Project `projectId` while it is not `ok`. */
export function accessDetail(report: FirstRunReport | null, projectId: string): string | null {
  const row = accessRow(report, projectId)
  return row === undefined || row.status === 'ok' || row.detail === '' ? null : row.detail
}

/** The Project of `projects` whose folder is `root` or holds it (a repository of a Project over several), the deepest first. */
export function projectOfFolder(projects: readonly { id: string; name: string; path: string }[], root: string): CheckProject | undefined {
  let found: { id: string; name: string; path: string } | undefined
  for (const project of projects) {
    const inside = relative(project.path, root)
    if (inside.startsWith('..') || isAbsolute(inside)) continue
    if (found === undefined || project.path.length > found.path.length) found = project
  }
  return found === undefined ? undefined : { id: found.id, name: found.name }
}

/** The folders of the Project's repositories by its layout, or its root for a Project of one; null when the layout could not be read. */
async function foldersOf({ id }: CheckProject): Promise<readonly string[] | null> {
  const { path } = projectStore().get(id)
  // A `reason` without `failed` is the Full-mode fallback: it lists no repositories, and there may be some.
  const { failed, reason, repos } = await projectLayouts().get(path)
  if (failed || reason !== null) return null
  return repos.length > 0 ? repos.map((repo) => repo.path) : [path]
}

/** The app's reporter of a feature: the one Health check report, the Projects of this Machine. */
export function appGithubHealth(feature: string): GithubHealth {
  return githubHealth({ feature, reports: healthReports(), project: (root) => projectOfFolder(projectStore().list(), root), folders: foldersOf })
}
