// Handlers of the Vendor account of a Project (src/shared/ipc/projects.ts, `projects.accounts.*`; worfy-accounts
// ticket 05): the accounts a Project can use, and the change of a Project's account — confirmed, after an Autopilot run
// is stopped, with the Project's running Sessions stopped (src/main/projects/accounts.ts). Both are `project` channels:
// a Linked machine reads the choices with Read only and changes the account with Full access only (ADR-0066).
//
// The Session registry, the Orchestrators, the Session Nodes and Autopilot are imported on a change, not with this
// module: loading the handlers starts none of them.
import { projectsAccountsChoices, projectsAccountsSet } from '../../shared/ipc/projects'
import { vendorLabel } from '../../shared/vendors/vendor'
import { takeFor, takeQueues, withRefs, type ReturnedQueue } from '../agent/returned-queue'
import type { Session } from '../agent/session'
import { isRemoteCall } from '../link/caller'
import { ProjectAccounts, type LiveProjectSession, type ProjectSessions } from '../projects/accounts'
import { projectOfFolder } from '../projects/project-of-folder'
import { projectStore } from '../projects/store'
import { vendorAccountStore } from '../vendors/accounts-store'
import { defineHandler, type HandlerModule } from './index'

/** The first 8 characters of a Session's id: what the confirmation calls a Session that has no other name. */
const short = (id: string): string => id.slice(0, 8)

/**
 * The app's live Sessions, each named for the confirmation: «Orchestrator» for a Project's Orchestrator, «Product
 * Session» or «<Vendor> Session <id>» for a Session Node, «Session <id>» for any other (a scheduled run, a Session of
 * `agent.start`), whose Vendor is then not known and which a change of either Vendor's account stops.
 */
async function appSessions(): Promise<ProjectSessions> {
  const [{ sharedRegistry }, { sharedOrchestrators }, { sharedNodeSessions }] = await Promise.all([
    import('../agent/app-registry'),
    import('../agent/app-orchestrators'),
    import('../agent/app-node-sessions'),
  ])
  const registry = sharedRegistry()
  const list = (): LiveProjectSession[] => {
    const projects = projectStore().list()
    return registry.list().map(({ sessionId, sdkSessionId, cwd }): LiveProjectSession => {
      const project = projectOfFolder(projects, cwd)
      const waits = registry.find(sessionId)?.personsWaiting ?? 0
      const plain = { sessionId, cwd, name: `Session ${short(sdkSessionId ?? sessionId)}`, vendor: null, ...(waits === 0 ? {} : { waiting: waits }) }
      if (project === undefined) return plain
      const orchestrators = sharedOrchestrators()
      if (orchestrators.liveSession(project.id)?.id === sessionId) {
        const id = orchestrators.nodeId(project.id)
        return { ...plain, name: 'Orchestrator', vendor: orchestrators.runsOn(project.id), ...(id === null ? {} : { node: { id, kind: 'orchestrator' } }) }
      }
      const view = sharedNodeSessions()
        .list(project.id)
        .find((each) => each.sessionId === sessionId)
      if (view === undefined) return plain
      const name = view.kind === 'product' ? 'Product Session' : `${vendorLabel(view.vendor)} Session ${short(view.sdkSessionId ?? sessionId)}`
      return { ...plain, name, vendor: view.vendor, node: { id: view.nodeId, kind: 'session' } }
    })
  }
  return {
    list,
    close: (sessionIds, take) => {
      const nodes = new Map(list().map(({ sessionId, node }) => [sessionId, node]))
      // One closed meanwhile is not there.
      const live = sessionIds.map((id) => registry.find(id)).filter((session): session is Session => session !== undefined)
      const onNode = live.flatMap((session) => {
        const node = nodes.get(session.id)
        return node === undefined ? [] : [{ session, node }]
      })
      const queues = take === undefined ? [] : takeQueues(onNode.map(({ session }) => session), take)
      for (const session of live) {
        registry.noteInput(session.id, 'closed the Session (the Project moved to another Vendor account)')
        session.close()
      }
      return {
        returned: onNode.flatMap(({ session, node }, index) => (queues[index] === undefined ? [] : [{ sessionId: session.id, node, messages: queues[index] }])),
        ended: Promise.all(live.map((session) => session.exited())),
      }
    },
  }
}

let appAccounts: ProjectAccounts | undefined

/** The app's Vendor accounts of the Projects: the Machine's Projects and accounts, its Sessions and Autopilot. */
export function appProjectAccounts(): ProjectAccounts {
  appAccounts ??= new ProjectAccounts({
    projects: projectStore(),
    accounts: () => vendorAccountStore().list(),
    sessions: appSessions,
    autopilotRuns: async (projectId) => {
      const { existingAutopilot } = await import('./autopilot')
      const state = existingAutopilot()?.state(projectId)
      return state !== undefined && state.status !== 'stopped'
    },
  })
  return appAccounts
}

export interface ProjectAccountsHandlersOptions {
  /** The Vendor accounts of the Projects; the app's when absent. */
  accounts?: () => ProjectAccounts
  /** What gives the messages of a stopped Session's queue back; the app's (src/main/ipc/sessions.ts) when absent. */
  queue?: ReturnedQueue
}

export function projectAccountsHandlers(options: ProjectAccountsHandlersOptions = {}): HandlerModule {
  const accounts = options.accounts ?? appProjectAccounts
  return [
    defineHandler(projectsAccountsChoices, () => accounts().choices()),
    defineHandler(projectsAccountsSet, async ({ id, vendor, accountId, stop, takeQueue }, { event }) => {
      if (takeQueue !== true) return accounts().change(id, vendor, accountId, stop ?? [])
      const queue = options.queue ?? (await import('./sessions')).appReturnedQueue
      const answer = await accounts().change(id, vendor, accountId, stop ?? [], takeFor(queue, isRemoteCall(event)))
      if (answer.status !== 'stopped') return answer
      return { ...answer, returned: await Promise.all(answer.returned.map(async (each) => ({ ...each, messages: await withRefs(each.messages, queue.imagesDir()) }))) }
    }),
  ]
}

export default projectAccountsHandlers() satisfies HandlerModule
