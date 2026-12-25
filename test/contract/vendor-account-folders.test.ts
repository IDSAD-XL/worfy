// The folder of a new Vendor account (worfy-accounts ticket 04; src/main/vendors/account-folders.ts): where "New folder"
// puts it, what "Copy settings from …" brings from the first account's folder and what it never brings (MCP servers,
// the sign-in, transcripts, history, memory), and the line every Codex folder worfy makes starts with
// (`mcp_oauth_credentials_store = "file"`, owner's decision 20). Real temporary folders only: never the user's
// ~/.claude or ~/.codex. Made-up accounts of example.com and Example Org only.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  accountFolderName,
  CODEX_MCP_OAUTH_FILE_STORE,
  codexMcpStoreIsFile,
  copyAccountSettings,
  createAccountFolder,
  newAccountFolder,
  useCodexMcpFileStore,
} from '../../src/main/vendors/account-folders'
import { removeTestTree } from '../remove'

/** What the next rename of a file fails with; null — it goes through. */
const renames = vi.hoisted(() => ({ refused: null as Error | null }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, rename: (from: string, to: string) => (renames.refused === null ? real.rename(from, to) : Promise.reject(renames.refused)) }
})

const roots: string[] = []
afterEach(() => {
  renames.refused = null
  for (const root of roots.splice(0)) removeTestTree(root)
})

function tempRoot(): string {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-account-folders-'))
  roots.push(root)
  return root
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** Every file under `dir`, as paths relative to it with `/`, sorted. */
function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() || entry.isSymbolicLink())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll('\\', '/'))
    .sort()
}

/** A first Claude Code folder with what a person has in one: settings to copy and what is never copied. */
function claudeFirstFolder(root: string): string {
  const first = join(root, 'first-claude')
  write(join(first, 'CLAUDE.md'), '# My rules\n')
  write(
    join(first, 'settings.json'),
    JSON.stringify({
      model: 'opus',
      permissions: { allow: ['Bash(ls)'] },
      enabledPlugins: { 'tools@example-market': true },
      statusLine: { type: 'command', command: '/opt/limits-bridge' },
      mcpServers: { tracker: { command: 'tracker-mcp' } },
      enabledMcpjsonServers: ['tracker'],
      disabledMcpjsonServers: ['wiki'],
      enableAllProjectMcpServers: true,
      forceLoginOrgUUID: '00000000-0000-4000-8000-000000000001',
      forceLoginMethod: 'claudeai',
      apiKeyHelper: '/opt/key-helper',
    }),
  )
  write(join(first, 'skills', 'review', 'SKILL.md'), 'a skill')
  write(join(first, 'agents', 'scout.md'), 'an agent')
  write(join(first, 'commands', 'ship.md'), 'a command')
  write(join(first, 'plugins', 'installed_plugins.json'), '{"plugins":{}}')
  write(join(first, 'plugins', 'cache', 'tools', 'plugin.json'), '{}')
  // Never copied: the sign-in, MCP servers and the account record, transcripts, history, memory, the rest.
  write(join(first, '.credentials.json'), '{"claudeAiOauth":{"accessToken":"secret"}}')
  write(join(first, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'dana.rivers@example.com' }, mcpServers: { tracker: {} } }))
  write(join(first, 'projects', '-repo', '1b2c.jsonl'), '{"type":"user"}\n')
  write(join(first, 'projects', '-repo', 'memory', 'MEMORY.md'), '- a memory\n')
  write(join(first, 'history.jsonl'), '{"display":"hello"}\n')
  write(join(first, 'todos', 'a.json'), '[]')
  write(join(first, 'statsig', 'cache'), 'x')
  return first
}

describe('where New folder puts an account', () => {
  it('~/.claude-<label> and ~/.codex-<label>, the label in lowercase with a dash for anything but a letter or a digit', () => {
    expect(accountFolderName('claude', 'Work')).toBe('.claude-work')
    expect(accountFolderName('codex', 'Work')).toBe('.codex-work')
    expect(accountFolderName('claude', '  Client A / Ops ')).toBe('.claude-client-a-ops')
    expect(accountFolderName('claude', '***')).toBe('.claude-account')
    expect(newAccountFolder('claude', 'Work', '/home/someone', 'linux')).toBe('/home/someone/.claude-work')
    expect(newAccountFolder('codex', 'Work', 'C:\\Users\\someone', 'win32')).toBe('C:\\Users\\someone\\.codex-work')
  })
})

describe('the folder worfy makes', () => {
  it('Codex: config.toml with mcp_oauth_credentials_store = "file" and nothing else', () => {
    const folder = join(tempRoot(), '.codex-work')
    createAccountFolder('codex', folder)
    expect(files(folder)).toEqual(['config.toml'])
    expect(readFileSync(join(folder, 'config.toml'), 'utf8')).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\n`)
    expect(CODEX_MCP_OAUTH_FILE_STORE).toBe('mcp_oauth_credentials_store = "file"')
  })

  it('Claude Code: an empty folder', () => {
    const folder = join(tempRoot(), '.claude-work')
    createAccountFolder('claude', folder)
    expect(existsSync(folder)).toBe(true)
    expect(files(folder)).toEqual([])
  })

  it('a folder that is already there is refused, and nothing in it changes', () => {
    const folder = join(tempRoot(), '.codex-work')
    write(join(folder, 'config.toml'), 'model = "gpt"\n')
    expect(() => createAccountFolder('codex', folder)).toThrow('the folder is already there: choose Use existing folder')
    expect(readFileSync(join(folder, 'config.toml'), 'utf8')).toBe('model = "gpt"\n')
  })
})

describe('Copy settings from the first account', () => {
  it('Claude Code: CLAUDE.md, settings without the status line, skills, agents, commands, plugins — never MCP servers, the sign-in, transcripts, history or memory', async () => {
    const root = tempRoot()
    const first = claudeFirstFolder(root)
    const folder = join(root, '.claude-work')
    createAccountFolder('claude', folder)
    const copied = await copyAccountSettings('claude', first, folder)
    expect(copied).toEqual(['CLAUDE.md', 'settings.json', 'skills', 'agents', 'commands', 'plugins'])
    expect(files(folder)).toEqual([
      'CLAUDE.md',
      'agents/scout.md',
      'commands/ship.md',
      'plugins/cache/tools/plugin.json',
      'plugins/installed_plugins.json',
      'settings.json',
      'skills/review/SKILL.md',
    ])
    expect(readFileSync(join(folder, 'CLAUDE.md'), 'utf8')).toBe('# My rules\n')
    // The settings keep what is the person's way of working; the status line, the MCP servers and the sign-in stay behind.
    expect(JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'))).toEqual({
      model: 'opus',
      permissions: { allow: ['Bash(ls)'] },
      enabledPlugins: { 'tools@example-market': true },
    })
  })

  it('nothing in the first folder changes', async () => {
    const root = tempRoot()
    const first = claudeFirstFolder(root)
    const before = files(first).map((path) => [path, readFileSync(join(first, path), 'utf8')])
    const folder = join(root, '.claude-work')
    createAccountFolder('claude', folder)
    await copyAccountSettings('claude', first, folder)
    expect(files(first).map((path) => [path, readFileSync(join(first, path), 'utf8')])).toEqual(before)
  })

  // Not on Windows: a link to a folder needs a right a test cannot count on there.
  it.skipIf(process.platform === 'win32')('what the first folder does not have is left out; a skill that is a link stays a link', async () => {
    const root = tempRoot()
    const first = join(root, 'first-claude')
    write(join(root, 'shared-skills', 'lint', 'SKILL.md'), 'shared')
    mkdirSync(join(first, 'skills'), { recursive: true })
    symlinkSync(join(root, 'shared-skills', 'lint'), join(first, 'skills', 'lint'), 'dir')
    const folder = join(root, '.claude-work')
    createAccountFolder('claude', folder)
    expect(await copyAccountSettings('claude', first, folder)).toEqual(['skills'])
    expect(readdirSync(folder)).toEqual(['skills'])
    expect(lstatSync(join(folder, 'skills', 'lint')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(folder, 'skills', 'lint'))).toBe(join(root, 'shared-skills', 'lint'))
    expect(readFileSync(join(folder, 'skills', 'lint', 'SKILL.md'), 'utf8')).toBe('shared')
  })

  it('Codex: AGENTS.md, prompts and skills; its config.toml keeps only the line of the MCP sign-in, and auth, sessions and history stay behind', async () => {
    const root = tempRoot()
    const first = join(root, 'first-codex')
    write(join(first, 'AGENTS.md'), '# Rules\n')
    write(join(first, 'prompts', 'ship.md'), 'a prompt')
    write(join(first, 'skills', 'review', 'SKILL.md'), 'a skill')
    write(join(first, 'config.toml'), '[mcp_servers.tracker]\ncommand = "tracker-mcp"\n')
    write(join(first, 'auth.json'), '{"tokens":{}}')
    write(join(first, 'sessions', '2026', '12', '08', 'rollout.jsonl'), '{}\n')
    write(join(first, 'history.jsonl'), '{}\n')
    const folder = join(root, '.codex-work')
    createAccountFolder('codex', folder)
    expect(await copyAccountSettings('codex', first, folder)).toEqual(['AGENTS.md', 'prompts', 'skills'])
    expect(files(folder)).toEqual(['AGENTS.md', 'config.toml', 'prompts/ship.md', 'skills/review/SKILL.md'])
    expect(readFileSync(join(folder, 'config.toml'), 'utf8')).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\n`)
  })

  it('a settings.json that is not JSON is not copied, and the rest still is', async () => {
    const root = tempRoot()
    const first = join(root, 'first-claude')
    write(join(first, 'settings.json'), '{ not json')
    write(join(first, 'CLAUDE.md'), 'rules')
    const folder = join(root, '.claude-work')
    createAccountFolder('claude', folder)
    expect(await copyAccountSettings('claude', first, folder)).toEqual(['CLAUDE.md'])
    expect(files(folder)).toEqual(['CLAUDE.md'])
  })

  // A sign-in can live in the `env` of settings.json too (review of PR #2814, round 1): a token there is a sign-in, and
  // the folder variables would point the new account at another folder. The values are made up.
  it('the `env` of settings.json keeps its other variables, never a token or a folder variable', async () => {
    const root = tempRoot()
    const first = join(root, 'first-claude')
    write(
      join(first, 'settings.json'),
      JSON.stringify({
        model: 'opus',
        env: {
          ANTHROPIC_API_KEY: 'fake-api-key',
          ANTHROPIC_AUTH_TOKEN: 'fake-auth-token',
          CLAUDE_CODE_OAUTH_TOKEN: 'fake-oauth-token',
          AWS_BEARER_TOKEN_BEDROCK: 'fake-bedrock-token',
          CLAUDE_CONFIG_DIR: '/somewhere/.claude',
          CODEX_HOME: '/somewhere/.codex',
          BASH_DEFAULT_TIMEOUT_MS: '60000',
          DISABLE_TELEMETRY: '1',
        },
      }),
    )
    const folder = join(root, '.claude-work')
    createAccountFolder('claude', folder)
    await copyAccountSettings('claude', first, folder)
    const copied = readFileSync(join(folder, 'settings.json'), 'utf8')
    expect(JSON.parse(copied)).toEqual({ model: 'opus', env: { BASH_DEFAULT_TIMEOUT_MS: '60000', DISABLE_TELEMETRY: '1' } })
    expect(copied).not.toMatch(/fake-|somewhere/u)
  })

  // Every name of the list, written out rather than read from ENV_LEFT_BEHIND: a name dropped from the list must turn
  // this test red, not vanish from it too (mutation-2026-12-13/02). The values are made up.
  it('none of the sign-in and folder variables of `env` reaches the copy, each named on its own', async () => {
    const root = tempRoot()
    const first = join(root, 'first-claude')
    write(
      join(first, 'settings.json'),
      JSON.stringify({
        env: {
          ANTHROPIC_API_KEY: 'fake-api-key',
          ANTHROPIC_AUTH_TOKEN: 'fake-auth-token',
          ANTHROPIC_CUSTOM_HEADERS: 'X-Fake: fake-header',
          ANTHROPIC_FOUNDRY_API_KEY: 'fake-foundry-key',
          CLAUDE_CODE_OAUTH_TOKEN: 'fake-oauth-token',
          AWS_BEARER_TOKEN_BEDROCK: 'fake-bedrock-token',
          AWS_ACCESS_KEY_ID: 'fake-access-key-id',
          AWS_SECRET_ACCESS_KEY: 'fake-secret-access-key',
          AWS_SESSION_TOKEN: 'fake-session-token',
          CLAUDE_CONFIG_DIR: 'fake-folder/.claude',
          CODEX_HOME: 'fake-folder/.codex',
          DISABLE_TELEMETRY: '1',
        },
      }),
    )
    const folder = join(root, '.claude-work')
    createAccountFolder('claude', folder)
    await copyAccountSettings('claude', first, folder)
    const copied = readFileSync(join(folder, 'settings.json'), 'utf8')
    expect(JSON.parse(copied)).toEqual({ env: { DISABLE_TELEMETRY: '1' } })
    expect(copied).not.toMatch(/fake/iu)
  })

  it('an `env` left with nothing is dropped', async () => {
    const root = tempRoot()
    const first = join(root, 'first-claude')
    write(join(first, 'settings.json'), JSON.stringify({ model: 'opus', env: { ANTHROPIC_AUTH_TOKEN: 'fake-auth-token' } }))
    const folder = join(root, '.claude-work')
    createAccountFolder('claude', folder)
    await copyAccountSettings('claude', first, folder)
    expect(JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'))).toEqual({ model: 'opus' })
  })
})

// worfy-polish ticket 357: the write goes through a temporary file, next to a file that may stand in a folder of dotfiles.
describe('the Fix of the shared MCP sign-ins whose write fails', () => {
  it('says why, leaves config.toml as it was and no temporary file next to it', async () => {
    const folder = tempRoot()
    write(join(folder, 'config.toml'), 'model = "x"\n')
    renames.refused = new Error('rename refused')
    await expect(useCodexMcpFileStore(folder)).rejects.toThrow('rename refused')
    expect(files(folder)).toEqual(['config.toml'])
    expect(readFileSync(join(folder, 'config.toml'), 'utf8')).toBe('model = "x"\n')
  })
})

// worfy-polish ticket 466: a line that starts with `[` inside a value is not the first table, and a key set twice is a
// config.toml Codex does not start with. The texts were read once by a TOML parser; no parser is among the dependencies.
describe('the Fix of the shared MCP sign-ins and the values of several lines', () => {
  const FILE = CODEX_MCP_OAUTH_FILE_STORE
  const KEYRING = 'mcp_oauth_credentials_store = "keyring"'
  const BASIC = 'developer_instructions = """\n[Style] short "answers"\nmcp_oauth_credentials_store = "in the text"\n[tail] \\""" and ""quotes"""""\n'
  const LITERAL = "compact_prompt = '''\n[Style] it's \\\n[a \"\"\" b]'''\n"
  const ARRAY = 'notify = [\n  # it\'s a [comment\n  "a ] b", \'c [\',\n[ "nested", { x = "}" } ],\n]\n'
  const TABLE = '\n[mcp_servers.docs]\nurl = "https://docs.example.com/mcp"\nmcp_oauth_credentials_store = "keyring"\n'

  async function fixed(text: string): Promise<string> {
    const folder = tempRoot()
    const file = join(folder, 'config.toml')
    writeFileSync(file, text)
    await useCodexMcpFileStore(folder)
    expect(files(folder)).toEqual(['config.toml'])
    return readFileSync(file, 'utf8')
  }

  const CASES: [name: string, before: string, after: string][] = [
    ['a string of several lines before the key', `${BASIC}${KEYRING}\n${TABLE}`, `${BASIC}${FILE}\n${TABLE}`],
    ['a literal string of several lines before the key', `${LITERAL}${KEYRING}\n${TABLE}`, `${LITERAL}${FILE}\n${TABLE}`],
    ['a nested array before the key', `${ARRAY}${KEYRING}\n${TABLE}`, `${ARRAY}${FILE}\n${TABLE}`],
    ['the key before those values', `${KEYRING} # shared\n${BASIC}${ARRAY}${TABLE}`, `${FILE}\n${BASIC}${ARRAY}${TABLE}`],
    ['those values and no key', `${BASIC}${LITERAL}${ARRAY}${TABLE}`, `${FILE}\n${BASIC}${LITERAL}${ARRAY}${TABLE}`],
    ['a key in quotes', `model = ""\n"mcp_oauth_credentials_store" = "keyring"\n${TABLE}`, `model = ""\n${FILE}\n${TABLE}`],
    ['dotted and quoted keys before the key', `"a=b".'c [' . d = 1\n${KEYRING}`, `"a=b".'c [' . d = 1\n${FILE}`],
    ['tables alone', TABLE, `${FILE}\n${TABLE}`],
    ['a value of the key on several lines', `mcp_oauth_credentials_store = """\nkeyring"""\n${TABLE}`, `${FILE}\n${TABLE}`],
  ]
  const crlf = (text: string): string => text.replaceAll('\n', '\r\n')
  it.each(CASES)('%s: the key is set once and every other line stays, with LF, CRLF and a BOM; a second run changes nothing', async (_name, before, after) => {
    for (const [from, to] of [
      [before, after],
      [crlf(before), crlf(after)],
      [`\uFEFF${crlf(before)}`, `\uFEFF${crlf(after)}`],
    ] as const) {
      expect(codexMcpStoreIsFile(from)).toBe(false)
      expect(await fixed(from)).toBe(to)
      expect(codexMcpStoreIsFile(to)).toBe(true)
      expect(await fixed(to)).toBe(to)
    }
  })

  // The key again, or a value that never ends: the line is named, and nothing of the file is in the words.
  it.each([
    ['the key twice', `${KEYRING}\n${ARRAY}${FILE}\n`, 7, 'sets mcp_oauth_credentials_store once more'],
    ['the key twice, both "file"', `${FILE}\n${BASIC}${FILE}\n`, 6, 'sets mcp_oauth_credentials_store once more'],
    ['a string of several lines that does not end', `model = "x"\nsecret = """\n[Style]\n${KEYRING}\n`, 2, 'cannot be read'],
    ['a string that does not end on its line', `${KEYRING}\nsecret = "x\n`, 2, 'cannot be read'],
    ['an array that does not end', `${KEYRING}\nsecret = [\n  "x",\n${TABLE}`, 2, 'cannot be read'],
    ['a bracket of another kind', `${KEYRING}\nsecret = [\n  "x" }\n`, 3, 'cannot be read'],
    ['a line that is no key', `${KEYRING}\n\nsecret\n`, 3, 'cannot be read'],
  ])('a config.toml with %s is left as it was, and the refusal names the line to correct', async (_name, text, line, reason) => {
    const folder = tempRoot()
    const file = join(folder, 'config.toml')
    writeFileSync(file, `\uFEFF${text}`)
    const refusal = await useCodexMcpFileStore(folder).then(
      () => 'written',
      (error: unknown) => (error as Error).message,
    )
    expect(refusal).toContain(`line ${line} of config.toml ${reason}`)
    expect(refusal).not.toMatch(/secret|Style|keyring/u)
    expect(files(folder)).toEqual(['config.toml'])
    expect(readFileSync(file, 'utf8')).toBe(`\uFEFF${text}`)
    expect(codexMcpStoreIsFile(text)).toBe(false)
  })
})
