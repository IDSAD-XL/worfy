// Handlers of the Vendor account of a Project (src/shared/ipc/projects.ts, `projects.accounts.*`; worfy-accounts
// ticket 05): the accounts a Project can use, and the change of a Project's account — confirmed, after an Autopilot run
// is stopped, with the Project's running Sessions stopped (src/main/projects/accounts.ts). Both are `project` channels:
// a Linked machine reads the choices with Read only and changes the account with Full access only (ADR-0066).
//
// The Session registry, the Orchestrators, the Session Nodes and Autopilot are imported on a change, not with this
// module: loading the handlers starts none of them.
import { projectsAccountsChoices, projectsAccountsSet } from '../../shared/ipc/projects'
import { vendorLabel } from '../../shared/vendors/vendor'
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
  return {
    list: () => {
      const projects = projectStore().list()
      return registry.list().map(({ sessionId, sdkSessionId, cwd }): LiveProjectSession => {
        const project = projectOfFolder(projects, cwd)
        const plain = { sessionId, cwd, name: `Session ${short(sdkSessionId ?? sessionId)}`, vendor: null }
        if (project === undefined) return plain
        const orchestrators = sharedOrchestrators()
        if (orchestrators.liveSession(project.id)?.id === sessionId) return { sessionId, cwd, name: 'Orchestrator', vendor: orchestrators.runsOn(project.id) }
        const view = sharedNodeSessions()
          .list(project.id)
          .find((each) => each.sessionId === sessionId)
        if (view === undefined) return plain
        const name = view.kind === 'product' ? 'Product Session' : `${vendorLabel(view.vendor)} Session ${short(view.sdkSessionId ?? sessionId)}`
        return { sessionId, cwd, name, vendor: view.vendor }
      })
    },
    close: async (sessionId) => {
      let session: ReturnType<typeof registry.get>
      try {
        session = registry.get(sessionId)
      } catch {
        // Closed meanwhile.
        return
      }
      registry.noteInput(sessionId, 'closed the Session (the Project moved to another Vendor account)')
      session.close()
      await session.exited()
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
}

export function projectAccountsHandlers(options: ProjectAccountsHandlersOptions = {}): HandlerModule {
  const accounts = options.accounts ?? appProjectAccounts
  return [
    defineHandler(projectsAccountsChoices, () => accounts().choices()),
    defineHandler(projectsAccountsSet, ({ id, vendor, accountId, stop }) => accounts().change(id, vendor, accountId, stop ?? [])),
  ]
}

export default projectAccountsHandlers() satisfies HandlerModule
