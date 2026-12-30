// The texts of the Asks as a Linked machine gets them (worfy-polish ticket 272): what is not worfy's own in them — the
// command of a permission request, a question, an error, a Ticket's words, the name of a Session — masked as the live
// events of a Session are (src/main/agent/client-events.ts), by the table of the Session the Ask leads to, or by the
// detectors of the Project for an Ask of a Run, a Ticket or a Schedule. A text that cannot be masked is replaced by
// NOT_SHOWN; the Ask itself goes.
import { ASK_TEXT_MAX, ASK_TITLE_MAX } from '../../shared/asks/asks'
import { textForLinked, type MaskedSessions } from '../agent/client-events'
import { cutMasked } from '../agent/session/masking'
import { withoutCutWord } from '../layout/linked'
import type { WordsOf } from './hub'

/** `text` cut to `max` characters, never inside a placeholder. */
const cut = (text: string, max: number): string => (text.length <= max ? text : `${cutMasked(text, max - 1)}…`)

/**
 * How the hub makes the texts for a Linked machine, by what the Sessions of `sessions` are masked with now. A title a list
 * has cut goes without its last word, as in the Layout (worfy-mobile ticket 02); any other text ends as its author wrote it.
 */
export function linkedWords(sessions: () => MaskedSessions): WordsOf {
  return (project) => (target, words, title) => {
    const owner = { id: target.kind === 'session' ? target.sessionId : null, cwd: project.path }
    const text = textForLinked(sessions(), owner, (mask) => words(title === true ? (whole) => mask(withoutCutWord(whole)) : (whole) => mask(whole)))
    return cut(text, title === true ? ASK_TITLE_MAX : ASK_TEXT_MAX)
  }
}
