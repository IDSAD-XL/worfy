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
// Read only (ADR-0005): nothing here makes, writes or removes a folder. The Epic worfy-accounts adds the folder of each
// Vendor account to these lists, here and nowhere else.
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { agentEnv, getVar } from '../agent/env'

type Env = Readonly<Record<string, string | undefined>>

export interface HomesInput {
  /** The environment the Sessions get (agentEnv): CLAUDE_CONFIG_DIR and CODEX_HOME are read from it. */
  agent: Env
  /** worfy's own environment: only WORFY_CLAUDE_HOME, and CODEX_HOME in a test run, are read from it. */
  env?: Env
  /** The user's home folder; os.homedir() by default. */
  home?: string
  /** Picks the path rules, so the Windows form is computed on any host; process.platform by default. */
  platform?: NodeJS.Platform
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

/** `base`, then `extra` when it is set and names another folder (folderKey). */
function withExtra(base: string, extra: string | undefined, platform: NodeJS.Platform): string[] {
  if (extra === undefined || extra === '') return [base]
  return folderKey(extra, platform) === folderKey(base, platform) ? [base] : [base, extra]
}

/** The folders of Claude Code on the Machine for `input`: `<home>/.claude`, and CLAUDE_CONFIG_DIR of the agent environment. */
export function claudeHomesOf(input: HomesInput): string[] {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const path = rulesOf(platform)
  if (env.WORFY_CLAUDE_HOME) return [path.resolve(env.WORFY_CLAUDE_HOME)]
  return withExtra(path.join(input.home ?? homedir(), '.claude'), variable(input.agent, 'CLAUDE_CONFIG_DIR', platform), platform)
}

/** The folders of Codex on the Machine for `input`: `<home>/.codex`, and CODEX_HOME of the agent environment. */
export function codexHomesOf(input: HomesInput): string[] {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const own = rulesOf(platform).join(input.home ?? homedir(), '.codex')
  if (env.WORFY_CLAUDE_HOME) return [env.CODEX_HOME || own]
  return withExtra(own, variable(input.agent, 'CODEX_HOME', platform), platform)
}

/** The agent environment, unless `env` is a test run's: then none is captured. */
async function agentOf(env: Env): Promise<Env> {
  return env.WORFY_CLAUDE_HOME ? {} : (await agentEnv()).env
}

/** The folders of Claude Code on this Machine, from the agent environment the Sessions get (claudeHomesOf). */
export async function claudeHomes(env: Env = process.env): Promise<string[]> {
  return claudeHomesOf({ agent: await agentOf(env), env })
}

/** The folders of Codex on this Machine, from the agent environment the Sessions get (codexHomesOf). */
export async function codexHomes(env: Env = process.env): Promise<string[]> {
  return codexHomesOf({ agent: await agentOf(env), env })
}

/**
 * Whether the lists name every folder: not while the agent environment is the minimal fallback of a login shell that
 * did not answer (env.ts), which has no CLAUDE_CONFIG_DIR or CODEX_HOME whatever the shell sets. A reader that would
 * take a Session missing from every folder for gone — and delete what it keeps of it — waits for a complete list.
 */
export async function homesKnown(env: Env = process.env): Promise<boolean> {
  return env.WORFY_CLAUDE_HOME ? true : (await agentEnv()).from !== 'fallback'
}

/** Whether Codex has run on this Machine: one of its folders exists. */
export async function codexThere(homes: () => Promise<readonly string[]> = codexHomes): Promise<boolean> {
  return (await homes()).some((folder) => existsSync(folder))
}
