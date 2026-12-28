// Nodes never overlap (ADR-0038): where a Node, a group of Nodes or a resized edge goes so that it
// keeps NODE_GAP from every other Node on the plane. Pure functions over rectangles, no IPC and no
// React: main corrects every Layout operation with them (src/main/layout/store.ts), the read of a
// saved Layout removes its overlaps with them (src/main/layout/upgrade.ts), and the renderer makes
// the Derived Nodes yield with them (src/renderer/canvas/sources/epics.ts). The same input gives
// the same answer in main and in the renderer: ties between places at the same distance are broken
// by a fixed order (`better`), never by the order the candidates were found in.
import { onThePlane } from './derived'
import type { LayoutNode } from './types'

/** The room two Nodes on the plane keep between them, in canvas units (decision 25 of the owner). */
export const NODE_GAP = 16

/** A rectangle on the plane, in canvas units. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Shift {
  dx: number
  dy: number
}

/** Rounding slack: a rectangle placed exactly NODE_GAP off another is clear of it. */
const EPSILON = 1e-6

/**
 * Whether a Layout Node takes part: it is on the plane. A pinned Node is a layer over the screen,
 * a hidden one is not drawn, and a node source's Layout Node keeps an offset, not a place.
 */
export const isParticipant = onThePlane

/** True when `a` and `b` are closer than `gap`, less `slack`, on both axes, that is, they overlap or nearly do. */
export const crowds = (a: Rect, b: Rect, gap: number = NODE_GAP, slack: number = EPSILON): boolean =>
  a.x < b.x + b.w + gap - slack && b.x < a.x + a.w + gap - slack && a.y < b.y + b.h + gap - slack && b.y < a.y + a.h + gap - slack

const shifted = (rect: Rect, { dx, dy }: Shift): Rect => ({ x: rect.x + dx, y: rect.y + dy, w: rect.w, h: rect.h })

/** True when no rectangle of `moving`, shifted by `shift`, crowds a rectangle of `obstacles`. */
export function isClear(moving: readonly Rect[], obstacles: readonly Rect[], shift: Shift = { dx: 0, dy: 0 }, gap: number = NODE_GAP): boolean {
  for (const rect of moving) {
    const at = shifted(rect, shift)
    for (const other of obstacles) if (crowds(at, other, gap)) return false
  }
  return true
}

/** The order of two shifts: nearer first, then the one that moves less up or down, then the one more to the right, then the lower one. */
const better = (a: Shift, b: Shift): boolean => comesFirst(a.dx, a.dy, b.dx, b.dy)

/** `better` over plain numbers, for the search's heap, which compares without building shifts. */
function comesFirst(adx: number, ady: number, bdx: number, bdy: number): boolean {
  const da = adx * adx + ady * ady
  const db = bdx * bdx + bdy * bdy
  if (da !== db) return da < db
  if (Math.abs(ady) !== Math.abs(bdy)) return Math.abs(ady) < Math.abs(bdy)
  if (adx !== bdx) return adx > bdx
  return ady > bdy
}

/** The distinct values, nearest to zero first. */
const byDistance = (values: Iterable<number>): number[] => [...new Set(values)].sort((a, b) => Math.abs(a) - Math.abs(b) || b - a)

/** Most cells a grid index keeps; a wider spread of obstacles gets larger cells. */
const MAX_CELLS = 1 << 16
/** An obstacle over more cells than this is checked by every lookup instead of being filed in its cells. */
const MAX_CELLS_PER_OBSTACLE = 16

/**
 * The obstacles filed by the cells of a uniform grid, so that a rectangle is compared only with the
 * obstacles in the cells it reaches. A lookup may hand out an obstacle that does not crowd; `crowds`
 * still decides. It never leaves out one that does.
 */
class ObstacleGrid {
  private readonly cells: number[][] = []
  /** Obstacles too large for the cells, or with a coordinate that is not a finite number. */
  private readonly wide: number[] = []
  private readonly x0: number = 0
  private readonly y0: number = 0
  private readonly size: number = 1
  private readonly columns: number = 0
  private readonly rows: number = 0
  /** The lookup that last handed out each obstacle, so an obstacle in several cells is handed out once. */
  private readonly seen: Uint32Array
  private lookup = 0

  constructor(obstacles: readonly Rect[]) {
    this.seen = new Uint32Array(obstacles.length)
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    let sides = 0
    let finite = 0
    for (const other of obstacles) {
      if (!ObstacleGrid.finite(other)) continue
      x0 = Math.min(x0, other.x)
      y0 = Math.min(y0, other.y)
      x1 = Math.max(x1, other.x + other.w)
      y1 = Math.max(y1, other.y + other.h)
      sides += Math.max(other.w, other.h)
      finite += 1
    }
    if (finite === 0) {
      obstacles.forEach((_, index) => this.wide.push(index))
      return
    }
    // A cell about the size of an average obstacle, larger when the obstacles spread too far for MAX_CELLS of them.
    let size = Math.max(1, sides / finite)
    size = Math.max(size, Math.sqrt(((x1 - x0) * (y1 - y0)) / MAX_CELLS), (x1 - x0) / MAX_CELLS, (y1 - y0) / MAX_CELLS)
    this.x0 = x0
    this.y0 = y0
    this.size = size
    this.columns = Math.floor((x1 - x0) / size) + 1
    this.rows = Math.floor((y1 - y0) / size) + 1
    obstacles.forEach((other, index) => {
      if (!ObstacleGrid.finite(other)) {
        this.wide.push(index)
        return
      }
      const left = this.column(other.x)
      const right = this.column(other.x + other.w)
      const top = this.row(other.y)
      const bottom = this.row(other.y + other.h)
      if ((right - left + 1) * (bottom - top + 1) > MAX_CELLS_PER_OBSTACLE) {
        this.wide.push(index)
        return
      }
      for (let row = top; row <= bottom; row += 1)
        for (let column = left; column <= right; column += 1) (this.cells[row * this.columns + column] ??= []).push(index)
    })
  }

  private static finite(rect: Rect): boolean {
    return Number.isFinite(rect.x) && Number.isFinite(rect.y) && Number.isFinite(rect.w) && Number.isFinite(rect.h)
  }

  private column(x: number): number {
    return Math.min(this.columns - 1, Math.max(0, Math.floor((x - this.x0) / this.size)))
  }

  private row(y: number): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor((y - this.y0) / this.size)))
  }

  /**
   * Calls `visit` with the index of every obstacle that may lie closer than `gap` to `rect`, each
   * once, until `visit` returns true; returns whether it did.
   */
  some(rect: Rect, gap: number, visit: (index: number) => boolean): boolean {
    this.lookup += 1
    const lookup = this.lookup
    for (const index of this.wide) if (visit(index)) return true
    const left = rect.x - gap
    const right = rect.x + rect.w + gap
    const top = rect.y - gap
    const bottom = rect.y + rect.h + gap
    if (!(Number.isFinite(left) && Number.isFinite(right) && Number.isFinite(top) && Number.isFinite(bottom))) {
      // A rectangle with no finite place has no cell range: every obstacle filed in a cell gets a look.
      for (const list of this.cells) {
        for (const index of list ?? []) {
          if (this.seen[index] === lookup) continue
          this.seen[index] = lookup
          if (visit(index)) return true
        }
      }
      return false
    }
    // Outside the grid there are no filed obstacles; the clamped edge cells only add more of them.
    if (right < this.x0 || bottom < this.y0 || left > this.x0 + this.columns * this.size || top > this.y0 + this.rows * this.size) return false
    const lastColumn = this.column(right)
    const lastRow = this.row(bottom)
    for (let row = this.row(top); row <= lastRow; row += 1) {
      for (let column = this.column(left); column <= lastColumn; column += 1) {
        const list = this.cells[row * this.columns + column]
        if (list === undefined) continue
        for (const index of list) {
          if (this.seen[index] === lookup) continue
          this.seen[index] = lookup
          if (visit(index)) return true
        }
      }
    }
    return false
  }
}

/**
 * The nearest shift that puts every rectangle of `moving` NODE_GAP clear of every rectangle of
 * `obstacles`, keeping the rectangles of `moving` where they are to each other. No shift when they
 * are clear already. `onChecks`, when given, gets how many rectangle pairs the search compared.
 *
 * The nearest clear place touches, with the gap, some obstacle's side on each axis it moved along:
 * the candidates on x are 0 and, for each moving rectangle and obstacle, the shifts that put the
 * rectangle just left or just right of the obstacle; the same on y. Every pair of candidates is a
 * candidate shift. The shift right of every obstacle is always clear, so the search looks only at
 * nearer ones, and takes the first clear one in the order of `better`.
 *
 * The pairs come in that order without sorting all of them: for one x candidate the y candidates
 * on one side of zero, nearest to zero first, already come in it, so a heap merges one such list per
 * x candidate and side. A pair that is not clear lets its list skip every next pair the same
 * obstacle stops. A candidate is compared only with the obstacles a grid index finds near it
 * (worfy-week ticket 14: the search compared every pair against every obstacle, and a dragged group
 * of 10 Notes froze the Canvas). The answer is the same as that search's, to the bit
 * (test/unit/free-place.test.ts).
 */
export function freeShift(moving: readonly Rect[], obstacles: readonly Rect[], gap: number = NODE_GAP, onChecks?: (pairs: number) => void): Shift {
  const none = { dx: 0, dy: 0 }
  if (moving.length === 0 || obstacles.length === 0) {
    onChecks?.(0)
    return none
  }
  const grid = new ObstacleGrid(obstacles)
  let checks = 0
  /** Obstacles a candidate is compared with; all of them for the place `moving` is at. */
  let inReach: (index: number) => boolean = () => true
  // The rectangle of `moving` and the obstacle that the last candidate found not clear was stopped by.
  let stoppedRect = 0
  let stoppedBy = 0
  const clearAt = (dx: number, dy: number): boolean => {
    for (let which = 0; which < moving.length; which += 1) {
      const rect = moving[which]!
      const at = { x: rect.x + dx, y: rect.y + dy, w: rect.w, h: rect.h }
      const crowded = grid.some(at, gap, (index) => {
        if (!inReach(index)) return false
        checks += 1
        if (!crowds(at, obstacles[index]!, gap)) return false
        stoppedRect = which
        stoppedBy = index
        return true
      })
      if (crowded) return false
    }
    return true
  }
  const shift = search()
  onChecks?.(checks)
  return shift

  function search(): Shift {
    if (clearAt(0, 0)) return none
    // Only obstacles within reach of the always clear shift can stop a nearer one.
    const left = Math.min(...moving.map((rect) => rect.x))
    const rightmost = Math.max(...obstacles.map((other) => other.x + other.w))
    const always: Shift = { dx: rightmost + gap - left, dy: 0 }
    const reach = always.dx
    const box = {
      x: Math.min(...moving.map((rect) => rect.x)) - reach - gap,
      y: Math.min(...moving.map((rect) => rect.y)) - reach - gap,
      right: Math.max(...moving.map((rect) => rect.x + rect.w)) + reach + gap,
      bottom: Math.max(...moving.map((rect) => rect.y + rect.h)) + reach + gap,
    }
    const nearby = obstacles.map((other) => other.x < box.right && box.x < other.x + other.w && other.y < box.bottom && box.y < other.y + other.h)
    const near = obstacles.filter((_, index) => nearby[index])
    inReach = (index) => nearby[index]!

    const xs: number[] = [0]
    const ys: number[] = [0]
    for (const rect of moving) {
      for (const other of near) {
        xs.push(other.x - gap - rect.w - rect.x, other.x + other.w + gap - rect.x)
        ys.push(other.y - gap - rect.h - rect.y, other.y + other.h + gap - rect.y)
      }
    }
    const sortedXs = byDistance(xs)
    const sortedYs = byDistance(ys)
    // For one x candidate, the y candidates on each side of zero come in the order of `better`:
    // 0 and up (UP), and down from 0 (DOWN).
    const sides = [sortedYs.filter((dy) => dy >= 0), sortedYs.filter((dy) => dy < 0)]
    const UP = 0
    const DOWN = 1
    // One entry per x candidate and side: the index of its next y candidate on that side. The
    // heap's top is the next pair in the order of `better`.
    const heapX = new Int32Array(2 * sortedXs.length)
    const heapSide = new Uint8Array(2 * sortedXs.length)
    const heapY = new Int32Array(2 * sortedXs.length)
    let size = 0
    for (const side of [UP, DOWN]) {
      if (sides[side]!.length === 0) continue
      for (let index = 0; index < sortedXs.length; index += 1) {
        heapX[size] = index
        heapSide[size] = side
        size += 1
      }
    }
    const dyOf = (entry: number): number => sides[heapSide[entry]!]![heapY[entry]!]!
    const before = (a: number, b: number): boolean => comesFirst(sortedXs[heapX[a]!]!, dyOf(a), sortedXs[heapX[b]!]!, dyOf(b))
    const swap = (a: number, b: number): void => {
      const x = heapX[a]!
      const side = heapSide[a]!
      const y = heapY[a]!
      heapX[a] = heapX[b]!
      heapSide[a] = heapSide[b]!
      heapY[a] = heapY[b]!
      heapX[b] = x
      heapSide[b] = side
      heapY[b] = y
    }
    const down = (from: number): void => {
      let at = from
      for (;;) {
        const left = 2 * at + 1
        const right = left + 1
        let first = at
        if (left < size && before(left, first)) first = left
        if (right < size && before(right, first)) first = right
        if (first === at) return
        swap(at, first)
        at = first
      }
    }
    for (let index = (size >> 1) - 1; index >= 0; index -= 1) down(index)
    while (size > 0) {
      const candidate = { dx: sortedXs[heapX[0]!]!, dy: dyOf(0) }
      // Every pair from here on comes after the always clear shift.
      if (!better(candidate, always)) return always
      if (clearAt(candidate.dx, candidate.dy)) return candidate
      // With the same dx, the obstacle that stopped this pair keeps crowding the same rectangle
      // further along this side for as long as the rectangle has not passed it on y: the test is
      // the one `crowds` makes on y, so those pairs are not clear either and are skipped.
      const rect = moving[stoppedRect]!
      const other = obstacles[stoppedBy]!
      const side = sides[heapSide[0]!]!
      const crowding =
        heapSide[0] === UP ? (dy: number) => rect.y + dy < other.y + other.h + gap - EPSILON : (dy: number) => other.y < rect.y + dy + rect.h + gap - EPSILON
      let low = heapY[0]! + 1
      let high = side.length
      while (low < high) {
        const middle = (low + high) >> 1
        if (crowding(side[middle]!)) low = middle + 1
        else high = middle
      }
      if (low < side.length) heapY[0] = low
      else {
        size -= 1
        heapX[0] = heapX[size]!
        heapSide[0] = heapSide[size]!
        heapY[0] = heapY[size]!
      }
      down(0)
    }
    return always
  }
}

/** The answer of rightDownShift; `fallback`: rounding left no candidate clear, and it is the one right of every obstacle. */
export interface RightDownShift extends Shift {
  fallback?: true
}

/** The left and top edges of a group of rectangles, which rightDownShift puts right of and under an obstacle. */
const cornerOf = (moving: readonly Rect[]): { left: number; top: number } => ({ left: Math.min(...moving.map((rect) => rect.x)), top: Math.min(...moving.map((rect) => rect.y)) })

/**
 * The nearest shift, right and down only, that keeps every rectangle of `moving` `gap` clear of every rectangle of
 * `obstacles`; of two as near, the one less to the right. The candidates are no shift and the shifts that put the left
 * edge of `moving` right of an obstacle, its top edge under one, or both. `onChecks` as in freeShift.
 *
 * A Subagent tree goes by it (src/renderer/canvas/sources/subagents.ts). Its answer is the one of a list of every pair
 * of candidates sorted by distance, to the bit (test/unit/subagent-tree-places.test.tsx), so `gap` has no EPSILON here.
 * That list is not made (worfy-polish ticket 520: 120 Nodes gave 14 000 pairs per tree, and a moved Node placed almost
 * every tree again): for one shift to the right the first clear shift down is the nearest, each further shift to the
 * right looks only at pairs nearer than the best one so far, and an obstacle in the way is passed at once.
 */
export function rightDownShift(moving: readonly Rect[], obstacles: readonly Rect[], gap: number, onChecks?: (pairs: number) => void): RightDownShift {
  if (moving.length === 0 || obstacles.length === 0) {
    onChecks?.(0)
    return { dx: 0, dy: 0 }
  }
  const grid = new ObstacleGrid(obstacles)
  let checks = 0
  /** The rectangle of `moving` that a shift leaves too close to an obstacle, and that obstacle; undefined when none is. */
  const stopAt = (dx: number, dy: number): { rect: Rect; other: Rect } | undefined => {
    for (const rect of moving) {
      const at = { x: rect.x + dx, y: rect.y + dy, w: rect.w, h: rect.h }
      let stop: Rect | undefined
      // The lookup reaches a little further than the gap, so that no rounding leaves out what the exact test finds.
      grid.some(at, gap + EPSILON, (index) => {
        checks += 1
        const other = obstacles[index]!
        if (crowds(at, other, gap, 0)) stop = other
        return stop !== undefined
      })
      if (stop !== undefined) return { rect, other: stop }
    }
    return undefined
  }
  const shift = search()
  onChecks?.(checks)
  return shift

  function search(): RightDownShift {
    if (stopAt(0, 0) === undefined) return { dx: 0, dy: 0 }
    const { left, top } = cornerOf(moving)
    const ascending = (values: number[]): number[] => [0, ...new Set(values.filter((value) => value > 0))].sort((a, b) => a - b)
    const xs = ascending(obstacles.map((other) => other.x + other.w + gap - left))
    const ys = ascending(obstacles.map((other) => other.y + other.h + gap - top))
    let best: Shift | undefined
    let bestDistance = Infinity
    for (const dx of xs) {
      if (dx >= bestDistance) break
      let index = 0
      while (index < ys.length) {
        const dy = ys[index]!
        const distance = Math.hypot(dx, dy)
        if (!(distance < bestDistance)) break
        const stop = stopAt(dx, dy)
        if (stop === undefined) {
          best = { dx, dy }
          bestDistance = distance
          break
        }
        // The same obstacle stops every shift down until the rectangle has passed it.
        const { rect, other } = stop
        let low = index + 1
        let high = ys.length
        while (low < high) {
          const middle = (low + high) >> 1
          if (rect.y + ys[middle]! < other.y + other.h + gap) low = middle + 1
          else high = middle
        }
        index = low
      }
    }
    // Right of every obstacle is clear but for rounding.
    return best ?? { dx: xs.at(-1)!, dy: 0, fallback: true }
  }
}

/**
 * Whether `shift`, the answer of rightDownShift for `moving`, is still its answer after the obstacles `changed` came, went
 * or moved (each where it was and where it is): none of them gives a candidate as near as `shift`, and none lies where
 * `moving` goes on its way to one. A fallback never holds: an obstacle however far away may give a clear candidate, or
 * another fallback. False may also mean "not known": the search then says.
 */
export function rightDownShiftHolds(moving: readonly Rect[], shift: RightDownShift, changed: readonly Rect[], gap: number): boolean {
  if (moving.length === 0 || changed.length === 0) return true
  if (shift.fallback === true) return false
  const { left, top } = cornerOf(moving)
  const reach = Math.hypot(shift.dx, shift.dy)
  const swept: Rect = {
    x: left,
    y: top,
    w: Math.max(...moving.map((rect) => rect.x + rect.w)) + reach - left,
    h: Math.max(...moving.map((rect) => rect.y + rect.h)) + reach - top,
  }
  const names = (candidate: number): boolean => candidate > 0 && candidate <= reach
  return !changed.some((other) => names(other.x + other.w + gap - left) || names(other.y + other.h + gap - top) || crowds(swept, other, gap + EPSILON, 0))
}

/** The nearest place for `rect` where it keeps the gap from every rectangle of `obstacles`. */
export function freePlace(rect: Rect, obstacles: readonly Rect[], gap: number = NODE_GAP): { x: number; y: number } {
  const { dx, dy } = freeShift([rect], obstacles, gap)
  return { x: rect.x + dx, y: rect.y + dy }
}

/**
 * The rectangle a resize from `before` to `after` ends with: `after` when it is clear, otherwise
 * each edge that went out and ran into a neighbour stops `gap` short of it; the edges that did not
 * run into anything stay where `after` has them. When two edges could stop for one neighbour (a
 * corner dragged towards a Node diagonally), the one that gives up less stops. When `before` itself
 * was not clear, the resized rectangle goes to the nearest clear place as a whole.
 */
export function stopResize(before: Rect, after: Rect, obstacles: readonly Rect[], gap: number = NODE_GAP): Rect {
  if (isClear([after], obstacles, undefined, gap)) return after
  if (!isClear([before], obstacles, undefined, gap)) return { ...after, ...freePlace(after, obstacles, gap) }
  const edges = { left: after.x, top: after.y, right: after.x + after.w, bottom: after.y + after.h }
  const asRect = (): Rect => ({ x: edges.left, y: edges.top, w: edges.right - edges.left, h: edges.bottom - edges.top })
  for (let step = 0; step <= obstacles.length; step += 1) {
    const rect = asRect()
    const other = obstacles.find((each) => crowds(rect, each, gap))
    if (other === undefined) return rect
    // `before` was clear of `other`, so `other` lies past one of its sides that went out.
    const options: { edge: keyof typeof edges; to: number; gives: number }[] = []
    if (edges.right > before.x + before.w && other.x >= before.x + before.w + gap - EPSILON) {
      options.push({ edge: 'right', to: other.x - gap, gives: edges.right - (other.x - gap) })
    }
    if (edges.bottom > before.y + before.h && other.y >= before.y + before.h + gap - EPSILON) {
      options.push({ edge: 'bottom', to: other.y - gap, gives: edges.bottom - (other.y - gap) })
    }
    if (edges.left < before.x && other.x + other.w + gap <= before.x + EPSILON) {
      options.push({ edge: 'left', to: other.x + other.w + gap, gives: other.x + other.w + gap - edges.left })
    }
    if (edges.top < before.y && other.y + other.h + gap <= before.y + EPSILON) {
      options.push({ edge: 'top', to: other.y + other.h + gap, gives: other.y + other.h + gap - edges.top })
    }
    const option = options.reduce<(typeof options)[number] | undefined>((least, each) => (least === undefined || each.gives < least.gives ? each : least), undefined)
    if (option === undefined) return before
    edges[option.edge] = option.to
    if (edges.right <= edges.left || edges.bottom <= edges.top) return before
  }
  return isClear([asRect()], obstacles, undefined, gap) ? asRect() : before
}

/** A Node the read of a saved Layout moved off the Nodes before it. */
export interface NodeMove {
  id: string
  from: { x: number; y: number }
  to: { x: number; y: number }
}

/**
 * The Layout's Nodes with their overlaps removed (decision 27 of the owner): the Nodes on the plane
 * are taken in the order of `nodes`, that is, the order they were created in. A Node moves only
 * when it is closer than the gap to where a Node taken before it ended up; it goes to its nearest
 * place clear of the earlier Nodes where they ended up and of the later Nodes where they are now,
 * so it never lands on a later Node that crowded nothing. The others stay; a later Node that
 * crowded only a Node that moved away stays too. Nodes off the plane are neither moved nor in the way.
 * Running it on its own answer moves nothing.
 */
export function removeOverlaps(nodes: readonly LayoutNode[], gap: number = NODE_GAP): { nodes: LayoutNode[]; moves: NodeMove[] } {
  const participants = nodes.filter(isParticipant)
  const placed: Rect[] = []
  const moves: NodeMove[] = []
  let taken = 0
  const result = nodes.map((node) => {
    if (!isParticipant(node)) return node
    taken += 1
    // Whether a Node moves depends only on the Nodes before it.
    if (isClear([node], placed, undefined, gap)) {
      placed.push(node)
      return node
    }
    const { dx, dy } = freeShift([node], [...placed, ...participants.slice(taken)], gap)
    const next = { ...node, x: node.x + dx, y: node.y + dy }
    moves.push({ id: node.id, from: { x: node.x, y: node.y }, to: { x: next.x, y: next.y } })
    placed.push(next)
    return next
  })
  return { nodes: result, moves }
}

/** The Layout Nodes on the plane but those in `skip`: what the Nodes in `skip` must keep clear of. */
export const obstaclesFor = (nodes: readonly LayoutNode[], skip: ReadonlySet<string>): LayoutNode[] => nodes.filter((node) => !skip.has(node.id) && isParticipant(node))
