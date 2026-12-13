// The Map of worfy (src/renderer/guide/topics/map-of-worfy/, worfy-guide ticket 05): the first Topic of
// the Guide, the overview diagram of docs/features/concepts.md. What it draws is checked against that
// page here, line by line in the comments: which blocks lie inside the Canvas frame (Nodes) and which
// outside (not Nodes), the Ticket inside the Epic frame, every Edge with the line it comes from. Every
// block leads to one of the Topics of the epic's spec, or to that Topic's page while it is not
// written; every Topic of the registry has a block. In the DOM, a click on a block of a Topic that is
// not written opens its Full page on GitHub, and a click on one whose Topic is shown opens the Topic.
// The Full-page check hides the Topics it clicks from the registry (the mock below), so it keeps
// working once every block's Topic is written (worfy-guide 11–19). The twelve blocks of the Topics of
// worfy-guide-refresh 11–22 stand on the Map before their Topics exist (worfy-guide-refresh 25) and open
// their Full page until then.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { GUIDE_STRINGS, TOPIC_FILES } from '../../src/renderer/guide/content'
import { GUIDE_REPO_URL } from '../../src/renderer/guide/links'
import { GUIDE_TOPICS, shownTopics } from '../../src/renderer/guide/registry'
import { CHIP_HEIGHT, boxOf, edgeId, edgeShape, noteLines, NODE_WIDTH, type Box } from '../../src/renderer/guide/scene/model'
import { useGuide } from '../../src/renderer/guide/store'
import Scene from '../../src/renderer/guide/topics/map-of-worfy/Scene'
import { MAP_SPEC } from '../../src/renderer/guide/topics/map-of-worfy/spec'

/** Topics a test pretends are not written yet: the registry stays real, shownTopics leaves these out. */
const registry = vi.hoisted(() => ({ hidden: new Set<string>() }))
vi.mock('../../src/renderer/guide/registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/guide/registry')>()
  return { ...actual, shownTopics: (packaged: boolean | null) => actual.shownTopics(packaged).filter((topic) => !registry.hidden.has(topic.id)) }
})

const REPO = join(import.meta.dirname, '..', '..')
const ID = 'map-of-worfy'
const en = TOPIC_FILES.en.get(ID)!
const ru = TOPIC_FILES.ru.get(ID)!

/**
 * The Topics of the epics' specs, by the slug of their Ticket: .scratch/worfy-guide/spec.md (the table of
 * Topics and their pages) and the twelve new Topics of .scratch/worfy-guide-refresh/spec.md (its table of
 * pages without a Topic, Tickets 11–22).
 */
const SPEC_TOPICS = [
  'assistant',
  'autopilot',
  'browser',
  'canvas',
  'cards',
  'code-stories',
  'evidence-and-acceptance',
  'gate-and-github',
  'getting-started',
  'harness',
  'integrations',
  'link',
  'masking',
  'product-session',
  'projects',
  'pull-requests',
  'run-history',
  'schedules',
  'sessions',
  'terminal',
  'the-window-and-your-data',
  'updates',
  'vendors',
  'workflow',
]

/** The blocks of the twelve Topics of worfy-guide-refresh 11–22: the Topic each leads to and its Full page (worfy-guide-refresh 25). */
const REFRESH_BLOCKS: readonly (readonly [block: string, topic: string, page: string])[] = [
  ['vendor', 'vendors', 'docs/features/vendors.md'],
  ['integration', 'integrations', 'docs/features/integrations.md'],
  ['schedule', 'schedules', 'docs/features/schedules.md'],
  ['assistant', 'assistant', 'docs/features/assistant.md'],
  ['masking', 'masking', 'docs/features/masking.md'],
  ['productSession', 'product-session', 'docs/features/product-session.md'],
  ['codeStory', 'code-stories', 'docs/features/code-stories.md'],
  ['pullRequests', 'pull-requests', 'docs/features/pr-inbox.md'],
  ['evidence', 'evidence-and-acceptance', 'docs/features/evidence.md'],
  ['runHistory', 'run-history', 'docs/features/flight-recorder.md'],
  ['update', 'updates', 'docs/features/updates.md'],
  ['gettingStarted', 'getting-started', 'docs/features/onboarding.md'],
]

const blocks = new Map(MAP_SPEC.blocks.map((block) => [block.id, block]))
const frame = (id: string) => MAP_SPEC.frames!.find((each) => each.block === id)!
const inside = (box: Box, outer: Box) => box.x >= outer.x && box.y >= outer.y && box.x + box.width <= outer.x + outer.width && box.y + box.height <= outer.y + outer.height
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const boxOfId = (id: string) => boxOf(blocks.get(id)!)

describe('the Map in the Guide', () => {
  it('is the first Topic of the registry and is shown in a packaged build', () => {
    expect(GUIDE_TOPICS[0]?.id).toBe(ID)
    expect(shownTopics(true)[0]?.id).toBe(ID)
    expect(shownTopics(null)[0]?.id).toBe(ID)
  })

  it('every block, Edge, area and step has its text in both languages', () => {
    const keys = [
      ...MAP_SPEC.blocks.flatMap((block) => [block.id, `${block.id}Note`]),
      ...MAP_SPEC.edges.flatMap((edge) => (edge.label === undefined ? [] : [edge.label])),
      ...(MAP_SPEC.regions ?? []).map((region) => region.label),
      ...(MAP_SPEC.steps ?? []).map((step) => step.caption),
    ]
    for (const text of [en, ru]) for (const key of keys) expect(text.scene.labels[key], key).toBeTruthy()
    // Names of things stay English in Russian too: the titles of the blocks are the same.
    for (const block of MAP_SPEC.blocks) expect(ru.scene.labels[block.id], block.id).toBe(en.scene.labels[block.id])
  })
})

describe('what the Map draws, against docs/features/concepts.md', () => {
  it('has the blocks of the page: the nine the ticket names and the ones that lead to the other Topics', () => {
    expect([...blocks.keys()].sort()).toEqual(
      [
        ...['autopilot', 'browser', 'canvas', 'card', 'epic', 'gate', 'harness', 'limits', 'linked', 'machine', 'profile', 'project', 'session', 'subagent', 'terminal', 'ticket', 'wave'],
        ...REFRESH_BLOCKS.map(([block]) => block),
      ].sort(),
    )
  })

  it('every block lies in the diagram and no two blocks cover each other', () => {
    for (const block of MAP_SPEC.blocks) expect(inside(boxOf(block), { x: 0, y: 0, width: MAP_SPEC.width, height: MAP_SPEC.height }), block.id).toBe(true)
    for (const [index, a] of MAP_SPEC.blocks.entries()) {
      for (const b of MAP_SPEC.blocks.slice(index + 1)) expect(overlap(boxOf(a), boxOf(b)), `${a.id} and ${b.id}`).toBe(false)
    }
  })

  it('the Nodes lie inside the Canvas frame and what is not a Node lies outside it', () => {
    const canvas = frame('canvas')
    // concepts.md:11-12 "A Node is any object on the Canvas: a Ticket, a Session, a Card, a Terminal";
    // :15-16 the Epic frame, the Ticket and the tree of Subagents are Derived Nodes; :23 a Browser is a Node.
    // product-session.md:22-23 "Its Node stays a Session Node on the Canvas".
    for (const id of ['epic', 'ticket', 'session', 'subagent', 'card', 'terminal', 'browser', 'productSession']) expect(inside(boxOfId(id), canvas), id).toBe(true)
    // :10-11 a Project has a Canvas and is not on it; :112 a Machine; :117 a Linked machine; :94-99 the
    // Harness and the Profile; :65 the Gate; :59 Autopilot; :32 Limits.
    for (const id of ['linked', 'machine', 'project', 'harness', 'profile', 'gate', 'autopilot', 'limits']) expect(overlap(boxOfId(id), canvas), id).toBe(false)
    // Not Nodes either: assistant.md:7 "with no Node on the Canvas"; schedules.md:3 a rule, whose run is a
    // Session; flight-recorder.md:15 a screen in place of the Canvas; vendors.md, integrations.md,
    // masking.md, code-stories.md:14, pr-inbox.md, evidence.md, updates.md, onboarding.md: a choice, an
    // account, a setting, a file, a view, a line of a Ticket, the app's own update and its first run.
    for (const [id] of REFRESH_BLOCKS.filter(([block]) => block !== 'productSession')) expect(overlap(boxOfId(id), canvas), id).toBe(false)
  })

  it('the Ticket lies inside the Epic frame, and the Ready wave chip stands on it', () => {
    const epic = frame('epic')
    // concepts.md:37 "An Epic is a set of Tickets"; epic-frames.md:26 the chip "Ready wave · N" on the frame.
    expect(inside(boxOfId('ticket'), epic)).toBe(true)
    expect(inside(epic, frame('canvas'))).toBe(true)
    const wave = boxOfId('wave')
    expect(wave.y).toBeLessThan(epic.y)
    expect(wave.y + wave.height).toBeGreaterThan(epic.y)
    expect(blocks.get('wave')?.shape).toBe('chip')
    expect(en.scene.labels.wave).toBe('Ready wave · N')
  })

  it('draws exactly the Edges of the page, each with its line', () => {
    expect(MAP_SPEC.edges.map(edgeId).sort()).toEqual(
      [
        'linked->machine', //   :117 "A Linked machine is a Machine connected to this one by a 6-digit code."
        'linked->canvas', //    :118-120 "If access ... is on, the Linked machine ... opens the Canvas"
        'machine->project', //  :113-114 "A Project lives on exactly one Machine"
        'project->canvas', //   :10-11 "A Project has exactly one Canvas"
        'machine->harness', //  :96-97 "There is one Harness on a Machine"
        'harness->profile', //  :97 "it runs each Project by that Project's Profile"
        'profile->project', //  :97-99 the Profile says how to check changes, where the Tickets are, ...
        'harness->session', //  :94 "rules, skills, agents, scripts and hooks by which Claude agents carry out the work"
        'harness->gate', //     :94-95 "... carry out the work on a Project: Epics, Tickets, Waves, the Gate and review"
        'ticket->wave', //      :39-40 "can be taken up in parallel right now: open, with all blockers closed and no shared files"
        'autopilot->wave', //   :59 "Autopilot is the mode in which the Waves of an Epic run without a person"
        'autopilot->limits', // :59-60 "waits for Limits to reset"
        'session->subagent', // :81-82 "A Subagent is an agent that a Session started"
        'session->ticket', //   :90 "A Binding connects a Session or a Subagent to the Ticket or Epic it works on"
        'subagent->ticket', //  :90, the same sentence
        'session->card', //     :21-22 "It belongs to the Project and not to a Session, so any Session of the Project may change it"
        'session->browser', //  :26 "Sessions arrive signed in and never see the passwords"
      ].sort(),
    )
  })
})

describe('the areas of the Map: OTHER MACHINE, THIS MACHINE, NOT NODES', () => {
  const region = (label: string) => MAP_SPEC.regions!.find((each) => each.label === label)!
  /** A caption is 11 px: its text stands up to 11 units above its baseline. */
  const CAPTION = 11

  it('above the caption THIS MACHINE stands only the Linked machine, under OTHER MACHINE', () => {
    // concepts.md:117-120: the Linked machine is another Machine; everything else of the Map runs on this one
    // (:113-114 the Project, its Sessions and Gate; :96 the Harness; :59 Autopilot keeps this Machine awake).
    const thisMachine = region('thisMachine')
    const otherMachine = region('otherMachine')
    const linked = boxOfId('linked')
    expect(otherMachine.y).toBeLessThan(linked.y)
    expect(linked.y + linked.height).toBeLessThan(thisMachine.y - CAPTION)
    for (const block of MAP_SPEC.blocks) {
      if (block.id === 'linked') continue
      expect(boxOf(block).y, `${block.id} lies below THIS MACHINE`).toBeGreaterThan(thisMachine.y)
    }
    for (const each of MAP_SPEC.frames!) expect(each.y, each.block).toBeGreaterThan(thisMachine.y)
  })

  it('NOT NODES heads a column of its own, outside the Canvas frame: Autopilot, Limits, Run history, Schedule and the Assistant, and nothing else', () => {
    const notNodes = region('notNodes')
    const canvas = frame('canvas')
    expect(notNodes.x).toBeGreaterThan(canvas.x + canvas.width)
    const column = MAP_SPEC.blocks.filter((block) => boxOf(block).x >= notNodes.x).map((block) => block.id)
    // What works on this Machine beside Autopilot: flight-recorder.md:3-4 the timeline of one Autopilot run;
    // schedules.md:3-6 a Session started without a person, only on its own Machine; assistant.md:3 one per Machine.
    expect(column.sort()).toEqual(['assistant', 'autopilot', 'limits', 'runHistory', 'schedule'])
    for (const id of column) expect(boxOfId(id).y, id).toBeGreaterThan(notNodes.y)
  })

  it('AROUND THE CANVAS heads a band under the Canvas frame and the column of this Machine, with the eight other new blocks', () => {
    const around = region('aroundCanvas')
    const canvas = frame('canvas')
    const gate = boxOfId('gate')
    /** The caption stands below the Canvas frame and the Gate, the lowest block of the left column. */
    expect(around.y - CAPTION).toBeGreaterThan(Math.max(canvas.y + canvas.height, gate.y + gate.height))
    const band = MAP_SPEC.blocks.filter((block) => boxOf(block).y > around.y).map((block) => block.id)
    expect(band.sort()).toEqual(['codeStory', 'evidence', 'gettingStarted', 'integration', 'masking', 'pullRequests', 'update', 'vendor'])
    // None of them stands under NOT NODES.
    for (const id of band) expect(boxOfId(id).x + NODE_WIDTH, id).toBeLessThan(region('notNodes').x)
  })
})

describe('the labels and texts of the Map', () => {
  /** The Edge label's pill as LivingScene.tsx estimates it: 6.2 units a character, 14 of padding, 19 high, at the middle of the curve. */
  const pill = (edge: (typeof MAP_SPEC.edges)[number], text: string): Box => {
    const middle = edgeShape(blocks.get(edge.from)!, blocks.get(edge.to)!, edge).middle
    const width = text.length * 6.2 + 14
    return { x: middle.x - width / 2, y: middle.y - 9.5, width, height: 19 }
  }

  it.each(['en', 'ru'] as const)('%s: no Edge label covers a block when it is lit', (language) => {
    const labels = TOPIC_FILES[language].get(ID)!.scene.labels
    const covered = MAP_SPEC.edges.flatMap((edge) => {
      if (edge.label === undefined) return []
      const box = pill(edge, labels[edge.label]!)
      return MAP_SPEC.blocks.filter((block) => overlap(box, boxOf(block))).map((block) => `${edgeId(edge)} "${labels[edge.label!]}" over ${block.id}`)
    })
    expect(covered).toEqual([])
  })

  it('the Ticket enters the Ready wave chip from below, not along the Epic frame top edge it stands on', () => {
    const edge = MAP_SPEC.edges.find((each) => edgeId(each) === 'ticket->wave')!
    const tip = edgeShape(blocks.get('ticket')!, blocks.get('wave')!, edge).tip
    const wave = boxOfId('wave')
    expect(tip.y).toBe(wave.y + CHIP_HEIGHT)
    expect(tip.y).not.toBe(frame('epic').y)
  })

  it('the Ticket → Wave label says the whole condition: ready now', () => {
    // concepts.md:39-40: open, all blockers closed and no shared files; a list of two of the three would be wrong.
    expect(en.scene.labels.readyNow).toBe('ready now')
    expect(ru.scene.labels.readyNow).toBe('готов сейчас')
  })

  it.each(['en', 'ru'] as const)('%s: no note of a block breaks between a number and its unit', (language) => {
    const labels = TOPIC_FILES[language].get(ID)!.scene.labels
    for (const block of MAP_SPEC.blocks) {
      const lines = noteLines(labels[`${block.id}Note`]!, NODE_WIDTH)
      for (const line of lines.slice(0, -1)) expect(line, block.id).not.toMatch(/\d$/)
    }
  })

  it.each(['en', 'ru'] as const)('%s: says each thing once', (language) => {
    const text = TOPIC_FILES[language].get(ID)!
    const labels = text.scene.labels
    // No Edge label repeats the note of a block it joins.
    for (const edge of MAP_SPEC.edges) {
      if (edge.label === undefined) continue
      for (const end of [edge.from, edge.to]) expect(labels[edge.label], edgeId(edge)).not.toBe(labels[`${end}Note`])
    }
    // No step repeats a sentence of the summary.
    const summary = text.summary.join(' ')
    for (const step of MAP_SPEC.steps!) {
      for (const sentence of labels[step.caption]!.split(/(?<=\.)\s+/)) expect(summary, step.caption).not.toContain(sentence)
    }
    // "Computed and stored nowhere" is said once, of the Wave.
    const all = JSON.stringify(text)
    const phrase = language === 'en' ? /stored nowhere/g : /нигде не хранит/g
    expect(all.match(phrase)).toHaveLength(1)
    // One limit: what the Map leaves out. Nothing of a Topic not written yet, nothing the frame already shows.
    expect(text.underTheHood.limits).toHaveLength(1)
  })

  it('the summary opens with the Project, without a preamble', () => {
    expect(en.summary[0]).toMatch(/^A Project lives on one Machine/)
    expect(ru.summary[0]).toMatch(/^Project живёт на одной Machine/)
    expect(ru.scene.labels.hosts).toBe('держит')
  })
})

describe('where a block leads', () => {
  it('each block names a Topic of the spec and the page of docs/features/ that is its Full page', () => {
    for (const block of MAP_SPEC.blocks) {
      expect(SPEC_TOPICS, block.id).toContain(block.topic)
      expect(block.page, block.id).toMatch(/^docs\/features\/[\w-]+\.md$/)
      expect(existsSync(join(REPO, block.page!)), block.page).toBe(true)
    }
  })

  it('every Topic of the spec has a block, and every Topic of the registry but the Map and test Topics has one', () => {
    const named = new Set(MAP_SPEC.blocks.map((block) => block.topic))
    expect([...named].sort()).toEqual(SPEC_TOPICS)
    // A Topic added under another id than its block names would never be reached from the Map.
    for (const topic of GUIDE_TOPICS) if (topic.id !== ID && topic.devOnly !== true) expect(named, topic.id).toContain(topic.id)
  })

  it('each block of the twelve new Topics names its Topic and its Full page, and a step lights it', () => {
    for (const [id, topic, page] of REFRESH_BLOCKS) {
      expect(blocks.get(id)?.topic, id).toBe(topic)
      expect(blocks.get(id)?.page, id).toBe(page)
      expect(MAP_SPEC.steps!.some((step) => step.blocks.includes(id)), id).toBe(true)
    }
  })
})

describe('a click on a block of the Map', () => {
  const globals = globalThis as { worfy?: WorfyBridge }
  const svgPrototype = SVGElement.prototype as unknown as Record<string, unknown>
  let opened: string[]

  beforeEach(() => {
    opened = []
    globals.worfy = {
      invoke: (channel: string, input: unknown) => {
        if (channel === 'shell.openExternal') opened.push((input as { url: string }).url)
        return Promise.resolve({ ok: true, value: undefined })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    svgPrototype.getTotalLength = () => 100
    svgPrototype.getPointAtLength = (distance: number) => ({ x: distance, y: 0 })
    useGuide.setState({ open: true, topic: ID, build: { version: '0.3.0+e61cb1fe', packaged: true } })
  })

  afterEach(() => {
    delete globals.worfy
    delete svgPrototype.getTotalLength
    delete svgPrototype.getPointAtLength
    registry.hidden.clear()
    useGuide.setState({ open: false, topic: null, build: { version: null, packaged: null } })
  })

  const blockOf = (id: string) => document.querySelector<SVGGElement>(`[data-block="${id}"]`)!

  it('opens the Full page on GitHub, at the build commit, while its Topic is not written', async () => {
    // Whether worfy-guide 12 and 18 have registered these Topics or not, the Guide does not show them here.
    registry.hidden.add('harness').add('gate-and-github')
    render(<Scene labels={en.scene.labels} strings={GUIDE_STRINGS.en} />)
    const harness = blockOf('harness')
    expect(harness.getAttribute('role')).toBe('link')
    expect(harness.dataset.target).toBe('page')
    expect(harness.dataset.to).toBe('docs/features/harness.md')
    expect(harness.querySelector('title')?.textContent).toBe(GUIDE_STRINGS.en.openOnGitHub)
    fireEvent.click(harness)
    fireEvent.keyDown(blockOf('gate'), { key: 'Enter' })
    await act(() => Promise.resolve())
    expect(opened).toEqual([`${GUIDE_REPO_URL}/blob/e61cb1fe/docs/features/harness.md`, `${GUIDE_REPO_URL}/blob/e61cb1fe/docs/features/gate-and-github.md`])
    expect(useGuide.getState().topic).toBe(ID)
  })

  it('leads a block of a new Topic to its Full page while that Topic is not in the registry', async () => {
    // worfy-guide-refresh 11–22 register these Topics after this Ticket; until each does, its block opens the page.
    for (const [, topic] of REFRESH_BLOCKS) registry.hidden.add(topic)
    render(<Scene labels={en.scene.labels} strings={GUIDE_STRINGS.en} />)
    for (const [id, , page] of REFRESH_BLOCKS) {
      expect(blockOf(id).dataset.target, id).toBe('page')
      expect(blockOf(id).dataset.to, id).toBe(page)
    }
    fireEvent.click(blockOf('schedule'))
    await act(() => Promise.resolve())
    expect(opened).toEqual([`${GUIDE_REPO_URL}/blob/e61cb1fe/docs/features/schedules.md`])
    expect(useGuide.getState().topic).toBe(ID)
  })

  it('opens the Topic instead once the Guide shows it, and nothing on GitHub', async () => {
    // The Autopilot block has a Full page too (docs/features/autopilot.md); its Topic is written (worfy-guide 06).
    expect(shownTopics(true).map((topic) => topic.id)).toContain('autopilot')
    render(<Scene labels={en.scene.labels} strings={GUIDE_STRINGS.en} />)
    const autopilot = blockOf('autopilot')
    expect(autopilot.dataset.target).toBe('topic')
    expect(autopilot.dataset.to).toBe('autopilot')
    expect(autopilot.querySelector('title')).toBeNull()
    fireEvent.click(autopilot)
    await act(() => Promise.resolve())
    expect(useGuide.getState().topic).toBe('autopilot')
    expect(opened).toEqual([])
  })

  it('leads each block to its Topic when the Guide shows it, else to its Full page', () => {
    const shown = new Set(shownTopics(true).map((topic) => topic.id))
    render(<Scene labels={en.scene.labels} strings={GUIDE_STRINGS.en} />)
    for (const block of MAP_SPEC.blocks) {
      const written = shown.has(block.topic!)
      expect(blockOf(block.id).dataset.target, block.id).toBe(written ? 'topic' : 'page')
      expect(blockOf(block.id).dataset.to, block.id).toBe(written ? block.topic : block.page)
    }
  })
})
