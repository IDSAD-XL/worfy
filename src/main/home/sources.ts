// Where the facts of a Project in `home.watch` come from (worfy-mobile ticket 17): the hub of Asks, the Session Nodes and the
// Orchestrators with the events of their Sessions, the workflow hub, Autopilot with its journals, the Schedules and the
// Results. main holds all of them already, for its windows, but the Results.
//
// No source holds the answer up: all that an answer needs to wait for is waited for once, PATIENCE_MS from its start
// (`within`). What takes longer comes with a later answer, and what cannot be read is read again for the next one. Until
// then what was known last stands; a field is empty only while nothing was ever known of it.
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
import { knownTime, type ChatFacts, type HomeFacts } from './project'
import { homeRunOf, showsRun } from './run'
import { LastMoves, type LastMove } from './steps'

const SUBSCRIBER_ID = 'home'

/** How long after a round of reads of the Results the next begins. */
export const RESULTS_AGAIN_MS = 5 * 60_000
/** How long an answer waits for its sources, from its start; what comes later is of the next one. */
export const PATIENCE_MS = 2_000
/** What a source has at least, however late in the answer it is asked: one that has its facts in memory is not passed over. */
const LEAST_MS = 20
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
  asks: () => Pick<AsksHub, 'subscribe' | 'unsubscribe' | 'list' | 'whole'>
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
  /** Shorter ones in tests, and the clock of the keeper (MOTION_MS). */
  timing?: { resultsAgainMs?: number; patienceMs?: number; clock?: () => number }
  log?: (message: string, error: unknown) => void
}

/** The lines of a journal after which its run is another than before; any other only says that it moves. */
const TURNS_OF_A_RUN: ReadonlySet<string> = new Set(['run-started', 'run-continued', 'epic-started', 'wave-started', 'wave-finished', 'run-stopped'])

/** The events of a Session after which its chat is another than before. */
const TURNS_OF_A_CHAT: ReadonlySet<AgentEvent['type']> = new Set(['state', 'init', 'renamed', 'background_tasks', 'background_tasks_changed'])

/** What is known of a source: its last value, the read of it under way, and one that came too late for the answer that asked. */
interface Source {
  known?: { readonly value: unknown }
  reading: boolean
  /** The changes of its Project (Heard.changes) when the read of the late value began; null when none came late. */
  late: number | null
}

/** What a listening keeps; all of it goes with it. */
interface Heard {
  /** By what is read (within). */
  sources: Map<string, Source>
  /** How many times a Project's Asks, Tickets or run changed: what was being read meanwhile may be of before. */
  changes: Map<string, number>
  asks: Map<string, readonly Ask[]>
  /** The Session of each Project's Orchestrator in the last answer: one that closed is found by it alone. */
  orchestrators: Map<string, string>
  /** The Project of each Session that has told of itself. */
  projectOf: Map<string, string>
  /** The last view of each Session Node (viewKey). */
  views: Map<string, string>
  runs: Map<string, Promise<JournalEvent[][]>>
  runAt: Map<string, number | null>
  plans: Map<string, { key: string; plan: Promise<WavePlan | null> }>
  /** The last Tickets of a Project that came without an error. */
  models: Map<string, WorkflowModel>
  results: Map<string, HomeProject['results']>
  schedules: Schedule[] | null
}

const timeOf = (at: string | null | undefined): number | null => (at == null ? null : knownTime(Date.parse(at)))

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
  const fresh = (): Heard => ({ sources: new Map(), changes: new Map(), asks: new Map(), orchestrators: new Map(), projectOf: new Map(), views: new Map(), runs: new Map(), runAt: new Map(), plans: new Map(), models: new Map(), results: new Map(), schedules: null })
  let heard = fresh()
  /** Null while nobody listens. */
  let tell: HomeChanged | null = null
  const moves = new LastMoves(parts.transcript, parts.now)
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

  /** The answer a source is read for. */
  interface Asking {
    projectId: string
    /** When it was asked for, by performance.now(). */
    since: number
    /** Nothing kept is trusted. */
    fresh: boolean
  }

  /**
   * What `read` answers of `what`; what was known last, else `empty`, when it fails and when it takes longer than the answer
   * waits. A read that takes longer goes on: no other of the same begins beside it, and once it is there the Project is told
   * of, and the next answer takes it without a read, unless something changed since it began. `older` makes of a value that was
   * not read for this answer what the answer has of it.
   */
  const within = async <T>({ projectId, since, fresh: freshly }: Asking, what: string, read: () => Promise<T>, empty: T, older: (known: T) => T = (known) => known): Promise<T> => {
    const { sources, changes } = heard
    const source: Source = sources.get(what) ?? { reading: false, late: null }
    sources.set(what, source)
    const known = (): T => (source.known === undefined ? empty : (source.known.value as T))
    const last = (): T => older(known())
    const count = (): number => changes.get(projectId) ?? 0
    if (source.reading) return last()
    const { late } = source
    source.late = null
    const began = count()
    if (late === began && !freshly) return known()
    source.reading = true
    let over = false
    const answer = (async () => read())().then(
      (value) => {
        source.reading = false
        if (began === count() || source.known === undefined) source.known = { value }
        if (over) {
          source.late = began
          // Of a listening that ended nobody hears.
          if (heard.sources === sources) tell?.(projectId)
        }
        return value
      },
      (error: unknown) => {
        source.reading = false
        log(`[home] ${what} could not be read`, error)
        return last()
      },
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    const patience = new Promise<T>((resolve) => {
      timer = setTimeout(
        () => {
          over = true
          resolve(last())
        },
        Math.max(Math.min(LEAST_MS, patienceMs), patienceMs - (performance.now() - since)),
      )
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
    return found ?? [...heard.orchestrators].find(([, own]) => own === sessionId)?.[0] ?? null
  }

  /** The last move of a chat: heard, or read from its transcript the first time. */
  const moveOf = async (asking: Asking, sessionId: string): Promise<LastMove> => {
    if (moves.known(sessionId) === undefined) await within<void>(asking, `the transcript of ${sessionId}`, () => moves.read(sessionId), undefined)
    return moves.known(sessionId) ?? { at: null, step: null }
  }

  const chatsOf = async (project: HomeListed, asking: Asking): Promise<Pick<HomeFacts, 'orchestrator' | 'chats'>> => {
    const own = parts.orchestrator(project.id)
    if (own?.sessionId == null) heard.orchestrators.delete(project.id)
    else heard.orchestrators.set(project.id, own.sessionId)
    const [orchestrator, ...chats] = await Promise.all([
      own === null ? null : orchestratorOf(project, asking, own),
      ...liveChats(project.id).map(async (view): Promise<ChatFacts> => {
        const { nodeId, sessionId, sdkSessionId, kind, state, cwd, backgroundTasks } = view
        return { nodeId, sessionId, sdkSessionId, kind: kind ?? 'session', title: titleOf(project.id, sessionId), state, ...(await moveOf(asking, sessionId)), tasks: backgroundTasks ?? 0, cwd }
      }),
    ])
    return { orchestrator, chats }
  }

  const orchestratorOf = async (project: HomeListed, asking: Asking, { nodeId, sessionId, state, backgroundTasks }: OrchestratorNow): Promise<ChatFacts> => {
    const info = sessionId === null ? undefined : parts.sessions().find(sessionId)?.info()
    const move = sessionId === null ? { at: null, step: null } : await moveOf(asking, sessionId)
    return { nodeId, sessionId, sdkSessionId: info?.sdkSessionId ?? null, kind: 'orchestrator', title: ORCHESTRATOR_TITLE, state, ...move, tasks: backgroundTasks ?? 0, cwd: info?.cwd ?? project.path }
  }

  /** The Waves of the Epic's spec, read again when the commit it is of, or its file, is another one, and when it could not be read. */
  const planOf = (project: HomeListed, epic: string, model: WorkflowModel): Promise<WavePlan | null> => {
    const key = JSON.stringify([epic, model.source?.ref != null ? model.source.sha : (model.epics.find((each) => each.epic === epic)?.specAt ?? null)])
    const { plans } = heard
    const kept = plans.get(project.id)
    if (kept?.key === key) return kept.plan
    const plan = parts.spec(project.path, epic).then(
      (text) => (text === null ? null : parseWavePlan(text)),
      (error: unknown) => {
        if (plans.get(project.id)?.plan === plan) plans.delete(project.id)
        throw error
      },
    )
    plans.set(project.id, { key, plan })
    return plan
  }

  /** The last runs of the Project, read again after a line that turns one (TURNS_OF_A_RUN): each read opens every journal. */
  const runsOf = (projectId: string): Promise<JournalEvent[][]> => {
    const { runs: into } = heard
    const kept = into.get(projectId)
    if (kept !== undefined) return kept
    const runs = parts.journal.recent(projectId).catch((error: unknown) => {
      if (into.get(projectId) === runs) into.delete(projectId)
      throw error
    })
    into.set(projectId, runs)
    return runs
  }

  /** The Tickets of the Project; a list that came with an error is empty, and leaves the one before it. */
  const modelOf = async (project: HomeListed, asking: Asking): Promise<WorkflowModel | null> => {
    const model = await within(asking, `the Tickets of ${project.id}`, () => parts.workflow.model(project.path), null)
    if (model === null || model.error === null) {
      if (model !== null) heard.models.set(project.id, model)
      return model
    }
    return heard.models.get(project.id) ?? model
  }

  const runFacts = async (project: HomeListed, asking: Asking, model: WorkflowModel | null, asks: readonly Ask[]): Promise<Pick<HomeFacts, 'run' | 'runAt'>> => {
    const { id } = project
    const state = await within(asking, `Autopilot of ${id}`, () => parts.autopilot(id), null)
    const now = parts.now()
    const failureAsks = asks.some(({ kind }) => kind === 'run-failed')
    if (state === null || !showsRun({ state, failureAsks, now })) return { run: null, runAt: null }
    const { epic } = state
    const [runs, plan] = await Promise.all([
      within(asking, `the runs of ${id}`, () => runsOf(id), []),
      model === null || epic === null ? null : within(asking, `the spec of ${epic} in ${id}`, () => planOf(project, epic, model), null),
    ])
    return { run: homeRunOf({ state, runs, plan, tickets: model?.tickets ?? [], failureAsks, now }), runAt: heard.runAt.get(id) ?? timeOf(runs[0]?.at(-1)?.at) }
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
          const all = await parts.results(id)
          if (stopped) return
          // One whose time is not known is not among the newest.
          const results = all.slice(0, HOME_MAX.results).flatMap(({ id: result, kind, title, at: text }) => {
            const at = timeOf(text)
            return at === null ? [] : [{ id: result, kind, title, at }]
          })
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
      /** The Project's Asks, Tickets or run changed: what is being read of them now may be of before. */
      const turned = (projectId: string): void => {
        heard.changes.set(projectId, (heard.changes.get(projectId) ?? 0) + 1)
        changed(projectId)
      }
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
          turned(projectId)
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
        parts.onAutopilot(turned),
        parts.journal.onLine((event) => {
          heard.runAt.set(event.project, timeOf(event.at))
          if (!TURNS_OF_A_RUN.has(event.kind)) return
          heard.runs.delete(event.project)
          turned(event.project)
        }),
        followWorkflows(
          parts.workflow,
          projects,
          { id: SUBSCRIBER_ID, fieldsOnly: true },
          {
            read: (root) => {
              const projectId = roots().get(root)
              if (projectId !== undefined) turned(projectId)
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
    facts: async (project, freshly, since) => {
      const { id } = project
      const asking: Asking = { projectId: id, since, fresh: freshly }
      if (freshly) {
        heard.asks.delete(id)
        heard.schedules = null
      }
      const [{ asks, asksRead }, model, chats] = await Promise.all([
        within<Pick<HomeFacts, 'asks' | 'asksRead'>>(
          asking,
          `the Asks of ${id}`,
          async () => {
            const list = heard.asks.get(id) ?? (await parts.asks().list(id, words)).asks
            return { asks: list, asksRead: parts.asks().whole(id) }
          },
          { asks: [], asksRead: false },
          (known) => ({ ...known, asksRead: false }),
        ),
        modelOf(project, asking),
        chatsOf(project, asking),
      ])
      const { run, runAt } = await runFacts(project, asking, model, asks)
      return { paused: parts.paused(id), asks, asksRead, run, runAt, ...chats, finished: finishedOf(model?.tickets ?? []), results: heard.results.get(id) ?? [], next: nextOf(id) }
    },
  }
}
