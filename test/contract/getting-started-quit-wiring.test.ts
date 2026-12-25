// The bin/project-connect of the Demo project ends when worfy quits (worfy-polish ticket 454): the
// creator and the remover of src/main/ipc/getting-started.ts hand it the signal that the app's
// `will-quit` aborts, as "Add project" does. What the runner does with the signal is
// test/contract/projects-connect.test.ts. The creator and the remover are recorded, never run: nothing
// here creates a demo, starts a script or touches the home folder.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { DemoDeps } from '../../src/main/getting-started/demo'
import type { RemoveDeps } from '../../src/main/getting-started/remove'
import type { ConnectScript, ConnectScriptSource } from '../../src/main/projects/connect'
import { APP_URL } from '../app-url'
import { removeTestTree } from '../remove'

const seen = vi.hoisted(() => ({
  quit: [] as (() => void)[],
  creator: null as (() => unknown) | null,
  remover: null as (() => unknown) | null,
  sources: new Map<unknown, unknown>(),
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/nowhere',
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') seen.quit.push(listener)
    },
  },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
}))

vi.mock('../../src/main/getting-started/demo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/getting-started/demo')>()),
  DemoCreator: class {
    constructor(deps: (confirm: unknown) => unknown) {
      seen.creator = () => deps(() => Promise.resolve(false))
    }

    create = () => Promise.resolve({ ok: false, reason: 'recorded' })
  },
}))

vi.mock('../../src/main/getting-started/remove', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/getting-started/remove')>()),
  DemoRemover: class {
    constructor(deps: (confirm: unknown) => unknown) {
      seen.remover = () => deps(() => Promise.resolve(false))
    }

    remove = () => Promise.resolve({ removed: false, reason: 'recorded' })
  },
}))

vi.mock('../../src/main/projects/connect', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/projects/connect')>()),
  connectScriptRunner: (source: ConnectScriptSource): ConnectScript => {
    const script: ConnectScript = () => Promise.reject(new Error('no script in this test'))
    seen.sources.set(script, source)
    return script
  },
}))

const scratch = mkdtempSync(join(tmpdir(), 'worfy-gs-quit-'))

afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

describe('project-connect of the demo ends when worfy quits', () => {
  it('the creation and the removal hand it a signal that will-quit aborts', async () => {
    // A quit happens once per start of worfy: a repeat of the test is another start.
    vi.resetModules()
    seen.quit.length = 0
    vi.stubEnv('WORFY_DATA_DIR', join(scratch, 'data'))
    vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude'))
    const { default: handlers } = await import('../../src/main/ipc/getting-started')
    const { registerIpc } = await import('../../src/main/ipc/index')
    const registered = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    await registerIpc(
      { handle: (name, listener) => registered.set(name, listener) },
      { modules: { './getting-started.ts': () => Promise.resolve(handlers) }, isTrustedSender: (url) => url === APP_URL },
    )
    const event = { senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent
    for (const [name, listener] of registered) if (/createDemo|removeDemo/u.test(name)) await listener(event, undefined)

    const signalOf = (deps: unknown): AbortSignal | undefined => (seen.sources.get((deps as Pick<DemoDeps & RemoveDeps, 'connect'>).connect) as ConnectScriptSource).signal?.()
    const signals = [signalOf(seen.creator?.()), signalOf(seen.remover?.())]
    expect(signals.map((signal) => signal?.aborted)).toEqual([false, false])

    for (const listener of seen.quit) listener()
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true])
  })
})
