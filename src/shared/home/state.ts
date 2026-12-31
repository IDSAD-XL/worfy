// What a Project is at, in one word and in one line (worfy-mobile ticket 17): the row of a Project on the phone. The phone
// makes neither up by itself, and a window of the desktop may take both later. Pure: no Node, no DOM.
import type { HomeChat } from '../ipc/home'
import type { HomeFinished, HomeProjectShown, HomeResultShown } from './read'

/** Whether a chat works: its turn goes on, or a background task of it does. One that waits for the person's answer does not: it is an Ask. */
export const chatWorks = ({ state, tasks }: Pick<HomeChat, 'state' | 'tasks'>): boolean => state === 'busy' || state === 'starting' || (tasks > 0 && state !== 'closed' && state !== 'needs_permission')

/** Waits: something waits for the person. Stopped: Autopilot stopped before its end. Works: Autopilot or a chat is at it. */
export const HOME_STATES = ['Waits', 'Stopped', 'Works', 'Quiet'] as const
export type HomeState = (typeof HOME_STATES)[number]

type Facts = Pick<HomeProjectShown, 'counts' | 'run' | 'orchestrator' | 'live'>

/** The chats that work now, the Orchestrator's among them. */
const working = ({ orchestrator, live }: Pick<Facts, 'orchestrator' | 'live'>): number => [...(orchestrator === null ? [] : [orchestrator]), ...live].filter(chatWorks).length

/** The word of a Project; the first of HOME_STATES that holds. */
export function homeState(project: Facts): HomeState {
  if (project.counts.waits > 0) return 'Waits'
  if (project.run?.status === 'stopped') return 'Stopped'
  return project.run !== null || working(project) > 0 ? 'Works' : 'Quiet'
}

/** Where the run is: its Wave when the Epic has a plan, else how many of its Tickets are ready. */
function runLine(run: NonNullable<Facts['run']>): string {
  const inEpic = run.epic === null ? '' : ` in “${run.epic}”`
  if (run.status === 'stopped') return `${run.cutOff ? 'Autopilot was cut off by a restart' : run.stoppedByYou ? 'You stopped Autopilot' : 'Autopilot stopped'}${inEpic}`
  if (run.wave !== null && run.waves !== null) return `Autopilot, Wave ${run.wave} of ${run.waves}${run.epic === null ? '' : ` of “${run.epic}”`}`
  return run.total > 0 ? `Autopilot, ${run.done} of ${run.total} ready${inEpic}` : `Autopilot${inEpic}`
}

/** What came last: a Ticket done or a Result. */
const lastOf = (finished: readonly HomeFinished[], results: readonly HomeResultShown[]): { title: string; at: number } | undefined => [...finished, ...results].sort((a, b) => b.at - a.at)[0]

/** The line under the name of a Project: what goes on in it, else what came last; empty when nothing is known. */
export function homeLine(project: Facts & Pick<HomeProjectShown, 'finished' | 'results'>): string {
  if (project.run !== null) return runLine(project.run)
  const chats = working(project)
  if (chats > 0) return chats === 1 ? '1 chat works' : `${chats} chats work`
  const last = lastOf(project.finished, project.results)
  return last === undefined ? '' : `Last: ${last.title}`
}
