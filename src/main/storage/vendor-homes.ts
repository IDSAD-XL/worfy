// The folders of Claude Code and Codex on this Machine (worfy-polish ticket 234, ADR-0124): the one place every reader of
// transcripts, live processes and Session history asks which folders to read.
//
// A Session worfy starts gets the environment of the user's login shell (src/main/agent/env.ts, agentEnv), and Claude
// Code keeps its transcripts and `sessions/<pid>.json` in CLAUDE_CONFIG_DIR of that environment when it is set, Codex its
// rollouts in CODEX_HOME. worfy's own process has neither (an app started from Finder gets launchd's environment), so a
// reader that built `~/.claude` itself missed every Session of a second account kept through the shell. The list is
// `~/.claude` and that folder; for Codex `~/.codex` and CODEX_HOME. Each folder is spelled as the environment gave it:
// the sign-in Claude Code keeps in the Keychain is named after that spelling. A folder the environment names that is
// `~/.claude` (or `~/.codex`) itself, with another spelling, is listed once.
//
// A test or e2e run sets WORFY_CLAUDE_HOME: then the list is that folder alone for Claude Code, and CODEX_HOME of
// worfy's own process (else `~/.codex`) for Codex, as before this module; the login shell is not asked, so a
// configuration folder named in the developer's shell never reaches a test.
//
// The folder of each Vendor account of the Machine (worfy-accounts ticket 02; the store of ticket 03,
// src/main/vendors/accounts-store.ts) follows the folders of the environment, spelled as the account keeps it, and the
// list tells with each folder whose account it is: a Session found there carries that account's id, by which the
// interface shows its label. The folders of the first account — `~/.claude` and the one the environment names — carry
// none. A test run's list stays WORFY_CLAUDE_HOME alone, without the accounts.
//
// Codex itself runs in CODEX_HOME of the same environment (worfy-polish ticket 586): codexEnv is what worfy starts each Codex
// process of the first account with, and what codexHomeOf (src/main/vendors/codex/account.ts) is asked for its folder with. So
// the sign-in of `codex login` in a Terminal of worfy, the Sessions, the limits and the Harness are of one folder, and of
// the same one until worfy starts again.
//
// Read only (ADR-0005): nothing here makes, writes or removes a folder, and the list of accounts is only read.
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, sep, win32 } from 'node:path'
import type { VendorAccount } from '../../shared/vendors/account'
import type { VendorId } from '../../shared/vendors/vendor'
import { agentEnv, getVar } from '../agent/env'
import { vendorAccountStore } from '../vendors/accounts-store'

type Env = Readonly<Record<string, string | undefined>>

/** What the list reads of a Vendor account: whose it is and its folder (null for the first account of a Vendor). */
export type AccountFolder = Pick<VendorAccount, 'id' | 'vendor' | 'folder'>

/** A folder of the list and the Vendor account it belongs to: null for the first account's folders. */
export interface VendorHome {
  folder: string
  account: string | null
}

export interface HomesInput {
  /** The environment the Sessions get (agentEnv): CLAUDE_CONFIG_DIR and CODEX_HOME are read from it. */
  agent: Env
  /** worfy's own environment: only WORFY_CLAUDE_HOME, and CODEX_HOME in a test run, are read from it. */
  env?: Env
  /** The user's home folder; os.homedir() by default. */
  home?: string
  /** Picks the path rules, so the Windows form is computed on any host; process.platform by default. */
  platform?: NodeJS.Platform
  /** The Vendor accounts of the Machine (VendorAccountStore.list); none by default. */
  accounts?: readonly AccountFolder[]
}

const rulesOf = (platform: NodeJS.Platform): typeof posix => (platform === 'win32' ? win32 : posix)

/** A variable of the agent environment: under any letter case on Windows, as Windows names them (env.ts, getVar). */
const variable = (agent: Env, name: string, platform: NodeJS.Platform): string | undefined => (platform === 'win32' ? getVar(agent, name) : agent[name])

/**
 * The folder a path names, as compared: resolved, without a trailing separator; through its links when it exists and the
 * rules are this system's; without letter case on Windows and macOS, whose file systems have none by default.
 */
function folderKey(folder: string, platform: NodeJS.Platform): string {
  let resolved = rulesOf(platform).resolve(folder)
  if (platform === process.platform) {
    try {
      resolved = realpathSync.native(resolved)
    } catch {
      // No such folder yet: compared by its path.
    }
  }
  return platform === 'win32' || platform === 'darwin' ? resolved.toLowerCase() : resolved
}

/**
 * `base` and `extra` (when set) of the first account, then the folder of each account of `vendor`, each folder once
 * (folderKey). A folder an account has that is listed already keeps the spelling it was listed with and takes the
 * account's id: the store names it as that account's on purpose.
 */
function homesWith(base: string, extra: string | undefined, vendor: VendorId, input: HomesInput, platform: NodeJS.Platform): VendorHome[] {
  const homes: VendorHome[] = []
  const add = (folder: string, account: string | null): void => {
    const key = folderKey(folder, platform)
    const listed = homes.find((home) => folderKey(home.folder, platform) === key)
    if (listed === undefined) homes.push({ folder, account })
    else if (account !== null) listed.account = account
  }
  add(base, null)
  if (extra !== undefined && extra !== '') add(extra, null)
  for (const account of input.accounts ?? []) if (account.vendor === vendor && account.folder !== null) add(account.folder, account.id)
  return homes
}

/**
 * The folders of Claude Code on the Machine for `input`, each with its account: `<home>/.claude`, CLAUDE_CONFIG_DIR of
 * the agent environment, then the folder of each Claude Code account.
 */
export function claudeHomeFoldersOf(input: HomesInput): VendorHome[] {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const path = rulesOf(platform)
  if (env.WORFY_CLAUDE_HOME) return [{ folder: path.resolve(env.WORFY_CLAUDE_HOME), account: null }]
  return homesWith(path.join(input.home ?? homedir(), '.claude'), variable(input.agent, 'CLAUDE_CONFIG_DIR', platform), 'claude', input, platform)
}

/**
 * The folder a CODEX_HOME names: `~` at its start, which quotes in a shell file leave as it is, is the home folder. None for a
 * relative path: each process would read it from its own folder.
 */
function codexFolderOf(value: string | undefined, platform: NodeJS.Platform, home = homedir()): string | undefined {
  if (value === undefined || value === '') return undefined
  const path = rulesOf(platform)
  const named = /^~(?=$|[\\/])/.test(value) ? path.join(home, value.slice(1)) : value
  return path.isAbsolute(named) ? named : undefined
}

/** The folders of Codex on the Machine for `input`, each with its account: `<home>/.codex`, CODEX_HOME of the agent environment, then the folder of each Codex account. */
export function codexHomeFoldersOf(input: HomesInput): VendorHome[] {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const own = rulesOf(platform).join(input.home ?? homedir(), '.codex')
  if (env.WORFY_CLAUDE_HOME) return [{ folder: env.CODEX_HOME || own, account: null }]
  return homesWith(own, codexFolderOf(variable(input.agent, 'CODEX_HOME', platform), platform, input.home), 'codex', input, platform)
}

/** The folders of Claude Code on the Machine for `input` (claudeHomeFoldersOf, without the accounts). */
export const claudeHomesOf = (input: HomesInput): string[] => claudeHomeFoldersOf(input).map((home) => home.folder)

/** The folders of Codex on the Machine for `input` (codexHomeFoldersOf, without the accounts). */
export const codexHomesOf = (input: HomesInput): string[] => codexHomeFoldersOf(input).map((home) => home.folder)

/** The agent environment and the Vendor accounts of the Machine, unless `env` is a test run's: then neither is read. */
async function inputOf(env: Env): Promise<HomesInput> {
  if (env.WORFY_CLAUDE_HOME) return { agent: {}, env }
  return { agent: (await agentEnv()).env, env, accounts: vendorAccountStore().list() }
}

/** The folders of Claude Code on this Machine, each with its account (claudeHomeFoldersOf). */
export async function claudeHomeFolders(env: Env = process.env): Promise<VendorHome[]> {
  return claudeHomeFoldersOf(await inputOf(env))
}

/** The folders of Codex on this Machine, each with its account (codexHomeFoldersOf). */
export async function codexHomeFolders(env: Env = process.env): Promise<VendorHome[]> {
  return codexHomeFoldersOf(await inputOf(env))
}

/** The folders of Claude Code on this Machine, from the agent environment the Sessions get and the Vendor accounts. */
export async function claudeHomes(env: Env = process.env): Promise<string[]> {
  return (await claudeHomeFolders(env)).map((home) => home.folder)
}

/** The folders of Codex on this Machine, from the agent environment the Sessions get and the Vendor accounts. */
export async function codexHomes(env: Env = process.env): Promise<string[]> {
  return (await codexHomeFolders(env)).map((home) => home.folder)
}

/**
 * Whether the lists name every folder: not while the agent environment is the minimal fallback of a login shell that
 * did not answer (env.ts), which has no CLAUDE_CONFIG_DIR or CODEX_HOME whatever the shell sets. A reader that would
 * take a Session missing from every folder for gone — and delete what it keeps of it — waits for a complete list.
 */
export async function homesKnown(env: Env = process.env): Promise<boolean> {
  return env.WORFY_CLAUDE_HOME ? true : (await agentEnv()).from !== 'fallback'
}

/** What the login shell said of CODEX_HOME when it was first asked, which holds until worfy starts again (firstCodexFolder). */
let shellCodexFolder: Promise<{ folder: string | undefined; answered: boolean }> | undefined

/**
 * CODEX_HOME of the login shell for the first account. The first answer holds for this run of worfy, that of a shell that
 * did not answer too: a folder that came later would take the conversations begun since out of the list. `answered` tells
 * the two apart, also once a later read of the shell succeeded (homesKnown).
 */
function firstCodexFolder(): Promise<{ folder: string | undefined; answered: boolean }> {
  shellCodexFolder ??= agentEnv().then(({ env, from }) => {
    const value = variable(env, 'CODEX_HOME', process.platform)
    const folder = codexFolderOf(value, process.platform)
    // Without the value: it is no path to the cleaning of a Report.
    if (value && folder === undefined) console.warn('[codex] CODEX_HOME of the login shell is a relative path, so it does not count')
    else if (folder !== undefined && !existsSync(folder)) console.warn(`[codex] the folder CODEX_HOME of the login shell names is not there: ${folder}`)
    return { folder, answered: from !== 'fallback' }
  })
  return shellCodexFolder
}

/**
 * The environment of a Codex process of the first account: `env`, worfy's own, with CODEX_HOME of the login shell when that
 * names a folder. Without it, or when the shell did not answer, `env` as it is, but for a CODEX_HOME of its own that names
 * none (codexFolderOf); a test run's too, and its shell is not asked.
 */
export async function codexEnv(env: Env = process.env): Promise<Env> {
  if (env.WORFY_CLAUDE_HOME) return env
  const own = variable(env, 'CODEX_HOME', process.platform)
  const folder = (await firstCodexFolder()).folder ?? codexFolderOf(own, process.platform)
  if (folder === own || (folder === undefined && own === '')) return env
  const { withCodexHome, withoutCodexHome } = await import('../harness/codex-install')
  return folder === undefined ? withoutCodexHome(env) : withCodexHome(env, folder)
}

/** The folder Codex runs in for the first account when a CODEX_HOME names it and it is not there; null otherwise, and in a test run. */
export async function missingCodexFolder(env: Env = process.env): Promise<string | null> {
  if (env.WORFY_CLAUDE_HOME) return null
  const folder = variable(await codexEnv(env), 'CODEX_HOME', process.platform)
  return folder && !existsSync(folder) ? folder : null
}

/**
 * Why the folder Codex runs in for the first account may not be the one with a person's conversations, in the words they
 * see: the login shell did not answer when it was first asked. A conversation missing there is not gone. Null when the
 * shell answered, and in a test run.
 */
export async function codexFolderUnsure(env: Env = process.env): Promise<string | null> {
  if (env.WORFY_CLAUDE_HOME || (await firstCodexFolder()).answered) return null
  const folder = variable(await codexEnv(env), 'CODEX_HOME', process.platform) || join(homedir(), '.codex')
  return `The login shell did not answer when worfy first asked it, so Codex looked in ${shownFolder(folder)}, and CODEX_HOME may name another folder. Start worfy again to look there`
}

/** The same for Claude Code and CLAUDE_CONFIG_DIR: null while every folder is known (homesKnown). */
export async function claudeFolderUnsure(env: Env = process.env): Promise<string | null> {
  return (await homesKnown(env)) ? null : 'The login shell did not answer, so Claude Code may have looked in another folder than CLAUDE_CONFIG_DIR names. Start worfy again to look there'
}

/** `folder` as a person sees it: `~` for the home folder. */
const shownFolder = (folder: string): string => (folder.startsWith(homedir() + sep) ? `~${folder.slice(homedir().length)}` : folder)

/**
 * Where a conversation Codex does not list may be, in the words a person sees: Codex looks in one folder, and those begun
 * before CODEX_HOME named it are in `~/.codex`, which nobody moves; or that the folder is a guess (codexFolderUnsure). Null
 * when Codex runs in `~/.codex`, when there is none, and in a test run.
 */
export async function olderCodexThreads(env: Env = process.env): Promise<string | null> {
  if (env.WORFY_CLAUDE_HOME) return null
  const unsure = await codexFolderUnsure(env)
  if (unsure !== null) return unsure
  const folder = variable(await codexEnv(env), 'CODEX_HOME', process.platform)
  const own = join(homedir(), '.codex')
  if (!folder || !existsSync(own) || folderKey(folder, process.platform) === folderKey(own, process.platform)) return null
  return `Codex looked in ${shownFolder(folder)}; older conversations are in ~${sep}.codex`
}

/** Whether Codex has run on this Machine: one of its folders exists. */
export async function codexThere(homes: () => Promise<readonly string[]> = codexHomes): Promise<boolean> {
  return (await homes()).some((folder) => existsSync(folder))
}
