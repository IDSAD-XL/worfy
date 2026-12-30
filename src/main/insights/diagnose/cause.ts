// The words of a model about a cause, as they may leave this computer (worfy-insights ticket 06): cleaned as it answers (./run.ts)
// and once more before they are sent (../send.ts).
import type { Cleaner } from '../clean'

const CAUSE_MAX = 600

const QUOTATION_MARKS = /[`"\u201c\u201d\u00ab\u00bb]|(?<![\p{L}\p{N}])['\u2018\u2019]|['\u2018\u2019](?![\p{L}\p{N}])/gu
/** The path of a file of worfy; the quotes name it whole. */
const OWN_FILE = /(?<![\w./\\-])(?:src|harness|docs\/features)\/(?:[\w.-]+\/)*([\w-]+\.\w+)/g

/** Stands for a slash between words while the text is cleaned. */
const NO_PATH = '\u2215'
const WORD = String.raw`(?:[A-Za-z\d]+(?:[-_][A-Za-z\d]+)*(?:\(\))?|<[a-z]+>)`
/** Words with a slash between them: `try/catch`, `I/O`, `EPERM/EBUSY`, `client-side/server-side`, `start()/stop()`. What has a beginning or an end of a path is none. */
const WORDS = new RegExp(String.raw`(?<![\w./\\~:@%<-])${WORD}(?:/${WORD})+(?![\w/\\<-]|\.\w)`, 'g')

/**
 * `cause` without quotation marks, which hide all between them, and with the names of files alone. In a line of the log a slash
 * makes a path, and a path goes on to the end of the text; a sentence would end at its first `try/catch`. So a slash between
 * words that `cleaner` lets stand is none here. A word it hides is of a name, and is hidden with all behind it.
 */
export function causeCleaned(cause: string, cleaner: Cleaner): string {
  // One that is as long as it may be was cut.
  const text = (cause.length === CAUSE_MAX ? cleaner.withoutCutName(cause) : cause).replaceAll(NO_PATH, '/').replace(QUOTATION_MARKS, '').replace(OWN_FILE, '$1').replace(/\s+/g, ' ').trim()
  const words = text.replace(WORDS, (found) => {
    const apart = found.replaceAll('/', ' ')
    return cleaner.clean(apart).text === apart ? found.replaceAll('/', NO_PATH) : found
  })
  return cleaner.clean(words).text.replaceAll(NO_PATH, '/').slice(0, CAUSE_MAX)
}
