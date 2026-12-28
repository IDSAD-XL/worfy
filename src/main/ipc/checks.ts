// Handlers of the `checks` domain (src/shared/ipc/checks.ts): the gate state of a repository's
// worktrees and the pull requests of its Ticket branches. Read-only (ADR-0002, ADR-0005).
//
// A Project over several repositories (ADR-0045) gets its checks one repository at a time: the
// renderer asks `checks.repos` for them and `checks.get` for each. `git` and `gh` run only in a
// Project root or in one of its repositories, and `gh` looks up only `<epic>/<NN>` branches and the
// branches the workflow model names for that repository's Tickets (`Branch:`, Silent mode).
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { checksGet, checksPushed, checksRepos, checksUnwatch, checksWatch, reposOfTicket, type ChecksSnapshot, type ProjectRepos } from '../../shared/ipc/checks'
import type { InvokeInput } from '../../shared/ipc/channels'
import { parseTicketBranch } from '../../shared/workflow/ticket-ref'
import type { WorkflowModel } from '../../shared/workflow/types'
import { agentEnv } from '../agent/env'
import { gateStateWatch } from '../gate/state-watch'
import { GateReader, listWorktrees, type Worktree } from '../gate/state'
import { appGithubHealth, isSignInFailure, NO_GITHUB_HEALTH, type GithubHealth } from '../github/github-health'
import { accountAuth, ghRunner, PrTracker, type PrRead } from '../github/prs'
import { harnessHomes, locateHarness } from '../harness/locate'
import { harnessScriptEnv, type HarnessScriptEnv, type HarnessScriptEnvSource } from '../harness/script-env'
import { insideProjects } from '../link/caller'
import { projectStore } from '../projects/store'
import { insideUserTemp } from '../projects/temp-folder'
import { pushHandlers } from '../push/handlers'
import { appPush, type PushScheduler } from '../push/scheduler'
import { CHECKS_TOPIC } from '../push/transcripts'
import { claudeHome } from '../storage/paths'
import { claudeHomes } from '../storage/vendor-homes'
import { projectLayouts, type ProjectLayout, type ProjectRepo } from '../workflow/folder'
import { accountForGh, readGithubAccount } from '../workflow/profile'
import { defineHandler, emit, type HandlerModule } from './index'
import { workflowHub } from './workflow'

export interface ChecksService {
  gate: GateReader
  prs: PrTracker
  /** Lists the Project's worktrees, the checkout first; `git worktree list` by default. */
  worktrees?: (root: string) => Promise<Worktree[]>
  /** Whether a worktree lies inside %TEMP% of Windows (worfy-windows ticket 61); insideUserTemp by default. */
  insideTemp?: (path: string) => boolean
  /**
   * What the PR reads tell Health check (worfy-auth-check ticket 07): a sign-in GitHub refused puts the Project's GitHub
   * access row out of `ok`, the next read that answers takes it back. Nothing by default.
   */
  health?: GithubHealth
  /** Before each read of a subscription: the watch of the Gate's state is started when it does not run. Nothing by default. */
  watch?: () => void
}

type ChecksInput = InvokeInput<'checks.get'>

/**
 * Gate state of each worktree and the PRs of the Ticket branches: requested ones plus those of
 * worktrees whose branch is a Ticket's — `<epic>/<NN>`, or one `isTicketBranch` names. `projectRoot`:
 * the root of the Project `root` is a folder of, whose GitHub access row a refused sign-in speaks for.
 * Such a failure carries `signInFailed`, and its error is then the reason of that row.
 */
export async function readChecks(service: ChecksService, root: string, branches: readonly string[], isTicketBranch: (branch: string) => boolean = () => false, projectRoot: string = root): Promise<ChecksSnapshot> {
  const worktrees = await (service.worktrees ?? listWorktrees)(root)
  const worktreeBranches = worktrees.flatMap((worktree) => (worktree.branch !== null && (parseTicketBranch(worktree.branch) || isTicketBranch(worktree.branch)) ? [worktree.branch] : []))
  const [gated, prs] = await Promise.all([service.gate.read(root, worktrees), service.prs.read(root, [...new Set([...branches, ...worktreeBranches])])])
  // A worktree in %TEMP% carries a sign on its gate badge: Storage Sense may delete its files.
  const insideTemp = service.insideTemp ?? insideUserTemp
  return { root, worktrees: gated.map((worktree) => (insideTemp(worktree.path) ? { ...worktree, insideTemp: true as const } : worktree)), pulls: prs.pulls, gh: ghHealth(service.health ?? NO_GITHUB_HEALTH, prs, projectRoot, root) }
}

/**
 * gh's state in the repository `folder` as the badges show it, told to Health check: a refused sign-in names the reason of
 * the Project's GitHub access row.
 */
function ghHealth(health: GithubHealth, { gh, failedAt }: Pick<PrRead, 'gh' | 'failedAt'>, projectRoot: string, folder: string): ChecksSnapshot['gh'] {
  if (gh.available) {
    health.answered(projectRoot, folder)
    return gh
  }
  if (gh.error === null || !isSignInFailure(gh.error)) return gh
  health.failed(projectRoot, gh.error, folder, failedAt)
  return { ...gh, error: health.reason(projectRoot) ?? gh.error, signInFailed: true }
}

/** What main asks about a Project to know where its checks may run. */
export interface ChecksScope {
  /** Where the workflow of the Project at `root` lives, its repositories included. */
  layout(root: string): Promise<ProjectLayout>
  /** The workflow model of the Project at `root` when it is being watched; null otherwise. */
  model(root: string): Promise<WorkflowModel | null>
}

/** The app's: the shared layout cache and the models of the workflow hub. */
export const appChecksScope: ChecksScope = {
  layout: (root) => projectLayouts().get(root),
  model: (root) => workflowHub.model(root),
}

const realOrSelf = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** The same folder, by its path as given or by its real path. */
const sameFolder = (a: string, b: string): boolean => resolve(a) === resolve(b) || realOrSelf(a) === realOrSelf(b)

/** The Project whose root `root` is, or whose repository it is; null when it is neither for any Project. */
async function targetOf(root: string, projects: readonly { readonly path: string }[], scope: ChecksScope): Promise<{ project: string; repo: ProjectRepo | null; layout: ProjectLayout | null } | null> {
  const own = projects.find((project) => sameFolder(project.path, root))
  if (own) return { project: own.path, repo: null, layout: null }
  for (const project of projects) {
    const layout = await scope.layout(project.path)
    const repo = layout.repos.find((each) => sameFolder(each.path, root))
    if (repo) return { project: project.path, repo, layout }
  }
  return null
}

/**
 * The folder `root` is of the Project at `project`, which must be a Project of `projects`: its
 * root, or one of its repositories. Throws otherwise.
 */
async function targetIn(root: string, project: string, projects: readonly { readonly path: string }[], scope: ChecksScope): Promise<{ project: string; repo: ProjectRepo | null; layout: ProjectLayout | null }> {
  const asker = projects.find((each) => sameFolder(each.path, project))
  if (!asker) throw new Error(`${project} is not a Project of this Machine`)
  if (sameFolder(asker.path, root)) return { project: asker.path, repo: null, layout: null }
  const layout = await scope.layout(asker.path)
  const repo = layout.repos.find((each) => sameFolder(each.path, root))
  if (!repo) throw new Error(`${root} is not a folder of the Project ${asker.path}: neither its root nor one of its repositories`)
  return { project: asker.path, repo, layout }
}

/**
 * The branches the model names for Tickets checked in this root: every Ticket's in a Project of one
 * repository, only those of `repo`'s Tickets in a Project over several — a Ticket over several
 * repositories (ADR-0104) is a Ticket of each one its `Repo:` lines name.
 */
function namedBranches(model: WorkflowModel | null, repo: ProjectRepo | null, layout: ProjectLayout | null): Set<string> {
  const several = layout !== null && layout.repos.length > 1
  return new Set((model?.tickets ?? []).flatMap((ticket) => (ticket.branch && (!several || ticket.repo === repo?.name || (repo !== null && reposOfTicket(ticket).includes(repo.name))) ? [ticket.branch] : [])))
}

/**
 * A call from a Linked machine names a root inside a Project of `projects` (src/main/link/caller.ts);
 * any call names a Project root or one of its repositories, and branches of its Tickets. A call
 * that names the Project asking (`project`) is judged by that Project alone: a repository of it
 * that is also a Project of its own still takes the branches of the asking Project's Tickets.
 */
export function checksHandlers(
  service: ChecksService,
  projects: () => readonly { readonly path: string }[] = () => projectStore().list(),
  scope: ChecksScope = appChecksScope,
  push: PushScheduler = appPush,
): HandlerModule {
  const asked = async ({ root, project }: ChecksInput, event: { readonly sender?: unknown }) => {
    const resolved = insideProjects(event, resolve(root), projects, 'the Project root')
    // The Project that asks, when the caller names it: a Linked machine only one inside the Projects.
    const asker = project === undefined ? undefined : insideProjects(event, resolve(project), projects, 'the Project')
    const target = asker === undefined ? await targetOf(resolved, projects(), scope) : await targetIn(resolved, asker, projects(), scope)
    if (target === null) throw new Error(`${root} is neither the root of a Project nor one of its repositories`)
    return { resolved, target }
  }
  const checks = async (input: ChecksInput, event: { readonly sender?: unknown }): Promise<ChecksSnapshot> => {
    const { branches } = input
    const { resolved, target } = await asked(input, event)
    const named = namedBranches(await scope.model(target.project), target.repo, target.layout)
    const foreign = branches.find((branch) => parseTicketBranch(branch) === null && !named.has(branch))
    if (foreign !== undefined) throw new Error(`${foreign} is not the branch of a Ticket of this Project`)
    return readChecks(service, resolved, branches, (branch) => named.has(branch), target.project)
  }
  const watched = pushHandlers<ChecksInput, ChecksSnapshot>(push, {
    channel: checksWatch.name,
    source: (input, caller) => ({
      topics: [CHECKS_TOPIC],
      read: () => {
        service.watch?.()
        return checks(input, caller)
      },
      allowed: () => asked(input, caller),
    }),
    send: (target, input, update) => emit(target, checksPushed, { ...input, ...update }),
  })
  return [
    defineHandler(checksGet, (input, { event }) => checks(input, event)),
    defineHandler(checksWatch, watched.watch),
    defineHandler(checksUnwatch, watched.unwatch),
    defineHandler(checksRepos, async ({ root }, { event }): Promise<ProjectRepos> => {
      const resolved = insideProjects(event, resolve(root), projects, 'the Project root')
      const project = projects().find((each) => sameFolder(each.path, resolved))
      if (!project) throw new Error(`${root} is not the root of a Project`)
      const layout = await scope.layout(project.path)
      return { mode: layout.mode, repos: layout.repos.map(({ name, path }) => ({ name, path })) }
    }),
  ]
}

export interface AppPrTrackerOptions {
  /** Claude Code's home, whose `bin/profile` names the Project's GitHub account. */
  claudeHome: string
  /** The gh executable; `gh` from the environment's PATH by default. */
  command?: string | undefined
  /** The environment of gh. */
  env: () => Promise<Record<string, string | undefined>>
  /**
   * The environment of `bin/profile`: the Harness scripts' own (harnessScriptEnv), the login
   * shell's, whatever gh runs with.
   */
  profileEnv: () => Promise<HarnessScriptEnv>
  /** Where the reason a Project has no account goes; console.warn by default. */
  log?: ((message: string) => void) | undefined
  now?: () => number
}

/**
 * The PR tracker with the Project's GitHub account (ADR-0020): each read runs gh with GH_TOKEN of
 * the account the Profile names, or with the environment's own account when it names none. The
 * Profile is read again on each read that runs gh, so an edited Profile counts without a restart;
 * the reason for no account is logged once per Project until it changes, not once a minute. A Profile
 * that could not be read is a failed read of the tracker, with that reason (accountForGh).
 */
export function appPrTracker(options: AppPrTrackerOptions): PrTracker {
  const run = ghRunner({ command: options.command, env: options.env })
  const log = options.log ?? ((message: string) => console.warn(message))
  const lastReason = new Map<string, string | null>()
  const account = async (root: string): Promise<string | null> => {
    const env = await options.profileEnv()
    let message: string | null = null
    const read = await readGithubAccount({ root, claudeHome: options.claudeHome, env, log: (line) => void (message = line) })
    const login = accountForGh(read)
    if (lastReason.get(root) !== read.reason) {
      lastReason.set(root, read.reason)
      if (message !== null) log(message)
    }
    return login
  }
  return new PrTracker({ run, auth: accountAuth({ account, run }), ...(options.now ? { now: options.now } : {}) })
}

export interface AppPrSources {
  claudeHome: string
  /** worfy's own environment: WORFY_GH is read from it, and a gh stub runs with it. */
  processEnv: Record<string, string | undefined>
  /** The login shell's environment, for the real gh. */
  loginEnv: () => Promise<Record<string, string | undefined>>
  /** The Harness scripts' environment, for `bin/profile`. */
  scriptEnv: HarnessScriptEnvSource
}

/**
 * The options of the app's PR tracker. gh: WORFY_GH when set (tests point it at a stub) with the
 * app's own environment, else `gh` with the login shell's environment, since an app started from
 * Finder has a bare PATH (ADR-0007). `bin/profile` runs with the Harness scripts' environment
 * either way: WORFY_GH replaces only the gh program (worfy-harness ticket 45).
 */
export function appPrOptions(sources: AppPrSources): AppPrTrackerOptions {
  const stub = sources.processEnv.WORFY_GH
  const env = stub ? () => Promise.resolve(sources.processEnv) : sources.loginEnv
  return { claudeHome: sources.claudeHome, command: stub || undefined, env, profileEnv: sources.scriptEnv }
}

function appPrs(): PrTracker {
  return appPrTracker(appPrOptions({ claudeHome: claudeHome(), processEnv: process.env, loginEnv: async () => (await agentEnv()).env, scriptEnv: harnessScriptEnv }))
}

let sharedPrs: PrTracker | undefined

/**
 * The app's one PR tracker: the PR badges and the Autopilot run's narrow-round reads
 * (src/main/ipc/autopilot.ts, worfy-harness ticket 20) share it, so gh runs at most once per
 * interval for both.
 */
export function sharedPrTracker(): PrTracker {
  sharedPrs ??= appPrs()
  return sharedPrs
}

const gateWatch = gateStateWatch(
  () => locateHarness(harnessHomes(claudeHome())).gateDir,
  () => appPush.touch(CHECKS_TOPIC),
)

export default checksHandlers({ gate: new GateReader({ home: claudeHome(), transcriptHomes: claudeHomes, env: harnessScriptEnv }), prs: sharedPrTracker(), health: appGithubHealth('PR badges'), watch: gateWatch.ensure })
