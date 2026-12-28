// What runs in a shell, for the question before a Terminal closes (worfy-polish ticket 562), over invented lists of
// processes: src/main/terminal/running-command.ts for macOS and Linux, the helper of Windows (commandScript,
// commandUnderWindows), and which of them the registry asks. On real shells: test/contract/terminal-running.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_SHOWN_MAX } from '../../src/shared/ipc/terminal'
import { fakePty, OPEN, SINK, winEnv } from './terminal-fake-pty'

/** The stand-in of execFile for the helper of Windows. */
const run = vi.hoisted(() => ({ execFile: vi.fn() }))
vi.mock('node:child_process', async (original) => ({ ...(await original<typeof import('node:child_process')>()), execFile: run.execFile }))
vi.mock('electron', () => ({ app: { on: vi.fn() }, BrowserWindow: { getAllWindows: () => [] } }))

const { commandAtPrompt, commandInShell } = await import('../../src/main/terminal/running-command')
const { commandScript, commandUnderWindows, DESCENDANTS_TIMEOUT_MS } = await import('../../src/main/terminal/windows-pty')
const { TerminalRegistry } = await import('../../src/main/terminal/pty')

afterEach(() => {
  run.execFile.mockReset()
  vi.restoreAllMocks()
})

const IDLE = { state: 'idle', command: null }

/** When these lists are read, and when the person first ran something in the shell. */
const NOW = 1_760_000_600_000
const TYPED = NOW - 60_000
const BASH = { pid: 900, name: 'bash', typedAt: TYPED }

/** Lines as `ps` prints them: pid, ppid, pgid, tpgid, tty, stat, etime, args. */
const list = (...lines: string[]): string => ['    1     0     1     0 ??       Ss   03-04:05:06 /sbin/launchd', ...lines, ''].join('\n')

describe('commandInShell: the list of processes of macOS and Linux', () => {
  const atPrompt = vi.fn<(tty: string) => Promise<boolean>>(() => Promise.resolve(true))
  const busy = vi.fn<(tty: string) => Promise<boolean>>(() => Promise.resolve(false))
  const inShell = (processes: string, readsLine = busy, shell = BASH) => commandInShell(processes, shell, readsLine, NOW)
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('the shell alone: nothing runs, and its terminal is not looked at', async () => {
    expect(await inShell(list('  900   800   900   900 ttys003  Ss+  10:00 /bin/bash -l'))).toEqual(IDLE)
    expect(busy).not.toHaveBeenCalled()
  })

  it('a child in the group of the shell is the command of $(...), unless the shell reads its line: then it is a helper of the prompt', async () => {
    const rows = list('  900   800   900   900 ttys003  Ss+  10:00 /bin/bash -l', '  910   900   900   900 ttys003  S+   00:05 bash build.sh', '  911   910   900   900 ttys003  S+   00:05 sleep 300')
    expect(await inShell(rows)).toEqual({ state: 'running', command: 'bash build.sh' })
    expect(await inShell(rows, atPrompt)).toEqual(IDLE)
    expect(atPrompt).toHaveBeenCalledExactlyOnceWith('ttys003')
  })

  it('a copy of the shell made for $(...) or a loop is named by the program under it, and by nothing when it has none', async () => {
    const shell = '  900   800   900   900 pts/3    Ss+  10:00 -bash'
    const copy = '  910   900   900   900 pts/3    S+   00:05 -bash'
    expect(await inShell(list(shell, copy, '  911   910   900   900 pts/3    S+   00:05 sleep 300'))).toEqual({ state: 'running', command: 'sleep 300' })
    expect(await inShell(list(shell, copy))).toEqual({ state: 'running', command: null })
    expect(await inShell(list('  900   800   900   950 pts/3    Ss   10:00 -bash', '  950   900   950   950 pts/3    S+   00:05 -bash', '  951   950   950   950 pts/3    S+   00:05 sleep 301'))).toEqual({ state: 'running', command: 'sleep 301' })
  })

  it('another group holds the terminal: its leader by its line; a pipeline by its first program', async () => {
    const shell = '  900   800   900   950 ttys003  Ss   10:00 -bash'
    expect(await inShell(list(shell, '  951   900   950   950 ttys003  S+   00:05 cat', '  950   900   950   950 ttys003  S+   00:05 tail -f a b.log'))).toEqual({ state: 'running', command: 'tail -f a b.log' })
    // The leader ended before the rest of its pipeline, and waits to be read.
    expect(await inShell(list(shell, '  950   900   950   950 ttys003  Z+   00:05 (tail)', '  951   900   950   950 ttys003  S+   00:05 cat'))).toEqual({ state: 'running', command: 'cat' })
  })

  it('a script of the same shell counts: its program has the name of the shell', async () => {
    expect(await inShell(list('  900   800   900   950 pts/3    Ss   10:00 /bin/bash -l', '  950   900   950   950 pts/3    S+   00:05 bash deploy.sh'))).toEqual({ state: 'running', command: 'bash deploy.sh' })
  })

  it('a job in the background or stopped is a child in a group of its own on the same terminal; a daemon on none is not', async () => {
    const shell = '  900   800   900   900 pts/3    Ss+  10:00 -bash'
    expect(await inShell(list(shell, '  950   900   950   900 pts/3    T    00:05 vim notes.txt'), atPrompt)).toEqual({ state: 'background', command: 'vim notes.txt' })
    expect(await inShell(list(shell, '  950   900   950     0 ??       Ss   00:05 helper --daemon'), atPrompt)).toEqual(IDLE)
  })

  it('what the startup files left in the background is no command of the person: it is older than the first line they ran', async () => {
    const shell = '  900   800   900   900 pts/3    Ss+  1-02:10:00 -bash'
    const job = (etime: string) => list(shell, `  950   900   950   900 pts/3    S    ${etime} helper --watch`)
    const found = { state: 'background', command: 'helper --watch' }
    expect(await inShell(job('1-02:09:59'), atPrompt)).toEqual(IDLE)
    expect(await inShell(job('01:01:10'), atPrompt)).toEqual(IDLE)
    expect(await inShell(job('01:10'), atPrompt)).toEqual(IDLE)
    // ps counts in whole seconds: a job as old as the line counts.
    expect(await inShell(job('01:01'), atPrompt)).toEqual(found)
    expect(await inShell(job('00:59'), atPrompt)).toEqual(found)
    expect(await inShell(job('00:59'), atPrompt, { ...BASH, typedAt: Infinity })).toEqual(IDLE)
  })

  it('a program that took the place of the shell runs; another shell in its place does not', async () => {
    expect(await inShell(list('  900   800   900   900 pts/3    Ss+  10:00 ssh shop.example.com'))).toEqual({ state: 'running', command: 'ssh shop.example.com' })
    expect(await inShell(list('  900   800   900   900 pts/3    Ss+  10:00 /usr/bin/fish'))).toEqual(IDLE)
    expect(await inShell(list('  900   800   900   900 pts/3    Ss+  10:00 /opt/tools/elvish -l'), busy, { ...BASH, name: 'elvish' })).toEqual(IDLE)
  })

  it('a shell that is gone runs nothing; a list with no process in it is not an answer', async () => {
    expect(await inShell(list())).toEqual(IDLE)
    await expect(inShell('')).rejects.toThrow('ps named no process')
  })
})

describe('commandAtPrompt: a zsh that says which jobs it has', () => {
  const SHELL = '  900   800   900   900 pts/3    Ss+  10:00 /bin/zsh -l'
  const at = (processes: string, ...jobs: { pid: number; hidden: boolean }[]) => commandAtPrompt(processes, { ...BASH, name: 'zsh' }, jobs, NOW)

  it('the first of its jobs that is still there; one whose line began with a space without its command', () => {
    const jobs = list(SHELL, '  950   900   950   900 pts/3    Z    00:05 (sleep)', '  960   900   960   900 pts/3    S    00:05 node server.js')
    expect(at(jobs, { pid: 950, hidden: false }, { pid: 960, hidden: false })).toEqual({ state: 'background', command: 'node server.js' })
    expect(at(jobs, { pid: 960, hidden: true })).toEqual({ state: 'background', command: null })
    expect(at(jobs, { pid: 950, hidden: false }, { pid: 970, hidden: false })).toEqual(IDLE)
  })

  it('the pid of a job that ended, taken by a program that is not under the shell, is no job', () => {
    expect(at(list(SHELL, '  960     1   960   960 pts/4    S+   00:05 mail'), { pid: 960, hidden: false })).toEqual(IDLE)
  })

  it('a job of .zshrc is no command of the person', () => {
    expect(at(list(SHELL, '  960   900   960   900 pts/3    S    09:59 helper --watch'), { pid: 960, hidden: false })).toEqual(IDLE)
  })

  it('an editor that a key opened at the prompt holds the terminal: it runs; a helper of the prompt that is no job does not', () => {
    expect(at(list('  900   800   900   950 pts/3    Ss   10:00 /bin/zsh -l', '  950   900   950   950 pts/3    S+   00:05 vim /tmp/zshabc'))).toEqual({ state: 'running', command: 'vim /tmp/zshabc' })
    expect(at(list(SHELL, '  950   900   950   900 pts/3    S    00:05 git status', '  951   900   900   900 pts/3    S+   00:05 git log'))).toEqual(IDLE)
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
    const registry = registryOf({ processes: () => Promise.resolve(list(`999999999 1 999999999 999999999 pts/3 Ss+ 10:00 node ${'x'.repeat(5000)}`)) })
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
