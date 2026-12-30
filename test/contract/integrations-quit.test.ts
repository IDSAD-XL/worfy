// The end of the stdio servers of the Integrations. When worfy quits (worfy-polish ticket 440): the wait before Electron
// lets the app go (endIntegrationsOnQuit, src/main/ipc/integrations.ts) and the end of real processes behind it
// (IntegrationProxy.end, src/main/integrations/end-servers.ts). While worfy runs (ticket 470): a removed Integration, a
// connection a new one replaced, and a server that failed `initialize`. The servers are the stdio stub, run by node; one
// marked stubborn goes on after its stdin closed and after SIGTERM, and one with a child starts a process of its own.
// Whatever a test started is ended by its own pid in afterEach.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endServers, type Listed } from '../../src/main/integrations/end-servers'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { endIntegrationsOnQuit } from '../../src/main/ipc/integrations'
import { scriptNode } from '../script-node'
import { startServiceStub } from '../fixtures/integrations/service-stub'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: () => undefined } }))
// The real one, counted: an end of servers asks `ps` before it closes and before it kills (end-servers.ts).
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  return { ...real, execFile: vi.fn(real.execFile) }
})

const STDIO_STUB = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'integrations', 'stdio-service-stub.mjs')

let root: string
let log: string
/** The log of a second Integration's server. */
let otherLog: string
let store: IntegrationStore
let proxy: IntegrationProxy

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-quit-')))
  log = join(root, 'spawned.log')
  otherLog = join(root, 'other.log')
  store = new IntegrationStore(join(root, 'integrations'))
  proxy = new IntegrationProxy({ store, baseEnv: () => Promise.resolve({ PATH: process.env.PATH ?? '' }) })
})

afterEach(async () => {
  try {
    await proxy.close()
  } finally {
    for (const pid of [...started(), ...started(otherLog)]) if (alive(pid)) process.kill(pid, 'SIGKILL')
  }
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** The pids of the servers and of their children, by the stub's log `file`. */
function started(file = log): number[] {
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
  return lines.flatMap((line) => /^(?:child )?(\d+)$/u.exec(line)?.[1] ?? []).map(Number)
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** A stdio Integration of the stub with the switches `env`. */
function addServer(label: string, env: Record<string, string> = {}): string {
  return store.add({ service: 'custom', label, auth: 'none', transport: { kind: 'stdio', command: scriptNode(), args: [STDIO_STUB], env: { STUB_SPAWN_LOG: log, ...env }, secretEnv: [] } }).id
}

/** Electron's quit as far as `will-quit` goes: the app is gone once no listener holds it. */
function quitModel() {
  const listeners: ((event: { preventDefault(): void }) => void)[] = []
  const model = {
    held: 0,
    gone: false,
    on: (_event: 'will-quit', listener: (event: { preventDefault(): void }) => void) => void listeners.push(listener),
    quit: () => {
      if (model.gone) return
      let prevented = false
      for (const listener of listeners) listener({ preventDefault: () => void (prevented = true) })
      if (prevented) model.held++
      else model.gone = true
    },
  }
  return model
}

describe('worfy quits', () => {
  it('a server that goes on after its stdin closed, and the process it started, are gone before the app is', async () => {
    await proxy.serviceToolsOf(addServer('Stubborn', { STUB_STUBBORN: '1', STUB_CHILD: '1' }))
    const pids = started()
    expect(pids).toHaveLength(2)
    expect(pids.filter(alive)).toHaveLength(2)
    const app = quitModel()
    endIntegrationsOnQuit(app, () => proxy.end())
    app.quit()
    expect(app).toMatchObject({ gone: false, held: 1 })
    // Another part that waited in will-quit quits again meanwhile: the quit is still held.
    app.quit()
    expect(app).toMatchObject({ gone: false, held: 2 })
    await vi.waitFor(() => expect(app.gone).toBe(true), { timeout: ms(10_000) })
    expect(pids.filter(alive)).toEqual([])
  }, ms(20_000))

  it('a server that ends when its stdin closes ends by itself, well before the kill', async () => {
    await proxy.serviceToolsOf(addServer('Tidy'))
    const kill = vi.spyOn(process, 'kill')
    vi.mocked(execFile).mockClear()
    try {
      await proxy.end()
      expect(kill.mock.calls.filter(([, signal]) => signal !== 0)).toEqual([])
      // The quit alone ends it: its connection, closed for the quit, does not end it once more.
      expect(vi.mocked(execFile)).toHaveBeenCalledTimes(process.platform === 'win32' ? 0 : 1)
    } finally {
      kill.mockRestore()
    }
    expect(started().filter(alive)).toEqual([])
  }, ms(20_000))

  it('a server whose connection still opens is ended too', async () => {
    const opening = proxy.serviceToolsOf(addServer('Slow start', { STUB_STUBBORN: '1', STUB_INIT_DELAY_MS: String(ms(30_000)) })).catch(() => undefined)
    await vi.waitFor(() => expect(started()).toHaveLength(1), { timeout: ms(5_000) })
    await proxy.end()
    expect(started().filter(alive)).toEqual([])
    await opening
  }, ms(20_000))

  it('no server starts once the quit began', async () => {
    const id = addServer('Late')
    expect(proxy.end()).toBeUndefined()
    await expect(proxy.serviceToolsOf(id)).rejects.toThrow(/worfy quits/u)
    expect(started()).toEqual([])
  }, ms(20_000))

  // On Windows a child of a server that ended by itself is not looked for (end-servers.ts).
  it.skipIf(process.platform === 'win32')('a process the server left when it ended by itself is ended; a process of nobody`s is not touched', async () => {
    const other = store.add({ service: 'custom', label: 'Other', auth: 'none', transport: { kind: 'stdio', command: scriptNode(), args: [STDIO_STUB], env: { STUB_SPAWN_LOG: join(root, 'other.log'), STUB_STUBBORN: '1' }, secretEnv: [] } }).id
    const bystander = new IntegrationProxy({ store, baseEnv: () => Promise.resolve({ PATH: process.env.PATH ?? '' }) })
    await bystander.serviceToolsOf(other)
    const otherPid = Number(readFileSync(join(root, 'other.log'), 'utf8').trim())
    try {
      await proxy.serviceToolsOf(addServer('Leaves a child', { STUB_CHILD: '1' }))
      expect(started().filter(alive)).toHaveLength(2)
      await proxy.end()
      expect(started().filter(alive)).toEqual([])
      expect(alive(otherPid)).toBe(true)
    } finally {
      process.kill(otherPid, 'SIGKILL')
      await bystander.close()
    }
  }, ms(20_000))

  it('with no stdio server the quit is not held; the connections of the http ones close', async () => {
    const stub = await startServiceStub({ bearer: { 'tok-alpha-5f1c9e2a': 'alpha' } })
    try {
      const { id } = store.add({ service: 'custom', label: 'Remote', auth: 'bearer', transport: { kind: 'http', url: stub.url } })
      store.setSecret(id, 'access', 'tok-alpha-5f1c9e2a')
      await proxy.serviceToolsOf(id)
      const app = quitModel()
      endIntegrationsOnQuit(app, () => proxy.end())
      app.quit()
      expect(app).toMatchObject({ gone: true, held: 0 })
    } finally {
      await stub.close()
    }
  }, ms(20_000))

  it('an end that fails does not hold the quit for ever', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const app = quitModel()
    endIntegrationsOnQuit(app, () => Promise.reject(new Error('refused')))
    app.quit()
    expect(app.gone).toBe(false)
    await vi.waitFor(() => expect(app.gone).toBe(true), { timeout: ms(5_000) })
    warn.mockRestore()
  })
})

describe('worfy goes on (worfy-polish ticket 470)', () => {
  const STUBBORN = { STUB_STUBBORN: '1', STUB_CHILD: '1' }
  const goneSoon = (pids: () => number[]) => vi.waitFor(() => expect(pids().filter(alive)).toEqual([]), { timeout: ms(10_000) })

  /** A tool of Integration `id` as one Session calls it; answers the text of the answer. */
  async function toolOf(id: string, name: string): Promise<(args?: Record<string, unknown>) => Promise<string>> {
    const tools = (await proxy.sessionServer({ id, name: 'stub', tools: 'all' }).listTools?.()) ?? []
    const tool = tools.find((each) => each.name === name)
    if (tool === undefined) throw new Error(`the stub lists no ${name}`)
    return async (args = {}) => (await tool.call(args)).content.map((block) => (block.type === 'text' ? block.text : '')).join('')
  }

  it('Remove ends the server that goes on after its stdin closed with the process it started; another Integration`s go on', async () => {
    const id = addServer('Removed', STUBBORN)
    const other = await toolOf(addServer('Kept', { ...STUBBORN, STUB_SPAWN_LOG: otherLog }), 'whoami')
    await proxy.serviceToolsOf(id)
    expect(started().filter(alive)).toHaveLength(2)
    store.remove(id)
    await proxy.close(id)
    await goneSoon(started)
    const kept = started(otherLog)
    expect(kept.filter(alive)).toHaveLength(2)
    expect(await other()).toContain(`pid=${kept[0]}`)
  }, ms(30_000))

  it('Remove ends a server whose connection still opens at once; the call that waited names the Integration', async () => {
    const id = addServer('Slow start', { ...STUBBORN, STUB_INIT_DELAY_MS: String(ms(30_000)) })
    const opening = proxy.serviceToolsOf(id).then(() => 'opened', (error: unknown) => String(error))
    await vi.waitFor(() => expect(started()).toHaveLength(2), { timeout: ms(5_000) })
    store.remove(id)
    proxy.clearStatus(id)
    const closed = proxy.close(id)
    // Long before the MCP SDK gives `initialize` up, after a minute.
    await goneSoon(started)
    await closed
    expect(await opening).toContain('is no longer on this Machine')
    // No status, so no row of the Health check, comes back for an Integration that is gone.
    expect(proxy.status(id)).toBeNull()
  }, ms(30_000))

  it('Sign out during an `initialize` waits for it: the Integration stays, and its server ends only then', async () => {
    const id = addServer('Signed out', { STUB_INIT_DELAY_MS: String(ms(1_000)) })
    const opening = proxy.serviceToolsOf(id).catch(() => undefined)
    await vi.waitFor(() => expect(started()).toHaveLength(1), { timeout: ms(5_000) })
    // What Sign out does to the connection; the Machine still has the Integration.
    await proxy.close(id)
    // Its stdin closed any earlier, the server would have ended before it answered.
    expect(readFileSync(log, 'utf8')).toContain('initialized ')
    await goneSoon(started)
    await opening
  }, ms(30_000))

  it('no server starts for an Integration removed while its start was prepared', async () => {
    let ready = (): void => undefined
    const env = new Promise<Record<string, string>>((resolve) => (ready = () => resolve({ PATH: process.env.PATH ?? '' })))
    const asked = vi.fn(() => env)
    proxy = new IntegrationProxy({ store, baseEnv: asked })
    const id = addServer('Prepared', STUBBORN)
    const opening = proxy.serviceToolsOf(id).then(() => 'opened', (error: unknown) => String(error))
    await vi.waitFor(() => expect(asked).toHaveBeenCalled(), { timeout: ms(5_000) })
    store.remove(id)
    const closed = proxy.close(id)
    ready()
    expect(await opening).toContain('is no longer on this Machine')
    await closed
    expect(started()).toEqual([])
  }, ms(20_000))

  it('a connection a failed call replaced ends after the last call on it, with the process its server started', async () => {
    const id = addServer('Local tool', STUBBORN)
    const slow = await toolOf(id, 'slow')
    const whoami = await toolOf(id, 'whoami')
    const old = started()
    const running = slow({ ms: ms(1_500) })
    await vi.waitFor(() => expect(readFileSync(log, 'utf8')).toContain('slow '), { timeout: ms(5_000) })
    expect(await whoami({ fail: true })).toContain('the service is away')
    const next = Number(/pid=(\d+)/u.exec(await whoami())?.[1])
    expect(old).not.toContain(next)
    // The other Session's call has its answer from the old server, which is ended only then.
    expect(await running).toBe(`slow done pid=${old[0]}`)
    await goneSoon(() => old)
    expect(started().filter(alive)).toHaveLength(2)
    expect(alive(next)).toBe(true)
  }, ms(30_000))

  it('a connection that failed with no other call on it ends at once, with the process its server started', async () => {
    const whoami = await toolOf(addServer('Local tool', STUBBORN), 'whoami')
    expect(started().filter(alive)).toHaveLength(2)
    expect(await whoami({ fail: true })).toContain('the service is away')
    await goneSoon(started)
  }, ms(30_000))

  // The MCP SDK gives that end the code -32000, which is a service's own code too (worfy-polish ticket 596).
  it('a server that ended in the middle of a call gave no answer: the call may have run', async () => {
    const id = addServer('Local tool', {})
    await proxy.serviceToolsOf(id)
    const running = proxy.request(id, 'slow', { ms: ms(20_000) }, ms(20_000))
    await vi.waitFor(() => expect(readFileSync(log, 'utf8')).toContain('slow '), { timeout: ms(5_000) })
    process.kill(started()[0]!)
    expect(await running).toMatchObject({ ok: false, failure: { kind: 'connection', unanswered: true } })
  }, ms(30_000))

  it('a server that failed initialize is ended with the process it started', async () => {
    vi.mocked(execFile).mockClear()
    await expect(proxy.serviceToolsOf(addServer('Refuses', { ...STUBBORN, STUB_REFUSE_INIT: '1' }))).rejects.toThrow(/not today/u)
    // Who asked hears of it at once, while the server is still being ended.
    expect(started().filter(alive)).toHaveLength(2)
    await goneSoon(started)
    // The MCP SDK and the proxy both close the connection; the server is ended once, with one `ps` before its stdin closes
    // and one before the kill.
    expect(vi.mocked(execFile)).toHaveBeenCalledTimes(process.platform === 'win32' ? 0 : 2)
  }, ms(30_000))

  it('a quit during a Remove waits for the removed server too and kills no process twice', async () => {
    const id = addServer('Removed', STUBBORN)
    await proxy.serviceToolsOf(id)
    await proxy.serviceToolsOf(addServer('Kept', { ...STUBBORN, STUB_SPAWN_LOG: otherLog }))
    const pids = [...started(), ...started(otherLog)]
    expect(pids.filter(alive)).toHaveLength(4)
    const kill = vi.spyOn(process, 'kill')
    try {
      store.remove(id)
      const removed = proxy.close(id)
      await proxy.end()
      expect(pids.filter(alive)).toEqual([])
      const killed = kill.mock.calls.filter(([, signal]) => signal !== 0).map(([pid]) => pid)
      expect(killed).toHaveLength(new Set(killed).size)
      await removed
    } finally {
      kill.mockRestore()
    }
  }, ms(30_000))

  it('a quit while only a removed server ends waits for it', async () => {
    const id = addServer('Removed', STUBBORN)
    await proxy.serviceToolsOf(id)
    store.remove(id)
    const removed = proxy.close(id)
    const end = proxy.end()
    expect(end).toBeDefined()
    await end
    expect(started().filter(alive)).toEqual([])
    await removed
  }, ms(30_000))
})

// What `ps` answers is the test's here: the processes are real, who is under whom and when it started is said.
describe('which processes are killed once the grace is over', () => {
  const GRACE_MS = 200
  const spawned: ChildProcess[] = []

  /** A real process that ends by itself after a minute. */
  function idle(): ChildProcess & { pid: number } {
    const child = spawn(scriptNode(), ['-e', 'setTimeout(() => undefined, 60_000)'], { stdio: 'ignore', windowsHide: true })
    spawned.push(child)
    if (child.pid === undefined) throw new Error('node did not start')
    return child as ChildProcess & { pid: number }
  }
  const ended = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null
  /** Answers the lists one after another, one per look. */
  const lists = (...answers: Listed[][]) => () => Promise.resolve(answers.shift() ?? [])
  const listed = (pid: number, ppid: number, started = 'Fri Dec 25 07:00:00 2026'): Listed => ({ pid, ppid, started })

  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined))
  afterEach(() => {
    vi.restoreAllMocks()
    for (const child of spawned.splice(0)) if (!ended(child)) child.kill('SIGKILL')
  })

  it.skipIf(process.platform === 'win32')('a pid that another process took meanwhile, told by its start time, is passed over', async () => {
    const server = idle()
    const other = idle()
    const before = [listed(server.pid, process.pid), listed(other.pid, server.pid)]
    const after = [listed(server.pid, process.pid), listed(other.pid, 1, 'Fri Dec 25 07:00:02 2026')]
    await endServers([server], () => undefined, GRACE_MS, lists(before, after))
    expect(ended(server)).toBe(true)
    expect(ended(other)).toBe(false)
  }, ms(20_000))

  it.skipIf(process.platform === 'win32')('a process the server started after the first look is killed too', async () => {
    const server = idle()
    const late = idle()
    await endServers([server], () => undefined, GRACE_MS, lists([listed(server.pid, process.pid)], [listed(server.pid, process.pid), listed(late.pid, server.pid)]))
    await vi.waitFor(() => expect(ended(late)).toBe(true), { timeout: ms(5_000) })
    expect(ended(server)).toBe(true)
  }, ms(20_000))

  it('a server that ended before: whoever has its pid now, and what runs under that, is not touched', async () => {
    const server = idle()
    const other = idle()
    server.kill('SIGKILL')
    await vi.waitFor(() => expect(ended(server)).toBe(true), { timeout: ms(5_000) })
    const now = [listed(server.pid, 1), listed(other.pid, server.pid)]
    await endServers([server], () => undefined, GRACE_MS, lists(now, now))
    expect(ended(other)).toBe(false)
  }, ms(20_000))

  it('without an answer of `ps` the server itself is killed all the same', async () => {
    const server = idle()
    await endServers([server], () => undefined, GRACE_MS, lists())
    expect(ended(server)).toBe(true)
  }, ms(20_000))
})
