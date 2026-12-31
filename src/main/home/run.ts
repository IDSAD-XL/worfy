// The run of Autopilot in `home.watch` (worfy-mobile ticket 17), of the Autopilot state, the journals of the last runs, the
// plan of the Epic's spec and its Tickets. Pure: sources.ts reads them.
import { stopAsks } from '../../shared/asks/asks'
import type { JournalEvent } from '../../shared/autopilot/journal'
import { waveDurationP90 } from '../../shared/autopilot/wave-duration'
import type { AutopilotState } from '../../shared/ipc/autopilot'
import type { HomeRun } from '../../shared/ipc/home'
import type { Ticket } from '../../shared/workflow/types'
import type { WavePlan } from '../../shared/workflow/wave-plan'
import { isDone } from '../../shared/workflow/waves'
import { knownTime } from './project'

/** How long a run the person stopped is still shown: until then «Start again» is at hand; after it the Project is quiet. */
export const STOPPED_SHOWN_MS = 24 * 60 * 60 * 1000

const BY_YOU: ReadonlySet<string> = new Set(['user-stop', 'user-force-stop'])

export interface RunSources {
  state: AutopilotState
  /** The events of the Project's last runs, the newest first. */
  runs: readonly (readonly JournalEvent[])[]
  /** The Waves of the Epic's spec; null without a table that reads. */
  plan: WavePlan | null
  /** The Tickets of the Project. */
  tickets: readonly Ticket[]
  /** Whether the failure of the last run still asks for the person: neither dismissed nor followed by another run. */
  failureAsks: boolean
  now: number
}

/** Whether the run of `state` is one to show: it goes on, or it stopped and somebody may go on with it. */
export function showsRun({ state, failureAsks, now }: Pick<RunSources, 'state' | 'failureAsks' | 'now'>): boolean {
  if (state.status !== 'stopped') return true
  // One that goes on by itself in a moment asks nobody.
  if (state.cutOff !== undefined) return state.cutOff.goesOn !== true
  if (state.reason === null) return false
  if (BY_YOU.has(state.reason)) return state.ended === undefined || now - state.ended.at < STOPPED_SHOWN_MS
  return stopAsks(state.reason) && failureAsks
}

/** The last Wave the newest run sent for `epic`: its Tickets and when it began; null before any. */
function lastWave(runs: RunSources['runs'], epic: string): { tickets: number[]; at: number } | null {
  const line = (runs[0] ?? []).findLast((event) => event.kind === 'wave-started' && event.epic === epic)
  return line?.kind === 'wave-started' ? { tickets: line.tickets.map(Number), at: Date.parse(line.at) } : null
}

/**
 * Which Wave of the plan runs, counted from 1, and how many there are: the first that has a Ticket of `running`, else the
 * first with a Ticket not done. Null without a plan, and when none of its Waves is either.
 */
export function placeInPlan(plan: WavePlan | null, running: readonly number[], isOver: (num: number) => boolean): { wave: number; waves: number } | null {
  if (plan === null) return null
  const rows = [...plan].sort(([a], [b]) => a - b).map(([, tickets]) => tickets ?? [])
  let at = rows.findIndex((tickets) => tickets.some((num) => running.includes(num)))
  if (at === -1) at = rows.findIndex((tickets) => tickets.some((num) => !isOver(num)))
  return at === -1 ? null : { wave: at + 1, waves: rows.length }
}

/** The run as the phone shows it; null when there is none to show. */
export function homeRunOf(sources: RunSources): HomeRun | null {
  if (!showsRun(sources)) return null
  const { state, runs, now } = sources
  const { epic } = state
  const tickets = sources.tickets.filter((ticket) => ticket.epic === epic)
  const over = new Set(tickets.filter(isDone).map(({ num }) => num))
  const wave = epic === null ? null : lastWave(runs, epic)
  const place = placeInPlan(sources.plan, wave?.tickets ?? [], (num) => over.has(num))
  const { p90 } = waveDurationP90(runs)
  // The Wave that runs may have taken longer than any before: the ones after it take their time from now on.
  const endsBy = state.status !== 'running' || state.stopping || place === null || wave === null || p90 === null ? null : Math.max(now, wave.at + p90) + p90 * (place.waves - place.wave)
  return {
    epic,
    status: state.status,
    stopping: state.stopping,
    stoppedByYou: state.status === 'stopped' && state.cutOff === undefined && state.reason !== null && BY_YOU.has(state.reason),
    cutOff: state.status === 'stopped' && state.cutOff !== undefined,
    waitingFor: state.status === 'waiting' ? (state.waitingFor ?? null) : null,
    resumesAt: state.resumesAt,
    wave: place?.wave ?? null,
    waves: place?.waves ?? null,
    done: over.size,
    total: tickets.length,
    // No time when the journal's own does not read.
    endsBy: knownTime(endsBy === null ? null : Math.round(endsBy)),
    tickets: (wave?.tickets ?? []).flatMap((num) => {
      const ticket = tickets.find((each) => each.num === num)
      return ticket === undefined ? [] : [{ num, title: ticket.title, state: ticket.state }]
    }),
  }
}
