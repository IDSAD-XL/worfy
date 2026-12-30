// The words of a model about a cause, as they may leave this computer (worfy-insights ticket 06): cleaned as it answers (./run.ts)
// and once more before they are sent (../send.ts).
import type { Cleaner } from '../clean'

const CAUSE_MAX = 600

const QUOTATION_MARKS = /[`"\u201c\u201d\u00ab\u00bb]|(?<![\p{L}\p{N}])['\u2018\u2019]|['\u2018\u2019](?![\p{L}\p{N}])/gu
/** The path of a file of worfy; the quotes name it whole. */
const OWN_FILE = /(?<![\w./\\-])(?:src|harness|docs\/features)\/(?:[\w.-]+\/)*([\w-]+\.\w+)/g

/** Stands for a slash between words while the text is cleaned. */
const NO_PATH = '\u2215'
/**
 * What JavaScript and Node have after the dot of a name, the usual ones. Any other name with a dot may be a host, or a folder or
 * file of the person, and is hidden; so are Date.now and the link, open, read and watch of fs, for a host may end so.
 */
const METHODS = {
  AbortSignal: 'abort|any|timeout',
  Array: 'from|isArray',
  Buffer: 'alloc|byteLength|concat|from',
  console: 'debug|error|log|warn',
  crypto: 'createHash|createHmac|randomBytes|randomUUID|timingSafeEqual',
  Date: 'parse',
  fs: 'createReadStream|createWriteStream|(?:access|appendFile|close|copyFile|cp|exists|fsync|lstat|mkdir|mkdtemp|readFile|readdir|readlink|realpath|rename|rm|rmdir|stat|symlink|truncate|unlink|utimes|write|writeFile)(?:Sync)?|watchFile',
  JSON: 'parse|stringify',
  Map: 'clear|delete|get|has|set',
  Math: 'ceil|floor|max|min|random|round',
  Object: 'assign|entries|freeze|fromEntries|keys|values',
  os: 'homedir|platform|release|tmpdir',
  path: 'basename|dirname|extname|isAbsolute|join|normalize|relative|resolve|sep',
  process: 'argv|chdir|cwd|env|exit|exitCode|kill|nextTick|once|pid|platform',
  Promise: 'all|allSettled|any|race|reject|resolve',
  Set: 'add|clear|delete|has',
}
const NAME_OF_CODE = String.raw`(?:Node\.js|(?:${Object.entries(METHODS)
  .map(([name, methods]) => String.raw`${name}\.(?:${methods})`)
  .join('|')})(?:\(\))?)`
const WORD = String.raw`(?:${NAME_OF_CODE}|[A-Za-z\d]+(?:[-_][A-Za-z\d]+)*(?:\(\))?|<[a-z]+>)`
/** The name of a file of code, without a folder. No other dot in it, and no `.sh`: hosts end so. */
const CODE_FILE = String.raw`[A-Za-z\d]+(?:[-_][A-Za-z\d]+)*\.(?:[cm]?[jt]sx?|css)`
/**
 * Words with a slash between them: `try/catch`, `I/O`, `EPERM/EBUSY`, `client-side/server-side`, `start()/stop()`,
 * `Promise.all/race`; and files of code, `cycle.ts/send.ts`, for no folder has such a name. What has a beginning or an end of a
 * path is none.
 */
const WORDS = new RegExp(String.raw`(?<![\w./\\~:@%<-])(?:${WORD}(?:/${WORD})+|${CODE_FILE}(?:/${CODE_FILE})+)(?![\w/\\<-]|\.\w)`, 'g')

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
