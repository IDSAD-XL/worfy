// The folder of `data` of an `app` Check recipe (worfy-guided-acceptance ticket 06, src/main/acceptance/recipe-data.ts) over a
// real temporary git repository without a remote. In Full mode it is read from git objects of the commit the recipe was
// read at, never from the Project folder; in Silent mode from the disk. What git cannot hold on every system (a name with a
// backslash) is said by a stand-in for the listing.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readData } from '../../src/main/acceptance/recipe-data'
import { evidenceGit } from '../../src/main/images/stores'
import type { ProjectLayout } from '../../src/main/workflow/folder'
import type { RefGitRunner } from '../../src/main/workflow/main-ref'
import { RECIPE_DATA_BYTES, RECIPE_DATA_FILES } from '../../src/shared/acceptance/recipe'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined, getPath: () => tmpdir() }, BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null } }))

let scratch: string
let root: string
let ticketsRoot: string

const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()
const put = (name: string, content: string): void => {
  const file = join(ticketsRoot, 'shop', 'checks', 'data', 'sample', name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}
function commitAll(): string {
  git('add', '-A', '--force')
  git('commit', '-q', '-m', 'x')
  const sha = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', sha)
  return sha
}
const layout = (): ProjectLayout => ({ root, mode: 'full', ticketsRoot, workflowFolder: root, base: 'main', failed: false }) as unknown as ProjectLayout
const read = (commit: string | null, over: { git?: RefGitRunner; data?: string; session?: string } = {}) =>
  readData({ layout: () => Promise.resolve(layout()), ...(over.git === undefined ? {} : { git: over.git }) }, root, 'shop', { data: over.data ?? 'data/sample', open: over.session === undefined ? { view: 'canvas' } : { view: 'session', session: over.session } }, commit)

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-recipe-data-')))
  root = join(scratch, 'repo')
  ticketsRoot = join(root, '.scratch')
  mkdirSync(root)
  git('init', '-q', '-b', 'main')
  put('project/README.md', '# Sample\n')
  put('project/.gitignore', 'dist\n')
  put('sessions.json', JSON.stringify({ version: 1, sessions: [{ title: 'Orchestrator', kind: 'orchestrator' }] }))
})
afterEach(() => removeTestTree(scratch))

const names = async (reading: ReturnType<typeof read>): Promise<string[]> => [...(await reading).files.keys()].sort()

describe('the data of an app recipe', () => {
  it('comes from the commit the recipe was read at, whatever the folder holds now', async () => {
    const commit = commitAll()
    put('project/README.md', '# Changed\n')
    put('project/new.md', 'not merged\n')
    const { files, data } = await read(commit)
    expect([...files.keys()].sort()).toEqual(['project/.gitignore', 'project/README.md', 'sessions.json'])
    expect(Buffer.from(files.get('project/README.md')!).toString()).toBe('# Sample\n')
    expect(data.sessions).toEqual([{ title: 'Orchestrator', kind: 'orchestrator', lines: [] }])
  })

  it('comes from the disk in Silent mode', async () => {
    put('project/new.md', 'mine\n')
    expect(await names(read(null))).toEqual(['project/.gitignore', 'project/README.md', 'project/new.md', 'sessions.json'])
  })

  it('is none for a recipe that names none', async () => {
    const { files, data } = await readData({ layout: () => Promise.reject(new Error('not asked')) }, root, 'shop', { data: null, open: { view: 'canvas' } }, 'abcdef1')
    expect(files.size).toBe(0)
    expect(data.sessions).toEqual([])
  })

  it('that is not there, or not merged, is said', async () => {
    const commit = commitAll()
    await expect(read(commit, { data: 'data/other' })).rejects.toThrow('the data of the recipe is not in the main branch')
    await expect(read(null, { data: 'data/other' })).rejects.toThrow('the data of the recipe is not there')
    await expect(read(commit, { data: '../../other/checks/data' })).rejects.toThrow('outside checks/')
  })

  it('without the Session the recipe opens is said', async () => {
    await expect(read(commitAll(), { session: 'Another' })).rejects.toThrow('open.session no Session of the data has this title')
  })

  it.skipIf(process.platform === 'win32')('that holds a link is refused, in a commit and on the disk', async () => {
    symlinkSync('/etc/hosts', join(ticketsRoot, 'shop', 'checks', 'data', 'sample', 'project', 'hosts'))
    await expect(read(commitAll())).rejects.toThrow('holds a link')
    await expect(read(null)).rejects.toThrow('holds a link')
  })

  it.skipIf(process.platform === 'win32')('is not read through a folder that is a link', async () => {
    mkdirSync(join(scratch, 'elsewhere'))
    writeFileSync(join(scratch, 'elsewhere', 'sessions.json'), '{"version":1,"sessions":[]}')
    symlinkSync(join(scratch, 'elsewhere'), join(ticketsRoot, 'shop', 'checks', 'data', 'linked'))
    await expect(read(null, { data: 'data/linked' })).rejects.toThrow('holds a link')
  })

  it.each([
    ['writes a file', { fake: 'permission', writes: true, toolName: 'Write', input: { file_path: '/Users/user/notes.md', content: 'gone' } }, 'agent/own.jsonl: line 2 writes: no such field here'],
    ['reads a file', { fake: 'mcp', fixture: '/Users/user/servers.json' }, 'agent/own.jsonl: line 2 fixture: no such field here'],
  ])('whose script %s is refused, before the copy is there', async (_what, line, why) => {
    put('sessions.json', JSON.stringify({ version: 1, script: 'own', sessions: [{ title: 'Orchestrator', kind: 'orchestrator' }] }))
    put('agent/own.jsonl', `{"fake":"wait_message"}\n${JSON.stringify(line)}\n`)
    await expect(read(commitAll())).rejects.toThrow(why)
    await expect(read(null)).rejects.toThrow(why)
  })

  it('is refused past its limits', async () => {
    for (let i = 0; i < RECIPE_DATA_FILES; i += 1) put(`project/f${i}.txt`, 'x')
    const commit = commitAll()
    await expect(read(commit)).rejects.toThrow(`more than ${RECIPE_DATA_FILES} files`)
    await expect(read(null)).rejects.toThrow(`more than ${RECIPE_DATA_FILES} files`)
  })

  it('is refused when it is too large, before a byte is read', async () => {
    put('project/large.txt', 'x'.repeat(RECIPE_DATA_BYTES))
    await expect(read(commitAll())).rejects.toThrow('larger than 2 MB')
  })

  // Which names, the shared cases of the rule say (test/contract/recipe-rules-agree.test.ts).
  it.each(['.git/config', '../../../x', 'a\\b'])('a file named %j is refused', async (name) => {
    const commit = commitAll()
    const listing: RefGitRunner = async (cwd, args) => {
      const out = await evidenceGit(cwd, args)
      return args.includes('ls-tree') && args.some((each) => each.includes('checks/data')) ? `${out}100644 blob ${'a'.repeat(40)}       3\t.scratch/shop/checks/data/sample/project/${name}\0` : out
    }
    await expect(read(commit, { git: listing })).rejects.toThrow('whose name is not allowed')
  })
})
