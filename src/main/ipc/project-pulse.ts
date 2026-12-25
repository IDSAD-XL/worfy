// Handlers of the `projectPulse` domain (src/shared/ipc/project-pulse.ts, worfy-polish ticket 99): the live
// state of every Project of this Machine from the app's one hub (src/main/claude-home/pulse.ts), over the
// app's registry of live Sessions, the Sessions worfy runs (for the busy Codex ones) and its Project list. A window subscribes with its first `projectPulse.get` and
// stays subscribed until it is gone; a Linked machine's client the same way.
//
// A Linked machine sees no Project kept on this Machine only (`localOnly`), as in `projects.list`
// (src/main/ipc/projects.ts, visibleTo): neither in the answer nor in any event after it. The link's own event
// filter (src/main/link/ipc-adapter.ts, localProjectIn) looks at the top of a payload only, so the filter is here. The
// name of each live Session goes to it masked, in the answer and in the events, as `claudeHome.live` gives it
// (worfy-polish ticket 290).
import { projectPulseChanged, projectPulseGet, type ProjectPulseState } from '../../shared/ipc/project-pulse'
import { madeRegistry, sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, type MaskedSessions } from '../agent/client-events'
import type { SessionRegistry } from '../agent/session/registry'
import { isRemoteCall } from '../link/caller'
import { ProjectPulseHub, type PulseSources } from '../claude-home/pulse'
import { ClaudeHomeRegistry, processGoneNow } from '../claude-home/registry'
import { ClientHolders, clientOf } from '../clients'
import { projectStore } from '../projects/store'
import { claudeHomes } from '../storage/vendor-homes'
import { defineHandler, emit, type HandlerModule } from './index'

/** The ids of the Projects kept on this Machine only. */
function appLocalOnly(): ReadonlySet<string> {
  return new Set(projectStore().list().filter((project) => project.localOnly === true).map((project) => project.id))
}

/** The state without the Projects of `hidden`. */
function without(state: ProjectPulseState, hidden: ReadonlySet<string>): ProjectPulseState {
  if (hidden.size === 0) return state
  return { projects: state.projects.filter((project) => !hidden.has(project.projectId)) }
}

/** The handlers over a hub; tests pass their own hub, list of local-only Projects, Sessions and Projects. */
export function projectPulseHandlers(
  hub: () => Pick<ProjectPulseHub, 'subscribe' | 'unsubscribe'>,
  localOnly: () => ReadonlySet<string> = appLocalOnly,
  sessions: () => MaskedSessions = sharedRegistry,
  projects: () => readonly { readonly id: string; readonly path: string }[] = () => projectStore().list(),
): HandlerModule {
  /** The state with the name of each live Session masked by its table: the person's words, or Claude Code's of the first prompt. */
  const masked = (state: ProjectPulseState): ProjectPulseState => {
    const paths = new Map(projects().map(({ id, path }) => [id, path]))
    return linkedAnswer(sessions(), (textsOf) => ({
      projects: state.projects.map((project) => ({
        ...project,
        live: project.live.map((session) => {
          const { name } = session
          return name === undefined ? session : { ...session, name: textsOf({ id: session.sessionId, cwd: paths.get(project.projectId) ?? null })((mask) => mask(name)) }
        }),
      })),
    }))
  }
  /** The client holding each id leaves the hub when it is destroyed or another client takes its id. */
  const holders = new ClientHolders((id) => void hub().unsubscribe(id))
  return [
    defineHandler(projectPulseGet, async (_input, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('projectPulse.get: the call came from no client')
      if (!holders.hold(client)) throw new Error('projectPulse.get: the client is gone')
      // Read at every answer and event: a Project may be made local-only while the client is subscribed.
      const shown = isRemoteCall(event) ? (state: ProjectPulseState) => masked(without(state, localOnly())) : (state: ProjectPulseState) => state
      const state = await hub().subscribe(client.id, (next) => {
        if (!client.isDestroyed()) emit(client, projectPulseChanged, shown(next))
      })
      return shown(state)
    }),
  ]
}

export interface AppPulseParts {
  registry?: ClaudeHomeRegistry
  /** The Sessions worfy runs; null while none was started. */
  sessions?: () => Pick<SessionRegistry, 'list' | 'find' | 'vendorOf'> | null
}

/**
 * The busy Sessions of worfy whose Vendor writes no registry of live Sessions: those of any Vendor but Claude Code, whose
 * file in ~/.claude/sessions counts them already.
 */
function busyWithNoFile(sessions: Pick<SessionRegistry, 'list' | 'find' | 'vendorOf'>): { cwd: string }[] {
  return sessions.list().flatMap(({ sessionId, cwd, state }) => {
    const session = state === 'busy' ? sessions.find(sessionId) : undefined
    return session === undefined || sessions.vendorOf(session) === 'claude' ? [] : [{ cwd }]
  })
}

/** The sources of the app: its registry of live Sessions, the Sessions worfy runs and its Project list. */
export function appPulseSources(parts: AppPulseParts = {}): PulseSources {
  const registry = parts.registry ?? new ClaudeHomeRegistry({ homes: claudeHomes })
  // None made — none runs: the poll starts no registry of Sessions.
  const sessions = parts.sessions ?? (() => madeRegistry()?.registry ?? null)
  return {
    projects: () => projectStore().list(),
    live: () => registry.liveAll(),
    busyOwn: () => {
      const own = sessions()
      return own === null ? [] : busyWithNoFile(own)
    },
    gone: processGoneNow,
    stamp: () => registry.registryStamp(),
    roots: (path) => registry.roots({ path, local: true }),
    onProjectsChange: (listener) => projectStore().onChange(() => listener()),
  }
}

let shared: ProjectPulseHub | undefined

/** The app's one hub, made at the first call. */
export function appProjectPulse(): ProjectPulseHub {
  shared ??= new ProjectPulseHub(appPulseSources())
  return shared
}

export default projectPulseHandlers(appProjectPulse) satisfies HandlerModule
