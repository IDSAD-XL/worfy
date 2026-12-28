// The Subagent tree on the Canvas and in the Session rail (ticket 15): where the Nodes go
// (src/renderer/canvas/sources/subagents.ts), the tree's lines (edges/subagents.ts), what a Node
// shows (nodes/SubagentNode.tsx) and the rail's list (session/rail/SubagentsRail.tsx). The tree is
// the one of the synthetic Session 7777 (test/fixtures/claude-home/README.md).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import subagentEdges from '../../src/renderer/canvas/edges/subagents'
import SubagentNode from '../../src/renderer/canvas/nodes/SubagentNode'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import subagentSource, {
  anchorNodeId,
  buildSubagentNodes,
  doneExpanded,
  FOLD_HEIGHT,
  placeSubagents,
  SUBAGENT_HEIGHT,
  SUBAGENT_WIDTH,
  subagentPlaneRects,
  subagentRectsBySession,
  type SubagentNodeData,
  visibleTree,
} from '../../src/renderer/canvas/sources/subagents'
import { formatElapsed, INTERRUPTED_TOOLTIP, statusLabel, subagentLinesOf, trackedLineSessions, treeOf, withoutHidden } from '../../src/renderer/claude-home/subagents'
import { useNavigation } from '../../src/renderer/session/navigation'
import SubagentsRail, { SubagentsList } from '../../src/renderer/session/rail/SubagentsRail'
import { acceptAgentEvent, useSessionLogs } from '../../src/renderer/session/store'
import { Transcript } from '../../src/renderer/session/Transcript'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { Layout, LayoutNode } from '../../src/shared/layout/types'
import { parseTranscriptLines } from '../../src/shared/transcript/parse'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { buildSubagentTree, flattenSubagents, subagentFile, subagentSignals, type SubagentFile, type SubagentInfo } from '../../src/shared/transcript/subagents'

// The level of the screen: null for full access, the hint of a read-only Linked machine otherwise.
// `projects`, when set, is what useProjects() answers: the rail finds its Project's root there.
const screenLevel = vi.hoisted(() => ({ readOnly: null as string | null, projects: undefined as unknown }))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()
  return {
    ...actual,
    useReadOnly: () => screenLevel.readOnly,
    useProjects: () => (screenLevel.projects === undefined ? actual.useProjects() : (screenLevel.projects as ReturnType<typeof actual.useProjects>)),
  }
})

const S7 = '77777777-7777-4777-8777-777777777777'
/** The files of Session 7777, by path relative to its project folder. */
const FILES: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../fixtures/claude-home/projects/-Users-test-projects-agents/**/*', { query: '?raw', import: 'default', eager: true }),
  ).map(([path, text]) => [path.slice(path.indexOf('-Users-test-projects-agents/') + '-Users-test-projects-agents/'.length), text]),
)
const lines = (path: string, until?: string): string[] =>
  (FILES[path] ?? '')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .filter((line) => until === undefined || ((JSON.parse(line) as { timestamp?: string }).timestamp ?? '') <= until)

/**
 * The tree of Session 7777 as it was at `until`; with `processStartedAt`, as a running process of the Session that started
 * then sees it (ADR-0085); with `changedAt`, the files of those agentIds last changed then (worfy-stuck-agents ticket 04).
 */
function tree7(until?: string, processStartedAt?: number, changedAt: Record<string, number> = {}): SubagentInfo[] {
  const files: SubagentFile[] = []
  for (const path of Object.keys(FILES).sort()) {
    const agentId = new RegExp(`^${S7}/subagents/agent-(.+)\\.jsonl$`).exec(path)?.[1]
    if (!agentId) continue
    const meta = FILES[`${S7}/subagents/agent-${agentId}.meta.json`]
    const transcript = lines(path, until)
    if (transcript.length === 0) continue
    const file = subagentFile(agentId, meta === undefined ? null : JSON.parse(meta), transcript)
    files.push(changedAt[agentId] === undefined ? file : { ...file, changedAt: changedAt[agentId] })
  }
  const signals = subagentSignals(parseTranscriptLines(lines(`${S7}.jsonl`, until)))
  return buildSubagentTree({ signals, files, processStartedAt })
}

const RUNNING_AT = '2026-06-01T10:01:10.000Z'
const node = (fields: Partial<LayoutNode> & Pick<LayoutNode, 'id' | 'kind'>): LayoutNode => ({ x: 100, y: 200, w: 300, h: 120, hidden: false, locked: false, pinned: false, tags: [], data: {}, ...fields })
const session = node({ id: `session:${S7}`, kind: 'session', data: { sessionId: S7 } })
const layoutWith = (...nodes: LayoutNode[]): Layout => ({ nodes, viewport: { x: 0, y: 0, zoom: 1 } })
const trees = (tree: SubagentInfo[]) => new Map([[S7, tree]])

afterEach(() => {
  vi.useRealTimers()
  screenLevel.readOnly = null
  screenLevel.projects = undefined
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  useNavigation.setState({ view: 'canvas', opened: {}, offCanvas: {} })
})

describe('placeSubagents', () => {
  const X = 300 + 56

  it('puts running Subagents right of the Session, nested ones right of their parent, and folds the done ones', () => {
    const placed = placeSubagents({ sessionId: S7, sessionWidth: 300, tree: tree7(RUNNING_AT), expanded: () => false })
    expect(placed.map(({ key, x, y, h, parentId, fold }) => ({ key, x, y, h, parentId, fold }))).toEqual([
      { key: 'anchor', x: 300, y: 18, h: 1, parentId: null, fold: null },
      { key: 'toolu_01S7AGENT1XXXXXXXXXXXXXX', x: X, y: 0, h: SUBAGENT_HEIGHT, parentId: anchorNodeId(S7), fold: null },
      { key: 'toolu_01S7AGENT2XXXXXXXXXXXXXX', x: X + SUBAGENT_WIDTH + 56, y: 0, h: SUBAGENT_HEIGHT, parentId: `subagent:${S7}/toolu_01S7AGENT1XXXXXXXXXXXXXX`, fold: null },
      { key: 'done:session', x: X, y: SUBAGENT_HEIGHT + 12, h: FOLD_HEIGHT, parentId: anchorNodeId(S7), fold: { parentKey: 'session', count: 1, label: '1 done', expanded: false, finished: ['toolu_01S7AGENT3XXXXXXXXXXXXXX'] } },
    ])
  })

  it('shows the done Subagents when their row is open', () => {
    const placed = placeSubagents({ sessionId: S7, sessionWidth: 300, tree: tree7(RUNNING_AT), expanded: (key) => key === 'session' })
    const byKey = new Map(placed.map((place) => [place.key, place]))
    expect(byKey.get('toolu_01S7AGENT1XXXXXXXXXXXXXX')).toMatchObject({ x: X, y: 0 })
    expect(byKey.get('toolu_01S7AGENT2XXXXXXXXXXXXXX')).toMatchObject({ x: X + SUBAGENT_WIDTH + 56, y: 0 })
    expect(byKey.get('toolu_01S7AGENT3XXXXXXXXXXXXXX')).toMatchObject({ x: X, y: SUBAGENT_HEIGHT + 12 })
    expect(byKey.get('done:session')).toMatchObject({ y: 2 * (SUBAGENT_HEIGHT + 12), fold: { count: 1, expanded: true } })
  })

  it('folds every done Subagent of the finished Session into one row, nested ones included', () => {
    const placed = placeSubagents({ sessionId: S7, sessionWidth: 300, tree: tree7(), expanded: () => false })
    expect(placed.map((place) => place.key)).toEqual(['anchor', 'done:session'])
    // «Hide finished» on the row hides every entry under the Session that has ended, the nested one too.
    expect(placed[1]!.fold).toEqual({
      parentKey: 'session',
      count: 2,
      label: '2 done',
      expanded: false,
      finished: ['toolu_01S7AGENT1XXXXXXXXXXXXXX', 'toolu_01S7AGENT2XXXXXXXXXXXXXX', 'toolu_01S7AGENT3XXXXXXXXXXXXXX'],
    })
  })
})

describe('buildSubagentNodes', () => {
  it('hangs the Nodes from the Session Node, skips hidden and pinned Session Nodes, and keeps the array while nothing changed', () => {
    const tree = tree7(RUNNING_AT)
    const layout = layoutWith(session)
    const nodes = buildSubagentNodes('p1', layout, trees(tree), {})
    expect(nodes.map((each) => each.id)).toEqual([
      anchorNodeId(S7),
      `subagent:${S7}/toolu_01S7AGENT1XXXXXXXXXXXXXX`,
      `subagent:${S7}/toolu_01S7AGENT2XXXXXXXXXXXXXX`,
      `subagent:${S7}/done:session`,
    ])
    expect(nodes.every((each) => each.parentId === session.id && each.type === 'subagent')).toBe(true)
    expect(buildSubagentNodes('p1', layoutWith(session), trees(tree7(RUNNING_AT)), {})).toBe(nodes)
    expect(buildSubagentNodes('p2', layoutWith({ ...session, hidden: true }), trees(tree), {})).toEqual([])
    expect(buildSubagentNodes('p3', layoutWith({ ...session, pinned: true }), trees(tree), {})).toEqual([])
  })

  it('reports where its Nodes are on the plane, for the Epic frames (ADR-0032): absolute, without the anchor', () => {
    const nodes = buildSubagentNodes('p5', layoutWith(session), trees(tree7(RUNNING_AT)), {})
    const rects = subagentPlaneRects(layoutWith(session), nodes)
    const drawn = nodes.filter((each) => (each.data.node.data as SubagentNodeData).variant !== 'anchor')
    expect(drawn).toHaveLength(3)
    expect(rects).toEqual(drawn.map((each) => ({ x: session.x + each.position.x, y: session.y + each.position.y, w: each.width, h: each.height })))
    expect(rects[0]).toMatchObject({ w: SUBAGENT_WIDTH, h: SUBAGENT_HEIGHT })
    // Right of the Session Node, in plane units rather than relative to it.
    expect(rects[0]!.x).toBeGreaterThan(session.x + session.w)
    // A Session Node that is not in the Layout any more: nothing to measure from.
    expect(subagentPlaneRects(layoutWith(), nodes)).toEqual([])
  })

  // ADR-0037: the places are computed; a `subagent-tree` Node an older version left moves nothing.
  it('ignores the offsets of a subagent-tree Node an older version left', () => {
    const saved = node({ id: `subagents:${S7}`, kind: 'subagent-tree', w: 1, h: 1, data: { 'offset:toolu_01S7AGENT1XXXXXXXXXXXXXX': { dx: 5, dy: 7 } } })
    const plain = buildSubagentNodes('p4a', layoutWith(session), trees(tree7(RUNNING_AT)), {})
    const nodes = buildSubagentNodes('p4', layoutWith(session, saved), trees(tree7(RUNNING_AT)), {})
    expect(nodes.find((each) => each.id.endsWith('AGENT1XXXXXXXXXXXXXX'))!.position).toEqual({ x: 300 + 56, y: 0 })
    expect(nodes.map((each) => each.position)).toEqual(plain.map((each) => each.position))
  })

  it('lets only a Subagent’s own Node be dragged, to bind it, and saves nothing when it is dropped', () => {
    const nodes = buildSubagentNodes('p-drag-none', layoutWith(session), trees(tree7(RUNNING_AT)), {})
    const variant = (each: (typeof nodes)[number]) => (each.data.node.data as SubagentNodeData).variant
    expect(nodes.filter((each) => each.draggable !== false).map(variant)).toEqual(['agent', 'agent'])
    expect(nodes.filter((each) => each.draggable === false).map(variant)).toEqual(['anchor', 'fold'])
    // A fold row is neither dragged nor selected, yet clicked: React Flow must not let the pointer through it.
    expect(nodes.find((each) => variant(each) === 'fold')!.style).toEqual({ pointerEvents: 'all' })
    const agent = nodes.find((each) => variant(each) === 'agent')!
    // Not saved: the Canvas puts the Node back where the source has it (Canvas.tsx).
    expect(subagentSource.moved({ projectId: 'p-drag-none', layout: layoutWith(session) }, { ...agent, position: { x: agent.position.x + 200, y: agent.position.y + 200 } })).toBe(false)
  })

  describe('a Session that did not change (worfy-perf ticket 06)', () => {
    const second = node({ id: 'session:second', kind: 'session', x: 100, y: 5000, data: { sessionId: 'second' } })
    const of = (nodes: ReturnType<typeof buildSubagentNodes>, parentId: string) => nodes.filter((each) => each.parentId === parentId)
    const pair = (first: readonly SubagentInfo[], other: readonly SubagentInfo[]) => new Map([[S7, first], ['second', other]])
    const FOLDED = {}

    it('keeps its Nodes, without building them again', () => {
      const tree = tree7(RUNNING_AT)
      const other = tree7(RUNNING_AT)
      const before = buildSubagentNodes('p-keep', layoutWith(session, second), pair(tree, other), FOLDED)
      const stringify = vi.spyOn(JSON, 'stringify')
      try {
        expect(buildSubagentNodes('p-keep', layoutWith(session, second), pair(tree, other), FOLDED)).toBe(before)
        expect(stringify).not.toHaveBeenCalled()
        // The first Session's tree changed, and takes more room: its own Nodes only.
        const changed = tree.map((info) => ({ ...info, status: 'error' as const }))
        const after = buildSubagentNodes('p-keep', layoutWith(session, second), pair(changed, other), FOLDED)
        const built = stringify.mock.calls.length
        expect(of(after, session.id)).not.toEqual(of(before, session.id))
        expect(of(after, second.id)).toHaveLength(of(before, second.id).length)
        of(after, second.id).forEach((each, index) => expect(each).toBe(of(before, second.id)[index]))
        expect(built).toBe(of(after, session.id).length)
      } finally {
        stringify.mockRestore()
      }
    })

    it('is placed again when the tree before it grows into its place, a Node comes into it, its row opens or its Session Node grows', () => {
      const tree = tree7(RUNNING_AT)
      const near = { ...second, y: session.y + 250 }
      const positions = (layout: Layout, first: readonly SubagentInfo[], expanded: Record<string, boolean> = FOLDED) =>
        of(buildSubagentNodes('p-again', layout, pair(first, tree), expanded), near.id).map((each) => each.position)
      const more = (suffix: string) => tree.map((info) => ({ ...info, id: `${info.id}-${suffix}`, children: [] }))
      const free = positions(layoutWith(session, near), [])
      expect(positions(layoutWith(session, near), tree)).toEqual(free)
      expect(positions(layoutWith(session, near), [...tree, ...more('2'), ...more('3')])).not.toEqual(free)
      expect(positions(layoutWith(session, near), [])).toEqual(free)
      const card = node({ id: 'card:1', kind: 'card', x: near.x + near.w + 60, y: near.y, w: 200, h: 200 })
      expect(positions(layoutWith(session, near, card), [])).not.toEqual(free)
      expect(positions(layoutWith(session, near), [])).toEqual(free)
      expect(positions(layoutWith(session, near), [], { 'p-again|second|session': true })).not.toEqual(free)
      expect(positions(layoutWith(session, near), [])).toEqual(free)
      expect(positions(layoutWith(session, { ...near, w: near.w + 40 }), [])[0]!.x).toBe(near.w + 40)
    })

    it('still takes its room: a tree that changed after it goes around it', () => {
      const tree = tree7(RUNNING_AT)
      // Right under the first Session: the place of its tree is on the first one's tree.
      const near = { ...second, y: session.y + session.h + 16 }
      const layout = layoutWith(session, near)
      const positions = (nodes: ReturnType<typeof buildSubagentNodes>) => of(nodes, near.id).map((each) => each.position)
      buildSubagentNodes('p-room', layout, pair(tree, tree), FOLDED)
      const changed = tree.map((info) => ({ ...info, status: 'error' as const }))
      const after = positions(buildSubagentNodes('p-room', layout, pair(tree, changed), FOLDED))
      expect(after).toEqual(positions(buildSubagentNodes('p-room-fresh', layout, pair(tree, changed), FOLDED)))
      expect(after).not.toEqual(positions(buildSubagentNodes('p-room-alone', layout, pair([], changed), FOLDED)))
    })

    it('moves off a Card of the same size that came to its place from the side, or from above', () => {
      const tree = tree7(RUNNING_AT)
      const at = (x: number, y: number) => layoutWith(session, node({ id: 'card:moved', kind: 'card', x, y, w: 200, h: 200 }))
      const place = { x: session.x + session.w + 60, y: session.y }
      const positions = (projectId: string, layout: Layout) => buildSubagentNodes(projectId, layout, trees(tree), FOLDED).map((each) => each.position)
      const free = positions('p-card-free', layoutWith(session))
      const covered = positions('p-card-fresh', at(place.x, place.y))
      expect(covered).not.toEqual(free)
      expect(positions('p-card', at(place.x + 3000, place.y))).toEqual(free)
      expect(positions('p-card', at(place.x, place.y))).toEqual(covered)
      expect(positions('p-card', at(place.x, place.y - 3000))).toEqual(free)
      expect(positions('p-card', at(place.x, place.y))).toEqual(covered)
    })

    it('hangs from the Session’s Node it has now', () => {
      const tree = tree7(RUNNING_AT)
      buildSubagentNodes('p-node', layoutWith(session), trees(tree), FOLDED)
      const other = { ...session, id: 'session:again' }
      const nodes = buildSubagentNodes('p-node', layoutWith(other), trees(tree), FOLDED)
      expect(new Set(nodes.map((each) => each.parentId))).toEqual(new Set([other.id]))
    })

    it('shows again when its tree comes back', () => {
      const tree = tree7(RUNNING_AT)
      const layout = layoutWith(session, second)
      const before = buildSubagentNodes('p-back', layout, pair(tree, tree), FOLDED)
      expect(of(buildSubagentNodes('p-back', layout, pair(tree, []), FOLDED), second.id)).toEqual([])
      expect(of(buildSubagentNodes('p-back', layout, pair(tree, tree), FOLDED), second.id)).toEqual(of(before, second.id))
    })

    it('keeps its tree without the hidden entries the same object, until the tree or the list of hidden entries changes', () => {
      const tree = tree7(RUNNING_AT)
      const hidden = ['toolu_01S7AGENT3XXXXXXXXXXXXXX']
      const shown = visibleTree(tree, hidden)
      expect(shown.map((info) => info.id)).toEqual(['toolu_01S7AGENT1XXXXXXXXXXXXXX'])
      expect(visibleTree(tree, hidden)).toBe(shown)
      expect(visibleTree(tree, undefined)).toBe(tree)
      expect(visibleTree(tree, ['toolu_01S7AGENT1XXXXXXXXXXXXXX'])).not.toEqual(shown)
      expect(visibleTree(tree7(RUNNING_AT), hidden)).toEqual(shown)
    })
  })
})

describe('subagentRectsBySession: the Subagent Nodes on the plane, for the Epic frames and Arrange by Epic', () => {
  /** A Node as React Flow holds it, with its top-left corner on the plane in `at`. */
  const flowNode = (type: string, parentId: string | undefined, variant: string, at: { x: number; y: number }, w?: number, h?: number) => ({
    type,
    parentId,
    width: w,
    height: h,
    at,
    data: { node: { data: { variant } } },
  })

  it('groups them by their Session’s Node in the order they come, without the anchor, other kinds, a Node without a Session or one with nothing to measure from', () => {
    const nodes = [
      flowNode('subagent', 's1', 'agent', { x: 10, y: 20 }, 300, 80),
      flowNode('subagent', 's1', 'anchor', { x: 5, y: 5 }, 1, 1),
      flowNode('subagent', 's2', 'fold', { x: 40, y: 50 }, 300, 28),
      flowNode('session', 's1', 'agent', { x: 0, y: 0 }, 300, 120),
      flowNode('subagent', undefined, 'agent', { x: 0, y: 0 }, 300, 80),
      flowNode('subagent', 'gone', 'agent', { x: 0, y: 0 }, 300, 80),
      flowNode('subagent', 's1', 'agent', { x: 10, y: 120 }),
    ]
    const rects = subagentRectsBySession(nodes, (node, sessionNodeId) => (sessionNodeId === 'gone' ? undefined : node.at))
    expect([...rects]).toEqual([
      [
        's1',
        [
          { x: 10, y: 20, w: 300, h: 80 },
          { x: 10, y: 120, w: 0, h: 0 },
        ],
      ],
      ['s2', [{ x: 40, y: 50, w: 300, h: 28 }]],
    ])
  })
})

describe('the tree keeps clear of the Nodes of the Layout (worfy-daily ticket 28)', () => {
  const AGENT1 = `subagent:${S7}/toolu_01S7AGENT1XXXXXXXXXXXXXX`
  /** A Card right next to the Session Node, where the tree's automatic place is. */
  const card = (x: number, y: number): LayoutNode => node({ id: 'card-question', kind: 'card', x, y, w: 320, h: 200 })
  const near = card(session.x + session.w + 40, session.y)
  const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

  it('puts the Subagent Nodes and the done row where they cover neither the Card nor another Node', () => {
    const other = node({ id: 'note', kind: 'note', x: 1100, y: 180, w: 200, h: 140 })
    const layout = layoutWith(session, near, other)
    const nodes = buildSubagentNodes('p-clear', layout, trees(tree7(RUNNING_AT)), {})
    const rects = subagentPlaneRects(layout, nodes)
    expect(rects).toHaveLength(3)
    for (const rect of rects) {
      for (const each of [session, near, other]) expect(overlaps(rect, each), `${JSON.stringify(rect)} on ${each.id}`).toBe(false)
    }
    // Still to the right of its Session, and the tree keeps its shape.
    expect(Math.min(...rects.map((rect) => rect.x))).toBeGreaterThan(session.x + session.w)
    expect(rects[1]!.x - rects[0]!.x).toBe(SUBAGENT_WIDTH + 56)
  })

  it('ignores the Epic frames, Tickets, hidden and pinned Nodes: the frames\' column keeps clear of the tree, not the other way round (ADR-0032)', () => {
    const lone = buildSubagentNodes('p-skip-a', layoutWith(session), trees(tree7(RUNNING_AT)), {})
    for (const extra of [{ kind: 'epic-frame' }, { kind: 'ticket' }, { hidden: true }, { pinned: true }] as Partial<LayoutNode>[]) {
      const nodes = buildSubagentNodes(`p-skip-${JSON.stringify(extra)}`, layoutWith(session, { ...near, ...extra }), trees(tree7(RUNNING_AT)), {})
      expect(nodes.map((each) => each.position), JSON.stringify(extra)).toEqual(lone.map((each) => each.position))
    }
  })

  // ADR-0037: no Node of the tree keeps a place of its own; the whole tree but its anchor moves.
  it('shifts the whole tree but its anchor together off a Card, keeping its shape', () => {
    const tree = tree7(RUNNING_AT)
    const free = buildSubagentNodes('p-whole-a', layoutWith(session), trees(tree), {})
    const shifted = buildSubagentNodes('p-whole-b', layoutWith(session, near), trees(tree), {})
    const anchor = anchorNodeId(S7)
    expect(shifted.find((each) => each.id === anchor)!.position).toEqual(free.find((each) => each.id === anchor)!.position)
    const offsets = shifted
      .filter((each) => each.id !== anchor)
      .map((each) => {
        const before = free.find((other) => other.id === each.id)!.position
        return { dx: each.position.x - before.x, dy: each.position.y - before.y }
      })
    expect(offsets[0]).not.toEqual({ dx: 0, dy: 0 })
    for (const offset of offsets) expect(offset).toEqual(offsets[0])
  })

  it('follows its Session: a Session and a Card moved together leave the tree where it was relative to the Session', () => {
    const tree = tree7(RUNNING_AT)
    const here = buildSubagentNodes('p-follow', layoutWith(session, near), trees(tree), {})
    const there = buildSubagentNodes('p-follow', layoutWith({ ...session, x: session.x + 500, y: session.y + 70 }, card(near.x + 500, near.y + 70)), trees(tree), {})
    expect(there.find((each) => each.id === AGENT1)!.position).toEqual(here.find((each) => each.id === AGENT1)!.position)
  })
})

describe('the trees of two Sessions keep clear of each other (ADR-0038)', () => {
  const S8 = '88888888-8888-4888-8888-888888888888'
  // The second Session right under the first: its tree's automatic place is on the first one's tree.
  const second = node({ id: `session:${S8}`, kind: 'session', x: session.x, y: session.y + session.h + 16, data: { sessionId: S8 } })
  const both = (tree: SubagentInfo[]) =>
    new Map([
      [S7, tree],
      [S8, tree],
    ])
  const crowds = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean =>
    a.x < b.x + b.w + 16 && b.x < a.x + a.w + 16 && a.y < b.y + b.h + 16 && b.y < a.y + a.h + 16
  const rectsOf = (layout: Layout, nodes: ReturnType<typeof buildSubagentNodes>, sessionNodeId: string) =>
    subagentPlaneRects(
      layout,
      nodes.filter((each) => each.parentId === sessionNodeId),
    )

  it('the later Session’s tree goes around the earlier one’s, which stays where it is alone; computed twice, the answer is the same', () => {
    const tree = tree7(RUNNING_AT)
    const layout = layoutWith(session, second)
    const alone = buildSubagentNodes('p-two-alone', layoutWith(session), trees(tree), {})
    const nodes = buildSubagentNodes('p-two', layout, both(tree), {})
    const first = rectsOf(layout, nodes, session.id)
    const later = rectsOf(layout, nodes, second.id)
    expect(first).toHaveLength(3)
    expect(later).toHaveLength(3)
    // Without the rule the second tree would sit on the first: the same shape, 136 px lower.
    const unshifted = first.map((rect) => ({ ...rect, y: rect.y + second.y - session.y }))
    expect(unshifted.some((rect) => first.some((other) => crowds(rect, other)))).toBe(true)
    for (const rect of later) for (const other of first) expect(crowds(rect, other), `${JSON.stringify(rect)} on ${JSON.stringify(other)}`).toBe(false)
    // The earlier Session's tree does not yield to the later one.
    expect(first).toEqual(rectsOf(layoutWith(session), alone, session.id))
    // The same input twice: the same places, no back and forth.
    const again = buildSubagentNodes('p-two-again', layout, both(tree), {})
    expect(again.map((each) => [each.id, each.position])).toEqual(nodes.map((each) => [each.id, each.position]))
  })

  it('the order of the Sessions in the Layout decides who yields', () => {
    const tree = tree7(RUNNING_AT)
    const swapped = layoutWith(second, session)
    const nodes = buildSubagentNodes('p-two-swapped', swapped, both(tree), {})
    const alone = buildSubagentNodes('p-two-swapped-alone', layoutWith(second), new Map([[S8, tree]]), {})
    expect(rectsOf(swapped, nodes, second.id)).toEqual(rectsOf(layoutWith(second), alone, second.id))
    for (const rect of rectsOf(swapped, nodes, session.id)) for (const other of rectsOf(swapped, nodes, second.id)) expect(crowds(rect, other)).toBe(false)
  })
})

describe('subagent edges', () => {
  it('draws a line from each parent to its Subagents and to its done row, only between Nodes on the Canvas', () => {
    const nodes = buildSubagentNodes('p5', layoutWith(session), trees(tree7(RUNNING_AT)), {}).map((each) => each.data.node)
    const edges = subagentEdges([session, ...nodes])
    expect(edges.map((edge) => edge.source)).toEqual([anchorNodeId(S7), `subagent:${S7}/toolu_01S7AGENT1XXXXXXXXXXXXXX`, anchorNodeId(S7)])
    expect(edges.map((edge) => edge.target)).toEqual([
      `subagent:${S7}/toolu_01S7AGENT1XXXXXXXXXXXXXX`,
      `subagent:${S7}/toolu_01S7AGENT2XXXXXXXXXXXXXX`,
      `subagent:${S7}/done:session`,
    ])
    // Without its parent on the Canvas, a Node gets no line.
    expect(subagentEdges(nodes.filter((each) => !each.id.endsWith('AGENT1XXXXXXXXXXXXXX'))).map((edge) => edge.target)).toEqual([`subagent:${S7}/done:session`])
  })
})

function renderNode(data: SubagentNodeData, id = 'n1') {
  const props = { id, data: { node: { id, kind: 'subagent', data } }, selected: false } as unknown as CanvasNodeProps
  return render(
    <ReactFlowProvider>
      <SubagentNode {...props} />
    </ReactFlowProvider>,
  )
}

const dataOf = (key: string, tree = tree7(RUNNING_AT)): SubagentNodeData => {
  const found = buildSubagentNodes(`p-${key}-${Math.random()}`, layoutWith(session), trees(tree), {}).find((each) => each.id.endsWith(key))
  return found!.data.node.data as SubagentNodeData
}

describe('SubagentNode', () => {
  it('shows a running Subagent with its time going on', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(Date.parse('2026-06-01T10:01:10.000Z'))
    renderNode(dataOf('AGENT1XXXXXXXXXXXXXX'))
    expect(screen.getByTestId('subagent-node').dataset.status).toBe('running')
    expect(screen.getByTestId('subagent-name').textContent).toBe('impl-08')
    expect(screen.getByTestId('subagent-kind').textContent).toBe('implementer · claude-sonnet-5')
    expect(screen.getByTestId('subagent-status').textContent).toBe('running 1m 05s')
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByTestId('subagent-status').textContent).toBe('running 1m 07s')
  })

  it('shows the type of a Subagent of the `worfy` plugin without the plugin, and the full type in the tooltip', () => {
    const data = dataOf('AGENT1XXXXXXXXXXXXXX')
    renderNode({ ...data, agent: { ...data.agent!, name: null, subagentType: 'worfy:implementer' } })
    const name = screen.getByTestId('subagent-name')
    const kind = screen.getByTestId('subagent-kind')
    expect(name.textContent).toBe('implementer')
    expect(name.title).toBe('worfy:implementer')
    expect(kind.textContent).toBe('implementer · claude-sonnet-5')
    expect(kind.title).toBe('worfy:implementer')
  })

  it('shows a reviewer that rejected with the word REJECTED on the Node', () => {
    const reviewer = dataOf('done:session')
    expect(reviewer.fold?.count).toBe(1)
    const open = buildSubagentNodes('p-open', layoutWith(session), trees(tree7(RUNNING_AT)), { [`p-open|${S7}|session`]: true }).find((each) => each.id.endsWith('AGENT3XXXXXXXXXXXXXX'))!
    renderNode(open.data.node.data as SubagentNodeData)
    expect(screen.getByTestId('subagent-verdict').textContent).toBe('REJECTED')
    expect(screen.getByTestId('subagent-status').textContent).toBe('done 50s')
    expect(screen.getByTestId('subagent-node').dataset.status).toBe('done')
  })

  it('opens the Subagent transcript, read-only, from the Transcript button', () => {
    const data = dataOf('AGENT1XXXXXXXXXXXXXX')
    renderNode(data)
    fireEvent.click(screen.getByTestId('subagent-open'))
    expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { [data.projectId]: { nodeId: session.id, projectId: data.projectId, external: { sessionId: S7, agentId: 'a3000000000000286' } } } })
  })

  it('cannot open a Subagent that has no transcript file yet', () => {
    const tree = buildSubagentTree({ signals: subagentSignals([{ event: { type: 'tool_use', id: 'toolu_x', name: 'Agent', input: { subagent_type: 'scout' }, parentToolUseId: null }, at: 1 }]), files: [] })
    renderNode(dataOf('toolu_x', tree))
    expect((screen.getByTestId('subagent-open') as HTMLButtonElement).disabled).toBe(true)
  })

  it('opens and folds the done row with a click', () => {
    const data = dataOf('done:session')
    renderNode(data)
    const row = screen.getByTestId('subagent-fold')
    expect(row.textContent).toBe('1 done')
    fireEvent.click(row)
    expect(doneExpanded(data.projectId, S7, 'session')).toBe(true)
    fireEvent.click(row)
    expect(doneExpanded(data.projectId, S7, 'session')).toBe(false)
  })
})

describe('status label', () => {
  it('formats the time a Subagent ran', () => {
    expect([formatElapsed(45_000), formatElapsed(365_000), formatElapsed(3_720_000), formatElapsed(-5)]).toEqual(['45s', '6m 05s', '1h 02m', '0s'])
    expect(statusLabel({ status: 'error', startedAt: 0, durationMs: 3000 }, 0)).toBe('error 3s')
    expect(statusLabel({ status: 'running', startedAt: null, durationMs: null }, 0)).toBe('running')
  })
})

describe('SubagentsList', () => {
  it('lists the tree with statuses, nested Subagents indented, and opens a row', () => {
    const onOpen = vi.fn()
    render(<SubagentsList tree={tree7(RUNNING_AT)} now={Date.parse('2026-06-01T10:01:10.000Z')} onOpen={onOpen} sessionKey="list-7777" />)
    expect(screen.getAllByTestId('subagents-rail-row')).toHaveLength(2)
    fireEvent.click(screen.getByTestId('subagents-rail-done'))
    const rows = screen.getAllByTestId('subagents-rail-row')
    expect(rows.map((row) => [row.dataset.subagentId, row.dataset.status, row.textContent])).toEqual([
      ['a3000000000000286', 'running', '•impl-08 · implementerrunning 1m 05s'],
      ['a4000000000000286', 'running', '└scoutrunning 50s'],
      ['a5000000000000286', 'done', '•verify-07 · reviewerREJECTEDdone 50s'],
    ])
    expect(Number.parseInt(rows[1]!.style.paddingLeft)).toBeGreaterThan(Number.parseInt(rows[0]!.style.paddingLeft))
    fireEvent.click(within(rows[2]!).getByText('REJECTED'))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'a5000000000000286' }))
  })

  it('shows the types of the `worfy` plugin without the plugin, the full type in the tooltip', () => {
    const [first] = tree7(RUNNING_AT)
    const tree = [{ ...first!, subagentType: 'worfy:implementer', children: [] }, { ...first!, id: 'x', agentId: 'ax', name: null, subagentType: 'worfy:scout', children: [] }]
    render(<SubagentsList tree={tree} now={Date.parse('2026-06-01T10:01:10.000Z')} onOpen={() => undefined} sessionKey="list-types" />)
    const names = screen.getAllByTestId('subagents-rail-name')
    expect(names.map((name) => [name.textContent, name.title])).toEqual([
      ['impl-08 · implementer', 'worfy:implementer'],
      ['scout', 'worfy:scout'],
    ])
  })

  it('says so when the Session has no Subagents', () => {
    render(<SubagentsList tree={[]} now={0} onOpen={() => undefined} sessionKey="list-empty" />)
    expect(screen.getByTestId('subagents-rail').textContent).toContain('No Subagents yet')
    expect(screen.queryByTestId('subagents-rail-done')).toBeNull()
    expect(flattenSubagents([])).toEqual([])
  })

  it('puts the newest first and folds the done ones into a closed "Done (N)" group', () => {
    const tree = settled([
      sub('old', 'done', 1000),
      sub('mid', 'running', 2000),
      sub('new', 'done', 3000, [sub('new-child', 'running', 3500)]),
    ])
    render(<SubagentsList tree={tree} now={10_000} onOpen={() => undefined} sessionKey="list-fold" />)
    expect(railIds()).toEqual(['mid'])
    const group = screen.getByTestId('subagents-rail-done')
    expect(group.tagName).toBe('BUTTON')
    expect(group.textContent).toBe('Done (2)')
    expect(group.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(group)
    expect(group.getAttribute('aria-expanded')).toBe('true')
    // Both done ones, newest first, each with its whole subtree under it.
    expect(railIds()).toEqual(['mid', 'new', 'new-child', 'old'])
    expect(document.getElementById(group.getAttribute('aria-controls')!)?.contains(screen.getAllByTestId('subagents-rail-row')[1]!)).toBe(true)
    fireEvent.click(group)
    expect(group.getAttribute('aria-expanded')).toBe('false')
    expect(railIds()).toEqual(['mid'])
  })

  it('keeps running and error ones above the group, newest first on every level, the ones without a start last', () => {
    const tree = settled([
      sub('err', 'error', 1000),
      sub('nostart', 'running', null),
      sub('run', 'running', 2000, [sub('child-old', 'done', 2100), sub('child-nostart', 'running', null), sub('child-new', 'error', 2200)]),
      sub('done', 'done', 4000),
    ])
    render(<SubagentsList tree={tree} now={10_000} onOpen={() => undefined} sessionKey="list-order" />)
    expect(railIds()).toEqual(['run', 'child-new', 'child-old', 'child-nostart', 'err', 'nostart'])
    expect(screen.getByTestId('subagents-rail-done').textContent).toBe('Done (1)')
  })

  it('remembers the group open per Session while the window runs', () => {
    const tree = settled([sub('a', 'done', 1000), sub('b', 'done', 2000)])
    const view = render(<SubagentsList tree={tree} now={10_000} onOpen={() => undefined} sessionKey="list-s1" />)
    expect(railIds()).toEqual([])
    expect(screen.getByTestId('subagents-rail').textContent).not.toContain('No Subagents yet')
    fireEvent.click(screen.getByTestId('subagents-rail-done'))
    expect(railIds()).toEqual(['b', 'a'])
    view.rerender(<SubagentsList tree={tree} now={10_000} onOpen={() => undefined} sessionKey="list-s2" />)
    expect(screen.getByTestId('subagents-rail-done').getAttribute('aria-expanded')).toBe('false')
    expect(railIds()).toEqual([])
    view.unmount()
    render(<SubagentsList tree={tree} now={10_000} onOpen={() => undefined} sessionKey="list-s1" />)
    expect(screen.getByTestId('subagents-rail-done').getAttribute('aria-expanded')).toBe('true')
    expect(railIds()).toEqual(['b', 'a'])
  })
})

/** A Subagent of a hand-made tree; `settled` gives the depths. */
function sub(id: string, status: SubagentInfo['status'], startedAt: number | null, children: SubagentInfo[] = []): SubagentInfo {
  return {
    id,
    agentId: id,
    toolUseId: null,
    parentAgentId: null,
    name: id,
    subagentType: null,
    model: null,
    description: null,
    status,
    background: true,
    startedAt,
    durationMs: null,
    summary: null,
    verdict: null,
    depth: 1,
    transcript: true,
    children,
  }
}
/** The tree in the order buildSubagentTree gives it: oldest first on each level, without a start last. */
function settled(list: SubagentInfo[], depth = 1): SubagentInfo[] {
  return [...list]
    .sort((a, b) => (a.startedAt ?? Number.POSITIVE_INFINITY) - (b.startedAt ?? Number.POSITIVE_INFINITY))
    .map((info) => ({ ...info, depth, children: settled(info.children, depth + 1) }))
}
const railIds = (): (string | undefined)[] => screen.queryAllByTestId('subagents-rail-row').map((row) => row.dataset.subagentId)

// ADR-0085: a Subagent of an earlier process of its Session is `interrupted`, neutral grey; «Hide»
// hides one entry of any status, «Hide finished» the ones that have ended.
describe('interrupted Subagents and Hide', () => {
  /** Session 7777 at RUNNING_AT, seen by a process of the Session that started an hour later: its two running Subagents died with the earlier one. */
  const AFTER = Date.parse('2026-06-01T11:00:00.000Z')
  const interrupted7 = () => tree7(RUNNING_AT, AFTER)

  /** Records what the renderer asks main; answers the hidden list it was given. */
  function bridge() {
    const calls: Array<{ channel: string; input: unknown }> = []
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        calls.push({ channel, input })
        return Promise.resolve({ ok: true, value: { sessions: {} } })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    return calls
  }

  it('labels the status Interrupted, with its time, and the tooltip says the process restarted', () => {
    expect(statusLabel({ status: 'interrupted', startedAt: 0, durationMs: 3000 }, 99_000)).toBe('Interrupted 3s')
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(AFTER)
    // Folded with the done ones: the row is opened to draw its Node.
    const open = buildSubagentNodes('p-int', layoutWith(session), trees(interrupted7()), { [`p-int|${S7}|session`]: true }).find((each) => each.id.endsWith('AGENT1XXXXXXXXXXXXXX'))
    renderNode(open!.data.node.data as SubagentNodeData)
    expect(screen.getByTestId('subagent-node').dataset.status).toBe('interrupted')
    const status = screen.getByTestId('subagent-status')
    expect(status.title).toBe(INTERRUPTED_TOOLTIP)
    expect(status.title).toContain("process restarted after this agent's last record")
    // Neutral grey with a pause mark: not the amber of `error`, not the blue of `running`.
    expect(status.querySelector('[data-status]')?.getAttribute('data-status')).toBe('stopped')
    const label = status.textContent
    expect(label).toMatch(/^Interrupted \d/)
    // Its time does not go on.
    act(() => vi.advanceTimersByTime(5000))
    expect(status.textContent).toBe(label)
  })

  it('folds interrupted Subagents with the done ones on the Canvas, and draws their lines as ended', () => {
    const placed = placeSubagents({ sessionId: S7, sessionWidth: 300, tree: interrupted7(), expanded: () => false })
    expect(placed.map((place) => place.key)).toEqual(['anchor', 'done:session'])
    expect(placed[1]!.fold).toMatchObject({ count: 2, label: '1 done · 1 interrupted' })
    const open = buildSubagentNodes('p-int-edges', layoutWith(session), trees(interrupted7()), { [`p-int-edges|${S7}|session`]: true }).map((each) => each.data.node)
    expect(subagentEdges([session, ...open]).some((edge) => String(edge.className).includes('running'))).toBe(false)
  })

  it('puts interrupted ones into the rail\'s group, and the tooltip on their status', () => {
    render(<SubagentsList tree={interrupted7()} now={AFTER} onOpen={() => undefined} sessionKey="list-int" />)
    expect(railIds()).toEqual([])
    expect(screen.getByTestId('subagents-rail-done').textContent).toBe('Done (2) · 1 interrupted')
    fireEvent.click(screen.getByTestId('subagents-rail-done'))
    const rows = screen.getAllByTestId('subagents-rail-row')
    expect(rows.map((row) => row.dataset.status)).toEqual(['done', 'interrupted', 'interrupted'])
    expect(within(rows[1]!).getByTestId('subagents-rail-status').title).toBe(INTERRUPTED_TOOLTIP)
  })

  it('hides one Node of any status, running too, and every finished entry under the parent from its row', async () => {
    const calls = bridge()
    const data = dataOf('AGENT1XXXXXXXXXXXXXX')
    expect(data.agent!.status).toBe('running')
    renderNode(data)
    fireEvent.click(screen.getByTestId('subagent-hide'))
    await vi.waitFor(() => expect(calls).toContainEqual({ channel: 'claudeHome.hideSubagents', input: { projectId: data.projectId, sessionId: S7, ids: ['toolu_01S7AGENT1XXXXXXXXXXXXXX'] } }))
    cleanup()
    const fold = dataOf('done:session', tree7())
    renderNode(fold)
    expect(screen.getByTestId('subagent-fold').textContent).toBe('2 done')
    fireEvent.click(screen.getByTestId('subagent-fold-hide'))
    await vi.waitFor(() =>
      expect(calls.at(-1)).toEqual({
        channel: 'claudeHome.hideSubagents',
        input: { projectId: fold.projectId, sessionId: S7, ids: ['toolu_01S7AGENT1XXXXXXXXXXXXXX', 'toolu_01S7AGENT2XXXXXXXXXXXXXX', 'toolu_01S7AGENT3XXXXXXXXXXXXXX'] },
      }),
    )
  })

  it('shows no Hide on the Canvas of a read-only Linked machine', () => {
    screenLevel.readOnly = 'Mini gives this Machine read-only access'
    renderNode(dataOf('AGENT1XXXXXXXXXXXXXX'))
    expect(screen.queryByTestId('subagent-hide')).toBeNull()
    cleanup()
    renderNode(dataOf('done:session', tree7()))
    expect(screen.getByTestId('subagent-fold')).toBeTruthy()
    expect(screen.queryByTestId('subagent-fold-hide')).toBeNull()
  })

  it('hides a rail row of any status, and «Hide finished» leaves the running ones, nested ones too', () => {
    const tree = settled([sub('err', 'error', 1000), sub('run', 'running', 2000, [sub('run-done', 'done', 2100)]), sub('fin', 'done', 3000, [sub('fin-run', 'running', 3100), sub('fin-int', 'interrupted', 3200)])])
    const onHide = vi.fn()
    render(<SubagentsList tree={tree} now={10_000} onOpen={() => undefined} sessionKey="list-hide" onHide={onHide} />)
    const runRow = screen.getAllByTestId('subagents-rail-row').find((row) => row.dataset.subagentId === 'run')!
    fireEvent.click(within(runRow.parentElement!).getByTestId('subagents-rail-hide'))
    expect(onHide).toHaveBeenLastCalledWith(['run'])
    fireEvent.click(screen.getByTestId('subagents-rail-hide-finished'))
    expect(onHide).toHaveBeenLastCalledWith(['err', 'run-done', 'fin', 'fin-int'])
  })

  it('offers «Show hidden Subagents» while some are hidden, and no Hide without a way to write', () => {
    const onShow = vi.fn()
    const tree = settled([sub('a', 'done', 1000)])
    const view = render(<SubagentsList tree={tree} now={10_000} onOpen={() => undefined} sessionKey="list-show" onHide={() => undefined} hiddenCount={3} onShowHidden={onShow} />)
    fireEvent.click(screen.getByTestId('subagents-rail-show-hidden'))
    expect(onShow).toHaveBeenCalledOnce()
    expect(screen.getByTestId('subagents-rail-show-hidden').textContent).toBe('Show hidden Subagents (3)')
    view.rerender(<SubagentsList tree={[]} now={10_000} onOpen={() => undefined} sessionKey="list-show" onHide={() => undefined} hiddenCount={1} onShowHidden={onShow} />)
    expect(screen.getByTestId('subagents-rail').textContent).toContain('Every Subagent is hidden')
    view.rerender(<SubagentsList tree={tree} now={10_000} onOpen={() => undefined} sessionKey="list-show" hiddenCount={3} />)
    expect(screen.queryByTestId('subagents-rail-hide')).toBeNull()
    expect(screen.queryByTestId('subagents-rail-hide-finished')).toBeNull()
    expect(screen.queryByTestId('subagents-rail-show-hidden')).toBeNull()
  })

  it('the rail of a Session offers Hide and «Show hidden Subagents» with full access, and neither on a read-only screen', async () => {
    const root = '/Users/test/projects/agents'
    const projectId = `agents-${Math.random()}`
    screenLevel.projects = { projects: [{ id: projectId, path: root }] }
    const files = { signals: subagentSignals(parseTranscriptLines(lines(`${S7}.jsonl`, RUNNING_AT))), files: [], found: true }
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string) => {
        if (channel === 'claudeHome.subagents') return Promise.resolve({ ok: true, value: files })
        if (channel === 'claudeHome.hiddenSubagents') return Promise.resolve({ ok: true, value: { sessions: { [S7]: ['toolu_gone'] } } })
        if (channel === 'claudeHome.sessions') return Promise.resolve({ ok: true, value: { live: [], history: [] } })
        if (channel === 'claudeHome.live') return Promise.resolve({ ok: true, value: { live: [] } })
        return Promise.resolve({ ok: true, value: {} })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    const view = render(<SubagentsRail projectId={projectId} nodeId="n-rail" sessionId={null} claudeSessionId={S7} />)
    await vi.waitFor(() => expect(screen.getAllByTestId('subagents-rail-hide').length).toBeGreaterThan(0))
    expect(screen.getByTestId('subagents-rail-show-hidden').textContent).toBe('Show hidden Subagents (1)')
    view.unmount()
    screenLevel.readOnly = 'Mini gives this Machine read-only access'
    render(<SubagentsRail projectId={projectId} nodeId="n-rail" sessionId={null} claudeSessionId={S7} />)
    await vi.waitFor(() => expect(screen.getAllByTestId('subagents-rail-row').length).toBeGreaterThan(0))
    expect(screen.queryByTestId('subagents-rail-hide')).toBeNull()
    expect(screen.queryByTestId('subagents-rail-hide-finished')).toBeNull()
    expect(screen.queryByTestId('subagents-rail-show-hidden')).toBeNull()
  })

  it('leaves hidden entries out of the tree; a hidden entry\'s own Subagents take its place', () => {
    const tree = settled([sub('fin', 'done', 1000, [sub('fin-run', 'running', 1100, [sub('deep', 'done', 1200)])]), sub('other', 'running', 2000)])
    expect(withoutHidden(tree, new Set())).toBe(tree)
    expect(withoutHidden(tree, new Set(['unknown']))).toBe(tree)
    const shown = withoutHidden(tree, new Set(['fin', 'other']))
    expect(flattenSubagents(shown).map(({ id, depth }) => [id, depth])).toEqual([
      ['fin-run', 1],
      ['deep', 2],
    ])
    // Hidden on the Canvas too: buildSubagentNodes gets the tree without them.
    const nodes = buildSubagentNodes('p-hidden', layoutWith(session), trees([...withoutHidden(tree7(RUNNING_AT), new Set(['toolu_01S7AGENT1XXXXXXXXXXXXXX']))]), {})
    expect(nodes.map((each) => each.id)).toEqual([anchorNodeId(S7), `subagent:${S7}/toolu_01S7AGENT2XXXXXXXXXXXXXX`, `subagent:${S7}/done:session`])
  })
})

describe('the Subagent row of a transcript', () => {
  it('shows the type of a `worfy` plugin Subagent without the plugin, the full type in the tooltip', () => {
    render(
      <Transcript
        events={[
          { type: 'subagent', phase: 'started', taskId: 'k1', toolUseId: null, description: 'impl-10', subagentType: 'worfy:implementer', status: null, summary: null },
          { type: 'subagent', phase: 'started', taskId: 'k2', toolUseId: null, description: 'map', subagentType: 'scout', status: null, summary: null },
        ]}
      />,
    )
    expect(screen.getAllByTestId('transcript-subagent-type').map((type) => [type.textContent, type.title])).toEqual([
      ['implementer', 'worfy:implementer'],
      ['scout', 'scout'],
    ])
  })
})

// worfy-stuck-agents ticket 04: a running Subagent of Claude Code whose file has not changed for 10 minutes or more says
// so on its Node and in the rail; a Codex Subagent has no file and no mark.
describe('a quiet Subagent', () => {
  const START = Date.parse('2026-06-01T10:00:05.000Z')
  const NOW = START + 52 * 60_000
  /** Session 7777 at RUNNING_AT, impl-08's file last changed 21 minutes before NOW, the scout's 9 minutes before. */
  const quiet7 = () => tree7(RUNNING_AT, undefined, { a3000000000000286: NOW - 21 * 60_000, a4000000000000286: NOW - 9 * 60_000 })
  /** A running Subagent of a Codex Session, as main builds it from Codex's threads: no file, so no change time. */
  const codex: SubagentInfo = {
    id: 'agent:thr-ada',
    agentId: 'thr-ada',
    toolUseId: null,
    parentAgentId: null,
    name: 'Ada',
    subagentType: 'explorer',
    model: null,
    description: null,
    status: 'running',
    background: true,
    startedAt: START,
    durationMs: null,
    summary: null,
    verdict: null,
    depth: 1,
    transcript: false,
    children: [],
  }

  // The mark has an element of its own on the Node's last line, not in the header's status chip: the header of a Node
  // 260 px wide cut the name to one letter next to `running 52m 00s · quiet 21 min` (rework of PR #1953).
  it('the Node of a quiet Subagent shows `quiet N min` on its last line, outside the header, and the mark goes on with the clock', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
    renderNode(dataOf('AGENT1XXXXXXXXXXXXXX', quiet7()))
    expect(screen.getByTestId('subagent-node').dataset.status).toBe('running')
    expect(screen.getByTestId('subagent-status').textContent).toBe('running 52m 00s')
    const mark = screen.getByTestId('subagent-quiet')
    expect(mark.textContent).toBe('quiet 21 min')
    expect(mark.parentElement).toBe(screen.getByTestId('subagent-summary'))
    expect(mark.parentElement?.contains(screen.getByTestId('subagent-name'))).toBe(false)
    act(() => vi.advanceTimersByTime(60_000))
    expect(screen.getByTestId('subagent-status').textContent).toBe('running 53m 00s')
    expect(screen.getByTestId('subagent-quiet').textContent).toBe('quiet 22 min')
  })

  it('the Node of a Subagent quiet for 9 minutes, and of a Codex Subagent, shows no mark', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
    renderNode(dataOf('AGENT2XXXXXXXXXXXXXX', quiet7()), 'scout')
    expect(screen.getByTestId('subagent-status').textContent).toBe('running 51m 45s')
    expect(screen.queryByTestId('subagent-quiet')).toBeNull()
    cleanup()
    renderNode(dataOf('thr-ada', [codex]), 'codex')
    expect(screen.getByTestId('subagent-status').textContent).toBe('running 52m 00s')
    expect(screen.queryByTestId('subagent-quiet')).toBeNull()
  })

  // In the rail the mark takes a line of its own under the name: next to the time it pushed the name out of a row and the
  // chip against Hide (rework of PR #1953). jsdom lays nothing out, so the test holds the styles that make the second line.
  it('the rail shows the same mark on the quiet Subagent only, on a line of its own under the name', () => {
    render(<SubagentsList tree={[...quiet7(), codex]} now={NOW} onOpen={() => undefined} sessionKey="list-quiet" onHide={() => undefined} />)
    const rows = screen.getAllByTestId('subagents-rail-row')
    expect(
      rows.map((row) => [row.dataset.subagentId, within(row).getByTestId('subagents-rail-status').textContent, within(row).queryByTestId('subagents-rail-quiet')?.textContent ?? null]),
    ).toEqual([
      ['a3000000000000286', 'running 52m 00s', 'quiet 21 min'],
      ['a4000000000000286', 'running 51m 45s', null],
      ['thr-ada', 'running 52m 00s', null],
    ])
    const [quietRow, calmRow] = rows as [HTMLElement, HTMLElement]
    const mark = within(quietRow).getByTestId('subagents-rail-quiet-line')
    expect(mark.contains(within(quietRow).getByTestId('subagents-rail-quiet'))).toBe(true)
    // The row wraps and the mark's line is as wide as the row: it starts a line of its own after the name and the chips.
    expect(quietRow.style.flexWrap).toBe('wrap')
    expect(mark.style.flexBasis).toBe('100%')
    expect(calmRow.style.flexWrap).toBe('')
    // The name and the status chip come first, and Hide stays outside the row.
    const order = Array.from(quietRow.children)
    expect(order.indexOf(within(quietRow).getByTestId('subagents-rail-name'))).toBeLessThan(order.indexOf(mark))
    expect(order.indexOf(within(quietRow).getByTestId('subagents-rail-status'))).toBeLessThan(order.indexOf(mark))
    expect(quietRow.contains(within(quietRow.parentElement as HTMLElement).getByTestId('subagents-rail-hide'))).toBe(false)
  })
})

// worfy-agent-activity ticket 04: what a working Subagent does now, on its Node, in the rail and on its row of the transcript.
// The line comes from the Session's live events (src/renderer/session/agent-status.ts): a Claude Code Subagent's steps are
// the `tool_use` and `tool_result` events whose `parentToolUseId` is its Agent call, in the background too; a Codex
// Subagent's are its thread's items, which main gives with the thread's id as `parentToolUseId` (codex/items.ts, follow).
describe('the status line of a working Subagent', () => {
  const T0 = Date.parse('2026-12-04T10:00:00.000Z')
  let count = 0
  /** A Session of its own for each test: the store of live events is the window's. */
  const newSession = (): string => `line-${String((count += 1))}-${Math.random().toString(36).slice(2)}`
  const send = (sessionId: string, at: number, ...events: AgentEvent[]) => act(() => events.forEach((event) => acceptAgentEvent({ sessionId, event: { ...event, at } })))
  const logOf = (sessionId: string): readonly AgentEvent[] => useSessionLogs.getState().logs[sessionId]?.events ?? []
  /** The Node data of the Subagent `key` of the live Session `sessionId`, its tree built from the Session's events; the done ones shown. */
  const liveData = (sessionId: string, key: string, tree: readonly SubagentInfo[] = treeOf(undefined, logOf(sessionId))): SubagentNodeData => {
    const sessionNode = node({ id: `session:${sessionId}`, kind: 'session', data: { sessionId } })
    const projectId = `p-${sessionId}`
    const shown = { [`${projectId}|${sessionId}|session`]: true }
    const found = buildSubagentNodes(projectId, layoutWith(sessionNode), new Map([[sessionId, tree]]), shown).find((each) => each.id.endsWith(key))
    return found!.data.node.data as SubagentNodeData
  }
  const nodeOf = (data: SubagentNodeData, id = 'line-node') =>
    ({ id, data: { node: { id, kind: 'subagent', data } }, selected: false }) as unknown as CanvasNodeProps
  const agentCall = (id: string, input: Record<string, unknown>): AgentEvent => ({ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'scout', description: 'Map the code', ...input }, parentToolUseId: null })
  const started = (taskId: string, toolUseId: string, isBackgrounded: boolean): AgentEvent => ({
    type: 'subagent',
    phase: 'started',
    taskId,
    toolUseId,
    description: 'Map the code',
    subagentType: 'scout',
    status: null,
    summary: null,
    isBackgrounded,
    taskType: 'local_agent',
  })
  const finished = (taskId: string, toolUseId: string): AgentEvent => ({ type: 'subagent', phase: 'finished', taskId, toolUseId, description: null, subagentType: null, status: 'completed', summary: 'Mapped it', taskType: 'local_agent' })
  const step = (id: string, parent: string, name: string, input: Record<string, unknown>): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: parent })
  const answer = (id: string, parent: string | null, content = 'ok'): AgentEvent => ({ type: 'tool_result', toolUseId: id, content, isError: false, parentToolUseId: parent })
  const turnEnd: AgentEvent = {
    type: 'result',
    subtype: 'success',
    isError: false,
    error: null,
    text: 'Started it',
    costUsd: 0,
    durationMs: 1000,
    numTurns: 1,
    usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    terminalReason: 'completed',
    interrupted: false,
  }
  const LONG = 'pnpm vitest --project node test/unit/a-test-file-with-a-name-long-enough-to-be-cut.test.ts'

  it('a live Subagent starts and ends when its events came, and the same event told again moves neither time', () => {
    const call = agentCall('toolu_times', {})
    const start = started('a-times', 'toolu_times', true)
    const end = finished('a-times', 'toolu_times')
    const at = (event: AgentEvent, seconds: number): AgentEvent => ({ ...event, at: T0 + seconds * 1000 })
    const [info] = treeOf(undefined, [at(call, 0), at(start, 1), at(end, 60), at(call, 300), at(start, 301), at(end, 360)])
    expect(info).toMatchObject({ status: 'done', startedAt: T0, durationMs: 60_000 })
  })

  it('a foreground Subagent of Claude Code: its Node says what it does now and for how long; once it ended, the Node is as before', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 3000)
    const sessionId = newSession()
    send(sessionId, T0, agentCall('toolu_fg', {}), started('a-fg', 'toolu_fg', false))
    send(sessionId, T0 + 1000, step('toolu_read', 'toolu_fg', 'Read', { file_path: '/repo/src/deep/folder/notes.md' }))
    const view = render(<ReactFlowProvider><SubagentNode {...nodeOf(liveData(sessionId, 'toolu_fg'))} /></ReactFlowProvider>)
    const line = screen.getByTestId('subagent-line')
    expect(line.parentElement).toBe(screen.getByTestId('subagent-summary'))
    expect(screen.getByTestId('subagent-line-text').textContent).toBe('Reading notes.md')
    expect(screen.getByTestId('subagent-line-time').textContent).toBe('· 2 s')
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByTestId('subagent-line-time').textContent).toBe('· 4 s')
    // Its call answered: «Thinking…» from that answer until the next step.
    send(sessionId, T0 + 5000, answer('toolu_read', 'toolu_fg'))
    expect(screen.getByTestId('subagent-line-text').textContent).toBe('Thinking…')
    expect(screen.getByTestId('subagent-line-time').textContent).toBe('· 0 s')
    // It ended: no line, and the Node shows its answer as it did before the line.
    send(sessionId, T0 + 6000, answer('toolu_fg', null, 'Mapped it'), finished('a-fg', 'toolu_fg'))
    view.rerender(<ReactFlowProvider><SubagentNode {...nodeOf(liveData(sessionId, 'toolu_fg'))} /></ReactFlowProvider>)
    expect(screen.getByTestId('subagent-node').dataset.status).toBe('done')
    expect(screen.queryByTestId('subagent-line')).toBeNull()
    expect(screen.getByTestId('subagent-summary').textContent).toBe('Mapped it')
  })

  it('a background Subagent of Claude Code keeps its line after the call\'s answer and the end of the turn; a long command is cut to 48 characters', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 10_000)
    const sessionId = newSession()
    send(sessionId, T0, agentCall('toolu_bg', { run_in_background: true }), started('a-bg', 'toolu_bg', true))
    send(sessionId, T0 + 100, answer('toolu_bg', null, 'Async agent launched successfully.'), turnEnd)
    send(sessionId, T0 + 4000, step('toolu_bash', 'toolu_bg', 'Bash', { command: LONG }))
    render(<ReactFlowProvider><SubagentNode {...nodeOf(liveData(sessionId, 'toolu_bg'))} /></ReactFlowProvider>)
    expect(screen.getByTestId('subagent-node').dataset.status).toBe('running')
    const text = screen.getByTestId('subagent-line-text').textContent ?? ''
    expect(text).toBe(`Running ${LONG.slice(0, 47)}…`)
    expect(text.length - 'Running '.length).toBe(48)
    // The whole line is in the tooltip; the Node cuts it to its width.
    expect(screen.getByTestId('subagent-line').title).toBe(text)
    expect(screen.getByTestId('subagent-line-time').textContent).toBe('· 6 s')
  })

  it('a Codex Subagent: its thread\'s items name its line, by the thread\'s id', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 61_000)
    const sessionId = newSession()
    const codex: SubagentInfo = {
      id: 'agent:thr-ada',
      agentId: 'thr-ada',
      toolUseId: null,
      parentAgentId: null,
      name: 'Ada',
      subagentType: 'explorer',
      model: null,
      description: 'Look around',
      status: 'running',
      background: true,
      startedAt: T0,
      durationMs: null,
      summary: null,
      verdict: null,
      depth: 1,
      transcript: false,
      children: [],
    }
    send(sessionId, T0 + 1000, step('exec-1', 'thr-ada', 'commandExecution', { command: '/bin/zsh -lc ls', cwd: '/repo' }))
    render(<ReactFlowProvider><SubagentNode {...nodeOf(liveData(sessionId, 'thr-ada', [codex]))} /></ReactFlowProvider>)
    expect(screen.getByTestId('subagent-line-text').textContent).toBe('Running /bin/zsh -lc ls')
    expect(screen.getByTestId('subagent-line-time').textContent).toBe('· 1 min')
    cleanup()
    // Ended, by its tree: no line, though its last step's answer never came.
    render(<ReactFlowProvider><SubagentNode {...nodeOf(liveData(sessionId, 'thr-ada', [{ ...codex, status: 'done', durationMs: 5000 }]))} /></ReactFlowProvider>)
    expect(screen.queryByTestId('subagent-line')).toBeNull()
    expect(screen.getByTestId('subagent-summary').textContent).toBe('Look around')
  })

  it('a Subagent of a Session worfy does not hold has no line, as before', () => {
    renderNode(dataOf('AGENT1XXXXXXXXXXXXXX'))
    expect(screen.getByTestId('subagent-node').dataset.status).toBe('running')
    expect(screen.queryByTestId('subagent-line')).toBeNull()
  })

  // A Linked machine gets the Session's events on `agent.event` like a window of this Machine (src/main/link/ipc-adapter.ts:
  // `project` events reach it), and the answer of `claudeHome.subagents` (here with no files yet) unchanged: the rail draws
  // the line from the events, and a step's line is as short there as here.
  it('the rail: the line under the running Subagent\'s name, from the live events alone, as on a Linked machine; none once it ended', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 2000)
    const sessionId = newSession()
    const root = '/Users/test/projects/agents'
    const projectId = `agents-${sessionId}`
    screenLevel.projects = { projects: [{ id: projectId, path: root }] }
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string) => {
        if (channel === 'claudeHome.subagents' || channel === 'claudeHome.watchSubagents') return Promise.resolve({ ok: true, value: { found: false, signals: [], files: [] } })
        if (channel === 'claudeHome.hiddenSubagents') return Promise.resolve({ ok: true, value: { sessions: {} } })
        if (channel === 'claudeHome.sessions') return Promise.resolve({ ok: true, value: { live: [], history: [] } })
        return Promise.resolve({ ok: true, value: {} })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    send(sessionId, T0, agentCall('toolu_rail', {}), started('a-rail', 'toolu_rail', false))
    send(sessionId, T0 + 1000, step('toolu_cmd', 'toolu_rail', 'Bash', { command: LONG }))
    render(<SubagentsRail projectId={projectId} nodeId="n-line" sessionId={null} claudeSessionId={sessionId} />)
    const row = screen.getByTestId('subagents-rail-row')
    expect(row.dataset.status).toBe('running')
    const line = within(row).getByTestId('subagents-rail-line')
    expect(within(line).getByTestId('subagents-rail-step-text').textContent).toBe(`Running ${LONG.slice(0, 47)}…`)
    expect(within(line).getByTestId('subagents-rail-step-time').textContent).toBe('· 1 s')
    // A line of its own under the name, as the quiet mark's (jsdom lays nothing out: the styles that make it).
    expect(row.style.flexWrap).toBe('wrap')
    expect(line.style.flexBasis).toBe('100%')
    send(sessionId, T0 + 3000, answer('toolu_cmd', 'toolu_rail'), answer('toolu_rail', null, 'Done'), finished('a-rail', 'toolu_rail'))
    expect(screen.queryByTestId('subagents-rail-line')).toBeNull()
  })

  // A live Codex Session sends no «Subagent ended» event: the thread's line (its last step, or «Thinking…» after it)
  // stays in the Session's status until the parent's turn ends. Only the tree's status takes it off the rail.
  it('the rail: a Codex Subagent the tree says is done shows no line, though a step of its thread came; a running one beside it does', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 3000)
    const sessionId = newSession()
    const root = '/Users/test/projects/agents'
    const projectId = `agents-${sessionId}`
    const codex = (thread: string, status: SubagentInfo['status']): SubagentInfo => ({
      id: `agent:${thread}`,
      agentId: thread,
      toolUseId: null,
      parentAgentId: null,
      name: thread,
      subagentType: 'explorer',
      model: null,
      description: null,
      status,
      background: true,
      startedAt: T0,
      durationMs: status === 'running' ? null : 2000,
      summary: null,
      verdict: null,
      depth: 1,
      transcript: false,
      children: [],
    })
    screenLevel.projects = { projects: [{ id: projectId, path: root }] }
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string) => {
        if (channel === 'claudeHome.subagents' || channel === 'claudeHome.watchSubagents')
          return Promise.resolve({ ok: true, value: { found: true, signals: [], files: [], tree: [codex('thr-ada', 'done'), codex('thr-bea', 'running')] } })
        if (channel === 'claudeHome.hiddenSubagents') return Promise.resolve({ ok: true, value: { sessions: {} } })
        if (channel === 'claudeHome.sessions') return Promise.resolve({ ok: true, value: { live: [], history: [] } })
        return Promise.resolve({ ok: true, value: {} })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    send(sessionId, T0 + 1000, step('exec-ada', 'thr-ada', 'commandExecution', { command: 'ls docs' }), step('exec-bea', 'thr-bea', 'commandExecution', { command: 'ls src' }))
    render(<SubagentsRail projectId={projectId} nodeId="n-codex-line" sessionId={null} claudeSessionId={sessionId} />)
    await act(async () => {
      await vi.waitFor(() => expect(screen.getAllByTestId('subagents-rail-row').some((row) => row.dataset.subagentId === 'thr-bea')).toBe(true))
    })
    const lineOf = (thread: string) => {
      const row = screen.getAllByTestId('subagents-rail-row').find((each) => each.dataset.subagentId === thread)!
      return within(row).queryByTestId('subagents-rail-step-text')?.textContent ?? null
    }
    expect(lineOf('thr-bea')).toBe('Running ls src')
    // Its tree says done: the group of finished ones holds it, opened here, and its row has no line.
    fireEvent.click(screen.getByTestId('subagents-rail-done'))
    expect(lineOf('thr-ada')).toBeNull()
    // The steps kept of it go with it (worfy-agent-activity ticket 05): a live Codex Session sends no end of a Subagent.
    const steps = useSessionLogs.getState().logs[sessionId]?.steps ?? {}
    expect(Object.keys(steps)).toEqual(['thr-bea'])
  })

  it('a closed Session lets its lines go; resumed, it has them again', () => {
    const sessionId = newSession()
    const log = () => useSessionLogs.getState().logs[sessionId]
    send(sessionId, T0, step('exec-1', 'thr-cy', 'commandExecution', { command: 'ls' }))
    const before = trackedLineSessions()
    expect(subagentLinesOf(sessionId, log()).get('thr-cy')?.text).toBe('Running ls')
    expect(trackedLineSessions()).toBe(before + 1)
    send(sessionId, T0 + 1000, { type: 'state', state: 'closed', error: null })
    expect(subagentLinesOf(sessionId, log()).size).toBe(0)
    expect(trackedLineSessions()).toBe(before)
    send(sessionId, T0 + 2000, step('exec-2', 'thr-cy', 'commandExecution', { command: 'pwd' }))
    expect(subagentLinesOf(sessionId, log()).get('thr-cy')?.text).toBe('Running pwd')
  })

  it('the transcript: a Codex Subagent\'s row of the history is found by its thread (the task\'s id) and gets its line', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 2000)
    // As src/main/vendors/codex/history.ts gives a subAgentActivity: the task is the thread, the call is the item.
    const events: AgentEvent[] = [
      { type: 'subagent', phase: 'started', taskId: 'thr-cy', toolUseId: 'call_activity_1', description: 'cy', subagentType: null, status: null, summary: null, at: T0 },
      { ...step('exec-cy', 'thr-cy', 'commandExecution', { command: 'ls' }), at: T0 + 1000 },
    ]
    render(<Transcript events={events} sessionId="tr-codex" />)
    expect(within(screen.getByTestId('transcript-subagent')).getByTestId('transcript-subagent-line-text').textContent).toBe('Running ls')
  })

  it('the transcript: the row of a working Subagent shows its line in place of «running»; once it ended, as before', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 3000)
    const events: AgentEvent[] = [
      { ...agentCall('toolu_tr', {}), at: T0 },
      { ...started('a-tr', 'toolu_tr', false), at: T0 },
      { ...step('toolu_grep', 'toolu_tr', 'Grep', { pattern: 'statusTracker' }), at: T0 + 1000 },
    ]
    const view = render(<Transcript events={events} sessionId="tr-live" />)
    const row = screen.getByTestId('tool-call')
    expect(within(row).getByTestId('transcript-subagent-line-text').textContent).toBe('Searching the files for “statusTracker”')
    expect(within(row).getByTestId('transcript-subagent-line-time').textContent).toBe('· 2 s')
    view.rerender(<Transcript events={[...events, { ...answer('toolu_grep', 'toolu_tr'), at: T0 + 2000 }, { ...answer('toolu_tr', null, 'Mapped it'), at: T0 + 2500 }, { ...finished('a-tr', 'toolu_tr'), at: T0 + 2500 }]} sessionId="tr-live" />)
    expect(screen.queryByTestId('transcript-subagent-line')).toBeNull()
    expect(within(screen.getByTestId('tool-call')).getByText('completed')).toBeTruthy()
  })

  it('the transcript: a Subagent row whose call is not among the events gets its line too; a Bash task of a Subagent (local_bash) and a transcript read from a file get none', () => {
    const events: AgentEvent[] = [
      { ...started('a-row', 'toolu_row', false), at: T0 },
      { ...step('toolu_write', 'toolu_row', 'Write', { file_path: '/repo/docs/plan.md', content: 'x' }), at: T0 + 1000 },
      // Claude Code makes a task of a Subagent's Bash call that runs ~3 s or longer (ticket 01): not a Subagent.
      { type: 'subagent', phase: 'started', taskId: 'b-bash', toolUseId: 'toolu_bash_task', description: 'sleep 3', subagentType: null, status: null, summary: null, taskType: 'local_bash', at: T0 + 1100 },
      { ...step('toolu_bash_task', 'toolu_row', 'Bash', { command: 'sleep 3' }), at: T0 + 1000 },
    ]
    render(<Transcript events={events} sessionId="tr-row" />)
    // The Bash task gives no row of its own (worfy-agent-activity ticket 05).
    const rows = screen.getAllByTestId('transcript-subagent')
    expect(rows).toHaveLength(1)
    expect(within(rows[0]!).getByTestId('transcript-subagent-line-text').textContent).toBe('Running sleep 3')
    cleanup()
    render(<Transcript events={events} sessionId={null} />)
    expect(screen.queryByTestId('transcript-subagent-line')).toBeNull()
  })
})
