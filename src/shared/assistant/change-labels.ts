// The names the window gives its settings, by the field of `appSettings.set` and `projects.settings.set`, for a card that
// shows a change of one «before → after» (worfy-polish ticket 557). A field that is not here is named by the words of its
// path. test/unit/assistant-change-labels.test.ts holds each name to the window's own source.
export const SETTING_LABELS: Readonly<Record<string, string>> = {
  // Settings → General, Canvas, Browser, Sessions, Autopilot, Schedules, Pull requests
  interfaceScale: 'Interface scale',
  memoryIndicator: 'Memory in the version popover',
  autoUpdate: 'Update automatically',
  installAtWaveBoundary: 'Install updates at a Wave boundary',
  openOn: 'Open worfy on',
  epicsOlderAfter: 'Fold Epics without work after',
  backgroundWhileScheduled: 'Keep worfy running in the background while schedules are active',
  startAtSignIn: 'Start worfy when I sign in',
  'sessionArchive.after': 'Archive finished sessions after',
  'sessionArchive.ticketDone': '…and when their Ticket is done',
  'browserSleep.maxLive': 'Live browsers at once',
  'browserSleep.offscreenSeconds': 'Sleep when off screen after',
  'browserSleep.idleMinutes': 'Sleep when unused after',
  'browserSleep.zoom': 'Readable from zoom',
  'scheduleLimits.fiveHour': '5-hour window threshold',
  'scheduleLimits.week': 'Weekly threshold',
  'productSession.liveSummary': 'Live summary while the advisor works',
  prInboxNotify: 'Notify about new review requests and replies',
  prInboxDigest: 'Morning digest',
  insights: 'Send daily reports',
  // Project settings
  'masking.level': 'Masking level',
  prInbox: 'Read pull requests from GitHub',
}

/** The Masking levels as Project settings names them. */
const MASKING_LEVELS: Readonly<Record<string, string>> = { off: 'Off', secrets: 'Secrets', secretsContacts: 'Secrets + contacts', allPersonal: 'All personal' }

/** The name of a field by its path: the window's, else its words. */
export function settingLabel(path: readonly string[]): string {
  const key = path.join('.')
  return SETTING_LABELS[key] ?? pathWords(path)
}

/** A path in words: `browserSleep.maxLive` is «Browser sleep: max live». */
export const pathWords = (path: readonly string[]): string => path.map((part, index) => partWords(part, index === 0)).join(': ')

function partWords(part: string, first: boolean): string {
  const words = part.replace(/([a-z\d])([A-Z])/gu, '$1 $2').replace(/[-_]+/gu, ' ').toLowerCase()
  return first ? words.charAt(0).toUpperCase() + words.slice(1) : words
}

/** A value in words. */
export function valueWords(value: unknown, path: readonly string[] = []): string {
  if (value === undefined || value === null || value === '') return 'none'
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (typeof value === 'string') return path.join('.') === 'masking.level' ? (MASKING_LEVELS[value] ?? value) : value
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return 'none'
    return value.every((each) => typeof each !== 'object' || each === null) ? value.map((each) => valueWords(each)).join(', ') : JSON.stringify(value)
  }
  return JSON.stringify(value)
}
