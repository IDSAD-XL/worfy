// git gets a minute to name the git folder of a Project (runGit). One that needs longer did not say that there is no
// repository: it is asked again, and the branches are watched (worfy-polish ticket 549).
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fullLayout } from '../../src/main/workflow/folder'
import { WorkflowWatcher } from '../../src/main/workflow/watch'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const seen = vi.hoisted(() => ({ paths: [] as string[], asks: 0, slow: 0 }))
vi.mock('chokidar', async (original) => {
  const real = await original<typeof import('chokidar')>()
  return {
    ...real,
    watch: (...args: Parameters<typeof real.watch>) => {
      seen.paths.push(...[args[0]].flat())
      return real.watch(...args)
    },
  }
})
vi.mock('../../src/main/workflow/main-ref', async (original) => {
  const real = await original<typeof import('../../src/main/workflow/main-ref')>()
  return {
    ...real,
    runGit: (cwd: string, args: readonly string[]) => {
      if (args.includes('--git-common-dir') && (seen.asks += 1) <= seen.slow) return Promise.reject(Object.assign(new Error('git was ended'), { code: null, killed: true, signal: 'SIGTERM' }))
      return real.runGit(cwd, [...args])
    },
  }
})

let dir: string
let repo: string

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-slow-git-')))
  repo = join(dir, 'repo')
  mkdirSync(repo)
  Object.assign(seen, { paths: [], asks: 0, slow: 2 })
})
afterEach(() => removeTestTree(dir))

const start = () =>
  WorkflowWatcher.start({
    root: repo,
    claudeHome: join(dir, 'home'),
    env: () => Promise.resolve({}),
    run: () => Promise.resolve(JSON.stringify({ ref: 'main', epics: [], tickets: [] })),
    layout: (at) => Promise.resolve(fullLayout(at)),
    refsWatch: 'chokidar',
    ticketsRootRetryMs: 5,
    onChange: () => undefined,
  })
const branches = (): string[] => seen.paths.map((path) => normalize(path)).filter((path) => path.startsWith(join(repo, '.git')))

it('a git that was too slow twice at the start is asked again, and the branches are watched', async () => {
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q'], { cwd: repo, stdio: 'ignore' })
  const watcher = await start()
  try {
    await vi.waitFor(() => expect(branches()).not.toEqual([]), { timeout: ms(10_000) })
    expect(seen.asks).toBe(3)
  } finally {
    await watcher.close()
  }
})
