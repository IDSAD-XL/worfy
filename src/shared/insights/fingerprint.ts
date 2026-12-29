// The fingerprint of an error (worfy-insights ticket 02): the same error on two computers gets the same 16 hex digits, so
// the server can count it without knowing whose computer it was. The first rule that fits is taken:
//
//   an Autopilot stop, a process that ended   the kind and the code of the reason, the type of the process
//   an exception with a stack                 the label, the type of the error and the first functions of worfy
//   a labelled line of the log                the label and worfy's own words in its text: what differs from case to case
//                                             (numbers, paths, ids, quoted text, names) is left out
//   blocks of the main thread                 the label of the task, from BLOCKS_A_DAY of them or one of LONG_BLOCK_MS
//
// The texts come here already cleaned (src/main/insights/clean.ts): the names, paths and values of a person are tags like
// <project>. No DOM, no Node API; the hash comes in, for SHA-256 of the Web Crypto API answers
// only later and that of Node is not here.
import type { AutopilotStopReason } from '../autopilot/cycle'
import { FUNCTION_MAX, FUNCTIONS_MAX, TEXT_MAX, type ErrorGroup, type ErrorKind } from './schema'

/**
 * The number of this set of rules: a change of any of them that changes a fingerprint raises it. Not raised when the names
 * of connectors became their kinds (worfy-polish ticket 586): no Report had been sent yet, so no server knew a fingerprint.
 */
export const FINGERPRINT_RULES = 1

/** SHA-256 of a text, in hex. */
export type Hash = (text: string) => string

/** What an error group says of itself, and what its fingerprint is made of. */
export interface ErrorIdentity extends Pick<ErrorGroup, 'label' | 'template' | 'functions'> {
  kind: ErrorKind
  key: readonly string[]
}

export const fingerprintOf = ({ kind, key }: Pick<ErrorIdentity, 'kind' | 'key'>, hash: Hash): string => hash(JSON.stringify([FINGERPRINT_RULES, kind, ...key])).slice(0, 16)

// ---- Autopilot and processes ----

/**
 * Which ends of a run are an error of worfy. The others are the plan come to its end, a person, or something outside worfy
 * (the Limits, a quota, a quit). A new reason does not pass the typecheck until it is decided here.
 */
export const STOP_IS_ERROR: Readonly<Record<AutopilotStopReason, boolean>> = {
  'no-ready-wave': false,
  'tickets-done': false,
  'blocked-tickets': false,
  'waits-owner': false,
  'window-too-short': false,
  'user-stop': false,
  'user-force-stop': false,
  'app-quit': false,
  'start-cancelled': false,
  discarded: false,
  'limits-timeout': false,
  'vendor-quota': false,
  interrupted: false,
  'session-closed': false,
  'no-progress': true,
  'wave-unfinished': true,
  'session-error': true,
  'turn-error': true,
  'send-failed': true,
  'workflow-error': true,
  'background-stalled': true,
  'start-refused': true,
  'main-red': true,
  'turn-hung': true,
}

/** Whether `reason` of a journal line is an error; a word of another worfy that this one does not know is none. */
export const isErrorStop = (reason: string): reason is AutopilotStopReason => Object.hasOwn(STOP_IS_ERROR, reason) && STOP_IS_ERROR[reason as AutopilotStopReason]

export const autopilotStop = (reason: AutopilotStopReason): ErrorIdentity => ({
  kind: 'autopilot-stop',
  label: 'autopilot',
  template: `stopped: ${reason}`,
  functions: [],
  key: [reason],
})

/** A process of worfy that ended by itself; null for one that ended as it should. */
export const processGone = (process: string, reason: string): ErrorIdentity | null =>
  reason === 'clean-exit' ? null : { kind: 'process-gone', label: 'process-gone', template: `${process}: ${reason}`.slice(0, TEXT_MAX), functions: [], key: [reason, process] }

// ---- the main thread ----

/** So many blocks of one task in a day are an error, and one that held the thread longer than LONG_BLOCK_MS. */
export const BLOCKS_A_DAY = 10
export const LONG_BLOCK_MS = 2_000

/** The blocks of one task in a day, by their lengths; null while they are few and short. */
export const mainThreadBlocks = (label: string, lengths: readonly number[]): ErrorIdentity | null =>
  lengths.length < BLOCKS_A_DAY && !lengths.some((length) => length > LONG_BLOCK_MS)
    ? null
    : { kind: 'main-thread', label, template: 'held the main thread', functions: [], key: [label] }

// ---- the lines of the log ----

/** `at fn (out/main/index.js:12:3)`: a frame in the code of worfy, whose folder the cleaning has taken off. */
const FRAME = /^\s{0,16}at (?:async )?(?:new )?([^\s()]{1,200})(?: \[as [^\]\n]{1,200}\])? \((?:out|src)\/[^()\n]{1,400}\)$/
/** The name of a function: words of code with dots between, `Object.<anonymous>`. */
const FUNCTION = /^(?:[\w$#]|<[a-z]+>)+(?:\.(?:[\w$#]|<[a-z]+>)+)*$/
/** What the bundler puts behind a name two files have, `git$2`: another build gives another number. */
const SUFFIX_OF_BUILD = /\$\d+(?=\.|$)/g
/** An `at …` line of a stack, of worfy or not. */
const ANY_FRAME = /^\s{0,16}at \S/
const ERROR_TYPE = /(?:^|[\s([])([A-Z][A-Za-z0-9_$]{0,60}(?:Error|Exception))(?=[:\s[]|$)/

/** The first functions of worfy in a stack, the innermost first. */
export function worfyFunctions(text: string): string[] {
  const functions: string[] = []
  for (const line of text.split('\n')) {
    const name = FRAME.exec(line)?.[1]
    if (name !== undefined && FUNCTION.test(name)) functions.push(name.replace(SUFFIX_OF_BUILD, '').slice(0, FUNCTION_MAX))
    if (functions.length === FUNCTIONS_MAX) break
  }
  return functions
}

/** A cleaned text with what differs from case to case replaced by its kind; the first line only. */
export const templateOf = (text: string): string =>
  (text.split('\n', 1)[0] ?? '')
    .replace(/\d{4}-\d\d-\d\dT[\dA-Za-z:.-]*/g, '<time>')
    .replace(/\d+(?:[.,:]\d+)*/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TEXT_MAX)

/**
 * The words of the first line of a cleaned text that are worfy's own, with one `*` for whatever stands between them. What
 * a value is, how many there are and how they are written differs from computer to computer, so none of that is left.
 */
export function keyWords(text: string): string {
  const words = (text.split('\n', 1)[0] ?? '').split(/\s+/).map((word) => (/<[a-z]+>|\d/.test(word) ? '*' : word.replace(/^[^\p{L}*]+|[^\p{L}*]+$/gu, '').toLowerCase()))
  return words
    .filter((word) => word !== '')
    .join(' ')
    .replace(/\*(?: (?:and |or )?\*)+/g, '*')
}

/**
 * The error of one record of the log, by its label and what it says behind that: an exception when its stack names a function
 * of worfy, else a line. `text` is what the Report shows; `key`, the same text for the fingerprint (clean.ts says how they differ).
 */
export function logError(label: string, text: string, key = text): ErrorIdentity {
  const template = templateOf(text)
  const functions = worfyFunctions(key)
  if (functions.length === 0) return { kind: 'log', label, template, functions, key: [label, keyWords(key)] }
  const lines = key.split('\n')
  const head = lines.slice(0, lines.findIndex((line) => ANY_FRAME.test(line))).join('\n')
  return { kind: 'exception', label, template, functions, key: [label, ERROR_TYPE.exec(head)?.[1] ?? 'Error', ...functions] }
}
