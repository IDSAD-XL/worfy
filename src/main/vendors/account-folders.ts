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
import { chmod, cp, lstat, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import type { VendorId } from '../../shared/vendors/vendor'
import { parseJsonText } from '../storage/json-text'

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

/** The key of that line. */
const MCP_STORE_KEY = 'mcp_oauth_credentials_store'

// The parts of TOML that tell where a value ends: no parser is among the dependencies, and an edit has to keep the text.
const KEY_PART = String.raw`(?:[\w-]+|"(?:[^"\\\n]|\\[^\n])*"|'[^'\n]*')`
/** White space, empty lines and comments before a key. */
const GAP = /(?:\s|#[^\n]*)*/uy
const KEY = new RegExp(String.raw`(${KEY_PART})(?:[ \t]*\.[ \t]*${KEY_PART})*[ \t]*=`, 'uy')
/** A piece of a value: a string of several lines, a string of one line, a comment, a bracket or a line end, anything else. */
const VALUE = /"""(?:[^"\\]|\\[^]|"{1,2}(?!"))*"{3,5}|'''(?:[^']|'{1,2}(?!'))*'{3,5}|"(?!"")(?:[^"\\\n]|\\[^\n])*"|'(?!'')[^'\n]*'|#[^\n]*|[[\]{}\n]|[^"'#[\]{}\n]+/uy

/** Why the Fix leaves a config.toml alone: the line to correct, never what it holds. */
const byHand = (text: string, at: number, what: string): Error =>
  new Error(`line ${text.slice(0, at).split('\n').length} of config.toml ${what}: correct it by hand; worfy wrote nothing`)

/**
 * Where the top level of a config.toml (before the first `[table]`) sets MCP_STORE_KEY, from the key to the end of its
 * last line, and its value; null when it does not. A `[` inside a string of several lines or an array starts no table.
 * Throws when the key is set twice, which Codex does not start with, or when a value has no end.
 */
function mcpStoreSetting(text: string): { from: number; to: number; value: string } | null {
  let at = 0
  const next = (part: RegExp): RegExpExecArray | null => {
    part.lastIndex = at
    const found = part.exec(text)
    if (found !== null) at = part.lastIndex
    return found
  }
  let setting: { from: number; to: number; value: string } | null = null
  for (;;) {
    next(GAP)
    if (at === text.length || text[at] === '[') return setting
    const from = at
    const key = next(KEY)
    if (key === null) throw byHand(text, from, 'cannot be read')
    const valueAt = at
    /** The brackets that close the arrays and inline tables open here. */
    const open: string[] = []
    while (at < text.length) {
      const pieceAt = at
      const piece = next(VALUE)?.[0]
      if (piece === '\n' && open.length === 0) break
      if (piece === '[' || piece === '{') open.push(piece === '[' ? ']' : '}')
      else if (piece === undefined || ((piece === ']' || piece === '}') && open.pop() !== piece)) throw byHand(text, pieceAt, 'cannot be read')
    }
    if (open.length > 0) throw byHand(text, from, 'cannot be read')
    if (key[1]?.replace(/^["']|["']$/gu, '') !== MCP_STORE_KEY) continue
    if (setting !== null) throw byHand(text, from, `sets ${MCP_STORE_KEY} once more`)
    const value = text.slice(valueAt, at).trim()
    setting = { from, to: at - (/\r?\n$/u.exec(text.slice(from, at))?.[0].length ?? 0), value }
  }
}

/**
 * Whether the text of a Codex config.toml keeps the MCP sign-ins in a file of its folder: its top level sets
 * `mcp_oauth_credentials_store` to "file" (owner's decision 20). Without the key Codex keeps them in the system
 * keychain, shared by every CODEX_HOME of the Machine. A text mcpStoreSetting cannot read says no: the Fix names its line.
 */
export function codexMcpStoreIsFile(text: string): boolean {
  try {
    return isFileStore(mcpStoreSetting(text)?.value)
  } catch {
    return false
  }
}

const isFileStore = (value: string | undefined): boolean => value !== undefined && /^["']file["']\s*(#.*)?$/u.test(value)

/** What some editors start a UTF-8 file with. TOML takes it only as the first character of the file. */
const BOM = '\uFEFF'

/**
 * The text of a Codex config.toml with CODEX_MCP_OAUTH_FILE_STORE at its top level: the setting of the key to another
 * value is replaced, else the line goes first. Every other line stays as it was, and so do a BOM at the start and the
 * line endings, LF or CRLF. Throws where mcpStoreSetting does: such a text is not to be written.
 */
export function withCodexMcpFileStore(text: string): string {
  if (text.startsWith(BOM)) return `${BOM}${withCodexMcpFileStore(text.slice(BOM.length))}`
  const setting = mcpStoreSetting(text)
  if (isFileStore(setting?.value)) return text
  if (setting !== null) return `${text.slice(0, setting.from)}${CODEX_MCP_OAUTH_FILE_STORE}${text.slice(setting.to)}`
  return `${CODEX_MCP_OAUTH_FILE_STORE}${/\r?\n/u.exec(text)?.[0] ?? '\n'}${text}`
}

/** The file a write of `file` goes to: `file` itself, or the one it is a link to — a link to nothing throws. Null when nothing is at `file`. */
async function writtenFile(file: string): Promise<string | null> {
  const missing = (error: unknown): null => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  const entry = await lstat(file).catch(missing)
  if (entry === null) return null
  if (!entry.isSymbolicLink()) return file
  const target = await realpath(file).catch(missing)
  if (target === null) throw new Error('config.toml of the Codex folder is a link to a file that is not there')
  return target
}

/**
 * The Fix of the Health check row «MCP sign-ins shared with other accounts» (worfy-accounts ticket 10): sets
 * CODEX_MCP_OAUTH_FILE_STORE in the config.toml of the Codex folder `folder`, which the person chose to fix. Only
 * that file is written, through a temporary file renamed over it, with the permissions it had; the folder must exist. A
 * config.toml that is a link — into a folder of dotfiles, say — stays one: the file it leads to is written.
 * One whose top level cannot be read, or sets the key twice, is refused with the line to correct, and nothing is written.
 */
export async function useCodexMcpFileStore(folder: string): Promise<void> {
  if (!existsSync(folder)) throw new Error('the Codex folder of the account is not there')
  const file = join(folder, 'config.toml')
  const existing = await writtenFile(file)
  const text = existing === null ? '' : await readFile(existing, 'utf8')
  const next = withCodexMcpFileStore(text)
  if (next === text) return
  const target = existing ?? file
  const mode = existing === null ? undefined : (await stat(existing)).mode & 0o777
  const staged = `${target}.worfy-${process.pid}.tmp`
  try {
    await writeFile(staged, next, { flag: 'w', ...(mode === undefined ? {} : { mode }) })
    // The mode of writeFile is cut by the umask.
    if (mode !== undefined) await chmod(staged, mode)
    await rename(staged, target)
  } catch (error) {
    await unlink(staged).catch(() => undefined)
    throw error
  }
}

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
    parsed = parseJsonText(await readFile(path, 'utf8'))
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
