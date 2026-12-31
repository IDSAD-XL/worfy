// The two diagrams of the Guide's Topic Autopilot (worfy-guide ticket 06): a thing drawn in both has
// the same colour group in both, so the reader sees one Orchestrator, not two. And the labels of every
// Topic's diagrams (worfy-guide-refresh ticket 23): none covers a label, a block, an area caption or a frame.
// And the texts inside the blocks (worfy-polish ticket 617): none runs past the right side of its block.
import type { ComponentType, ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { GUIDE_CONTENT, GUIDE_STRINGS, type SceneProps } from '../../src/renderer/guide/content'
import en from '../../src/renderer/guide/topics/autopilot/en.json'
import ru from '../../src/renderer/guide/topics/autopilot/ru.json'
import { AUTOPILOT_FLOW, AUTOPILOT_SCENE } from '../../src/renderer/guide/topics/autopilot/spec'
import { boxOf, edgeId, edgeShape, labelBox, litParts, noteLines, type Box, type SceneSpec } from '../../src/renderer/guide/scene/model'

/** Each block of `spec` by its English title. */
function byTitle(spec: SceneSpec, labels: Readonly<Record<string, string>>): Map<string, string> {
  return new Map(spec.blocks.map((block) => [labels[block.id] ?? block.id, block.group]))
}

/**
 * How wide a character of a diagram is in the system font of macOS at the weight of a title, as a share
 * of the font size: measured in headless Chrome (worfy-polish ticket 617) and grouped, each group with
 * its average. A character in no group counts as the widest.
 */
const CHARACTER_WIDTHS: readonly (readonly [number, string])[] = [
  [0.285, ' \u00a0ijl|'],
  [0.335, "I/',.:;·"],
  [0.41, 'ft()r‹›'],
  [0.51, '-1*гт'],
  [0.59, '?szxvcaykeJLF_зьхяэсвакеёуГ'],
  [0.635, 'onuhpqbdg27T–члопбнийр'],
  [0.675, '034568+<>~EPSBRYZцдЗТУБРВ'],
  [0.735, 'KVXACDUNGКЯХАЧСЛ'],
  [0.795, 'HOQПОИНмфыДЦ'],
  [0.91, 'wMm@…✓—→⌘жюшщФМ'],
]
const WIDEST = 1.02
/** A note is lighter than a title, and its characters a little narrower. */
const NOTE_WEIGHT = 0.97

/** About how wide `text` is at `size` px: for a text wider than 100 px, 0 to 6 % more than Chrome measures. */
const textWidth = (text: string, size: number): number =>
  size * [...text].reduce((sum, character) => sum + (CHARACTER_WIDTHS.find(([, group]) => group.includes(character))?.[0] ?? WIDEST), 0)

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

// worfy-guide-refresh ticket 06, review round 1: step 6 of Autopilot lit «records the run» and «read
// back at start» on top of each other. Ticket 23 made the check every Topic's: in each diagram, Scene
// and Flow, in both languages, whatever is lit at once — a step of the player, or a block under the
// pointer with its Edges — no label of an Edge covers another lit label, a block, an area caption or a
// frame's border (0 units of overlap; the corners of a frame count as its border), or leaves the
// diagram. The pill is labelBox, as LivingScene.tsx draws it before the real text width replaces the
// estimate. Each Scene.tsx and Flow.tsx is a function that hands its spec to LivingScene: called, it
// gives the element, and the element's props the spec.
describe('the labels of every Topic', () => {
  /** About how wide a character of an 11 px area caption is: capitals, semibold, 0.06em apart. */
  const CAPTION_CHAR = 7.2
  const CAPTION_HEIGHT = 13

  const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  /** Whether the line from (x1, y1) to (x2, y2), level or upright, touches `box`. */
  const touches = (box: Box, x1: number, y1: number, x2: number, y2: number): boolean =>
    box.x <= Math.max(x1, x2) && Math.min(x1, x2) <= box.x + box.width && box.y <= Math.max(y1, y2) && Math.min(y1, y2) <= box.y + box.height

  type Draw = (props: SceneProps) => ReactElement<{ spec: SceneSpec }>
  const specOf = (draw: ComponentType<SceneProps>): SceneSpec => (draw as Draw)({ labels: {}, strings: GUIDE_STRINGS.en }).props.spec

  const diagrams = [...GUIDE_CONTENT.values()].flatMap((topic) => {
    const each: [string, SceneSpec, Readonly<Record<string, string>>][] = []
    for (const language of ['en', 'ru'] as const) {
      const text = topic.text[language]
      if (topic.Scene !== null) each.push([`${topic.id}, scene, ${language}`, specOf(topic.Scene), text.scene.labels])
      if (topic.Flow !== null) each.push([`${topic.id}, flow, ${language}`, specOf(topic.Flow), text.underTheHood.flow?.labels ?? {}])
    }
    return each
  })

  /** Every lit state of `spec`: each step, and each block under the pointer. */
  function states(spec: SceneSpec): [string, ReadonlySet<string>][] {
    const steps = (spec.steps ?? []).map((step, index): [string, ReadonlySet<string>] => [step.caption, litParts(spec, null, index).edges])
    const hovers = spec.blocks.map((block): [string, ReadonlySet<string>] => [`hover ${block.id}`, litParts(spec, block.id, null).edges])
    return [...steps, ...hovers]
  }

  function collisions(spec: SceneSpec, labels: Readonly<Record<string, string>>): string[] {
    const byId = new Map(spec.blocks.map((block) => [block.id, block]))
    const pill = new Map(
      spec.edges
        .filter((edge) => edge.label !== undefined)
        .map((edge) => [edgeId(edge), labelBox(edgeShape(byId.get(edge.from)!, byId.get(edge.to)!, edge).label, labels[edge.label!] ?? '')]),
    )
    const captions = (spec.regions ?? []).map((region) => {
      const text = labels[region.label] ?? region.label
      return { id: region.label, box: { x: region.x, y: region.y - 10, width: text.length * CAPTION_CHAR, height: CAPTION_HEIGHT } }
    })
    const found = new Set<string>()
    for (const [state, edges] of states(spec)) {
      const lit = [...edges].filter((id) => pill.has(id))
      for (const [i, id] of lit.entries()) {
        const box = pill.get(id)!
        for (const other of lit.slice(i + 1)) if (overlap(box, pill.get(other)!)) found.add(`${state}: ${id} × ${other}`)
        for (const block of spec.blocks) if (overlap(box, boxOf(block))) found.add(`${state}: ${id} × block ${block.id}`)
        for (const caption of captions) if (overlap(box, caption.box)) found.add(`${state}: ${id} × caption ${caption.id}`)
        for (const { block, x, y, width, height } of spec.frames ?? []) {
          const sides = [touches(box, x, y, x + width, y), touches(box, x, y + height, x + width, y + height), touches(box, x, y, x, y + height), touches(box, x + width, y, x + width, y + height)]
          if (sides.some(Boolean)) found.add(`${state}: ${id} × frame ${block}`)
        }
        if (box.x < 0 || box.y < 0 || box.x + box.width > spec.width || box.y + box.height > spec.height) found.add(`${state}: ${id} off the diagram`)
      }
    }
    return [...found]
  }

  it('reach every Topic with a diagram, Autopilot among them', () => {
    expect(diagrams.map(([name]) => name)).toEqual(expect.arrayContaining(['autopilot, scene, en', 'autopilot, flow, ru', 'map-of-worfy, scene, en']))
    expect(diagrams.length).toBeGreaterThanOrEqual(4 * 20)
  })

  it.each(diagrams)('%s: no lit label covers another lit label, a block, an area caption or a frame, or leaves the diagram', (_diagram, spec, labels) => {
    expect(collisions(spec, labels)).toEqual([])
  })

  // Where LivingScene.tsx starts each text of a block, and the font size guide.css gives it. The note of
  // a tab stands outside the tab, and a chip's note is not drawn.
  const TITLES = { node: { left: 26, size: 13 }, tab: { left: 25, size: 14 }, chip: { left: 23, size: 12 } }
  const NOTE_LEFT = 12

  it.each(diagrams)('%s: no title or note runs past the right side of its block', (_diagram, spec, labels) => {
    const past = spec.blocks.flatMap((block) => {
      const shape = block.shape ?? 'node'
      const { width } = boxOf(block)
      const title = labels[block.id]!
      const lines = shape === 'node' ? noteLines(labels[`${block.id}Note`] ?? '', width) : []
      const ends: [string, number][] = [
        [title, TITLES[shape].left + textWidth(title, TITLES[shape].size)],
        ...lines.map((line): [string, number] => [line, NOTE_LEFT + NOTE_WEIGHT * textWidth(line, lines.length === 1 ? 11 : 10.5)]),
      ]
      return ends.filter(([, end]) => end > width).map(([text, end]) => `${block.id}: "${text}" ends at ${Math.round(end)} of ${width}`)
    })
    expect(past).toEqual([])
  })

  it.each(diagrams)('%s: every block, area caption, Edge label and step has its text', (_diagram, spec, labels) => {
    const keys = [
      ...spec.blocks.map((block) => block.id),
      ...(spec.regions ?? []).map((region) => region.label),
      ...spec.edges.flatMap((edge) => (edge.label === undefined ? [] : [edge.label])),
      ...(spec.steps ?? []).map((step) => step.caption),
    ]
    expect(keys.filter((key) => labels[key] === undefined)).toEqual([])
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
