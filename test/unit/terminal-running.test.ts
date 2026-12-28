// What runs in a shell, for the question before a Terminal closes (worfy-polish ticket 562), over invented lists of
// processes: src/main/terminal/running-command.ts for macOS and Linux, the helper of Windows (commandScript,
// commandUnderWindows), and which of them the registry asks. On real shells: test/contract/terminal-running.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_SHOWN_MAX } from '../../src/shared/ipc/terminal'
import { fakePty, OPEN, SINK, winEnv } from './terminal-fake-pty'

/** The stand-in of execFile for the helper of Windows. */
const run = vi.hoisted(() => ({ execFile: vi.fn() }))
vi.mock('node:child_process', async (original) => ({ ...(await original<typeof import('node:child_process')>()), execFile: run.execFile }))
vi.mock('electron', () => ({ app: { on: vi.fn() }, BrowserWindow: { getAllWindows: () => [] } }))

const { commandInShell, jobAmong } = await import('../../src/main/terminal/running-command')
const { commandScript, commandUnderWindows, DESCENDANTS_TIMEOUT_MS } = await import('../../src/main/terminal/windows-pty')
const { TerminalRegistry } = await import('../../src/main/terminal/pty')

afterEach(() => {
  run.execFile.mockReset()
  vi.restoreAllMocks()
})

const IDLE = { state: 'idle', command: null }
const BASH = { pid: 900, name: 'bash' }

/** Lines as `ps` prints them: pid, ppid, pgid, tpgid, tty, stat, args. */
const list = (...lines: string[]): string => ['    1     0     1     0 ??       Ss   /sbin/launchd', ...lines, ''].join('\n')

describe('commandInShell: the list of processes of macOS and Linux', () => {
  it('the shell holds its terminal: nothing runs, whatever helper of its own group is under it', () => {
    expect(commandInShell(list('  900   800   900   900 ttys003  Ss+  /bin/bash -l', '  910   900   900   900 ttys003  S+   git status'), BASH)).toEqual(IDLE)
  })

  it('another group holds the terminal: its leader by its line; a pipeline by its first program', () => {
    const shell = '  900   800   900   950 ttys003  Ss   -bash'
    expect(commandInShell(list(shell, '  951   900   950   950 ttys003  S+   cat', '  950   900   950   950 ttys003  S+   tail -f a b.log'), BASH)).toEqual({ state: 'running', command: 'tail -f a b.log' })
    // The leader ended before the rest of its pipeline, and waits to be read.
    expect(commandInShell(list(shell, '  950   900   950   950 ttys003  Z+   (tail)', '  951   900   950   950 ttys003  S+   cat'), BASH)).toEqual({ state: 'running', command: 'cat' })
  })

  it('a script of the same shell counts: its program has the name of the shell', () => {
    expect(commandInShell(list('  900   800   900   950 pts/3    Ss   /bin/bash -l', '  950   900   950   950 pts/3    S+   bash deploy.sh'), BASH)).toEqual({ state: 'running', command: 'bash deploy.sh' })
  })

  it('a job in the background or stopped is a child in a group of its own on the same terminal; a daemon on none is not', () => {
    const shell = '  900   800   900   900 pts/3    Ss+  -bash'
    expect(commandInShell(list(shell, '  950   900   950   900 pts/3    T    vim notes.txt'), BASH)).toEqual({ state: 'background', command: 'vim notes.txt' })
    expect(commandInShell(list(shell, '  950   900   950     0 ??       Ss   helper --daemon'), BASH)).toEqual(IDLE)
  })

  it('a program that took the place of the shell runs; another shell in its place does not', () => {
    expect(commandInShell(list('  900   800   900   900 pts/3    Ss+  ssh shop.example.com'), BASH)).toEqual({ state: 'running', command: 'ssh shop.example.com' })
    expect(commandInShell(list('  900   800   900   900 pts/3    Ss+  /usr/bin/fish'), BASH)).toEqual(IDLE)
    expect(commandInShell(list('  900   800   900   900 pts/3    Ss+  /opt/tools/elvish -l'), { pid: 900, name: 'elvish' })).toEqual(IDLE)
  })

  it('a shell that is gone runs nothing; a list with no process in it is not an answer', () => {
    expect(commandInShell(list(), BASH)).toEqual(IDLE)
    expect(() => commandInShell('', BASH)).toThrow('ps named no process')
  })

  it('jobAmong: the first of the jobs that is still there', () => {
    const jobs = list('  950   900   950   900 pts/3    Z    (sleep)', '  960   900   960   900 pts/3    S    node server.js')
    expect(jobAmong(jobs, [950, 960])).toEqual({ state: 'background', command: 'node server.js' })
    expect(jobAmong(jobs, [950, 970])).toEqual(IDLE)
  })
})

describe('the helper of Windows', () => {
  const SHELL = { pid: 4242, startedBy: 1_760_000_000_123 }
  const KILL = 'C:\\Program Files\\Git\\usr\\bin\\kill.exe'

  // Only a Windows machine runs it: a change of the text is to be run there again (test/contract/terminal-running.test.ts).
  it('the script for PowerShell, whole', () => {
    expect(commandScript(SHELL).split('\n')).toEqual([
      "$ErrorActionPreference = 'Stop'",
      "$all = @(Get-CimInstance -Query 'SELECT ProcessId, ParentProcessId, CreationDate, Name, CommandLine FROM Win32_Process')",
      '$shell = $all | Where-Object { $_.ProcessId -eq 4242 } | Select-Object -First 1',
      "if ($null -eq $shell -or $null -eq $shell.CreationDate -or $shell.CreationDate.ToUniversalTime().Ticks -gt 638955968002230000) { 'gone'; exit 0 }",
      'function Under($parent) { $all | Where-Object { $_.ParentProcessId -eq $parent.ProcessId -and $null -ne $_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $parent.CreationDate.ToUniversalTime() } }',
      "$first = Under $shell | Where-Object { $_.Name -ne 'conhost.exe' } | Select-Object -First 1",
      "if ($null -eq $first) { 'idle'; exit 0 }",
      '$line = [string]$first.CommandLine',
      "if ($line.Trim() -eq '') { $line = [string]$first.Name }",
      "'running ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line))",
    ])
  })

  it('the script for Git Bash asks the ps of the same Git what the bash under the launcher started; neither script has a double quote', () => {
    const lines = commandScript({ ...SHELL, hangup: KILL }).split('\n')
    expect(lines).toContain("$bash = Under $shell | Where-Object { $_.Name -eq 'bash.exe' } | Select-Object -First 1")
    expect(lines.find((line) => line.startsWith('$rows = '))).toContain("& 'C:\\Program Files\\Git\\usr\\bin\\ps.exe' | ForEach-Object")
    expect([commandScript(SHELL), lines.join('\n')].filter((script) => script.includes('"'))).toEqual([])
  })

  it('its expression for a line of that ps reads the PID, the PPID and the WINPID, also of a stopped process', () => {
    const pattern = /-match '([^']+)'/.exec(commandScript({ ...SHELL, hangup: KILL }))?.[1] ?? ''
    const read = (line: string) => new RegExp(pattern).exec(line)?.slice(1)
    expect(read('      PID    PPID    PGID     WINPID   TTY         UID    STIME COMMAND')).toBeUndefined()
    expect(read('     1290    1288    1290      15244  cons0     197609 10:41:05 /usr/bin/sleep')).toEqual(['1290', '1288', '15244'])
    expect(read('S    1290    1288    1290      15244  cons0     197609   Dec 27 /usr/bin/vim')).toEqual(['1290', '1288', '15244'])
  })

  const answering = (stdout: string, error: Error | null = null): void => {
    run.execFile.mockImplementation((_file, _args, _options, done: (error: Error | null, stdout: string) => void) => done(error, stdout))
  }

  it('its answers: nothing runs, the shell is gone, a program with its line; anything else is an error', async () => {
    answering('idle\r\n')
    expect(await commandUnderWindows(SHELL)).toEqual(IDLE)
    expect(run.execFile.mock.calls[0]?.[2]).toMatchObject({ timeout: DESCENDANTS_TIMEOUT_MS, windowsHide: true })
    answering('gone\r\n')
    expect(await commandUnderWindows(SHELL)).toEqual(IDLE)
    answering(`running ${Buffer.from('node  caf\u00e9.js ').toString('base64')}\r\n`)
    expect(await commandUnderWindows(SHELL)).toEqual({ state: 'running', command: 'node  caf\u00e9.js' })
    answering('running \r\n')
    await expect(commandUnderWindows(SHELL)).rejects.toThrow('the helper answered "running"')
    answering('', new Error('timed out'))
    await expect(commandUnderWindows(SHELL)).rejects.toThrow('timed out')
  })
})

describe('TerminalRegistry.whatRuns', () => {
  const registryOf = (options: Partial<ConstructorParameters<typeof TerminalRegistry>[0]>) =>
    new TerminalRegistry({ env: () => Promise.resolve({ SHELL: '/bin/bash' }), spawn: () => fakePty(999_999_999).pty, platform: 'linux', ...options })

  it('no shell under the key, or one that exited: nothing runs, and the processes are not read', async () => {
    const processes = vi.fn(() => Promise.resolve(''))
    const fake = fakePty(999_999_999)
    const registry = registryOf({ spawn: () => fake.pty, processes })
    expect(await registry.whatRuns('a')).toEqual(IDLE)
    await registry.open('a', OPEN, {}, SINK)
    fake.exit()
    expect(await registry.whatRuns('a')).toEqual(IDLE)
    expect(processes).not.toHaveBeenCalled()
  })

  it('the processes cannot be read: unknown, not idle', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const registry = registryOf({ processes: () => Promise.reject(new Error('no ps')) })
    await registry.open('a', OPEN, {}, SINK)
    expect(await registry.whatRuns('a')).toEqual({ state: 'unknown', command: null })
  })

  it('a long line is cut', async () => {
    const registry = registryOf({ processes: () => Promise.resolve(list(`999999999 1 999999999 999999999 pts/3 Ss+ node ${'x'.repeat(5000)}`)) })
    await registry.open('a', OPEN, {}, SINK)
    expect((await registry.whatRuns('a')).command).toHaveLength(COMMAND_SHOWN_MAX)
  })

  it('on Windows the helper is asked, with the shell the registry started', async () => {
    const commandUnder = vi.fn(() => Promise.resolve({ state: 'running' as const, command: 'node.exe' }))
    const registry = registryOf({ platform: 'win32', env: winEnv, exists: () => true, endDescendants: () => undefined, endShell: () => undefined, commandUnder })
    await registry.open('a', { ...OPEN, shell: () => 'git-bash' }, {}, SINK)
    expect(await registry.whatRuns('a')).toEqual({ state: 'running', command: 'node.exe' })
    expect(commandUnder).toHaveBeenCalledWith({ pid: 999_999_999, startedBy: expect.any(Number) as unknown, hangup: 'C:\\Tools\\usr\\bin\\kill.exe' })
    await registry.closeAll()
  })
})
