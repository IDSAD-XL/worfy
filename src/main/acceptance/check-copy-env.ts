// The environment of a Check copy (worfy-guided-acceptance ticket 06), written from nothing: the names below and no other. Nothing
// is taken from the worfy that starts it but what the system needs to run a program, so no token, no CLAUDE_*, no ANTHROPIC_*
// and no proxy of the person reaches the copy, also under a name nobody has thought of.
//
// Its home folder is a folder of the copy too: git, a Terminal's shell and Chromium look there and find nothing of the
// person. The folder for temporary files stays the system's: the path of a socket may have 104 bytes on macOS, and the
// folder of the copy is longer. What Chromium leaves there after a kill, the system removes.
import { posix, win32 } from 'node:path'
import { getVar } from '../agent/env'
import { CHECK_COPY_VAR } from '../check-copy-mode'
import type { CopyFolder } from './check-copy-folder'

type Env = Readonly<Record<string, string | undefined>>

export interface CopyEnvInput {
  platform: NodeJS.Platform
  /** The environment of the worfy that starts the copy. */
  parent: Env
  user: string
  tmp: string
  folder: CopyFolder
  /** The folder of the git that worfy runs; null when none was found: the copy then has the one of the system's folders. */
  gitDir: string | null
  packaged: boolean
  /** The stand-in script for every Session of the copy. */
  script: string
}

/** What a program on Windows needs of the system, taken as the system gives it. */
const WINDOWS_SYSTEM = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'PUBLIC'] as const

function windowsSystem({ parent, user, tmp, folder: { home }, gitDir }: CopyEnvInput): Record<string, string> {
  const taken = Object.fromEntries(
    WINDOWS_SYSTEM.flatMap((name) => {
      const value = getVar(parent, name)
      return value === undefined || value === '' ? [] : [[name, value]]
    }),
  )
  const root = taken['SystemRoot'] ?? 'C:\\Windows'
  const drive = win32.parse(home).root.replace(/\\$/u, '')
  const path = [gitDir, win32.join(root, 'System32'), root, win32.join(root, 'System32', 'Wbem'), win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0')]
  return {
    ...taken,
    SystemRoot: root,
    USERNAME: user,
    TEMP: tmp,
    TMP: tmp,
    USERPROFILE: home,
    HOMEDRIVE: drive,
    HOMEPATH: home.slice(drive.length),
    APPDATA: win32.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: win32.join(home, 'AppData', 'Local'),
    Path: path.filter((each) => each !== null).join(';'),
  }
}

function posixSystem({ parent, user, tmp, folder: { home }, gitDir }: CopyEnvInput): Record<string, string> {
  const shell = parent['SHELL']
  return {
    HOME: home,
    USER: user,
    LOGNAME: user,
    TMPDIR: tmp,
    LANG: 'en_US.UTF-8',
    // The program alone: the files it reads at its start are looked for in the home folder of the copy.
    SHELL: shell !== undefined && posix.isAbsolute(shell) ? shell : '/bin/sh',
    PATH: [...new Set([gitDir, '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].filter((each) => each !== null).join(':'),
  }
}

/** The page of a dev run comes from its own server on this computer; a packaged worfy has none. */
function devPage({ packaged, parent }: CopyEnvInput): Record<string, string> {
  const url = parent['ELECTRON_RENDERER_URL']
  return !packaged && url !== undefined && /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+\/?$/u.test(url) ? { ELECTRON_RENDERER_URL: url } : {}
}

/** Two switches of the e2e tests (src/main/quiet-windows.ts), which say how a window comes up and nothing of any data. */
const quiet = (parent: Env): Record<string, string> => Object.fromEntries(['WORFY_QUIET_WINDOWS', 'WORFY_KEEP_PAINTING'].flatMap((name) => (parent[name] === '1' ? [[name, '1']] : [])))

export function checkCopyEnv(input: CopyEnvInput): Record<string, string> {
  const { folder } = input
  return {
    ...(input.platform === 'win32' ? windowsSystem(input) : posixSystem(input)),
    [CHECK_COPY_VAR]: '1',
    WORFY_DATA_DIR: folder.data,
    WORFY_CLAUDE_HOME: folder.claude,
    CODEX_HOME: folder.codex,
    WORFY_AGENT: 'fake',
    WORFY_AGENT_SCRIPTS: folder.agent,
    WORFY_AGENT_SCRIPT: input.script,
    WORFY_CODEX: 'absent',
    WORFY_CLAUDE: folder.absent('claude'),
    WORFY_GH: folder.absent('gh'),
    WORFY_TAILSCALE: folder.absent('tailscale'),
    // The link does not start (check-copy-mode.ts); were it started by hand in the Settings, it would stay on this computer.
    WORFY_LINK_HOST: '127.0.0.1',
    WORFY_LINK_BONJOUR: '0',
    WORFY_FIRST_RUN_AUTO: '0',
    WORFY_GETTING_STARTED_AUTO: '0',
    WORFY_ASSISTANT_OFFER_AUTO: '0',
    WORFY_OPEN_ON: 'canvas',
    // A start that fails says why on stderr, which the first worfy reads; a box would wait for a person.
    WORFY_STARTUP_DIALOG: 'off',
    ...devPage(input),
    ...quiet(input.parent),
  }
}
