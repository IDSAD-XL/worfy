// The Vendor account channels of Settings → Vendors (src/main/ipc/vendors.ts, worfy-accounts ticket 04): Add account
// with a New folder or an existing one and "Copy settings from …", Rename, Remove — which never deletes a folder and
// names the Projects that use the account — the Terminal of a sign-in with the account's folder in its environment, and
// the e-mail and organisation the person confirms after it. Every one of them is `local`: a Linked machine never adds,
// removes or signs in to an account here (ADR-0111 item 8, ADR-0066).
//
// Over a real store in a temporary data folder and temporary account folders: never the user's ~/.claude or ~/.codex.
// No Claude Code or Codex starts: the sign-in is read by a stand-in, and the Terminal is a stand-in opener that records
// what main hands the pty (the shell itself: test/unit/terminal-run.test.ts). Made-up accounts of example.com only.
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TerminalNodeOpen } from '../../src/main/ipc/terminal'
import { settingsPath } from '../../src/main/projects/settings'
import { VendorAccountStore } from '../../src/main/vendors/accounts-store'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { CODEX_MCP_OAUTH_FILE_STORE } from '../../src/main/vendors/account-folders'
import {
  vendorsAccountSignIn,
  vendorsAddAccount,
  vendorsCodexMcpFileStore,
  vendorsConfirmSignIn,
  vendorsNewAccountFolder,
  vendorsOpenSignInTerminal,
  vendorsRemoveAccount,
  vendorsRenameAccount,
} from '../../src/shared/ipc/vendors'
import { firstVendorAccountId, type VendorAccount } from '../../src/shared/vendors/account'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined, isPackaged: false, getAppPath: () => '/', getVersion: () => '0.0.0' } }))

const { vendorsHandlers } = await import('../../src/main/ipc/vendors')
type Handlers = ReturnType<typeof vendorsHandlers>

const WORK = { email: 'dana.rivers@example.com', organization: 'Example Org' }

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) removeTestTree(root)
})

/** Every file under `dir` with its sha256, to tell that nothing in it changed. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    out[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex')
  }
  return out
}

/** The handlers over a store, a home and first folders of a temporary root, with stand-ins for the rest. */
function setup(options: { projectsUsing?: (accountId: string) => string[]; projects?: readonly string[]; confirm?: () => Promise<boolean> } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-vendor-accounts-ipc-'))
  roots.push(root)
  // The Projects of the Machine (worfy-accounts ticket 05), each with a settings.json in a data folder of the root.
  const projectDir = (id: string): string => join(root, 'data', 'projects', id)
  const projects = (options.projects ?? []).map((name) => ({ id: `${name}-0000000a`, name, path: join(root, name) }))
  for (const project of projects) {
    mkdirSync(projectDir(project.id), { recursive: true })
    writeFileSync(settingsPath(projectDir(project.id)), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
  }
  const savedAccounts = (id: string): unknown => (JSON.parse(readFileSync(settingsPath(projectDir(id)), 'utf8')) as { vendorAccounts?: unknown }).vendorAccounts
  const home = join(root, 'home')
  const firstClaude = join(home, '.claude')
  const firstCodex = join(home, '.codex')
  mkdirSync(join(firstClaude, 'skills', 'review'), { recursive: true })
  writeFileSync(join(firstClaude, 'CLAUDE.md'), '# My rules\n')
  writeFileSync(join(firstClaude, 'settings.json'), JSON.stringify({ model: 'opus', statusLine: { type: 'command', command: '/opt/limits-bridge' } }))
  writeFileSync(join(firstClaude, 'skills', 'review', 'SKILL.md'), 'a skill')
  writeFileSync(join(firstClaude, '.credentials.json'), '{"claudeAiOauth":{}}')
  mkdirSync(firstCodex)
  writeFileSync(join(firstCodex, 'AGENTS.md'), '# Rules\n')
  writeFileSync(join(firstCodex, 'auth.json'), '{}')
  const store = new VendorAccountStore(join(root, 'data', 'vendor-accounts.json'), { now: () => new Date('2026-12-08T10:00:00.000Z') })
  const opened: { event: unknown; request: TerminalNodeOpen }[] = []
  const read: VendorAccount[] = []
  const module = vendorsHandlers({
    accountStore: () => store,
    accountFolders: { home: () => home, first: (vendor: VendorId) => Promise.resolve(vendor === 'claude' ? firstClaude : firstCodex) },
    readSignIn: (account) => {
      read.push(account)
      return Promise.resolve({ signedIn: true, signIn: WORK, plan: 'Claude Max' })
    },
    ...(options.projectsUsing === undefined ? {} : { projectsUsing: options.projectsUsing }),
    ...(options.confirm === undefined ? {} : { confirm: options.confirm }),
    projects: () => ({ list: () => projects, dataDir: projectDir }),
    openTerminal: (event, request) => {
      opened.push({ event, request })
      return Promise.resolve({ pid: 4242, shell: 'zsh', replay: '', end: 0, sizes: [], started: true, exited: null })
    },
  })
  return { root, home, firstClaude, firstCodex, store, opened, read, module, projects, projectDir, savedAccounts }
}

const EVENT = { sender: 'the window' }

async function call(module: Handlers, channel: string, input?: unknown): Promise<unknown> {
  const handler = module.find((entry) => entry.channel.name === channel)
  if (handler === undefined) throw new Error(`no handler of ${channel}`)
  return handler.handle(input as never, { event: EVENT } as never)
}

/** Adds a Claude account «Work» in a New folder, the first named «Personal». */
async function addWork(module: Handlers, copySettings = true): Promise<VendorAccount> {
  const answer = (await call(module, 'vendors.addAccount', { vendor: 'claude', label: 'Work', firstLabel: 'Personal', folder: { kind: 'new' }, copySettings })) as { account: VendorAccount }
  return answer.account
}

describe('Add account', () => {
  it('names the New folder before it is made: ~/.claude-<label> in the home folder', async () => {
    const { module, home } = setup()
    expect(await call(module, 'vendors.newAccountFolder', { vendor: 'claude', label: 'Work' })).toEqual({ folder: join(home, '.claude-work') })
    expect(await call(module, 'vendors.newAccountFolder', { vendor: 'codex', label: 'Client A' })).toEqual({ folder: join(home, '.codex-client-a') })
    expect(existsSync(join(home, '.claude-work'))).toBe(false)
  })

  it('New folder with Copy settings: the folder is made, gets the first account\'s settings, and the account is on the list', async () => {
    const { module, home, store } = setup()
    const answer = await call(module, 'vendors.addAccount', { vendor: 'claude', label: 'Work', firstLabel: 'Personal', folder: { kind: 'new' }, copySettings: true })
    const folder = join(home, '.claude-work')
    expect(answer).toMatchObject({ account: { vendor: 'claude', label: 'Work', folder, signIn: null }, copied: ['CLAUDE.md', 'settings.json', 'skills'] })
    expect(Object.keys(snapshot(folder)).sort()).toEqual(['CLAUDE.md', 'settings.json', join('skills', 'review', 'SKILL.md')])
    expect(JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'))).toEqual({ model: 'opus' })
    expect(store.list().map((account) => [account.vendor, account.label, account.folder])).toEqual([
      ['claude', 'Personal', null],
      ['claude', 'Work', folder],
      ['codex', null, null],
    ])
  })

  it('without Copy settings the new folder stays empty', async () => {
    const { module, home } = setup()
    await addWork(module, false)
    expect(snapshot(join(home, '.claude-work'))).toEqual({})
  })

  it('a new Codex folder starts with mcp_oauth_credentials_store = "file", and the sign-in of the first stays behind', async () => {
    const { module, home } = setup()
    const answer = await call(module, 'vendors.addAccount', { vendor: 'codex', label: 'Work', firstLabel: 'Personal', folder: { kind: 'new' }, copySettings: true })
    const folder = join(home, '.codex-work')
    expect(answer).toMatchObject({ account: { vendor: 'codex', label: 'Work', folder }, copied: ['AGENTS.md'] })
    expect(Object.keys(snapshot(folder)).sort()).toEqual(['AGENTS.md', 'config.toml'])
    expect(readFileSync(join(folder, 'config.toml'), 'utf8')).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\n`)
  })

  it('Use existing folder: the folder as given, and nothing is written in it — no copy, no config.toml', async () => {
    const { module, root } = setup()
    const existing = join(root, 'my-codex-work')
    mkdirSync(existing)
    writeFileSync(join(existing, 'auth.json'), '{"tokens":{}}')
    const before = snapshot(existing)
    const answer = await call(module, 'vendors.addAccount', { vendor: 'codex', label: 'Work', firstLabel: 'Personal', folder: { kind: 'existing', path: existing }, copySettings: true })
    expect(answer).toMatchObject({ account: { vendor: 'codex', label: 'Work', folder: existing }, copied: [] })
    expect(snapshot(existing)).toEqual(before)
  })

  it('an existing folder that is not there is refused', async () => {
    const { module, root, store } = setup()
    await expect(call(module, 'vendors.addAccount', { vendor: 'claude', label: 'Work', firstLabel: 'Personal', folder: { kind: 'existing', path: join(root, 'nowhere') }, copySettings: false })).rejects.toThrow(
      'there is no folder there',
    )
    expect(store.list().filter((account) => account.vendor === 'claude')).toHaveLength(1)
  })

  it('an account that cannot be added makes no folder: a label taken, or no label for the first', async () => {
    const { module, home } = setup()
    await expect(call(module, 'vendors.addAccount', { vendor: 'claude', label: 'Work', folder: { kind: 'new' }, copySettings: true })).rejects.toThrow('name the first claude account too')
    await expect(call(module, 'vendors.addAccount', { vendor: 'claude', label: 'Personal', firstLabel: 'personal ', folder: { kind: 'new' }, copySettings: true })).rejects.toThrow('already has this label')
    expect(existsSync(join(home, '.claude-work'))).toBe(false)
    expect(existsSync(join(home, '.claude-personal'))).toBe(false)
  })

  // Review of PR #2814, round 1: a copy that fails left the new folder behind, and a retry with the same label was
  // refused as «already there». Not on Windows, and not as root: a folder no one may read needs POSIX permissions.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a copy that fails removes only the folder it made, says why with a code and no path, and a retry with the same label works',
    async () => {
      const { module, home, firstClaude, store } = setup()
      const locked = join(firstClaude, 'skills', 'locked')
      mkdirSync(locked)
      writeFileSync(join(locked, 'SKILL.md'), 'unreadable')
      chmodSync(locked, 0o000)
      try {
        const failed = call(module, 'vendors.addAccount', { vendor: 'claude', label: 'Work', firstLabel: 'Personal', folder: { kind: 'new' }, copySettings: true })
        await expect(failed).rejects.toThrow('Copy settings failed (EACCES): the new folder was removed and no account was added')
        const message = await failed.catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
        expect(message).not.toContain(home)
        expect(existsSync(join(home, '.claude-work'))).toBe(false)
        expect(store.list().filter((account) => account.vendor === 'claude')).toHaveLength(1)
        // The first account's folder is as it was.
        expect(existsSync(join(firstClaude, 'CLAUDE.md'))).toBe(true)
      } finally {
        chmodSync(locked, 0o755)
      }
      expect(await call(module, 'vendors.addAccount', { vendor: 'claude', label: 'Work', firstLabel: 'Personal', folder: { kind: 'new' }, copySettings: true })).toMatchObject({
        account: { label: 'Work', folder: join(home, '.claude-work') },
      })
    },
  )

  it('the second account of a Vendor binds every Project of the Machine to the first one, by either folder (worfy-accounts ticket 05)', async () => {
    const { module, root, projects, savedAccounts } = setup({ projects: ['alpha', 'beta'] })
    expect(projects.map((project) => savedAccounts(project.id))).toEqual([undefined, undefined])
    await addWork(module)
    expect(projects.map((project) => savedAccounts(project.id))).toEqual([{ claude: firstVendorAccountId('claude') }, { claude: firstVendorAccountId('claude') }])
    // An existing folder takes the same path: Codex's second account binds the Codex side too.
    const existing = join(root, 'codex-client')
    mkdirSync(existing)
    await call(module, 'vendors.addAccount', { vendor: 'codex', label: 'Client', firstLabel: 'Personal Codex', folder: { kind: 'existing', path: existing }, copySettings: false })
    expect(projects.map((project) => savedAccounts(project.id))).toEqual([
      { claude: firstVendorAccountId('claude'), codex: firstVendorAccountId('codex') },
      { claude: firstVendorAccountId('claude'), codex: firstVendorAccountId('codex') },
    ])
  })

  it('a New folder that was already there before the call is never removed', async () => {
    const { module, home } = setup()
    mkdirSync(join(home, '.claude-work'))
    writeFileSync(join(home, '.claude-work', 'notes.md'), 'mine')
    await expect(call(module, 'vendors.addAccount', { vendor: 'claude', label: 'Work', firstLabel: 'Personal', folder: { kind: 'new' }, copySettings: true })).rejects.toThrow(
      'the folder is already there: choose Use existing folder',
    )
    expect(readFileSync(join(home, '.claude-work', 'notes.md'), 'utf8')).toBe('mine')
  })
})

describe('Rename and Remove', () => {
  it('Rename: a new label, unique on the Machine', async () => {
    const { module, store } = setup()
    const work = await addWork(module)
    expect(await call(module, 'vendors.renameAccount', { accountId: work.id, label: 'Clients' })).toMatchObject({ account: { id: work.id, label: 'Clients' } })
    await expect(call(module, 'vendors.renameAccount', { accountId: work.id, label: ' PERSONAL' })).rejects.toThrow('already has this label')
    expect(await call(module, 'vendors.renameAccount', { accountId: firstVendorAccountId('claude'), label: 'Home' })).toMatchObject({ account: { label: 'Home' } })
    expect(store.list().map((account) => account.label)).toEqual(['Home', 'Clients', null])
  })

  it('Remove takes the account off the list and never deletes its folder', async () => {
    const { module, home, store } = setup()
    const work = await addWork(module)
    const folder = join(home, '.claude-work')
    const before = snapshot(folder)
    expect(await call(module, 'vendors.removeAccount', { accountId: work.id, confirmed: false })).toEqual({ removed: true, projects: [] })
    expect(store.get(work.id)).toBeUndefined()
    expect(snapshot(folder)).toEqual(before)
    expect(Object.keys(before)).toContain('CLAUDE.md')
  })

  it('an account Projects use: Remove names them and removes only once confirmed', async () => {
    const { module, store } = setup({ projectsUsing: (id) => (id === firstVendorAccountId('claude') ? [] : ['Client portal', 'Billing']) })
    const work = await addWork(module)
    expect(await call(module, 'vendors.removeAccount', { accountId: work.id, confirmed: false })).toEqual({ removed: false, projects: ['Client portal', 'Billing'] })
    expect(store.get(work.id)).toBeDefined()
    expect(await call(module, 'vendors.removeAccount', { accountId: work.id, confirmed: true })).toEqual({ removed: true, projects: ['Client portal', 'Billing'] })
    expect(store.get(work.id)).toBeUndefined()
  })

  it('Remove of an account a Project names (its settings.json) asks first, naming that Project (worfy-accounts ticket 05)', async () => {
    const { module, store, projects, projectDir } = setup({ projects: ['alpha', 'beta'] })
    const work = await addWork(module)
    const [alpha] = projects
    if (alpha === undefined) throw new Error('no Project alpha')
    writeFileSync(settingsPath(projectDir(alpha.id)), JSON.stringify({ ...defaultProjectSettings('plugin'), vendorAccounts: { claude: work.id } }))
    expect(await call(module, 'vendors.removeAccount', { accountId: work.id, confirmed: false })).toEqual({ removed: false, projects: ['alpha'] })
    expect(store.get(work.id)).toBeDefined()
  })

  it('the first account cannot be removed', async () => {
    const { module, store } = setup()
    await addWork(module)
    await expect(call(module, 'vendors.removeAccount', { accountId: firstVendorAccountId('claude'), confirmed: true })).rejects.toThrow('the first account of a Vendor cannot be removed')
    expect(store.list().filter((account) => account.vendor === 'claude')).toHaveLength(2)
  })
})

describe('the Terminal of a sign-in and the confirmation after it', () => {
  it('Claude Code: `claude` typed in a shell with CLAUDE_CONFIG_DIR of the account, for the window that asked', async () => {
    const { module, opened, home } = setup()
    const work = await addWork(module)
    const answer = await call(module, 'vendors.openSignInTerminal', { accountId: work.id, projectId: 'p1', nodeId: 'terminal-1', cols: 80, rows: 24 })
    expect(answer).toMatchObject({ pid: 4242, started: true })
    expect(opened).toEqual([
      { event: EVENT, request: { projectId: 'p1', nodeId: 'terminal-1', cols: 80, rows: 24, command: 'claude', env: { CLAUDE_CONFIG_DIR: join(home, '.claude-work') } } },
    ])
  })

  it('Codex: `codex login` with CODEX_HOME of the account', async () => {
    const { module, opened, root } = setup()
    const existing = join(root, 'my-codex-work')
    mkdirSync(existing)
    const { account } = (await call(module, 'vendors.addAccount', { vendor: 'codex', label: 'Work', firstLabel: 'Personal', folder: { kind: 'existing', path: existing }, copySettings: false })) as { account: VendorAccount }
    await call(module, 'vendors.openSignInTerminal', { accountId: account.id, projectId: 'p1', nodeId: 'terminal-2', cols: 100, rows: 30 })
    expect(opened.map(({ request }) => request)).toEqual([{ projectId: 'p1', nodeId: 'terminal-2', cols: 100, rows: 30, command: 'codex login', env: { CODEX_HOME: existing } }])
  })

  it('the first account: no folder variable, the folder its Vendor uses now', async () => {
    const { module, opened } = setup()
    await call(module, 'vendors.openSignInTerminal', { accountId: firstVendorAccountId('claude'), projectId: 'p1', nodeId: 'terminal-3', cols: 80, rows: 24 })
    expect(opened.map(({ request }) => request)).toEqual([{ projectId: 'p1', nodeId: 'terminal-3', cols: 80, rows: 24, command: 'claude', env: {} }])
  })

  it('an account that is not on the Machine opens nothing', async () => {
    const { module, opened } = setup()
    await expect(call(module, 'vendors.openSignInTerminal', { accountId: 'abcd1234', projectId: 'p1', nodeId: 'terminal-4', cols: 80, rows: 24 })).rejects.toThrow('no Vendor account abcd1234')
    expect(opened).toEqual([])
  })

  it('after the sign-in: the e-mail and organisation read in the account\'s folder, kept only once the person confirms', async () => {
    const { module, store, read } = setup()
    const work = await addWork(module)
    expect(await call(module, 'vendors.accountSignIn', { accountId: work.id })).toEqual({ signedIn: true, signIn: WORK, plan: 'Claude Max' })
    expect(read.map((account) => account.id)).toEqual([work.id])
    expect(store.get(work.id)?.signIn).toBeNull()
    expect(await call(module, 'vendors.confirmSignIn', { accountId: work.id, signIn: WORK })).toMatchObject({ account: { id: work.id, signIn: WORK } })
    expect(store.get(work.id)?.signIn).toEqual(WORK)
  })
})

describe('the Fix of «MCP sign-ins shared with other Codex accounts» (worfy-accounts ticket 10)', () => {
  it('writes the file store into the config.toml of the account’s Codex folder, only once the person agrees', async () => {
    const answers = [false, true]
    const questions: number[] = []
    const { module, firstCodex } = setup({
      confirm: () => {
        questions.push(questions.length)
        return Promise.resolve(answers[questions.length - 1] ?? false)
      },
    })
    const config = join(firstCodex, 'config.toml')
    writeFileSync(config, 'model = "gpt-5"\n\n[mcp_servers.docs]\nurl = "https://mcp.example.com"\n')
    const first = firstVendorAccountId('codex')
    expect(await call(module, 'vendors.codexMcpFileStore', { accountId: first })).toEqual({ written: false })
    expect(readFileSync(config, 'utf8')).toBe('model = "gpt-5"\n\n[mcp_servers.docs]\nurl = "https://mcp.example.com"\n')
    expect(await call(module, 'vendors.codexMcpFileStore', { accountId: first })).toEqual({ written: true })
    expect(readFileSync(config, 'utf8')).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\nmodel = "gpt-5"\n\n[mcp_servers.docs]\nurl = "https://mcp.example.com"\n`)
    expect(questions).toHaveLength(2)
  })

  it('an added Codex account: the Fix goes into its own folder, the first folder stays as it was', async () => {
    const { module, root, firstCodex } = setup({ confirm: () => Promise.resolve(true) })
    const existing = join(root, 'my-codex-work')
    mkdirSync(existing)
    writeFileSync(join(existing, 'config.toml'), 'model = "gpt-5"\n')
    writeFileSync(join(firstCodex, 'config.toml'), 'model = "gpt-5"\n')
    const added = (await call(module, 'vendors.addAccount', { vendor: 'codex', label: 'Work', firstLabel: 'Personal', folder: { kind: 'existing', path: existing }, copySettings: false })) as { account: VendorAccount }
    const before = snapshot(firstCodex)
    expect(await call(module, 'vendors.codexMcpFileStore', { accountId: added.account.id })).toEqual({ written: true })
    expect(readFileSync(join(existing, 'config.toml'), 'utf8')).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\nmodel = "gpt-5"\n`)
    expect(snapshot(firstCodex)).toEqual(before)
  })

  it('refuses a Claude Code account without asking', async () => {
    const confirm = vi.fn(() => Promise.resolve(true))
    const { module } = setup({ confirm })
    await expect(call(module, 'vendors.codexMcpFileStore', { accountId: firstVendorAccountId('claude') })).rejects.toThrow('only a Codex account')
    expect(confirm).not.toHaveBeenCalled()
  })
})

it('every channel of adding, removing and signing in is local: a Linked machine never reaches them', () => {
  for (const channel of [vendorsNewAccountFolder, vendorsAddAccount, vendorsRenameAccount, vendorsRemoveAccount, vendorsOpenSignInTerminal, vendorsAccountSignIn, vendorsConfirmSignIn, vendorsCodexMcpFileStore]) {
    expect(channel.access, channel.name).toBe('local')
  }
})
