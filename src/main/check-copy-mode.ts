// The Check copy (worfy-guided-acceptance ticket 06): a second worfy that the first one starts on made-up data, for a check the
// owner makes with their own eyes (src/main/acceptance/check-copy.ts starts it). It runs beside the real one, so what may
// not happen there is said in one place, here:
// - WORFY_CHECK_COPY is the mark. With it worfy starts only when every folder it writes to and every stand-in is named in its
//   environment (checkCopyRefusal); one that is missing stops the start. It never becomes an ordinary worfy by mistake.
// - CHECK_COPY_SERVICES is the table of what the start of worfy runs (src/main/index.ts), and which of it a Check copy leaves
//   out. A service that is not in the table does not compile, and test/contract/check-copy-services.test.ts goes red for a new
//   one started past it.
// The mark only takes away: it turns services off and adds no right, no channel and no path. Somebody who can set the
// environment of worfy gets a worfy that does not start, or one over made-up data with a strip that says so.
import { statSync } from 'node:fs'
import { userInfo } from 'node:os'
import { dirname, posix, resolve, win32 } from 'node:path'
import { isInsidePath } from './claude-home/project-dir'

type Env = Readonly<Record<string, string | undefined>>

/** The mark of a Check copy: any value but '' sets it, so a wrong one never makes an ordinary worfy. */
export const CHECK_COPY_VAR = 'WORFY_CHECK_COPY'

export const isCheckCopy = (env: Env = process.env): boolean => (env[CHECK_COPY_VAR] ?? '') !== ''

/**
 * `path`, for the stand-in agent to write or to read (src/main/agent/fake-query.ts): in a Check copy it throws for one outside
 * the folder of the copy, which holds WORFY_DATA_DIR. A script comes from the data of a recipe, and its rules
 * (readRecipeScript) let none name a path; this holds whatever it says.
 */
export function ownPath(path: string, env: Env = process.env): string {
  if (isCheckCopy(env) && !isInsidePath(path, dirname(resolve(env['WORFY_DATA_DIR'] ?? '')))) throw new Error('The agent of a Check copy touches no file outside its folder')
  return path
}

/** What a Check copy has instead of the real thing, by the variable that says so. `path`: any absolute path. */
const STAND_INS: Readonly<Record<string, { path: true } | { value: string }>> = {
  WORFY_DATA_DIR: { path: true },
  WORFY_CLAUDE_HOME: { path: true },
  CODEX_HOME: { path: true },
  WORFY_AGENT: { value: 'fake' },
  WORFY_AGENT_SCRIPTS: { path: true },
  WORFY_CODEX: { value: 'absent' },
  WORFY_GH: { path: true },
  WORFY_CLAUDE: { path: true },
}

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export interface RefusalSystem {
  platform: NodeJS.Platform
  /** The home folder of the account, not the one HOME names: a Check copy has a HOME of its own. */
  home: string
  folderThere: (path: string) => boolean
}

const thisSystem: RefusalSystem = {
  platform: process.platform,
  // Read under the mark alone: the system may know no such account (userInfo throws then), and an ordinary worfy starts all the same.
  get home() {
    return userInfo().homedir
  },
  folderThere: isFolder,
}

/** Why a worfy with the mark may not start; null when it may, and for a worfy without the mark. */
export function checkCopyRefusal(env: Env = process.env, system: RefusalSystem = thisSystem): string | null {
  if (!isCheckCopy(env)) return null
  const refused = (why: string): string => `${CHECK_COPY_VAR} is set, and ${why}: a Check copy never runs over the real data`
  const { platform, home } = system
  const rules = platform === 'win32' ? win32 : posix
  for (const [name, wanted] of Object.entries(STAND_INS)) {
    const value = env[name] ?? ''
    if ('value' in wanted ? value !== wanted.value : !rules.isAbsolute(value)) return refused(`${name} is not ${'value' in wanted ? `"${wanted.value}"` : 'a full path'}`)
  }
  // The folders worfy and the two CLIs have on this account; both systems tell no letter case apart in their usual file systems.
  const appData = platform === 'win32' ? rules.join(home, 'AppData', 'Roaming') : rules.join(home, 'Library', 'Application Support')
  const real: Readonly<Record<string, string[]>> = {
    WORFY_DATA_DIR: [rules.join(appData, 'worfy'), rules.join(appData, 'worfy-dev')],
    WORFY_CLAUDE_HOME: [rules.join(home, '.claude')],
    CODEX_HOME: [rules.join(home, '.codex')],
  }
  const fold = (path: string): string => rules.join(path, '.').replace(/[\\/]+$/u, '').toLowerCase()
  for (const [name, folders] of Object.entries(real)) {
    if (folders.some((folder) => fold(folder) === fold(env[name]!))) return refused(`${name} is the real folder of this account`)
  }
  if (!system.folderThere(env['WORFY_AGENT_SCRIPTS']!)) return refused('the folder of WORFY_AGENT_SCRIPTS is not there')
  return null
}

/** `off`: a Check copy does not start it. `runs`: it does, and `why` says why it may. */
export interface CheckCopyRow {
  copy: 'off' | 'runs'
  why: string
}

const off = (why: string) => ({ copy: 'off', why }) as const
const runs = (why: string) => ({ copy: 'runs', why }) as const

/** Everything src/main/index.ts starts, by the name it is started under. */
export const CHECK_COPY_SERVICES = {
  // Update and what goes with the Stable copy.
  followCopyCommands: off('stops commands an earlier worfy left at work'),
  startUpdateChecks: off('asks GitHub, and could replace the Stable copy'),
  startHarnessAfterUpdate: off('installs the Harness after an Update'),
  followUse: off('writes the days the Stable copy is used on'),
  refreshLimitsBridge: off('writes the status line bridge'),
  // Outside this computer, and other Machines.
  startLink: off('opens a port and Bonjour, and reaches Linked machines and Tailscale'),
  startInsights: off('sends the Report of errors'),
  installLimitsRefresh: off('asks Claude Code and Codex for the Limits'),
  startPrInbox: off('searches GitHub every 5 minutes'),
  // What comes to the person outside the window.
  installNotifications: off('shows system notifications'),
  installGateQueueNotifications: off('shows system notifications, and reads the queue on GitHub'),
  installPrInboxNotifications: off('shows system notifications'),
  followAppLinkPauses: off('shows system notifications'),
  startWindowsBackground: off('writes the login item of Windows, and keeps worfy running without a window'),
  installMemoryWatch: off('warns about Sessions of the whole computer'),
  // The Check copies of the worfy that starts them.
  sweepCheckCopies: off('ends the copies an earlier worfy left: a copy has none'),
  startCheckCopySide: runs('what makes a worfy a Check copy: it does nothing in any other'),
  // Work that begins by itself.
  startSchedules: off('starts Sessions on a date'),
  continueCutOffRuns: off('goes on with Autopilot Runs'),
  startAssistantHome: off('the Assistant'),
  startCheckScheduler: off('the checks of the Assistant'),
  registerSlackCheck: off('reads Slack'),
  registerJiraCheck: off('reads Jira'),
  startAttentionCore: off('the Assistant'),
  startAssistantWindow: off('the Assistant, with notifications of its own'),
  startPairServing: off('works for the other Machine of a pair'),
  startHomeMove: off('moves the Assistant to another Machine'),
  startAssistantSwitch: off('starts the Assistant'),
  // Over the folders of the copy alone, and needed for the window to look as it does.
  openAppLog: runs('a log in the data folder of the copy'),
  startAppWatchdog: runs('a log in the data folder of the copy'),
  installQuitGrace: runs('only follows Sessions; a Check copy leaves past it'),
  registerAppSchemes: runs('schemes inside this process'),
  installProcessGone: runs('listens to the processes of the copy'),
  installAppMenu: runs('the menu of the copy'),
  installDevDockIcon: runs('the Dock icon of a dev run'),
  registerIpc: runs('what the window of the copy calls'),
  installWebPolicy: runs('only refuses'),
  installCardRuntime: runs('Cards from the data folder of the copy'),
  installImageProtocol: runs('images from the folders of the copy'),
  followShutdown: runs('suspends the Sessions of the copy'),
  startOrchestrators: runs('Sessions on the stand-in agent'),
  installAutoArchive: runs('the Canvas of the made-up Project'),
  clearLinkedPrototypes: runs('in the data folder of the copy'),
  pruneSessionStates: runs('in the data folder of the copy'),
  startGettingStarted: runs('in the data folder of the copy; WORFY_GETTING_STARTED_AUTO=0 keeps it closed'),
  readOnlyForEarlierLinks: runs('in the data folder of the copy'),
  appAcceptance: runs('reads the Tickets of the made-up Project'),
  createMainWindow: runs('the window of the check'),
} satisfies Record<string, CheckCopyRow>

type Services = typeof CHECK_COPY_SERVICES
export type OffService = { [Name in keyof Services]: Services[Name]['copy'] extends 'off' ? Name : never }[keyof Services]

/** Starts a service that a Check copy has off: in one, nothing is called and the answer is undefined. */
export function unlessCheckCopy<T>(name: OffService, start: () => T, env: Env = process.env): T | undefined {
  // Read from the table, not taken from the type: a row changed at run time by a test counts too.
  return isCheckCopy(env) && CHECK_COPY_SERVICES[name].copy === 'off' ? undefined : start()
}
