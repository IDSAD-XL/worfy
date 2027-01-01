// The `home` domain (worfy-mobile ticket 17): everything the first pages of the phone show of this Machine's Projects, in one
// answer. Without it they would take five calls and more for each Project, whole histories and Ticket lists among them.
//
// The answer is a list written out here field by field: a new fact of a Project does not reach the phone until it is named
// here. A Project kept on this Machine only (`localOnly`) is not in it, and nothing counts it. The words of others in it are
// masked, as in every answer for a Linked machine (src/main/home/project.ts).
//
// Only a phone may ask (src/main/ipc/home.ts): a computer reads the Projects of another by their own channels. main reads
// nothing for it while no phone is subscribed. The answer goes by the push scheduler (src/main/push/scheduler.ts): at most
// once a second, never the same twice, and then only the Projects that changed (HomePatch) to a phone whose `hello` names
// `home.watch` in `patches`.
//
// The phone reads the answer with src/shared/home/read.ts: a newer worfy may send a kind of Ask it does not know.
import { z } from 'zod'
import { sessionState } from '../agent/events'
import { askSchema } from '../asks/asks'
import { arrayPatchSchema, patched, patchOf, pushClosedSchema, pushFields, pushPatchFields, type ArrayPatch } from '../push'
import { SCHEDULE_STATES } from '../schedules/schedule'
import { ticketNumberSchema, ticketStateSchema } from '../workflow/types'
import { eventChannel, invokeChannel } from './channels'

/** The most a Project carries of each list. What is left out of `asks` is counted (`asksMore`); the rest is read on its own page. */
export const HOME_MAX = { asks: 20, live: 30, waveTickets: 20, finished: 10, results: 4, next: 5 } as const

/** The longest title of a chat, a Ticket or a Result. */
export const HOME_TITLE_MAX = 120
/** The longest `now` of a chat. */
export const HOME_NOW_MAX = 120

const time = z.number().nonnegative()
const count = z.number().int().nonnegative()

/** A chat whose Session worfy runs now. */
export const homeChatSchema = z.object({
  /** Its Node on the Canvas. */
  nodeId: z.string().min(1),
  /** The live Session's id for the `agent.*` channels; null while the Orchestrator has none yet. */
  sessionId: z.string().min(1).nullable(),
  /** The id its history is read by; null before the first turn of a new Session. */
  sdkSessionId: z.string().min(1).nullable(),
  /** `session`, `product` for a Product Session, `orchestrator`. */
  kind: z.enum(['session', 'product', 'orchestrator']),
  title: z.string(),
  state: sessionState,
  /** When it last did or was told something; null when nothing is known of it yet. */
  at: time.nullable(),
  /** What it does now: its last step, or the last line of its answer. Null when nothing is known of it yet. */
  now: z.string().max(HOME_NOW_MAX).nullable(),
  /** How many background tasks of it live. */
  tasks: count,
})
export type HomeChat = z.output<typeof homeChatSchema>

/** A Ticket of the Wave that runs. */
export const homeWaveTicketSchema = z.object({ num: ticketNumberSchema, title: z.string(), state: ticketStateSchema })

/** The run of Autopilot: one that goes on, or one that stopped and nobody has gone on with. */
export const homeRunSchema = z.object({
  /** The Epic it is on; null for a run that names none yet. */
  epic: z.string().nullable(),
  status: z.enum(['running', 'waiting', 'stopped']),
  /** Stop was pressed: it takes no new Ticket and ends once those in work do. */
  stopping: z.boolean(),
  /** It stopped by Stop or Stop now. */
  stoppedByYou: z.boolean(),
  /** A restart of worfy cut it off, and it waits for Resume or Discard. */
  cutOff: z.boolean(),
  /** What it waits for (`waitingFor` of `autopilot.state`); null when it does not wait. */
  waitingFor: z.string().nullable(),
  /** When it goes on by itself; null when it does not wait, or nobody knows. */
  resumesAt: time.nullable(),
  /** Which Wave of the plan of the Epic's spec it is on, and how many there are; both null without a plan that reads. */
  wave: z.number().int().positive().nullable(),
  waves: z.number().int().positive().nullable(),
  /** The Tickets of the Epic that are done, and all of them: «3 of 8 ready». */
  done: count,
  total: count,
  /** By when it ends, judged by how long the last Waves took; null when too few are known, without a plan, and while it waits. */
  endsBy: time.nullable(),
  /** The Tickets of the Wave it is on. */
  tickets: z.array(homeWaveTicketSchema).max(HOME_MAX.waveTickets),
})
export type HomeRun = z.output<typeof homeRunSchema>

export const homeFinishedSchema = z.object({ epic: z.string(), num: ticketNumberSchema, title: z.string(), at: time, pr: z.number().int().positive().nullable() })
export const homeResultSchema = z.object({ id: z.string().min(1), kind: z.string().min(1), title: z.string(), at: time })
export const homeNextSchema = z.object({ id: z.string().min(1), name: z.string(), at: time, state: z.enum(SCHEDULE_STATES) })

/** One Project, as the first pages of the phone show it. */
export const homeProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** Its folder: a chat is read by it (`claudeHome.transcript`). */
  path: z.string(),
  paused: z.boolean(),
  /** When something last moved in it; null when nothing is known to have. */
  at: time.nullable(),
  /** The Asks the phone can answer (Answer, Allow, Resume), whole, in the order of the desktop's list. */
  asks: z.array(askSchema).max(HOME_MAX.asks),
  /** How many more of them wait. */
  asksMore: count,
  /**
   * Whether main read them for this answer. When false they are those of an earlier one, or none, or not all: what waits may be
   * missing then, so a phone must not take a missing thing for one that is over (worfy-mobile ticket 19).
   */
  asksRead: z.boolean(),
  counts: z.object({
    /** What waits at the computer: pull requests and Schedules to review; checks to accept. */
    review: count,
    accept: count,
    /** «N need you» of the desktop: every Ask that waits, one for all pull requests and one for all checks. */
    waits: count,
  }),
  run: homeRunSchema.nullable(),
  /** The chat of the Project's Orchestrator; null when it is not open. */
  orchestrator: homeChatSchema.nullable(),
  /** The other chats that live, the last one to move first. */
  live: z.array(homeChatSchema).max(HOME_MAX.live),
  /** The Tickets done last, the newest first. */
  finished: z.array(homeFinishedSchema).max(HOME_MAX.finished),
  /** The newest Results. */
  results: z.array(homeResultSchema).max(HOME_MAX.results),
  /** The runs of Schedules within 24 hours, the next one first. */
  next: z.array(homeNextSchema).max(HOME_MAX.next),
})
export type HomeProject = z.output<typeof homeProjectSchema>

/** The Projects in the order of worfy's list. */
export const homeSchema = z.object({ projects: z.array(homeProjectSchema) })
export type Home = z.output<typeof homeSchema>

/** What makes one answer into the next: each Project, or its place in the one before when it did not change. */
export const homePatchSchema = z.object({ projects: arrayPatchSchema(homeProjectSchema) })
export type HomePatch = z.output<typeof homePatchSchema>

/** `after` against `before`: a Project that is the same object is sent as its place. */
export const homePatchOf = (before: Home, after: Home): HomePatch => ({ projects: patchOf(before.projects, after.projects) })

/** The answer `patch` makes of `before`; null when it names a Project `before` does not have: ask for the answer whole. */
export function patchedHome<P>(before: { projects: readonly P[] }, patch: { projects: ArrayPatch<P> }): { projects: P[] } | null {
  const projects = patched(before.projects, patch.projects)
  return projects === null ? null : { projects }
}

/** Nothing to name yet: one answer for every phone. */
const nothing = z.object({})

/** Subscribes the calling phone to the answer above, and gives it as it is. */
export const homeWatch = invokeChannel('home.watch', nothing, z.object(pushFields(homeSchema)), 'project', 'read')
export const homeUnwatch = invokeChannel('home.unwatch', nothing, pushClosedSchema, 'project', 'read')

/** The answer again after a change, or what changed in it since the one the phone has. */
export const homePushed = eventChannel('home.pushed', z.union([z.object(pushFields(homeSchema)), z.object(pushPatchFields(homePatchSchema))]), 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'home.watch': typeof homeWatch
    'home.unwatch': typeof homeUnwatch
    'home.pushed': typeof homePushed
  }
}
