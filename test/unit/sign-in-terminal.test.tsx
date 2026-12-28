// The Terminal Node of a Vendor account's sign-in (src/renderer/settings/sign-in-terminal.ts, worfy-accounts ticket
// 04; review of PR #2814, round 1): it is made hidden, its shell is opened by main with the account's folder, and it is
// shown. When that shell ends, the Node is removed: a shell started again in it would have neither the account's
// folder nor anything saying whose sign-in it was. Over a fake preload; the Layout, the Projects and the Canvas are
// stand-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const ops = vi.hoisted(() => [] as { projectId: string; op: Record<string, unknown> }[])
vi.mock('../../src/renderer/canvas/useLayout', () => ({
  applyLayoutOp: (projectId: string, op: Record<string, unknown>) => {
    ops.push({ projectId, op })
    return Promise.resolve(undefined)
  },
}))
vi.mock('../../src/renderer/find/canvas-requests', () => ({ focusCanvasNode: () => undefined }))
vi.mock('../../src/renderer/session/navigation', () => ({ setView: () => undefined }))
vi.mock('../../src/renderer/projects/useProjects', () => ({
  projectsNow: () => ({ activeId: 'p1', projects: [{ id: 'p1' }] }),
  activeProject: (state: { activeId: string; projects: { id: string }[] }) => state.projects.find((project) => project.id === state.activeId),
}))

type Listener = (payload: unknown) => void

interface FakeMain {
  calls: { channel: string; input: unknown }[]
  listeners: Map<number, { channel: string; listener: Listener }>
  /** What `vendors.openSignInTerminal` answers. */
  open: { ok: true; value: unknown } | { ok: false; error: string }
}

function preload(): FakeMain {
  const main: FakeMain = {
    calls: [],
    listeners: new Map(),
    open: { ok: true, value: { pid: 4242, shell: 'zsh', replay: '', end: 0, sizes: [], started: true, exited: null } },
  }
  let next = 1
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      main.calls.push({ channel, input })
      if (channel === 'viewport.get') return Promise.resolve({ ok: true, value: null } as never)
      if (channel === 'vendors.openSignInTerminal') return Promise.resolve(main.open as never)
      return Promise.resolve({ ok: false, error: `no ${channel} here` } as never)
    },
    on: (channel, listener) => {
      const id = next++
      main.listeners.set(id, { channel, listener })
      return id
    },
    off: (id) => void main.listeners.delete(id),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return main
}

/** Sends `terminal.exit` of `nodeId` to every listener of it. */
function exit(main: FakeMain, nodeId: string): void {
  for (const { channel, listener } of [...main.listeners.values()]) if (channel === 'terminal.exit') listener({ projectId: 'p1', nodeId, exitCode: 0, signal: null })
}

const nodeOf = (main: FakeMain): string => (main.calls.find((call) => call.channel === 'vendors.openSignInTerminal')?.input as { nodeId: string }).nodeId

beforeEach(() => {
  vi.resetModules()
  ops.splice(0)
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the Terminal Node of a sign-in', () => {
  it('is made hidden, opened by main for the account, then shown', async () => {
    const main = preload()
    const { openAccountSignInTerminal } = await import('../../src/renderer/settings/sign-in-terminal')
    expect(await openAccountSignInTerminal('a1b2c3d4e5f60708')).toBeUndefined()
    const nodeId = nodeOf(main)
    expect(main.calls.find((call) => call.channel === 'vendors.openSignInTerminal')?.input).toEqual({ accountId: 'a1b2c3d4e5f60708', projectId: 'p1', nodeId, cols: 80, rows: 24 })
    expect(ops.map(({ op }) => op.op)).toEqual(['create', 'hide'])
    expect(ops[0]?.op).toMatchObject({ node: { id: nodeId, kind: 'terminal', hidden: true } })
  })

  it('is removed when its shell ends; the end of another Terminal changes nothing', async () => {
    const main = preload()
    const { openAccountSignInTerminal } = await import('../../src/renderer/settings/sign-in-terminal')
    await openAccountSignInTerminal('a1b2c3d4e5f60708')
    const nodeId = nodeOf(main)
    exit(main, 'terminal-other')
    expect(ops.map(({ op }) => op.op)).toEqual(['create', 'hide'])
    exit(main, nodeId)
    await vi.waitFor(() => expect(ops.at(-1)).toEqual({ projectId: 'p1', op: { op: 'remove', id: nodeId } }))
    // Once: it no longer listens.
    expect([...main.listeners.values()].filter(({ channel }) => channel === 'terminal.exit')).toEqual([])
  })

  it('pressed twice, it opens one Terminal; pressed again later, another', async () => {
    const main = preload()
    const { openAccountSignInTerminal } = await import('../../src/renderer/settings/sign-in-terminal')
    const opened = () => main.calls.filter((call) => call.channel === 'vendors.openSignInTerminal').length
    expect(await Promise.all([openAccountSignInTerminal('a1b2c3d4e5f60708'), openAccountSignInTerminal('a1b2c3d4e5f60708')])).toEqual([undefined, undefined])
    expect(opened()).toBe(1)
    expect(ops.filter(({ op }) => op.op === 'create')).toHaveLength(1)
    await Promise.all([openAccountSignInTerminal('a1b2c3d4e5f60708'), openAccountSignInTerminal('0011223344556677')])
    expect(opened()).toBe(3)
  })

  it('a shell main could not open: the Node is removed at once, and nothing is left listening', async () => {
    const main = preload()
    main.open = { ok: false, error: 'vendors.openSignInTerminal failed: no Vendor account abcd1234 on this Machine' }
    const { openAccountSignInTerminal } = await import('../../src/renderer/settings/sign-in-terminal')
    expect(await openAccountSignInTerminal('abcd1234')).toBe('no Vendor account abcd1234 on this Machine')
    expect(ops.map(({ op }) => op.op)).toEqual(['create', 'remove'])
    expect([...main.listeners.values()].filter(({ channel }) => channel === 'terminal.exit')).toEqual([])
  })

  // worfy-polish ticket 320: the accounts are this Machine's, the Canvas of such a window is the Linked machine's. Two
  // Machines with a repository at the same path give it the same Project id, so main here would not refuse the call.
  it('in a window on a Linked machine nothing is made or opened, and the answer says what to do', async () => {
    window.history.replaceState(null, '', '/?machine=22222222-2222-4222-8222-222222222222&project=p1')
    const main = preload()
    const { openAccountSignInTerminal } = await import('../../src/renderer/settings/sign-in-terminal')
    expect(await openAccountSignInTerminal('a1b2c3d4e5f60708')).toBe(
      "Open a Project of this Machine first: this sign-in is this Machine's, and its Terminal opens on that Project's Canvas.",
    )
    expect(ops).toEqual([])
    expect(main.calls).toEqual([])
    expect(main.listeners.size).toBe(0)
  })
})
