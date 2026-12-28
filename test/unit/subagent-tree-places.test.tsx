// The places of the Subagent trees on the Canvas (worfy-polish ticket 520): the search from the near to the far
// (src/shared/layout/free-place.ts, rightDownShift) and the trees a change does not reach
// (src/renderer/canvas/sources/subagents.ts) give the places the search over every pair of shifts gave, for far less work.
import { describe, expect, it, vi } from 'vitest'
import { buildSubagentNodes, clearShift, placeSubagents, treeBlock, type Offset } from '../../src/renderer/canvas/sources/subagents'
import { rightDownShift, rightDownShiftHolds, type Rect } from '../../src/shared/layout/free-place'
import type { Layout, LayoutNode } from '../../src/shared/layout/types'
import type { SubagentInfo } from '../../src/shared/transcript/subagents'
import { ms } from '../time-scale'

const CLEARANCE = 24

/** clearShift as it was before ticket 520, word for word but for `pairs`, which counts the pairs of rectangles it compares. */
function previousClearShift(moving: readonly Rect[], around: readonly Rect[], pairs: { count: number } = { count: 0 }): Offset {
  const none = { dx: 0, dy: 0 }
  if (moving.length === 0 || around.length === 0) return none
  const covers = ({ dx, dy }: Offset) =>
    moving.some((rect) =>
      around.some((other) => {
        pairs.count += 1
        return (
          rect.x + dx < other.x + other.w + CLEARANCE &&
          other.x < rect.x + dx + rect.w + CLEARANCE &&
          rect.y + dy < other.y + other.h + CLEARANCE &&
          other.y < rect.y + dy + rect.h + CLEARANCE
        )
      }),
    )
  if (!covers(none)) return none
  const left = Math.min(...moving.map((rect) => rect.x))
  const top = Math.min(...moving.map((rect) => rect.y))
  const xs = [0, ...around.map((other) => other.x + other.w + CLEARANCE - left).filter((dx) => dx > 0)]
  const ys = [0, ...around.map((other) => other.y + other.h + CLEARANCE - top).filter((dy) => dy > 0)]
  const shifts = xs.flatMap((dx) => ys.map((dy) => ({ dx, dy }))).sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy) || a.dx - b.dx)
  return shifts.find((shift) => !covers(shift)) ?? { dx: Math.max(...xs), dy: 0 }
}

/** A small deterministic random source, so a failure can be replayed. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

const node = (fields: Partial<LayoutNode> & Pick<LayoutNode, 'id' | 'kind'>): LayoutNode => ({ x: 0, y: 0, w: 300, h: 120, hidden: false, locked: false, pinned: false, tags: [], data: {}, ...fields })
const agent = (id: string, status: 'running' | 'done' = 'running', children: SubagentInfo[] = []): SubagentInfo => ({ id, status, children, description: id }) as unknown as SubagentInfo
const layoutOf = (nodes: readonly LayoutNode[]): Layout => ({ nodes: [...nodes], viewport: { x: 0, y: 0, zoom: 1 } })
type Trees = ReadonlyMap<string, readonly SubagentInfo[]>
const FOLDED = {}
let projects = 0
/** A Project of its own for each use, a repeated run of a test too: the source keeps its last build per Project. */
const newProject = (): string => `project-${(projects += 1)}`

/** What the search of each tree is asked, and the places it gives with `search`, in the order of the Layout's Sessions. */
function placedWith(nodes: readonly LayoutNode[], trees: Trees, search: (moving: readonly Rect[], around: readonly Rect[]) => Offset): { id: string; position: { x: number; y: number } }[] {
  const taken: Rect[] = [...nodes]
  return nodes.flatMap((session) => {
    const tree = trees.get(session.data.sessionId as string)
    if (tree === undefined || tree.length === 0) return []
    const places = placeSubagents({ sessionId: session.data.sessionId as string, sessionWidth: session.w, tree, expanded: () => false })
    const around = taken.map((other) => ({ x: other.x - session.x, y: other.y - session.y, w: other.w, h: other.h }))
    const { dx, dy } = search(places.filter((place) => place.key !== 'anchor'), around)
    const placed = places.map((place) => (place.key === 'anchor' ? place : { ...place, x: place.x + dx, y: place.y + dy }))
    const block = treeBlock(placed)
    if (block !== null) taken.push({ ...block, x: session.x + block.x, y: session.y + block.y })
    return placed.map((place) => ({ id: place.id, position: { x: place.x, y: place.y } }))
  })
}

/** `sessions` Sessions with 5 running Subagents each among `cards` Cards, in a grid 12 wide with gaps of 40, and one Card far away. */
function plane(sessions: number, cards: number) {
  const step = Math.floor((sessions + cards) / sessions)
  const grid = Array.from({ length: sessions + cards }, (_, n) => {
    const at = { x: (n % 12) * 340, y: Math.floor(n / 12) * 160 }
    return n % step === 0 && n / step < sessions ? node({ id: `session:${n}`, kind: 'session', data: { sessionId: `s${n}` }, ...at }) : node({ id: `card:${n}`, kind: 'card', ...at })
  })
  const trees = new Map(grid.filter((each) => each.kind === 'session').map((each) => [each.data.sessionId as string, [1, 2, 3, 4, 5].map((k) => agent(`${each.id}-${k}`))]))
  return { trees, nodes: (farX: number) => [...grid, node({ id: 'card:far', kind: 'card', x: farX, y: 90_000 })] }
}

/** How many distances `work` counts. */
function distances(work: () => void): number {
  const hypot = vi.spyOn(Math, 'hypot')
  try {
    work()
    return hypot.mock.calls.length
  } finally {
    hypot.mockRestore()
  }
}

describe('the place of one tree', () => {
  it('is the one of the search over every pair of shifts, to the bit, on 3000 random layouts', () => {
    const next = random(520)
    let shifted = 0
    for (let round = 0; round < 3000; round += 1) {
      // Whole numbers, quarters, and numbers with no short form, where a sum is rounded.
      const kind = round % 3
      const value = (range: number): number => (kind === 0 ? Math.round(next() * range) : kind === 1 ? Math.round(next() * range * 4) / 4 : next() * range)
      const spread = 400 + next() * 3000
      const around: Rect[] =
        round % 5 === 0
          ? // A grid: many Nodes share an edge, so many shifts are the same one.
            Array.from({ length: 10 + Math.floor(next() * 40) }, (_, n) => ({ x: (n % 6) * 340 - 340, y: Math.floor(n / 6) * 160 - 160, w: 300, h: 120 }))
          : round % 5 === 1
            ? // Squares in a square grid with holes: a shift and its mirror are as near as each other.
              Array.from({ length: 49 }, (_, n) => ({ x: (n % 7) * 150, y: Math.floor(n / 7) * 150, w: 100, h: 100 })).filter((_, n) => n === 0 || next() < 0.7)
            : Array.from({ length: 1 + Math.floor(next() * 50) }, () => ({ x: value(spread) - spread / 3, y: value(spread) - spread / 3, w: 20 + value(400), h: 20 + value(300) }))
      const [x, y] = round % 5 === 0 ? [356, 0] : [value(600) - 300, value(600) - 300]
      const moving =
        round % 5 === 1
          ? [{ x: 0, y: 0, w: 100, h: 100 }]
          : Array.from({ length: 1 + Math.floor(next() * 6) }, (_, n) => ({ x: x + (n % 4 === 3 ? 316 : 0), y: y + n * 96, w: 260, h: 84 }))
      const expected = previousClearShift(moving, around)
      const shift = clearShift(moving, around)
      expect([Object.is(shift.dx, expected.dx), Object.is(shift.dy, expected.dy)], `round ${round}: ${JSON.stringify({ shift, expected })}`).toEqual([true, true])
      if (shift.dx !== 0 && shift.dy !== 0) shifted += 1
    }
    // The layouts are not all easy ones: some shifts go both right and down.
    expect(shifted).toBeGreaterThan(100)
  }, ms(120_000))
})

describe('a place taken again after a change', () => {
  // With fractional coordinates rounding may leave every candidate too close. The answer is then the one right of all
  // obstacles, and one that comes far away gives another. (A tree of worfy begins at the top edge 0, where a shift down is exact: it has none.)
  it('is the one of a search from nothing with fractional coordinates, also after one that found no clear shift', () => {
    const next = random(432)
    let fallbacks = 0
    let held = 0
    for (let round = 0; round < 20_000; round += 1) {
      const value = (range: number): number => next() * range * Math.LN2
      const moving: Rect[] = [{ x: -value(300), y: -value(300), w: 260, h: 84 }]
      const near: Rect = { x: -value(300), y: -value(300), w: 300 + value(100), h: 300 + value(100) }
      const far = (): Rect => ({ x: 3000 + value(1000), y: 3000 + value(1000), w: 300, h: 120 })
      const around = round % 2 === 0 ? [near] : [near, far()]
      const shift = clearShift(moving, around)
      if (shift.fallback === true) fallbacks += 1
      const comes = far()
      if (!rightDownShiftHolds(moving, shift, [comes], CLEARANCE)) continue
      held += 1
      const { dx, dy } = previousClearShift(moving, [...around, comes])
      expect([shift.dx, shift.dy], `round ${round}`).toEqual([dx, dy])
    }
    expect(fallbacks).toBeGreaterThan(20)
    expect(held).toBeGreaterThan(10_000)
  })
})

describe('the places of every tree', () => {
  it('stay those of a full search after each of 1500 random changes', () => {
    const next = random(59)
    const whole = (range: number): number => Math.round(next() * range)
    let changes = 0
    for (let board = 0; board < 50; board += 1) {
      const project = newProject()
      let nodes: LayoutNode[] = Array.from({ length: 8 + whole(20) }, (_, n) =>
        node({ id: `n${n}`, x: whole(2400), y: whole(1800), w: 200 + whole(200), h: 80 + whole(200), ...(n % 3 === 0 ? { kind: 'session', data: { sessionId: `s${n}` } } : { kind: 'card' }) }),
      )
      const trees = new Map<string, SubagentInfo[]>(nodes.flatMap((each) => (each.kind === 'session' ? [[each.data.sessionId as string, [agent(`${each.id}-0`)]] as const] : [])))
      for (let change = 0; change < 30; change += 1) {
        changes += 1
        const at = whole(nodes.length - 1)
        const pick = next()
        const far = next() < 0.3 ? 20_000 : 0
        if (pick < 0.5) nodes = nodes.map((each, index) => (index === at ? { ...each, x: whole(2400) + far, y: whole(1800) + (next() < 0.5 ? far : 0) } : each))
        else if (pick < 0.6) nodes = [...nodes, node({ id: `new${change}`, kind: 'card', x: whole(2400) + far, y: whole(1800) })]
        else if (pick < 0.7 && nodes[at]!.kind === 'card') nodes = nodes.filter((_, index) => index !== at)
        else {
          const ids = [...trees.keys()]
          const id = ids[whole(ids.length - 1)]!
          trees.set(id, Array.from({ length: whole(5) }, (_, n) => agent(`${id}-${n}`, next() < 0.3 ? 'done' : 'running', next() < 0.2 ? [agent(`${id}-${n}-child`)] : [])))
        }
        const built = buildSubagentNodes(project, layoutOf(nodes), new Map(trees), FOLDED)
        expect(built.map(({ id, position }) => ({ id, position })), `board ${board}, change ${change}`).toEqual(placedWith(nodes, trees, previousClearShift))
      }
    }
    expect(changes).toBe(1500)
  }, ms(120_000))
})

describe('the work for 30 Sessions and 90 Cards', () => {
  const { trees, nodes } = plane(30, 90)
  const previousWork = (): { distances: number; pairs: number } => {
    const pairs = { count: 0 }
    return { distances: distances(() => void placedWith(nodes(90_000), trees, (moving, around) => previousClearShift(moving, around, pairs))), pairs: pairs.count }
  }

  it('is at least 20 times less for every tree searched, in distances and in pairs of rectangles compared', () => {
    const before = previousWork()
    let pairs = 0
    let places: unknown
    const now = distances(() => {
      places = placedWith(nodes(90_000), trees, (moving, around) => rightDownShift(moving, around, CLEARANCE, (count) => (pairs += count)))
    })
    expect(places).toEqual(placedWith(nodes(90_000), trees, previousClearShift))
    // Both counts are wired: the search has work to do here.
    expect(now).toBeGreaterThan(0)
    expect(pairs).toBeGreaterThan(0)
    expect(now * 20).toBeLessThanOrEqual(before.distances)
    expect(pairs * 20).toBeLessThanOrEqual(before.pairs)
  })

  it('passes a tall Node at once, however many places the other Nodes name along it', () => {
    const tree: Rect[] = [0, 1, 2, 3, 4].map((n) => ({ x: 356, y: n * 96, w: 260, h: 84 }))
    const tall: Rect = { x: 300, y: 0, w: 900, h: 4000 }
    const beside: Rect[] = Array.from({ length: 300 }, (_, n) => ({ x: 2000 + (n % 12) * 340, y: Math.floor(n / 12) * 160 + ((n * 37) % 100), w: 300, h: 120 }))
    let shift: Offset | undefined
    const count = distances(() => {
      shift = clearShift(tree, [...beside, tall])
    })
    expect(shift).toEqual(previousClearShift(tree, [...beside, tall]))
    // Without passing it: one distance for each of the almost 300 lower edges beside it.
    expect(count).toBeLessThanOrEqual(10)
  })

  it('is no search at all when a Card far away moves: every Node stays the same object', () => {
    const project = newProject()
    const first = buildSubagentNodes(project, layoutOf(nodes(90_000)), trees, FOLDED)
    let second: unknown
    const count = distances(() => {
      second = buildSubagentNodes(project, layoutOf(nodes(90_010)), trees, FOLDED)
    })
    expect(second).toBe(first)
    // One distance per tree: how far its own shift reaches.
    expect(count).toBeLessThanOrEqual(trees.size)
  })

  it('is at least 20 times less when a Subagent starts in the first Session', () => {
    const project = newProject()
    buildSubagentNodes(project, layoutOf(nodes(90_000)), trees, FOLDED)
    const [id, tree] = [...trees][0]!
    const more = new Map(trees).set(id, [...tree, agent('one-more')])
    const count = distances(() => void buildSubagentNodes(project, layoutOf(nodes(90_000)), more, FOLDED))
    expect(count * 20).toBeLessThanOrEqual(previousWork().distances)
  })
})

describe('the Nodes kept of a Session', () => {
  it('are those it has now: Subagents that are gone are not held on to', () => {
    const session = node({ id: 'session:one', kind: 'session', data: { sessionId: 'one' } })
    const project = newProject()
    const build = (...ids: string[]) => buildSubagentNodes(project, layoutOf([session]), new Map([['one', ids.map((id) => agent(id))]]), FOLDED)
    const stays = build('a', 'b').find((each) => each.id.endsWith('/a'))
    expect(build('a', 'c').find((each) => each.id.endsWith('/a'))).toBe(stays)
    const before = build('b').find((each) => each.id.endsWith('/b'))
    build('a')
    expect(build('b').find((each) => each.id.endsWith('/b'))).not.toBe(before)
  })
})
