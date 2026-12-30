// What worfy gathers for the Chat of the Assistant about this Machine and its Projects (src/main/assistant/session/
// facts-app.ts; worfy-polish ticket 556), over real git repositories in a temporary folder: names and folders, never what
// the address of a remote or an account may hold beside its name. The Profiles and the stores of worfy are fakes; how a
// message carries the facts is test/unit/assistant-chat-freedom.test.ts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { gatherChatFacts } from '../../src/main/assistant/session/facts-app'
import { removeTestTree } from '../remove'

const at = vi.hoisted(() => ({ root: '', projects: [] as { id: string; name: string; path: string }[], env: {} as Record<string, string> }))

vi.mock('electron', () => ({ app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere' } }))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve({ PATH: process.env.PATH ?? '', ...at.env }) }))
vi.mock('../../src/main/projects/store', () => ({ projectStore: () => ({ list: () => at.projects, dataDir: (id: string) => `/data/${id}` }) }))
vi.mock('../../src/main/projects/settings', async (original) => ({ ...(await original<object>()), readProjectVendorAccounts: (dir: string) => (dir === '/data/shop' ? { claude: 'account-2' } : {}) }))
vi.mock('../../src/main/vendors/accounts-store', () => ({ vendorAccountStore: () => ({ list: () => [{ id: 'account-2', label: 'work', token: 'a secret of the account' }] }) }))
vi.mock('../../src/main/storage/paths', async (original) => ({ ...(await original<object>()), claudeHome: () => join(at.root, 'home'), dataRoot: () => join(at.root, 'data') }))
vi.mock('../../src/main/workflow/profile', async (original) => ({
  ...(await original<object>()),
  readResolvedProfile: ({ root }: { root: string }) =>
    Promise.resolve(root.endsWith('shop') ? { ok: true, profile: { repos: [{ name: 'api', path: join(root, 'api') }, { name: 'web', path: join(root, 'web') }] } } : { ok: false, reason: 'no profile', miss: 'none', environment: false }),
  readGithubAccount: ({ root }: { root: string }) => Promise.resolve(root.endsWith('shop') ? { account: 'shop-org', reason: null } : { account: null, reason: 'no Project here' }),
  readProfileFolder: ({ root }: { root: string }) => Promise.resolve(root.endsWith('shop') ? { dir: join(at.root, 'profile'), reason: null } : { dir: null, reason: 'none' }),
}))

beforeEach(() => {
  at.root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-chat-facts-')))
})
afterEach(() => removeTestTree(at.root))

const git = (folder: string, ...args: string[]): void => void execFileSync('git', ['-C', folder, ...args], { windowsHide: true })

it('names each Project with its folder, repositories, GitHub login and Vendor account, and no secret', async () => {
  const [shop, notes] = [join(at.root, 'shop'), join(at.root, 'notes')]
  for (const folder of [join(shop, 'api'), join(shop, 'web'), notes]) {
    mkdirSync(folder, { recursive: true })
    git(folder, 'init', '-q')
  }
  // An address with a password in it, as some people keep it.
  git(join(shop, 'api'), 'remote', 'add', 'origin', 'https://someone:gho_TESTSENTINEL@git.example.com/acme/api.git')
  git(join(shop, 'web'), 'remote', 'add', 'origin', 'git@github.com:acme/web.git')
  at.projects = [
    { id: 'shop', name: 'Shop', path: shop },
    { id: 'notes', name: 'Notes', path: notes },
  ]
  const facts = await gatherChatFacts('Russian')
  expect(facts).toMatchObject({ language: 'Russian', skills: join(at.root, 'home', 'skills'), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  expect(facts.projects).toEqual([
    {
      name: 'Shop',
      folder: shop,
      repositories: [
        { name: 'api', folder: join(shop, 'api'), remote: 'acme/api' },
        { name: 'web', folder: join(shop, 'web'), remote: 'acme/web' },
      ],
      githubLogin: 'shop-org',
      vendorAccounts: { 'Claude Code': 'work', Codex: 'the only account' },
    },
    // A Project the Harness does not know: its folder is its repository, and why there is no account is said.
    { name: 'Notes', folder: notes, repositories: [{ name: 'Notes', folder: notes, remote: null }], githubLogin: null, githubNote: expect.any(String) as unknown, vendorAccounts: { 'Claude Code': 'the only account', Codex: 'the only account' } },
  ])
  expect(JSON.stringify(facts)).not.toMatch(/TESTSENTINEL|a secret of the account/u)
})

it('reads the origin of the Project when the environment names another repository (worfy-polish 593)', async () => {
  const [shop, other] = [join(at.root, 'notes'), join(at.root, 'other')]
  for (const folder of [shop, other]) {
    mkdirSync(folder)
    git(folder, 'init', '-q')
    git(folder, 'remote', 'add', 'origin', `https://github.com/acme/${folder === shop ? 'mine' : 'other'}.git`)
  }
  at.projects = [{ id: 'notes', name: 'Notes', path: shop }]
  at.env = { GIT_DIR: join(other, '.git') }
  try {
    expect((await gatherChatFacts('English')).projects[0]?.repositories).toEqual([{ name: 'Notes', folder: shop, remote: 'acme/mine' }])
  } finally {
    at.env = {}
  }
})

it('names the folder of the skills only a Project has', async () => {
  at.projects = ['shop', 'notes'].map((name) => ({ id: name, name, path: join(at.root, name) }))
  const skills = join(at.root, 'profile', 'state', 'human-review', '.claude', 'skills')
  mkdirSync(join(skills, 'human-review'), { recursive: true })
  writeFileSync(join(skills, 'human-review', 'SKILL.md'), '---\nname: human-review\n---\n')
  expect((await gatherChatFacts('English')).projects.map((project) => project.privateSkills)).toEqual([skills, undefined])
})

it('names the Jira sites of the connectors with the switch of each, once worfy found any (worfy-polish 564)', async () => {
  at.projects = []
  // The app keeps the sites it read: this test begins with an app that read none.
  vi.resetModules()
  const { gatherChatFacts } = await import('../../src/main/assistant/session/facts-app')
  const { appJiraSites } = await import('../../src/main/assistant/sources/jira-sites-app')
  expect(await gatherChatFacts('English')).not.toHaveProperty('jiraSites')
  const sites = appJiraSites()
  sites.found('claude.ai Atlassian', [{ id: 'cloud-a', url: 'https://acme.atlassian.net' }, { id: 'cloud-b', url: 'https://birch.atlassian.net' }])
  sites.setOn('cloud-b', false)
  expect((await gatherChatFacts('English')).jiraSites).toEqual([
    { site: 'acme.atlassian.net', cloudId: 'cloud-a', connectors: ['claude.ai Atlassian'], on: true },
    { site: 'birch.atlassian.net', cloudId: 'cloud-b', connectors: ['claude.ai Atlassian'], on: false },
  ])
})
