// The one message of a window that the license of Xcode stops git (worfy-polish ticket 593): the row `git` of Health says
// so, and every screen that reads a repository is empty or shows an error of its own. The toast names the command and
// what it does - it accepts the license of Apple - and copies it; worfy runs nothing. It goes by itself once the row
// passes. Closed by the person, it stays away until git has worked again.
import type { FirstRunReport } from '../../shared/ipc/first-run'
import { saysXcodeLicense, XCODE_LICENSE_COMMAND } from '../../shared/health/xcode-license'
import { invoke, subscribe } from '../ipc'
import { openSettings } from '../settings/settings-window'
import { dismissToast, showToast } from '../toast/toasts'

export const XCODE_LICENSE_TOAST_KEY = 'xcode-license'

/** What follows the report; installXcodeLicenseToast gives it the app's "Open Health", a test its own. */
export function createXcodeLicenseToast(openHealth: () => void): (report: FirstRunReport) => void {
  let told = false
  const show = (): void => {
    showToast({
      kind: 'action',
      key: XCODE_LICENSE_TOAST_KEY,
      testId: XCODE_LICENSE_TOAST_KEY,
      text: `git is stopped until the Xcode license is accepted. Run ${XCODE_LICENSE_COMMAND} in a terminal: it accepts Apple's license.`,
      actions: [
        // A clipboard that refuses leaves the message where it was.
        { label: 'Copy command', run: () => void navigator.clipboard.writeText(XCODE_LICENSE_COMMAND).catch(show) },
        { label: 'Open Health', run: openHealth },
      ],
    })
  }
  return (report) => {
    const row = report.checks.find((check) => check.id === 'git')
    // A row that could not be checked says nothing about the license.
    if (row === undefined || row.status === 'unknown') return
    if (!saysXcodeLicense(row)) {
      told = false
      dismissToast(XCODE_LICENSE_TOAST_KEY)
    } else if (!told) {
      told = true
      show()
    }
  }
}

let installed = false

/** Follows the Health check report of this window; once per window load (main.tsx, with the other toasts of the start). */
export function installXcodeLicenseToast(): void {
  if (installed) return
  installed = true
  const follow = createXcodeLicenseToast(() => openSettings('HealthSection'))
  let heard = false
  try {
    subscribe('firstRun.reportChanged', (report) => {
      heard = true
      follow(report)
    })
  } catch (error) {
    console.error('xcode-license toast: cannot follow firstRun.reportChanged', error)
  }
  // The report main had before this window loaded; an event heard since is newer.
  void invoke('firstRun.health').then((result) => {
    if (!heard && result.ok && result.value !== null) follow(result.value)
  })
}
