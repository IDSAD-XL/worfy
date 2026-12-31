// Handlers of the `prInbox` domain (src/shared/ipc/pr-inbox.ts, worfy-pr-inbox ticket 02), and the app's one PR inbox
// reader (src/main/github/inbox.ts): it reads the Projects of this Machine only, so a Linked machine gets the snapshot
// of the Project machine through these channels and never polls GitHub itself. Every change of a Project's inbox
// reaches every client as `prInbox.changed`, and the PR inbox notifications of main (worfy-pr-inbox ticket 07,
// appPrInboxSource). `prInbox.digest` answers the morning digest to a window of this Machine (inbox-digest.ts).
//
// The drafts of replies and Send (worfy-pr-inbox ticket 05, src/main/github/pr-reply-send.ts): `local` channels, so
// the link adapter refuses them to a Linked machine before any handler here runs (ADR-0105).
import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import { prInboxChanged, prInboxDigest, prInboxDiscard, prInboxDrafts, prInboxGet, prInboxMarkSeen, prInboxSaveDraft, prInboxSend } from '../../shared/ipc/pr-inbox'
import type { RepoInProject } from '../../shared/pr-inbox/rows'
import { prInboxDigestOf } from '../../shared/settings/app-settings'
import { agentEnv } from '../agent/env'
import { toEveryWindow } from '../broadcast'
import { healthReports } from '../first-run/health-reports'
import { appGithubHealth } from '../github/github-health'
import { reposInProject } from '../github/in-project'
import { PrInbox, remoteHosts, remoteRepos, repoFolder, type PrInboxProject } from '../github/inbox'
import { PrInboxDigest } from '../github/inbox-digest'
import { PrReplySender } from '../github/pr-reply-send'
import type { PrInboxSource } from '../notify'
import { appSettingsStore } from '../settings/store'
import { ghRunner, type GhRunner } from '../github/prs'
import { harnessHomes, locateHarness, scriptEnv } from '../harness/locate'
import { harnessScriptEnv } from '../harness/script-env'
import { prInboxSetting } from '../projects/pr-inbox-state'
import { projectStore } from '../projects/store'
import { claudeHome } from '../storage/paths'
import { projectLayouts } from '../workflow/folder'
import { accountForGh, HARNESS_SCRIPT_TIMEOUT_MS, readGithubAccount, readProfileFolder, runHarnessScript, type GithubAccount } from '../workflow/profile'
import { defineHandler, emit, type HandlerModule } from './index'

/** The drafts of replies of a Project's PRs and their Send, by the Project's id. */
export interface PrReplyDraftsAccess {
  sender: () => Pick<PrReplySender, 'drafts' | 'save' | 'discard' | 'send'>
  /** The Project's root; throws for an unknown id. */
  root: (projectId: string) => string
}

/** The handlers over a reader, the drafts and the morning digest; tests pass their own. */
export function prInboxHandlers(
  inbox: () => Pick<PrInbox, 'ensureRead' | 'readOnOpen' | 'readAgain' | 'snapshot' | 'markSeen' | 'refresh'>,
  drafts: PrReplyDraftsAccess = sharedDrafts,
  digest: () => Pick<PrInboxDigest, 'ask'> = sharedPrInboxDigest,
): HandlerModule {
  return [
    defineHandler(prInboxDigest, async () => digest().ask()),
    defineHandler(prInboxGet, async ({ projectId, opened, again }) => {
      // Retry (worfy-polish 622), or the view was opened (worfy-polish 125): a read out of turn, each within its limits.
      if (again === true) await inbox().readAgain(projectId)
      else if (opened === true) await inbox().readOnOpen(projectId)
      else await inbox().ensureRead(projectId)
      return inbox().snapshot(projectId)
    }),
    defineHandler(prInboxMarkSeen, async ({ projectId, repo, number }) => inbox().markSeen(projectId, repo, number)),
    defineHandler(prInboxDrafts, ({ projectId, repo, number }) => drafts.sender().drafts(drafts.root(projectId), repo, number)),
    defineHandler(prInboxSaveDraft, ({ projectId, repo, number, item, body }) => drafts.sender().save(drafts.root(projectId), repo, number, item, body)),
    defineHandler(prInboxDiscard, ({ projectId, repo, number, item, body }) => drafts.sender().discard(drafts.root(projectId), repo, number, item, body)),
    defineHandler(prInboxSend, async ({ projectId, repo, number, items }) => {
      const answer = await drafts.sender().send(drafts.root(projectId), repo, number, items)
      // GitHub has a reply the inbox does not: this PR is read again now, once per Send (worfy-polish 429), not at the
      // next search. The answer of Send does not wait for it.
      if (answer.results.some(({ outcome }) => outcome === 'sent' || outcome === 'already-sent')) {
        void inbox()
          .refresh(repo, number)
          .catch((error: unknown) => console.warn(`[pr-inbox] ${repo}#${number} was not read again after Send`, error))
      }
      return answer
    }),
  ]
}

/** The Projects of this Machine with their data folders. */
function machineProjects(): PrInboxProject[] {
  const store = projectStore()
  return store.list().map((project) => ({ id: project.id, root: project.path, dataDir: store.dataDir(project.id) }))
}

/** The folders of the Project's repositories: those of its layout, or its root for a Project of one repository. */
async function repoFolders(root: string): Promise<string[]> {
  const layout = await projectLayouts().get(root)
  return layout.repos.length > 0 ? layout.repos.map((repo) => repo.path) : [root]
}

/** What the Tickets of the Project call its repositories (reposInProject). */
export const projectRepoNames = async (root: string): Promise<Map<string, RepoInProject>> => reposInProject(await projectLayouts().get(root), (folder) => remoteRepos([folder]))

/** The servers of the Project's repositories and their names there, one not on github.com included. */
export const projectRemotes = async (root: string): Promise<{ host: string; repo: string }[]> => remoteHosts(await repoFolders(root))

/** The folder of the Project's repository `repo`, by which Send and Submit review tell Health check of a refusal of GitHub (worfy-polish 498). */
export const projectRepoFolder = async (root: string, repo: string): Promise<string> => repoFolder(root, await repoFolders(root), repo)

let shared: PrInbox | undefined
let sharedSender: PrReplySender | undefined

/** gh as the PR badges run it (src/main/ipc/checks.ts): WORFY_GH (a stub in tests) with the app's own environment, else `gh` with the login shell's. */
function appGh(): GhRunner {
  const stub = process.env.WORFY_GH
  return ghRunner(stub ? { command: stub, env: () => Promise.resolve(process.env) } : { env: async () => (await agentEnv()).env })
}

/**
 * The Project's GitHub account, read again on each call (`read`); the reason for none goes to `log` once per Project
 * until it changes (worfy-auth-check ticket 07), not on every read of the PR inbox and not never. Rejects when the
 * Profile could not be read (worfy-polish 429): that read of the inbox failed, and gh's own account does not take the
 * place of the one the Profile may name.
 */
export function accountOncePerProject(read: (root: string) => Promise<GithubAccount>, log: (message: string) => void = (message) => console.warn(message)): (root: string) => Promise<string | null> {
  const last = new Map<string, string | null>()
  return async (root) => {
    const answer = await read(root)
    const account = accountForGh(answer)
    const { reason } = answer
    if (last.get(root) !== reason) {
      last.set(root, reason)
      if (reason !== null) log(`[pr-inbox] ${root}: the PR inbox reads with gh's own account, because ${reason}`)
    }
    return account
  }
}

/** The Project's GitHub account from its Profile, or the reason for none, read again on each call. */
const readAccount = async (root: string): Promise<GithubAccount> => readGithubAccount({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined })

/** The account the PR inbox reads with; the reason for none is logged once per Project. */
const projectAccount = accountOncePerProject(readAccount)

/** Those who follow the changes of the app's reader in main: the PR inbox notifications (src/main/notify.ts). */
const changeListeners = new Set<(projectId: string) => void>()

/**
 * The app's reader: gh of appGh, the account of the Project's Profile. A sign-in GitHub refused goes to Health check
 * (worfy-auth-check ticket 07), and every change of Health check's report reaches the views of the Projects whose
 * inbox shows such a failure: their error is the reason of the GitHub access row, which a re-check rewrites.
 */
export function sharedPrInbox(): PrInbox {
  if (shared !== undefined) return shared
  const reader = new PrInbox({
    run: appGh(),
    projects: machineProjects,
    enabled: (project) => prInboxSetting(project.dataDir),
    account: projectAccount,
    repos: async (root) => remoteRepos(await repoFolders(root)),
    inProject: projectRepoNames,
    onChange: (projectId) => {
      toEveryWindow((client) => emit(client, prInboxChanged, { projectId }))
      for (const listener of changeListeners) listener(projectId)
    },
    // GitHub's notifications as a trigger (ticket 08): its own poll interval while a worfy window has the focus.
    notifications: { focused: () => BrowserWindow.getFocusedWindow() !== null },
    health: appGithubHealth('PR inbox'),
  })
  shared = reader
  healthReports().subscribe(() => {
    for (const project of machineProjects()) {
      if (reader.snapshot(project.id).signInFailed === true) toEveryWindow((client) => emit(client, prInboxChanged, { projectId: project.id }))
    }
  })
  return reader
}

/**
 * The app's drafts and Send: gh of appGh as the account the Project's Profile names (none: nothing is sent), the Profile folder from bin/profile,
 * and review-draft-lint of the Harness on the machine, started as every Harness script is.
 */
export function sharedPrReplySender(): PrReplySender {
  if (sharedSender !== undefined) return sharedSender
  const run = appGh()
  sharedSender = new PrReplySender({
    run,
    // With the reason for none: the refusal of Send says it.
    account: readAccount,
    health: appGithubHealth('Send of replies'),
    folder: projectRepoFolder,
    // The reason for no folder goes to the view with the drafts, not to the log on each look.
    profileDir: async (root) => readProfileFolder({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined }),
    repos: async (root) => remoteRepos(await repoFolders(root)),
    lint: async (draft, root, rules) => {
      const harness = locateHarness(harnessHomes(claudeHome()))
      const env = scriptEnv(harness, await harnessScriptEnv())
      const args = ['--reply', '-', '-C', root, ...(rules === null ? [] : ['--rules', rules])]
      return runHarnessScript(join(harness.binDir, 'review-draft-lint'), args, env, { stdin: draft, timeoutMs: HARNESS_SCRIPT_TIMEOUT_MS })
    },
  })
  return sharedSender
}

const sharedDrafts: PrReplyDraftsAccess = { sender: sharedPrReplySender, root: (projectId) => projectStore().get(projectId).path }

/** Starts the app's reader: every Project of this Machine whose search is due is read. Returns its stop. */
export function startPrInbox(): () => void {
  return sharedPrInbox().start()
}

/** The app's reader as the PR inbox notifications read it (installPrInboxNotifications of src/main/notify.ts). */
export function appPrInboxSource(): PrInboxSource {
  return {
    snapshot: (projectId) => sharedPrInbox().snapshot(projectId),
    onChange: (listener) => {
      changeListeners.add(listener)
      return () => void changeListeners.delete(listener)
    },
  }
}

let digest: PrInboxDigest | undefined

/** The morning digest of this Machine's Projects (src/main/github/inbox-digest.ts), over the app's reader. */
export function sharedPrInboxDigest(): PrInboxDigest {
  digest ??= new PrInboxDigest({
    snapshots: () => machineProjects().map((project) => sharedPrInbox().snapshot(project.id)),
    enabled: () => prInboxDigestOf(appSettingsStore().get()),
    // Read at each ask, so an e2e test may move main's clock.
    now: () => Date.now(),
  })
  return digest
}

export default prInboxHandlers(sharedPrInbox) satisfies HandlerModule
