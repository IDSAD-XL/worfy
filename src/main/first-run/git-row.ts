// The rows `git` and `git identity` of Health kept current between full runs (worfy-polish ticket 593), so that the one
// message about the license of Xcode comes when git stops and goes by itself once the person accepted it:
//
// - when a reader of worfy meets the refusal, and when git answers again (onXcodeLicense of src/main/git/xcode-license.ts);
// - on each focus of a worfy window while the row says it: the command was run in a terminal outside worfy. Any other
//   row that is not `ok` waits its 5 minutes, as every row does (HealthReports.focus).
//
// Each asks git for its version and the author, nothing else. No Electron here: src/main/ipc/first-run.ts wires it to the app.
import { saysXcodeLicense } from '../../shared/health/xcode-license'
import type { Check } from '../../shared/ipc/first-run'
import type { HealthReports } from './health-reports'

export type GitRowId = 'git' | 'git-identity'
const ROWS: readonly GitRowId[] = ['git', 'git-identity']

/** Registers the re-checks of the two rows and follows the license; answers what the focus of a window calls. */
export function followGitRows(health: Pick<HealthReports, 'registerRecheck' | 'recheckNow' | 'current'>, check: (id: GitRowId) => Promise<Check>, onLicense: (listener: () => void) => () => void): { focus: () => void } {
  for (const id of ROWS) health.registerRecheck(id, () => check(id))
  const again = (): void => {
    for (const id of ROWS) void health.recheckNow(id, undefined)
  }
  onLicense(again)
  return {
    focus: () => {
      if (health.current()?.checks.some(saysXcodeLicense) === true) again()
    },
  }
}
