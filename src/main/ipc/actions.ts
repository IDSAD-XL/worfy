// Handlers of the `actions` domain (src/shared/ipc/actions.ts): "Ship ticket", "Run wave",
// "Process gate queue" (this Machine's role from the app's gate queue reader, ./gate-queue.ts), "Draft replies", "Fix
// checks", "Resolve conflicts" and "Address comments" (the app's PR inbox, Layouts, Bindings, Claude home, Orchestrators
// and Session Nodes), "Record owner check" (the app's Acceptance service, ./acceptance.ts, keeps it as "Sent"; many of one click in one file, ../acceptance/list-file.ts; several decisions at once in one message), and the Tickets "Ship ticket" has a live Session for. The work itself is src/main/actions/launch.ts;
// here it is wired to the app's Projects, Sessions, Orchestrators and Bindings, and its changes go
// to every client.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { actionsGateQueue, actionsLaunches, actionsLaunchesChanged, actionsOwnerCheck, actionsOwnerChecks, actionsPrFollow, actionsPrReply, actionsRunWave, actionsShipTicket, type LaunchesSnapshot } from '../../shared/ipc/actions'
import type { VendorId } from '../../shared/vendors/vendor'
import { canNameLists, removeOwnerCheckList, writeOwnerCheckList } from '../acceptance/list-file'
import { ActionLauncher, type PrFollowDeps } from '../actions/launch'
import { sharedNodeSessions } from '../agent/app-node-sessions'
import { sharedOrchestrators } from '../agent/app-orchestrators'
import { sharedRegistry } from '../agent/app-registry'
import { toEveryWindow } from '../broadcast'
import { ClaudeHomeRegistry } from '../claude-home/registry'
import type { PrInbox } from '../github/inbox'
import { appNow } from '../clock'
import { harnessScriptEnv } from '../harness/script-env'
import { bindingStore } from '../layout/bindings'
import { layoutStore } from '../layout/store'
import { readProjectSettings } from '../projects/settings'
import { projectStore } from '../projects/store'
import { claudeHome } from '../storage/paths'
import { claudeHomes } from '../storage/vendor-homes'
import { readWorkflow } from '../workflow/reader'
import { sharedGateQueue } from './gate-queue'
import { defineHandler, emit, type HandlerModule } from './index'

/** The handlers over a launcher; tests pass their own. */
export function actionsHandlers(launcher: () => Pick<ActionLauncher, 'shipTicket' | 'runWave' | 'gateQueue' | 'prReply' | 'prFollow' | 'ownerCheck' | 'ownerChecks' | 'launched'>): HandlerModule {
  return [
    defineHandler(actionsShipTicket, ({ projectId, epic, num, near }) =>
      near ? launcher().shipTicket(projectId, epic, num, near) : launcher().shipTicket(projectId, epic, num),
    ),
    defineHandler(actionsRunWave, ({ projectId, epic }) => launcher().runWave(projectId, epic)),
    defineHandler(actionsGateQueue, ({ projectId }) => launcher().gateQueue(projectId)),
    defineHandler(actionsPrReply, ({ projectId, repo, pr }) => launcher().prReply(projectId, repo, pr)),
    defineHandler(actionsPrFollow, ({ projectId, repo, pr, action, near }) => (near ? launcher().prFollow(projectId, repo, pr, action, near) : launcher().prFollow(projectId, repo, pr, action))),
    defineHandler(actionsOwnerCheck, ({ projectId, ...decision }) => launcher().ownerCheck(projectId, decision)),
    defineHandler(actionsOwnerChecks, ({ projectId, decisions }) => launcher().ownerChecks(projectId, decisions)),
    defineHandler(actionsLaunches, ({ projectId }) => launcher().launched(projectId)),
  ]
}

function broadcast(snapshot: LaunchesSnapshot): void {
  toEveryWindow((client) => emit(client, actionsLaunchesChanged, snapshot))
}

let shared: ActionLauncher | undefined
let claude: ClaudeHomeRegistry | undefined

/**
 * The fresh read of one PR over a PR inbox: the Project read once when it never was, the PR's details read again
 * (PrInbox.refresh), then its row in the Project's snapshot, by repository (in any case) and number. When GitHub did
 * not answer, the row is the last one read, and the skill checks the head itself; without a row that is said, for the PR
 * may be open all the same.
 */
export function prInboxPull(inbox: Pick<PrInbox, 'ensureRead' | 'refresh' | 'snapshot'>): PrFollowDeps['pull'] {
  return async (projectId, repo, pr) => {
    await inbox.ensureRead(projectId)
    const failures = await inbox.refresh(repo, pr)
    const snapshot = inbox.snapshot(projectId)
    const row = snapshot.groups.flatMap((group) => group.rows).find((each) => each.repo.toLowerCase() === repo.toLowerCase() && each.number === pr)
    // A Project whose first read failed has no rows at all, and refresh passes it over.
    const failure = failures.get(projectId) ?? (snapshot.readAt === null ? snapshot.error : null)
    if (row === undefined && failure !== null) throw new Error(`${repo}#${pr} could not be read: ${failure}`)
    return { row, viewer: snapshot.viewer }
  }
}

/** What "Fix checks", "Resolve conflicts" and "Address comments" read and start, over the app's parts. */
const appPrFollow: PrFollowDeps = {
  // Loaded at the call, as src/main/ipc/stories.ts takes it: the PR inbox stays out of this module's imports.
  pull: async (projectId, repo, pr) => prInboxPull((await import('./pr-inbox')).sharedPrInbox())(projectId, repo, pr),
  nodes: (projectId) => layoutStore().get(projectId).layout.nodes,
  lastAt: async (projectId, sessionIds) => {
    const wanted = new Set(sessionIds)
    claude ??= new ClaudeHomeRegistry({ homes: claudeHomes })
    // This Machine's own call (RegistryRoot), as the automatic archive reads the same times (src/main/index.ts).
    const { history } = await claude.sessions({ path: projectStore().get(projectId).path, local: true })
    return new Map(history.flatMap((session) => (wanted.has(session.sessionId) && session.lastAt !== undefined && !Number.isNaN(Date.parse(session.lastAt)) ? [[session.sessionId, Date.parse(session.lastAt)] as const] : [])))
  },
  stored: (projectId) => bindingStore().get(projectId).bindings,
  busyOrchestrator: async (projectId) => {
    const orchestrators = sharedOrchestrators()
    if (orchestrators.busy(projectId) === null) return null
    // Busy means open: open() answers its view and changes nothing.
    const view = await orchestrators.open(projectId)
    if (view.sessionId === null) return { sessionId: null }
    try {
      return { sessionId: sharedRegistry().get(view.sessionId).sdkId }
    } catch {
      return { sessionId: null }
    }
  },
  started: (projectId, nodeId) => sharedNodeSessions().started(projectId, nodeId),
}

/**
 * Whether the Harness an Orchestrator on `vendor` runs with has the list form of the skill owner-check. Claude Code gets the
 * folder of this build's Harness from worfy (sessionHarnessPlugin), so its files say; with the old Harness it gets none. Codex
 * runs the plugin it installed itself, of a version worfy does not know at the click: the form with one check, which every version reads.
 * `form`: the file of the skill that came with the form asked about, a list in a file (worfy-polish ticket 602) or decisions
 * in the message (worfy-guided-acceptance ticket 04): record-list.cjs was there before it could read those.
 */
export function readsOwnerCheckLists(vendor: VendorId, folder: () => string | null, form: 'record-list.cjs' | 'decisions.md' = 'record-list.cjs'): boolean {
  if (vendor !== 'claude') return false
  const dir = folder()
  return dir !== null && existsSync(join(dir, 'skills', 'owner-check', form))
}

/** readsOwnerCheckLists of the Project's Orchestrator, as it runs now. */
async function orchestratorReads(projectId: string, form: Parameters<typeof readsOwnerCheckLists>[2]): Promise<boolean> {
  // Loaded at the click, as src/main/ipc/project-instructions.ts does.
  const [{ sessionHarnessPlugin }, { currentHarness }] = await Promise.all([import('../vendors/claude/options'), import('../harness/locate')])
  return readsOwnerCheckLists(sharedOrchestrators().runsOn(projectId), () => sessionHarnessPlugin(currentHarness().kind), form)
}

/** The app's launcher, made on first use; Autopilot (src/main/ipc/autopilot.ts) sends its Waves through it too. */
export function sharedLauncher(): ActionLauncher {
  shared ??= new ActionLauncher({
    projectRoot: (projectId) => projectStore().get(projectId).path,
    settings: (projectId) => readProjectSettings(projectStore().dataDir(projectStore().get(projectId).id)),
    branch: (root) => projectStore().branch(root),
    workflow: async (root) => (await readWorkflow({ root, claudeHome: claudeHome(), env: harnessScriptEnv })).model,
    sessions: { create: (projectId, near, vendor) => sharedNodeSessions().create(projectId, near, vendor) },
    orchestrators: { open: (projectId) => sharedOrchestrators().open(projectId) },
    registry: { get: (sessionId) => sharedRegistry().get(sessionId) },
    bindings: { setLaunch: (projectId, agent, target) => bindingStore().setLaunch(projectId, agent, target) },
    gateRole: (root) => sharedGateQueue().role(root),
    onLaunchesChange: broadcast,
    waves: {
      session: (projectId) => sharedOrchestrators().liveSession(projectId),
      projectOf: (sessionId) => projectStore().list().find(({ id }) => sharedOrchestrators().liveSession(id)?.id === sessionId)?.id,
      observe: (listener) => sharedRegistry().observe(listener),
    },
    prFollow: appPrFollow,
    // Loaded at the call, as the PR inbox is: the Acceptance service stays out of this module's imports.
    acceptance: {
      check: async (projectId, decision) => (await import('./acceptance')).appAcceptance().checkDecision(projectId, decision),
      markSent: async (projectId, decision) => (await import('./acceptance')).appAcceptance().markSent(projectId, decision),
    },
    ownerCheckLists: {
      readable: async (projectId) => canNameLists(projectStore().dataDir(projectId)) && (await orchestratorReads(projectId, 'record-list.cjs')),
      write: (projectId, checks, items) => writeOwnerCheckList(projectStore().dataDir(projectId), checks, items, Date.now()),
      remove: removeOwnerCheckList,
    },
    readsOwnerChecks: (projectId) => orchestratorReads(projectId, 'decisions.md'),
    now: appNow,
  })
  return shared
}

export default actionsHandlers(sharedLauncher) satisfies HandlerModule
