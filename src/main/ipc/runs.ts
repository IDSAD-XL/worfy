// Handlers of the `runs` domain (src/shared/ipc/runs.ts): the Runs of a Project and the timeline of
// one Run from the app's one Flight Recorder service (src/main/flight-recorder/service.ts). Read-only
// (ADR-0002, ADR-0005): the Journals, the transcripts, the gate logs, git and gh are only read.
//
// A window on a Linked machine reaches these channels while "Linked machines can work with my
// Projects" is on (`project`, `read`): it reads the Runs on the Machine where they ran (decision 01,
// Q7), its texts masked (LinkedRun, worfy-polish ticket 290). Its client is held like a window's (ClientHolders): when
// access goes off the link destroys the client, and every Run it held open is let go.
import { runsChanged, runsClose, runsList, runsOpen, runsPatched, runsRetry, type RunPatch } from '../../shared/ipc/runs'
import { sharedRegistry } from '../agent/app-registry'
import type { MaskedSessions } from '../agent/client-events'
import { ClientHolders, clientOf, type ClientId } from '../clients'
import { LinkedRun } from '../flight-recorder/linked'
import type { FlightRecorder, RunProfile, RunSubscriber } from '../flight-recorder/service'
import { isRemoteCall } from '../link/caller'
import { projectStore } from '../projects/store'
import { defineHandler, emit, type HandlerModule } from './index'

/** The handlers over a service; the app's (sharedFlightRecorder) when the module is loaded. */
export function runsHandlers(
  service: () => Promise<Pick<FlightRecorder, 'list' | 'open' | 'close' | 'drop' | 'retry'>>,
  projects: () => readonly { readonly id: string; readonly path: string }[] = () => projectStore().list(),
  sessions: () => MaskedSessions = sharedRegistry,
): HandlerModule {
  /** What masks each Run a Linked machine holds open, by its client: the view, its changes and Retry name a value alike (worfy-polish ticket 599). */
  const linkedRuns = new Map<ClientId, Map<string, LinkedRun>>()
  const keyOf = (projectId: string, run: string): string => JSON.stringify([projectId, run])
  /** What masks the Run for the caller; null for a window of this Machine. */
  const linkedRun = (event: { readonly sender?: unknown }, projectId: string, run: string): LinkedRun | null => {
    if (!isRemoteCall(event)) return null
    const id = clientOf(event)?.id
    return (id === undefined ? undefined : linkedRuns.get(id)?.get(keyOf(projectId, run))) ?? new LinkedRun(sessions, () => projects().find((project) => project.id === projectId)?.path ?? null)
  }
  /** The client holding each id lets go of every Run when it is destroyed or another client takes its id. */
  const holders = new ClientHolders((id) => {
    linkedRuns.delete(id)
    void service().then((recorder) => recorder.drop(id))
  })
  return [
    defineHandler(runsList, async ({ projectId, epic }) => ({ runs: await (await service()).list(projectId, epic) })),
    defineHandler(runsOpen, async ({ projectId, run, patches }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('runs.open: the call came from no client')
      if (!holders.hold(client)) throw new Error('runs.open: the client is gone')
      const linked = linkedRun(event, projectId, run)
      const key = keyOf(projectId, run)
      const wasOpen = linkedRuns.get(client.id)?.has(key) === true
      if (linked !== null) linkedRuns.set(client.id, (linkedRuns.get(client.id) ?? new Map<string, LinkedRun>()).set(key, linked))
      const subscriber: RunSubscriber = {
        id: client.id,
        send: (view) => {
          if (!client.isDestroyed()) emit(client, runsChanged, linked?.view(view) ?? view)
        },
        ...(patches === true
          ? {
              patch: (patch: RunPatch) => {
                if (!client.isDestroyed()) emit(client, runsPatched, linked?.patch(patch) ?? patch)
              },
            }
          : {}),
      }
      const opened = await service()
        .then((recorder) => recorder.open(projectId, run, subscriber))
        .catch((error: unknown) => {
          // Nobody closes a Run that did not open.
          if (!wasOpen) linkedRuns.get(client.id)?.delete(key)
          throw error
        })
      return linked?.view(opened) ?? opened
    }),
    defineHandler(runsClose, async ({ projectId, run }, { event }) => {
      const client = clientOf(event)
      if (client !== undefined) linkedRuns.get(client.id)?.delete(keyOf(projectId, run))
      return { closed: client === undefined ? false : (await service()).close(projectId, run, client.id) }
    }),
    defineHandler(runsRetry, async ({ projectId, run }, { event }) => {
      const view = await (await service()).retry(projectId, run)
      return linkedRun(event, projectId, run)?.view(view) ?? view
    }),
  ]
}

let shared: Promise<FlightRecorder> | undefined

/** The Profile's values the timeline needs, through `bin/profile` with the Harness scripts' environment; the path of a Ticket (ticket-path.ts) needs the same. */
export async function appProfile(root: string): Promise<RunProfile> {
  const [{ accountUnreadReason, readGithubAccount, readPipelineProfile, profileRunner }, { readCrossMachineGate }, { harnessScriptEnv }, { claudeHome }, { DEFAULT_PIPELINE }] = await Promise.all([
    import('../workflow/profile'),
    import('../github/gate-queue'),
    import('../harness/script-env'),
    import('../storage/paths'),
    import('../../shared/workflow/pipeline'),
  ])
  const home = claudeHome()
  const env = await harnessScriptEnv()
  // At once: a script that hangs is given up after 15 s, and the live timelines wait for this read.
  const [read, account, gate] = await Promise.all([
    readPipelineProfile({ root, claudeHome: home, env }),
    readGithubAccount({ root, claudeHome: home, env }),
    readCrossMachineGate(profileRunner(home, env), root),
  ])
  const unread = accountUnreadReason(account)
  const accounts = { account: account.account, accountReason: account.reason, ...(unread === null ? {} : { accountUnread: unread }) }
  const crossMachineGate = gate.gate === null ? null : { label: gate.gate.label, checksSection: gate.gate.checksSection }
  if (!read.ok) return { name: null, mode: 'full', finish: null, pipeline: DEFAULT_PIPELINE, ...accounts, crossMachineGate, reason: read.reason }
  const { name, mode, finish, mainBranch, pipeline, pipelineReason } = read.profile
  return { name, mode, finish, ...(mainBranch ? { mainBranch } : {}), pipeline, ...accounts, crossMachineGate, reason: pipelineReason }
}

/**
 * The app's service, made on first use: the Projects of the store, gh through the app's one PR tracker
 * (GH_TOKEN of the Profile's account, WORFY_GH for a stand-in), the branches of the workflow model the
 * app watches, and Autopilot's state for whether a Run goes on. Imported lazily, so loading this module
 * starts none of them.
 */
export function sharedFlightRecorder(): Promise<FlightRecorder> {
  shared ??= (async () => {
    const [{ app }, { FlightRecorder }, { sharedAutopilot }, { sharedPrTracker }, { workflowHub }, { projectStore }, { harnessHomes }, { claudeHome }, { branchOfTicket }, { appGithubHealth }, { appTranscriptIndex }, { projectLayouts }, { ticketsAtRoot }] = await Promise.all([
      import('electron'),
      import('../flight-recorder/service'),
      import('./autopilot'),
      import('./checks'),
      import('./workflow'),
      import('../projects/store'),
      import('../harness/locate'),
      import('../storage/paths'),
      import('../workflow/stages'),
      import('../github/github-health'),
      import('../usage/transcript-index/app-index'),
      import('../workflow/folder'),
      import('../github/in-project'),
    ])
    const recorder = new FlightRecorder({
      harnessHome: harnessHomes(claudeHome()).harnessHome,
      projectRoot: (projectId) => projectStore().get(projectId).path,
      profile: appProfile,
      gh: (root, args) => sharedPrTracker().gh(root, args),
      githubHealth: appGithubHealth('Flight recorder'),
      index: appTranscriptIndex(),
      running: (projectId, epic) => {
        const state = sharedAutopilot().state(projectId)
        return state.status !== 'stopped' && state.epic === epic
      },
      // The model of a Project the app watches; none is started for this.
      branches: async (root, epic) => {
        const model = await workflowHub.model(root)
        return new Map((model?.tickets ?? []).filter((ticket) => ticket.epic === epic).map((ticket) => [ticket.num, branchOfTicket(ticket)]))
      },
      tickets: async (root) => ticketsAtRoot((await workflowHub.model(root))?.tickets ?? [], await projectLayouts().get(root)),
    })
    // The live timer and the kept lines go with the app.
    app.on('will-quit', () => recorder.dispose())
    return recorder
  })()
  // A failed start is not kept: the next call tries again.
  shared.catch(() => {
    shared = undefined
  })
  return shared
}

export default runsHandlers(sharedFlightRecorder) satisfies HandlerModule
