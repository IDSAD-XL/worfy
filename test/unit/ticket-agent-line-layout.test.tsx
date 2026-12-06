// What the Epic node source lays out again when one Ticket's card changes what it holds (worfy-polish ticket 214).
// A Ticket's agent line comes when its Session's turn starts and goes when the turn ends: the card gets taller or
// shorter, so its Epic is laid out again (ELK's key and the frame's layout). Before this ticket every Epic of the
// Project was: the card context went into each Epic's inputs as one string, so the end of one turn computed the card
// heights, the ELK key and the frame layout of all of them — about 500 Tickets on the heavy-user fixture of worfy-perf,
// at the end of the turn, where the frame-budget e2e saw its longest frames. Now an Epic's inputs carry only its own
// Tickets' part of the per-Ticket records (agent lines, review chips, side effects, limits, returns); what every card
// reads (the Stage names, the repositories) still reaches every Epic.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Layout } from '../../src/shared/layout/types'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import type { CardContext } from '../../src/renderer/canvas/epic-layout'

/** The Epics whose ELK key the source computed, in order: the key is computed for an Epic whose inputs changed. */
const keyed = vi.hoisted(() => [] as string[])

vi.mock('../../src/renderer/canvas/elk/client', async (original) => {
  const actual = await original<typeof import('../../src/renderer/canvas/elk/client')>()
  return {
    ...actual,
    elkKey: (...args: Parameters<typeof actual.elkKey>) => {
      keyed.push(args[1])
      return actual.elkKey(...args)
    },
  }
})

const { buildEpicNodes, epicNodeId } = await import('../../src/renderer/canvas/sources/epics')

const EPICS = ['a', 'b', 'c']

function ticket(epic: string, num: number): Ticket {
  return {
    epic,
    num,
    slug: `t${num}`,
    title: `Ticket ${num} of ${epic}`,
    statusRaw: 'open',
    state: 'open',
    blockedRaw: null,
    blockedNums: [],
    blockedParsed: true,
    files: [],
    filesListed: true,
    fromBranch: null,
  }
}

const model: WorkflowModel = {
  root: '/repo',
  epics: EPICS.map((epic) => ({ epic, hasSpec: true, hasMap: false, title: `${epic} title` })),
  tickets: EPICS.flatMap((epic) => [1, 2, 3, 4].map((num) => ticket(epic, num))),
  error: null,
  branchErrors: [],
}
const layout: Layout = { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }

let projects = 0
/** A Project of its own for each test: the source keeps its last build per Project. */
function build(): (cards: CardContext) => ReturnType<typeof buildEpicNodes> {
  projects += 1
  const projectId = `line-${String(projects).padStart(8, '0')}`
  return (cards) => buildEpicNodes(projectId, '/repo', model, layout, {}, [], {}, cards)
}

/** The Epics laid out again by `step`, sorted. */
function laidOutBy(step: () => unknown): string[] {
  keyed.length = 0
  step()
  return [...keyed].sort()
}

/** The Ticket Nodes of `epic`. Its frame may move all the same: a frame above it in the column got shorter. */
const ids = (nodes: ReturnType<typeof buildEpicNodes>, epic: string) => nodes.filter((node) => node.parentId === epicNodeId(epic))

afterEach(() => {
  keyed.length = 0
})

describe('a Ticket card whose content changes lays out its own Epic only', () => {
  it('the end of a turn — the agent line of a/2 goes — lays out Epic a, and b and c keep their Ticket Nodes', () => {
    const at = build()
    const during = at({ agentLines: { 'a/2': true } })
    let ended: ReturnType<typeof buildEpicNodes> = []
    expect(laidOutBy(() => (ended = at({ agentLines: {} })))).toEqual(['a'])
    // The same objects, as before this ticket too (polish 152 kept the Nodes of a frame laid out alike): what the change
    // saves is the work of laying b and c out, not a redraw of their cards.
    for (const epic of ['b', 'c']) {
      const before = ids(during, epic)
      const after = ids(ended, epic)
      expect(after).toHaveLength(before.length)
      after.forEach((node, index) => expect(node).toBe(before[index]))
    }
    // The card of a/2 lost the line's room: Epic a's Nodes are new.
    expect(ids(ended, 'a')).not.toEqual(ids(during, 'a'))
  })

  it('a turn that starts on a Ticket of b lays out b, and a line that stays where it was lays out nothing', () => {
    const at = build()
    at({ agentLines: { 'a/2': true } })
    expect(laidOutBy(() => at({ agentLines: { 'a/2': true, 'b/3': true } }))).toEqual(['b'])
    expect(laidOutBy(() => at({ agentLines: { 'b/3': true, 'a/2': true } }))).toEqual([])
    // Two lines of one Epic in the other order are the same lines too.
    expect(laidOutBy(() => at({ agentLines: { 'b/3': true, 'a/2': true, 'a/4': true } }))).toEqual(['a'])
    expect(laidOutBy(() => at({ agentLines: { 'a/4': true, 'b/3': true, 'a/2': true } }))).toEqual([])
  })

  it('the other per-Ticket records reach their own Epic only too: a review chip, a side effect, limits, returns', () => {
    const at = build()
    at({})
    expect(laidOutBy(() => at({ reviewChips: { 'c/1': 2 } }))).toEqual(['c'])
    expect(laidOutBy(() => at({ reviewChips: { 'c/1': 2 }, sideEffects: { 'b/4': true } }))).toEqual(['b'])
    expect(laidOutBy(() => at({ reviewChips: { 'c/1': 2 }, sideEffects: { 'b/4': true }, limits: { 'a/1': true } }))).toEqual(['a'])
    expect(laidOutBy(() => at({ reviewChips: { 'c/1': 2 }, sideEffects: { 'b/4': true }, limits: { 'a/1': true }, returns: { 'c/3': 2 } }))).toEqual(['c'])
  })

  it('what every card reads — the Stage names, the repositories — still lays out every Epic', () => {
    const at = build()
    at({ agentLines: { 'a/2': true } })
    expect(laidOutBy(() => at({ agentLines: { 'a/2': true }, stages: ['Queued', 'Done'] }))).toEqual(EPICS)
    expect(laidOutBy(() => at({ agentLines: { 'a/2': true }, stages: ['Queued', 'Done'], severalRepos: true, repoNames: ['one', 'two'] }))).toEqual(EPICS)
  })

  it('an Epic whose name is the start of another one’s does not take that one’s Tickets', () => {
    const at = build()
    at({})
    // `ab/1` is Ticket 1 of an Epic `ab` the Project does not show: Epic a, whose name starts it, is not laid out.
    expect(laidOutBy(() => at({ agentLines: { 'ab/1': true } }))).toEqual([])
  })
})
