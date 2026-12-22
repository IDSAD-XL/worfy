// A shell that runs one text and exits (worfy-polish ticket 208; runArgs, `run`, `attach` and stop() of
// src/main/terminal/pty.ts): what the pty is started with on each system, and that stop() keeps the output.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { commandWithVariables, runArgs, RUN_COMMAND_VAR, TerminalRegistry, type SpawnPty } from '../../src/main/terminal/pty'
import type { ShellIntegration } from '../../src/main/terminal/shell-integration'
import { fakePty, SINK, WIN_ENV, WINDOWS_POWERSHELL } from './terminal-fake-pty'

const HEREDOC = "cat <<'EOF'\n$HOME \"x\" \\\nEOF\necho 'a' \\"
const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe'
const CLIENT = {}

function registryOf(platform: NodeJS.Platform, integration?: ShellIntegration, shell = '/bin/zsh') {
  const spawned: { file: string; args: string[]; env: Record<string, string | undefined>; cwd: string }[] = []
  const ptys: ReturnType<typeof fakePty>[] = []
  const spawn = ((file, args, options) => {
    spawned.push({ file, args: args as string[], env: options.env, cwd: options.cwd })
    // No process of the test machine has such a pid.
    const fake = fakePty(0x7ffffff0 + ptys.length)
    ptys.push(fake)
    return fake.pty
  }) as SpawnPty
  const registry = new TerminalRegistry({
    env: () => Promise.resolve<Record<string, string>>(platform === 'win32' ? { ...WIN_ENV } : { SHELL: shell, PATH: '/bin' }),
    spawn,
    platform,
    endDescendants: () => undefined,
    killGraceMs: 100,
    exists: (path) => path === GIT_BASH || path === 'C:\\Program Files\\Git\\usr\\bin\\kill.exe',
    ...(integration === undefined ? {} : { integration }),
  })
  return { registry, spawned, ptys }
}
const OPEN = { cwd: '/p/repo', cols: 80, rows: 24 }

describe('what a run starts', () => {
  const SCRIPT = `trap 'exit 130' INT; eval "$${RUN_COMMAND_VAR}"; exit`
  it('a login shell, zsh an interactive one; the text goes through the environment, and the arguments hold none of it', () => {
    const env = { [RUN_COMMAND_VAR]: HEREDOC }
    for (const platform of ['darwin', 'linux'] as const) {
      expect(runArgs({ file: '/bin/zsh' }, HEREDOC, platform)).toEqual({ args: ['-l', '-i', '+m', '-c', `set +m; ${SCRIPT}`], env })
      for (const file of ['/bin/bash', '/bin/sh', '/opt/homebrew/bin/fish']) expect(runArgs({ file }, HEREDOC, platform), file).toEqual({ args: ['-l', '-c', SCRIPT], env })
    }
  })

  it('zsh takes job control off itself, whatever .zshrc did: what it starts stays in its own process group', () => {
    expect(runArgs({ file: '/bin/zsh' }, 'ls', 'darwin').args.at(-1)).toBe(`set +m; ${SCRIPT}`)
  })

  it.each(['/bin/csh', '/bin/tcsh'])('%s: a clear refusal, and no shell starts', async (file) => {
    const { registry, spawned } = registryOf('darwin', undefined, file)
    await expect(registry.open('k', { ...OPEN, run: 'ls' }, CLIENT, SINK)).rejects.toThrow(`Run does not work in ${file.slice(5)}`)
    expect(spawned).toEqual([])
    // A Terminal Node has it as before.
    await registry.open('node', OPEN, CLIENT, SINK)
    expect(spawned[0]).toMatchObject({ file, args: ['-l'] })
  })

  it('a text that begins with a dash is not taken for an option', () => {
    expect(runArgs({ file: '/bin/zsh' }, '-x\n', 'darwin').env).toEqual({ [RUN_COMMAND_VAR]: '\n-x\n' })
  })

  it('on Windows: PowerShell with a constant script, Git Bash as the login shell', () => {
    const powershell = runArgs({ file: WINDOWS_POWERSHELL }, HEREDOC, 'win32')
    expect(powershell.env).toEqual({ [RUN_COMMAND_VAR]: HEREDOC })
    expect(powershell.args).toEqual(['-NoLogo', '-Command', `Invoke-Expression $env:${RUN_COMMAND_VAR}; $ok = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $ok) { exit 1 }`])
    expect(runArgs({ file: GIT_BASH, gitBash: true }, HEREDOC, 'win32')).toEqual({ args: ['--login', '-c', SCRIPT], env: { [RUN_COMMAND_VAR]: HEREDOC } })
  })

  it.each([
    ['darwin', undefined, '/bin/zsh', '-c'],
    ['win32', 'powershell', WINDOWS_POWERSHELL, '-Command'],
    ['win32', 'git-bash', GIT_BASH, '-c'],
  ] as const)('%s, setting %s: the shell of a Terminal Node', async (platform, setting, file, flag) => {
    const { registry, spawned } = registryOf(platform)
    await registry.open('k', { ...OPEN, run: HEREDOC, shell: () => setting }, CLIENT, SINK)
    expect(spawned[0]).toMatchObject({ file, cwd: '/p/repo' })
    expect(spawned[0]!.args).toContain(flag)
    expect(spawned[0]!.env[RUN_COMMAND_VAR]).toBe(HEREDOC)
    // A Terminal Node's shell gets neither the text nor the variable.
    await registry.open('node', { ...OPEN, shell: () => setting }, CLIENT, SINK)
    expect(spawned[1]).toMatchObject({ file })
    expect(spawned[1]!.args).not.toContain(flag)
    expect(spawned[1]!.env).not.toHaveProperty(RUN_COMMAND_VAR)
  })

  it('has no shell integration: zsh of a run is not asked for a prompt', async () => {
    let prepared = 0
    const integration = {
      prepare: () => {
        prepared += 1
        return Promise.resolve('/z')
      },
    } as unknown as ShellIntegration
    const { registry, spawned } = registryOf('darwin', integration)
    await registry.open('k', { ...OPEN, run: 'ls' }, CLIENT, SINK)
    expect([prepared, spawned[0]!.env['ZDOTDIR']]).toEqual([0, undefined])
    await registry.open('node', OPEN, CLIENT, SINK)
    expect(prepared).toBe(1)
  })
})

describe('what a run left', () => {
  /** A group that is there for `looks` looks, and the signals it got. */
  function group(looks: number) {
    const sent: [number, unknown][] = []
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (signal !== 0) sent.push([pid, signal])
      else if (looks-- <= 0) throw new Error('kill ESRCH')
      return true
    })
    return sent
  }
  afterEach(() => void vi.restoreAllMocks())

  it('is hung up in the process group of that shell, and killed when it is there after the grace', async () => {
    const sent = group(Number.POSITIVE_INFINITY)
    const { registry, ptys } = registryOf('linux')
    await registry.open('k', { ...OPEN, run: 'x &' }, CLIENT, SINK)
    ptys[0]!.exit(0)
    expect(sent).toEqual([[-0x7ffffff0, 'SIGHUP']])
    // worfy does not quit over it.
    expect(registry.size).toBe(1)
    await registry.closeAll()
    expect([sent, registry.size]).toEqual([
      [
        [-0x7ffffff0, 'SIGHUP'],
        [-0x7ffffff0, 'SIGKILL'],
      ],
      0,
    ])
  })

  it('a group that went is not signalled again, since its number may be another one by then', async () => {
    const sent = group(2)
    const { registry, ptys } = registryOf('linux')
    await registry.open('k', { ...OPEN, run: 'x &' }, CLIENT, SINK)
    ptys[0]!.exit(0)
    await registry.close('k')
    expect(sent).toEqual([[-0x7ffffff0, 'SIGHUP']])
  })

  it('nothing left: no signal; of a Terminal Node, and on Windows, none ever', async () => {
    const none = group(0)
    const run = registryOf('linux')
    await run.registry.open('k', { ...OPEN, run: 'x' }, CLIENT, SINK)
    run.ptys[0]!.exit(0)
    expect([none, run.registry.size]).toEqual([[], 0])
    const any = group(Number.POSITIVE_INFINITY)
    const node = registryOf('linux')
    await node.registry.open('k', OPEN, CLIENT, SINK)
    node.ptys[0]!.exit(0)
    const windows = registryOf('win32')
    await windows.registry.open('k', { ...OPEN, run: 'x' }, CLIENT, SINK)
    windows.ptys[0]!.exit(0)
    expect([any, node.registry.size]).toEqual([[], 0])
  })
})

describe('attach and stop', () => {
  it('attach starts nothing: not before a run, and not after a close', async () => {
    const { registry, spawned, ptys } = registryOf('linux')
    await expect(registry.open('k', { ...OPEN, attach: true }, CLIENT, SINK)).rejects.toThrow('not running')
    await registry.open('k', { ...OPEN, run: 'ls' }, CLIENT, SINK)
    expect(await registry.open('k', { ...OPEN, attach: true }, CLIENT, SINK)).toMatchObject({ started: false, exited: null })
    const closed = registry.close('k')
    const late = registry.open('k', { ...OPEN, attach: true }, CLIENT, SINK)
    ptys[0]!.exit(0)
    await closed
    await expect(late).rejects.toThrow('not running')
    expect(spawned).toHaveLength(1)
  })

  it('stop() keeps the output and the exit; close() while it ends keeps nothing', async () => {
    const { registry, ptys } = registryOf('linux')
    await registry.open('k', { ...OPEN, run: 'ls' }, CLIENT, SINK)
    ptys[0]!.print('half')
    const stopped = registry.stop('k')
    ptys[0]!.exit(130)
    await stopped
    expect(await registry.open('k', { ...OPEN, attach: true }, CLIENT, SINK)).toMatchObject({ replay: 'half', exited: { exitCode: 130 } })

    await registry.open('k', { ...OPEN, run: 'ls', restart: true }, CLIENT, SINK)
    const again = registry.stop('k')
    const closed = registry.close('k')
    ptys[1]!.exit(0)
    await Promise.all([again, closed])
    expect(registry.hasExited('k')).toBe(false)
  })

  it('stop() of a terminal that does not run is no error', async () => {
    await expect(registryOf('linux').registry.stop('k')).resolves.toBeUndefined()
  })
})

// The Terminal of a Vendor account's sign-in (worfy-accounts ticket 04): main opens it with the account's folder in
// `env`; the shell gets it on top of the login shell's environment, and a shell that already runs keeps its own.
describe('the variables a Terminal opens with', () => {
  const WORK = '/Users/someone/.claude-work'

  it('the shell gets `env` on top of the login shell, with the terminal variables still its own', async () => {
    const { registry, spawned } = registryOf('darwin')
    await registry.open('sign-in', { ...OPEN, command: 'claude', env: { CLAUDE_CONFIG_DIR: WORK } }, CLIENT, SINK)
    expect(spawned).toHaveLength(1)
    expect(spawned[0]?.env).toMatchObject({ CLAUDE_CONFIG_DIR: WORK, SHELL: '/bin/zsh', PATH: '/bin', TERM: 'xterm-256color', PWD: OPEN.cwd })
  })

  it('a Terminal opened without `env` has no folder variable of an account', async () => {
    const { registry, spawned } = registryOf('darwin')
    await registry.open('plain', OPEN, CLIENT, SINK)
    expect(spawned[0]?.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(spawned[0]?.env).not.toHaveProperty('CODEX_HOME')
  })

  it('a shell that already runs keeps its own variables: nothing new starts', async () => {
    const { registry, spawned } = registryOf('linux')
    await registry.open('sign-in', { ...OPEN, env: { CODEX_HOME: '/home/someone/.codex-work' } }, CLIENT, SINK)
    const again = await registry.open('sign-in', { ...OPEN, env: { CODEX_HOME: '/home/someone/.codex-other' } }, {}, SINK)
    expect(again.started).toBe(false)
    expect(spawned).toHaveLength(1)
    expect(spawned[0]?.env).toMatchObject({ CODEX_HOME: '/home/someone/.codex-work' })
  })
})

// Review of PR #2814, round 1: a login shell reads its rc files after it starts, and one that exports CLAUDE_CONFIG_DIR
// itself would win over the environment. So the typed command carries the variables too, in the form of its shell:
// a prefix of the command in a POSIX shell (Git Bash too), `$env:` in PowerShell (worfy runs no cmd.exe, ADR-0054).
describe('the command typed with its variables', () => {
  const ODD = "/Users/someone/it's my .claude-work"

  it('a POSIX shell: NAME=<single-quoted value> before the command, a single quote kept as one', () => {
    expect(commandWithVariables({ file: '/bin/zsh' }, 'claude', { CLAUDE_CONFIG_DIR: ODD }, 'darwin')).toBe(`CLAUDE_CONFIG_DIR='/Users/someone/it'\\''s my .claude-work' claude`)
    expect(commandWithVariables({ file: '/bin/bash' }, 'codex login', { CODEX_HOME: '/home/someone/.codex-work' }, 'linux')).toBe("CODEX_HOME='/home/someone/.codex-work' codex login")
  })

  it('Git Bash on Windows: the POSIX form, the backslashes of the path kept inside the quotes', () => {
    expect(commandWithVariables({ file: GIT_BASH, gitBash: true }, 'claude', { CLAUDE_CONFIG_DIR: 'C:\\Users\\someone\\.claude-work' }, 'win32')).toBe(
      "CLAUDE_CONFIG_DIR='C:\\Users\\someone\\.claude-work' claude",
    )
  })

  it("PowerShell: $env:NAME = '<value>' before the command, a single quote doubled", () => {
    expect(commandWithVariables({ file: WINDOWS_POWERSHELL }, 'codex login', { CODEX_HOME: "C:\\Users\\someone\\it's .codex-work" }, 'win32')).toBe(
      "$env:CODEX_HOME = 'C:\\Users\\someone\\it''s .codex-work'; codex login",
    )
  })

  it('PowerShell: a typographic single quote ends the literal too, so it is doubled as well', () => {
    for (const quote of ['\u2018', '\u2019', '\u201A', '\u201B']) {
      expect(commandWithVariables({ file: WINDOWS_POWERSHELL }, 'codex login', { CODEX_HOME: `a${quote}b` }, 'win32')).toBe(`$env:CODEX_HOME = 'a${quote}${quote}b'; codex login`)
    }
  })

  it('no variables: the command as it is', () => {
    expect(commandWithVariables({ file: '/bin/zsh' }, 'gh auth login', {}, 'darwin')).toBe('gh auth login')
  })

  it('a variable name that is not a plain name is refused', () => {
    expect(() => commandWithVariables({ file: '/bin/zsh' }, 'claude', { 'A;B': 'x' }, 'darwin')).toThrow('not a variable name')
  })
})
