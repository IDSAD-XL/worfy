// Handlers of the `prReview` domain (src/shared/ipc/pr-review.ts, worfy-pr-review ticket 07): the draft of a review of
// someone else's PR on this machine (src/main/github/pr-review-draft.ts), and its Agent review (ticket 08,
// src/main/github/pr-review-agent.ts). Every channel is `local`, so the link adapter refuses them to a Linked machine
// before any handler here runs. Only Start review (ticket 09) reads GitHub — once per PR, the files the account marked
// Viewed there, a GraphQL query through gh as the Project's account. Submit review (ticket 11, ADR-0112,
// src/main/github/pr-review-submit.ts) is the one write: one POST of the review on the person's click.
import { join } from 'node:path'
import { app } from 'electron'
import {
  prReviewAgentReview,
  prReviewChanged,
  prReviewCheck,
  prReviewDeleteComment,
  prReviewDiscard,
  prReviewDraft,
  prReviewDrafts,
  prReviewReadPull,
  prReviewSaveComment,
  prReviewSetViewed,
  prReviewStart,
  prReviewStopAgent,
  prReviewSubmit,
  type PrReviewDraftAnswer,
} from '../../shared/ipc/pr-review'
import { sharedNodeSessions } from '../agent/app-node-sessions'
import { sharedRegistry } from '../agent/app-registry'
import { agentEnv } from '../agent/env'
import { toEveryWindow } from '../broadcast'
import type { PrInbox } from '../github/inbox'
import { PrReviewAgent } from '../github/pr-review-agent'
import { appGithubHealth } from '../github/github-health'
import { PrReviewDrafts, viewedOnGithub, type GhCall } from '../github/pr-review-draft'
import { PrReviewSubmitter, submitLintArgs } from '../github/pr-review-submit'
import { accountAuth, ghRunner, type GhRunner } from '../github/prs'
import { harnessHomes, locateHarness, scriptEnv } from '../harness/locate'
import { harnessScriptEnv } from '../harness/script-env'
import { projectStore } from '../projects/store'
import { claudeHome } from '../storage/paths'
import { accountForGh, HARNESS_SCRIPT_TIMEOUT_MS, readGithubAccount, readProfileFolder, runHarnessScript, type GithubAccount } from '../workflow/profile'
import { defineHandler, emit, type HandlerModule } from './index'
import { projectRepoFolder, sharedPrInbox } from './pr-inbox'
import { inboxRow } from './pr-search'

/** The review drafts of a Project's PRs, by the Project's id. */
export interface PrReviewDraftsAccess {
  drafts: () => Pick<PrReviewDrafts, 'draft' | 'saveComment' | 'deleteComment' | 'setViewed' | 'discard' | 'list' | 'start'>
  /** The Project's root; throws for an unknown id. */
  root: (projectId: string) => string
  /** gh as the Project's account, for the files Viewed on github.com at Start review; absent — none are read. */
  github?: (projectId: string) => GhCall
  /** Agent review; absent — its channels are refused. */
  agent?: () => Pick<PrReviewAgent, 'start' | 'stop' | 'settled'>
  /** Submit review and the check of its dialog; absent — they are refused. */
  submitter?: () => Pick<PrReviewSubmitter, 'check' | 'submit'>
  /** The PR inbox, which reads a PR again once GitHub has its review (the approvals chip of its row), and when Review mode met a head its row does not know; absent — none. */
  inbox?: () => Pick<PrInbox, 'refresh'>
  /** Whether the PR is in the Project's PR inbox; absent — it is not. */
  inInbox?: (projectId: string, repo: string, number: number) => boolean
  /** Tells every window but `by`, whose person did it, that the draft was started, changed, submitted or discarded; absent — none. */
  changed?: (pull: { projectId: string; repo: string; number: number }, by: unknown) => void
}

/** The handlers over the drafts; tests pass their own. */
export function prReviewHandlers(access: PrReviewDraftsAccess = sharedAccess): HandlerModule {
  return [
    defineHandler(prReviewDraft, async ({ projectId, repo, number }) => {
      const root = access.root(projectId)
      return settledOf(access, { projectId, root, repo, number }, await access.drafts().draft(root, repo, number))
    }),
    // The other windows read the draft again after each change of it: a popover open there on a comment changed or deleted
    // here closes, and Finish review of a review submitted or discarded here is not offered (worfy-polish ticket 541).
    defineHandler(prReviewSaveComment, async ({ projectId, repo, number, head, ref, comment, anchor }, { event }) => {
      const answer = await access.drafts().saveComment(access.root(projectId), repo, number, { head, ref, comment, anchor })
      access.changed?.({ projectId, repo, number }, event.sender)
      return answer
    }),
    defineHandler(prReviewDeleteComment, async ({ projectId, repo, number, ref }, { event }) => {
      const answer = await access.drafts().deleteComment(access.root(projectId), repo, number, ref)
      access.changed?.({ projectId, repo, number }, event.sender)
      return answer
    }),
    defineHandler(prReviewSetViewed, async ({ projectId, repo, number, head, path, blob }, { event }) => {
      const answer = await access.drafts().setViewed(access.root(projectId), repo, number, head, path, blob)
      access.changed?.({ projectId, repo, number }, event.sender)
      return answer
    }),
    defineHandler(prReviewDiscard, async ({ projectId, repo, number }, { event }) => {
      const answer = await access.drafts().discard(access.root(projectId), repo, number)
      access.changed?.({ projectId, repo, number }, event.sender)
      return answer
    }),
    defineHandler(prReviewDrafts, ({ projectId }) => access.drafts().list(access.root(projectId))),
    defineHandler(prReviewStart, async ({ projectId, repo, number, head, files, restart }, { event }) => {
      const github = access.github?.(projectId)
      const root = access.root(projectId)
      const answer = await access.drafts().start(root, repo, number, { head, files, restart, viewed: github === undefined ? null : () => viewedOnGithub(github, repo, number) })
      access.changed?.({ projectId, repo, number }, event.sender)
      return settledOf(access, { projectId, root, repo, number }, answer)
    }),
    defineHandler(prReviewAgentReview, ({ projectId, repo, number, head, fill }) => agentOf(access).start({ projectId, root: access.root(projectId), repo, number, head, fill })),
    defineHandler(prReviewStopAgent, ({ projectId, repo, number }) => agentOf(access).stop({ projectId, root: access.root(projectId), repo, number })),
    defineHandler(prReviewCheck, ({ projectId, repo, number, event, body, comments }) => submitterOf(access).check(access.root(projectId), repo, number, { event, body, comments })),
    defineHandler(prReviewSubmit, async ({ projectId, repo, number, event, body, comments, removed, commit, head }, { event: call }) => {
      const answer = await submitterOf(access).submit(access.root(projectId), repo, number, { event, body, comments, removed, commit, head })
      access.changed?.({ projectId, repo, number }, call.sender)
      // GitHub has the review: the PR inbox reads the PR now, not at its next turn, so its approvals chip counts it.
      if (answer.outcome === 'submitted' || answer.outcome === 'already-submitted')
        void access
          .inbox?.()
          .refresh(repo, number)
          .catch((error: unknown) => console.warn('[pr-review] reading the PR again after Submit failed', error))
      return answer
    }),
    defineHandler(prReviewReadPull, async ({ projectId, repo, number }) => {
      // The inbox would take a PR it lacks in: that one is the search's to read.
      if (access.inbox === undefined || access.inInbox?.(projectId, repo, number) !== true) return { read: false }
      await access.inbox().refresh(repo, number)
      return { read: true }
    }),
  ]
}

function submitterOf(access: PrReviewDraftsAccess): Pick<PrReviewSubmitter, 'check' | 'submit'> {
  if (access.submitter === undefined) throw new Error('Submit review is not available here')
  return access.submitter()
}

/** The draft as read for the view, without a mark `writing` an earlier run of worfy left (PrReviewAgent.settled). */
async function settledOf(access: PrReviewDraftsAccess, pull: { projectId: string; root: string; repo: string; number: number }, answer: PrReviewDraftAnswer): Promise<PrReviewDraftAnswer> {
  return access.agent === undefined ? answer : access.agent().settled(pull, answer)
}

function agentOf(access: PrReviewDraftsAccess): Pick<PrReviewAgent, 'start' | 'stop'> {
  if (access.agent === undefined) throw new Error('Agent review is not available here')
  return access.agent()
}

let shared: PrReviewDrafts | undefined
let sharedAgent: PrReviewAgent | undefined

/** The app's drafts: the Profile folder from bin/profile; what waits for a write is written when worfy quits. */
export function sharedPrReviewDrafts(): PrReviewDrafts {
  if (shared !== undefined) return shared
  const drafts = new PrReviewDrafts({
    // The reason for no folder goes to the view, not to the log on each look.
    profileDir: async (root) => readProfileFolder({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined }),
  })
  // One listener for both: the watches of an Agent review end, and what waits is written.
  app.on('will-quit', () => {
    void sharedAgent?.closeAll()
    drafts.flushSync()
  })
  shared = drafts
  return drafts
}

/** The app's Agent review: Session Nodes of the app, its live Sessions, `prReview.changed` to every window. */
export function sharedPrReviewAgent(): PrReviewAgent {
  if (sharedAgent !== undefined) return sharedAgent
  const agent = new PrReviewAgent({
    drafts: sharedPrReviewDrafts(),
    profileDir: async (root) => readProfileFolder({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined }),
    sessions: { create: (projectId, near, vendor) => sharedNodeSessions().create(projectId, near, vendor) },
    registry: { find: (sessionId) => sharedRegistry().find(sessionId), get: (sessionId) => sharedRegistry().get(sessionId), observe: (listener) => sharedRegistry().observe(listener) },
    changed: (input) => toEveryWindow((client) => emit(client, prReviewChanged, input)),
  })
  sharedAgent = agent
  return agent
}

let sharedGithub: ((root: string) => GhCall) | undefined
let sharedSubmitter: PrReviewSubmitter | undefined

/** gh as the PR inbox runs it: WORFY_GH (a stand-in in tests) with the app's environment, else `gh` with the login shell's. */
function appGh(): GhRunner {
  const stub = process.env.WORFY_GH
  return ghRunner(stub ? { command: stub, env: () => Promise.resolve(process.env) } : { env: async () => (await agentEnv()).env })
}

/** The Project's GitHub account (`github.account`), read again on each Submit; null, with the reason, when there is none. */
async function projectAccount(root: string): Promise<GithubAccount> {
  return readGithubAccount({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined })
}

/**
 * The app's Submit review: gh of appGh as the account the Project's Profile names (none: nothing is posted), the
 * drafts of the app, review-draft-lint of the Harness on the machine, started as every Harness script is.
 */
export function sharedPrReviewSubmitter(): PrReviewSubmitter {
  sharedSubmitter ??= new PrReviewSubmitter({
    run: appGh(),
    account: projectAccount,
    drafts: sharedPrReviewDrafts(),
    health: appGithubHealth('Submit review'),
    folder: projectRepoFolder,
    profileDir: async (root) => readProfileFolder({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined }),
    lint: async (draft, root, rules) => {
      const harness = locateHarness(harnessHomes(claudeHome()))
      const env = scriptEnv(harness, await harnessScriptEnv())
      return runHarnessScript(join(harness.binDir, 'review-draft-lint'), submitLintArgs(root, rules), env, { stdin: draft, timeoutMs: HARNESS_SCRIPT_TIMEOUT_MS })
    },
  })
  return sharedSubmitter
}

/**
 * gh as the PR inbox runs it — WORFY_GH (a stand-in in tests) with the app's environment, else `gh` with the login
 * shell's — as the account the Profile of the Project at `root` names (accountAuth), made on first use.
 */
export function projectGithub(root: string): GhCall {
  if (sharedGithub === undefined) {
    const run = appGh()
    const auth = accountAuth({ account: async (root) => accountForGh(await readGithubAccount({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined })), run })
    sharedGithub = (at) => async (args) => run(args, at, await auth(at))
  }
  return sharedGithub(root)
}

/** `prReview.changed` to every window but `by`: that one has the draft in the answer to its own call. */
export const tellOtherWindows: NonNullable<PrReviewDraftsAccess['changed']> = (pull, by) =>
  toEveryWindow((client) => {
    if (client !== by) emit(client, prReviewChanged, pull)
  })

const sharedAccess: PrReviewDraftsAccess = { changed: tellOtherWindows, drafts: sharedPrReviewDrafts, root: (projectId) => projectStore().get(projectId).path, github: (projectId) => projectGithub(projectStore().get(projectId).path), agent: sharedPrReviewAgent, submitter: sharedPrReviewSubmitter, inbox: sharedPrInbox, inInbox: (projectId, repo, number) => inboxRow(projectId, repo, number) !== null }

export default prReviewHandlers() satisfies HandlerModule
