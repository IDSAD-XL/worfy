// The memory guard of a Session without a person (worfy-memory ticket 02, src/main/agent/memory-guard.ts): in a
// Session that runs without a person (Autopilot) Write, Edit, MultiEdit and NotebookEdit with a path in a Claude memory
// folder, and Bash with the path of one in its text, are refused with one text; a Session with a person writes as
// before; a path elsewhere is never stopped. A path the command builds from a variable or after `cd` is the known
// boundary: the guard lets it through. The paths of this machine run against a fixture folder on the real file system
// (a link included); the Windows paths run on every machine against a file system of the test.
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FileSystem } from '../../src/main/agent/auto-approve/roots'
import { claudeMemoryFolders, MEMORY_REFUSAL, memoryToolDecision, type MemoryGuardPlace } from '../../src/main/agent/memory-guard'
import { removeTestTree } from '../remove'

const allowed = { allow: true }
const refused = { allow: false, reason: MEMORY_REFUSAL }
const host = process.platform

describe('the memory guard on the file system of this machine', () => {
  let top: string
  let home: string
  let memory: string
  let unattended: MemoryGuardPlace
  let attended: MemoryGuardPlace

  beforeAll(() => {
    top = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-memory-guard-')))
    home = join(top, 'home')
    memory = join(home, '.claude', 'projects', '-repo', 'memory')
    mkdirSync(memory, { recursive: true })
    mkdirSync(join(top, 'repo'))
    symlinkSync(memory, join(top, 'repo', 'notes'), host === 'win32' ? 'junction' : 'dir')
    const folders = [join(home, '.claude', 'projects', '*', 'memory')]
    unattended = { memoryFolders: folders, cwd: join(top, 'repo'), attended: false, home }
    attended = { ...unattended, attended: true }
  })

  afterAll(() => removeTestTree(top))

  const file = (tool: string, path: string, place: MemoryGuardPlace) =>
    memoryToolDecision(tool, tool === 'NotebookEdit' ? { notebook_path: path, new_source: 'x' } : { file_path: path, content: 'x' }, place, host)
  const bash = (command: string, place: MemoryGuardPlace) => memoryToolDecision('Bash', { command }, place, host)

  it('refuses Write, Edit, MultiEdit and NotebookEdit with a path in a memory folder in a Session without a person', () => {
    for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) {
      expect(file(tool, join(memory, 'feedback_tests.md'), unattended)).toEqual(refused)
      expect(file(tool, join(memory, 'MEMORY.md'), unattended)).toEqual(refused)
    }
    // A memory folder of another repository, one that does not exist yet, and a file in a folder below.
    expect(file('Write', join(home, '.claude', 'projects', '-other', 'memory', 'x.md'), unattended)).toEqual(refused)
    expect(file('Write', join(memory, 'deep', 'x.md'), unattended)).toEqual(refused)
  })

  it('refuses a path that reaches the memory folder through `..`, a relative path or a link', () => {
    expect(file('Write', join(memory, '..', 'memory', 'x.md'), unattended)).toEqual(refused)
    expect(file('Edit', join('..', 'home', '.claude', 'projects', '-repo', 'memory', 'x.md'), unattended)).toEqual(refused)
    expect(file('Write', join(top, 'repo', 'notes', 'x.md'), unattended)).toEqual(refused)
  })

  it('refuses Bash with the path of a memory folder in its text: absolute, through ~ and $HOME, quoted, the folder itself', () => {
    const absolute = join(memory, 'feedback_tests.md')
    expect(bash(`echo "keep it short" > ${absolute}`, unattended)).toEqual(refused)
    expect(bash(`cat >> '${absolute}' <<'EOF'\nnote\nEOF`, unattended)).toEqual(refused)
    expect(bash(`rm -rf ${memory}`, unattended)).toEqual(refused)
    if (host !== 'win32') {
      expect(bash('echo note > ~/.claude/projects/-repo/memory/a.md', unattended)).toEqual(refused)
      expect(bash('cp a.md "$HOME/.claude/projects/-repo/memory/"', unattended)).toEqual(refused)
      expect(bash('tee ${HOME}/.claude/projects/-repo/memory/MEMORY.md < x', unattended)).toEqual(refused)
      expect(bash('sed -i "" s/a/b/ ~/.claude/projects/*/memory/MEMORY.md', unattended)).toEqual(refused)
    }
  })

  it('lets the same calls through in a Session with a person (story 18)', () => {
    for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) expect(file(tool, join(memory, 'feedback_tests.md'), attended)).toEqual(allowed)
    expect(file('Write', join(top, 'repo', 'notes', 'x.md'), attended)).toEqual(allowed)
    expect(bash(`echo note > ${join(memory, 'a.md')}`, attended)).toEqual(allowed)
    expect(bash('echo note > ~/.claude/projects/-repo/memory/a.md', attended)).toEqual(allowed)
  })

  it('does not stop a path outside a memory folder', () => {
    expect(file('Write', join(top, 'repo', 'memory', 'x.md'), unattended)).toEqual(allowed)
    expect(file('Write', join(home, '.claude', 'projects', '-repo', 'notes.md'), unattended)).toEqual(allowed)
    expect(file('Write', join(home, '.claude', 'projects', '-repo', 'memory-old', 'x.md'), unattended)).toEqual(allowed)
    expect(file('Write', join(home, '.claude', 'projects', 'memory', 'x.md'), unattended)).toEqual(allowed)
    expect(bash(`echo hi > ${join(home, '.claude', 'projects', '-repo', 'memory-old', 'x.md')}`, unattended)).toEqual(allowed)
    expect(bash('ls ~/.claude/projects/-repo/', unattended)).toEqual(allowed)
    expect(bash('pnpm test', unattended)).toEqual(allowed)
  })

  it('lets every other tool through, reads of the memory folder included', () => {
    expect(memoryToolDecision('Read', { file_path: join(memory, 'MEMORY.md') }, unattended, host)).toEqual(allowed)
    expect(memoryToolDecision('Grep', { pattern: 'x', path: memory }, unattended, host)).toEqual(allowed)
  })

  // Monitor runs a shell command too (audit-2026-12-21 ticket 25).
  it('judges the command of Monitor as Bash, and lets a Monitor of a WebSocket through', () => {
    const folder = join(home, '.claude', 'projects', '-repo')
    const monitor = (input: Record<string, unknown>, at: MemoryGuardPlace) => memoryToolDecision('Monitor', { description: 'x', timeout_ms: 1000, ...input }, at, host)
    const write = `tail -f a.log > ${folder}/memory/a.md`
    expect(monitor({ command: write }, unattended)).toEqual(refused)
    expect(monitor({ command: write }, { ...unattended, attended: true })).toEqual(allowed)
    expect(monitor({ command: 'tail -f a.log' }, unattended)).toEqual(allowed)
    expect(monitor({ ws: { url: 'wss://example.com/feed' } }, unattended)).toEqual(allowed)
  })

  // The known boundary (the ticket, item 6; ADR of ticket 06): a path the shell builds is not in the command's text.
  it('lets through a Bash write whose path comes from a variable or a `cd`: the known boundary', () => {
    const folder = join(home, '.claude', 'projects', '-repo')
    expect(bash(`D=${folder}; echo note > "$D/memory/a.md"`, unattended)).toEqual(allowed)
    expect(bash(`cd ${folder} && echo note > memory/a.md`, unattended)).toEqual(allowed)
  })
})

describe('the memory guard on Windows paths (win32: `\\` and `/`, drive letters, case, Git Bash)', () => {
  const disk: FileSystem = { lstat: () => 'dir', realpath: (path) => path, readdir: () => null, readFile: () => null }
  const place: MemoryGuardPlace = {
    memoryFolders: ['C:\\Users\\owner\\.claude\\projects\\*\\memory'],
    cwd: 'C:\\work\\repo',
    attended: false,
    home: 'C:\\Users\\owner',
  }
  const write = (file_path: string) => memoryToolDecision('Write', { file_path, content: 'x' }, place, 'win32', disk)
  const shell = (tool: string, command: string) => memoryToolDecision(tool, { command }, place, 'win32', disk)

  it('refuses a write in a memory folder however the path is spelled', () => {
    expect(write('C:\\Users\\owner\\.claude\\projects\\C--work-repo\\memory\\a.md')).toEqual(refused)
    expect(write('c:/users/OWNER/.claude/projects/C--work-repo/memory/a.md')).toEqual(refused)
    expect(write('/c/Users/owner/.claude/projects/C--work-repo/memory/a.md')).toEqual(refused)
    expect(write('..\\..\\Users\\owner\\.claude\\projects\\C--work-repo\\memory\\a.md')).toEqual(refused)
    expect(write('C:\\Users\\owner\\.claude\\projects\\C--work-repo\\notes.md')).toEqual(allowed)
  })

  it('refuses Bash and PowerShell with the path of a memory folder in the text', () => {
    expect(shell('Bash', 'echo x > C:/Users/owner/.claude/projects/C--work-repo/memory/a.md')).toEqual(refused)
    expect(shell('Bash', 'echo x > /c/Users/owner/.claude/projects/C--work-repo/memory/a.md')).toEqual(refused)
    expect(shell('Bash', 'echo x > ~/.claude/projects/C--work-repo/memory/a.md')).toEqual(refused)
    expect(shell('PowerShell', 'Set-Content -Path "$env:USERPROFILE\\.claude\\projects\\C--work-repo\\memory\\a.md" -Value x')).toEqual(refused)
    expect(shell('PowerShell', 'Set-Content -Path C:\\Users\\owner\\.claude\\projects\\C--work-repo\\memory\\a.md -Value x')).toEqual(refused)
    expect(shell('Bash', 'echo x > C:/Users/owner/.claude/projects/C--work-repo/notes.md')).toEqual(allowed)
  })

  it('refuses the other home spellings of Git Bash, PowerShell and cmd, quotes inside the path included', () => {
    expect(shell('Bash', 'echo x > $USERPROFILE/.claude/projects/C--work-repo/memory/a.md')).toEqual(refused)
    expect(shell('Bash', 'echo x > "${USERPROFILE}"/.claude/projects/C--work-repo/memory/a.md')).toEqual(refused)
    expect(shell('PowerShell', 'Set-Content ${env:USERPROFILE}\\.claude\\projects\\C--work-repo\\memory\\a.md x')).toEqual(refused)
    expect(shell('PowerShell', 'Set-Content $env:HOME/.claude/projects/C--work-repo/memory/a.md x')).toEqual(refused)
    expect(shell('Bash', 'cmd /c "echo x > %USERPROFILE%\\.claude\\projects\\C--work-repo\\memory\\a.md"')).toEqual(refused)
    expect(shell('Bash', 'echo x > %USERPROFILE%\\.claude\\projects\\C--work-repo\\notes.md')).toEqual(allowed)
  })

  // A device path (`\\?\`, `\\.\`) or a share of this machine (`\\localhost\C$`) names the same file another way.
  it('refuses a write to a memory folder through a device path or an administrative share', () => {
    expect(write('\\\\?\\C:\\Users\\owner\\.claude\\projects\\C--work-repo\\memory\\MEMORY.md')).toEqual(refused)
    expect(write('\\\\.\\C:\\Users\\owner\\.claude\\projects\\C--work-repo\\memory\\MEMORY.md')).toEqual(refused)
    expect(write('\\??\\C:\\Users\\owner\\.claude\\projects\\C--work-repo\\memory\\MEMORY.md')).toEqual(refused)
    expect(write('\\\\localhost\\C$\\Users\\owner\\.claude\\projects\\C--work-repo\\memory\\MEMORY.md')).toEqual(refused)
    expect(write('//127.0.0.1/c$/Users/owner/.claude/projects/C--work-repo/memory/MEMORY.md')).toEqual(refused)
    expect(write('\\\\?\\C:\\work\\repo\\notes.md')).toEqual(allowed)
  })

  // A Project may sit on a share (docs/features/projects.md): a path the guard cannot place is refused only when its
  // names hold a memory folder's tail (`.claude\\projects\\<x>\\memory`, or the override folder's last name).
  it('fails closed on a share path that names a memory folder, and lets any other share path through', () => {
    const decision = write('\\\\fileserver\\share\\Users\\owner\\.claude\\projects\\C--work-repo\\memory\\MEMORY.md')
    expect(decision).toMatchObject({ allow: false, reason: expect.stringContaining('cannot place') as unknown })
    expect(write('\\\\pc\\C$\\Users\\owner\\.CLAUDE\\projects\\r\\Memory\\x.md')).toMatchObject({ allow: false })
    expect(write('//this-pc/c$/Users/owner/.claude/projects/r/memory/x.md')).toMatchObject({ allow: false })
    expect(write('\\\\nas\\share\\repo\\a.ts')).toEqual(allowed)
    expect(write('\\\\?\\UNC\\fileserver\\share\\notes.md')).toEqual(allowed)
    expect(write('\\\\nas\\share\\repo\\.claude\\projects\\r\\notes.md')).toEqual(allowed)
    const onShare: MemoryGuardPlace = { ...place, cwd: '\\\\wsl.localhost\\Ubuntu\\home\\u\\repo' }
    expect(memoryToolDecision('Write', { file_path: 'a.ts', content: 'x' }, onShare, 'win32', disk)).toEqual(allowed)
    expect(memoryToolDecision('Write', { file_path: '.claude\\projects\\r\\memory\\a.md', content: 'x' }, onShare, 'win32', disk)).toMatchObject({ allow: false })
    const override: MemoryGuardPlace = { ...place, memoryFolders: ['C:\\x\\override'] }
    expect(memoryToolDecision('Write', { file_path: '\\\\nas\\share\\override\\a.md', content: 'x' }, override, 'win32', disk)).toMatchObject({ allow: false })
    expect(memoryToolDecision('Write', { file_path: '\\\\nas\\share\\repo\\a.md', content: 'x' }, override, 'win32', disk)).toEqual(allowed)
  })

  it('refuses a name below the projects folder that Windows rewrites before it opens it', () => {
    expect(write('C:\\Users\\owner\\.claude\\projects\\C--work-repo\\memory.\\a.md')).toEqual(refused)
    expect(write('C:\\Users\\owner\\.claude\\projects\\C--work-repo\\memory \\a.md')).toEqual(refused)
    expect(write('C:\\Users\\owner\\.claude\\projects\\C--work-repo\\memory::$INDEX_ALLOCATION\\a.md')).toEqual(refused)
    expect(write('C:\\Users\\owner\\.claude\\projects\\C--work-repo\\MEMORY~1\\a.md')).toEqual(refused)
    expect(write('C:\\work\\repo\\notes.\\a.md')).toEqual(allowed)
  })

  it('looks for a rewritten name only where projects, the repository folder and memory stand', () => {
    expect(write('C:\\Users\\owner\\.claude\\projects\\r\\session~1.jsonl')).toEqual(allowed)
    expect(write('C:\\Users\\owner\\.claude\\projects\\r\\notes.\\a.md')).toEqual(allowed)
    expect(write('C:\\Users\\owner\\.claude\\projects\\r\\memory\\..\\tools\\x~1.md')).toEqual(allowed)
    expect(write('C:\\Users\\owner\\.claude\\projects\\r\\MEMORY~1\\x')).toEqual(refused)
    expect(write('C:\\Users\\owner\\.claude\\PROJEC~1\\r\\memory\\x')).toEqual(refused)
  })
})

describe('the memory guard on a folder without `*`: the override folder of CLAUDE_COWORK_MEMORY_PATH_OVERRIDE', () => {
  const disk: FileSystem = { lstat: () => 'dir', realpath: (path) => path, readdir: () => null, readFile: () => null }
  const place: MemoryGuardPlace = { memoryFolders: ['/x/override'], cwd: '/work/repo', attended: false, home: '/x/my home' }
  const write = (file_path: string) => memoryToolDecision('Write', { file_path, content: 'x' }, place, 'linux', disk)
  const bash = (command: string) => memoryToolDecision('Bash', { command }, place, 'linux', disk)

  it('refuses a write in it and lets one beside it through', () => {
    expect(write('/x/override/MEMORY.md')).toEqual(refused)
    expect(write('/x/override/deep/a.md')).toEqual(refused)
    expect(write('/x/override-old/a.md')).toEqual(allowed)
    expect(write('/x/a.md')).toEqual(allowed)
  })

  it('refuses Bash naming it and lets Bash naming a folder beside it through', () => {
    expect(bash('echo x > /x/override/MEMORY.md')).toEqual(refused)
    expect(bash('rm -rf "/x/override"')).toEqual(refused)
    expect(bash('ls /x/overrides')).toEqual(allowed)
    expect(bash('echo x > /x/a.md')).toEqual(allowed)
  })
})

describe('the memory guard on a home folder with a space (Bash spells it escaped)', () => {
  const disk: FileSystem = { lstat: () => 'dir', realpath: (path) => path, readdir: () => null, readFile: () => null }
  const place: MemoryGuardPlace = { memoryFolders: ['/x/my home/.claude/projects/*/memory'], cwd: '/work/repo', attended: false, home: '/x/my home' }
  const bash = (command: string) => memoryToolDecision('Bash', { command }, place, 'linux', disk)

  it('refuses the path with its space escaped or quoted, and through ~ with quotes inside', () => {
    expect(bash('echo x > /x/my\\ home/.claude/projects/r/memory/a.md')).toEqual(refused)
    expect(bash('echo x > "/x/my home/.claude/projects/r/memory/a.md"')).toEqual(refused)
    expect(bash('echo x > ~/\'.claude/projects/r/memory/a.md\'')).toEqual(refused)
    expect(bash('echo x > "$HOME"/.claude/projects/r/memory/a.md')).toEqual(refused)
    expect(bash('echo x > /x/my\\ home/.claude/projects/r/notes.md')).toEqual(allowed)
  })
})

describe('claudeMemoryFolders: every place Claude Code may keep memory, as folders the guard takes', () => {
  it("names <base>/projects/*/memory for each base Claude Code may use, and the override folder itself", () => {
    const folders = claudeMemoryFolders(
      { CLAUDE_COWORK_MEMORY_PATH_OVERRIDE: '/x/override', CLAUDE_CODE_REMOTE_MEMORY_DIR: '/x/remote', CLAUDE_CONFIG_DIR: '/x/config', HOME: '/x/home' },
      'darwin',
    )
    expect(folders).toEqual(
      expect.arrayContaining(['/x/override', '/x/remote/projects/*/memory', '/x/config/projects/*/memory', '/x/home/.claude/projects/*/memory']),
    )
  })

  it('names the home folder of the environment without the variables', () => {
    expect(claudeMemoryFolders({ HOME: '/x/home' }, 'darwin')).toContain('/x/home/.claude/projects/*/memory')
    expect(claudeMemoryFolders({ USERPROFILE: 'C:\\Users\\owner' }, 'win32')).toContain('C:\\Users\\owner\\.claude\\projects\\*\\memory')
  })
})
