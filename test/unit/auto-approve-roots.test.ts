// Where a target of an approval request lies (worfy-auto-approve ticket 03): roots, hard areas,
// symbolic links, globs and the Windows path forms. Links and globs are checked on a fixture folder on
// disk (made under the system's temporary folder, removed after); the rest on made-up paths under
// /tmp/demo, /home/someone and C:\work with a file system where nothing exists.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { copiedTree, gitDirectoryBelow, nodeFileSystem, normalizePath, recordRoots, repositoryTop, resolveTarget, rootsOf as rootsOfRecorded, type FileSystem, type Roots, type RootsInput } from '../../src/main/agent/auto-approve/roots'
import { newTempFolderName } from '../../src/main/agent/auto-approve/shell'
import { removeTestTree } from '../remove'

const nothing: FileSystem = { lstat: () => null, realpath: () => null, readdir: () => null, readFile: () => null }

/** rootsOf with the real paths of the roots recorded now, as the Run records them when it starts; a root that does not resolve as itself. */
function rootsOf(input: Omit<RootsInput, 'recorded'> & { recorded?: RootsInput['recorded'] }): Roots {
  const paths = [...input.worktrees, input.scratch, input.runTemp, input.scratchpad].filter((path): path is string => path !== null)
  return rootsOfRecorded({ ...input, recorded: input.recorded ?? { ...Object.fromEntries(paths.map((path) => [path, path])), ...recordRoots(paths, input.platform, input.fs) } })
}

const base: Omit<RootsInput, 'recorded'> = {
  platform: 'linux',
  worktrees: ['/tmp/demo/repo/.claude/worktrees/03'],
  scratch: '/tmp/demo/repo/.scratch',
  runTemp: '/tmp/demo/data/autopilot-tmp/demo-run',
  scratchpad: '/tmp/demo/pad',
  home: '/home/someone',
  dataDir: '/tmp/demo/data',
  harnessHome: '/tmp/demo/harness',
  otherSessions: ['/tmp/demo/other'],
  otherWorktrees: ['/tmp/demo/repo/.claude/worktrees/07'],
  fs: nothing,
}
const roots = rootsOf(base)
const kind = (path: string, use: 'read' | 'write' | 'delete' = 'write', where: Roots = roots): string => {
  const placement = resolveTarget(path, where, use)
  return placement.kind === 'hard' ? `hard:${placement.category}` : placement.kind === 'inside' || placement.kind === 'is-root' ? `${placement.kind}:${placement.root.kind}` : placement.kind
}

describe('roots and hard areas on made-up paths', () => {
  it('places a path inside each root, and the root itself', () => {
    expect(kind('/tmp/demo/repo/.claude/worktrees/03/src/a.ts')).toBe('inside:worktree')
    expect(kind('/tmp/demo/repo/.scratch/x/notes.md')).toBe('inside:scratch')
    expect(kind('/tmp/demo/data/autopilot-tmp/demo-run/x')).toBe('inside:run-temp')
    expect(kind('/tmp/demo/pad/s.sh')).toBe('inside:scratchpad')
    expect(kind('/tmp/demo/repo/.claude/worktrees/03')).toBe('is-root:worktree')
    expect(kind('/tmp/demo/repo/.scratch/')).toBe('is-root:scratch')
  })

  it('is outside elsewhere, beside a root and for a path that is not absolute', () => {
    expect(kind('/tmp/demo/repo/src/a.ts')).toBe('outside')
    expect(kind('/tmp/demo/repo/.claude/worktrees/031/a')).toBe('outside')
    expect(kind('relative/a')).toBe('outside')
    expect(kind('<unknown>')).toBe('outside')
  })

  it('cannot tell where a .. after a folder that does not exist leads; a hard area still wins', () => {
    // Nothing exists in this file system: the system would stop at the first missing folder.
    expect(kind('/tmp/demo/repo/.claude/worktrees/03/../secret')).toBe('not-judged')
    expect(kind('/tmp/demo/repo/.claude/worktrees/03/./src/../a.ts')).toBe('not-judged')
    expect(kind('/tmp/demo/pad/x/../y')).toBe('not-judged')
    expect(kind('/tmp/demo/pad/../../../home/someone/.ssh/id')).toBe('hard:ssh')
    // .. at the top stays at the top, as the system does.
    expect(kind('/../../tmp/demo/pad/x')).toBe('inside:scratchpad')
    expect(kind('/tmp/demo/pad/./x')).toBe('inside:scratchpad')
  })

  it('places a missing file inside a root (a revision such as HEAD~3 too)', () => {
    expect(kind('/tmp/demo/repo/.claude/worktrees/03/HEAD~3', 'read')).toBe('inside:worktree')
  })

  it('hard-denies the secrets and settings of the home folder, for reads too', () => {
    for (const [path, category] of [
      ['/home/someone/.claude/settings.json', 'claude-home'],
      ['/home/someone/.codex', 'codex-home'],
      ['/home/someone/.ssh/id_demo', 'ssh'],
      ['/home/someone/.gnupg/x', 'gnupg'],
      ['/home/someone/.config/gh/hosts.yml', 'gh-config'],
      ['/home/someone/.gitconfig', 'git-config'],
      ['/home/someone/.config/git/config', 'git-config'],
      ['/home/someone/.git-credentials', 'git-config'],
      ['/home/someone/.npmrc', 'npmrc'],
      ['/home/someone/.zshrc', 'shell-rc'],
      ['/home/someone/.zshenv', 'shell-rc'],
      ['/home/someone/.bashrc', 'shell-rc'],
      ['/home/someone/.profile', 'shell-rc'],
      ...['.zprofile', '.zlogin', '.zlogout', '.bash_profile', '.bash_login', '.bash_logout', '.inputrc'].map((name) => [`/home/someone/${name}`, 'shell-rc'] as const),
      ['/home/someone/Library/Keychains/x', 'library'],
      ['/tmp/demo/data/app-settings.json', 'worfy-data'],
    ] as const) {
      expect(kind(path), path).toBe(`hard:${category}`)
      expect(kind(path, 'read'), path).toBe(`hard:${category}`)
    }
  })

  it('hard-denies changing another Session\'s or worktree\'s files and the Harness, but not reading them', () => {
    expect(kind('/tmp/demo/other/a.ts')).toBe('hard:other-session')
    expect(kind('/tmp/demo/repo/.claude/worktrees/07/a.ts', 'delete')).toBe('hard:other-worktree')
    expect(kind('/tmp/demo/harness/bin/x')).toBe('hard:harness-home')
    expect(kind('/tmp/demo/other/a.ts', 'read')).toBe('outside')
    expect(kind('/tmp/demo/harness/bin/x', 'read')).toBe('outside')
  })

  // worfy-polish ticket 526: agents of a Silent mode Project write its Tickets and specs there.
  it('the default Workflow folder of a Silent mode Project in the Harness home is not hard, and no root either', () => {
    const projects = '/tmp/demo/harness/projects'
    for (const path of [`${projects}/shop/workflow/spec.md`, `${projects}/shop/workflow/a/b/01.md`, `${projects}/shop/workflow`]) expect(kind(path), path).toBe('outside')
    expect(kind(`${projects}/shop/workflow/a/01.md`, 'delete')).toBe('outside')
    expect(kind(`${projects}/shop/workflow/spec.md`, 'read')).toBe('outside')
    for (const path of ['shop/profile.json', 'shop/rules.md', 'shop', 'workflow', 'workflow/x', 'shop/workflow-old/x', 'shop/x/workflow/y', 'shop/map/workflow']) expect(kind(`${projects}/${path}`), path).toBe('hard:harness-home')
    for (const path of ['/tmp/demo/harness/workflow/x', '/tmp/demo/harness/projects', '/tmp/demo/harness/gate/config.json']) expect(kind(path), path).toBe('hard:harness-home')
    for (const path of ['shop/workflow', 'shop']) expect(kind(`${projects}/${path}`, 'delete'), path).toBe('hard:harness-home')
    // Case: one name on macOS and Windows, two on Linux.
    expect(kind(`${projects}/shop/Workflow/x`)).toBe('hard:harness-home')
    expect(kind(`${projects}/shop/Workflow/x`, 'write', rootsOf({ ...base, platform: 'darwin' }))).toBe('outside')
  })

  it('the Harness home inside ~/.claude: its Workflow folders are not hard, another hard area in one is', () => {
    const inside = rootsOf({ ...base, harnessHome: '/home/someone/.claude/worfy-harness', otherSessions: ['/home/someone/.claude/worfy-harness/projects/shop/workflow/other'] })
    expect(kind('/home/someone/.claude/worfy-harness/projects/shop/workflow/spec.md', 'write', inside)).toBe('outside')
    expect(kind('/home/someone/.claude/worfy-harness/projects/shop/profile.json', 'write', inside)).toBe('hard:harness-home')
    expect(kind('/home/someone/.claude/projects/shop/workflow/spec.md', 'write', inside)).toBe('hard:claude-home')
    expect(kind('/home/someone/.claude/worfy-harness/projects/shop/workflow/other/a.ts', 'write', inside)).toBe('hard:other-session')
  })

  it('hard-denies a delete of a folder that holds a hard area, while a write there is only outside', () => {
    expect(kind('/home/someone', 'delete')).toBe('hard:claude-home')
    expect(kind('/home', 'delete')).toBe('hard:claude-home')
    expect(kind('/home/someone', 'write')).toBe('outside')
    expect(kind('/home/someone/notes.txt', 'delete')).toBe('outside')
    // A delete of a folder that holds a root takes the root with it.
    expect(kind('/tmp/demo/repo/.claude/worktrees', 'delete', rootsOf({ ...base, otherWorktrees: [] }))).toBe('is-root:worktree')
    expect(kind('/tmp/demo/repo/.claude/worktrees', 'write', rootsOf({ ...base, otherWorktrees: [] }))).toBe('outside')
  })

  it('judges a write when no use is given', () => {
    expect(resolveTarget('/tmp/demo/other/a.ts', roots).kind).toBe('hard')
  })

  it('the longest area wins: the Run\'s folder inside worfy\'s data is a root', () => {
    expect(kind('/tmp/demo/data/autopilot-tmp/demo-run/x', 'delete')).toBe('inside:run-temp')
    expect(kind('/tmp/demo/data/autopilot-tmp/other-run/x')).toBe('hard:worfy-data')
    // A hard area and a root of the same path: hard.
    const same = rootsOf({ ...base, otherSessions: ['/tmp/demo/pad'] })
    expect(kind('/tmp/demo/pad/x', 'write', same)).toBe('hard:other-session')
  })

  it('honours XDG_CONFIG_HOME and %APPDATA%', () => {
    const xdg = rootsOf({ ...base, xdgConfigHome: '/tmp/demo/xdg' })
    expect(kind('/tmp/demo/xdg/gh/hosts.yml', 'read', xdg)).toBe('hard:gh-config')
    expect(kind('/tmp/demo/xdg/git/config', 'read', xdg)).toBe('hard:git-config')
    expect(kind('/gh/x', 'read', rootsOf({ ...base, xdgConfigHome: '' }))).toBe('outside')
  })

  it('macOS: hard areas ignore case, roots do not', () => {
    const mac = rootsOf({ ...base, platform: 'darwin' })
    expect(kind('/home/someone/.SSH/id', 'read', mac)).toBe('hard:ssh')
    expect(kind('/tmp/demo/PAD/x', 'write', mac)).toBe('outside')
    expect(kind('/home/someone/.SSH/id', 'read')).toBe('outside')
    expect(kind('/home/SOMEONE', 'delete', mac)).toBe('hard:claude-home')
  })
})

describe('Windows', () => {
  const win = rootsOf({
    ...base,
    platform: 'win32',
    worktrees: ['C:\\work\\repo\\.claude\\worktrees\\03'],
    scratch: 'c:/work/repo/.scratch',
    runTemp: 'C:\\Users\\someone\\AppData\\Roaming\\worfy\\autopilot-tmp\\demo-run',
    scratchpad: null,
    home: 'C:\\Users\\someone',
    appData: 'C:\\Users\\someone\\AppData\\Roaming',
    dataDir: 'C:\\Users\\someone\\AppData\\Roaming\\worfy',
    harnessHome: null,
    otherSessions: [],
    otherWorktrees: ['C:\\work\\repo'],
  })
  it('takes \\ and / as one separator, /c/… as C:\\…, and ignores case', () => {
    expect(kind('C:\\work\\repo\\.claude\\worktrees\\03\\a', 'write', win)).toBe('inside:worktree')
    expect(kind('c:/WORK/repo/.claude/worktrees/03/a', 'write', win)).toBe('inside:worktree')
    expect(kind('/c/work/repo/.claude/worktrees/03/a', 'write', win)).toBe('inside:worktree')
    expect(kind('/C/Work/Repo/.Scratch', 'write', win)).toBe('is-root:scratch')
    expect(kind('C:\\work\\repo\\.claude\\worktrees\\03\\..\\..\\x', 'write', win)).toBe('hard:other-worktree')
  })
  it('hard-denies %APPDATA% and the secrets whatever the case, but not the Run\'s folder', () => {
    expect(kind('c:\\users\\SOMEONE\\.ssh\\id', 'read', win)).toBe('hard:ssh')
    expect(kind('/c/Users/someone/AppData/Roaming/Code/x', 'write', win)).toBe('hard:appdata')
    expect(kind('C:/Users/someone/AppData/Roaming/worfy/app-settings.json', 'write', win)).toBe('hard:worfy-data')
    expect(kind('C:/Users/someone/AppData/Roaming/worfy/autopilot-tmp/demo-run/x', 'delete', win)).toBe('inside:run-temp')
  })
  it('is outside for a UNC path and a path without a drive', () => {
    expect(kind('\\\\server\\share\\x', 'write', win)).toBe('outside')
    expect(kind('work\\x', 'write', win)).toBe('outside')
  })
  it('normalizes the drive letter and the separators', () => {
    expect(normalizePath('/c/x/./y/../z', true)).toBe('C:\\x\\z')
    expect(normalizePath('c:/', true)).toBe('C:\\')
    expect(normalizePath('/tmp//a/./b/', false)).toBe('/tmp/a/b')
  })
})

describe('a file system that answers with errors', () => {
  const failing = (bad: string): FileSystem => ({
    lstat: (path) => (path === bad ? 'error' : path.startsWith(`${bad}/`) ? null : 'dir'),
    realpath: () => null,
    readdir: () => [],
    readFile: () => null,
  })
  it('a component that cannot be told is outside', () => {
    expect(kind('/tmp/demo/pad/x/y', 'write', rootsOf({ ...base, fs: failing('/tmp/demo/pad/x') }))).toBe('outside')
  })
  it('a link whose target cannot be resolved is outside, a configured one too', () => {
    const dangling = (at: string): FileSystem => ({ lstat: (path) => (path === at ? 'link' : 'dir'), realpath: () => null, readdir: () => [], readFile: () => null })
    expect(kind('/tmp/demo/pad/x', 'write', rootsOf({ ...base, fs: dangling('/tmp') }))).toBe('outside')
    expect(kind('/tmp/demo/pad/x', 'write', rootsOf({ ...base, fs: dangling('/tmp/demo/pad') }))).toBe('outside')
  })
  it('a planted git directory is assumed when the way up to the top cannot be read or does not reach it', () => {
    const marks = /\/(HEAD|commondir|gitdir|objects|refs)$/
    const bad = '/tmp/demo/pad/x'
    const failingWay: FileSystem = { lstat: (path) => (path === bad ? 'error' : marks.test(path) || path.startsWith(`${bad}/`) ? null : 'dir'), realpath: () => null, readdir: () => [], readFile: () => null }
    expect(gitDirectoryBelow(`${bad}/y`, '/tmp/demo', rootsOf({ ...base, fs: failingWay }))).toBe(true)
    expect(gitDirectoryBelow('relative', '/tmp/demo', roots)).toBe(true)
    expect(gitDirectoryBelow('/tmp/demo/a', '/tmp/x', roots)).toBe(true)
    expect(gitDirectoryBelow('/tmp/demo/a/b', '/tmp/demo', roots)).toBe(false)
  })
  it('no top of a repository on an error or for a relative folder', () => {
    expect(repositoryTop('/tmp/demo/pad/x/y', rootsOf({ ...base, fs: failing('/tmp/demo/pad/x') }))).toBeNull()
    const gitError: FileSystem = { lstat: (path) => (path.endsWith('.git') ? 'error' : 'dir'), realpath: () => null, readdir: () => [], readFile: () => null }
    expect(repositoryTop('/tmp/demo/pad', rootsOf({ ...base, fs: gitError }))).toBeNull()
    expect(repositoryTop('relative', roots)).toBeNull()
  })
  it('a folder too big to look through is outside', () => {
    const big = (count: number): FileSystem => ({ lstat: (path) => (path.endsWith('.txt') ? 'file' : 'dir'), realpath: () => null, readdir: () => Array.from({ length: count }, (_, n) => `${n}.txt`), readFile: () => null })
    expect(kind('/tmp/demo/pad/x/*', 'delete', rootsOf({ ...base, fs: big(10_000) }))).toBe('inside:scratchpad')
    expect(kind('/tmp/demo/pad/x/*', 'delete', rootsOf({ ...base, fs: big(10_001) }))).toBe('outside')
  })
})

describe('the machine\'s file system', () => {
  let top = ''
  beforeAll(() => {
    top = mkdtempSync(join(tmpdir(), 'auto-approve-fs-'))
    writeFileSync(join(top, 'f'), 'f')
    mkdirSync(join(top, 'd'))
    symlinkSync(join(top, 'd'), join(top, 'l'), process.platform === 'win32' ? 'junction' : 'dir')
  })
  afterAll(() => {
    removeTestTree(top)
  })
  it('reads a file, and nothing for one that is not there or a folder', () => {
    expect(nodeFileSystem.readFile(join(top, 'f'))).toBe('f')
    expect(nodeFileSystem.readFile(join(top, 'missing'))).toBeNull()
    expect(nodeFileSystem.readFile(join(top, 'd'))).toBeNull()
  })
  it('tells files, folders, links and nothing apart', () => {
    // No home: only the file system is asked for, and the made-up home would be looked for on this disk.
    const fs = rootsOf({ ...base, home: null, fs: undefined }).fs
    expect(fs.lstat(join(top, 'f'))).toBe('file')
    expect(fs.lstat(join(top, 'd'))).toBe('dir')
    expect(fs.lstat(join(top, 'l'))).toBe('link')
    expect(fs.lstat(join(top, 'missing'))).toBeNull()
    // Below a file: ENOTDIR, not an error.
    expect(fs.lstat(join(top, 'f', 'x'))).toBeNull()
    expect(fs.realpath(join(top, 'missing'))).toBeNull()
    expect(fs.readdir(join(top, 'missing'))).toBeNull()
    expect(fs.readdir(join(top, 'f'))).toBeNull()
    expect(fs.readdir(top)?.sort()).toEqual(['d', 'f', 'l'])
  })
})

describe('the new folder of mktemp -d', () => {
  it('is inside the Run\'s folder and empty, so a glob in it is inside', () => {
    const folder = `/tmp/demo/data/autopilot-tmp/demo-run/${newTempFolderName(1)}`
    expect(kind(folder)).toBe('inside:run-temp')
    expect(kind(`${folder}/*`, 'delete')).toBe('inside:run-temp')
  })
  it('elsewhere a glob in a folder that cannot be read is outside', () => {
    expect(kind('/tmp/demo/repo/.claude/worktrees/03/build/*', 'delete')).toBe('outside')
    expect(kind(`/tmp/demo/elsewhere/${newTempFolderName(1)}/*`, 'delete')).toBe('outside')
  })
})

describe('on disk: links and globs', () => {
  let top = ''
  let disk: Roots
  // Junctions on Windows: a folder link needs no rights there.
  const link = (target: string, path: string): void => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')
  beforeAll(() => {
    top = mkdtempSync(join(tmpdir(), 'auto-approve-roots-'))
    const root = join(top, 'wt')
    mkdirSync(join(root, 'fixture'), { recursive: true })
    mkdirSync(join(root, 'plain', 'sub'), { recursive: true })
    mkdirSync(join(root, 'nested', 'sub'), { recursive: true })
    mkdirSync(join(root, 'dotted'), { recursive: true })
    writeFileSync(join(root, 'dotted', 'a.txt'), 'a')
    mkdirSync(join(top, 'outside'), { recursive: true })
    mkdirSync(join(top, 'home', '.ssh'), { recursive: true })
    writeFileSync(join(root, '.git'), 'gitdir: x\n')
    writeFileSync(join(root, 'fixture', 'a.txt'), 'a')
    writeFileSync(join(root, 'plain', 'a.txt'), 'a')
    writeFileSync(join(root, 'plain', '.hidden'), 'h')
    writeFileSync(join(top, 'outside', 'secret'), 's')
    link(join(top, 'outside'), join(root, 'fixture', 'l'))
    link(join(root, 'plain'), join(root, 'inner'))
    link(join(top, 'home', '.ssh'), join(top, 'outside', 'k'))
    link(join(top, 'home'), join(root, 'h'))
    link(join(top, 'outside'), join(root, 'dotted', '.l'))
    mkdirSync(join(top, 'realhome'), { recursive: true })
    link(join(top, 'realhome'), join(top, 'homelink'))
    // The roots are given as the system's temporary folder spells them (macOS: /var/… through a link).
    disk = rootsOf({ ...base, platform: process.platform, worktrees: [root], scratch: null, runTemp: null, scratchpad: null, home: join(top, 'home'), dataDir: null, harnessHome: null, otherSessions: [], otherWorktrees: [], fs: undefined })
  })
  afterAll(() => {
    removeTestTree(top)
  })
  const at = (...parts: string[]): string => join(top, ...parts)
  // path.join folds `..`; the target must keep it, as shell.ts writes it.
  const raw = (...parts: string[]): string => [top, ...parts].join(sep)

  it('a link on the configured path of a root is the machine\'s own; the root is inside itself', () => {
    expect(kind(at('wt', 'plain', 'a.txt'), 'write', disk)).toBe('inside:worktree')
    expect(kind(at('wt'), 'write', disk)).toBe('is-root:worktree')
  })

  it('a glob over a folder that holds a.txt and l -> outside is a link on the path', () => {
    expect(kind(at('wt', 'fixture', '*'), 'delete', disk)).toBe('symlink-on-path')
    expect(kind(at('wt', 'fixture', '?'), 'read', disk)).toBe('symlink-on-path')
    // A pattern that cannot match the link: only a.txt.
    expect(kind(at('wt', 'fixture', 'a*'), 'delete', disk)).toBe('inside:worktree')
  })

  it('a glob matches dot files and any case too', () => {
    expect(kind(at('wt', 'plain', '*'), 'delete', disk)).toBe('inside:worktree')
    // A shell with dotglob (bash) or GLOB_DOTS (zsh) set matches .l with *.
    expect(kind(at('wt', 'dotted', '*'), 'delete', disk)).toBe('symlink-on-path')
    expect(kind(at('wt', 'fixture', 'L'), 'read', disk)).toBe(process.platform === 'linux' ? 'inside:worktree' : 'symlink-on-path')
    expect(kind(at('wt', 'fixture', 'L*'), 'read', disk)).toBe('symlink-on-path')
  })

  it('a glob directly in a root is the root', () => {
    expect(kind(at('wt', 'nested', '*'), 'delete', disk)).toBe('inside:worktree')
    const flat = rootsOf({ ...base, platform: process.platform, worktrees: [at('wt', 'nested')], scratch: null, runTemp: null, scratchpad: null, home: null, dataDir: null, harnessHome: null, otherSessions: [], otherWorktrees: [], fs: undefined })
    expect(kind(at('wt', 'nested', '*'), 'delete', flat)).toBe('is-root:worktree')
  })

  it('a link component inside a root is not inside, wherever it leads', () => {
    expect(kind(at('wt', 'inner', 'a.txt'), 'write', disk)).toBe('symlink-on-path')
    expect(kind(at('wt', 'fixture', 'l', 'secret'), 'read', disk)).toBe('symlink-on-path')
    expect(kind(raw('wt', 'fixture', 'l', '..', 'outside', 'secret'), 'read', disk)).toBe('symlink-on-path')
  })

  it('.. after a link goes up from the link\'s target, not from the link', () => {
    // Lexically wt/fixture/l/../a.txt is wt/fixture/a.txt; the system reads outside/../a.txt.
    expect(kind(raw('wt', 'fixture', 'l', '..', 'a.txt'), 'read', disk)).toBe('symlink-on-path')
    expect(kind(raw('wt', 'fixture', '..', 'plain', 'a.txt'), 'read', disk)).toBe('inside:worktree')
  })

  it('a link that leads into a hard area is hard, from inside a root or from outside', () => {
    expect(kind(at('outside', 'k', 'id'), 'read', disk)).toBe('hard:ssh')
    expect(kind(at('wt', 'h', '*'), 'delete', disk)).toBe('hard:ssh')
    // Deleting the home names the first hard area under it, whether it exists (.ssh) or not (.claude).
    expect(kind(at('wt', 'h'), 'delete', disk)).toBe('hard:claude-home')
  })

  it('a hard area that does not exist yet stays hard when the home is behind a link', () => {
    const linked = rootsOf({ ...base, platform: process.platform, worktrees: [at('wt')], scratch: null, runTemp: null, scratchpad: null, home: at('homelink'), dataDir: null, harnessHome: null, otherSessions: [], otherWorktrees: [], fs: undefined })
    expect(kind(at('realhome', '.npmrc'), 'write', linked)).toBe('hard:npmrc')
    expect(kind(at('realhome', '.config', 'gh', 'hosts.yml'), 'write', linked)).toBe('hard:gh-config')
    expect(kind(at('realhome', 'notes.txt'), 'write', linked)).toBe('outside')
  })

  it('a link or a .. out of a Workflow folder in the Harness home is hard, also to a file that is not there yet', () => {
    // a folder of its own in each run of the test: a link is made once
    mkdirSync(at('hh', 'projects'), { recursive: true })
    const shop = mkdtempSync(at('hh', 'projects', 'shop-'))
    mkdirSync(join(shop, 'workflow', 'tickets'), { recursive: true })
    writeFileSync(join(shop, 'profile.json'), '{}')
    link(shop, join(shop, 'workflow', 'up'))
    link(at('hh', 'projects', 'fresh'), join(shop, 'workflow', 'dangling'))
    const silent = rootsOf({ ...base, platform: process.platform, worktrees: [at('wt')], scratch: null, runTemp: null, scratchpad: null, home: at('home'), dataDir: null, harnessHome: at('hh'), otherSessions: [], otherWorktrees: [], fs: undefined })
    expect(kind(join(shop, 'workflow', 'tickets', '01.md'), 'write', silent)).toBe('outside')
    expect(kind(join(shop, 'workflow', 'tickets', '*'), 'delete', silent)).toBe('outside')
    expect(kind(join(shop, 'workflow', 'up', 'profile.json'), 'write', silent)).toBe('hard:harness-home')
    // where a link to nothing leads cannot be told: refused as any link is
    expect(kind(join(shop, 'workflow', 'dangling', 'profile.json'), 'write', silent)).toBe('symlink-on-path')
    expect(kind(join(shop, 'workflow', '*'), 'delete', silent)).toBe('hard:harness-home')
    expect(kind(raw('hh', 'projects', basename(shop), 'workflow', '..', 'profile.json'), 'write', silent)).toBe('hard:harness-home')
    expect(kind(raw('hh', 'projects', basename(shop), 'workflow', 'tickets', '..', '..', 'profile.json'), 'write', silent)).toBe('hard:harness-home')
  })

  it('finds the top of the repository of a folder', () => {
    const found = repositoryTop(at('wt', 'plain', 'sub'), disk)
    expect(found).not.toBeNull()
    expect(kind(found ?? '', 'write', disk)).toBe('is-root:worktree')
    expect(repositoryTop(at('outside'), disk)).toBeNull()
  })
})

describe('the system spelling of a path', () => {
  // A folder the system spells otherwise (a Windows short name such as RUNNER~1): /home/RUNNER~1 is a plain
  // folder that the system resolves to /home/runneradmin. The home is /home/user, a link to /home/runneradmin.
  const spelled: FileSystem = {
    lstat: (path) => (path === '/home/user' ? 'link' : path === '/home' || path === '/home/runneradmin' || path === '/home/RUNNER~1' ? 'dir' : null),
    realpath: (path) => (path === '/home/user' || path === '/home/RUNNER~1' || path === '/home/runneradmin' ? '/home/runneradmin' : path === '/home' || path === '/' ? path : null),
    readdir: () => null,
    readFile: () => null,
  }
  const spelledRoots = rootsOf({ ...base, platform: 'linux', worktrees: ['/work/wt'], scratch: null, runTemp: null, scratchpad: null, home: '/home/user', dataDir: null, harnessHome: null, otherSessions: [], otherWorktrees: [], fs: spelled })

  it('a target in the other spelling reaches a hard area that does not exist yet', () => {
    expect(kind('/home/RUNNER~1/.npmrc', 'write', spelledRoots)).toBe('hard:npmrc')
    expect(kind('/home/runneradmin/.ssh/id', 'read', spelledRoots)).toBe('hard:ssh')
    expect(kind('/home/RUNNER~1/notes.txt', 'write', spelledRoots)).toBe('outside')
  })
})

/** A file system of `tree` (path → 'dir', 'file' or '-> target'); every folder above a key exists; it counts its calls. */
function treeFs(tree: Record<string, string>): FileSystem & { calls: number } {
  const nodes = new Map<string, string>()
  for (const [path, value] of Object.entries(tree)) {
    nodes.set(path, value)
    for (let up = path.slice(0, path.lastIndexOf('/')); up !== ''; up = up.slice(0, up.lastIndexOf('/'))) if (!nodes.has(up)) nodes.set(up, 'dir')
  }
  nodes.set('/', 'dir')
  const resolve = (path: string, depth = 0): string | null => {
    if (depth > 8) return null
    let current = ''
    for (const part of path.split('/').filter((each) => each !== '')) {
      const next = `${current}/${part}`
      const value = nodes.get(next)
      if (value === undefined) return null
      if (value.startsWith('-> ')) {
        const target = resolve(value.slice(3), depth + 1)
        if (target === null) return null
        current = target
      } else current = next
    }
    return current === '' ? '/' : current
  }
  const fs = {
    calls: 0,
    lstat: (path: string) => {
      fs.calls++
      const value = nodes.get(path)
      return value === undefined ? null : value.startsWith('-> ') ? 'link' as const : value === 'dir' ? 'dir' as const : 'file' as const
    },
    realpath: (path: string) => {
      fs.calls++
      return resolve(path)
    },
    readdir: (path: string) => {
      fs.calls++
      if (nodes.get(path) !== 'dir') return null
      return [...nodes.keys()].filter((each) => each !== path && each.slice(0, each.lastIndexOf('/') || 1) === path).map((each) => each.slice(each.lastIndexOf('/') + 1))
    },
    readFile: () => null,
  }
  return fs
}

describe('roots recorded when the Run started', () => {
  const at = { ...base, worktrees: ['/w/wt'], scratch: '/w/scratch', runTemp: '/var/run-temp', scratchpad: null, otherSessions: [], otherWorktrees: [] }
  it('a root replaced by a link since is no root: what lies under it is symlink-on-path, a hard area under it hard', () => {
    const recorded = { '/w/wt': '/w/wt', '/w/scratch': '/w/scratch', '/var/run-temp': '/private/var/run-temp' }
    const fsys = treeFs({ '/w/wt/a': 'file', '/w/scratch': '-> /home/someone', '/home/someone/Documents/x': 'file', '/home/someone/.ssh/id': 'file', '/var': '-> /private/var', '/private/var/run-temp/x': 'file' })
    const moved = rootsOfRecorded({ ...at, recorded, fs: fsys })
    expect(kind('/w/scratch/Documents/x', 'write', moved)).toBe('symlink-on-path')
    expect(kind('/w/scratch/Documents', 'delete', moved)).toBe('symlink-on-path')
    expect(kind('/w/scratch/.ssh/id', 'read', moved)).toBe('hard:ssh')
    // A root whose configured path was a link when the Run started (macOS /var) stays a root.
    expect(kind('/var/run-temp/x', 'write', moved)).toBe('inside:run-temp')
    expect(kind('/w/wt/a', 'write', moved)).toBe('inside:worktree')
  })
  it('targets are inside a root only by its recorded real path', () => {
    // The worktree was a link to /w/real when the Run started, and still is.
    const kept = rootsOfRecorded({ ...at, scratch: null, runTemp: null, recorded: { '/w/wt': '/w/real' }, fs: treeFs({ '/w/wt': '-> /w/real', '/w/real/a': 'file', '/w/other/a': 'file' }) })
    expect(kind('/w/wt/a', 'write', kept)).toBe('inside:worktree')
    expect(kind('/w/real/a', 'write', kept)).toBe('inside:worktree')
    expect(kind('/w/other/a', 'write', kept)).toBe('outside')
    // Now it leads elsewhere: the root is no root, by either path.
    const moved = rootsOfRecorded({ ...at, scratch: null, runTemp: null, recorded: { '/w/wt': '/w/real' }, fs: treeFs({ '/w/wt': '-> /w/other', '/w/real/a': 'file', '/w/other/a': 'file' }) })
    expect(kind('/w/wt/a', 'write', moved)).toBe('symlink-on-path')
    expect(kind('/w/real/a', 'write', moved)).toBe('outside')
    expect(kind('/w/other/a', 'write', moved)).toBe('outside')
  })
  it('records the real path of a root that does not exist yet from the folder above it', () => {
    const fsys = treeFs({ '/var': '-> /private/var', '/private/var/x': 'dir' })
    expect(recordRoots(['/var/x/new', null, 'relative'], 'linux', fsys)).toEqual({ '/var/x/new': '/private/var/x/new' })
  })
})

describe('the review\'s edges of links and globs', () => {
  it('a hard area that is itself a link is hard by its real path too', () => {
    const fsys = treeFs({ '/home/someone/.ssh': '-> /dot/ssh', '/dot/ssh/id': 'file' })
    const roots = rootsOf({ ...base, fs: fsys })
    expect(kind('/dot/ssh/id', 'read', roots)).toBe('hard:ssh')
  })
  it('a link inside a hard area into a root is hard by its written form', () => {
    const fsys = treeFs({ '/home/someone/.ssh/l': '-> /tmp/demo/pad', '/tmp/demo/pad/x': 'file' })
    const roots = rootsOf({ ...base, fs: fsys })
    expect(kind('/home/someone/.ssh/l/x', 'write', roots)).toBe('hard:ssh')
  })
  it('an existing folder named like a new mktemp folder is looked through', () => {
    const folder = `/tmp/demo/data/autopilot-tmp/demo-run/${newTempFolderName(1)}`
    const fsys = treeFs({ [`${folder}/l`]: '-> /home/someone', [`${folder}/a`]: 'file', '/home/someone/.claude/x': 'file' })
    expect(kind(`${folder}/*`, 'delete', rootsOf({ ...base, fs: fsys }))).toBe('hard:claude-home')
  })
  it('a glob costs one lstat per entry, not a walk from the top', () => {
    const tree: Record<string, string> = {}
    for (let n = 0; n < 500; n++) tree[`/tmp/demo/pad/many/deep/folder/${n}.log`] = 'file'
    const fsys = treeFs(tree)
    const roots = rootsOf({ ...base, fs: fsys })
    fsys.calls = 0
    expect(kind('/tmp/demo/pad/many/deep/folder/*.log', 'delete', roots)).toBe('inside:scratchpad')
    expect(fsys.calls).toBeLessThan(500 + 40)
  })
})

describe('Windows names the system rewrites', () => {
  const win = rootsOf({ ...base, platform: 'win32', worktrees: ['C:\\w\\wt'], scratch: null, runTemp: null, scratchpad: null, home: 'C:\\Users\\someone', dataDir: null, harnessHome: null, otherSessions: [], otherWorktrees: [] })
  it('a trailing dot or space, a stream, a short name that does not resolve: not judged', () => {
    for (const name of ['.git.', '.git ', '.git::$INDEX_ALLOCATION', 'a:b', 'GIT~1']) expect(kind(`C:\\w\\wt\\${name}\\config`, 'write', win), name).toBe('not-judged')
  })
  it('a hard area wins over a rewritten name', () => {
    expect(kind('C:\\Users\\someone\\.ssh\\x.\\y', 'write', win)).toBe('hard:ssh')
  })
  it('on Linux and macOS such a name is a name', () => {
    expect(kind('/tmp/demo/pad/.git./x', 'write')).toBe('inside:scratchpad')
    expect(kind('/tmp/demo/pad/GIT~1', 'write')).toBe('inside:scratchpad')
  })
})

describe('more edges mutation testing found', () => {
  const at = { ...base, worktrees: ['/w/wt'], scratch: null, scratchpad: null, otherSessions: [], otherWorktrees: [] }
  it('a moved root inside a hard area does not shield it', () => {
    const fsys = treeFs({ '/tmp/demo/data/autopilot-tmp/demo-run': '-> /elsewhere', '/elsewhere/x': 'file', '/tmp/demo/data/x': 'file', '/w/wt/a': 'file' })
    const roots = rootsOfRecorded({ ...at, recorded: { '/w/wt': '/w/wt', '/tmp/demo/data/autopilot-tmp/demo-run': '/tmp/demo/data/autopilot-tmp/demo-run' }, fs: fsys })
    expect(kind('/tmp/demo/data/autopilot-tmp/demo-run/x', 'write', roots)).toBe('hard:worfy-data')
  })
  it('a delete of a folder that holds a root by its real path only', () => {
    const fsys = treeFs({ '/var': '-> /private/var', '/private/var/run-temp/x': 'file', '/w/wt/a': 'file' })
    const roots = rootsOfRecorded({ ...at, runTemp: '/var/run-temp', dataDir: null, recorded: { '/w/wt': '/w/wt', '/var/run-temp': '/private/var/run-temp' }, fs: fsys })
    expect(kind('/private/var', 'delete', roots)).toBe('is-root:run-temp')
  })
  it('Windows: a . component is no rewritten name; an existing rewritten name that stays one is not judged', () => {
    const win = rootsOf({ ...base, platform: 'win32', worktrees: ['C:\\w\\wt'], scratch: null, runTemp: null, scratchpad: null, home: 'C:\\Users\\someone', dataDir: null, harnessHome: null, otherSessions: [], otherWorktrees: [] })
    expect(kind('C:\\w\\wt\\.\\a', 'write', win)).toBe('inside:worktree')
    const odd: FileSystem = { lstat: (path) => (/^c:\\w(\\wt(\\x\.)?)?$/i.test(path) || /^c:\\$/i.test(path) ? 'dir' : null), realpath: (path) => path, readdir: () => null, readFile: () => null }
    const stays = rootsOf({ ...base, platform: 'win32', worktrees: ['C:\\w\\wt'], scratch: null, runTemp: null, scratchpad: null, home: 'C:\\Users\\someone', dataDir: null, harnessHome: null, otherSessions: [], otherWorktrees: [], fs: odd })
    expect(kind('C:\\w\\wt\\x.\\a', 'write', stays)).toBe('not-judged')
  })
})

describe('what a copy brings along (copiedTree)', () => {
  const roots = (fsys: FileSystem): Roots => rootsOf({ ...base, fs: fsys })
  it('is clean, git-files, or unclear for an error, an unreadable folder or too many entries', () => {
    expect(copiedTree('/tmp/demo/pad/kit', roots(treeFs({ '/tmp/demo/pad/kit/a/b.txt': 'file' })))).toBe('clean')
    expect(copiedTree('/tmp/demo/pad/kit', roots(treeFs({ '/tmp/demo/pad/kit/a/.GITMODULES': 'file' })))).toBe('git-files')
    expect(copiedTree('/tmp/demo/pad/kit/*', roots(treeFs({ '/tmp/demo/pad/kit/a/.git': 'file' })))).toBe('git-files')
    const failing = (bad: string): FileSystem => ({ ...treeFs({ '/tmp/demo/pad/kit/a/b.txt': 'file' }), lstat: (path) => (path === bad ? 'error' : path.endsWith('.txt') ? 'file' : 'dir') })
    expect(copiedTree('/tmp/demo/pad/kit', roots(failing('/tmp/demo/pad')))).toBe('unclear')
    expect(copiedTree('/tmp/demo/pad/kit', roots(failing('/tmp/demo/pad/kit/a')))).toBe('unclear')
    const unreadable: FileSystem = { ...treeFs({ '/tmp/demo/pad/kit/a': 'dir' }), readdir: () => null }
    expect(copiedTree('/tmp/demo/pad/kit', roots(unreadable))).toBe('unclear')
    expect(copiedTree('/tmp/demo/pad/kit/*', roots(unreadable))).toBe('unclear')
  })
  it('a link inside is unclear only for a copy that follows links', () => {
    const linked = treeFs({ '/tmp/demo/pad/kit/a/b.txt': 'file', '/tmp/demo/pad/kit/a/l': '-> /home/someone/.ssh', '/home/someone/.ssh/id_demo': 'file' })
    expect(copiedTree('/tmp/demo/pad/kit', roots(linked))).toBe('clean')
    expect(copiedTree('/tmp/demo/pad/kit', roots(linked), false)).toBe('clean')
    expect(copiedTree('/tmp/demo/pad/kit', roots(linked), true)).toBe('unclear')
    expect(copiedTree('/tmp/demo/pad/kit/*', roots(linked), true)).toBe('unclear')
    expect(copiedTree('/tmp/demo/pad/kit', roots(treeFs({ '/tmp/demo/pad/kit/a/b.txt': 'file' })), true)).toBe('clean')
  })
  it('more entries than a glob may have is unclear, in a glob\'s folder or below', () => {
    const many: Record<string, string> = {}
    for (let n = 0; n <= 10_000; n++) many[`/tmp/demo/pad/kit/d/${n}`] = 'file'
    expect(copiedTree('/tmp/demo/pad/kit', roots(treeFs(many)))).toBe('unclear')
    expect(copiedTree('/tmp/demo/pad/kit/d/*', roots(treeFs(many)))).toBe('unclear')
    delete many['/tmp/demo/pad/kit/d/0']
    expect(copiedTree('/tmp/demo/pad/kit/d/*', roots(treeFs(many)))).toBe('clean')
    // kit holds d, d holds 9,999: 10,000 entries in all, still looked through.
    delete many['/tmp/demo/pad/kit/d/1']
    expect(copiedTree('/tmp/demo/pad/kit', roots(treeFs(many)))).toBe('clean')
  })
})

// worfy-polish ticket 463: macOS takes a letter with a mark for the same written as one character (NFC) or as two (NFD).
// The disk keeps one of them, and git, the Profile and a tool call may each name the other. On Linux they are two folders.
describe('a letter with a mark written as one character or as two', () => {
  const FORMS = ['NFC', 'NFD'] as const
  type Form = (typeof FORMS)[number]
  const HOME = '/Users/someone'
  const PROJECT = `${HOME}/Library/CloudStorage/Drive/Мо\u0439 кафе\u0301`
  /** A disk of macOS: it finds a name in either form, and says it as it keeps it. */
  const macDisk = (tree: Record<string, string>, kept: Form): FileSystem => {
    const inner = treeFs(Object.fromEntries(Object.entries(tree).map(([path, value]) => [path.normalize('NFC'), value.normalize('NFC')])))
    return {
      lstat: (path) => inner.lstat(path.normalize('NFC')),
      realpath: (path) => inner.realpath(path.normalize('NFC'))?.normalize(kept) ?? null,
      readdir: (path) => inner.readdir(path.normalize('NFC'))?.map((name) => name.normalize(kept)) ?? null,
      readFile: () => null,
    }
  }
  const tree = { [`${PROJECT}/.scratch/notes.md`]: 'file', [`${PROJECT}/wt/a.ts`]: 'file', [`${HOME}/Library/Keychains/x`]: 'file' }
  const project = (form: Form, more: Partial<RootsInput> = {}): Omit<RootsInput, 'recorded'> => ({
    ...base,
    platform: 'darwin',
    worktrees: [`${PROJECT}/wt`.normalize(form)],
    scratch: `${PROJECT}/.scratch`.normalize(form),
    runTemp: null,
    scratchpad: null,
    home: HOME,
    dataDir: null,
    harnessHome: null,
    otherSessions: [],
    otherWorktrees: [],
    ...more,
  })

  it('macOS: a target is inside the root in every spelling of the disk, the root and the target; the rest of Library stays hard', () => {
    for (const kept of FORMS)
      for (const root of FORMS)
        for (const asked of FORMS) {
          const name = `disk ${kept}, root ${root}, target ${asked}`
          const mac = rootsOf(project(root, { fs: macDisk(tree, kept) }))
          expect(kind(`${PROJECT}/.scratch/notes.md`.normalize(asked), 'write', mac), name).toBe('inside:scratch')
          expect(kind(`${PROJECT}/.scratch/new/a.md`.normalize(asked), 'write', mac), name).toBe('inside:scratch')
          expect(kind(`${PROJECT}/wt`.normalize(asked), 'write', mac), name).toBe('is-root:worktree')
          expect(kind(`${PROJECT}/wt`.normalize(asked), 'delete', mac), name).toBe('is-root:worktree')
          expect(kind(`${PROJECT}/other.md`.normalize(asked), 'write', mac), name).toBe('hard:library')
          expect(kind(`${HOME}/Library/Keychains/x`, 'read', mac), name).toBe('hard:library')
        }
  })

  it('Linux: the two spellings are two folders, and only the one written is the root', () => {
    for (const root of FORMS) {
      const other = root === 'NFC' ? 'NFD' : 'NFC'
      const linux = rootsOf({ ...project(root), platform: 'linux', fs: nothing })
      expect(kind(`${PROJECT}/.scratch/a.md`.normalize(root), 'write', linux)).toBe('inside:scratch')
      expect(kind(`${PROJECT}/.scratch/a.md`.normalize(other), 'write', linux)).toBe('hard:library')
    }
  })

  it('Windows: two folders as well', () => {
    const windows = rootsOf({ ...base, platform: 'win32', worktrees: ['C:\\w\\\u0439'], scratch: null, runTemp: null, scratchpad: null, home: null, dataDir: null, harnessHome: null, otherSessions: [], otherWorktrees: [], fs: nothing })
    expect(kind('C:\\w\\\u0439\\a', 'write', windows)).toBe('inside:worktree')
    expect(kind('C:\\w\\\u0438\u0306\\a', 'write', windows)).toBe('outside')
  })

  it('macOS: a hard area is hard in either spelling, also one that is not on the disk yet', () => {
    for (const area of FORMS)
      for (const asked of FORMS) {
        const mac = rootsOf({ ...base, platform: 'darwin', otherWorktrees: ['/work/\u0439/07'.normalize(area)], home: '/Users/\u0439'.normalize(area) })
        expect(kind('/work/\u0439/07/a.ts'.normalize(asked), 'write', mac)).toBe('hard:other-worktree')
        expect(kind('/work/\u0439'.normalize(asked), 'delete', mac)).toBe('hard:other-worktree')
        expect(kind('/Users/\u0439/.ssh/id'.normalize(asked), 'read', mac)).toBe('hard:ssh')
      }
  })

  // The deepest area wins, and an accent of its own character makes a path longer, not deeper.
  it('macOS: a hard area inside a root, or at its place, wins over the root in every spelling', () => {
    const wt = `/work/${'\u0439'.repeat(12)}`
    for (const root of FORMS)
      for (const area of FORMS)
        for (const asked of FORMS)
          for (const kept of FORMS) {
            const name = `root ${root}, area ${area}, target ${asked}, disk ${kept}`
            const roots = (hard: string): Roots => rootsOf({ ...base, platform: 'darwin', worktrees: [wt.normalize(root)], otherWorktrees: [hard.normalize(area)], fs: macDisk({ [`${wt}/n/a.ts`]: 'file' }, kept) })
            expect(kind(`${wt}/n/a.ts`.normalize(asked), 'write', roots(`${wt}/n`)), name).toBe('hard:other-worktree')
            expect(kind(`${wt}/b.ts`.normalize(asked), 'write', roots(`${wt}/n`)), name).toBe('inside:worktree')
            expect(kind(`${wt}/n/a.ts`.normalize(asked), 'write', roots(wt)), name).toBe('hard:other-worktree')
          }
  })

  it('macOS: of two roots the inner one holds the path, whatever the spelling of the outer', () => {
    const outer = `/work/${'\u0439'.repeat(12)}`
    // The outer root is recorded with the longer spelling, the inner one with the shorter.
    const recorded = { [outer]: outer.normalize('NFD'), [`${outer}/s`]: `${outer}/s` }
    const mac = rootsOfRecorded({ ...project('NFC'), worktrees: [outer], scratch: `${outer}/s`, home: null, recorded, fs: nothing })
    expect(kind(`${outer}/s/a.md`, 'write', mac)).toBe('inside:scratch')
    expect(kind(`${outer}/s`, 'write', mac)).toBe('is-root:scratch')
  })

  it('macOS: a root replaced by a link since the Run started is no root in either spelling', () => {
    for (const asked of FORMS) {
      const recorded = { ['/w/\u0439'.normalize('NFC')]: '/w/\u0439'.normalize('NFD') }
      const mac = rootsOfRecorded({ ...project('NFD'), worktrees: ['/w/\u0439'.normalize('NFD')], scratch: null, recorded, fs: macDisk({ '/w/\u0439': '-> /w/other', '/w/other/a': 'file' }, 'NFD') })
      expect(kind('/w/\u0439/a'.normalize(asked), 'write', mac)).toBe('symlink-on-path')
    }
  })

  it('macOS: a link on the configured path of a root is the machine\'s own, whatever the spelling of the root and of the target', () => {
    for (const root of FORMS)
      for (const asked of FORMS) {
        const mac = rootsOf({ ...project('NFC'), worktrees: ['/l\u0439/wt'.normalize(root)], scratch: null, fs: macDisk({ '/l\u0439': '-> /real', '/real/wt/a': 'file' }, 'NFD') })
        expect(kind('/l\u0439/wt/a'.normalize(asked), 'write', mac), `root ${root}, target ${asked}`).toBe('inside:worktree')
      }
  })

  it('macOS: a root recorded before its folder was made is the same root when the disk keeps the other spelling', () => {
    for (const root of FORMS)
      for (const kept of FORMS) {
        const path = '/w/\u0439'.normalize(root)
        // Nothing was there when the Run started: the real path is the one written.
        const mac = rootsOfRecorded({ ...project('NFC'), worktrees: [path], scratch: null, recorded: { [path]: path }, fs: macDisk({ '/w/\u0439/a': 'file' }, kept) })
        expect(kind(`${path}/a`, 'write', mac), `root ${root}, disk ${kept}`).toBe('inside:worktree')
      }
  })

  it('macOS: a hard area is hard where the letter case and the form of a mark differ at once', () => {
    // The small letter is one character, its capital two; without its case the dotted capital I is two characters, not one.
    for (const [small, capital] of [['\u01f0', 'J\u030c'], ['\u0390', '\u03aa\u0301'], ['i\u0307', '\u0130']] as const)
      for (const [area, asked] of [[small, capital], [capital, small]] as const) {
        const mac = rootsOf({ ...base, platform: 'darwin', otherWorktrees: [`/work/${area}/07`] })
        expect(kind(`/work/${asked}/07/a.ts`, 'write', mac), asked).toBe('hard:other-worktree')
        const wt = `/work/${asked.repeat(12)}`
        const nested = rootsOf({ ...base, platform: 'darwin', worktrees: [wt], otherWorktrees: [`/work/${area.repeat(12)}/n`] })
        expect(kind(`${wt}/n/a.ts`, 'write', nested), asked).toBe('hard:other-worktree')
        expect(kind(`${wt}/a.ts`, 'write', nested), asked).toBe('inside:worktree')
        // A glob takes a name in any case, as a shell may be set to.
        const linked = rootsOf({ ...project('NFC'), worktrees: ['/w/wt'], scratch: null, fs: treeFs({ [`/w/wt/${area}l`]: '-> /w/out', '/w/out/x': 'file' }) })
        expect(kind(`/w/wt/${asked}*`, 'delete', linked), asked).toBe('symlink-on-path')
      }
  })

  it('macOS: a glob matches an entry in either spelling, so a link among them is seen; Linux tells them apart', () => {
    const wt = '/w/wt'
    for (const kept of FORMS)
      for (const asked of FORMS) {
        const disk = macDisk({ [`${wt}/d/\u0439l`]: '-> /w/out', [`${wt}/d/a`]: 'file', '/w/out/x': 'file' }, kept)
        const mac = rootsOf({ ...project('NFC'), worktrees: [wt], scratch: null, fs: disk })
        expect(kind(`${wt}/d/\u0439*`.normalize(asked), 'delete', mac), `${kept} ${asked}`).toBe('symlink-on-path')
        // `??` matches the two letters a person counts; the letter without its mark, the name as the disk writes it.
        expect(kind(`${wt}/d/??`, 'delete', mac), kept).toBe('symlink-on-path')
        expect(kind(`${wt}/d/\u0438*`, 'delete', mac), kept).toBe(kept === 'NFD' ? 'symlink-on-path' : 'inside:worktree')
        expect(kind(`${wt}/d/a*`, 'delete', mac)).toBe('inside:worktree')
        const linux = rootsOf({ ...project('NFC'), platform: 'linux', worktrees: [wt], scratch: null, fs: disk })
        expect(kind(`${wt}/d/\u0439*`.normalize(asked), 'delete', linux), `${kept} ${asked}`).toBe(kept === asked ? 'symlink-on-path' : 'inside:worktree')
      }
  })
})
