// The texts of the Asks as a Linked machine gets them (worfy-polish ticket 272): what is not worfy's own in them — the
// command of a permission request, a question, an error, a Ticket's words, the name of a Session — masked as the live
// events of a Session are (src/main/agent/client-events.ts), by the table of the Session the Ask leads to, or by the
// detectors of the Project for an Ask of a Run, a Ticket or a Schedule. A text that cannot be masked is replaced by
// NOT_SHOWN; the Ask itself goes.
import { ASK_TEXT_MAX } from '../../shared/asks/asks'
import { textForLinked, type MaskedSessions } from '../agent/client-events'
import { cutMasked } from '../agent/session/masking'
import { withoutCutWord } from '../layout/linked'
import type { WordsOf } from './hub'

/** `text` cut to what an Ask holds, never inside a placeholder. */
const cut = (text: string): string => (text.length <= ASK_TEXT_MAX ? text : `${cutMasked(text, ASK_TEXT_MAX - 1)}…`)

/**
 * How the hub makes the texts for a Linked machine, by what the Sessions of `sessions` are masked with now. The name of a
 * Session goes without its cut last word, as in the Layout (worfy-mobile ticket 02).
 */
export function linkedWords(sessions: () => MaskedSessions): WordsOf {
  return (project) => (target, words) =>
    cut(textForLinked(sessions(), { id: target.kind === 'session' ? target.sessionId : null, cwd: project.path }, (mask) => words((text) => mask(withoutCutWord(text)))))
}
