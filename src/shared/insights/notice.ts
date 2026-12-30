// What the person is told before anything is sent (worfy-insights ticket 05; ADR-0130, point 6). Each field of a Report
// (./schema.ts) belongs to a group, and each group has its phrase: a new field of the three objects below without a group, and
// a new group without a phrase, do not compile. A group the person was not told about yet shows the notice again
// (src/main/insights/service.ts), and nothing is counted or sent before that.
//
// What the tables do not see: a new field inside `code`, a new Feature in `usage`, a new Vendor in `app`. Who adds one reads the
// phrase of its group, and gives it a group of its own when the phrase does not say it.
//
// The answer of a model about an error (`diagnosisSchema`) is sent by nothing yet and is no group: ticket 06 sends it, and adds
// the table of its fields and its phrase here, which shows the notice once more.
import type { ErrorGroup, Report } from './schema'

export type NoticeGroup = 'errors' | 'usage' | 'code' | 'about'

/** The group of each field of `T`. */
export type GroupsOf<T> = Readonly<Record<keyof T, NoticeGroup>>

export const REPORT_GROUPS: GroupsOf<Report> = {
  v: 'about',
  id: 'about',
  install: 'about',
  day: 'about',
  app: 'about',
  errors: 'errors',
  unlabelled: 'errors',
  usage: 'usage',
  code: 'code',
}

/** Which of Claude Code and Codex are here is told as the system is. */
export const APP_GROUPS: GroupsOf<Report['app']> = { build: 'about', version: 'about', platform: 'about', osMajor: 'about', arch: 'about', vendors: 'about' }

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

export const NOTICE_PHRASES: Readonly<Record<NoticeGroup, string>> = {
  errors: 'errors of worfy with a few cleaned lines of its log',
  usage: 'which features you used and how often',
  code: 'how many lines of code, branches and tickets were merged',
  about: 'the build of worfy, your system, and a random ID of this installation',
}

/** The groups the person is told about, all of them. */
export const NOTICE_GROUPS = Object.keys(NOTICE_PHRASES) as readonly NoticeGroup[]

/** The row in Settings says it too (src/renderer/insights/report-rows.ts). */
export const NOTICE_CAUSES = 'To find the cause of an error, the cleaned lines about it may also go to Anthropic, the maker of Claude.'

export const NOTICE_TITLE = 'worfy now reports its own errors'
export const NOTICE_TEXT: readonly string[] = [
  `Once a day worfy sends its developer: ${NOTICE_PHRASES.errors}, ${NOTICE_PHRASES.usage}, and ${NOTICE_PHRASES.code}.`,
  `With them go ${NOTICE_PHRASES.about}.`,
  'Your code and chats are not part of the report. Project names, paths and secrets are removed first.',
  NOTICE_CAUSES,
]

/** How long the notice stands in a window in front before the person counts as told. */
export const NOTICE_SEEN_MS = 3_000
