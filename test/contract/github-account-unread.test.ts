// A Profile that could not be read (bin/profile gave no answer, or failed) does not make gh's own account read GitHub in
// the place of the Project's (worfy-polish 429), in the app's own wiring: the PR search (src/main/ipc/pr-search.ts), the
// files Viewed on github.com at Start review (src/main/ipc/pr-review.ts) and a pull request in Changes
// (src/main/ipc/changes.ts). The PR inbox, the PR badges and the gate queue have the same in their own files.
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
  vi.doMock('electron', () => ({ app: { on: () => undefined, getPath: () => base }, BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null } }))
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

describe.each(PLACES)('%s', (_name, read) => {
  it.each<[string, ProfileRun, string]>([
    ['no answer in time', { code: null, stdout: '', stderr: '' }, 'the profile script did not answer within 15 s'],
    ['a script that failed', { code: 1, stdout: '', stderr: 'registry is broken\n' }, 'the profile script failed with exit code 1: registry is broken'],
  ])('a Profile that could not be read (%s): gh is not run, and the answer says why', async (_case, profile, why) => {
    const { gh, root } = app(profile)
    expect(await read(root)).toContain(`GitHub account could not be read from its Profile: ${why}`)
    expect(gh.calls()).toEqual([])
  })

  it.each<[string, ProfileRun]>([
    ['a Profile without the field', { code: 4, stdout: '', stderr: 'no such field\n' }],
    ['a Project without a Profile', { code: 3, stdout: '', stderr: 'not registered\n' }],
  ])("%s: gh runs as its own account, as before", async (_case, profile) => {
    const { gh, root } = app(profile)
    expect(await read(root)).not.toContain('could not be read from its Profile')
    expect(gh.calls().map((args) => args[0])).toContain('api')
    expect(gh.calls().filter((args) => args[0] === 'auth')).toEqual([])
  })

  it('a Profile that names an account: gh runs with its token', async () => {
    const { gh, root } = app({ code: 0, stdout: `${ME}\n`, stderr: '' })
    await read(root)
    expect(gh.calls()[0]).toEqual(['auth', 'token', '-u', ME])
    expect(gh.calls().map((args) => args[0])).toContain('api')
  })
})
