// Reading Claude memory (worfy-memory ticket 01): the folder of a repository's memory as Claude Code finds it, its
// entries and the size of its index. Every case runs on a fixture folder: the real ~/.claude is never read.
import { execFileSync } from 'node:child_process'
import { constants } from 'node:fs'
import { mkdir, mkdtemp, open, readdir, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, posix, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  claudeMemoryDir,
  INDEX_CHAR_LIMIT,
  INDEX_LINE_LIMIT,
  indexSize,
  insideFolder,
  MEMORY_READ_CAP,
  parseMemoryEntry,
  readClaudeMemory,
} from '../../src/main/claude-home/memory'
import { projectDirName } from '../../src/main/claude-home/registry'
import type { KeyDisk } from '../../src/main/vendors/claude/project-mcp'

let fixture: string
let home: string

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'worfy-claude-memory-')))
  home = join(fixture, 'home')
  await mkdir(home)
})

afterEach(async () => {
  await rm(fixture, { recursive: true, force: true })
})

/** A git repository at `root`: a `.git` folder is all Claude Code looks for. */
async function repo(root: string): Promise<string> {
  await mkdir(join(root, '.git'), { recursive: true })
  return root
}

/** A linked worktree `wt` of the repository `main`, as `git worktree add` leaves it. */
async function linkedWorktree(main: string, wt: string): Promise<void> {
  const gitDir = join(main, '.git', 'worktrees', 'wt')
  await mkdir(gitDir, { recursive: true })
  await mkdir(wt, { recursive: true })
  await writeFile(join(gitDir, 'commondir'), '../..\n')
  await writeFile(join(gitDir, 'gitdir'), `${join(wt, '.git')}\n`)
  await writeFile(join(wt, '.git'), `gitdir: ${gitDir}\n`)
}

const entry = (fields: Record<string, string>, body = 'Body.\n'): string =>
  `---\n${Object.entries(fields)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')}\n---\n\n${body}`

describe('the folder of a repository’s Claude memory, in the order of Claude Code', () => {
  it('defaults to <~/.claude>/projects/<projectDirName of the root>/memory', async () => {
    const root = await repo(join(fixture, 'work', 'proj'))
    const dir = claudeMemoryDir({ root, env: {}, home })
    expect(dir).toEqual({ path: join(home, '.claude', 'projects', projectDirName(root), 'memory'), source: 'default' })
  })

  it('takes CLAUDE_COWORK_MEMORY_PATH_OVERRIDE first, before the setting and the default', async () => {
    const root = await repo(join(fixture, 'proj'))
    const override = join(fixture, 'override-memory')
    const dir = claudeMemoryDir({ root, env: { CLAUDE_COWORK_MEMORY_PATH_OVERRIDE: `${override}/` }, home, autoMemoryDirectory: join(fixture, 'setting') })
    expect(dir).toEqual({ path: override, source: 'override' })
  })

  it('takes the setting autoMemoryDirectory next, with ~/ expanded to the home folder', async () => {
    const root = await repo(join(fixture, 'proj'))
    expect(claudeMemoryDir({ root, env: {}, home, autoMemoryDirectory: join(fixture, 'setting') })).toEqual({ path: join(fixture, 'setting'), source: 'setting' })
    expect(claudeMemoryDir({ root, env: {}, home, autoMemoryDirectory: '~/notes/memory' })).toEqual({ path: join(home, 'notes', 'memory'), source: 'setting' })
  })

  it('does not expand ~ in the env override, and falls back to the default for a value Claude Code rejects', async () => {
    const root = await repo(join(fixture, 'proj'))
    const fallback = { path: join(home, '.claude', 'projects', projectDirName(root), 'memory'), source: 'default' }
    for (const bad of ['relative/memory', '~/memory', '/', '/a']) {
      expect(claudeMemoryDir({ root, env: { CLAUDE_COWORK_MEMORY_PATH_OVERRIDE: bad }, home }), bad).toEqual(fallback)
    }
    for (const bad of ['~/../escape', '~/', 'relative']) {
      expect(claudeMemoryDir({ root, env: {}, home, autoMemoryDirectory: bad }), bad).toEqual(fallback)
    }
  })

  it('takes the base from CLAUDE_CONFIG_DIR, and from CLAUDE_CODE_REMOTE_MEMORY_DIR before it', async () => {
    const root = await repo(join(fixture, 'proj'))
    const config = join(fixture, 'config')
    const remote = join(fixture, 'remote')
    expect(claudeMemoryDir({ root, env: { CLAUDE_CONFIG_DIR: config }, home }).path).toBe(join(config, 'projects', projectDirName(root), 'memory'))
    expect(claudeMemoryDir({ root, env: { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_REMOTE_MEMORY_DIR: remote }, home }).path).toBe(
      join(remote, 'projects', projectDirName(root), 'memory'),
    )
  })

  it('names the folder CLAUDE_CODE_PROJECT_DIR_NAME only with CLAUDE_CONFIG_DIR set and a name Claude Code accepts', async () => {
    const root = await repo(join(fixture, 'proj'))
    const config = join(fixture, 'config')
    const named = (env: Record<string, string>): string => claudeMemoryDir({ root, env, home }).path
    expect(named({ CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_PROJECT_DIR_NAME: 'my_proj-1' })).toBe(join(config, 'projects', 'my_proj-1', 'memory'))
    expect(named({ CLAUDE_CODE_PROJECT_DIR_NAME: 'my_proj-1' })).toBe(join(home, '.claude', 'projects', projectDirName(root), 'memory'))
    for (const bad of ['a/b', 'con', 'x'.repeat(65), '']) {
      expect(named({ CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_PROJECT_DIR_NAME: bad }), bad).toBe(join(config, 'projects', projectDirName(root), 'memory'))
    }
    // The remote base is not the configuration folder, so the name is the path's again.
    expect(named({ CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_REMOTE_MEMORY_DIR: join(fixture, 'remote'), CLAUDE_CODE_PROJECT_DIR_NAME: 'my_proj-1' })).toBe(
      join(fixture, 'remote', 'projects', projectDirName(root), 'memory'),
    )
  })

  it('shortens a name longer than 200 characters and adds the hash, by projectDirName', async () => {
    const root = await repo(join(fixture, 'a'.repeat(120), 'b'.repeat(120)))
    const name = basename(dirname(claudeMemoryDir({ root, env: {}, home }).path))
    expect(name).toBe(projectDirName(root))
    expect(name).toMatch(/^[A-Za-z0-9-]{200}-[0-9a-z]+$/)
  })

  it('keys a linked worktree and a subfolder by the canonical git root, the main checkout', async () => {
    const main = await repo(join(fixture, 'main'))
    const wt = join(fixture, 'trees', 'wt')
    await linkedWorktree(main, wt)
    await mkdir(join(main, 'src', 'deep'), { recursive: true })
    const expected = join(home, '.claude', 'projects', projectDirName(main), 'memory')
    expect(claudeMemoryDir({ root: wt, env: {}, home }).path).toBe(expected)
    expect(claudeMemoryDir({ root: join(main, 'src', 'deep'), env: {}, home }).path).toBe(expected)
  })

  it('keys a folder outside git by the folder itself', async () => {
    const plain = join(fixture, 'plain')
    await mkdir(plain)
    expect(claudeMemoryDir({ root: plain, env: {}, home }).path).toBe(join(home, '.claude', 'projects', projectDirName(plain), 'memory'))
  })

  describe('on Windows', () => {
    const disk = (files: Record<string, string>): KeyDisk => ({
      exists: (path) => Object.keys(files).some((name) => name === path || name.startsWith(`${path}\\`)),
      read: (path) => files[path] ?? null,
      real: (path) => path,
    })

    it('names the folder like the transcripts folder, C:\\a\\b → C--a-b, under %USERPROFILE%\\.claude', () => {
      const dir = claudeMemoryDir({ root: 'C:\\Users\\owner\\repo', env: {}, home: 'C:\\Users\\owner', platform: 'win32', disk: disk({ 'C:\\Users\\owner\\repo\\.git\\HEAD': 'ref' }) })
      expect(dir).toEqual({ path: 'C:\\Users\\owner\\.claude\\projects\\C--Users-owner-repo\\memory', source: 'default' })
      expect(win32.basename(win32.dirname(dir.path))).toBe(projectDirName('C:\\Users\\owner\\repo'))
    })

    it('keys a linked worktree by its main checkout, and takes CLAUDE_CONFIG_DIR as the base', () => {
      const files = {
        'D:\\src\\main\\.git\\HEAD': 'ref',
        'D:\\src\\main\\.git\\worktrees\\wt\\commondir': '../..',
        'D:\\src\\main\\.git\\worktrees\\wt\\gitdir': 'D:/wt/.git',
        'D:\\wt\\.git': 'gitdir: D:/src/main/.git/worktrees/wt',
      }
      const dir = claudeMemoryDir({ root: 'D:\\wt', env: { CLAUDE_CONFIG_DIR: 'E:\\claude' }, home: 'C:\\Users\\owner', platform: 'win32', disk: disk(files) })
      expect(dir.path).toBe('E:\\claude\\projects\\D--src-main\\memory')
    })

    it('expands ~\\ in the setting and rejects a drive root and a UNC path', () => {
      const at = { root: 'C:\\repo', env: {}, home: 'C:\\Users\\owner', platform: 'win32' as const, disk: disk({ 'C:\\repo\\.git\\HEAD': 'ref' }) }
      expect(claudeMemoryDir({ ...at, autoMemoryDirectory: '~\\mem' }).path).toBe('C:\\Users\\owner\\mem')
      expect(claudeMemoryDir({ ...at, autoMemoryDirectory: 'C:\\' }).source).toBe('default')
      expect(claudeMemoryDir({ ...at, autoMemoryDirectory: '\\\\server\\share\\mem' }).source).toBe('default')
    })
  })

  it('reads autoMemoryDirectory from the repository’s .claude/settings.local.json before the user settings', async () => {
    const root = await repo(join(fixture, 'proj'))
    await mkdir(join(home, '.claude'), { recursive: true })
    await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: join(fixture, 'user-mem') }))
    expect((await readClaudeMemory([root], { env: {}, home }))[0]!.dir).toBe(join(fixture, 'user-mem'))
    await mkdir(join(root, '.claude'))
    await writeFile(join(root, '.claude', 'settings.local.json'), JSON.stringify({ autoMemoryDirectory: join(fixture, 'local-mem') }))
    expect((await readClaudeMemory([root], { env: {}, home }))[0]!.dir).toBe(join(fixture, 'local-mem'))
  })
})

describe('an entry of Claude memory', () => {
  it('reads name, description, type and originSessionId from the frontmatter', () => {
    for (const type of ['user', 'feedback', 'project', 'reference'] as const) {
      const parsed = parseMemoryEntry(
        entry({ name: `pick-${type}`, description: '"Owner: prefers short reports"', type, originSessionId: '0a1b2c3d-0000-4000-8000-000000000001', modified: '2026-11-30T10:00:00Z' }),
      )
      expect(parsed).toEqual({
        name: `pick-${type}`,
        description: 'Owner: prefers short reports',
        type,
        originSessionId: '0a1b2c3d-0000-4000-8000-000000000001',
        modified: '2026-11-30T10:00:00Z',
      })
    }
  })

  it('reads the provenance Claude Code stamps under metadata, and a folded description', () => {
    const text = [
      '---',
      'name: ci-cost',
      'description: >-',
      '  Repository is public:',
      '  standard runners are free',
      'metadata:',
      '  node_type: memory',
      '  type: reference',
      "  originSessionId: 'abc-123'",
      '  modified: 2026-11-29T08:00:00.000Z',
      '---',
      '',
      'Body',
    ].join('\r\n')
    expect(parseMemoryEntry(`\uFEFF${text}`)).toEqual({
      name: 'ci-cost',
      description: 'Repository is public: standard runners are free',
      type: 'reference',
      originSessionId: 'abc-123',
      modified: '2026-11-29T08:00:00.000Z',
    })
  })

  it('gives nulls for a file without frontmatter and an unknown type', () => {
    expect(parseMemoryEntry('Just text\n')).toEqual({ name: null, description: null, type: null, originSessionId: null, modified: null })
    expect(parseMemoryEntry(entry({ name: 'x', type: 'other' })).type).toBeNull()
  })
})

describe('the size of the index MEMORY.md', () => {
  it('counts lines and characters after trim, against 200 lines and 25 000 characters', () => {
    expect(INDEX_LINE_LIMIT).toBe(200)
    expect(INDEX_CHAR_LIMIT).toBe(25_000)
    expect(indexSize('\n\n- [a](a.md) — one\n- [b](b.md) — two\n\n')).toEqual({ lines: 2, chars: 35, overLines: false, overChars: false })
  })

  it('shows the step over the line limit: 200 lines fit, 201 do not', () => {
    const lines = (count: number): string => Array.from({ length: count }, (_, index) => `- [e${index}](e${index}.md)`).join('\n')
    expect(indexSize(lines(200))).toMatchObject({ lines: 200, overLines: false })
    expect(indexSize(lines(201))).toMatchObject({ lines: 201, overLines: true })
  })

  it('shows the step over the character limit: 25 000 fit, 25 001 do not', () => {
    expect(indexSize('x'.repeat(25_000))).toMatchObject({ chars: 25_000, overChars: false })
    expect(indexSize(`  ${'x'.repeat(25_001)}  `)).toMatchObject({ chars: 25_001, overChars: true })
  })

  it('counts a Cyrillic index in UTF-16 characters, not UTF-8 bytes, so it is not over before Claude Code says so', () => {
    const text = 'ж'.repeat(20_000)
    expect(Buffer.byteLength(text, 'utf8')).toBe(40_000)
    expect(indexSize(text)).toEqual({ lines: 1, chars: 20_000, overLines: false, overChars: false })
  })
})

describe('reading the memory of a Project’s repositories', () => {
  async function memoryOf(root: string, files: Record<string, string>): Promise<string> {
    const dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
    await mkdir(dir, { recursive: true })
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
    return dir
  }

  it('gives each repository its own folder, index and entries', async () => {
    const app = await repo(join(fixture, 'multi', 'app'))
    const api = await repo(join(fixture, 'multi', 'api'))
    const appDir = await memoryOf(app, {
      'MEMORY.md': '- [CI cost](ci-cost.md) — runners are free\n',
      'ci-cost.md': entry({ name: 'ci-cost', description: 'runners', type: 'reference', originSessionId: 's-1' }),
      'orphan.md': entry({ name: 'orphan', type: 'feedback' }),
      'notes.txt': 'not an entry',
    })
    const apiDir = await memoryOf(api, { 'MEMORY.md': '- [Owner](./owner.md)\n', 'owner.md': entry({ name: 'owner', type: 'user' }) })
    await utimes(join(appDir, 'ci-cost.md'), new Date('2026-11-01T00:00:00Z'), new Date('2026-11-01T00:00:00Z'))

    const [first, second] = await readClaudeMemory([app, api], { env: {}, home })
    expect(first).toMatchObject({ root: app, dir: appDir, source: 'default', exists: true, index: { lines: 1, overLines: false, overChars: false } })
    expect(first!.entries.map(({ file, name, type, originSessionId, inIndex }) => ({ file, name, type, originSessionId, inIndex }))).toEqual([
      { file: 'ci-cost.md', name: 'ci-cost', type: 'reference', originSessionId: 's-1', inIndex: true },
      { file: 'orphan.md', name: 'orphan', type: 'feedback', originSessionId: null, inIndex: false },
    ])
    expect(first!.entries[0]!.mtimeMs).toBe(new Date('2026-11-01T00:00:00Z').getTime())
    expect(second).toMatchObject({ root: api, dir: apiDir, exists: true })
    expect(second!.entries.map(({ file, inIndex }) => ({ file, inIndex }))).toEqual([{ file: 'owner.md', inIndex: true }])
  })

  it('answers a repository without a memory folder with no index and no entries', async () => {
    const root = await repo(join(fixture, 'fresh'))
    const [read] = await readClaudeMemory([root], { env: {}, home })
    expect(read).toEqual({ root, dir: join(home, '.claude', 'projects', projectDirName(root), 'memory'), source: 'default', readOnly: null, exists: false, index: null, entries: [] })
  })

  it('names a memory folder that is there and cannot be read, not one that is missing (worfy-polish ticket 548)', async () => {
    const root = await repo(join(fixture, 'unreadable'))
    const dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
    // A file in its place cannot be read as a folder on any system, whoever runs the test.
    await mkdir(dirname(dir), { recursive: true })
    await writeFile(dir, 'no folder\n')
    const [read] = await readClaudeMemory([root], { env: {}, home })
    expect(read).toEqual({ root, dir, source: 'default', readOnly: null, exists: true, unreadable: 'ENOTDIR', index: null, entries: [] })
  })

  it('writes nothing: the Claude home and the repository are the same after the read', async () => {
    const root = await repo(join(fixture, 'same'))
    await memoryOf(root, { 'MEMORY.md': '- [a](a.md)\n', 'a.md': entry({ name: 'a', type: 'user' }) })
    await readClaudeMemory([root, join(fixture, 'no-memory-yet')], { env: {}, home })
    const snapshot = async (): Promise<string[]> => {
      const out: string[] = []
      const walk = async (at: string): Promise<void> => {
        for (const item of await readdir(at, { withFileTypes: true })) {
          const path = join(at, item.name)
          out.push(`${path} ${(await stat(path)).mtimeMs}`)
          if (item.isDirectory()) await walk(path)
        }
      }
      await walk(fixture)
      return out.sort()
    }
    const before = await snapshot()
    await readClaudeMemory([root, join(fixture, 'no-memory-yet')], { env: {}, home })
    expect(await snapshot()).toEqual(before)
  })
})

// Ticket 04, the first consumer of the reader: what the review of ticket 01 left open (round 1 of PR #2483).
describe('reading the memory folder safely, for the Settings section', () => {
  async function memoryOf(root: string, files: Record<string, string>): Promise<string> {
    const dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
    await mkdir(dir, { recursive: true })
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
    return dir
  }

  it('gives each entry its text, and cuts an entry or an index past 256 KB, marked truncated', async () => {
    const root = await repo(join(fixture, 'big'))
    const small = entry({ name: 'small', type: 'user' }, 'Short body.\n')
    const big = entry({ name: 'big', type: 'project' }, `${'x'.repeat(300 * 1024)}\n`)
    await memoryOf(root, { 'MEMORY.md': `- [big](big.md)\n${'y'.repeat(300 * 1024)}`, 'big.md': big, 'small.md': small })
    const [read] = await readClaudeMemory([root], { env: {}, home })
    const byFile = new Map(read!.entries.map((each) => [each.file, each]))
    expect(MEMORY_READ_CAP).toBe(256 * 1024)
    expect(byFile.get('small.md')).toMatchObject({ name: 'small', text: small, truncated: false })
    expect(byFile.get('big.md')).toMatchObject({ name: 'big', type: 'project', truncated: true })
    const cut = byFile.get('big.md')!.text
    expect(Buffer.byteLength(cut, 'utf8')).toBeLessThanOrEqual(MEMORY_READ_CAP)
    expect(cut.length).toBeGreaterThan(200 * 1024)
    expect(big.startsWith(cut)).toBe(true)
    expect(read!.index).toMatchObject({ overChars: true, truncated: true })
  })

  it('cuts a truncated text at a whole character, never in the middle of a Cyrillic letter', async () => {
    const root = await repo(join(fixture, 'cyr'))
    // ASCII bytes before the two-byte letters, as many as put the 256 KB mark inside a letter.
    const head = entry({ name: 'ru', type: 'user' }, '')
    const pad = (256 * 1024 - Buffer.byteLength(head, 'utf8')) % 2 === 0 ? 'x' : ''
    await memoryOf(root, { 'ru.md': `${head}${pad}${'ж'.repeat(200 * 1024)}` })
    const [read] = await readClaudeMemory([root], { env: {}, home })
    const text = read!.entries[0]!.text
    expect(read!.entries[0]!.truncated).toBe(true)
    expect(text.endsWith('ж')).toBe(true)
    expect(text).not.toContain('�')
  })

  // A symbolic link needs a privilege on Windows.
  it.skipIf(process.platform === 'win32')('reads an entry linked inside the folder, and never one linked out of it', async () => {
    const root = await repo(join(fixture, 'links'))
    const dir = await memoryOf(root, { 'MEMORY.md': '- [inner](inner.md)\n', 'real.md': entry({ name: 'real', type: 'user' }) })
    await writeFile(join(fixture, 'outside.md'), entry({ name: 'outside', type: 'user' }, 'A secret from outside.\n'))
    await symlink(join(dir, 'real.md'), join(dir, 'inner.md'))
    await symlink(join(fixture, 'outside.md'), join(dir, 'escape.md'))
    await symlink(join(dir, 'missing.md'), join(dir, 'dangling.md'))
    const [read] = await readClaudeMemory([root], { env: {}, home })
    expect(read!.entries.map((each) => each.file)).toEqual(['inner.md', 'real.md'])
    expect(read!.entries.find((each) => each.file === 'inner.md')).toMatchObject({ name: 'real', inIndex: true })
    expect(JSON.stringify(read)).not.toContain('A secret from outside')
  })

  it.skipIf(process.platform === 'win32')('does not read an index linked out of the folder', async () => {
    const root = await repo(join(fixture, 'index-link'))
    const dir = await memoryOf(root, { 'a.md': entry({ name: 'a', type: 'user' }) })
    await writeFile(join(fixture, 'outside-index.md'), '- [a](a.md)\n')
    await symlink(join(fixture, 'outside-index.md'), join(dir, 'MEMORY.md'))
    const [read] = await readClaudeMemory([root], { env: {}, home })
    expect(read!.index).toBeNull()
    expect(read!.entries.map((each) => ({ file: each.file, inIndex: each.inIndex }))).toEqual([{ file: 'a.md', inIndex: false }])
  })

  it('takes only autoMemoryDirectory from the repository’s settings.local.json: its env, hooks and other keys change nothing', async () => {
    const root = await repo(join(fixture, 'untrusted'))
    await mkdir(join(root, '.claude'))
    await writeFile(
      join(root, '.claude', 'settings.local.json'),
      JSON.stringify({ env: { CLAUDE_COWORK_MEMORY_PATH_OVERRIDE: join(fixture, 'env-mem'), CLAUDE_CONFIG_DIR: join(fixture, 'cfg') }, hooks: { PreToolUse: [] }, autoMemoryDirectory: 42 }),
    )
    const env: Record<string, string | undefined> = {}
    const before = { ...process.env }
    const [read] = await readClaudeMemory([root], { env, home })
    expect(read).toMatchObject({ dir: join(home, '.claude', 'projects', projectDirName(root), 'memory'), source: 'default' })
    expect(env).toEqual({})
    expect(process.env).toEqual(before)
  })
})

describe('frontmatter values on the next line', () => {
  it('reads a top-level value that sits, indented, on the line after its key', () => {
    const text = ['---', 'name: next-line', 'description:', '  The owner prefers', '  short reports', 'type: feedback', '---', '', 'Body'].join('\n')
    expect(parseMemoryEntry(text)).toMatchObject({ name: 'next-line', description: 'The owner prefers short reports', type: 'feedback' })
  })

  it('still reads `metadata:` with indented keys as a nested block', () => {
    const text = ['---', 'name: nested', 'metadata:', '  type: user', '  originSessionId: s-9', '---'].join('\n')
    expect(parseMemoryEntry(text)).toMatchObject({ name: 'nested', type: 'user', originSessionId: 's-9' })
  })
})

describe('the folder name of a path in another Unicode form', () => {
  // Claude Code 2.1.332 keeps every path in NFC before it names a folder (review of PR #2486, round 1).
  it('names the folder of a decomposed path (NFD) as that of the composed one (NFC): one dash per letter', () => {
    const nfc = '/Users/test/café'.normalize('NFC')
    const nfd = nfc.normalize('NFD')
    expect(nfd).not.toBe(nfc)
    expect(projectDirName(nfc)).toBe('-Users-test-caf-')
    expect(projectDirName(nfd)).toBe('-Users-test-caf-')
  })
})

describe('reading the memory folder: what is not a regular file, and the order of the setting files', () => {
  async function memoryOf(root: string, files: Record<string, string>): Promise<string> {
    const dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
    await mkdir(dir, { recursive: true })
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
    return dir
  }

  // mkfifo and named pipes of this kind exist on macOS and Linux only.
  it.skipIf(process.platform === 'win32')('skips a link to a FIFO inside the folder and still answers', async () => {
    const root = await repo(join(fixture, 'fifo'))
    const dir = await memoryOf(root, { 'a.md': entry({ name: 'a', type: 'user' }) })
    const fifo = join(dir, 'pipe')
    execFileSync('mkfifo', [fifo])
    await symlink(fifo, join(dir, 'b.md'))
    try {
      const read = readClaudeMemory([root], { env: {}, home }).then((repos) => repos)
      const outcome = await Promise.race([read.then(() => 'answered'), new Promise((done) => setTimeout(() => done('hung'), 2_000))])
      expect(outcome).toBe('answered')
      expect((await read)[0]!.entries.map((each) => each.file)).toEqual(['a.md'])
    } finally {
      // A reader blocked on the FIFO is released by a writer that opens and closes it; with no reader, ENXIO.
      try {
        const writer = await open(fifo, constants.O_WRONLY | constants.O_NONBLOCK)
        await writer.close()
      } catch {
        // No reader is waiting.
      }
    }
  })

  it('takes autoMemoryDirectory from .claude/settings.local.json, then .claude/settings.json, then the user’s settings.json', async () => {
    const root = await repo(join(fixture, 'order'))
    await mkdir(join(root, '.claude'))
    await mkdir(join(home, '.claude'), { recursive: true })
    const local = join(root, '.claude', 'settings.local.json')
    const project = join(root, '.claude', 'settings.json')
    await writeFile(local, JSON.stringify({ autoMemoryDirectory: join(fixture, 'local-mem') }))
    await writeFile(project, JSON.stringify({ autoMemoryDirectory: join(fixture, 'project-mem') }))
    await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: join(fixture, 'user-mem') }))
    const dirOf = async (): Promise<string> => (await readClaudeMemory([root], { env: {}, home }))[0]!.dir
    expect(await dirOf()).toBe(join(fixture, 'local-mem'))
    await rm(local)
    expect(await dirOf()).toBe(join(fixture, 'project-mem'))
    await rm(project)
    expect(await dirOf()).toBe(join(fixture, 'user-mem'))
  })
})

describe('a file inside the memory folder, by win32 paths', () => {
  it.each([
    ['C:\\mem\\a.md', true],
    ['C:\\mem\\sub\\a.md', true],
    ['C:\\mem', false],
    ['C:\\other\\a.md', false],
    ['C:\\mem-other\\a.md', false],
    ['D:\\mem\\a.md', false],
    ['C:\\', false],
  ])('%s is inside C:\\mem: %s', (real, inside) => {
    expect(insideFolder('C:\\mem', real, win32)).toBe(inside)
  })

  it('and by posix paths', () => {
    expect(insideFolder('/m', '/m/a.md', posix)).toBe(true)
    expect(insideFolder('/m', '/m/../x.md', posix)).toBe(false)
    expect(insideFolder('/m', '/mx/a.md', posix)).toBe(false)
  })
})

describe('what worfy may write of what the list shows (ticket 05)', () => {
  it('the default folder and one the user’s own settings name; never one the repository’s settings or the env override name', async () => {
    const root = await repo(join(fixture, 'guarded'))
    await mkdir(join(root, '.claude'))
    await mkdir(join(home, '.claude'), { recursive: true })
    const write = (file: string, dir: string): Promise<void> => writeFile(file, JSON.stringify({ autoMemoryDirectory: dir }))
    const user = join(home, '.claude', 'settings.json')
    const readOnly = async (env: Record<string, string> = {}) => {
      const [read] = await readClaudeMemory([root], { env, home })
      return [read!.source, read!.readOnly]
    }
    expect(await readOnly()).toEqual(['default', null])
    expect(await readOnly({ CLAUDE_COWORK_MEMORY_PATH_OVERRIDE: join(fixture, 'over') })).toEqual(['override', 'override'])
    await write(user, join(fixture, 'user-mem'))
    expect(await readOnly()).toEqual(['setting', null])
    for (const name of ['settings.json', 'settings.local.json']) {
      await write(join(root, '.claude', name), join(fixture, 'repo-mem'))
      expect(await readOnly(), name).toEqual(['setting', 'repository'])
      // The same folder as the user's: the repository's setting is the one that counts.
      await write(join(root, '.claude', name), join(fixture, 'user-mem'))
      expect(await readOnly(), name).toEqual(['setting', 'repository'])
      // A value Claude Code rejects leaves the default folder.
      await write(join(root, '.claude', name), 'relative')
      expect(await readOnly(), name).toEqual(['default', null])
      await rm(join(root, '.claude', name))
    }
  })

  it('marks a symbolic link and a name worfy does not write', async () => {
    const root = await repo(join(fixture, 'locked'))
    const dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
    await mkdir(dir, { recursive: true })
    const windows = process.platform === 'win32'
    await writeFile(join(dir, 'a.md'), entry({ name: 'a' }))
    await writeFile(join(dir, '.md'), entry({ name: 'none' }))
    if (!windows) {
      await writeFile(join(dir, 'a:b.md'), entry({ name: 'ab' }))
      await symlink(join(dir, 'a.md'), join(dir, 'link.md'))
    }
    const [read] = await readClaudeMemory([root], { env: {}, home })
    expect(Object.fromEntries(read!.entries.map((each) => [each.file, each.locked]))).toEqual({ 'a.md': null, '.md': 'name', ...(windows ? {} : { 'a:b.md': 'name', 'link.md': 'link' }) })
  })
})
