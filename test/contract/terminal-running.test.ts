// Whether a command runs in a Terminal, which the window asks before it closes one (worfy-polish ticket 562), on real
// shells in a real pseudo-terminal: bash on macOS and Linux, PowerShell and Git Bash on Windows. zsh with worfy's
// integration is in terminal-shell-integration.test.ts.
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { findGitBash, findOnPath } from '../../src/main/agent/env'
import { listProcesses } from '../../src/main/terminal/running-command'
import { commandUnderWindows } from '../../src/main/terminal/windows-pty'
import type { RunningCommand } from '../../src/shared/ipc/terminal'
import { scriptNode } from '../script-node'
import { needsPosix } from '../zsh'
import { harness, home, NODE, PROJECT, root, useTerminalScratch, WINDOWS, windowsEnv } from './terminal-harness'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: vi.fn() }, BrowserWindow: { getAllWindows: () => [] } }))

useTerminalScratch()

const IDLE = { state: 'idle', command: null }
type Harness = Awaited<ReturnType<typeof harness>>
const running = (h: Harness): Promise<RunningCommand> => h.ok('terminal.running', { projectId: PROJECT, nodeId: NODE })
/** Waits until main answers this: the shell starts and ends a program a moment after the key. */
const answers = (h: Harness, expected: object, timeout = ms(10_000)): Promise<void> =>
  vi.waitFor(async () => expect(await running(h)).toEqual(expected), { timeout, interval: 100 })

describe('what runs in bash, on a real pty', () => {
  async function bash(context: { skip: (condition: boolean, note?: string) => void }, profile?: string): Promise<Harness> {
    needsPosix(context)
    context.skip(!existsSync('/bin/bash'), 'this machine has no /bin/bash')
    if (profile !== undefined) await writeFile(join(home, '.bash_profile'), profile)
    const h = await harness({ env: { SHELL: '/bin/bash', BASH_SILENCE_DEPRECATION_WARNING: '1' } })
    await h.open()
    await h.run('echo rea""dy', /ready\r?\n/)
    return h
  }

  it('nothing at the prompt; a program by its line, and nothing once it ended; nothing after the shell is closed', async (context) => {
    const h = await bash(context)
    await answers(h, IDLE)
    await h.type('sleep 300\r')
    await answers(h, { state: 'running', command: 'sleep 300' })
    await h.type('\x03')
    await answers(h, IDLE)
    await h.ok('terminal.close', { projectId: PROJECT, nodeId: NODE })
    expect(await running(h)).toEqual(IDLE)
  })

  it('a script of bash and another bash count: their program has the name of the shell', async (context) => {
    const h = await bash(context)
    await writeFile(join(root, 'work.sh'), 'echo begun; read -r line\n')
    await h.run('bash work.sh', /begun\r?\n/)
    await answers(h, { state: 'running', command: 'bash work.sh' })
    await h.type('\r')
    await answers(h, IDLE)
    await h.run('bash --norc', /bash/)
    await answers(h, { state: 'running', command: 'bash --norc' })
  })

  it('the command inside $(...), which has the group of the shell; in a function, a loop, a pipeline and eval', async (context) => {
    const h = await bash(context)
    await writeFile(join(root, 'work.sh'), 'sleep 304\n')
    for (const [line, command] of [
      ['x=$(bash work.sh)', 'bash work.sh'],
      ['x=$(sleep 305; echo done)', 'sleep 305'],
      ['f() { local x=$(sleep 306); }; f', 'sleep 306'],
      ['f() { sleep 307; }; f', 'sleep 307'],
      ['for i in 1; do sleep 308; done', 'sleep 308'],
      ['echo 1 | while read -r x; do sleep 309; done', 'sleep 309'],
      ["eval 'x=$(sleep 310)'", 'sleep 310'],
    ] as const) {
      await h.type(`${line}\r`)
      await answers(h, { state: 'running', command })
      await h.type('\x03')
      await answers(h, IDLE)
    }
  })

  it('helpers of the profile and of the prompt are no commands: nothing runs at the prompt', async (context) => {
    // Seconds no other process of this machine sleeps.
    const mark = `600.${process.pid}${Math.floor(Math.random() * 1e6)}`
    const h = await bash(context, `sleep ${mark}1 &\nexec 5< <(exec sleep ${mark}2)\nPROMPT_COMMAND='exec 6< <(exec sleep ${mark}3)'\n`)
    const helpers = async () => (await listProcesses()).split('\n').filter((line) => line.includes(`sleep ${mark}`))
    try {
      await answers(h, IDLE)
      expect(new Set((await helpers()).map((line) => line.at(-1)))).toEqual(new Set(['1', '2', '3']))
      await h.type('sleep 314\r')
      await answers(h, { state: 'running', command: 'sleep 314' })
    } finally {
      for (const line of await helpers()) process.kill(Number(line.trim().split(/\s+/)[0]))
    }
  })

  it('a helper of the startup files is no command, also when a line was typed before it started and after `exec bash`', async (context) => {
    needsPosix(context)
    context.skip(!existsSync('/bin/bash'), 'this machine has no /bin/bash')
    // Seconds no other process of this machine sleeps: 1 is the helper, 2 and 3 are the person's.
    const mark = `600.${process.pid}${Math.floor(Math.random() * 1e6)}`
    const sleeping = async (what: string) => (await listProcesses()).split('\n').filter((line) => line.includes(`sleep ${what}`))
    await writeFile(join(home, '.bash_profile'), `echo reading; until [ -e "$HOME/go" ]; do sleep 0.05; done; sleep ${mark}1 &\n`)
    await writeFile(join(home, '.bashrc'), `sleep ${mark}1 &\n`)
    const h = await harness({ env: { SHELL: '/bin/bash', BASH_SILENCE_DEPRECATION_WARNING: '1' } })
    try {
      await h.open()
      await vi.waitFor(() => expect(h.text()).toMatch(/reading/), { timeout: ms(10_000) })
      await h.type('echo rea""dy\r')
      await writeFile(join(home, 'go'), '')
      await vi.waitFor(() => expect(h.text()).toMatch(/ready\r?\n/), { timeout: ms(10_000) })
      await answers(h, IDLE)
      expect(await sleeping(`${mark}1`)).toHaveLength(1)
      await h.type(`sleep ${mark}2 &\r`)
      await answers(h, { state: 'background', command: `sleep ${mark}2` })
      await h.type('exec bash\r')
      await vi.waitFor(async () => expect(await sleeping(`${mark}1`)).toHaveLength(2), { timeout: ms(10_000) })
      for (const line of await sleeping(`${mark}2`)) process.kill(Number(line.trim().split(/\s+/)[0]))
      await answers(h, IDLE)
      await h.type(`sleep ${mark}3 &\r`)
      await answers(h, { state: 'background', command: `sleep ${mark}3` })
    } finally {
      for (const line of await sleeping(mark)) process.kill(Number(line.trim().split(/\s+/)[0]))
    }
  })

  it('a job in the background, a stopped one, and a program that took the place of the shell', async (context) => {
    const h = await bash(context)
    await h.type('sleep 301 &\r')
    await answers(h, { state: 'background', command: 'sleep 301' })
    await h.type('kill %1; wait\r')
    await answers(h, IDLE)
    await h.type('sleep 302\r')
    await answers(h, { state: 'running', command: 'sleep 302' })
    await h.type('\x1a')
    await answers(h, { state: 'background', command: 'sleep 302' })
    await h.type('kill -9 %1; wait\r')
    await answers(h, IDLE)
    await h.type('exec sleep 303\r')
    await answers(h, { state: 'running', command: 'sleep 303' })
  })
})

// The helper of worfy is Windows PowerShell 5.1, which the clean GitHub runner starts in half a minute (test/windows-runner.ts):
// pwsh runs the same script here, with time to spare.
describe.runIf(WINDOWS)('what runs in a shell of Windows, on a real pty', () => {
  const pwshOf = (context: { skip: (condition: boolean, note?: string) => void }): string => {
    const pwsh = findOnPath('pwsh', process.env)
    context.skip(pwsh === null, 'this machine has no pwsh on its Path')
    return pwsh ?? ''
  }
  const commandUnder = (file: string) => (shell: Parameters<typeof commandUnderWindows>[0]) => commandUnderWindows(shell, { file, timeout: ms(20_000) })

  it('PowerShell: nothing at the prompt, a program by its line, nothing once it ended', async (context) => {
    const pwsh = pwshOf(context)
    const h = await harness({ path: [win32.dirname(pwsh)], commandUnder: commandUnder(pwsh) })
    await h.open()
    await h.run('Write-Output "worfy-$(2+3)"', /worfy-5\r?\n/)
    await answers(h, IDLE, ms(30_000))
    await h.type(`& '${scriptNode()}' -e "setTimeout(() => {}, 300000)"\r`)
    await vi.waitFor(async () => expect(await running(h)).toMatchObject({ state: 'running', command: expect.stringContaining('300000') as unknown }), { timeout: ms(30_000) })
    await h.type('\x03')
    await answers(h, IDLE, ms(30_000))
  }, ms(120_000))

  it('Git Bash: nothing at the prompt, a program of Git and one of Windows, nothing once they ended', async (context) => {
    const pwsh = pwshOf(context)
    context.skip(findGitBash(windowsEnv(home)) === null, 'this machine has no Git for Windows')
    const h = await harness({ shell: 'git-bash', commandUnder: commandUnder(pwsh) })
    await h.open()
    await h.run('echo "worfy-$((2+3))"', /worfy-5\r?\n/)
    await answers(h, IDLE, ms(30_000))
    await h.type('sleep 300\r')
    await vi.waitFor(async () => expect(await running(h)).toMatchObject({ state: 'running', command: expect.stringContaining('sleep') as unknown }), { timeout: ms(30_000) })
    await h.type('\x03')
    await answers(h, IDLE, ms(30_000))
    await h.type(`"$(cygpath -u '${scriptNode()}')" -e "setTimeout(() => {}, 300000)"\r`)
    await vi.waitFor(async () => expect(await running(h)).toMatchObject({ state: 'running' }), { timeout: ms(30_000) })
    await h.type('\x03')
    await answers(h, IDLE, ms(30_000))
  }, ms(120_000))
})
