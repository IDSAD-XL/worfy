// The folder of a new Vendor account (worfy-accounts ticket 04; spec, owner's decisions 12, 19 and 20): where "New
// folder" puts it, the folder worfy makes, and "Copy settings from …" — what of the first account's folder the new one
// gets once, with no sync after.
//
// A new folder is `~/.claude-<label>` or `~/.codex-<label>`, in the home folder, never in worfy's data folder. worfy
// makes it only when nothing is there yet; a folder the person already has is connected as it is ("Use existing
// folder") and nothing is written in it. A Codex folder worfy makes starts with `mcp_oauth_credentials_store = "file"`
// in its config.toml, so the sign-ins to MCP servers stay in that folder and are not shared with the other accounts
// through the system keychain (owner's decision 20).
//
// Copy settings brings what is the person's way of working: Claude Code — CLAUDE.md, settings.json without the status
// line, skills, agents, commands and plugins; Codex — AGENTS.md, prompts and skills. Never: MCP servers (in settings.json
// and .claude.json; Codex's config.toml), the sign-in (.credentials.json, auth.json, the login keys of settings.json and
// the tokens and folder variables of its `env`),
// transcripts, history and memory (projects/, sessions/, history.jsonl). The status line stays behind: it names the
// account its Limits are for (spec, Limits). Nothing is ever written to the first account's folder.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { cp, readFile, writeFile } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import type { VendorId } from '../../shared/vendors/vendor'

/** What the name of a new account's folder starts with, by Vendor. */
const FOLDER_PREFIX: Readonly<Record<VendorId, string>> = { claude: '.claude-', codex: '.codex-' }

/** The name of the New folder of the account `label`: `.claude-work` for «Work». */
export function accountFolderName(vendor: VendorId, label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  return `${FOLDER_PREFIX[vendor]}${slug === '' ? 'account' : slug}`
}

/** Where New folder puts the account `label`: `<home>/.claude-<label>`, absolute, as one string. */
export function newAccountFolder(vendor: VendorId, label: string, home: string, platform: NodeJS.Platform = process.platform): string {
  return (platform === 'win32' ? win32 : posix).join(home, accountFolderName(vendor, label))
}

/** The line a Codex folder worfy makes starts with: its MCP sign-ins are kept in a file of that folder. */
export const CODEX_MCP_OAUTH_FILE_STORE = 'mcp_oauth_credentials_store = "file"'

/**
 * Makes the folder of a new account: empty for Claude Code; for Codex with a config.toml of the one line
 * CODEX_MCP_OAUTH_FILE_STORE. A folder that is already there is refused and left as it is.
 */
export function createAccountFolder(vendor: VendorId, folder: string): void {
  if (existsSync(folder)) throw new Error('the folder is already there: choose Use existing folder')
  mkdirSync(folder, { recursive: true })
  if (vendor === 'codex') writeFileSync(join(folder, 'config.toml'), `${CODEX_MCP_OAUTH_FILE_STORE}\n`, { flag: 'wx' })
}

/** What Copy settings brings, by Vendor: files, then folders, in this order. */
export const COPIED_SETTINGS: Readonly<Record<VendorId, { files: readonly string[]; folders: readonly string[] }>> = {
  claude: { files: ['CLAUDE.md', 'settings.json'], folders: ['skills', 'agents', 'commands', 'plugins'] },
  codex: { files: ['AGENTS.md'], folders: ['prompts', 'skills'] },
}

/**
 * The keys of Claude Code's settings.json that stay behind: the status line (it names its account), the MCP servers
 * and their switches, and the ways of signing in.
 */
export const SETTINGS_LEFT_BEHIND = [
  'statusLine',
  'mcpServers',
  'enabledMcpjsonServers',
  'disabledMcpjsonServers',
  'enableAllProjectMcpServers',
  'forceLoginMethod',
  'forceLoginOrgUUID',
  'apiKeyHelper',
  'awsAuthRefresh',
  'awsCredentialExport',
] as const

/**
 * The variables of the `env` of settings.json that stay behind: a sign-in (a key, a token, the headers that may carry
 * one, cloud credentials) or the folder of an account. The other variables are the person's way of working and go.
 */
export const ENV_LEFT_BEHIND = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_FOUNDRY_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
] as const

/**
 * settings.json of `from` without SETTINGS_LEFT_BEHIND and without ENV_LEFT_BEHIND in its `env` (an `env` left with
 * nothing goes too), as text; null when it is not a JSON object.
 */
async function settingsToCopy(path: string): Promise<string | null> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
  if (!isObject(parsed)) return null
  const kept: Record<string, unknown> = { ...parsed }
  for (const key of SETTINGS_LEFT_BEHIND) delete kept[key]
  if (isObject(kept.env)) {
    const env: Record<string, unknown> = { ...kept.env }
    for (const name of ENV_LEFT_BEHIND) delete env[name]
    if (Object.keys(env).length === 0) delete kept.env
    else kept.env = env
  }
  return `${JSON.stringify(kept, null, 2)}\n`
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Copies the settings of the first account's folder `from` into the new folder `to`, once (COPIED_SETTINGS); what
 * `from` does not have is left out. A link stays a link. Answers the names it copied, in the order of COPIED_SETTINGS.
 * Writes only in `to`, and never over a file that is there.
 */
export async function copyAccountSettings(vendor: VendorId, from: string, to: string): Promise<string[]> {
  const { files, folders } = COPIED_SETTINGS[vendor]
  const copied: string[] = []
  for (const name of files) {
    const source = join(from, name)
    if (!existsSync(source)) continue
    if (name === 'settings.json') {
      const text = await settingsToCopy(source)
      if (text === null) continue
      await writeFile(join(to, name), text, { flag: 'wx' })
    } else {
      await cp(source, join(to, name), { force: false, errorOnExist: true })
    }
    copied.push(name)
  }
  for (const name of folders) {
    const source = join(from, name)
    if (!existsSync(source)) continue
    await cp(source, join(to, name), { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true })
    copied.push(name)
  }
  return copied
}
