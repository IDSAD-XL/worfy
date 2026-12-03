// Run at a code block of a chat over its IPC channels (worfy-polish ticket 208; src/main/terminal/snippets.ts and
// snippetHandlers of src/main/ipc/terminal.ts): what a run starts and where, its states, the limit of a Session, who is
// refused; and the text as a real shell runs it.
import { tmpdir } from 'node:os'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SYSTEM_PATH } from '../../src/main/agent/env'
import { appUrlMatcher, registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { closeRemovedNode, closeRemovedProjects, sessionFolder, snippetHandlers, terminalKey, type SessionFolders } from '../../src/main/ipc/terminal'
import { LinkIpcAdapter, LinkPeer, notOpenRefusal } from '../../src/main/link/ipc-adapter'
import { REPLAY_LIMIT, RUN_COMMAND_VAR, spawnShellPty, TerminalRegistry, type SpawnPty } from '../../src/main/terminal/pty'
import { SnippetTerminals } from '../../src/main/terminal/snippets'
import { IPC_CHANNEL_PREFIX, LINKED_MACHINE_ACCESS, type IpcResult } from '../../src/shared/ipc/channels'
import type { SnippetTerminal } from '../../src/shared/ipc/terminal'
import { SNIPPET_TERMINALS_LIMIT } from '../../src/shared/terminal/snippet'
import { ms } from '../time-scale'
import { fakePty } from '../unit/terminal-fake-pty'
import { home, needsWindowsPowerShellOffRunner, root, useTerminalScratch, WINDOWS, windowsEnv } from './terminal-harness'

vi.mock('electron', () => ({ app: { on: vi.fn() }, BrowserWindow: { getAllWindows: () => [] } }))
useTerminalScratch()

const INDEX_HTML = '/app/out/renderer/index.html'
const APP = 'file:///app/out/renderer/index.html'
const REF = { projectId: 'p1', sessionId: 's1', snippetId: 'm1#1@0' }
const SIZE = { cols: 80, rows: 24 }
const FOLDER = '/work/trees/208'

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function fakes() {
  const spawned: { file: string; command: string | undefined; env: Record<string, string | undefined>; cwd: string; cols: number; rows: number }[] = []
  const ptys: (ReturnType<typeof fakePty> & { written: string[]; sizes: [number, number][] })[] = []
  const spawn = ((file, _args, { cwd, cols, rows, env }) => {
    spawned.push({ file, command: env[RUN_COMMAND_VAR], env, cwd, cols, rows })
    // No process of the test machine has such a pid.
    const fake = fakePty(0x7ffffff0 + ptys.length)
    const written: string[] = []
    const sizes: [number, number][] = []
    fake.pty.write = (data) => void written.push(String(data))
    fake.pty.resize = (...size) => void sizes.push(size)
    ptys.push({ ...fake, written, sizes })
    return fake.pty
  }) as SpawnPty
  return { spawned, ptys, registry: new TerminalRegistry({ env: () => Promise.resolve({ SHELL: '/bin/zsh', PATH: '/bin' }), spawn, platform: 'linux', killGraceMs: 60_000 }) }
}

async function bench(registry: TerminalRegistry, folder: (projectId: string, sessionId: string) => Promise<string> = () => Promise.resolve(FOLDER)) {
  const output: { run: number; data: string; end: number; snippetId: string }[] = []
  const changes: { sessionId: string; terminals: SnippetTerminal[] }[] = []
  const snippets = new SnippetTerminals({
    registry: () => registry,
    folder,
    shell: () => undefined,
    output: (payload) => void output.push(payload),
    changed: (_projectId, sessionId, terminals) => void changes.push({ sessionId, terminals }),
  })
  const handlers = new Map<string, Listener>()
  const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
  const modules = { './terminal.ts': () => Promise.resolve(snippetHandlers(() => snippets)) }
  await registerIpc(ipc, { modules, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
  const callFrom = (url: string, channel: string, input: unknown) => handlers.get(`${IPC_CHANNEL_PREFIX}terminal.snippet.${channel}`)!({ senderFrame: { url }, sender: { id: 1 } } as unknown as IpcMainInvokeEvent, input) as Promise<IpcResult<unknown>>
  const call = (channel: string, input: unknown) => callFrom(APP, channel, input)
  const ok = async (channel: string, input: unknown): Promise<unknown> => {
    const result = await call(channel, input)
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
  const run = (command: string, ref: object = REF) => call('run', { ...ref, command, ...SIZE })
  const list = () => ok('list', { projectId: REF.projectId, sessionId: REF.sessionId }) as Promise<SnippetTerminal[]>
  return { snippets, modules, output, changes, call, callFrom, ok, run, list }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => void vi.restoreAllMocks())

describe('a run', () => {
  it('starts the shell of a Terminal Node in the folder main found for the Session, with the text and nothing else of the caller', async () => {
    const { registry, spawned } = fakes()
    const folder = vi.fn(() => Promise.resolve(FOLDER))
    const b = await bench(registry, folder)
    const command = "cat <<'EOF'\n\"a\" \\\nEOF"
    expect(await b.call('run', { ...REF, command, ...SIZE, cwd: '/etc', file: '/bin/evil', args: ['x'], env: { A: '1' }, shell: 'evil' })).toEqual({ ok: true, value: undefined })
    expect(folder.mock.calls).toEqual([['p1', 's1']])
    expect(spawned).toEqual([{ file: '/bin/zsh', command, env: expect.not.objectContaining({ A: '1' }), cwd: FOLDER, cols: 80, rows: 24 }])
    expect(await b.list()).toEqual([{ snippetId: REF.snippetId, command, run: 1, exit: null }])
    expect(b.changes).toEqual([{ sessionId: 's1', terminals: await b.list() }])
  })

  it('a second press while it runs starts nothing; the exit code is told; Run again is a new shell with a new output', async () => {
    const { registry, spawned, ptys } = fakes()
    const b = await bench(registry)
    await b.run('make')
    await b.run('make')
    expect(spawned).toHaveLength(1)
    ptys[0]!.print('first')
    ptys[0]!.exit(7)
    expect(b.changes.at(-1)!.terminals).toEqual([{ snippetId: REF.snippetId, command: 'make', run: 1, exit: { exitCode: 7, signal: null } }])

    await b.run('make')
    expect(spawned).toHaveLength(2)
    expect((await b.list())[0]).toMatchObject({ run: 2, exit: null })
    ptys[1]!.print('second')
    expect(b.output.map(({ run, data, end }) => [run, data, end])).toEqual([
      [1, 'first', 5],
      [2, 'second', 6],
    ])
    expect(await b.ok('attach', { ...REF, ...SIZE })).toMatchObject({ run: 2, replay: 'second', end: 6 })
  })

  it('a program that ends before the answer to Run is told as ended', async () => {
    const { registry, ptys } = fakes()
    const open = registry.open.bind(registry)
    vi.spyOn(registry, 'open').mockImplementation(async (...args) => {
      const result = await open(...args)
      ptys[0]!.exit(0)
      return result
    })
    const b = await bench(registry)
    await b.run('true')
    expect(b.changes).toEqual([{ sessionId: 's1', terminals: [{ snippetId: REF.snippetId, command: 'true', run: 1, exit: { exitCode: 0, signal: null } }] }])
  })

  it('coming back to the chat: the kept output again, live output after it, and the size of the new view', async () => {
    const { registry, ptys } = fakes()
    const b = await bench(registry)
    await b.run('make')
    ptys[0]!.print('one ')
    expect(await b.ok('attach', { ...REF, cols: 100, rows: 14 })).toEqual({ run: 1, replay: 'one ', end: 4, sizes: [{ at: 0, cols: 80, rows: 24 }, { at: 4, cols: 100, rows: 14 }] })
    ptys[0]!.print('two')
    expect(b.output.at(-1)).toMatchObject({ data: 'two', end: 7 })
    await b.ok('resize', { ...REF, cols: 60, rows: 14 })
    expect(ptys[0]!.sizes).toEqual([
      [100, 14],
      [60, 14],
    ])
    ptys[0]!.exit(0)
    expect(await b.ok('attach', { ...REF, ...SIZE })).toMatchObject({ replay: 'one two', end: 7 })
  })

  it('a long output keeps no more than a Terminal Node does', async () => {
    const { registry, ptys } = fakes()
    const b = await bench(registry)
    await b.run('yes')
    for (let at = 0; at < 20; at++) ptys[0]!.print('y\n'.repeat(32 * 1024))
    const { replay, end } = (await b.ok('attach', { ...REF, ...SIZE })) as { replay: string; end: number }
    expect([replay.length, end]).toEqual([REPLAY_LIMIT, 20 * 64 * 1024])
  })

  it('keys reach the program; an answer main gives itself does not', async () => {
    const { registry, ptys } = fakes()
    const b = await bench(registry)
    await b.run('sudo ls')
    await b.ok('input', { ...REF, data: 'secret\r' })
    await b.ok('input', { ...REF, data: '\x1b[1;1R', reply: true })
    expect(ptys[0]!.written).toEqual(['secret\r'])
  })
})

describe('Stop and Close', () => {
  it('Stop is Ctrl+C; pressed again it ends the shell, and the output stays', async () => {
    const { registry, ptys } = fakes()
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    const b = await bench(registry)
    await b.run('make')
    ptys[0]!.print('half')
    await b.ok('stop', REF)
    expect([ptys[0]!.written, kill.mock.calls]).toEqual([['\x03'], []])
    const stopped = b.ok('stop', REF)
    await vi.waitFor(() =>
      expect(kill.mock.calls).toEqual([
        [-0x7ffffff0, 'SIGHUP'],
        [0x7ffffff0, 'SIGHUP'],
      ]),
    )
    ptys[0]!.exit(129)
    await stopped
    expect((await b.list())[0]!.exit).toEqual({ exitCode: 129, signal: null })
    expect(await b.ok('attach', { ...REF, ...SIZE })).toMatchObject({ replay: 'half' })
    // Nothing runs any more: no error, no second Ctrl+C.
    await b.ok('stop', REF)
    expect(ptys[0]!.written).toEqual(['\x03'])
    // The next run takes Ctrl+C first again.
    await b.run('make')
    await b.ok('stop', REF)
    expect(ptys[1]!.written).toEqual(['\x03'])
  })

  it('Close ends the shell and forgets the output; a late view starts nothing', async () => {
    const { registry, spawned, ptys } = fakes()
    vi.spyOn(process, 'kill').mockReturnValue(true)
    const b = await bench(registry)
    await b.run('make')
    const closed = b.ok('close', REF)
    await vi.waitFor(() => expect(b.changes.at(-1)!.terminals).toEqual([]))
    ptys[0]!.exit(129)
    await closed
    expect([await b.list(), registry.size, b.changes.length]).toEqual([[], 0, 2])
    expect(await b.call('attach', { ...REF, ...SIZE })).toMatchObject({ ok: false })
    expect(spawned).toHaveLength(1)
    await b.ok('close', REF)
  })

  it('Run before the closed shell is gone: the new one starts after it, and hears nothing of it', async () => {
    const { registry, spawned, ptys } = fakes()
    vi.spyOn(process, 'kill').mockReturnValue(true)
    const b = await bench(registry)
    await b.run('make')
    const closed = b.ok('close', REF)
    const again = b.run('make')
    await vi.waitFor(() => expect(b.changes.at(-1)!.terminals).toEqual([]))
    ptys[0]!.print('late')
    ptys[0]!.exit(129)
    await Promise.all([closed, again])
    expect(spawned).toHaveLength(2)
    expect(await b.list()).toEqual([{ snippetId: REF.snippetId, command: 'make', run: 2, exit: null }])
    ptys[1]!.print('new')
    expect(b.output).toEqual([{ ...REF, run: 2, data: 'new', end: 3 }])
  })

  it('closed while main looks for the folder: no shell starts', async () => {
    const { registry, spawned } = fakes()
    let found: (folder: string) => void = () => undefined
    const b = await bench(registry, () => new Promise((resolve) => (found = resolve)))
    const run = b.run('make')
    await vi.waitFor(() => expect(b.changes).toEqual([]))
    await b.ok('close', REF)
    found(FOLDER)
    await run
    expect([spawned, await b.list()]).toEqual([[], []])
  })

  it('a run that fails leaves no terminal, and an ended one as it was', async () => {
    const { registry, ptys } = fakes()
    let folder = true
    const b = await bench(registry, () => (folder ? Promise.resolve(FOLDER) : Promise.reject(new Error('The folder of the Session is gone'))))
    folder = false
    expect(await b.run('make')).toEqual({ ok: false, error: 'terminal.snippet.run failed: The folder of the Session is gone' })
    expect(await b.list()).toEqual([])
    folder = true
    await b.run('make')
    ptys[0]!.exit(1)
    folder = false
    await b.run('make')
    expect((await b.list())[0]).toMatchObject({ run: 2, exit: { exitCode: 1 } })
  })
})

describe('the limit of a Session', () => {
  it('a sixth terminal asks to close one; an ended one counts, another Session does not', async () => {
    const { registry, spawned, ptys } = fakes()
    const b = await bench(registry)
    const at = (index: number) => ({ ...REF, snippetId: `m#${index}@0` })
    // At once: the limit holds while main still looks for the folders.
    await Promise.all(Array.from({ length: SNIPPET_TERMINALS_LIMIT }, (_, index) => b.run('make', at(index))))
    expect([SNIPPET_TERMINALS_LIMIT, spawned.length]).toEqual([5, 5])
    expect(await b.run('make', at(5))).toEqual({ ok: false, error: 'terminal.snippet.run failed: 5 terminals are open in this Session: close one of them first' })
    ptys[0]!.exit(0)
    expect(await b.run('make', at(5))).toMatchObject({ ok: false })
    expect(await b.run('make', { ...REF, sessionId: 's2' })).toMatchObject({ ok: true })
    // Run again of an ended one takes no new place.
    expect(await b.run('make', at(0))).toMatchObject({ ok: true })
    ptys.at(-1)!.exit(0)
    await b.ok('close', at(0))
    expect(await b.run('make', at(5))).toMatchObject({ ok: true })
    for (const pty of ptys) pty.exit(0)
  })
})

describe('who is refused', () => {
  it('a Card, or any frame that is not the window of worfy: no handler runs', async () => {
    const { registry, spawned } = fakes()
    const b = await bench(registry)
    for (const url of ['worfy-card://c1.0a1b2c3d/index.html', 'https://example.com/', 'about:blank', 'data:text/html,x']) {
      const result = await b.callFrom(url, 'run', { ...REF, command: 'ls', ...SIZE })
      expect(result, url).toMatchObject({ ok: false, error: expect.stringContaining('untrusted frame') })
    }
    expect(spawned).toEqual([])
  })

  it('a Linked machine with full access: the channels are not there for it', async () => {
    const { registry, spawned } = fakes()
    const b = await bench(registry)
    const adapter = new LinkIpcAdapter()
    await registerIpc(adapter, { modules: b.modules, isTrustedSender: () => true, channels: (channel) => LINKED_MACHINE_ACCESS.includes(channel.access) })
    expect(adapter.channels()).toEqual([])
    const peer = new LinkPeer({ machineId: 'm', describe: () => 'm', push: () => undefined, local: () => ({ id: 'l', name: 'l', protocol: 1, build: 'b' }), warn: () => undefined })
    peer.setAccess('all')
    for (const channel of ['run', 'attach', 'input', 'resize', 'stop', 'close', 'list'].map((name) => `terminal.snippet.${name}`)) {
      expect(await adapter.call(peer, channel, { ...REF, command: 'ls', data: 'x', ...SIZE }, 'beta'), channel).toEqual({ ok: false, error: notOpenRefusal(channel) })
    }
    expect(spawned).toEqual([])
    peer.close()
  })

  it('a call with no Session, and a text that does not show what it runs: refused before main looks for anything', async () => {
    const { registry, spawned } = fakes()
    const folder = vi.fn(() => Promise.resolve(FOLDER))
    const b = await bench(registry, folder)
    expect(await b.run('ls', { projectId: 'p1', snippetId: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('invalid input') })
    expect(await b.run('ls', { ...REF, sessionId: '' })).toMatchObject({ ok: false })
    for (const command of ['', ' \n', 'ls\x1b[A', 'ls ‮', 'ls​', 'ls\r', 'a'.repeat(8001)]) expect(await b.run(command), JSON.stringify(command.slice(0, 9))).toMatchObject({ ok: false, error: expect.stringContaining('invalid input') })
    expect([folder.mock.calls, spawned]).toEqual([[], []])
  })

  it('a Session main does not know: refused, nothing starts', async () => {
    const { registry, spawned } = fakes()
    const b = await bench(registry, (projectId, sessionId) => sessionFolder(folders({}), projectId, sessionId))
    expect(await b.run('ls')).toEqual({ ok: false, error: 'terminal.snippet.run failed: This is no Session of the Project' })
    expect(spawned).toEqual([])
  })
})

const folders = (over: Partial<SessionFolders>): SessionFolders => ({
  projectRoot: (projectId) => {
    if (projectId !== 'p1') throw new Error(`No Project with id ${projectId}`)
    return '/repo'
  },
  running: () => undefined,
  recorded: () => Promise.resolve(undefined),
  isDirectory: () => Promise.resolve(true),
  ...over,
})

describe('the folder of a Session', () => {
  it('where it runs, else the folder it recorded, else the root of the Project', async () => {
    const recorded = vi.fn(() => Promise.resolve({ cwd: '/repo/tree' }))
    expect(await sessionFolder(folders({ running: () => '/repo/live', recorded }), 'p1', 's1')).toBe('/repo/live')
    expect(recorded).not.toHaveBeenCalled()
    expect(await sessionFolder(folders({ recorded }), 'p1', 's1')).toBe('/repo/tree')
    expect(await sessionFolder(folders({ recorded: () => Promise.resolve({}) }), 'p1', 's1')).toBe('/repo')
  })

  it('a Project that is not in the list and a folder that is gone are refused', async () => {
    await expect(sessionFolder(folders({ running: () => '/repo' }), 'p2', 's1')).rejects.toThrow('No Project with id p2')
    await expect(sessionFolder(folders({ running: () => '/gone', isDirectory: () => Promise.resolve(false) }), 'p1', 's1')).rejects.toThrow('The folder of the Session is gone: /gone')
  })
})

describe('what ends the terminals', () => {
  it('a Project that leaves the list takes its own; a Terminal Node of the same names does not', async () => {
    const { registry, ptys } = fakes()
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    const b = await bench(registry)
    await b.run('make')
    await closeRemovedNode(registry, { projectId: 'p1', op: { op: 'remove', id: 's1' } } as Parameters<typeof closeRemovedNode>[1])
    await registry.close(terminalKey('p1', REF.snippetId))
    expect(kill).not.toHaveBeenCalled()
    b.snippets.keepProjects(new Set(['p1']))
    expect(await b.list()).toHaveLength(1)
    const gone = closeRemovedProjects(registry, new Set(['p2']))
    b.snippets.keepProjects(new Set(['p2']))
    ptys[0]!.exit(129)
    await gone
    expect([await b.list(), registry.size]).toEqual([[], 0])
  })

  it('worfy quitting ends them with the Terminal Nodes: they are in the same registry', async () => {
    const { registry, ptys } = fakes()
    vi.spyOn(process, 'kill').mockReturnValue(true)
    const b = await bench(registry)
    await b.run('make')
    expect(registry.size).toBe(1)
    const all = registry.closeAll()
    ptys[0]!.exit(129)
    await all
    expect(registry.size).toBe(0)
  })
})

describe('a real shell', () => {
  const real = (shell = '/bin/sh') =>
    new TerminalRegistry({
      env: () => Promise.resolve(WINDOWS ? windowsEnv(home) : { SHELL: shell, PATH: SYSTEM_PATH, HOME: home }),
      // PowerShell without the profile of the user; before the script, which takes what comes after it for its own.
      ...(WINDOWS ? { spawn: ((file, args, options) => spawnShellPty(file, ['-NoProfile', ...(args as string[])], options)) as SpawnPty } : {}),
    })
  const ended = async (b: Awaited<ReturnType<typeof bench>>) => {
    await vi.waitFor(async () => expect((await b.list())[0]?.exit).not.toBeNull(), { timeout: ms(20_000), interval: 20 })
    return { exit: (await b.list())[0]!.exit, text: b.output.map((each) => each.data).join('').replaceAll('\r\n', '\n') }
  }

  // zsh is on every Mac; the Linux runner may have none.
  it.skipIf(WINDOWS).each(['/bin/sh', ...(process.platform === 'darwin' ? ['/bin/zsh'] : [])])('%s runs several lines, a here-document, quotes and a backslash as they are shown, in the folder, and exits with the code', async (shell) => {
    const registry = real(shell)
    const b = await bench(registry, () => Promise.resolve(root))
    await b.run("cat <<'EOF'\n$HOME \"q\" 'q' \\\n!x # y\nEOF\necho one \\\n  two\necho \"at=$(pwd)\"\n(exit 7)")
    const { exit, text } = await ended(b)
    expect(text).toContain('$HOME "q" \'q\' \\\n!x # y\none two\n')
    expect(text).toContain(`at=${root}\n`)
    expect(exit).toEqual({ exitCode: 7, signal: null })
    await registry.closeAll()
  })

  it.skipIf(WINDOWS)('a question of a program is answered in the terminal, never by the lines after it', async () => {
    const registry = real()
    const b = await bench(registry, () => Promise.resolve(root))
    await b.run('printf "name? "; read name\necho "hello $name"')
    await vi.waitFor(() => expect(b.output.map((each) => each.data).join('')).toContain('name? '), { timeout: ms(20_000) })
    await b.ok('input', { ...REF, data: 'worfy\r' })
    expect((await ended(b)).text).toContain('hello worfy\n')
    await registry.closeAll()
  })

  it.skipIf(WINDOWS).each(['/bin/sh', ...(process.platform === 'darwin' ? ['/bin/zsh'] : [])])('%s: Stop interrupts the command, and the lines after it do not run', async (shell) => {
    const registry = real(shell)
    const b = await bench(registry, () => Promise.resolve(root))
    // The program ends well on Ctrl+C, as a development server does.
    await b.run(`sh -c 'trap "exit 0" INT; echo rea""dy; while :; do sleep 0.1; done'\necho af""ter`)
    await vi.waitFor(() => expect(b.output.map((each) => each.data).join('')).toContain('ready'), { timeout: ms(20_000) })
    await b.ok('stop', REF)
    const { exit, text } = await ended(b)
    expect(exit).toEqual({ exitCode: 130, signal: null })
    expect(text).not.toContain('after')
    await registry.closeAll()
  })

  // Windows PowerShell 5.1 outside the GitHub runner: the gate full on the owner's PC.
  it.skipIf(!WINDOWS)('PowerShell runs the text and exits with the code of its program', async (context) => {
    needsWindowsPowerShellOffRunner(context)
    const registry = real()
    const b = await bench(registry, () => Promise.resolve(tmpdir()))
    await b.run("Write-Output ('a' + '\"b\"')\ncmd /c exit 5")
    const { exit, text } = await ended(b)
    expect([exit?.exitCode, text.includes('a"b"')]).toEqual([5, true])
    await registry.closeAll()
  })
})
