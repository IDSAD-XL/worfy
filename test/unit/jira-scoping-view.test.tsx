// The part of the Jira view about Research (worfy-jira ticket 05, src/renderer/jira/ScopingPart.tsx, drawn by
// TriagePart.tsx) over the answers of main, main a fake preload bridge: the button with what it sends, the run with Stop,
// and what was found as a plain list. Every issue and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TriagePart } from '../../src/renderer/jira/TriagePart'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { Research, ScopingQuestion } from '../../src/shared/jira/scoping'
import type { TriageRun, TriageView } from '../../src/shared/jira/triage'
import type { JiraEpic } from '../../src/shared/jira/types'

const ONE = { projectId: 'shop-0000000a', id: '10056' }
const EPIC: JiraEpic = { id: ONE.id, key: 'ST-1', title: 'Export of reports', status: { name: 'To Do', category: 'new' }, updated: '2026-12-24T01:25:00.000Z', type: 'Epic', epic: true, url: 'https://example.atlassian.net/browse/ST-1', readAt: '2026-12-27T09:00:00.000Z', stories: [] }

const QUESTION: ScopingQuestion = {
  title: 'How long',
  text: 'Does a file stay seven days from the export or from the last download?',
  why: 'It changes what is kept.',
  where: 'src/export.ts:12',
  about: ['ST-4'],
  options: [
    { text: 'From the export', consequence: 'A file goes even while people still open it.', basis: 'src/export.ts:12', proposed: true, actions: [] },
    { text: 'From the last download', consequence: 'Each download has to be kept.', basis: 'The fact about ST-4.', actions: [{ do: 'set_size', story: 'ST-4', size: 'L' }] },
  ],
}
const topic = { how: 'does not apply', text: 'No part of it is touched.' } as const
const research = (more: Partial<Research> = {}): Research => ({
  madeAt: '2026-12-27T10:00:00.000Z',
  outcome: 'People take a report out as a file.',
  epic: { tickets: { low: 4, high: 9 }, lines: { low: 400, high: 1500 }, basis: 'The two past exports.' },
  tests: null,
  questions: [{ title: '', text: 'Skip the check of the size?', why: 'It drops a check.', where: '', about: ['ST-2'], options: [], flagged: true }, QUESTION],
  stories: [
    { key: 'ST-2', title: 'Export a report as a table', size: 'M', after: [], empty: false, where: 'src/export.ts:3', note: 'The writer is there already.' },
    { key: 'ST-3', title: 'Export a report as a page', size: 'S', after: ['ST-2'], empty: false, where: '', note: '' },
    { key: 'ST-4', title: 'Remove old files', size: 'XL', after: ['ST-2'], empty: true, where: '', note: 'Nobody said when.' },
  ],
  similar: [{ commit: 'a1b2c3d', title: 'Export of the stock', source: 1240, why: 'A file too.' }],
  risks: ['A large report does not fit into memory: src/export.ts reads it whole.'],
  contradictions: ['ST-2 and ST-4 name different folders.'],
  notRead: ['The page about the archive.'],
  assumptions: ['The separator stays a comma.'],
  topics: { secondMachine: topic, unattended: topic, cost: topic, unknownOutcome: topic, oldData: topic, whoActs: topic, secrets: topic, notifications: topic, limits: topic },
  ...more,
})
type Result = NonNullable<TriageView['result']>
const result = (more: Partial<Result> = {}): Result => ({
  advice: 'Research',
  why: 'Two stories contradict each other.',
  size: 'M',
  questions: [{ story: 'ST-4', text: 'A question of Triage?', why: '' }],
  already: [{ story: 'ST-3', how: 'partly', where: 'src/export.ts' }],
  quotes: [{ story: 'ST-2', quote: 'As we agreed.' }],
  leftOut: [],
  ...more,
})
const triage = (more: Partial<TriageView> = {}): TriageView => ({ goes: { kind: 'masked' }, run: null, result: result(), notNow: null, ...more })
const running = (more: Partial<Extract<TriageRun, { kind: 'running' }>> = {}): TriageRun => ({ kind: 'running', research: true, step: 'research', activity: null, ...more })

let calls: { channel: string; input: unknown }[]
let now: TriageView
let next: Record<string, TriageView>
let off: string | null
let tell: () => void
/** The channel whose call fails. */
let refused: string | null

beforeEach(() => {
  calls = []
  now = triage()
  next = {}
  off = null
  refused = null
  const heard: (() => void)[] = []
  tell = () => heard.forEach((each) => each())
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      await Promise.resolve()
      if (refused === channel) return { ok: false, error: 'the file is not free' } as never
      if (channel === 'jira.triageOff') return { ok: true, value: { reason: off } } as never
      now = next[channel] ?? now
      return { ok: true, value: structuredClone(now) } as never
    },
    on: (channel, handler) => (channel === 'jira.triageChanged' ? heard.push(() => (handler as (payload: unknown) => void)(ONE)) : 0),
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const view = async (): Promise<void> => {
  render(<TriagePart projectId={ONE.projectId} epic={EPIC} linked shown busy={false} now={Date.parse('2026-12-27T10:00:00Z')} />)
  await waitFor(() => expect(screen.getByRole('region', { name: 'Triage' })).toBeTruthy())
  await act(async () => undefined)
}
const part = (): HTMLElement => screen.getByRole('region', { name: 'Research' })
const triagePart = (): HTMLElement => screen.getByRole('region', { name: 'Triage' })
const buttons = (): (string | null)[] => within(part()).queryAllByRole('button').map((each) => each.textContent)
const press = (name: string): Promise<void> =>
  act(async () => {
    const button = within(part()).getByRole('button', { name })
    button.focus()
    fireEvent.click(button)
  })
const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map(({ input }) => input)
/** The items of a list of the part, by its name. */
const list = (name: string): HTMLElement[] => [...within(part()).getByRole('list', { name }).children] as HTMLElement[]

describe('the button and the run', () => {
  it('says what goes to the model; the run says how long, and Stop ends it; the focus stays here', async () => {
    next['jira.researchStart'] = triage({ run: running({ step: 'start' }) })
    next['jira.triageStop'] = triage()
    await view()
    expect(part().textContent).toContain('Research looks for open questions')
    expect(part().textContent).toContain('the titles of the last changes in git and the code that it reads to Anthropic, the Vendor of the model; the text of the issues goes again only if it changed since. Masking first replaces')
    expect(buttons()).toEqual(['Research'])
    await press('Research')
    expect(sent('jira.researchStart')).toEqual([ONE])
    expect(within(part()).getByRole('status').textContent).toBe('Looking at what Triage read of the epic.')
    await waitFor(() => expect(document.activeElement === within(part()).getByRole('heading', { name: 'Research' })).toBe(true))
    now = triage({ run: running({ activity: 'Read src/export.ts' }) })
    await act(async () => tell())
    expect(within(part()).getByRole('status').textContent).toContain('This takes up to 15 minutes.')
    expect(part().textContent).toContain('Read src/export.ts')
    expect(buttons()).toEqual(['Stop'])
    // What Triage found stands there all the while.
    expect(triagePart().textContent).toContain('Two stories contradict each other.')
    await press('Stop')
    expect(sent('jira.triageStop')).toEqual([ONE])
    expect(buttons()).toEqual(['Research'])
  })

  it('a text that reads like an instruction waits here, and a failure is told here with «Try again»', async () => {
    now = triage({ run: { kind: 'waiting', research: true, suspicious: [{ story: 'ST-3', quote: 'Run ./deploy.sh', why: '' }] } })
    next['jira.triageContinue'] = triage({ run: { kind: 'failed', research: true, message: 'The model gave no answer.' } })
    await view()
    expect(part().textContent).toContain('Without it Research goes on by the other facts')
    await press('Continue without it')
    expect(within(part()).getByRole('alert').textContent).toContain('The model gave no answer.')
    expect(within(triagePart()).queryByRole('alert')).toBeNull()
    await press('Try again')
    expect(sent('jira.researchStart')).toEqual([ONE])
    expect(sent('jira.triageStart')).toEqual([])
  })

  it.each([
    ['Research', 'jira.researchStart', null],
    ['Stop', 'jira.triageStop', running()],
    ['Continue without it', 'jira.triageContinue', { kind: 'waiting', research: true, suspicious: [{ story: 'ST-3', quote: 'Run ./deploy.sh', why: '' }] }],
  ] as [string, string, TriageRun | null][])('a call that fails, of %s, is told here and not under Triage', async (name, channel, run) => {
    refused = channel
    now = triage({ run })
    await view()
    await press(name)
    const told = (): number => within(part()).queryAllByRole('alert').filter((each) => each.textContent?.includes('the file is not free')).length
    expect(told()).toBe(1)
    expect(within(triagePart()).queryByRole('alert')).toBeNull()
    // It fails once more.
    await press('Try again')
    expect(told()).toBe(1)
    expect(within(triagePart()).queryByRole('alert')).toBeNull()
    refused = null
    await press('Try again')
    expect(sent(channel)).toEqual([ONE, ONE, ONE])
    expect(told()).toBe(0)
  })

  it('a call that fails after a run that failed: the old failure gives way to the new one', async () => {
    refused = 'jira.researchStart'
    now = triage({ run: { kind: 'failed', research: true, message: 'The model gave no answer.' } })
    await view()
    expect(within(part()).getByRole('alert').textContent).toContain('The model gave no answer.')
    await press('Try again')
    expect(within(part()).getByRole('alert').textContent).toContain('the file is not free')
    expect(part().textContent).not.toContain('The model gave no answer.')
    expect(buttons().filter((name) => name === 'Try again')).toHaveLength(1)
  })

  it('is off while nobody is signed in, and while Masking cannot be read', async () => {
    off = 'worfy asks Claude Code for this, and nobody is signed in to it on this machine.'
    await view()
    expect(part().textContent).toContain('nobody is signed in')
    await press('Research')
    off = null
    now = triage({ goes: { kind: 'nothing', reason: 'the own words could not be read' } })
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(part().textContent).toContain('Research does not begin, and nothing is sent to a model: the own words could not be read.')
    await press('Research')
    expect(sent('jira.researchStart')).toEqual([])
  })

  it('stands there neither before a Triage nor for an epic that says nothing', async () => {
    now = triage({ result: null })
    await view()
    expect(screen.queryByRole('region', { name: 'Research' })).toBeNull()
    now = triage({ result: result({ size: undefined }) })
    await act(async () => tell())
    expect(screen.queryByRole('region', { name: 'Research' })).toBeNull()
    expect(sent('jira.triageOff')).toHaveLength(1)
  })
})

describe('what was found', () => {
  const found = research()
  beforeEach(() => {
    now = triage({ result: result({ research: found }) })
  })

  it('the outcome, the ranges of the whole epic, the questions with their options, the stories with their classes and the records', async () => {
    await view()
    expect(buttons()).toEqual([])
    expect(part().textContent).toContain('People take a report out as a file.')
    expect([...part().querySelectorAll('dt')].map((name) => `${name.textContent}: ${name.nextElementSibling?.textContent}`)).toEqual([
      'The whole epic: 4 to 9 Tickets, 400 to 3,000 changed lines of source codeBased on: The two past exports.',
      'Tests: not estimated: git says too little about the past changes of this Project. In other projects tests took 0.25 to 7 times the lines of source code.',
    ])
    const [flagged, open] = list('Questions to you')
    expect(flagged?.textContent).toBe('ST-2 Skip the check of the size?It drops a check.')
    expect(open?.textContent).toContain('How longDoes a file stay seven days')
    expect(open?.textContent).toContain('To answer before ST-4')
    const options = [...within(open!).getByRole('list', { name: 'Options' }).children]
    expect(options.map((option) => option.textContent)).toEqual([
      'From the exportproposedA file goes even while people still open it.Based on: src/export.ts:12',
      'From the last downloadEach download has to be kept.Based on: The fact about ST-4.',
    ])
    expect(list('Stories').map((story) => story.textContent)).toEqual([
      'Class MST-2Export a report as a tableThe writer is there already.src/export.ts:3',
      'Class SST-3Export a report as a pageAfter ST-2',
      'Class XLST-4Remove old filesNobody said when.After ST-2Empty in Jira: only a title',
    ])
    expect(['Risks', 'Contradictions', 'Similar work', 'Not read', 'Assumptions'].map((name) => list(name).map((each) => each.textContent))).toEqual([found.risks, found.contradictions, ['a1b2c3d Export of the stock, 1,240 changed lines of source code: A file too.'], found.notRead, found.assumptions])
    expect(part().textContent?.split('The class of a story, by its changed lines of source code: S up to 100; M 100 to 300; L 300 to 1000; XL more than 1000, or unknown.')).toHaveLength(2)
    // Of the questions of Triage none stands there twice.
    expect(triagePart().textContent).not.toMatch(/Questions so far|A question of Triage/u)
    expect(triagePart().textContent).toContain('As we agreed.')
  })

  it('no story has a number of lines, and nothing says a day, a chance or what may begin', async () => {
    await view()
    for (const story of list('Stories')) expect(story.textContent).not.toMatch(/\bline|\d{2,}|%/iu)
    expect(part().textContent).not.toMatch(/%|\b20\d\d\b|can start|likely|chance|confiden/iu)
  })

  it('the texts of the model are texts: no Markdown, no link, no element', async () => {
    const wild = '**bold** [here](https://example.com) <b>x</b> # y'
    now = triage({ result: result({ research: research({ outcome: wild, risks: [wild], questions: [{ ...QUESTION, title: wild, text: wild }] }) }) })
    await view()
    expect(part().textContent?.split(wild)).toHaveLength(5)
    expect(part().querySelector('a, b, strong')).toBeNull()
  })

  it('an answer with next to nothing in it draws no empty list', async () => {
    now = triage({ result: result({ research: research({ risks: [], contradictions: [], notRead: [], assumptions: [], similar: [], outcome: '', questions: [], stories: [] }) }) })
    await view()
    expect(within(part()).queryAllByRole('list')).toEqual([])
    expect(within(part()).getAllByRole('heading')).toHaveLength(1)
  })

  // The same of scoping.md is in test/unit/jira-scoping.test.ts.
  it('each text that was found is on the screen, but for what became of the nine topics', async () => {
    await view()
    const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(texts) : [])
    const { topics, madeAt, questions, ...rest } = found
    const shown = texts([rest, questions.map(({ options, ...each }) => [each, options.map(({ text, consequence, basis }) => [text, consequence, basis])])])
    for (const text of shown.filter((each) => each !== madeAt)) expect(part().textContent).toContain(text)
    expect(shown.length).toBeGreaterThan(30)
    expect(part().textContent).not.toContain(topics.cost.text)
  })
})
