// The sources of the app's hub of Asks (worfy-project-panel ticket 04; hub.ts): what main already has, read for one
// Project at a build, and the events that tell the hub a Project's part changed. Nothing here polls, runs gh or git, or
// asks a model; each source is followed the way the attention core follows it (src/main/assistant/core/install.ts).
//
// - Sessions: the app's SessionRegistry — its open questions and permission requests (Session.openRequests), its state
//   `error` with the text of the `state` event that set it. Its question, permission, state and rename events tell.
//   A Session's title is its id: the window names it by its Node.
// - Tickets: the workflow model of every Project of the list, followed through the workflow hub as the notifications
//   of waits do (followWorkflows, src/main/workflow/waits-notify.ts), fields only.
// - Acceptance: the Ready to check group of the app's Acceptance service, which follows the same models.
// - Pull requests: the Project's PR inbox as its reader last read it.
// - Autopilot: the newest Run of the Project, from its journal (read once, then kept by the lines worfy appends), so a
//   failure lives through a restart; the Run a restart cut off and the Tickets left over calls without a result, from
//   the app's Autopilot state. A journal line tells.
// - Schedules: the app's Schedule store and the newest line of each one's history; its `changed` event tells.
//
// Not wired here, and so never an Ask yet: a Session cut off by a restart and a Product Session that waits —
// worfy-project-panel ticket 08 brings both (src/main/agent/continuity.ts, src/main/product/topic.ts).
import type { OpenRequestEvent } from '../../shared/agent/events'
import type { AskSourceRequest, AskSourceRun, AskSourceSchedule, AskSourceSession, AskSourceAutopilot } from '../../shared/asks/asks'
import { AUTOPILOT_STOP_REASONS, type AutopilotStopReason } from '../../shared/autopilot/cycle'
import type { JournalEvent } from '../../shared/autopilot/journal'
import type { AcceptanceState } from '../../shared/ipc/acceptance'
import type { AutopilotState } from '../../shared/ipc/autopilot'
import type { AcceptanceRow } from '../../shared/ipc/acceptance'
import { sharedRegistry } from '../agent/app-registry'
import type { SessionRegistry } from '../agent/session'
import { projectOfPath } from '../assistant/core/sources'
import { onJournalLine, readRecentRuns } from '../autopilot/journal'
import { appPrInboxSource } from '../ipc/pr-inbox'
import { workflowHub } from '../ipc/workflow'
import type { PrInboxSource } from '../notify'
import { projectStore } from '../projects/store'
import { scheduleStore, type ScheduleStore } from '../schedules/store'
import { followWorkflows, type WaitsHub } from '../workflow/waits-notify'
import type { WorkflowHub } from '../workflow/watch'
import { AsksHub, type AsksHubSources, type AsksProject, type ProjectAskSources } from './hub'

/** The words of a Session in `error` whose `state` event the hub did not see (it was in error before the hub started). */
const SESSION_ERROR = 'The Session stopped with an error'

/** The Session events that may change its Asks. */
const SESSION_EVENTS: ReadonlySet<string> = new Set(['question_request', 'permission_request', 'question_resolved', 'permission_resolved', 'state', 'renamed', 'init'])

const STOP_REASONS: ReadonlySet<string> = new Set(AUTOPILOT_STOP_REASONS)

/** What an open request of a Session asks, in words: the question now, or the command or action whole. */
export function requestOf(event: OpenRequestEvent, now: number): AskSourceRequest {
  const at = event.at ?? now
  if (event.type === 'question_request') return { requestId: event.requestId, type: 'question', at, text: event.questions[0]?.question ?? '' }
  const input = event.input as { command?: unknown } | null
  const command = typeof input?.command === 'string' ? input.command : null
  const text = command !== null ? `${event.toolName}: ${command}` : (event.title ?? event.description ?? event.toolName)
  return { requestId: event.requestId, type: 'permission', at, text }
}

/**
 * A Run after one more line of its journal: `run-stopped` stops it, `run-continued` (after a restart) takes the stop
 * back; any other line leaves it. A stop reason of a newer worfy is no failure this one knows: no stop.
 */
export function runAfter(run: AskSourceRun, line: JournalEvent): AskSourceRun {
  if (line.kind === 'run-continued') return { ...run, stop: null }
  if (line.kind !== 'run-stopped') return run
  const stop = STOP_REASONS.has(line.reason) ? { reason: line.reason as AutopilotStopReason, at: Date.parse(line.at), detail: line.message ?? null } : null
  return { ...run, stop }
}

/** The Run of a journal: its id, its first Epic and its stop; null for a journal without a line. */
export function runOf(events: readonly JournalEvent[]): AskSourceRun | null {
  const first = events.find((event) => event.kind === 'run-started') ?? events[0]
  if (first === undefined) return null
  return events.reduce(runAfter, { id: first.run, epic: first.epic, stop: null })
}

/** The parts of the Autopilot state an Ask is made from. */
export function autopilotParts(state: AutopilotState | null): Pick<AskSourceAutopilot, 'cutOff' | 'unknownSideEffects'> {
  if (state === null) return { cutOff: null, unknownSideEffects: [] }
  const cutOff = state.cutOff !== undefined && state.run !== undefined && state.run !== null && state.epic !== null ? { runId: state.run, epic: state.epic, at: state.cutOff.at, after: state.cutOff.after } : null
  return { cutOff, unknownSideEffects: (state.unknownSideEffects ?? []).map(({ epic, ticket, actions }) => ({ epic, ticket, actions, at: null })) }
}

export interface AppAskParts {
  projects: () => readonly (AsksProject & { readonly localOnly?: true })[]
  dataDir: (projectId: string) => string
  onProjectsChange: (listener: () => void) => () => void
  sessions: Pick<SessionRegistry, 'list' | 'find' | 'observe'>
  workflow: WaitsHub & Pick<WorkflowHub, 'model'>
  prInbox: PrInboxSource
  /** The app's Acceptance service, loaded at the first need. */
  acceptance: () => Promise<{ subscribe(id: string, send: (state: AcceptanceState) => void): Promise<AcceptanceState>; unsubscribe(id: string): boolean }>
  /** The Autopilot state of a Project; null while the app has made no Autopilot. */
  autopilot: (projectId: string) => Promise<AutopilotState | null>
  journal: { onLine(listener: (event: JournalEvent) => void): () => void; newest(projectId: string): Promise<JournalEvent[] | null> }
  schedules: Pick<ScheduleStore, 'list' | 'stateOf' | 'history' | 'on' | 'off'>
  now: () => number
  log?: (message: string, error: unknown) => void
}

const SUBSCRIBER_ID = 'asks'

/** The hub's sources over the parts of the app (or a test's). */
export function askSources(parts: AppAskParts): AsksHubSources {
  const log = parts.log ?? ((message: string, error: unknown) => console.warn(message, error))
  /** The Project of a Session's cwd; cleared with the Project list. */
  const projectOfCwd = new Map<string, string | null>()
  /** The Project of each Session seen, for an event that comes when it has left the registry. */
  const projectOfSession = new Map<string, string | null>()
  /** The text and time of each Session's `error`. */
  const errors = new Map<string, { text: string; at: number }>()
  /** The newest Run of each Project read so far; undefined until its journal is read. */
  const runs = new Map<string, AskSourceRun | null>()
  let ready: AcceptanceRow[] = []

  const projectOf = (cwd: string): string | null => {
    if (!projectOfCwd.has(cwd)) projectOfCwd.set(cwd, projectOfPath(parts.projects(), cwd))
    return projectOfCwd.get(cwd) ?? null
  }

  const sessionsOf = (project: AsksProject): AskSourceSession[] => {
    const now = parts.now()
    return parts.sessions
      .list()
      .filter((info) => info.state !== 'closed' && projectOf(info.cwd) === project.id)
      .map((info) => {
        const requests = (parts.sessions.find(info.sessionId)?.openRequests() ?? []).map((event) => requestOf(event, now))
        const error = info.state === 'error' ? (errors.get(info.sessionId) ?? { text: SESSION_ERROR, at: now }) : null
        return { id: info.sessionId, title: info.sessionId, requests, error, restart: null, product: null }
      })
  }

  const lastRun = async (projectId: string): Promise<AskSourceRun | null> => {
    if (!runs.has(projectId)) {
      const events = await parts.journal.newest(projectId)
      // A line heard while the file was read is newer than what the file said.
      if (!runs.has(projectId)) runs.set(projectId, events === null ? null : runOf(events))
    }
    return runs.get(projectId) ?? null
  }

  const schedulesOf = (projectId: string): AskSourceSchedule[] =>
    parts.schedules
      .list()
      .filter((schedule) => schedule.projectId === projectId)
      .map((schedule) => {
        let lastRun: AskSourceSchedule['lastRun'] = null
        try {
          lastRun = parts.schedules.history(schedule.id)[0] ?? null
        } catch (error) {
          log(`[asks] the history of ${schedule.id} could not be read`, error)
        }
        return { id: schedule.id, name: schedule.name, state: parts.schedules.stateOf(schedule), paused: schedule.paused, acceptedAt: schedule.consent?.acceptedAt ?? null, lastRun }
      })

  const pullRequestsOf = (projectId: string): ProjectAskSources['pullRequests'] => {
    try {
      const snapshot = parts.prInbox.snapshot(projectId)
      return snapshot.enabled ? snapshot.groups : null
    } catch {
      // A Project removed between the list and this read.
      return null
    }
  }

  return {
    projects: () => parts.projects(),
    dataDir: parts.dataDir,
    log,
    read: async (project) => {
      const [model, run, state] = await Promise.all([parts.workflow.model(project.path), lastRun(project.id), parts.autopilot(project.id)])
      return {
        sessions: sessionsOf(project),
        autopilot: { last: run, ...autopilotParts(state) },
        tickets: model?.tickets ?? [],
        pullRequests: pullRequestsOf(project.id),
        readyToCheck: ready.filter((row) => row.ticket.projectId === project.id),
        schedules: schedulesOf(project.id),
      }
    },
    listen: (changed) => {
      let stopped = false
      const ofRoot = (root: string): string | null => parts.projects().find((project) => project.path === root)?.id ?? null
      const tell = (projectId: string | null): void => {
        if (!stopped && projectId !== null) changed(projectId)
      }

      const onSession = (sessionId: string, event: Parameters<Parameters<AppAskParts['sessions']['observe']>[0]>[1]): void => {
        if (!SESSION_EVENTS.has(event.type)) return
        if (event.type === 'state') {
          if (event.state === 'error') errors.set(sessionId, { text: event.error ?? SESSION_ERROR, at: event.at ?? parts.now() })
          else errors.delete(sessionId)
        }
        if (event.type === 'renamed') {
          const error = errors.get(event.from)
          if (error !== undefined) errors.set(sessionId, error)
          errors.delete(event.from)
          projectOfSession.set(sessionId, projectOfSession.get(event.from) ?? null)
          projectOfSession.delete(event.from)
        }
        const info = parts.sessions.list().find((each) => each.sessionId === sessionId)
        if (info !== undefined) projectOfSession.set(sessionId, projectOf(info.cwd))
        const projectId = projectOfSession.get(sessionId)
        if (event.type === 'state' && event.state === 'closed') {
          projectOfSession.delete(sessionId)
          errors.delete(sessionId)
        }
        // A Session never seen in the registry: whichever Project it was of may have lost an Ask.
        if (projectId === undefined) {
          if (!stopped) changed(null)
        } else tell(projectId)
      }

      const onLine = (line: JournalEvent): void => {
        if (line.kind === 'run-started') runs.set(line.project, runOf([line]))
        else if (line.kind === 'run-stopped' || line.kind === 'run-continued') {
          const run = runs.get(line.project)
          // A line of a Run the hub does not hold: the journal is read again at the next build.
          if (run !== undefined && run !== null && run.id === line.run) runs.set(line.project, runAfter(run, line))
          else runs.delete(line.project)
        }
        // Any line may come with a change of the Autopilot state (a cut-off Run, a Ticket left over side effects).
        tell(line.project)
      }

      const onAcceptance = (state: AcceptanceState): void => {
        const next = state.groups.find((group) => group.group === 'ready')?.rows ?? []
        const before = new Map<string, string>()
        const after = new Map<string, string>()
        for (const [rows, into] of [
          [ready, before],
          [next, after],
        ] as const) {
          for (const row of rows) into.set(row.ticket.projectId, `${into.get(row.ticket.projectId) ?? ''}${JSON.stringify(row)}\n`)
        }
        ready = next
        for (const projectId of new Set([...before.keys(), ...after.keys()])) if (before.get(projectId) !== after.get(projectId)) tell(projectId)
      }
      let acceptance: Awaited<ReturnType<AppAskParts['acceptance']>> | null = null
      parts.acceptance().then(
        async (service) => {
          if (stopped) return
          acceptance = service
          onAcceptance(await service.subscribe(SUBSCRIBER_ID, onAcceptance))
        },
        (error: unknown) => log('[asks] the Acceptance service could not be followed', error),
      )

      const onSchedules = (projectId: string): void => tell(projectId)
      parts.schedules.on('changed', onSchedules)

      const stops = [
        parts.sessions.observe(onSession),
        followWorkflows(parts.workflow, parts.projects, { id: SUBSCRIBER_ID, fieldsOnly: true }, { read: (root) => tell(ofRoot(root)), forget: () => undefined }, undefined, log),
        parts.prInbox.onChange((projectId) => tell(projectId)),
        parts.journal.onLine(onLine),
        parts.onProjectsChange(() => {
          projectOfCwd.clear()
          if (!stopped) changed(null)
        }),
      ]
      return () => {
        stopped = true
        for (const stop of stops) stop()
        parts.schedules.off('changed', onSchedules)
        acceptance?.unsubscribe(SUBSCRIBER_ID)
        runs.clear()
        ready = []
      }
    },
  }
}

/** The parts of the app. */
export function appAskParts(): AppAskParts {
  const store = projectStore()
  return {
    projects: () => store.list(),
    dataDir: (projectId) => store.dataDir(projectId),
    onProjectsChange: (listener) => store.onChange(() => listener()),
    sessions: sharedRegistry(),
    workflow: workflowHub,
    prInbox: appPrInboxSource(),
    acceptance: async () => (await import('../ipc/acceptance')).appAcceptance(),
    // The app's Autopilot is made at its first use; the hub makes none.
    autopilot: async (projectId) => (await import('../ipc/autopilot')).existingAutopilot()?.state(projectId) ?? null,
    journal: { onLine: onJournalLine, newest: async (projectId) => (await readRecentRuns(projectId, { limit: 1 }))[0] ?? null },
    schedules: scheduleStore(),
    now: () => Date.now(),
  }
}

let shared: AsksHub | undefined

/** The app's one hub, made at the first call. */
export function appAsksHub(): AsksHub {
  shared ??= new AsksHub(askSources(appAskParts()))
  return shared
}
