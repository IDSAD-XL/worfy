// main's views of the Session Nodes in the renderer (src/renderer/session/node-sessions.ts), as the components that
// follow them see them (worfy-polish ticket 214). main sends `sessions.changed` on every event of a Node's Session —
// every text delta of a streaming answer — with the next version, mostly with nothing else changed. A view equal to
// the one held but for its version keeps the same object: no Ticket card, Session Node or sidebar draws again for it.
// A newer view that changed is taken, and an older one is still dropped, whatever it carries.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'

vi.mock('../../src/renderer/ipc', () => ({
  invoke: () => Promise.resolve({ ok: true, value: { views: [] } }),
  subscribe: () => () => undefined,
  windowMachine: () => null,
}))

const { acceptSessionNodeView, sessionNodeViewOf, useSessionNodeView, useSessionNodeViewOf, useSessionNodeViews } = await import('../../src/renderer/session/node-sessions')

afterEach(cleanup)

let nodes = 0
/** A busy view of a new Node, so each test starts from its own Node of the module's one store. */
function firstView(): SessionNodeView {
  nodes += 1
  return {
    projectId: 'p1',
    nodeId: `node-${nodes}`,
    vendor: 'claude',
    sessionId: `s-${nodes}`,
    sdkSessionId: null,
    state: 'busy',
    error: null,
    cwd: '/work/p1',
    model: 'claude-haiku-4-5',
    version: 1,
  }
}

/** Counts the draws of a component that follows every view, one Node's view and the view of a Session. */
function follow(view: SessionNodeView) {
  const draws = { all: 0, node: 0, session: 0 }
  function All(): null {
    useSessionNodeViews()
    draws.all += 1
    return null
  }
  function Node(): null {
    useSessionNodeView(undefined, view.nodeId)
    draws.node += 1
    return null
  }
  function Session(): null {
    useSessionNodeViewOf(undefined, view.sessionId)
    draws.session += 1
    return null
  }
  render(
    <>
      <All />
      <Node />
      <Session />
    </>,
  )
  return draws
}

describe("main's views of the Session Nodes in the renderer", () => {
  it('a view that differs only by its version is not a change: nothing that follows the views draws again', () => {
    const view = firstView()
    act(() => acceptSessionNodeView(view))
    const draws = follow(view)
    const before = { ...draws }
    const held = sessionNodeViewOf(view.sessionId)
    act(() => {
      for (let version = 2; version <= 25; version++) acceptSessionNodeView({ ...view, version })
    })
    expect(draws).toEqual(before)
    expect(sessionNodeViewOf(view.sessionId)).toBe(held)
  })

  it('a newer view that changed is taken and drawn, also after views that changed nothing', () => {
    const view = firstView()
    act(() => acceptSessionNodeView(view))
    const draws = follow(view)
    act(() => acceptSessionNodeView({ ...view, version: 2 }))
    act(() => acceptSessionNodeView({ ...view, state: 'idle', version: 3 }))
    expect(sessionNodeViewOf(view.sessionId)?.state).toBe('idle')
    expect(draws.all).toBe(2)
    expect(draws.node).toBe(2)
    // A field inside an object counts too.
    act(() => acceptSessionNodeView({ ...view, state: 'idle', restart: { at: 10, reason: 'quit' }, version: 4 }))
    act(() => acceptSessionNodeView({ ...view, state: 'idle', restart: { at: 10, reason: 'crash' }, version: 5 }))
    expect(sessionNodeViewOf(view.sessionId)?.restart?.reason).toBe('crash')
  })

  it('an older view is dropped even when the newer one held changed nothing but its version', () => {
    const view = firstView()
    act(() => acceptSessionNodeView(view))
    act(() => acceptSessionNodeView({ ...view, version: 5 }))
    // The answer of `sessions.views`, asked before version 5 was sent, comes after it.
    act(() => acceptSessionNodeView({ ...view, state: 'idle', version: 4 }))
    expect(sessionNodeViewOf(view.sessionId)?.state).toBe('busy')
    act(() => acceptSessionNodeView({ ...view, state: 'idle', version: 6 }))
    expect(sessionNodeViewOf(view.sessionId)?.state).toBe('idle')
  })

  it('an older view is dropped after a newer one that changed: an event brings v3, the answer asked before it v2', () => {
    const view = firstView()
    act(() => acceptSessionNodeView({ ...view, state: 'idle', version: 3 }))
    act(() => acceptSessionNodeView({ ...view, version: 2 }))
    expect(sessionNodeViewOf(view.sessionId)?.state).toBe('idle')
    expect(sessionNodeViewOf(view.sessionId)?.version).toBe(3)
  })
})
