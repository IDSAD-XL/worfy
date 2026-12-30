// What the Chat of the Assistant says in place of an answer that did not come (worfy-polish ticket 371): the reason in
// worfy's own words where worfy knows it (session/trouble.ts), and what the user can do. New chat is named only where
// another conversation can help: it gives up what was said, and brings back neither the Limits nor a sign-in.
import { namedTime, type NamedTime } from '../../../shared/clock-text'
import type { AssistantRun } from '../session/runner'
import type { Trouble } from '../session/trouble'
import type { WakeStuck } from '../wake/planner'

/** A conversation that ends in an error each time would do so for ever: worfy begins no other by itself once it took a message. */
const WAY_OUT = 'If this happens again, New chat above starts another conversation.'

/** After an answer that was cut off once it had begun to do something (worfy-polish ticket 556): the chat may write files and push. */
const STAYS = ' What I did until then stays.'

const BY_OUTCOME: Record<Exclude<AssistantRun['outcome'], 'answered'>, string> = {
  'no-answer': `I had no answer this time. ${WAY_OUT}`,
  failed: `I could not answer this time. Try again in a minute. ${WAY_OUT}`,
  'timed-out': 'I stopped before I answered: nothing went on for 15 minutes.',
  stopped: 'I was turned off before I answered.',
  interrupted: 'You stopped me before I answered.',
}

const BY_TROUBLE: Record<Exclude<Trouble['kind'], 'limits'>, string> = {
  connection: 'I could not reach Claude. Check the internet connection, then send your message again.',
  service: 'Claude is busy or has a problem on its side. Send your message again in a few minutes.',
  'sign-in': 'I could not answer: Claude Code is not signed in. Sign in again in Settings → Vendors, then send your message again.',
  account: 'I could not answer: Claude refused the account Claude Code is signed in with. Run claude in a Terminal to see why, then send your message again.',
  'not-started': 'I could not answer: Claude Code did not start. Health check may show why. Then send your message again.',
}

/** The words in place of the answer of a run that has none, at `now`. */
export function noAnswerText(run: Pick<AssistantRun, 'outcome' | 'trouble' | 'acted'>, now: number): string {
  return `${whyNoAnswer(run, now)}${run.acted === true ? STAYS : ''}`
}

/** The time noAnswerText names: the reset of the Limits; null when it names none. */
export const noAnswerTime = ({ trouble }: Pick<AssistantRun, 'trouble'>, now: number): NamedTime | null => (trouble?.kind === 'limits' && trouble.until !== null ? namedTime(trouble.until, now) : null)

function whyNoAnswer({ outcome, trouble }: Pick<AssistantRun, 'outcome' | 'trouble'>, now: number): string {
  if (trouble?.kind === 'limits') {
    const reset = noAnswerTime({ trouble }, now)
    const back = reset === null ? 'I do not know when they reset: try again later.' : `They reset at ${reset.words}: send your message again after that.`
    return `I could not answer: the Limits of Claude are used up. ${back}`
  }
  if (trouble != null) return BY_TROUBLE[trouble.kind]
  return BY_OUTCOME[outcome === 'answered' ? 'no-answer' : outcome]
}

/** After an answer to the user worfy tries sooner (WakePlanner.bringForward), while the wakes of the day allow it. */
const OR_SOONER = ', or sooner after I answer a message of yours, while the daily limit of wakes leaves room for it.'
const NO_ROOM = 'the daily limit of automatic wakes leaves no room for it. A higher one is in Settings → Assistant → Usage and limits.'

const NEXT_OF_ITEM: Record<WakeStuck['next'], string> = {
  sooner: `I try it again once a day at most${OR_SOONER}`,
  daily: 'I try it again once a day at most.',
  never: `I do not try it again by myself: ${NO_ROOM}`,
}
const NEXT_OF_ALL: Record<WakeStuck['next'], string> = {
  sooner: `I try again less and less often, once a day in the end${OR_SOONER}`,
  daily: 'I try again less and less often, once a day in the end.',
  never: `I try again once a day at most, and in the end not by myself: ${NO_ROOM}`,
}

/** What the Chat says, once, when the wakes of the Assistant break one after another; `text`: of the item, null when it is gone. */
export function stuckText({ itemId, next }: WakeStuck, text: string | null): string {
  if (itemId === null) return `I broke off several times in a row before I could tell you what waits. It is still in your list. ${NEXT_OF_ALL[next]}`
  // Whole, for Masking acts on it later, and in a code span: the words are other people's, and this message is Markdown.
  const fence = '`'.repeat(Math.max(0, ...[...(text ?? '').matchAll(/`+/g)].map(([run]) => run.length)) + 1)
  return `I broke off each time I tried to tell you of ${text === null ? 'one item' : `${fence} ${text} ${fence}`}. It is still in your list. ${NEXT_OF_ITEM[next]}`
}
