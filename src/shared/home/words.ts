// The words of what `home.watch` tells, for the phone (worfy-mobile ticket 04): beside homeState and homeLine (state.ts), what
// a Project, a chat, an Ask and the run of Autopilot are called, and how old a thing is. A page makes none of them up by
// itself. Times of a day are written by who shows them (`when`): this code knows no time zone. Pure: no Node, no DOM.
import type { AskVerb } from '../asks/asks'
import type { HomeChat } from '../ipc/home'
import type { HomeAsk, HomeProjectShown } from './read'
import { chatWorks, homeState, type HomeState } from './state'

type Run = NonNullable<HomeProjectShown['run']>

const STATE_WORDS: Readonly<Record<HomeState, string>> = { Waits: 'Waits for you', Stopped: 'Stopped', Works: 'Works', Quiet: 'Nothing runs' }

/** What a Project is at, for a person. */
export const projectWord = (project: Parameters<typeof homeState>[0] & Pick<HomeProjectShown, 'paused'>): string => `${STATE_WORDS[homeState(project)]}${project.paused ? ', paused' : ''}`

/** What a chat is at. */
export function chatWord(chat: Pick<HomeChat, 'state' | 'tasks'>): string {
  if (chat.state === 'needs_permission') return 'Waits for you'
  if (chat.state === 'error') return 'Ended in an error'
  if (chat.state === 'closed') return 'Closed'
  if (chat.state === 'starting') return 'Starts'
  return chatWorks(chat) ? 'Works' : 'Idle'
}

/** «2 background tasks»; empty without any. */
export const tasksWords = (tasks: number): string => (tasks === 0 ? '' : tasks === 1 ? '1 background task' : `${tasks} background tasks`)

const ASK_WORDS: Readonly<Record<AskVerb, string>> = { Answer: 'Question', Allow: 'Permission', Resume: 'Stopped', Review: 'Review', Accept: 'Accept' }

/** What kind of thing waits, or that its answer is on the way; one of a newer worfy only waits. */
export function askWord(ask: HomeAsk): string {
  if (!ask.known) return 'Waits for you'
  if (ask.sent !== null) return ask.sent.state === 'sent' ? 'Sent' : 'Sent, not recorded yet'
  return ask.kind === 'ticket' && ask.form === 'action' ? 'Your step' : ASK_WORDS[ask.verb]
}

/** What waits at the computer and is not in the list of Asks: «2 to review, 1 to accept»; empty without any. */
export function atComputerWords({ review, accept }: HomeProjectShown['counts']): string {
  return [...(review > 0 ? [`${review} to review`] : []), ...(accept > 0 ? [`${accept} to accept`] : [])].join(', ')
}

/** Why a run waits (`waitingFor`); one this app does not know has no words. */
const WAITS_WORDS: Readonly<Record<string, string>> = {
  limits: 'For the Limits',
  'daily-share': 'The share of the Limits for today is used',
  'five-hour': 'The 5-hour Limits are full',
  'start-window': 'Outside its start window',
  retry: 'After an API error',
  orchestrator: 'For the Orchestrator, which is busy',
}

/** How far its Epic is: «3 of 8 ready in “returns”». */
function ready({ done, total, epic }: Run): string {
  const name = epic === null ? '' : `\u201c${epic}\u201d`
  if (total === 0) return name
  return `${done} of ${total} ready${name === '' ? '' : ` in ${name}`}`
}
const sentence = (parts: readonly string[]): string => parts.filter((part) => part !== '').join(', ')

/** The two lines of the run on the page of its Project. `when` writes a time: «14:20», «3 January at 02:10». */
export function runWords(run: Run, when: (at: number) => string): { title: string; note: string } {
  const place = run.wave !== null && run.waves !== null ? `Wave ${run.wave} of ${run.waves}` : ready(run)
  const over = run.epic === null ? '' : ` \u201c${run.epic}\u201d`
  if (run.cutOff) return { title: 'Autopilot was cut off by a restart', note: ready(run) }
  if (run.status === 'stopped') return { title: run.stoppedByYou ? 'You stopped Autopilot' : 'Autopilot stopped', note: ready(run) }
  if (run.stopping) return { title: 'Autopilot stops', note: 'When the Tickets in work are ready' }
  if (run.status === 'waiting') {
    const goesOn = run.resumesAt === null ? '' : `goes on at ${when(run.resumesAt)}`
    const words = sentence([WAITS_WORDS[run.waitingFor ?? ''] ?? '', goesOn])
    return { title: 'Autopilot waits', note: words === '' ? place : `${words[0]!.toUpperCase()}${words.slice(1)}` }
  }
  return { title: `Autopilot runs${over}`, note: sentence([place, run.endsBy === null ? '' : `by about ${when(run.endsBy)}`]) }
}

/** The Wave the run is on, for the card of its Orchestrator; null when there is nothing to count. */
export function waveWords({ epic, wave, waves, tickets }: Run): { title: string; ready: string } | null {
  if (epic === null || tickets.length === 0) return null
  return { title: wave === null || waves === null ? epic : `${epic}, Wave ${wave} of ${waves}`, ready: `${tickets.filter(({ state }) => state === 'done').length} of ${tickets.length} ready` }
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** How long ago `at` was: «now», «5 min», «1 h 20 min», «3 h», «2 days». The clocks of two devices differ: a time still to come is now. */
export function ageOf(at: number, now: number): string {
  const age = now - at
  if (age < MINUTE) return 'now'
  if (age < HOUR) return `${Math.floor(age / MINUTE)} min`
  if (age < DAY) {
    const [hours, minutes] = [Math.floor(age / HOUR), Math.floor((age % HOUR) / MINUTE)]
    return hours === 1 && minutes > 0 ? `1 h ${minutes} min` : `${hours} h`
  }
  const days = Math.floor(age / DAY)
  return days === 1 ? '1 day' : days < 60 ? `${days} days` : `${Math.floor(days / 30)} months`
}
