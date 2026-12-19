// The GitHub access row of a Project and the honest gh-auth row (src/main/first-run/checks.ts, worfy-auth-check
// ticket 05), on the gh stand-in (test/fixtures/gh/gh-stub.mjs, as WORFY_GH names it): no account and one login
// with push → fixable with "Use <login>"; two logins with push → needs-user; an account gh has no login for →
// critical with Sign in…; 401; 404; no network and 5xx → unknown. "Use <login>" writes github.account through
// bin/profile-set (a recording stand-in here) and the row is ok after it. An organization's SAML SSO (ticket 06)
// → needs-user with Open link. A known token never reaches a row, a log line or an error, the SSO link never a log
// line. Nothing reaches GitHub, the machine's gh or the real Profile.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, posix, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FirstRunActions, type ActionDeps } from '../../src/main/first-run/actions'
import { githubAccessRow, githubAccessRows, githubAccessUnknown, runChecks, runTool, useLoginCandidate, type CheckDeps, type GithubAccessDeps, type GithubProject } from '../../src/main/first-run/checks'
import { HealthReports } from '../../src/main/first-run/health-reports'
import { ghRunner } from '../../src/main/github/prs'
import type { ProfileRun } from '../../src/main/workflow/profile'
import { checkState, firstRunReportSchema, type Check, type FirstRunReport } from '../../src/shared/ipc/first-run'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ghWorld, STUB_COMMAND, type StubAccount, type StubRepos } from './gh-world'

/**
 * A token shaped as gh's (`gho_` and 36 more), built here so that no token-shaped text sits in the source
 * (scripts/check-personal.mjs). The stand-in prints them in `gh auth token` and in every body of `api -i`.
 */
const shaped = (kind: 'o' | 'p', marker: string): string => [`gh${kind}`, marker.padEnd(36, '0')].join('_')
const ALICE: StubAccount = { login: 'alice', active: true, token: shaped('o', 'aliceLEAK') }
const BOB: StubAccount = { login: 'bob', token: shaped('o', 'bobLEAK') }
/** A token of the environment that GitHub never issued: 401. */
const BAD = shaped('p', 'badLEAK')
/** The password of a proxy URL in gh's line of a call that never ended: not token-shaped, only redactSecrets hides it. */
const PROXY_PASSWORD = 'proxyLEAK0000'
const SECRETS = [ALICE.token, BOB.token, BAD, PROXY_PASSWORD]

let root: string
let project: GithubProject

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-github-access-')))
  const folder = join(root, 'app')
  mkdirSync(folder)
  project = { id: 'p-alpha', name: 'alpha', root: folder, folders: [folder], repos: ['acme/app'] }
})

afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(root)
})

interface Setup {
  accounts: readonly StubAccount[]
  repos?: StubRepos
  /** The Profile's github.account; null — not set. */
  account?: string | null
  /** The reason readGithubAccount gives with no account. */
  reason?: string
  /** GH_TOKEN of gh's environment. */
  token?: string
  offline?: boolean
  /** Every `api` call prints GH_TOKEN and a proxy URL with a password to stderr and never ends: gh's time limit ends it. */
  hang?: boolean
  /** The origin of each folder of the Project, by its name; acme/app for any other. */
  origins?: Readonly<Record<string, string>>
  /** The X-GitHub-SSO header of `api -i repos/<owner>/<repo>`, by repository (sso.json of the stand-in). */
  sso?: Readonly<Record<string, string>>
}

/**
 * The origin slug of the folder that `git -C <folder> remote get-url origin` names, by the folder's last path
 * segment: split on both separators, as the folder is a native path — `D:\a\web` on Windows, `/tmp/web` elsewhere.
 */
function originOfFolder(args: readonly string[], origins: Readonly<Record<string, string>> = {}): string {
  const at = args.indexOf('-C')
  const name = at === -1 ? undefined : args[at + 1]?.split(/[\\/]/u).at(-1)
  return (name === undefined ? undefined : origins[name]) ?? 'acme/app'
}

/** The deps of the row on a stand-in world: gh, its environment, the account of the Profile and git with an origin on github.com. */
function world(setup: Setup): { deps: GithubAccessDeps; dir: string; profile: { account: string | null } } {
  const stub = ghWorld(join(root, `world-${Math.random().toString(36).slice(2)}`), { accounts: setup.accounts, repos: setup.repos ?? {} })
  if (setup.offline === true) writeFileSync(join(stub.dir, 'offline'), '')
  if (setup.hang === true) writeFileSync(join(stub.dir, 'hang-leak'), `http://worfy:${PROXY_PASSWORD}@proxy.invalid:3128`)
  if (setup.sso !== undefined) writeFileSync(join(stub.dir, 'sso.json'), JSON.stringify(setup.sso))
  const env = { ...process.env, GH_TOKEN: setup.token, GITHUB_TOKEN: undefined, GH_ENTERPRISE_TOKEN: undefined, GITHUB_ENTERPRISE_TOKEN: undefined, ...stub.env }
  const profile = { account: setup.account ?? null }
  const deps: GithubAccessDeps = {
    gh: ghRunner({ command: STUB_COMMAND, env: () => Promise.resolve(env), timeoutMs: setup.hang === true ? 1_500 : 15_000 }),
    ghEnv: () => Promise.resolve(env),
    account: () => Promise.resolve({ account: profile.account, reason: profile.account === null ? (setup.reason ?? 'the Profile has no github.account field (profile exit code 4)') : null }),
    git: (args) => {
      if (!args.includes('get-url')) return Promise.resolve('')
      return Promise.resolve(`https://github.com/${originOfFolder(args, setup.origins)}.git`)
    },
    platform: 'darwin',
  }
  return { deps, dir: stub.dir, profile }
}

async function rowOf(setup: Setup): Promise<Check> {
  const checked = await githubAccessRow(project, world(setup).deps)
  if (checked === null) throw new Error('no row')
  return checked
}

describe('GitHub access of a Project', () => {
  it('no github.account, one login with push to every repository: non-critical, fixable with "Use alice"', async () => {
    const checked = await rowOf({ accounts: [ALICE, BOB], repos: { 'acme/app': { alice: true, bob: false } } })
    expect(checked).toMatchObject({ id: 'github-access', group: 'Projects', project: { id: 'p-alpha', name: 'alpha' }, status: 'warn', severity: 'non-critical', opensFirstRun: false })
    expect(checked.detail).toContain('github.account is not set')
    expect(checked.actions).toEqual([{ id: 'use-login', label: 'Use alice', safe: true, login: 'alice' }])
    expect(checkState(checked)).toBe('fixable')
  })

  it('no github.account, two logins with push: needs-user, no button', async () => {
    const checked = await rowOf({ accounts: [ALICE, BOB], repos: { 'acme/app': { alice: true, bob: true } } })
    expect(checked).toMatchObject({ status: 'warn', severity: 'non-critical', actions: [] })
    expect(checkState(checked)).toBe('needs-user')
  })

  it('the one login with push is an Enterprise Managed User (name_shortcode): no "Use <login>", and the report stays valid', async () => {
    const managed: StubAccount = { login: 'octocat_acme', active: true, token: shaped('o', 'emuLEAK') }
    const checked = await rowOf({ accounts: [managed], repos: { 'acme/app': { octocat_acme: true } } })
    expect(checked).toMatchObject({ status: 'warn', severity: 'non-critical', actions: [] })
    expect(checked.hint).toContain('octocat_acme, the one login that may push, is a managed login')
    expect(firstRunReportSchema.safeParse({ checkedAt: new Date(0).toISOString(), checks: [checked] }).success).toBe(true)
  })

  it('a Project of two repositories: "Use <login>" only for a login that may push to both', async () => {
    const second = join(root, 'web')
    mkdirSync(second)
    project = { ...project, folders: [project.root, second], repos: ['acme/app', 'acme/web'] }
    const origins = { web: 'acme/web' }
    const pushToFirst = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true }, 'acme/web': { alice: false } }, origins })
    expect(pushToFirst).toMatchObject({ status: 'warn', actions: [] })
    const pushToBoth = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true }, 'acme/web': { alice: true } }, origins })
    expect(pushToBoth.actions).toEqual([{ id: 'use-login', label: 'Use alice', safe: true, login: 'alice' }])
  })

  it("the git stand-in finds a folder's origin by a Windows path as by a POSIX one", async () => {
    const { git } = world({ accounts: [], origins: { web: 'acme/web' } }).deps
    const originAt = (folder: string): Promise<string> => git(['-C', folder, 'remote', 'get-url', 'origin'])
    await expect(originAt(win32.join('D:\\a\\worfy', 'web'))).resolves.toBe('https://github.com/acme/web.git')
    await expect(originAt(posix.join('/tmp/worfy', 'web'))).resolves.toBe('https://github.com/acme/web.git')
    await expect(originAt(win32.join('D:\\a\\worfy', 'app'))).resolves.toBe('https://github.com/acme/app.git')
  })

  it('an account gh has no login for: critical, Sign in… with gh auth login', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, account: 'carol' })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical', command: 'gh auth login', actions: [{ id: 'gh-login', label: 'Sign in…' }] })
    expect(checked.detail).toContain('no gh login for carol')
    expect(checked.hint).toContain('sign in as carol')
  })

  it('the same with GH_TOKEN in the environment: gh auth login refuses then, so the command runs it without the variable', async () => {
    const checked = await rowOf({ accounts: [ALICE], account: 'carol', token: BAD })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical', actions: [], command: 'env -u GH_TOKEN -u GITHUB_TOKEN gh auth login' })
    expect(checked.hint).toContain('GH_TOKEN is set')
  })

  it('no github.account, GH_TOKEN of the environment does not work (401): critical, the variable named, Use alice and the command to remove it', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, token: BAD })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical', command: 'launchctl unsetenv GH_TOKEN' })
    expect(checked.detail).toBe('GH_TOKEN from the environment does not work (HTTP 401)')
    expect(checked.hint).toContain('GH_TOKEN comes from your environment')
    expect(checked.actions).toEqual([{ id: 'use-login', label: 'Use alice', safe: true, login: 'alice' }])
  })

  it('the account\'s own token does not work (401) with GH_TOKEN set: the command signs in without the variable, no Sign in…', async () => {
    const stale: StubAccount = { login: 'alice', active: true, token: shaped('o', 'staleLEAK') }
    const { deps } = world({ accounts: [stale], account: 'alice', token: BAD })
    // gh's keyring gives the account a token GitHub no longer takes.
    const checked = await githubAccessRow(project, { ...deps, gh: (args, cwd, extra, output) => deps.gh(args, cwd, args[0] === 'api' ? { ...extra, GH_TOKEN: BAD } : extra, output) })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical', actions: [], command: 'env -u GH_TOKEN -u GITHUB_TOKEN gh auth login' })
    expect(checked?.detail).toBe("the token of alice from gh's keyring does not work (HTTP 401)")
  })

  it('404: critical, no access to the repository as the account', async () => {
    const checked = await rowOf({ accounts: [ALICE, BOB], repos: { 'acme/app': { bob: true } }, account: 'alice' })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical' })
    expect(checked.detail).toBe('no access to acme/app as alice')
  })

  it('403 without a rate limit: critical, no access to the repository with the status, never ok', async () => {
    // GitHub refuses the account outright (another account's repository, access revoked): the row is red, not green.
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: 403 } }, account: 'alice' })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical' })
    expect(checked.detail).toBe('no access to acme/app (HTTP 403) as alice')
  })

  it('the account with access: ok with the login, the source of the token and the repository; GH_TOKEN of the environment does not apply', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, account: 'alice', token: BAD })
    expect(checked).toMatchObject({ status: 'ok', severity: 'critical', actions: [] })
    expect(checked.detail).toBe("alice · the token of alice from gh's keyring (GH_TOKEN of the environment does not apply here) · acme/app")
  })

  it('no network: unknown, non-critical, "Couldn\'t check"', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, account: 'alice', offline: true })
    expect(checked).toMatchObject({ status: 'unknown', severity: 'non-critical', actions: [] })
    expect(checked.detail).toMatch(/^Couldn't check: /u)
  })

  it('GitHub answers 503: unknown, never a failure', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: 503 } }, account: 'alice' })
    expect(checked).toMatchObject({ status: 'unknown', severity: 'non-critical', detail: "Couldn't check: GitHub answered HTTP 503" })
  })

  it('a Profile that does not read: the row says so, and offers no write', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, reason: 'the profile script failed with exit code 1' })
    expect(checked).toMatchObject({ status: 'warn', actions: [] })
    expect(checked.detail).toContain('the Profile could not be read (the profile script failed with exit code 1)')
  })

  it('never rejects: an account that cannot be read is unknown; a Project without a GitHub repository has no row', async () => {
    const { deps } = world({ accounts: [ALICE] })
    const broken = await githubAccessRow(project, { ...deps, account: () => Promise.reject(new Error('profile went away')) })
    expect(broken).toMatchObject({ status: 'unknown', detail: "Couldn't check: profile went away" })
    expect(await githubAccessRow({ ...project, repos: [] }, deps)).toBeNull()
    expect(await githubAccessRows([{ ...project, repos: [] }, project], deps)).toHaveLength(1)
    // What the app's re-check answers when it cannot even read the Project's repositories.
    expect(githubAccessUnknown({ id: project.id, name: project.name }, 'no layout')).toMatchObject({ status: 'unknown', severity: 'non-critical', opensFirstRun: false, detail: "Couldn't check: no layout" })
  })

  it('the one login with push is asked of the stored accounts, not of GH_TOKEN of the environment', async () => {
    const { deps } = world({ accounts: [ALICE, BOB], repos: { 'acme/app': { alice: true, bob: false } }, token: BOB.token })
    const asked: { args: readonly string[]; extra: Readonly<Record<string, string>> | undefined }[] = []
    const recording: GithubAccessDeps = { ...deps, gh: (args, cwd, extra, output) => (asked.push({ args, extra }), deps.gh(args, cwd, extra, output)) }
    expect(await useLoginCandidate(project, recording)).toBe('alice')
    // gh reads an empty variable as unset: the accounts are listed as gh stores them, each push asked with its own token.
    const status = asked.find((each) => each.args[0] === 'auth' && each.args[1] === 'status')
    expect(status?.extra).toMatchObject({ GH_TOKEN: '', GITHUB_TOKEN: '' })
    const push = asked.filter((each) => each.args[0] === 'api')
    expect(push.map((each) => each.extra?.GH_TOKEN)).toEqual(expect.arrayContaining([ALICE.token, BOB.token]))
  })
})

/** The SSO page the stand-in's X-GitHub-SSO names: an invented organization, a zeroed request id. */
const SSO_LINK = 'https://github.com/orgs/acme/sso?authorization_request=0000000000000000'

// An organization's SAML single sign-on (worfy-auth-check ticket 06). ticket 02's spike has not confirmed
// `partial-results` on the PR inbox's search, so the row reads the REST answer of each repository alone (spec, risks).
describe('GitHub access with SAML SSO', () => {
  it('SSO 403 as the account: critical, needs-user, the organization named, Open link with the page of X-GitHub-SSO', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, account: 'alice', sso: { 'acme/app': `required; url=${SSO_LINK}` } })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical', command: null })
    expect(checked.detail).toBe("GitHub refused: the token from gh's keyring for alice is not authorized for acme")
    expect(checked.hint).toBe('Authorize the token for acme')
    expect(checked.actions).toEqual([{ id: 'open-link', label: 'Open link', url: SSO_LINK }])
    expect(checkState(checked)).toBe('needs-user')
    // The row goes through the report's IPC contract as it is.
    expect(firstRunReportSchema.safeParse({ checkedAt: new Date(0).toISOString(), checks: [checked] }).success).toBe(true)
  })

  it('SSO 403 to GH_TOKEN of the environment: the variable named as the source, never its value', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, token: ALICE.token, sso: { 'acme/app': `required; url=${SSO_LINK}` } })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical', actions: [{ id: 'open-link', url: SSO_LINK }] })
    expect(checked.detail).toBe('GitHub refused: the token from GH_TOKEN is not authorized for acme')
  })

  it('a link of the header that is not GitHub\'s own https page is not offered: the row names the organization of the repository, no button', async () => {
    for (const url of ['http://github.com/orgs/acme/sso', 'https://github.com.evil.example/orgs/acme/sso', 'https://evil.example/orgs/acme/sso']) {
      const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, account: 'alice', sso: { 'acme/app': `required; url=${url}` } })
      expect(checked).toMatchObject({ status: 'fail', severity: 'critical', actions: [] })
      expect(checked.detail).toBe("GitHub refused: the token from gh's keyring for alice is not authorized for acme")
      expect(checked.hint).toBe('Authorize the token for acme: Configure SSO of the token on GitHub')
      expect(JSON.stringify(checked)).not.toContain('evil.example')
      expect(checkState(checked)).toBe('needs-user')
    }
  })

  it('`partial-results` on the answer of a repository the token reaches: ok, as without the header', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, account: 'alice', sso: { 'acme/app': 'partial-results; organizations=1001,1002' } })
    expect(checked).toMatchObject({ status: 'ok', severity: 'critical', actions: [] })
  })

  it('a 401 stays a token that does not work, though the repository has SSO', async () => {
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, token: BAD, sso: { 'acme/app': `required; url=${SSO_LINK}` } })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical' })
    expect(checked.detail).toBe('GH_TOKEN from the environment does not work (HTTP 401)')
  })
})

/** bin/profile-set as a recording stand-in: --read gives a fingerprint, --set takes the login into the "Profile". */
function profileSet(profile: { account: string | null }, calls: string[][]): (args: readonly string[]) => Promise<ProfileRun> {
  return (args) => {
    calls.push([...args])
    if (args.includes('--read')) return Promise.resolve({ code: 0, stdout: JSON.stringify({ fields: { 'github.account': profile.account }, fingerprint: 'f-1' }), stderr: '' })
    const value = JSON.parse(args[args.indexOf('--set') + 1] ?? '{}') as Record<string, string>
    profile.account = value['github.account'] ?? null
    return Promise.resolve({ code: 0, stdout: JSON.stringify({ fingerprint: 'f-2', warning: null }), stderr: '' })
  }
}

function actionsFor(deps: GithubAccessDeps, profile: { account: string | null }, calls: string[][], set = profileSet(profile, calls)): FirstRunActions {
  const report: FirstRunReport = { checks: [], checkedAt: new Date(0).toISOString() }
  const actionDeps: ActionDeps = {
    checks: () => Promise.resolve(report),
    confirm: () => Promise.reject(new Error('Use <login> asks no dialog')),
    env: () => Promise.resolve({}),
    homes: { harnessHome: join(root, 'harness'), claudeHome: join(root, 'claude') },
    installHarness: () => Promise.reject(new Error('not here')),
    projects: () => Promise.resolve([]),
    binDir: join(root, 'bin'),
    githubAccount: {
      candidate: async (projectId) => (projectId === project.id ? { root: project.root, name: project.name, login: await useLoginCandidate(project, deps) } : null),
      profileSet: set,
    },
  }
  return new FirstRunActions(actionDeps)
}

describe('"Use <login>"', () => {
  it('calls bin/profile-set --field github.account with that login, and the next check of the row is ok', async () => {
    const { deps, profile } = world({ accounts: [ALICE, BOB], repos: { 'acme/app': { alice: true, bob: false } }, token: BAD })
    const calls: string[][] = []
    const result = await actionsFor(deps, profile, calls).run('use-login', { projectId: project.id, login: 'alice' })
    expect(result).toMatchObject({ outcome: 'done', message: 'github.account of alpha is now alice' })
    expect(calls).toEqual([
      ['-C', project.root, '--field', 'github.account', '--read'],
      ['-C', project.root, '--field', 'github.account', '--expect', 'f-1', '--set', '{"github.account":"alice"}'],
    ])
    expect(await githubAccessRow(project, deps)).toMatchObject({ status: 'ok', severity: 'critical' })
  })

  it('two Projects with rows: the button of the second writes the Profile of the second only', async () => {
    const second = join(root, 'web')
    mkdirSync(second)
    const web: GithubProject = { id: 'p-beta', name: 'beta', root: second, folders: [second], repos: ['acme/web'] }
    const { deps } = world({ accounts: [ALICE, BOB], repos: { 'acme/app': { alice: true, bob: false }, 'acme/web': { alice: false, bob: true } } })
    const both = { ...deps, git: (args: readonly string[]) => Promise.resolve(args.includes(second) ? 'https://github.com/acme/web.git' : 'https://github.com/acme/app.git') }
    const rows = await githubAccessRows([project, web], both)
    expect(rows.map((each) => [each.project?.id, each.actions.map((button) => button.login)])).toEqual([
      ['p-alpha', ['alice']],
      ['p-beta', ['bob']],
    ])
    const calls: string[][] = []
    const profiles: Record<string, { account: string | null }> = { [project.root]: { account: null }, [second]: { account: null } }
    const set = (args: readonly string[]): Promise<ProfileRun> => profileSet(profiles[args[1] ?? ''] ?? { account: null }, calls)(args)
    const byId = { [project.id]: project, [web.id]: web }
    const actions = new FirstRunActions({
      checks: () => Promise.resolve({ checks: [], checkedAt: new Date(0).toISOString() }),
      confirm: () => Promise.reject(new Error('Use <login> asks no dialog')),
      env: () => Promise.resolve({}),
      homes: { harnessHome: join(root, 'harness'), claudeHome: join(root, 'claude') },
      installHarness: () => Promise.reject(new Error('not here')),
      projects: () => Promise.resolve([]),
      binDir: join(root, 'bin'),
      githubAccount: {
        candidate: async (projectId) => {
          const found = byId[projectId]
          return found === undefined ? null : { root: found.root, name: found.name, login: await useLoginCandidate(found, both) }
        },
        profileSet: set,
      },
    })
    expect(await actions.run('use-login', { projectId: 'p-beta', login: 'bob' })).toMatchObject({ outcome: 'done', message: 'github.account of beta is now bob' })
    expect(calls.map((each) => each[1])).toEqual([second, second])
    expect(profiles).toEqual({ [project.root]: { account: null }, [second]: { account: 'bob' } })
  })

  it('writes nothing for a login that is no longer the one with push, or for another Project', async () => {
    const { deps, profile } = world({ accounts: [ALICE, BOB], repos: { 'acme/app': { alice: true, bob: true } } })
    const calls: string[][] = []
    const actions = actionsFor(deps, profile, calls)
    expect(await actions.run('use-login', { projectId: project.id, login: 'alice' })).toMatchObject({ outcome: 'failed' })
    expect(await actions.run('use-login', { projectId: 'p-other', login: 'alice' })).toMatchObject({ outcome: 'failed' })
    expect(await actions.run('use-login', { projectId: project.id })).toMatchObject({ outcome: 'failed' })
    expect(calls).toEqual([])
    expect(profile.account).toBeNull()
  })

  it('a Profile changed between --read and --set is not written over', async () => {
    const { deps, profile } = world({ accounts: [ALICE], repos: { 'acme/app': { alice: true } } })
    const changed = (args: readonly string[]): Promise<ProfileRun> =>
      Promise.resolve(args.includes('--read') ? { code: 0, stdout: '{"fingerprint":"f-1"}', stderr: '' } : { code: 5, stdout: '', stderr: 'profile-set: changed' })
    const conflict = actionsFor(deps, profile, [], changed)
    expect(await conflict.run('use-login', { projectId: project.id, login: 'alice' })).toMatchObject({ outcome: 'failed', message: 'the Profile changed while it was written: check again' })
  })

  it('a --set that fails for another reason is a failure with its exit code, never "is now"', async () => {
    const { deps, profile } = world({ accounts: [ALICE], repos: { 'acme/app': { alice: true } } })
    const broken = (args: readonly string[]): Promise<ProfileRun> =>
      Promise.resolve(args.includes('--read') ? { code: 0, stdout: '{"fingerprint":"f-1"}', stderr: '' } : { code: 1, stdout: '', stderr: 'profile-set: cannot commit' })
    expect(await actionsFor(deps, profile, [], broken).run('use-login', { projectId: project.id, login: 'alice' })).toMatchObject({ outcome: 'failed', message: 'bin/profile-set --set failed (exit 1): profile-set: cannot commit' })
  })
})

/** The stand-in's script itself: the checks run a `.mjs` under worfy's own Node, with no node on the PATH needed. */
const STUB_SCRIPT = join(import.meta.dirname, '..', 'fixtures', 'gh', 'gh-stub.mjs')

/** The checks with every tool missing but gh, which is the stand-in: only the gh rows answer. */
function ghOnly(dir: string, token: string | undefined): CheckDeps {
  const stub = { GH_STUB_DIR: dir, GH_STUB_LOG: join(dir, 'calls.jsonl') }
  const isStub = (name: string, args: readonly string[]): boolean => args[0] === STUB_SCRIPT
  return {
    // With the node that runs the `.mjs` when the tests are not under Electron (scriptRunner: `node`); no other tool runs (probes).
    env: { PATH: [dirname(scriptNode()), ...(process.env.PATH ?? '').split(delimiter)].join(delimiter), HOME: root },
    gh: { command: STUB_SCRIPT, env: { ...stub, ...(token === undefined ? {} : { GH_TOKEN: token }) } },
    scriptEnv: () => Promise.resolve({}),
    bundledClaudeCodeVersion: null,
    accountInfo: () => Promise.resolve({}),
    harness: () => Promise.reject(new Error('no Harness here')),
    legacyHarness: () => false,
    homes: { harnessHome: join(root, 'harness'), claudeHome: join(root, 'claude') },
    projects: () => Promise.resolve([]),
    system: { platform: 'darwin', release: '24.6.0', arch: 'arm64' },
    probes: {
      run: (name, args, env, ms, cwd) => (isStub(name, args) ? runTool(name, args, env, ms, { cwd }) : Promise.resolve({ code: null, stdout: '', stderr: '', missing: true })),
      exists: () => false,
    },
  }
}

async function ghAuthRow(setup: { accounts: readonly StubAccount[]; token?: string }): Promise<Check> {
  const { dir } = world({ accounts: setup.accounts })
  const report = await runChecks(ghOnly(dir, setup.token))
  const found = report.checks.find((check) => check.id === 'gh-auth')
  if (found === undefined) throw new Error('no gh-auth row')
  return found
}

describe('gh-auth names the source of the token', () => {
  it('GH_TOKEN that works: ok, the stored account and the variable that overrides it', async () => {
    const checked = await ghAuthRow({ accounts: [ALICE], token: ALICE.token })
    expect(checked.status).toBe('ok')
    expect(checked.detail).toBe('alice (keyring), GH_TOKEN from the environment (alice) overrides it')
  })

  it('GH_TOKEN that does not work: fail, though a stored account works — gh exits 1', async () => {
    const checked = await ghAuthRow({ accounts: [ALICE], token: BAD })
    expect(checked).toMatchObject({ status: 'fail', command: 'launchctl unsetenv GH_TOKEN' })
    expect(checked.detail).toBe('the token in GH_TOKEN from the environment does not work; it overrides alice (keyring)')
  })

  it('the keyring alone: ok as before', async () => {
    const checked = await ghAuthRow({ accounts: [ALICE] })
    expect(checked).toMatchObject({ status: 'ok', detail: 'github.com: alice' })
  })
})

describe('no token reaches a row, a log line or an error', () => {
  it('the rows, the merged report, the action messages and the console of every case above hold none of the known tokens', async () => {
    const printed: unknown[] = []
    for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(args))
    const cases: Setup[] = [
      { accounts: [ALICE, BOB], repos: { 'acme/app': { alice: true, bob: false } } },
      { accounts: [ALICE], repos: { 'acme/app': { alice: true } }, token: BAD },
      { accounts: [ALICE], repos: { 'acme/app': { bob: true } }, account: 'alice' },
      { accounts: [ALICE], repos: { 'acme/app': { alice: 503 } }, account: 'alice' },
      { accounts: [ALICE], account: 'carol', token: BAD },
      { accounts: [ALICE], account: 'alice', offline: true },
      // gh that never ends: its time limit rejects with the first line of its stderr (ghRunner), GH_TOKEN and a proxy password in it.
      { accounts: [ALICE], account: 'alice', hang: true },
      { accounts: [ALICE], repos: { 'acme/app': { alice: true } }, hang: true },
      // SSO (ticket 06): the stand-in prints the token in the body and the link on gh's stderr.
      { accounts: [ALICE], repos: { 'acme/app': { alice: true } }, account: 'alice', sso: { 'acme/app': `required; url=${SSO_LINK}` } },
      { accounts: [ALICE], repos: { 'acme/app': { alice: true } }, token: ALICE.token, sso: { 'acme/app': `required; url=${SSO_LINK}` } },
    ]
    const seen: unknown[] = []
    for (const setup of cases) {
      const { deps, profile } = world(setup)
      const health = new HealthReports()
      health.registerNetworkRows(() => githubAccessRows([project], deps))
      health.registerRecheck('github-access', () => githubAccessRow(project, deps))
      await health.checkNetwork()
      // A feature that let a token slip into its reason: the report redacts it.
      health.reportFailure('github-access', { id: project.id, name: project.name }, `gh failed with ${ALICE.token}`, 'Open Health check')
      seen.push(health.current())
      seen.push(await actionsFor(deps, profile, []).run('use-login', { projectId: project.id, login: 'alice' }))
      seen.push(await actionsFor(deps, profile, []).run('use-login', { projectId: project.id, login: 'bob' }))
    }
    seen.push(await ghAuthRow({ accounts: [ALICE], token: BAD }), await ghAuthRow({ accounts: [ALICE], token: ALICE.token }))
    const everything = JSON.stringify([seen, printed])
    expect(everything).toContain('github-access')
    // The stand-in did print them to the rows' gh: in `gh auth token` and in the body of `api -i`.
    const { deps } = world({ accounts: [ALICE], repos: { 'acme/app': { alice: true } }, token: BAD })
    expect(await deps.gh(['auth', 'token', '-u', 'alice'], project.root)).toContain(ALICE.token)
    const body = await deps.gh(['api', '-i', 'repos/acme/app'], project.root, {}, 'all').catch((error: unknown) => (error as { output?: string }).output ?? '')
    expect(body).toContain(ALICE.token)
    expect(body).toContain(BAD)
    const hung = world({ accounts: [ALICE], account: 'alice', hang: true }).deps
    const refusal = await hung.gh(['api', '-i', 'repos/acme/app'], project.root, { GH_TOKEN: ALICE.token }, 'all').then(
      () => '',
      (error: unknown) => String(error),
    )
    expect(refusal).toContain(ALICE.token)
    expect(refusal).toContain(PROXY_PASSWORD)
    // The row of that refusal itself, before a feature's failure replaces it in the report.
    const hungRow = await githubAccessRow(project, hung)
    expect(hungRow).toMatchObject({ status: 'unknown', severity: 'non-critical' })
    expect(hungRow?.detail).toContain('proxyconnect tcp')
    for (const secret of SECRETS) expect(JSON.stringify([everything, hungRow])).not.toContain(secret)
    // The SSO link is no secret: the row's button carries it. It never goes to a log line (spec, risks).
    expect(JSON.stringify(seen)).toContain(SSO_LINK)
    const sso = world({ accounts: [ALICE], account: 'alice', sso: { 'acme/app': `required; url=${SSO_LINK}` } }).deps
    const refused = await sso.gh(['api', '-i', 'repos/acme/app'], project.root, { GH_TOKEN: ALICE.token }, 'all').catch((error: unknown) => (error as { output?: string }).output ?? '')
    expect(refused).toContain(`Authorize in your web browser:  ${SSO_LINK}`)
    expect(refused).toContain(ALICE.token)
    expect(JSON.stringify(printed)).not.toContain('authorization_request')
  })
})
