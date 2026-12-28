// git that may start a filter of the repository, as git-lfs is one, runs in the login shell's environment (worfy-polish
// ticket 522): the filter is named by its program alone, and worfy opened from Finder has a PATH without it. Here the
// program lies in a folder that only the login shell's PATH holds, and the repository requires the filter.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changesGit, changesGitRunner } from '../../src/main/changes/git'
import { listChanges } from '../../src/main/changes/scopes'
import { ticketSubjects } from '../../src/main/changes/subjects'
import { treeFingerprint } from '../../src/main/gate/fingerprint'
import { appSaveSignal } from '../../src/main/product/save-signal'
import type * as Store from '../../src/main/projects/store'
import { removeTestTree } from '../remove'

const stand = vi.hoisted(() => ({ login: {} as Record<string, string | undefined>, repo: '', sent: [] as string[] }))
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(stand.login) }))
vi.mock('../../src/main/projects/store', async (original) => ({ ...(await original<typeof Store>()), projectStore: () => ({ get: () => ({ path: stand.repo }) }) }))
vi.mock('../../src/main/workflow/folder', () => ({ projectLayouts: () => ({ get: () => Promise.resolve({ mode: 'full', failed: false, finish: 'local-green', mainBranch: 'main' }) }) }))
vi.mock('../../src/main/agent/app-orchestrators', () => ({ sharedOrchestrators: () => ({ isUnattended: () => false, open: () => Promise.resolve({ sessionId: 's' }) }) }))
vi.mock('../../src/main/agent/app-registry', () => ({ sharedRegistry: () => ({ get: () => ({ send: (text: string) => void stand.sent.push(text) }) }) }))

const FILTER = 'worfy-demo-filter'
let dir: string

function git(...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'maintenance.auto=false', ...args], { cwd: stand.repo, encoding: 'utf8', env: stand.login as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-login-env-')))
  for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME']) vi.stubEnv(name, dir)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  // Not `bin` of the home folder: git for Windows puts that one on the PATH by itself.
  const bin = join(dir, 'login-only')
  mkdirSync(bin)
  writeFileSync(join(bin, FILTER), '#!/bin/sh\necho pointer\ncksum\n')
  chmodSync(join(bin, FILTER), 0o755)
  // On Windows the variable is `Path`: one name, or the program would read either.
  const path = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
  stand.login = { ...process.env, [path]: `${bin}${delimiter}${process.env[path] ?? ''}` }
  stand.repo = join(dir, 'repo')
  stand.sent = []
  mkdirSync(join(stand.repo, 'docs', 'product'), { recursive: true })
  git('init', '-q', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  git('config', `filter.${FILTER}.clean`, FILTER)
  git('config', `filter.${FILTER}.required`, 'true')
  writeFileSync(join(stand.repo, '.gitattributes'), `*.png filter=${FILTER}\n`)
  writeFileSync(join(stand.repo, 'docs', 'product', 'map.png'), 'one')
  git('add', '-A')
  git('commit', '-qm', 'first')
  git('checkout', '-q', '-b', 'demo/09')
  writeFileSync(join(stand.repo, 'docs', 'product', 'map.png'), 'another picture')
})

afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(dir)
})

describe('a repository whose filter only the PATH of the login shell finds', () => {
  it('Changes lists its files', async () => {
    const uncommitted = async (runner: typeof changesGit) => {
      const [subject] = await ticketSubjects([{ name: 'repo', path: stand.repo }], { epic: 'demo', num: 9 }, runner)
      const { error, files } = await listChanges({ subject: subject!, git: runner, facts: { mainBranch: 'main' }, workflowPrefix: null }, { kind: 'uncommitted' })
      return { error, files: files.map((file) => file.path) }
    }
    expect(await uncommitted(changesGit)).toEqual({ error: null, files: ['docs/product/map.png'] })
    // The same git in worfy's own environment: what the person saw.
    expect((await uncommitted(changesGitRunner())).error).toMatch(/failed/u)
  })

  it('a green gate counts its tree', async () => {
    const head = git('rev-parse', 'HEAD')
    expect(await treeFingerprint(stand.repo, head, stand.login as NodeJS.ProcessEnv)).toMatch(/^[0-9a-f]{40}$/u)
    expect(await treeFingerprint(stand.repo, head)).toBeNull()
  })

  it('a change of docs/product is compared with main before it goes to the Orchestrator', async () => {
    // An id of its own in each run: the app's signal remembers what it sent for a Project.
    expect(await appSaveSignal().signal(randomUUID())).toMatchObject({ kind: 'sent', files: [{ path: 'docs/product/map.png' }] })
    expect(stand.sent).toEqual([expect.stringContaining('docs/product/map.png')])
    // `git hash-object` runs the filter.
    expect(stand.sent[0]).not.toContain('Could not compare')
  })
})
