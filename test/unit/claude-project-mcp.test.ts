// What the inventory reads from the Project's record in the user's .claude.json, now that it runs outside the
// Project (worfy-mcp-live ticket 14; src/main/vendors/claude/project-mcp.ts): the key Claude Code files that record
// under (claudeConfigKey: its `Axe`, `lr`, `cr` and `E8`), and the record's servers. Only temp folders: the record is
// read from the home folder or CLAUDE_CONFIG_DIR the test gives, never from the real one.
import { execFileSync } from 'node:child_process'
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { claudeConfigKey, claudeJsonPath, configuredServerNames, projectLocalMcp, type KeyDisk } from '../../src/main/vendors/claude/project-mcp'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) removeTestTree(dir)
})

function temp(): string {
  // The long form on Windows too (no RUNNER~1), as git writes it into a worktree's files.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-project-mcp-')))
  made.push(dir)
  return dir
}

const write = (file: string, value: unknown): void => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}

/** The environment of a Claude Code whose home folder is `home`, on Windows too. */
const homeIs = (home: string): Record<string, string> => ({ HOME: home, USERPROFILE: home })

/** A folder as Claude Code writes it as a key: forward slashes on Windows. */
const asKey = (folder: string): string => (process.platform === 'win32' ? folder.replaceAll('\\', '/') : folder)

const git = (at: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: at, stdio: 'pipe' })
}

/** A disk of Windows paths in memory: `files` by path, and the folders that exist. */
function windowsDisk(files: Record<string, string>, folders: string[]): KeyDisk {
  const known = new Set([...Object.keys(files), ...folders].map((path) => path.toLowerCase()))
  return { exists: (path) => known.has(path.toLowerCase()), read: (path) => files[path] ?? null, real: (path) => path }
}

describe('claudeJsonPath', () => {
  it('on Windows is in USERPROFILE, where Claude Code has its home folder, whatever HOME the user set (worfy-polish ticket 546)', () => {
    expect(claudeJsonPath({ HOME: 'D:\\home', USERPROFILE: 'C:\\Users\\user' }, 'win32')).toBe('C:\\Users\\user\\.claude.json')
    // Windows names a variable in any case.
    expect(claudeJsonPath({ HOME: 'D:\\home', UserProfile: 'C:\\Users\\user' }, 'win32')).toBe('C:\\Users\\user\\.claude.json')
    expect(claudeJsonPath({ HOME: 'D:\\home', USERPROFILE: 'C:\\Users\\user', CLAUDE_CONFIG_DIR: 'E:\\claude' }, 'win32')).toBe('E:\\claude\\.claude.json')
  })

  it('elsewhere is in HOME, and a USERPROFILE says nothing', () => {
    expect(claudeJsonPath({ HOME: '/home/user', USERPROFILE: '/elsewhere' }, 'linux')).toBe('/home/user/.claude.json')
  })
})

describe('claudeConfigKey on Windows', () => {
  it('is the folder with forward slashes outside git', () => {
    expect(claudeConfigKey('D:\\work\\proj\\', 'win32', windowsDisk({}, []))).toBe('D:/work/proj')
  })

  it('is the git root with forward slashes, from a folder inside it', () => {
    expect(claudeConfigKey('D:\\work\\proj\\src\\a', 'win32', windowsDisk({}, ['D:\\work\\proj\\.git']))).toBe('D:/work/proj')
  })

  it('is the main checkout for a linked worktree', () => {
    const disk = windowsDisk(
      {
        'D:\\work\\proj\\.claude\\worktrees\\w\\.git': 'gitdir: D:/work/proj/.git/worktrees/w\n',
        'D:\\work\\proj\\.git\\worktrees\\w\\commondir': '../..\n',
        'D:\\work\\proj\\.git\\worktrees\\w\\gitdir': 'D:/work/proj/.claude/worktrees/w/.git\n',
      },
      ['D:\\work\\proj\\.git'],
    )
    expect(claudeConfigKey('D:\\work\\proj\\.claude\\worktrees\\w', 'win32', disk)).toBe('D:/work/proj')
  })
})

describe('claudeConfigKey over real git', () => {
  it('is the main checkout for a worktree, and the inner repository for a nested one', () => {
    const home = temp()
    const root = join(home, 'project')
    mkdirSync(root)
    git(root, 'init', '-q', '-b', 'main')
    git(root, 'commit', '-q', '--allow-empty', '-m', 'first')
    const worktree = join(root, '.claude', 'worktrees', 'w')
    git(root, 'worktree', 'add', '-q', worktree)
    const inner = join(root, 'vendor', 'inner')
    mkdirSync(join(inner, 'src'), { recursive: true })
    git(inner, 'init', '-q', '-b', 'main')
    expect(claudeConfigKey(join(root, 'src'))).toBe(asKey(root))
    expect(claudeConfigKey(worktree)).toBe(asKey(root))
    expect(claudeConfigKey(join(inner, 'src'))).toBe(asKey(inner))
  })

  it('is the bare repository’s folder for a worktree of it, `repo/.bare` and `repo.git` alike', () => {
    const home = temp()
    const source = join(home, 'source')
    mkdirSync(source)
    git(source, 'init', '-q', '-b', 'main')
    git(source, 'commit', '-q', '--allow-empty', '-m', 'first')
    for (const bare of [join(home, 'repo', '.bare'), join(home, 'other.git')]) {
      git(home, 'clone', '-q', '--bare', source, bare)
      const worktree = join(bare, '..', `${bare.endsWith('.git') ? 'other' : 'repo'}-main`)
      git(bare, 'worktree', 'add', '-q', worktree, 'main')
      expect(claudeConfigKey(worktree)).toBe(asKey(bare))
    }
  })
})

describe('projectLocalMcp', () => {
  it('reads the record of the main checkout for a Session in a worktree', () => {
    const home = temp()
    const root = join(home, 'project')
    mkdirSync(root)
    git(root, 'init', '-q', '-b', 'main')
    git(root, 'commit', '-q', '--allow-empty', '-m', 'first')
    const worktree = join(root, '.claude', 'worktrees', 'w')
    git(root, 'worktree', 'add', '-q', worktree)
    write(join(home, '.claude.json'), { projects: { [asKey(root)]: { mcpServers: { tracker: { command: 'tracker' } } }, [asKey(worktree)]: { mcpServers: { other: { command: 'x' } } } } })
    expect(projectLocalMcp(worktree, homeIs(home))).toEqual({ servers: { tracker: { command: 'tracker' } }, disabled: [] })
  })

  it('keeps a server as written, leaves out a turned-off one and a shape Claude Code refuses, and names the turned-off ones', () => {
    const home = temp()
    const config = join(home, 'config')
    const folder = join(home, 'project')
    mkdirSync(folder, { recursive: true })
    // unscaled: a field of a server's configuration handed through as written, not a limit of the test
    const remote = { type: 'http', url: 'https://${HOST}/mcp', headersHelper: 'helper', oauth: { clientId: 'c' }, timeout: 1000 }
    write(join(config, '.claude.json'), {
      projects: {
        [asKey(folder)]: {
          mcpServers: { remote, socket: { type: 'ws', url: 'ws://localhost:1' }, off: { command: 'off' }, bad: { command: 3 }, ide: { type: 'sse-ide', url: 'x' } },
          disabledMcpServers: ['off', 'from-mcp-json', 7],
        },
      },
    })
    expect(projectLocalMcp(folder, { ...homeIs(home), CLAUDE_CONFIG_DIR: config })).toEqual({
      servers: { remote, socket: { type: 'ws', url: 'ws://localhost:1' } },
      disabled: ['off', 'from-mcp-json'],
    })
  })

  it('reads a file that starts with a byte order mark, as the names of the servers are read (worfy-polish ticket 546)', () => {
    const home = temp()
    const folder = join(home, 'project')
    mkdirSync(folder)
    write(join(home, '.claude.json'), `\uFEFF${JSON.stringify({ projects: { [asKey(folder)]: { mcpServers: { tracker: { command: 'tracker' } } } } })}`)
    expect(projectLocalMcp(folder, homeIs(home)).servers).toEqual({ tracker: { command: 'tracker' } })
  })

  it('gives nothing without a record, or without .claude.json', () => {
    const home = temp()
    expect(projectLocalMcp(join(home, 'none'), homeIs(home))).toEqual({ servers: {}, disabled: [] })
    write(join(home, '.claude.json'), { projects: { '/elsewhere': { mcpServers: { x: { command: 'x' } } } } })
    expect(projectLocalMcp(join(home, 'none'), homeIs(home))).toEqual({ servers: {}, disabled: [] })
  })
})

// worfy-polish ticket 334: an Integration's server gets none of these names, before the MCP inventory ever answered.
describe('configuredServerNames', () => {
  it('names the user`s servers, those of the Project`s record, a turned-off one too, and those of each .mcp.json up from the folder', async () => {
    const home = temp()
    const root = join(home, 'project')
    const folder = join(root, 'packages', 'app')
    mkdirSync(folder, { recursive: true })
    mkdirSync(join(root, '.git'))
    write(join(home, '.claude.json'), {
      mcpServers: { user: { command: 'u' }, shared: { command: 's' } },
      projects: { [asKey(root)]: { mcpServers: { local: { command: 'l' }, off: { command: 'o' } }, disabledMcpServers: ['off'] }, '/elsewhere': { mcpServers: { other: { command: 'x' } } } },
    })
    write(join(root, '.mcp.json'), { mcpServers: { shared: { command: 's' }, jira: { type: 'http', url: 'https://jira.example.com' } } })
    write(join(folder, '.mcp.json'), { mcpServers: { inner: { command: 'i' } } })
    expect((await configuredServerNames(folder, homeIs(home))).sort()).toEqual(['inner', 'jira', 'local', 'off', 'shared', 'user'])
    // The folder by a link to it: Claude Code runs in the real one.
    const link = join(home, 'link')
    symlinkSync(folder, link, 'junction')
    expect((await configuredServerNames(link, homeIs(home))).sort()).toEqual(['inner', 'jira', 'local', 'off', 'shared', 'user'])
  })

  it('reads .claude.json of CLAUDE_CONFIG_DIR, and a file that cannot be read gives no name', async () => {
    const home = temp()
    const config = join(home, 'config')
    const folder = join(home, 'project')
    mkdirSync(folder)
    write(join(home, '.claude.json'), { mcpServers: { first: { command: 'x' } } })
    write(join(config, '.claude.json'), { mcpServers: { second: { command: 'x' } } })
    write(join(folder, '.mcp.json'), '{ "mcpServers": ')
    expect(await configuredServerNames(folder, { ...homeIs(home), CLAUDE_CONFIG_DIR: config })).toEqual(['second'])
    write(join(config, '.claude.json'), { mcpServers: ['jira'], projects: 3 })
    expect(await configuredServerNames(folder, { ...homeIs(home), CLAUDE_CONFIG_DIR: config })).toEqual([])
  })

  it('reads a file that starts with a byte order mark, as PowerShell 5 writes it', async () => {
    const home = temp()
    const folder = join(home, 'project')
    write(join(home, '.claude.json'), `\uFEFF${JSON.stringify({ mcpServers: { user: { command: 'u' } } })}`)
    write(join(folder, '.mcp.json'), `\uFEFF${JSON.stringify({ mcpServers: { jira: { command: 'j' } } })}`)
    expect((await configuredServerNames(folder, homeIs(home))).sort()).toEqual(['jira', 'user'])
  })

  it('files that never answer add no names within one limit for all of them, and the others do', async () => {
    const home = temp()
    const folder = join(home, 'project')
    write(join(home, '.claude.json'), { mcpServers: { user: { command: 'u' } } })
    write(join(home, '.mcp.json'), { mcpServers: { slow: { command: 's' } } })
    write(join(folder, '.mcp.json'), { mcpServers: { jira: { command: 'j' } } })
    const hung: string[] = []
    const textOf = (file: string): Promise<string> => {
      if (file.endsWith('.claude.json') || file === join(folder, '.mcp.json')) return Promise.resolve(readFileSync(file, 'utf8'))
      hung.push(file)
      return new Promise(() => undefined)
    }
    expect((await configuredServerNames(folder, homeIs(home), { limitMs: ms(50), textOf })).sort()).toEqual(['jira', 'user'])
    expect(hung.length).toBeGreaterThan(1)
  })

  it.skipIf(process.platform === 'win32')('a pipe as .mcp.json is not opened at all', async () => {
    const home = temp()
    const folder = join(home, 'project')
    mkdirSync(folder)
    write(join(home, '.claude.json'), { mcpServers: { user: { command: 'u' } } })
    const pipe = join(folder, '.mcp.json')
    execFileSync('mkfifo', [pipe])
    // A writer that says nothing: whoever opens the pipe waits until it is closed.
    const writer = openSync(pipe, constants.O_RDWR | constants.O_NONBLOCK)
    try {
      const early = await Promise.race([configuredServerNames(folder, homeIs(home), { limitMs: ms(60_000) }), new Promise((done) => setTimeout(() => done('waits for the pipe'), ms(1000)))])
      expect(early).toEqual(['user'])
    } finally {
      closeSync(writer)
    }
  })
})
