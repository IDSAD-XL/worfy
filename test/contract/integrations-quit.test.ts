// The quit of worfy ends the stdio servers of the Integrations (worfy-polish ticket 440): the wait before Electron lets
// the app go (endIntegrationsOnQuit, src/main/ipc/integrations.ts) and the end of real processes behind it
// (IntegrationProxy.end, src/main/integrations/end-servers.ts). The servers are the stdio stub, run by node; one
// marked stubborn goes on after its stdin closed and after SIGTERM, and one with a child starts a process of its own.
// Whatever a test started is ended by its own pid in afterEach.
import { spawn, type ChildProcess } from 'node:child_process'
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

const STDIO_STUB = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'integrations', 'stdio-service-stub.mjs')

let root: string
let log: string
let store: IntegrationStore
let proxy: IntegrationProxy

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-quit-')))
  log = join(root, 'spawned.log')
  store = new IntegrationStore(join(root, 'integrations'))
  proxy = new IntegrationProxy({ store, baseEnv: () => Promise.resolve({ PATH: process.env.PATH ?? '' }) })
})

afterEach(async () => {
  try {
    await proxy.close()
  } finally {
    for (const pid of started()) if (alive(pid)) process.kill(pid, 'SIGKILL')
  }
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** The pids of the servers and of their children, by the stub's log. */
function started(): number[] {
  const lines = existsSync(log) ? readFileSync(log, 'utf8').split('\n') : []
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
    try {
      await proxy.end()
      expect(kill.mock.calls.filter(([, signal]) => signal !== 0)).toEqual([])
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

  it('without an answer of `ps` the server itself is killed all the same', async () => {
    const server = idle()
    await endServers([server], () => undefined, GRACE_MS, lists())
    expect(ended(server)).toBe(true)
  }, ms(20_000))
})
