// The process of a Check copy (worfy-guided-acceptance ticket 06, src/main/acceptance/check-copy.ts) over a real process: a
// script stands in for the second worfy (test/fixtures/check-copy/copy.mjs), started in the folder, the environment and with the
// arguments a copy gets. The time a check may take to show is moved by a clock; everything else is waited for as a state.
// The Windows side — how the processes are listed and named — goes by injection, on every system.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appSystem, CheckCopy, type CopyEvents, type CopySystem, copyArgument, copyArguments, isAlive, lastLines, leftCopies, PROCESS_LINES_SCRIPT, processLines, SHOWN_WITHIN_MS, sweepCheckCopies, TALK_POLL_MS } from '../../src/main/acceptance/check-copy'
import { type CopyData, copyGit, type LaidOut } from '../../src/main/acceptance/check-copy-folder'
import { readRecipeData } from '../../src/shared/acceptance/recipe'
import type { CheckAsk } from '../../src/shared/ipc/check-copy'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => 'the app' } }))

const COPY = join(__dirname, '..', 'fixtures', 'check-copy', 'copy.mjs')

let scratch: string
let dataDir: string
/** The clock of the copies, and how far it goes on between two looks at it. */
let clock: number
let step: number
let copies: CheckCopy[]
let children: ChildProcess[]

const FILES: Record<string, string> = {
  'project/README.md': '# Sample\n',
  'project/src/rows.ts': 'export const rows = 1\n',
  'agent/unnamed.jsonl': '{"fake":"exit"}\n',
  'sessions.json': JSON.stringify({ version: 1, sessions: [{ title: 'Orchestrator', kind: 'orchestrator', talk: 'talks/a.jsonl', repeat: 2 }, { title: 'Product', kind: 'product' }] }),
  'talks/a.jsonl': [
    { type: 'user', at: 0, content: '{{n}}. Hello' },
    { type: 'assistant', at: 1, content: [{ type: 'tool_use', id: 'toolu_1', name: 'Agent', input: {} }] },
    { type: 'user', at: 1.5, agent: 'agent1', content: 'Look' },
    { type: 'user', at: 2, content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }], result: { agentId: 'agent1' } },
    { type: 'assistant', at: 3, content: [{ type: 'text', text: 'Hello to you' }] },
  ]
    .map((line) => JSON.stringify(line))
    .join('\n'),
}

function data(): CopyData {
  const read = readRecipeData({ view: 'canvas' }, (name) => FILES[name] ?? null)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return { files: new Map(Object.entries(FILES).map(([name, text]) => [name, Buffer.from(text)])), data: read.data }
}

const ASK: CheckAsk = { title: 'The rows', ref: 'shop 03', at: 1, of: 2, open: { view: 'canvas', node: null }, look: [{ do: 'Look', see: 'A row' }], notReal: 'The data is made up', refused: null }

const system = (mode: string, over: Partial<CopySystem> = {}): CopySystem => ({
  ...appSystem(),
  args: [COPY],
  now: () => (clock += step),
  spawn: (file, args, options) => {
    // The program of the tests is Electron as Node. The mode is told past the environment of the copy, whose list is exact.
    const child = spawn(file, args, { ...options, env: { ...options.env, ELECTRON_RUN_AS_NODE: '1', CHECK_COPY_MODE: mode } })
    children.push(child)
    return child
  },
  ...over,
})

interface Told extends CopyEvents {
  said: { seq: number; answer: { kind: string } }[]
  gone: { closed: boolean; stderr: string }[]
  late: string[]
}
function events(): Told {
  const told: Omit<Told, keyof CopyEvents> = { said: [], gone: [], late: [] }
  return { ...told, onSaid: (said) => told.said.push(said), onGone: (how) => told.gone.push(how), onLate: (stderr) => told.late.push(stderr) }
}

async function start(mode: string, over: Partial<CopySystem> = {}): Promise<{ copy: CheckCopy; told: Told; laid: LaidOut }> {
  const told = events()
  let laid: LaidOut
  const first = (where: LaidOut): CheckAsk => {
    laid = where
    return ASK
  }
  const copy = await CheckCopy.start({ projectDataDir: dataDir, data: data(), ...told }, first, system(mode, over))
  copies.push(copy)
  return { copy, told, laid: laid! }
}

/** What lies in the folder of the copy for it to read. */
const asked = (copy: CheckCopy): unknown => JSON.parse(readFileSync(copy.folder.ask, 'utf8'))
const nothing = (within: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, within))

const alive = (child: ChildProcess): boolean => child.exitCode === null && child.signalCode === null
const until = (check: () => void | Promise<void>): Promise<void> => vi.waitFor(check, { timeout: ms(20_000), interval: 20 })

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-check-copy-')))
  dataDir = join(scratch, 'shop-1a2b3c4d')
  clock = Date.UTC(2026, 11, 31, 12)
  step = 0
  copies = []
  children = []
})

afterEach(async () => {
  for (const child of children) if (alive(child)) child.kill('SIGKILL')
  await until(() => expect(children.filter(alive)).toEqual([]))
  await Promise.all(copies.map((copy) => copy.end()))
  removeTestTree(scratch)
})

describe('a Check copy', { timeout: ms(60_000) }, () => {
  it('starts in a folder of its own, below the data folder of the Project, with the environment of the list', async () => {
    const { copy, told } = await start('shows')
    await until(() => expect(told.said).toEqual([{ version: 1, seq: 1, answer: { kind: 'shown' } }]))
    expect(asked(copy)).toEqual({ version: 1, parent: process.pid, front: 0, ask: ASK })
    const { root } = copy.folder
    expect(join(root, '..')).toBe(join(dataDir, 'check-copy'))
    if (process.platform !== 'win32') expect(statSync(root).mode & 0o777).toBe(0o700)
    expect(JSON.parse(readFileSync(join(root, 'arguments.json'), 'utf8'))).toEqual(copyArguments(root.slice(-12), process.platform))
    // macOS keeps the windows of a program by its name, and both are worfy: a copy that was killed would leave the next start
    // of the real one a question about them.
    expect(copyArguments('k1', 'darwin')).toEqual([copyArgument('k1'), '-ApplePersistenceIgnoreState', 'YES'])
    expect(copyArguments('k1', 'win32')).toEqual([copyArgument('k1')])
    const env = JSON.parse(readFileSync(join(root, 'environment.json'), 'utf8')) as Record<string, string>
    expect(env).toMatchObject({ WORFY_CHECK_COPY: '1', WORFY_DATA_DIR: join(root, 'data'), WORFY_CLAUDE_HOME: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), WORFY_AGENT_SCRIPT: 'check-copy' })
    // A variable of this process that the list does not name.
    expect(env).not.toHaveProperty('VITEST')
    expect(process.env).toHaveProperty('VITEST')
  })

  it('has the Project in a repository worfy made, its Sessions and their talks', async () => {
    const environments: Record<string, string>[] = []
    const { copy, laid } = await start('shows', { git: (args, options) => (environments.push(options.env), copyGit(args, options)) })
    const { folder } = copy
    // Not the configuration of the computer: a hook named there would run at the commit. The person's is not in the home of the copy.
    expect(environments.map(({ GIT_CONFIG_NOSYSTEM }) => GIT_CONFIG_NOSYSTEM)).toEqual(['1', '1', '1'])
    // Of the scripts only the one its Sessions get, which the rules of a recipe have read.
    expect(readdirSync(folder.agent)).toEqual(['check-copy.jsonl'])
    const projects = JSON.parse(readFileSync(join(folder.data, 'projects.json'), 'utf8')) as { projects: { id: string; path: string }[]; activeId: string }
    expect(projects.projects).toMatchObject([{ id: projects.activeId, name: 'Sample project', path: folder.project }])
    const git = (...args: string[]): string => execFileSync('git', args, { cwd: folder.project, encoding: 'utf8' }).trim()
    expect(git('ls-files')).toBe('README.md\nsrc/rows.ts')
    expect(git('log', '--format=%an <%ae> %s')).toBe('Sample <sample@example.com> Sample files')
    expect(git('status', '--porcelain')).toBe('')
    expect(existsSync(join(folder.project, '.git', 'hooks'))).toBe(false)

    const layout = JSON.parse(readFileSync(join(folder.data, projects.activeId, 'layout.json'), 'utf8')) as { nodes: { id: string; data: { sessionId?: string; kind?: string } }[] }
    expect(layout.nodes.map(({ id }) => id)).toEqual(['orch', 'session-2'])
    expect([...laid.nodes]).toEqual([['Orchestrator', 'orch'], ['Product', 'session-2']])
    expect(layout.nodes[1]?.data).toEqual({ origin: 'worfy', vendor: 'claude', kind: 'product' })
    const sessionId = layout.nodes[0]!.data.sessionId!
    const transcripts = join(folder.claude, 'projects', folder.project.replace(/[^a-zA-Z0-9]/gu, '-'))
    const lines = readFileSync(join(transcripts, `${sessionId}.jsonl`), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, never> & { message?: { content: unknown }; timestamp?: string; toolUseResult?: unknown })
    // Said twice over: the person's messages counted on, and no id used again.
    expect(lines.map(({ message }) => message?.content).filter((content) => typeof content === 'string')).toEqual(['1. Hello', '2. Hello'])
    expect(JSON.stringify(lines)).toContain('"tool_use_id":"toolu_1_2"')
    expect(lines.map(({ toolUseResult }) => toolUseResult).filter(Boolean)).toEqual([{ agentId: 'agent1' }, { agentId: 'agent1_2' }])
    expect(existsSync(join(transcripts, sessionId, 'subagents', 'agent-agent1_2.jsonl'))).toBe(true)
    expect(lines.at(-1)).toEqual({ type: 'custom-title', customTitle: 'Orchestrator', sessionId })
    expect(lines.at(-2)?.timestamp).toBe('2026-12-31T11:50:00.000Z')
  })

  it('hears why its answer was not taken, and is brought to the front without another word', async () => {
    const { copy } = await start('shows')
    const refused = { seq: 2, text: 'The check changed' }
    copy.refuse(refused)
    expect(asked(copy)).toMatchObject({ front: 0, ask: { ...ASK, refused } })
    copy.toFront()
    copy.toFront()
    expect(asked(copy)).toMatchObject({ front: 2, ask: { ...ASK, refused } })
    await copy.end()
    // Nothing makes the folder of a copy that has ended again.
    copy.refuse(refused)
    copy.toFront()
    expect(existsSync(copy.folder.root)).toBe(false)
  })

  it('leaves with its folder when it is asked to', async () => {
    const kill = vi.fn()
    const { copy, told } = await start('shows', { kill })
    await until(() => expect(told.said).toHaveLength(1))
    await copy.end()
    expect(children).toHaveLength(1)
    expect(children[0]?.exitCode).toBe(0)
    expect(existsSync(copy.folder.root)).toBe(false)
    expect(kill).not.toHaveBeenCalled()
    // It was asked to: nobody closed it.
    expect(told.gone).toEqual([])
  })

  it('is killed with the processes it started when it does not leave by itself', async () => {
    const { copy, told } = await start('helped')
    await until(() => expect(told.said).toHaveLength(1))
    const helper = Number(readFileSync(join(copy.folder.root, 'helper.pid'), 'utf8'))
    expect(isAlive(helper)).toBe(true)
    await copy.end()
    expect(alive(children[0]!)).toBe(false)
    await until(() => expect(isAlive(helper)).toBe(false))
    expect(existsSync(copy.folder.root)).toBe(false)
    expect(told.gone).toEqual([])
  })

  it('that never says it shows the check is late once 60 seconds were waited, and says so once', async () => {
    const { told } = await start('silent')
    const began = clock
    step = 4_000
    await until(() => expect(told.late).toEqual(['']))
    expect(clock - began).toBeGreaterThanOrEqual(SHOWN_WITHIN_MS)
    await nothing(600)
    expect(told.late).toHaveLength(1)
  })

  it('is not late for the time the computer slept', async () => {
    const { told } = await start('silent')
    clock += 60 * SHOWN_WITHIN_MS
    await nothing(600)
    expect(told.late).toEqual([])
  })

  it('that shows the check is not late, however long the person looks', async () => {
    const { told } = await start('shows')
    await until(() => expect(told.said).toHaveLength(1))
    step = SHOWN_WITHIN_MS / 15
    await nothing(20 * TALK_POLL_MS)
    expect(told.late).toEqual([])
  })

  it('whose window the person closes says so', async () => {
    const { told } = await start('closes')
    await until(() => expect(told.gone).toEqual([{ closed: true, stderr: '' }]))
    expect(told.said.map(({ answer }) => answer.kind)).toEqual(['shown'])
  })

  it('that answers and leaves at once is heard', async () => {
    const { told } = await start('answers')
    await until(() => expect(told.gone).toHaveLength(1))
    expect(told.said.map(({ answer }) => answer.kind)).toEqual(['yes'])
  })

  it('its picture is taken once, and only when it is one', async () => {
    const { copy } = await start('shows')
    expect(copy.takePicture()).toBeNull()
    const png = Buffer.from('89504e470d0a1a0a0001', 'hex')
    writeFileSync(copy.folder.picture, png)
    expect(copy.takePicture()).toEqual(png)
    expect(existsSync(copy.folder.picture)).toBe(false)
    expect(copy.takePicture()).toBeNull()
    writeFileSync(copy.folder.picture, 'no picture')
    expect(copy.takePicture()).toBeNull()
    // A folder is none either.
    removeTestTree(copy.folder.picture)
    mkdirSync(copy.folder.picture)
    expect(copy.takePicture()).toBeNull()
  })

  it('that breaks off says its last lines without the paths of this computer', async () => {
    const { copy, told } = await start('breaks')
    await until(() => expect(told.gone).toHaveLength(1))
    const [{ closed, stderr }] = told.gone as [{ closed: boolean; stderr: string }]
    expect(closed).toBe(false)
    expect(stderr.split('\n')).toEqual(['a first line', expect.stringMatching(/^no window at .+ and ~[\\/]data$/u)])
    expect(stderr).not.toContain(copy.folder.root)
    expect(stderr).not.toContain(homedir())
  })

  it('that could not be started leaves no folder', async () => {
    const failing = CheckCopy.start({ projectDataDir: dataDir, data: data(), ...events() }, () => ASK, system('shows', { git: () => Promise.reject(new Error('git init failed')) }))
    await expect(failing).rejects.toThrow('git init failed')
    expect(existsSync(join(dataDir, 'check-copy'))).toBe(true)
    expect(readdirSync(join(dataDir, 'check-copy'))).toEqual([])
    expect(children).toEqual([])
  })

  it('goes at once when this worfy quits', async () => {
    const { copy, told } = await start('stays')
    await until(() => expect(told.said).toHaveLength(1))
    copy.endNow()
    await until(() => expect(alive(children[0]!)).toBe(false))
    expect(told.gone).toEqual([])
  })
})

describe('what an earlier worfy left', { timeout: ms(60_000) }, () => {
  /** A copy nobody holds any more: its process runs, and the object that started it is forgotten. */
  async function orphan(): Promise<{ root: string; child: ChildProcess }> {
    const { copy, told } = await start('stays')
    await until(() => expect(told.said).toHaveLength(1))
    return { root: copy.folder.root, child: children.at(-1)! }
  }

  it('is ended, and its folder removed', async () => {
    const { root, child } = await orphan()
    await sweepCheckCopies([dataDir, join(scratch, 'no-copies')], system('stays'))
    await until(() => expect(alive(child)).toBe(false))
    expect(existsSync(root)).toBe(false)
  })

  it('is a folder alone when its pid belongs to another program by now: that program is not touched', async () => {
    const root = join(dataDir, 'check-copy', 'aaaaaaaaaaaa')
    mkdirSync(join(root, 'data'), { recursive: true })
    // The pid the copy had, which another program has now.
    const other = spawn(scriptNode(), ['-e', 'setInterval(() => undefined, 1000)'])
    children.push(other)
    writeFileSync(join(root, 'ask.json'), JSON.stringify({ version: 1, parent: other.pid, ask: null }))
    const kill = vi.fn()
    await sweepCheckCopies([dataDir], system('stays', { kill }))
    expect(kill).not.toHaveBeenCalled()
    expect(alive(other)).toBe(true)
    expect(existsSync(root)).toBe(false)
  })

  it('stays when the processes could not be listed, or a process does not go', async () => {
    const { root } = await orphan()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await sweepCheckCopies([dataDir], system('stays', { processes: () => Promise.reject(new Error('no ps')) }))
    expect(existsSync(root)).toBe(true)
    expect(warn).toHaveBeenCalledOnce()
    await sweepCheckCopies([dataDir], system('stays', { kill: () => undefined, alive: () => true }))
    expect(existsSync(root)).toBe(true)
    warn.mockRestore()
  })
})

describe('the command line of a left copy', () => {
  const mac = '/Users/user/Applications/worfy-stable.app/Contents/MacOS/worfy'
  const windows = 'C:\\Users\\user\\AppData\\Local\\Programs\\worfy\\worfy.exe'

  it.each([
    ['the program with the mark', `  812 ${mac} ${copyArgument('k1')}`, mac, [812]],
    ['a dev run, the app before the mark', `812 ${mac} /Users/user/worfy ${copyArgument('k1')}`, mac, [812]],
    ['the same program without the mark: the real worfy', `812 ${mac}`, mac, []],
    ['the mark of another folder', `812 ${mac} ${copyArgument('k12')}`, mac, []],
    ['another program with the mark', `812 /usr/bin/vim ${copyArgument('k1')}`, mac, []],
    ['a program whose path begins the same', `812 ${mac}-other ${copyArgument('k1')}`, mac, []],
    ['a search for the mark', `812 grep ${mac} ${copyArgument('k1')}`, mac, []],
    ['Windows, in quotes', `4120 "${windows}" ${copyArgument('k1')}`, windows, [4120]],
    ['Windows, another letter case', `4120 "${windows.toUpperCase()}" ${copyArgument('k1')}`, windows, [4120]],
    ['Windows, another program that has the pid', '4120 C:\\Windows\\System32\\svchost.exe -k netsvcs', windows, []],
    ['Windows, a process with no command line', '4 ', windows, []],
  ])('%s', (_what, line, execPath, pids) => {
    expect(leftCopies(`1 /sbin/launchd\r\n${line}\r\n`, execPath, ['k1'])).toEqual(pids)
  })

  it('is read by ps, and on Windows by its own PowerShell', async () => {
    const run = vi.fn(() => Promise.resolve('1 x'))
    await processLines('darwin', undefined, run)
    expect(run).toHaveBeenLastCalledWith('ps', ['-axwwo', 'pid=,command='])
    await processLines('win32', 'D:\\Windows', run)
    expect(run).toHaveBeenLastCalledWith('D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PROCESS_LINES_SCRIPT])
  })

  it('on Windows ends the whole tree by the pid of the copy', async () => {
    const root = join(dataDir, 'check-copy', 'k1')
    mkdirSync(root, { recursive: true })
    const killed: (number | undefined)[] = []
    await sweepCheckCopies([dataDir], system('stays', { platform: 'win32', execPath: windows, processes: () => Promise.resolve(`88 "${windows}"\r\n4120 "${windows}" ${copyArgument('k1')}\r\n`), kill: ({ pid }) => killed.push(pid), alive: () => false }))
    expect(killed).toEqual([4120])
    expect(existsSync(root)).toBe(false)
  })
})

describe('the last lines of a copy that did not start', () => {
  it('are twenty, with no home folder in any form of its path', () => {
    const text = `${Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n')}\nC:\\Users\\user\\a C:/Users/USER/b file:///C:/Users/user/c\n\n`
    const lines = lastLines(text, ['C:\\Users\\user']).split('\n')
    expect(lines).toHaveLength(20)
    expect(lines.at(-1)).toBe('~\\a ~/b file:///~/c')
    expect(lines[0]).toBe('line 12')
  })

  it('fit the reason of a broken check', () => {
    expect(lastLines('x'.repeat(5000), []).length).toBeLessThanOrEqual(1000)
  })
})
