// Handlers of the `workTrack` domain (src/shared/ipc/work-track.ts): the Work track of a Project over a
// period from the app's one Work track service (src/main/work-track/service.ts). Read-only (ADR-0002,
// ADR-0005): the Journals, the Harness state, the transcripts, git and gh are only read.
//
// `project` and `read`: a window on a Linked machine reads the Work track of the Machine the Project is on, with what the
// Sessions wrote — their names, the names of their Subagents — and the errors of a gap masked (worfy-polish ticket 290).
//
// `workTrack.watch` has the service follow a Day or a Week that holds now for the calling client and push its changes
// as `workTrack.changed` (worfy-agent-turn ticket 09). The client is held like a window's (ClientHolders): when it is
// destroyed — a window closed, a Linked machine's access gone off — every period it followed is let go.
import { workTrackChanged, workTrackRead, workTrackUnwatch, workTrackWatch, type WorkTrackView } from '../../shared/ipc/work-track'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, maskedQuote, type MaskedSessions } from '../agent/client-events'
import { ClientHolders, clientOf } from '../clients'
import { isRemoteCall } from '../link/caller'
import { projectStore } from '../projects/store'
import type { WorkTrackService, WorkTrackSignals } from '../work-track/service'
import type { CanvasSession } from '../work-track/transcripts'
import { defineHandler, emit, type HandlerModule } from './index'

/** The handlers over a service; the app's (sharedWorkTrack) when the module is loaded. */
export function workTrackHandlers(
  service: () => Promise<Pick<WorkTrackService, 'read' | 'watch' | 'unwatch' | 'drop'>>,
  projects: () => readonly { readonly id: string; readonly path: string }[] = () => projectStore().list(),
  sessions: () => MaskedSessions = sharedRegistry,
): HandlerModule {
  /** `view` as the caller gets it: for a Linked machine a Session's texts masked by its table, why a gap is there by the Project. */
  const told = (event: { readonly sender?: unknown }, view: WorkTrackView): WorkTrackView => {
    if (!isRemoteCall(event)) return view
    const cwd = projects().find(({ id }) => id === view.projectId)?.path ?? null
    return linkedAnswer(sessions(), (textsOf) => {
      // Each turn of a Session is titled by its name: masked once.
      const known = new Map<string, string>()
      const text = (id: string | null, words: string): string => {
        const key = `${id ?? ''}\0${words}`
        let masked = known.get(key)
        if (masked === undefined) known.set(key, (masked = textsOf({ id, cwd })((mask) => maskedQuote(mask, words))))
        return masked
      }
      return {
        ...view,
        // A fact of no Session — a run, a pull request, a gate — is worfy's own words or GitHub's.
        facts: view.facts.map((fact) => (fact.session === null ? fact : { ...fact, title: text(fact.session, fact.title) })),
        sessions: view.sessions.map((session) => ({ ...session, name: text(session.id, session.name) })),
        gaps: view.gaps.map((gap) => ({ ...gap, why: text(null, gap.why) })),
        summary: { ...view.summary, gaps: view.summary.gaps.map((gap) => ({ ...gap, why: gap.why.map((why) => text(null, why)) })) },
      }
    })
  }
  /** The client holding each id lets go of every followed period when it is destroyed or another client takes its id. */
  const holders = new ClientHolders((id) => {
    void service().then((work) => work.drop(id))
  })
  return [
    defineHandler(workTrackRead, async ({ projectId, period, wait }, { event }) => told(event, await (await service()).read(projectId, period, wait === undefined ? {} : { wait }))),
    defineHandler(workTrackWatch, async ({ projectId, period }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('workTrack.watch: the call came from no client')
      if (!holders.hold(client)) throw new Error('workTrack.watch: the client is gone')
      const { view: first, live } = await (await service()).watch(projectId, period, {
        id: client.id,
        send: (view) => {
          if (!client.isDestroyed()) emit(client, workTrackChanged, told(event, view))
        },
      })
      return { view: told(event, first), live }
    }),
    defineHandler(workTrackUnwatch, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      return { closed: client === undefined ? false : (await service()).unwatch(projectId, client.id) }
    }),
  ]
}

/**
 * The events of a Session the journal of states writes and the lanes draw (worfy-agent-turn ticket 10): a wait for a
 * person begun or ended, a change of state (one ends a wait, one is an error), a result, a Session renamed to its
 * Vendor's id (its lines move). `status` is left out: it comes with every call to the model and draws nothing.
 */
const DRAWN_STATE_EVENTS: ReadonlySet<string> = new Set(['state', 'permission_request', 'permission_resolved', 'question_request', 'question_resolved', 'result', 'renamed'])

/**
 * The app's signals of a followed period: the transcript index's word of changed files, each line worfy writes to a
 * Run journal of the Project, a change of the Project's Tickets as the workflow model's watch sees it (fields
 * only: a change of a Ticket's text alone is no status), and an event of any Session that the journal of Session
 * states writes and the lanes draw — told once the journal has written it, so the recompute reads it.
 */
async function appSignals(): Promise<WorkTrackSignals> {
  const [{ onTranscriptChange }, { onJournalLine }, { workflowHub }, { sharedRegistry, sessionStatesWritten }] = await Promise.all([
    import('../usage/transcript-index/changes'),
    import('../autopilot/journal'),
    import('./workflow'),
    import('../agent/app-registry'),
  ])
  let made = 0
  return {
    transcripts: (changed) => onTranscriptChange(() => changed()),
    journals: (projectId, changed) => onJournalLine((event) => (event.project === projectId ? changed() : undefined)),
    states: (changed) =>
      sharedRegistry().observe((_sessionId, event) => {
        if (DRAWN_STATE_EVENTS.has(event.type)) void sessionStatesWritten().then(changed)
      }),
    tickets: (projectId, root, changed) => {
      const id = `work-track:${projectId}:${++made}`
      workflowHub.open(root, { id, fieldsOnly: true, send: () => changed() }).catch((error: unknown) => {
        console.warn(`[work-track] the Tickets of ${projectId} are not watched: ${error instanceof Error ? error.message : String(error)}`)
      })
      return () => {
        void workflowHub.close(root, id).catch(() => undefined)
      }
    },
  }
}

let shared: Promise<WorkTrackService> | undefined

/** The Profile's name (`_resolved.name`): the folder of the Project's Wave markers; null when the Profile cannot be read. */
async function harnessProject(root: string): Promise<string | null> {
  const [{ readPipelineProfile }, { harnessScriptEnv }, { claudeHome }] = await Promise.all([import('../workflow/profile'), import('../harness/script-env'), import('../storage/paths')])
  const read = await readPipelineProfile({ root, claudeHome: claudeHome(), env: await harnessScriptEnv() })
  return read.ok ? read.profile.name : null
}

/**
 * The app's service, made on first use: the Projects of the store, the Session Nodes of their Canvas, gh
 * through the app's one PR tracker (GH_TOKEN of the Profile's account, WORFY_GH for a stand-in), Autopilot's
 * state for whether a Run goes on, the Codex history while Codex has a home on this Machine, and the app's signals
 * of a followed period (appSignals). Imported lazily, so loading this module starts none of them.
 */
export function sharedWorkTrack(): Promise<WorkTrackService> {
  shared ??= (async () => {
    const [{ app }, { WorkTrackService }, { sharedAutopilot }, { sharedPrTracker }, { projectStore }, { layoutStore }, { harnessHomes }, { claudeHome }, { codexHistory }, { codexThere }, { SESSION_NODE_KIND }, { ORCHESTRATOR_KIND }, { isArchived }, { appTranscriptIndex }, { madeRegistry }, { projectLayouts }, { workflowHub }, { ticketsAtRoot }, signals] = await Promise.all([
      import('electron'),
      import('../work-track/service'),
      import('./autopilot'),
      import('./checks'),
      import('../projects/store'),
      import('../layout/store'),
      import('../harness/locate'),
      import('../storage/paths'),
      import('../vendors/codex/history'),
      import('../storage/vendor-homes'),
      import('../../shared/ipc/sessions'),
      import('../../shared/ipc/orchestrator'),
      import('../../shared/layout/types'),
      import('../usage/transcript-index/app-index'),
      import('../agent/app-registry'),
      import('../workflow/folder'),
      import('./workflow'),
      import('../github/in-project'),
      appSignals(),
    ])
    const work = new WorkTrackService({
      harnessHome: harnessHomes(claudeHome()).harnessHome,
      // The Claude Code transcripts through the app's transcript index, in its worker thread (worfy-polish ticket 193).
      index: appTranscriptIndex(),
      projectRoot: (projectId) => projectStore().get(projectId).path,
      harnessProject,
      // The Profile as the workflow watch reads it, kept there: no run of `bin/profile` for this.
      mainBranch: (root) => projectLayouts().get(root),
      // The Session Nodes of the Canvas, the hidden and the archived ones too: the title names the Session.
      canvas: async (projectId) =>
        layoutStore()
          .get(projectId)
          .layout.nodes.flatMap((node): CanvasSession[] => {
            const id = node.data.sessionId
            if ((node.kind !== SESSION_NODE_KIND && node.kind !== ORCHESTRATOR_KIND) || typeof id !== 'string' || id === '') return []
            const title = typeof node.data.title === 'string' && node.data.title.trim() !== '' ? node.data.title : node.kind === ORCHESTRATOR_KIND ? 'Orchestrator' : `Session ${id.slice(0, 4)}`
            return [{ id, title, hidden: node.hidden || isArchived(node) }]
          }),
      gh: (root, args) => sharedPrTracker().gh(root, args),
      // The model of a Project the app watches; none is started for this.
      tickets: async (root) => ticketsAtRoot((await workflowHub.model(root))?.tickets ?? [], await projectLayouts().get(root)),
      running: (projectId, epic) => {
        const state = sharedAutopilot().state(projectId)
        return state.status !== 'stopped' && state.epic === epic
      },
      // The registry holds the Session under worfy's id or its Vendor's (a journal moves to that one); none made — none runs.
      sessionLive: (sessionId) => madeRegistry()?.registry.find(sessionId) !== undefined,
      codex: async () => ((await codexThere()) ? codexHistory : null),
      signals,
    })
    // The followed periods, their signals and timers go with the app.
    app.on('will-quit', () => work.dispose())
    return work
  })()
  // A failed start is not kept: the next call tries again.
  shared.catch(() => {
    shared = undefined
  })
  return shared
}

export default workTrackHandlers(sharedWorkTrack) satisfies HandlerModule
