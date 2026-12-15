// The two diagrams of the Guide's Topic Autopilot (worfy-guide ticket 06): a thing drawn in both has
// the same colour group in both, so the reader sees one Orchestrator, not two.
import { describe, expect, it } from 'vitest'
import en from '../../src/renderer/guide/topics/autopilot/en.json'
import ru from '../../src/renderer/guide/topics/autopilot/ru.json'
import { AUTOPILOT_FLOW, AUTOPILOT_SCENE } from '../../src/renderer/guide/topics/autopilot/spec'
import { boxOf, edgeId, edgeShape, litParts, type Box, type SceneSpec } from '../../src/renderer/guide/scene/model'

/** Each block of `spec` by its English title. */
function byTitle(spec: SceneSpec, labels: Readonly<Record<string, string>>): Map<string, string> {
  return new Map(spec.blocks.map((block) => [labels[block.id] ?? block.id, block.group]))
}

describe('the diagrams of the Topic Autopilot', () => {
  const scene = byTitle(AUTOPILOT_SCENE, en.scene.labels)
  const flow = byTitle(AUTOPILOT_FLOW, en.underTheHood.flow.labels)

  it('give a block of the same title the same group in the scene and in the data flow', () => {
    const shared = [...scene.keys()].filter((title) => flow.has(title))
    expect(shared).toEqual(expect.arrayContaining(['Orchestrator', 'Journal']))
    for (const title of shared) expect(flow.get(title), title).toBe(scene.get(title))
  })

  it('draw the Orchestrator in the group of the Harness and the Orchestrator, and worfy code of a run in one group', () => {
    expect(scene.get('Orchestrator')).toBe('harness')
    const code = ['run', 'cycle', 'launcher'].map((id) => AUTOPILOT_FLOW.blocks.find((block) => block.id === id)?.group)
    expect(code).toEqual(['workflow', 'workflow', 'workflow'])
  })
})

// worfy-guide-refresh ticket 06, review round 1: step 6 lit «records the run» and «read back at
// start» on top of each other. Whatever is lit at once — a step of the player, or a block under the
// pointer with its Edges — no label of an Edge covers another lit label or any block. The pill is
// sized as LivingScene.tsx draws it before the real text width replaces the estimate: 6.2 units a
// character plus 14, 19 high, centred on the middle of the curve.
describe('the labels of the Topic Autopilot', () => {
  const CHAR = 6.2
  const PADDING = 14
  const HEIGHT = 19

  const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

  /** Every lit state of `spec`: each step, and each block under the pointer. */
  function states(spec: SceneSpec): [string, ReadonlySet<string>][] {
    const steps = (spec.steps ?? []).map((step, index): [string, ReadonlySet<string>] => [step.caption, litParts(spec, null, index).edges])
    const hovers = spec.blocks.map((block): [string, ReadonlySet<string>] => [`hover ${block.id}`, litParts(spec, block.id, null).edges])
    return [...steps, ...hovers]
  }

  function collisions(spec: SceneSpec, labels: Readonly<Record<string, string>>): string[] {
    const byId = new Map(spec.blocks.map((block) => [block.id, block]))
    const pill = new Map(
      spec.edges.map((edge) => {
        const middle = edgeShape(byId.get(edge.from)!, byId.get(edge.to)!, edge).middle
        const width = (labels[edge.label ?? ''] ?? '').length * CHAR + PADDING
        return [edgeId(edge), { x: middle.x - width / 2, y: middle.y - HEIGHT / 2, width, height: HEIGHT }]
      }),
    )
    const found = new Set<string>()
    for (const [state, edges] of states(spec)) {
      const lit = [...edges]
      for (const [i, id] of lit.entries()) {
        for (const other of lit.slice(i + 1)) if (overlap(pill.get(id)!, pill.get(other)!)) found.add(`${state}: ${id} × ${other}`)
        for (const block of spec.blocks) if (overlap(pill.get(id)!, boxOf(block))) found.add(`${state}: ${id} × block ${block.id}`)
        const { x, y, width, height } = pill.get(id)!
        if (x < 0 || y < 0 || x + width > spec.width || y + height > spec.height) found.add(`${state}: ${id} off the diagram`)
      }
    }
    return [...found]
  }

  it.each([
    ['scene, en', AUTOPILOT_SCENE, en.scene.labels],
    ['scene, ru', AUTOPILOT_SCENE, ru.scene.labels],
    ['flow, en', AUTOPILOT_FLOW, en.underTheHood.flow.labels],
    ['flow, ru', AUTOPILOT_FLOW, ru.underTheHood.flow.labels],
  ])('%s: no lit label covers another lit label or a block, or leaves the diagram', (_diagram, spec, labels) => {
    expect(collisions(spec, labels)).toEqual([])
  })
})

// worfy-stuck-agents ticket 10: a Ticket still in work no longer stops the run at once. The limit of
// the Under the hood section names the ladder (two continuations, a set-aside), main-red and turn-hung
// in both languages, and background-stalled stays a stop.
describe('the limit of a stuck run in the Topic Autopilot', () => {
  const line = (limits: readonly string[]): string => limits.find((limit) => limit.includes('wave-unfinished')) ?? ''

  it.each([
    ['en', en.underTheHood.limits, /continu/, /aside/],
    ['ru', ru.underTheHood.limits, /продолж/, /отлож/],
  ])('%s names the ladder, main-red, turn-hung and background-stalled', (_language, limits, continuation, setAside) => {
    const text = line(limits)
    expect(text).toMatch(continuation)
    expect(text).toMatch(setAside)
    for (const reason of ['wave-unfinished', 'main-red', 'turn-hung', 'background-stalled']) expect(text).toContain(reason)
  })
})
