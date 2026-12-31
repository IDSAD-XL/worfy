// Where the facts of a Project in `home.watch` come from (worfy-mobile ticket 17): the hub of Asks, the Session Nodes and the
// Orchestrators with the events of their Sessions, the workflow hub, Autopilot with its journals, the Schedules and the
// Results. main holds all of them already, for its windows, but the Results. A source that cannot be read costs its own
// fields alone; one that takes long (a first read of the Tickets) comes with a later answer.
//
// The Results are read without following them: once a phone subscribes and every RESULTS_AGAIN_MS after, one Project after
// another, past the answer. To follow them costs a list of folders every 2 s and a watch of the Cards for each Project
// (src/main/results/sources.ts); a window does that for the one Project it shows. The numbers are in the ticket.
import type { AgentEvent } from '../../shared/agent/events'
import { ORCHESTRATOR_TITLE, askSessionTitle, type Ask, type AskList } from '../../shared/asks/asks'
import type { JournalEvent } from '../../shared/autopilot/journal'
import type { AutopilotState } from '../../shared/ipc/autopilot'
import { HOME_MAX, type HomeProject } from '../../shared/ipc/home'
import type { SessionNodeView } from '../../shared/ipc/sessions'
import type { Result } from '../../shared/results/result'
import { nextOccurrences } from '../../shared/schedules/recurrence'
import type { Schedule } from '../../shared/schedules/schedule'
import { ticketPrOf, type Ticket, type WorkflowModel } from '../../shared/workflow/types'
import { parseWavePlan, type WavePlan } from '../../shared/workflow/wave-plan'
import { isDone } from '../../shared/workflow/waves'
import type { MaskedSessions } from '../agent/client-events'
import type { SessionRegistry } from '../agent/session'
import type { AsksHub } from '../asks/hub'
import { linkedWords } from '../asks/linked'
import { SessionTitles, titleAgainMs, type ReadSessionTitle } from '../asks/session-titles'
import type { AskNodeParts } from '../asks/sources'
import type { ScheduleStore } from '../schedules/store'
import { followWorkflows, type WaitsHub } from '../workflow/waits-notify'
import type { WorkflowHub } from '../workflow/watch'
import type { HomeChanged, HomeListed, HomeSources } from './keeper'
import type { ChatFacts, HomeFacts } from './project'
import { homeRunOf, showsRun } from './run'
import { LastMoves } from './steps'

const SUBSCRIBER_ID = 'home'

/** How long after a round of reads of the Results the next begins. */
export const RESULTS_AGAIN_MS = 5 * 60_000
/** How long an answer waits for a source; what comes later is of the next one. */
export const PATIENCE_MS = 2_000
/** How far ahead the runs of Schedules are shown. */
const NEXT_MS = 24 * 60 * 60 * 1000

/** What is read of a Session Node's view. */
export type ChatView = Pick<SessionNodeView, 'nodeId' | 'kind' | 'sessionId' | 'sdkSessionId' | 'state' | 'cwd' | 'backgroundTasks'>

/** The same as one text: two views of a Node with one of these give the same chat. */
const viewKey = ({ kind, sessionId, sdkSessionId, state, cwd, backgroundTasks }: ChatView): string => JSON.stringify([kind, sessionId, sdkSessionId, state, cwd, backgroundTasks])

/** The Orchestrator of a Project as it is now. */
export interface OrchestratorNow {
  nodeId: string
  sessionId: string | null
  state: SessionNodeView['state']
  backgroundTasks?: number | undefined
}

/** The parts of the app (app.ts), or a test's. */
export interface HomeParts {
  projects: () => readonly (HomeListed & { readonly localOnly?: true })[]
  onProjectsChange: (listener: () => void) => () => void
  paused: (projectId: string) => boolean
  asks: () => Pick<AsksHub, 'subscribe' | 'unsubscribe' | 'list'>
  sessions: () => MaskedSessions & Pick<SessionRegistry, 'observe'>
  /** The views of the Project's Session Nodes, those of closed Sessions too. */
  chats: (projectId: string) => readonly ChatView[]
  /** Every view of a Session Node as it is published: at each event of its Session. */
  onChat: (listener: (view: ChatView & Pick<SessionNodeView, 'projectId'>) => void) => () => void
  orchestrator: (projectId: string) => OrchestratorNow | null
  /** The names of the chats' Nodes, and what the title of their history is read by. */
  nodes: Pick<AskNodeParts, 'name' | 'saved' | 'onChange'>
  title: ReadSessionTitle
  /** The transcript of a live Session; null when its history is no file. */
  transcript: (sessionId: string) => Promise<string | null>
  workflow: WaitsHub & Pick<WorkflowHub, 'model'>
  autopilot: (projectId: string) => Promise<AutopilotState | null>
  onAutopilot: (listener: (projectId: string) => void) => () => void
  /** `recent`: the events of the Project's last runs, the newest first. */
  journal: { onLine: (listener: (event: JournalEvent) => void) => () => void; recent: (projectId: string) => Promise<JournalEvent[][]> }
  /** The text of the spec of an Epic, of the commit its Tickets were read from; null without one. */
  spec: (root: string, epic: string) => Promise<string | null>
  schedules: () => Pick<ScheduleStore, 'list' | 'stateOf' | 'on' | 'off'>
  /** The Results of a Project now, the newest first; nothing is followed for it. */
  results: (projectId: string) => Promise<Result[]>
  now: () => number
  /** Shorter ones in tests. */
  timing?: { resultsAgainMs?: number; patienceMs?: number }
  log?: (message: string, error: unknown) => void
}

/** The lines of a journal after which its run is another than before; any other only says that it moves. */
const TURNS_OF_A_RUN: ReadonlySet<string> = new Set(['run-started', 'run-continued', 'epic-started', 'wave-started', 'wave-finished', 'run-stopped'])

/** The events of a Session after which its chat is another than before. */
const TURNS_OF_A_CHAT: ReadonlySet<AgentEvent['type']> = new Set(['state', 'init', 'renamed', 'background_tasks_changed'])

/** What a listening keeps; all of it goes with it. */
interface Heard {
  asks: Map<string, readonly Ask[]>
  /** The Project of each Session that has told of itself. */
  projectOf: Map<string, string>
  /** The last view of each Session Node (viewKey). */
  views: Map<string, string>
  runs: Map<string, Promise<JournalEvent[][]>>
  runAt: Map<string, number>
  plans: Map<string, { key: string; plan: Promise<WavePlan | null> }>
  results: Map<string, HomeProject['results']>
  schedules: Schedule[] | null
}

const timeOf = (at: string | null | undefined): number | null => {
  const time = at == null ? NaN : Date.parse(at)
  return Number.isNaN(time) ? null : time
}

/** The Tickets done last, the newest first; one without the time of its Status is of nobody knows when, and left out. */
export function finishedOf(tickets: readonly Ticket[]): HomeProject['finished'] {
  return tickets
    .flatMap((ticket) => {
      const at = isDone(ticket) ? timeOf(ticket.statusAt) : null
      return at === null ? [] : [{ epic: ticket.epic, num: ticket.num, title: ticket.title, at, pr: ticketPrOf(ticket)?.number ?? null }]
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, HOME_MAX.finished)
}

/** The sources over the parts of the app. */
export function homeSources(parts: HomeParts): HomeSources {
  const log = parts.log ?? ((message: string, error: unknown) => console.warn(message, error))
  const patienceMs = parts.timing?.patienceMs ?? PATIENCE_MS
  const fresh = (): Heard => ({ asks: new Map(), projectOf: new Map(), views: new Map(), runs: new Map(), runAt: new Map(), plans: new Map(), results: new Map(), schedules: null })
  let heard = fresh()
  /** Null while nobody listens. */
  let tell: HomeChanged | null = null
  const moves = new LastMoves(parts.transcript, parts.now, log)
  const titles = new SessionTitles({
    read: (projectId, session) => {
      const root = parts.projects().find(({ id }) => id === projectId)?.path
      return root === undefined ? Promise.resolve(null) : parts.title(root, session)
    },
    againMs: titleAgainMs,
    changed: (projectId) => tell?.(projectId),
    log,
  })
  const words = linkedWords(parts.sessions)

  const projects = (): HomeListed[] => parts.projects().filter(({ localOnly }) => localOnly !== true).map(({ id, name, path }) => ({ id, name, path }))

  /** What `read` answers; `otherwise` when it fails, and while it takes longer than an answer waits: then `late` once it is there. */
  const within = async <T,>(what: string, read: () => Promise<T>, otherwise: T, late: () => void): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let over = false
    const answer = read().then(
      (value) => {
        if (over) late()
        return value
      },
      (error: unknown) => {
        log(`[home] ${what} could not be read`, error)
        return otherwise
      },
    )
    const patience = new Promise<T>((resolve) => {
      timer = setTimeout(() => {
        over = true
        resolve(otherwise)
      }, patienceMs)
    })
    return Promise.race([answer, patience]).finally(() => clearTimeout(timer))
  }

  const titleOf = (projectId: string, sessionId: string): string => {
    let name: string | null = null
    try {
      name = parts.nodes.name(projectId, sessionId)
      const saved = name === null ? (parts.nodes.saved?.(projectId, sessionId) ?? null) : null
      if (saved !== null) name = titles.of(projectId, sessionId, saved)
    } catch (error) {
      log(`[home] the layout of ${projectId} could not be read`, error)
    }
    return askSessionTitle(sessionId, name)
  }

  const liveChats = (projectId: string) => {
    const own = parts.orchestrator(projectId)?.sessionId ?? null
    return parts.chats(projectId).filter(({ state, sessionId }) => state !== 'closed' && sessionId !== own)
  }

  /** The Project whose chat a Session is; null for a Session of none. */
  const projectOf = (sessionId: string): string | null => {
    const known = heard.projectOf.get(sessionId)
    if (known !== undefined) return known
    const found = projects().find(({ id }) => parts.orchestrator(id)?.sessionId === sessionId || parts.chats(id).some((view) => view.sessionId === sessionId))?.id
    // One of no chat may be of one a moment later: it is looked for again at its next step.
    if (found !== undefined) heard.projectOf.set(sessionId, found)
    return found ?? null
  }

  const chatsOf = async (project: HomeListed): Promise<Pick<HomeFacts, 'orchestrator' | 'chats'>> => {
    const chats = await Promise.all(
      liveChats(project.id).map(async (view): Promise<ChatFacts> => {
        const { nodeId, sessionId, sdkSessionId, kind, state, cwd, backgroundTasks } = view
        return { nodeId, sessionId, sdkSessionId, kind: kind ?? 'session', title: titleOf(project.id, sessionId), state, ...(await moves.of(sessionId)), tasks: backgroundTasks ?? 0, cwd }
      }),
    )
    const own = parts.orchestrator(project.id)
    if (own === null) return { orchestrator: null, chats }
    const { nodeId, sessionId, state, backgroundTasks } = own
    const info = sessionId === null ? undefined : parts.sessions().find(sessionId)?.info()
    const move = sessionId === null ? { at: null, step: null } : await moves.of(sessionId)
    return { orchestrator: { nodeId, sessionId, sdkSessionId: info?.sdkSessionId ?? null, kind: 'orchestrator', title: ORCHESTRATOR_TITLE, state, ...move, tasks: backgroundTasks ?? 0, cwd: info?.cwd ?? project.path }, chats }
  }

  /** The Waves of the Epic's spec, read again when the commit it is of, or its file, is another one. */
  const planOf = (project: HomeListed, epic: string, model: WorkflowModel): Promise<WavePlan | null> => {
    const key = JSON.stringify([epic, model.source?.ref != null ? model.source.sha : (model.epics.find((each) => each.epic === epic)?.specAt ?? null)])
    const kept = heard.plans.get(project.id)
    if (kept?.key === key) return kept.plan
    const plan = parts.spec(project.path, epic).then(
      (text) => (text === null ? null : parseWavePlan(text)),
      (error: unknown) => {
        log(`[home] the spec of ${epic} could not be read`, error)
        return null
      },
    )
    heard.plans.set(project.id, { key, plan })
    return plan
  }

  /** The last runs of the Project, read again after a line that turns one (TURNS_OF_A_RUN): each read opens every journal. */
  const runsOf = (projectId: string): Promise<JournalEvent[][]> => {
    const kept = heard.runs.get(projectId)
    if (kept !== undefined) return kept
    const { runs: into } = heard
    const runs = parts.journal.recent(projectId).catch((error: unknown) => {
      log(`[home] the runs of ${projectId} could not be read`, error)
      if (into.get(projectId) === runs) into.delete(projectId)
      return []
    })
    into.set(projectId, runs)
    return runs
  }

  const runFacts = async (project: HomeListed, model: WorkflowModel | null, asks: readonly Ask[]): Promise<Pick<HomeFacts, 'run' | 'runAt'>> => {
    const state = await parts.autopilot(project.id).catch((error: unknown) => {
      log(`[home] Autopilot of ${project.id} could not be read`, error)
      return null
    })
    const now = parts.now()
    const failureAsks = asks.some(({ kind }) => kind === 'run-failed')
    if (state === null || !showsRun({ state, failureAsks, now })) return { run: null, runAt: null }
    const [runs, plan] = await Promise.all([runsOf(project.id), model === null || state.epic === null ? null : planOf(project, state.epic, model)])
    return { run: homeRunOf({ state, runs, plan, tickets: model?.tickets ?? [], failureAsks, now }), runAt: heard.runAt.get(project.id) ?? timeOf(runs[0]?.at(-1)?.at) }
  }

  const nextOf = (projectId: string): HomeProject['next'] => {
    try {
      const store = parts.schedules()
      heard.schedules ??= store.list()
      const now = parts.now()
      return heard.schedules
        .filter((schedule) => schedule.projectId === projectId)
        .flatMap((schedule) => {
          const state = store.stateOf(schedule)
          // One that needs an Accept is shown with its state: it does not run until somebody at the computer accepts it.
          if (state !== 'Active' && state !== 'Needs Accept') return []
          return nextOccurrences(schedule.rule, Math.max(schedule.handledUntil, now), HOME_MAX.next)
            .filter((at) => at <= now + NEXT_MS)
            .map((at) => ({ id: schedule.id, name: schedule.name, at, state }))
        })
        .sort((a, b) => a.at - b.at)
        .slice(0, HOME_MAX.next)
    } catch (error) {
      log('[home] the Schedules could not be read', error)
      return []
    }
  }

  /** Reads the Results of one Project after another, again and again until the listening ends; answers what ends it. */
  const readResults = (): (() => void) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let stopped = false
    const into = heard.results
    const round = async (): Promise<void> => {
      for (const { id } of projects()) {
        if (stopped) return
        try {
          const results = (await parts.results(id)).slice(0, HOME_MAX.results).map(({ id: result, kind, title, at }) => ({ id: result, kind, title, at: Date.parse(at) }))
          if (stopped) return
          const same = JSON.stringify(into.get(id) ?? []) === JSON.stringify(results)
          into.set(id, results)
          if (!same) tell?.(id)
        } catch (error) {
          log(`[home] the Results of ${id} could not be read`, error)
        }
      }
      if (stopped) return
      timer = setTimeout(() => void round(), parts.timing?.resultsAgainMs ?? RESULTS_AGAIN_MS)
      timer.unref?.()
    }
    void round()
    return () => {
      stopped = true
      if (timer !== null) clearTimeout(timer)
    }
  }

  return {
    projects,
    listen: (changed) => {
      heard = fresh()
      tell = changed
      const schedules = parts.schedules()
      const onSchedules = (projectId: string): void => {
        heard.schedules = null
        changed(projectId)
      }
      const roots = (): Map<string, string> => new Map(projects().map(({ id, path }) => [path, id]))
      schedules.on('changed', onSchedules)
      parts.asks().subscribe(
        SUBSCRIBER_ID,
        ({ projectId, asks }: AskList) => {
          heard.asks.set(projectId, asks)
          changed(projectId)
        },
        words,
      )
      const stops = [
        () => schedules.off('changed', onSchedules),
        () => parts.asks().unsubscribe(SUBSCRIBER_ID),
        parts.onProjectsChange(() => {
          heard.projectOf.clear()
          changed(null)
        }),
        parts.onChat((view) => {
          const key = viewKey(view)
          if (heard.views.get(view.nodeId) === key) return
          heard.views.set(view.nodeId, key)
          heard.projectOf.clear()
          changed(view.projectId)
        }),
        parts.sessions().observe((sessionId, event) => {
          const moved = moves.heard(sessionId, event)
          const tellOf = (motion?: 'motion'): void => {
            const projectId = projectOf(sessionId)
            if (projectId !== null) changed(projectId, motion)
          }
          // The Orchestrator's own view hears the event too, and may have the new id or state only after this listener.
          if (TURNS_OF_A_CHAT.has(event.type)) setImmediate(() => tell !== null && tellOf())
          else if (moved) tellOf('motion')
        }),
        parts.nodes.onChange((projectId) => changed(projectId)),
        parts.onAutopilot((projectId) => changed(projectId)),
        parts.journal.onLine((event) => {
          heard.runAt.set(event.project, Date.parse(event.at))
          if (!TURNS_OF_A_RUN.has(event.kind)) return
          heard.runs.delete(event.project)
          changed(event.project)
        }),
        followWorkflows(
          parts.workflow,
          projects,
          { id: SUBSCRIBER_ID, fieldsOnly: true },
          {
            read: (root) => {
              const projectId = roots().get(root)
              if (projectId !== undefined) changed(projectId)
            },
            forget: () => undefined,
          },
          undefined,
          log,
        ),
        readResults(),
      ]
      return () => {
        tell = null
        for (const stop of stops) stop()
        titles.clear()
        moves.clear()
        heard = fresh()
      }
    },
    facts: async (project, freshly) => {
      const { id } = project
      if (freshly) {
        heard.asks.delete(id)
        heard.schedules = null
      }
      const late = (): void => tell?.(id)
      const [asks, model, chats] = await Promise.all([
        within<readonly Ask[]>(`the Asks of ${id}`, async () => heard.asks.get(id) ?? (await parts.asks().list(id, words)).asks, [], late),
        within<WorkflowModel | null>(`the Tickets of ${id}`, () => parts.workflow.model(project.path), null, late),
        chatsOf(project),
      ])
      const { run, runAt } = await runFacts(project, model, asks)
      return { paused: parts.paused(id), asks, run, runAt, ...chats, finished: finishedOf(model?.tickets ?? []), results: heard.results.get(id) ?? [], next: nextOf(id) }
    },
  }
}
