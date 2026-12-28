// What the person is told before anything is sent (worfy-insights ticket 05; ADR-0130, point 6). Each field of what may leave
// the computer (./schema.ts) belongs to a group, and each group has its phrase: a new field without a group and a new group
// without a phrase do not compile. A group the person was not told about yet shows the notice again
// (src/main/insights/service.ts), and nothing is counted or sent before that.
import type { Diagnosis, ErrorGroup, Report } from './schema'

export type NoticeGroup = 'errors' | 'usage' | 'code' | 'diagnosis'

/** The group of each field of `T`. */
export type GroupsOf<T> = Readonly<Record<keyof T, NoticeGroup>>

/** Whose errors they are and of which build goes with the errors. */
export const REPORT_GROUPS: GroupsOf<Report> = {
  v: 'errors',
  id: 'errors',
  install: 'errors',
  day: 'errors',
  app: 'errors',
  errors: 'errors',
  unlabelled: 'errors',
  usage: 'usage',
  code: 'code',
}

export const APP_GROUPS: GroupsOf<Report['app']> = { build: 'errors', version: 'errors', platform: 'errors', osMajor: 'errors', arch: 'errors', vendors: 'errors' }

export const ERROR_GROUPS: GroupsOf<ErrorGroup> = {
  fingerprint: 'errors',
  rules: 'errors',
  kind: 'errors',
  label: 'errors',
  template: 'errors',
  functions: 'errors',
  count: 'errors',
  firstBuild: 'errors',
  lastBuild: 'errors',
  examples: 'errors',
  context: 'errors',
}

export const DIAGNOSIS_GROUPS: GroupsOf<Diagnosis> = {
  v: 'diagnosis',
  id: 'diagnosis',
  install: 'diagnosis',
  fingerprint: 'diagnosis',
  build: 'diagnosis',
  model: 'diagnosis',
  outcome: 'diagnosis',
  cause: 'diagnosis',
  source: 'diagnosis',
  log: 'diagnosis',
  tokens: 'diagnosis',
  ms: 'diagnosis',
  weak: 'diagnosis',
}

export const NOTICE_PHRASES: Readonly<Record<NoticeGroup, string>> = {
  errors: 'errors of worfy with a few cleaned lines of its log',
  usage: 'which features you used',
  code: 'how many lines of code were merged',
  diagnosis: "If an error is new, Claude looks for its cause: on this computer, with a little of your Claude limits, or on the developer's server. worfy sends what it finds.",
}

/** The groups the person is told about, all of them. */
export const NOTICE_GROUPS = Object.keys(NOTICE_PHRASES) as readonly NoticeGroup[]

export const NOTICE_TITLE = 'worfy now reports its own errors'
export const NOTICE_TEXT: readonly string[] = [
  `Once a day worfy sends its developer: ${NOTICE_PHRASES.errors}, ${NOTICE_PHRASES.usage}, and ${NOTICE_PHRASES.code}.`,
  NOTICE_PHRASES.diagnosis,
  'Your code and chats are not part of the report. Project names, paths and secrets are removed first.',
]

/** How long the notice stands in a window in front before the person counts as told. */
export const NOTICE_SEEN_MS = 3_000
