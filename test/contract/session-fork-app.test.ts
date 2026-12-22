// What the app's Node Sessions fork with (src/main/agent/app-node-sessions.ts, worfy-polish ticket 180): the copy of the
// Vendor's own driver, and the source as it runs in the app's registry and the app's Masking store, so a fork takes the permission mode of now and
// the MCP servers turned off there. The class itself is caught at its construction; test/contract/session-fork.test.ts
// has what it does with them.
import { describe, expect, it, vi } from 'vitest'
import { sharedNodeSessions } from '../../src/main/agent/app-node-sessions'
import type { NodeSessionsDeps } from '../../src/main/agent/node-sessions'
import { appMaskingStore } from '../../src/main/masking/store'
import { vendorDriver } from '../../src/main/vendors/registry'

const app = vi.hoisted(() => ({ deps: [] as unknown[], live: { unattended: false } }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))
vi.mock('../../src/main/agent/node-sessions', async (original) => ({
  ...(await original<object>()),
  NodeSessions: class {
    constructor(deps: unknown) {
      app.deps.push(deps)
    }
  },
}))
vi.mock('../../src/main/agent/app-registry', async (original) => ({
  ...(await original<object>()),
  sharedRegistry: () => ({ find: (sessionId: string) => (sessionId === 'runs' ? app.live : undefined), list: () => [], start: () => undefined }),
}))

describe("the app's Node Sessions", () => {
  it("fork with the Vendor's own copy and the Session the app's registry runs", () => {
    sharedNodeSessions()
    const { fork } = app.deps[0] as NodeSessionsDeps
    expect(fork?.copier('claude')).toBe(vendorDriver('claude').history.fork)
    expect(fork?.copier('claude')).toBeTypeOf('function')
    expect(fork?.copier('codex')).toBeUndefined()
    expect(fork?.live('runs')).toBe(app.live)
    expect(fork?.live('ended')).toBeUndefined()
    // The one store the Sessions themselves mask with: another would drop what they wrote.
    expect(fork?.tables).toBe(appMaskingStore())
  })

  it("keep and drop a Node's picks in one store", () => {
    const { settings } = app.deps[0] as NodeSessionsDeps
    for (const name of ['read', 'write', 'remove'] as const) expect(settings[name]).toBeTypeOf('function')
  })
})
