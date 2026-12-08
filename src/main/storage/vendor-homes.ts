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
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { agentEnv } from '../agent/env'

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

/** `base`, then `extra` when it is set and names another folder: compared resolved, without a trailing separator, case-blind on Windows. */
function withExtra(base: string, extra: string | undefined, platform: NodeJS.Platform): string[] {
  if (extra === undefined || extra === '') return [base]
  const path = rulesOf(platform)
  const key = (folder: string): string => (platform === 'win32' ? path.resolve(folder).toLowerCase() : path.resolve(folder))
  return key(extra) === key(base) ? [base] : [base, extra]
}

/** The folders of Claude Code on the Machine for `input`: `<home>/.claude`, and CLAUDE_CONFIG_DIR of the agent environment. */
export function claudeHomesOf(input: HomesInput): string[] {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const path = rulesOf(platform)
  if (env.WORFY_CLAUDE_HOME) return [path.resolve(env.WORFY_CLAUDE_HOME)]
  return withExtra(path.join(input.home ?? homedir(), '.claude'), input.agent.CLAUDE_CONFIG_DIR, platform)
}

/** The folders of Codex on the Machine for `input`: `<home>/.codex`, and CODEX_HOME of the agent environment. */
export function codexHomesOf(input: HomesInput): string[] {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const own = rulesOf(platform).join(input.home ?? homedir(), '.codex')
  if (env.WORFY_CLAUDE_HOME) return [env.CODEX_HOME || own]
  return withExtra(own, input.agent.CODEX_HOME, platform)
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

/** Whether Codex has run on this Machine: one of its folders exists. */
export async function codexThere(homes: () => Promise<readonly string[]> = codexHomes): Promise<boolean> {
  return (await homes()).some((folder) => existsSync(folder))
}
