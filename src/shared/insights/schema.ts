// What worfy may tell its developer (worfy-insights ticket 02; ADR-0130): the one schema of the client and of the server
// (insights-server/, ticket 04), so nothing leaves a computer that is not named here. Every object is strict: an unknown
// field is a refusal, not a field that is dropped. No DOM, no Node API: main and a Cloudflare Worker run the same file.
//
// The texts in a Report are cleaned before they get here (src/main/insights/clean.ts). The schema is the last gate: it
// knows the form and the size of a field, not whether a word in it is a name.
import { z } from 'zod'

/** The largest body the server takes, in bytes of UTF-8. */
export const REPORT_BYTES_MAX = 65_536

export const ERRORS_MAX = 50
export const FUNCTIONS_MAX = 5
export const EXAMPLES_MAX = 3
export const CONTEXT_LINES_MAX = 40
/** The most characters of one text: a template, an example, a line of the log. */
export const TEXT_MAX = 300
export const LABEL_MAX = 80
export const FUNCTION_MAX = 120

/** The Features whose use is counted (ticket 03): what a person did, not what a screen showed. */
export const FEATURE_IDS = [
  'session',
  'autopilot',
  'schedules',
  'assistant',
  'terminal',
  'terminal-ai',
  'browser',
  'pr-review',
  'pr-inbox',
  'stories',
  'epic-edit',
  'acceptance',
  'jira',
  'habits',
  'machines',
] as const
export type FeatureId = (typeof FEATURE_IDS)[number]

/** Where an error came from. An uncaught exception of main is an `exception` with the label `main-uncaught`. */
export const ERROR_KINDS = ['autopilot-stop', 'process-gone', 'exception', 'log', 'main-thread'] as const
export type ErrorKind = (typeof ERROR_KINDS)[number]

const count = z.int().nonnegative()
const line = z.string().max(TEXT_MAX)
/** The build number; null for a build without one (src/main/build-number.ts). */
const build = z.int().positive().nullable()
/** A random id, of an installation or of a Report. */
const id = z.uuid()
export const fingerprintSchema = z.string().regex(/^[0-9a-f]{16}$/, 'a fingerprint is 16 hex digits')

export const errorGroupSchema = z.strictObject({
  fingerprint: fingerprintSchema,
  /** The number of the set of rules that made the fingerprint (FINGERPRINT_RULES in ./fingerprint.ts). */
  rules: z.int().positive(),
  kind: z.enum(ERROR_KINDS),
  label: z.string().min(1).max(LABEL_MAX),
  template: line,
  functions: z.array(z.string().min(1).max(FUNCTION_MAX)).max(FUNCTIONS_MAX),
  count: z.int().positive(),
  firstBuild: build,
  lastBuild: build,
  examples: z.array(line).max(EXAMPLES_MAX),
  /** Lines of the log around the last case; only for the fingerprints the server asked for. */
  context: z.array(line).max(CONTEXT_LINES_MAX).optional(),
})
export type ErrorGroup = z.infer<typeof errorGroupSchema>

const linesOfCode = z.strictObject({ code: count, tests: count, docs: count })

/** One file for one day of one installation. */
export const reportSchema = z.strictObject({
  v: z.literal(1),
  id,
  install: id,
  /** The day by UTC. */
  day: z.iso.date(),
  app: z.strictObject({
    build,
    version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,6}(?:\+[0-9a-f]{7,40})?(?:\.dirty)?$/, 'a version is <major>.<minor>.<patch>+<commit>'),
    platform: z.enum(['darwin', 'win32', 'linux']),
    osMajor: count,
    arch: z.enum(['arm64', 'x64', 'ia32', 'arm']),
    vendors: z.array(z.enum(['claude', 'codex'])).max(2),
  }),
  errors: z.array(errorGroupSchema).max(ERRORS_MAX),
  /** Lines of the log without a label: only counted, for another program may have written them. */
  unlabelled: count,
  usage: z.partialRecord(z.enum(FEATURE_IDS), count),
  code: z.strictObject({ added: linesOfCode, deleted: linesOfCode, branches: count, tickets: count }),
})
export type Report = z.infer<typeof reportSchema>

/** A Report as it lies in `outbox/`: the id of the installation comes from the server and is added when it is sent (ticket 05). */
export const outboxReportSchema = reportSchema.omit({ install: true })
export type OutboxReport = z.infer<typeof outboxReportSchema>

/** What a model answered about one error group. */
export const diagnosisSchema = z.strictObject({
  v: z.literal(1),
  id,
  install: id,
  fingerprint: fingerprintSchema,
  build,
  model: z.string().min(1).max(80),
  outcome: z.enum(['cause', 'not-found']),
  cause: z.string().max(600),
  source: z.array(z.strictObject({ file: z.string().min(1).max(200), line: z.int().positive(), quote: line })).max(3),
  log: z.array(line).max(3),
  tokens: count,
  ms: count,
  /** The answer of the smaller model after the larger one found no cause. */
  weak: z.literal(true).optional(),
})
export type Diagnosis = z.infer<typeof diagnosisSchema>

/** A Diagnosis made on this computer as it lies in `outbox/`, without the installation, as a Report there (ticket 06). */
export const outboxDiagnosisSchema = diagnosisSchema.omit({ install: true })
export type OutboxDiagnosis = z.infer<typeof outboxDiagnosisSchema>

const answerGroupSchema = z.strictObject({
  fingerprint: fingerprintSchema,
  state: z.enum(['new', 'known', 'fixed']),
  /** The number of the first build with the fix. */
  fixedIn: z.int().positive().optional(),
  tellUsers: z.string().min(1).max(120).optional(),
  diagnose: z.boolean().optional(),
})

/** What the server answers to a Report. */
export const answerSchema = z.strictObject({
  groups: z.array(answerGroupSchema).max(ERRORS_MAX),
  diagnosis: z.enum(['local', 'server', 'off']),
  stop: z.boolean().optional(),
})
export type Answer = z.infer<typeof answerSchema>

/** What the server answers to a new installation. */
export const registerAnswerSchema = z.strictObject({ id, token: z.string().min(16).max(200) })
export type RegisterAnswer = z.infer<typeof registerAnswerSchema>

/**
 * The two answers as a worfy reads them: a field it does not know is dropped, for the server may be newer. The one object here
 * that is not strict, and it leaves no computer. A new value of `state` or `diagnosis` would still be no answer to an older build.
 */
export const answerReadSchema = z.object({ ...answerSchema.shape, groups: z.array(z.object(answerGroupSchema.shape)).max(ERRORS_MAX) })
export const registerAnswerReadSchema = z.object(registerAnswerSchema.shape)
