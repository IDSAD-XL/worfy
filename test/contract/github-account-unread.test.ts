// A Profile that could not be read (bin/profile gave no answer, or failed) does not make gh's own account read GitHub in
// the place of the Project's (worfy-polish 429), in the app's own wiring: the PR search (src/main/ipc/pr-search.ts), the
// files Viewed on github.com at Start review (src/main/ipc/pr-review.ts) and a pull request in Changes
// (src/main/ipc/changes.ts); and (worfy-polish 460) the token of a Codex Session (src/main/vendors/codex/session.ts), the
// gh account of a GitHub Integration (src/main/ipc/integrations.ts) and the Profile of a Run's timeline
// (src/main/ipc/runs.ts). The PR inbox, the PR badges, the gate queue, the review offer and the Code stories have the
// same in their own files.
// gh is the stand-in, bin/profile a canned answer; owners, repositories and logins are invented.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProfileRun, ReadProfileOptions } from '../../src/main/workflow/profile'
import type { IpcMainLike } from '../../src/main/ipc/index'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { PrSearchResult } from '../../src/shared/ipc/pr-search'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ghWorld, type GhWorld } from './gh-world'

const ME = 'dev-me'
const REPO = 'demo-org/api'
const MOCKED = ['electron', '../../src/main/harness/script-env', '../../src/main/workflow/profile', '../../src/main/projects/store', '../../src/main/workflow/folder']

const temps: string[] = []
afterEach(() => {
  for (const path of MOCKED) vi.doUnmock(path)
  vi.unstubAllEnvs()
  vi.resetModules()
  for (const dir of temps.splice(0)) removeTestTree(dir)
})

/** The app's modules over one Project, with bin/profile answering `answer` for `github.account` and gh the stand-in. */
function app(answer: ProfileRun): { gh: GhWorld; root: string } {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-account-unread-')))
  temps.push(base)
  const root = join(base, 'project')
  mkdirSync(root)
  // The registry bin/profile reads is there: a Harness without one names no account.
  const config = join(base, 'config.json')
  writeFileSync(config, '{}')
  const gh = ghWorld(join(base, 'gh'), { accounts: [{ login: ME, token: 'tok-me' }] })
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) vi.stubEnv(name, undefined)
  for (const [name, value] of Object.entries(gh.env)) vi.stubEnv(name, value)
  vi.stubEnv('WORFY_GH', gh.command)
  vi.resetModules()
  vi.doMock('electron', () => ({ app: { on: () => undefined, getPath: () => base, getAppPath: () => base, getVersion: () => '9.9.9', isPackaged: false }, BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null } }))
  vi.doMock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve({ CLAUDE_GATE_CONFIG: config }) }))
  vi.doMock('../../src/main/workflow/profile', async (importOriginal) => {
    const real = await importOriginal<typeof import('../../src/main/workflow/profile')>()
    return { ...real, readGithubAccount: (options: ReadProfileOptions) => real.readGithubAccount({ ...options, run: () => Promise.resolve(answer) }) }
  })
  vi.doMock('../../src/main/projects/store', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    projectStore: () => ({ list: () => [{ id: 'p', path: root }], get: () => ({ id: 'p', path: root }), dataDir: () => join(base, 'data') }),
  }))
  vi.doMock('../../src/main/workflow/folder', async (importOriginal) => ({ ...(await importOriginal<object>()), projectLayouts: () => ({ get: () => Promise.resolve({ root, repos: [], ticketsRoot: join(root, '.scratch') }) }) }))
  return { gh, root }
}

/** Calls a channel of the app's module at `path`, loaded now. */
async function call<T>(file: string, load: () => Promise<{ default: unknown }>, channel: string, input: unknown): Promise<IpcResult<T>> {
  const { appUrlMatcher, registerIpc } = await import('../../src/main/ipc/index')
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  const ipc: IpcMainLike = { handle: (name, listener) => void handlers.set(name, listener) }
  const module = (await load()).default
  await registerIpc(ipc, { modules: { [file]: async () => module as never }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
  return (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<T>
}

const PLACES: [string, (root: string) => Promise<string>][] = [
  [
    'the PR search',
    async () => {
      const answer = await call<PrSearchResult>('./pr-search.ts', () => import('../../src/main/ipc/pr-search'), 'prSearch.run', { projectId: 'p', text: 'is:open', scope: 'github', cursor: null })
      return JSON.stringify(answer)
    },
  ],
  [
    'the files Viewed on github.com',
    async (root) => {
      const { projectGithub } = await import('../../src/main/ipc/pr-review')
      const { viewedOnGithub } = await import('../../src/main/github/pr-review-draft')
      return viewedOnGithub(projectGithub(root), REPO, 7).then(
        (viewed) => JSON.stringify(viewed),
        (error: unknown) => String(error),
      )
    },
  ],
  [
    'a pull request in Changes',
    async () => {
      const subject = { kind: 'pr', repo: REPO, number: 7, headOid: 'a'.repeat(40), baseOid: 'b'.repeat(40) }
      return JSON.stringify(await call('./changes.ts', () => import('../../src/main/ipc/changes'), 'changes.list', { projectId: 'p', subject, scope: { kind: 'all' } }))
    },
  ],
]

const UNREAD: [string, ProfileRun, string][] = [
  ['no answer in time', { code: null, stdout: '', stderr: '' }, 'the profile script did not answer within 15 s'],
  ['a script that failed', { code: 1, stdout: '', stderr: 'registry is broken\n' }, 'the profile script failed with exit code 1: registry is broken'],
]
const NO_ACCOUNT: [string, ProfileRun][] = [
  ['a Profile without the field', { code: 4, stdout: '', stderr: 'no such field\n' }],
  ['a Project without a Profile', { code: 3, stdout: '', stderr: 'not registered\n' }],
]
const NAMED: ProfileRun = { code: 0, stdout: `${ME}\n`, stderr: '' }

describe.each(PLACES)('%s', (_name, read) => {
  it.each(UNREAD)('a Profile that could not be read (%s): gh is not run, and the answer says why', async (_case, profile, why) => {
    const { gh, root } = app(profile)
    expect(await read(root)).toContain(`GitHub account could not be read from its Profile: ${why}`)
    expect(gh.calls()).toEqual([])
  })

  it.each(NO_ACCOUNT)("%s: gh runs as its own account, as before", async (_case, profile) => {
    const { gh, root } = app(profile)
    expect(await read(root)).not.toContain('could not be read from its Profile')
    expect(gh.calls().map((args) => args[0])).toContain('api')
    expect(gh.calls().filter((args) => args[0] === 'auth')).toEqual([])
  })

  it('a Profile that names an account: gh runs with its token', async () => {
    const { gh, root } = app(NAMED)
    await read(root)
    expect(gh.calls()[0]).toEqual(['auth', 'token', '-u', ME])
    expect(gh.calls().map((args) => args[0])).toContain('api')
  })
})

describe('GH_TOKEN of a Codex Session', () => {
  const tokenOf = async (root: string): Promise<string | null> => {
    const { appServerOptions } = await import('../../src/main/vendors/codex/session')
    return (await appServerOptions()).ghToken!(root)
  }

  // The Session then says so in its transcript and in Health check (test/contract/codex-session-gh-token.test.ts).
  it.each(UNREAD)('a Profile that could not be read (%s): no token, for that reason, and gh is not run', async (_case, profile, why) => {
    const { gh, root } = app(profile)
    await expect(tokenOf(root)).rejects.toThrow(`GitHub account could not be read from its Profile: ${why}`)
    expect(gh.calls()).toEqual([])
  })

  it.each(NO_ACCOUNT)('%s: none, and nothing is wrong', async (_case, profile) => {
    const { gh, root } = app(profile)
    expect(await tokenOf(root)).toBeNull()
    expect(gh.calls()).toEqual([])
  })

  it('a Profile that names an account: its token', async () => {
    const { root } = app(NAMED)
    expect(await tokenOf(root)).toBe('tok-me')
  })

  /** The step of the GitHub access row after a Session at `root` started without the token. */
  const stepAfter = async (root: string): Promise<string> => {
    const { appServerOptions } = await import('../../src/main/vendors/codex/session')
    const { healthReports } = await import('../../src/main/first-run/health-reports')
    const told = vi.spyOn(healthReports(), 'reportFailure').mockImplementation(() => undefined)
    const options = await appServerOptions()
    const error: unknown = await options.ghToken!(root).then(
      () => null,
      (reason: unknown) => reason,
    )
    options.githubFailure!(root, (error as Error).message, error)
    await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(1))
    return told.mock.calls[0]![3]
  }

  it('the GitHub access row tells to repair a Profile that could not be read, and to sign gh in when gh has no login', async () => {
    expect(await stepAfter(app(UNREAD[1]![1]).root)).toBe("Repair the Project's Profile, then start the Codex Session again")
    expect(await stepAfter(app({ code: 0, stdout: 'no-login\n', stderr: '' }).root)).toBe("Sign gh in as the Project's GitHub account, then start the Codex Session again")
  })

  // The advice of the same row by the cause (test/contract/health-github-access.test.ts), worfy-polish ticket 481.
  it.each([
    ['no answer in time', UNREAD[0]![1], 'The Harness script took too long: a busy machine or a slow disk; start the Codex Session again'],
    ['no node', { code: 127, stdout: '', stderr: 'env: node: No such file or directory\n' }, 'Put node on the PATH of your login shell, then start the Codex Session again'],
    ['a script that crashed', { code: 1, stdout: '', stderr: 'TypeError: x is not a function\n' }, 'Install the Harness plugin again, or report what the script says'],
  ])('a Profile that could not be read (%s): the GitHub access row gives the advice for that cause', async (_case, profile, step) => {
    expect(await stepAfter(app(profile).root)).toBe(step)
  })
})

describe("the gh account's token for a GitHub Integration", () => {
  const ask = (channel: string, input: unknown): Promise<IpcResult<unknown>> => call('./integrations.ts', () => import('../../src/main/ipc/integrations'), channel, input)
  let count = 0
  /** An Integration of a service on this computer, under a name of its own; adding it asks the service nothing. */
  const added = async (): Promise<string> => {
    const answer = await ask('integrations.add', { projectId: 'p', service: 'custom', label: `unread ${String(++count)}`, auth: 'bearer', transport: { kind: 'http', url: 'http://127.0.0.1:9/mcp' } })
    if (!answer.ok) throw new Error(answer.error)
    return (answer.value as { integration: { id: string } }).integration.id
  }

  it.each(UNREAD)('a Profile that could not be read (%s): the offer and the sign-in fail for that reason, not as a Project without an account', async (_case, profile, why) => {
    const { gh } = app(profile)
    const id = await added()
    const failed = { ok: false, error: expect.stringContaining(`GitHub account could not be read from its Profile: ${why}`) as unknown }
    expect(await ask('integrations.ghOffer', { projectId: 'p' })).toEqual(failed)
    expect(await ask('integrations.ghSignIn', { projectId: 'p', id })).toEqual(failed)
    expect(gh.calls()).toEqual([])
  })

  it.each(NO_ACCOUNT)('%s: no offer, as before', async (_case, profile) => {
    app(profile)
    expect(await ask('integrations.ghOffer', { projectId: 'p' })).toEqual({ ok: true, value: { offer: null } })
  })

  it('a Profile that names an account: its token is offered', async () => {
    app(NAMED)
    expect(await ask('integrations.ghOffer', { projectId: 'p' })).toMatchObject({ ok: true, value: { offer: { account: ME } } })
  })
})

describe("the Profile of a Run's timeline and of a Ticket's path", () => {
  const profileOf = async (root: string) => (await import('../../src/main/ipc/runs')).appProfile(root)

  it.each(UNREAD)('a Profile that could not be read (%s): the account is unread, with the reason', async (_case, profile, why) => {
    const { root } = app(profile)
    expect(await profileOf(root)).toMatchObject({ account: null, accountUnread: expect.stringContaining(`GitHub account could not be read from its Profile: ${why}`) as unknown })
  })

  it.each(NO_ACCOUNT)('%s: no account, and it is not unread', async (_case, profile) => {
    const { root } = app(profile)
    const read = await profileOf(root)
    expect(read.account).toBeNull()
    expect(read).not.toHaveProperty('accountUnread')
  })

  it('a token the script let slip into its stderr does not reach the reason', async () => {
    const token = `ghp_${'Ab3'.repeat(12)}`
    const { root } = app({ code: 1, stdout: '', stderr: `cannot clone with ${token}\n` })
    const { accountUnread } = await profileOf(root)
    expect(accountUnread).toContain('cannot clone with [redacted]')
    expect(accountUnread).not.toContain(token)
  })

  it('reads its three parts at once: a script that hangs holds the timelines for one time limit, not three', async () => {
    const { root } = app(NAMED)
    const started: string[] = []
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const after = async <T>(part: string, answer: T): Promise<T> => {
      started.push(part)
      await held
      return answer
    }
    vi.doMock('../../src/main/workflow/profile', async (importOriginal) => ({
      ...(await importOriginal<object>()),
      readPipelineProfile: () => after('pipeline', { ok: false, reason: 'no answer' }),
      readGithubAccount: () => after('account', { account: ME, reason: null }),
      profileRunner: () => () => after('gate', { code: 4, stdout: '', stderr: '' }),
    }))
    const reading = profileOf(root)
    try {
      await vi.waitFor(() => expect([...started].sort()).toEqual(['account', 'gate', 'pipeline']))
    } finally {
      release()
    }
    expect(await reading).toMatchObject({ account: ME, crossMachineGate: null, reason: 'no answer' })
  })

  // worfy-polish tickets 500, 503, 509: the local merge of a Ticket without a PR is looked for in this branch, named as the Profile writes it (mainBranch of main-ref.ts reads it).
  it.each([
    ['origin/master', 'origin/master'],
    ['trunk', 'trunk'],
    [undefined, undefined],
  ])('the main branch by `worktree.base` (%s): %s', async (base, name) => {
    const { root } = app(NAMED)
    vi.doMock('../../src/main/workflow/profile', async (importOriginal) => {
      const real = await importOriginal<typeof import('../../src/main/workflow/profile')>()
      const stdout = JSON.stringify({ _resolved: { name: 'shop', mode: 'full', repos: [] }, ...(base === undefined ? {} : { worktree: { base } }) })
      return {
        ...real,
        readPipelineProfile: (options: ReadProfileOptions) => real.readPipelineProfile({ ...options, run: () => Promise.resolve({ code: 0, stdout, stderr: '' }) }),
        readGithubAccount: () => Promise.resolve({ account: ME, reason: null }),
        profileRunner: () => () => Promise.resolve({ code: 4, stdout: '', stderr: '' }),
      }
    })
    const read = await profileOf(root)
    expect(read.name).toBe('shop')
    expect(read.mainBranch).toBe(name)
  })

  it('a Profile that names an account: that one', async () => {
    const { root } = app(NAMED)
    const read = await profileOf(root)
    expect(read.account).toBe(ME)
    expect(read).not.toHaveProperty('accountUnread')
  })
})
