// The Scoping screen (worfy-jira ticket 09): src/renderer/jira/ScopingPart.tsx with the questions, the stories and the size,
// drawn by TriagePart.tsx over a stand-in for main that keeps the answers by main's own rules. The rules themselves are in
// test/unit/jira-plan-state.test.ts, main's side in test/contract/jira-decisions.test.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetOwnWords, ownWordsOf } from '../../src/renderer/jira/own-words'
import { TriagePart } from '../../src/renderer/jira/TriagePart'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { PlanChange } from '../../src/shared/jira/plan-state'
import type { JiraEpic } from '../../src/shared/jira/types'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { inOrder } from '../../src/shared/jira/scoping'
import { EPIC, FakeMain, ONE, QUESTIONS, research, result, STORIES } from '../fixtures/jira/scoping'
import { ms } from '../time-scale'

let main: FakeMain
let calls: { channel: string; input: unknown }[]
let tell: () => void
/** Holds the answers of `jira.decide` while it is a promise. */
let hold: Promise<void> | null
let refuse: string | null
/** Holds the next answer of `jira.triage`, which says what main had when it was asked. */
let load: Promise<void> | null
let copied: string[]
/** The heads of the questions that were scrolled into view: jsdom has no such call. */
let scrolled: (string | undefined)[]

beforeEach(() => {
  main = new FakeMain()
  calls = []
  hold = null
  refuse = null
  load = null
  copied = []
  scrolled = []
  Element.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this.dataset.question)
  }
  const heard: (() => void)[] = []
  tell = () => heard.forEach((each) => each())
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      if (channel === 'jira.decide') {
        // Main takes it when it comes; the window hears of it later.
        const answer = refuse === null ? { ok: true, value: main.decide(input as never) } : { ok: false, error: refuse }
        await hold
        return answer as never
      }
      await Promise.resolve()
      if (channel === 'jira.triage' && load !== null) {
        const answer = main.view()
        const until = load
        load = null
        await until
        return { ok: true, value: answer } as never
      }
      if (channel === 'jira.triageOff') return { ok: true, value: { reason: null } } as never
      return { ok: true, value: channel === 'shell.openExternal' ? { url: '' } : main.view() } as never
    },
    on: (channel, handler) => (channel === 'jira.triageChanged' ? heard.push(() => (handler as (payload: unknown) => void)(ONE)) : 0),
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) } })
})
afterEach(() => {
  cleanup()
  forgetOwnWords(ONE.projectId, [])
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  resetToasts()
  Reflect.deleteProperty(navigator, 'clipboard')
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

const view = async (epic: JiraEpic = EPIC): Promise<void> => {
  render(<TriagePart projectId={ONE.projectId} epic={epic} linked shown busy={false} now={Date.parse('2026-12-27T10:00:00Z')} />)
  await waitFor(() => expect(screen.getByRole('region', { name: 'Research' })).toBeTruthy())
  await act(async () => undefined)
}
const part = (): HTMLElement => screen.getByRole('region', { name: 'Research' })
const decide = (): HTMLElement => screen.getByRole('region', { name: 'Decide' })
const settle = (): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve)))
/** A press of the mouse, or of a key when `detail` is 0, as a browser gives it. */
const press = async (element: HTMLElement, detail = 1): Promise<void> => {
  await act(async () => {
    element.focus()
    fireEvent.click(element, { detail })
  })
  await settle()
}
const button = (name: string | RegExp, within_ = part()): HTMLElement => within(within_).getByRole('button', { name })
const radio = (name: RegExp): HTMLElement => within(decide()).getByRole('radio', { name })
/** The head of question `q<id>`. */
const head = (id: number): HTMLElement => decide().querySelector<HTMLElement>(`[data-question="q${id}"]`)!
/** Opens question `q<id>`, also one behind «All questions»; one that is open stays so. */
const ask = async (id: number, detail?: number): Promise<void> => {
  if (decide().querySelector(`[data-question="q${id}"]`) === null) await press(button(/^All questions/u))
  if (head(id).getAttribute('aria-expanded') !== 'true') await press(head(id), detail)
}
const openQuestion = (): string | null | undefined => decide().querySelector('[data-question][aria-expanded="true"]')?.textContent
const verdict = (): string | null | undefined => part().querySelector('.w-jira-plan__verdict')?.textContent
const foot = (): string | null | undefined => part().querySelector('.w-jira-plan__foot p')?.textContent
const size = (): string | null => within(part()).getByRole('img', { name: /^Size/u }).getAttribute('aria-label')
/** The stories of a column, each as its card says it. */
const column = (name: string): (string | null)[] => {
  const heading = within(part()).getByRole('heading', { name: new RegExp(`^${name} · `, 'u') })
  const list = heading.parentElement!.querySelector('ul')
  const cards = list === null ? [] : [...list.children]
  expect(heading.textContent).toBe(`${name} · ${cards.length}`)
  return cards.map((card) => card.textContent)
}
const card = (title: string): HTMLElement => button(title, screen.getByRole('region', { name: 'Stories' })).closest('li')!
const answered = (changes: PlanChange[] = main.asked) => changes.flatMap((change) => (change.do === 'answer' ? [change.answers] : []))

describe('the screen', () => {
  it('says what is missing, and an answer moves the stories and the size at once, before main has said yes', async () => {
    await view()
    expect(verdict()).toBe('5 answers away from a plan')
    expect(part().textContent).toContain('People take a report out as a file.')
    expect(size()).toBe('Size: 400 to 1,800 changed lines, the whole epic')
    expect(column('Can start')).toEqual([])
    expect(column('Waits')).toEqual([
      'Export a report as a tableST-2Mquestion 2question 4question 5',
      'Export a report as a pageST-3Squestion 2',
      'Remove old filesST-4Mquestion 1',
      'Send a file by mailST-5Mquestion 3',
      'A page about exportsST-6Sempty in Jira',
    ])
    expect(column('Left out')).toEqual(['Header rowST-7Sclosed in Jira'])
    expect(foot()).toBe('No story can start yet')
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await ask(4)
    await press(radio(/^The one of the shop/u))
    expect(column('Can start')).toEqual(['Send a file by mailST-5M'])
    expect(verdict()).toBe('4 answers away from a plan')
    await ask(2)
    await press(radio(/^From the last download/u))
    expect(size()).toBe('Size: 600 to 2,500 changed lines, the whole epic, rough')
    expect(card('Remove old files').textContent).toContain('M → L')
    // One write after another.
    expect(main.asked).toHaveLength(1)
    release()
    hold = null
    await settle()
    expect(main.asked).toHaveLength(2)
    expect(main.decisions.revision).toBe(2)
    expect(column('Can start')).toEqual(['Send a file by mailST-5M'])
    expect(foot()).toBe('1 story: 1 M. 4 more can join later')
    expect(calls.filter(({ channel }) => channel.startsWith('jira.research') || channel === 'jira.triageStart')).toEqual([])
  })

  it('no story has a number of lines, and nothing says a day, a chance or that a story will succeed', async () => {
    await view()
    for (const { title } of STORIES) await press(within(card(title)).getByRole('button', { name: title }))
    for (const { title } of STORIES) {
      await press(within(card(title)).getByRole('button', { name: title }))
      expect(card(title).textContent?.replaceAll(/src\/\w+\.ts:\d+|ST-\d|question \d/gu, '')).not.toMatch(/\blines?\b|\d|%/iu)
      await press(within(card(title)).getByRole('button', { name: title }))
    }
    expect(part().textContent).not.toMatch(/%|\b20\d\d\b|likely|chance|confiden/iu)
  })

  it('«question 2» opens that question and takes the focus there; the open question marks its stories', async () => {
    main.found = research({ questions: inOrder(QUESTIONS.map((each) => (each.id === 'q5' ? { ...each, about: ['ST-5'] } : each)).toSorted((one, other) => one.id.localeCompare(other.id))) })
    await view()
    const lit = () => [...part().querySelectorAll('.w-jira-story--lit')].map((each) => (each as HTMLElement).dataset.story)
    expect(openQuestion()).toBe('1Does a file stay seven days from the export or from the last download?ST-4')
    expect(lit()).toEqual(['ST-4'])
    await press(within(card('Export a report as a page')).getByRole('button', { name: 'question 2' }))
    expect(openQuestion()).toBe('2Which separator has the table?ST-2, ST-3')
    expect(document.activeElement).toBe(head(3))
    expect(lit()).toEqual(['ST-2', 'ST-3'])
    // The sixth stands behind «All questions»: it is drawn once it is asked for.
    expect(decide().querySelectorAll('[data-question]')).toHaveLength(5)
    await press(within(card('Export a report as a table')).getByRole('button', { name: 'question 6' }))
    expect(openQuestion()).toBe('6How large may a report be?ST-2')
    expect(document.activeElement).toBe(head(7))
    expect(scrolled).toEqual(['q3', 'q7'])
    await press(button('All questions (7)'))
    expect(decide().querySelectorAll('[data-question]')).toHaveLength(7)
  })

  it('a story shows its place in the code, its note and why it waits; the person takes it out and in, and the focus goes with it', async () => {
    await view()
    const name = 'Export a report as a table'
    await press(within(card(name)).getByRole('button', { name }))
    expect(card(name).textContent).toContain('The writer is there already.')
    expect(card(name).textContent).toContain('src/export.ts:3')
    await press(within(card(name)).getByRole('button', { name: 'Leave out of the plan' }))
    expect(column('Left out')).toEqual([expect.stringContaining('ST-2Mby you'), 'Header rowST-7Sclosed in Jira'])
    expect(document.activeElement).toBe(within(card(name)).getByRole('button', { name }))
    // The size is the same, and a story after it says that it is left out.
    expect(size()).toBe('Size: 400 to 1,800 changed lines, the whole epic')
    await ask(2)
    await press(radio(/^From the export/u))
    await press(within(card('Remove old files')).getByRole('button', { name: 'Remove old files' }))
    expect(card('Remove old files').textContent).toContain('ST-2 goes first and is left out of the plan.')
    await press(within(card(name)).getByRole('button', { name }))
    await press(within(card(name)).getByRole('button', { name: 'Take into the plan' }))
    expect(column('Left out')).toEqual(['Header rowST-7Sclosed in Jira'])
    expect(main.decisions.out).toEqual([])
    // What Jira closed, and what an answer took out, has no such button.
    await press(within(card('Header row')).getByRole('button', { name: 'Header row' }))
    expect(within(card('Header row')).queryByRole('button', { name: /plan/u })).toBeNull()
  })

  it('stories that go after each other are all shown, and say that they wait in a circle', async () => {
    const [one, two, ...rest] = STORIES
    main.found = research({ questions: [], stories: [{ ...one!, after: ['ST-3'] }, { ...two!, after: ['ST-2'] }, ...rest.slice(3)] })
    await view()
    expect(column('Waits')).toEqual(['Export a report as a tableST-2Mafter ST-3', 'Export a report as a pageST-3Safter ST-2'])
    await press(within(card(one!.title)).getByRole('button', { name: one!.title }))
    expect(card(one!.title).textContent).toContain('These stories go after each other in a circle, so none of them can start.')
    expect(verdict()).toBe('No story can start yet')
    // There is no question to answer.
    expect(part().textContent).toContain('No story waits for your answer. Each story under Waits says what it waits for.')
    expect(part().textContent).not.toContain('Answer a question, and its stories come here.')
  })

  it('an epic without a story says so, in one sentence, until an answer adds one', async () => {
    main.found = research({ stories: [], questions: QUESTIONS.filter(({ id }) => id === 'q5') })
    await view({ ...EPIC, stories: [] })
    const board = (): HTMLElement => screen.getByRole('region', { name: 'Stories' })
    expect(board().textContent).toBe('StoriesJira has no story in this epic. One that an answer adds comes here.')
    await ask(5)
    await press(radio(/^They are moved/u))
    expect(column('Can start')).toEqual(['Move the old filesNew storyS'])
    expect(board().textContent).not.toContain('Jira has no story')
    cleanup()
    // No answer can add one.
    main = new FakeMain(research({ stories: [], questions: QUESTIONS.filter(({ id }) => id === 'q6') }))
    await view({ ...EPIC, stories: [] })
    expect(board().textContent).toBe('StoriesJira has no story in this epic.')
  })

  it('stories that are all left out stand in their column: Jira has them', async () => {
    main.found = research({ stories: STORIES.filter(({ key }) => key === 'ST-7'), questions: [] })
    await view()
    expect(column('Left out')).toEqual(['Header rowST-7Sclosed in Jira'])
    expect(part().textContent).toContain('Every story is left out of the plan.')
    expect(part().textContent).not.toContain('Jira has no story')
  })

  it('an answer adds a story: «New story», with what it changes in the size', async () => {
    await view()
    await ask(5)
    await press(radio(/^They are moved/u))
    expect(column('Can start')).toEqual(['Move the old filesNew storyS'])
    expect(size()).toBe('Size: 400 to 1,900 changed lines, the whole epic, rough')
    await press(button('Move the old files'))
    expect(card('Move the old files').textContent).toContain('Jira does not have it, and worfy writes none there.')
  })

  it('a story that is in an Epic already stands in Left out with its name', async () => {
    main.also = { taken: [{ story: 'ST-5', epic: 'shop-mail' }] }
    await view()
    expect(column('Left out')).toEqual(['Send a file by mailST-5Min the Epic shop-mail', 'Header rowST-7Sclosed in Jira'])
  })

  it('the records stand behind tabs with their numbers; the scale says what it cannot show', async () => {
    await view()
    const tabs = within(part()).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Risks 2', 'Contradictions 1', 'Similar work 2', 'Not read 1', 'Assumptions 1'])
    expect(within(part()).getByRole('tabpanel').textContent).toContain('The library of the mail is old.')
    await press(tabs[2]!)
    expect(within(part()).getByRole('tabpanel').textContent).toBe('Export of the stock a1b2c3d, 1,240 changed lines of source code: A file too.Mail with the bill b2c3d4e, 260 changed lines of source code: The same library.')
    const scale = within(part()).getByRole('img', { name: /^Size/u })
    const about = scale.getAttribute('aria-description')
    for (const said of ['not a sum of its stories', 'doubled already: every miss of the trials was too low', 'Tests come on top: 0.4 to 1.6 times the lines', '7, 9 and 18 stories were added later', 'such a shift is rough']) expect(about).toContain(said)
    // By the root of the lines: the end of the scale is past every answer, 3,600 here.
    const place = (lines: number): number => Math.sqrt(lines / 3600) * 100
    const styles = [...scale.querySelectorAll<HTMLElement>('.w-jira-span__past')].map(({ style }) => parseFloat(style.left))
    expect(styles).toEqual([expect.closeTo(place(1240), 3), expect.closeTo(place(260), 3)])
    const { left, width } = scale.querySelector<HTMLElement>('.w-jira-span__range')!.style
    expect([parseFloat(left), parseFloat(left) + parseFloat(width)]).toEqual([expect.closeTo(place(400), 3), expect.closeTo(place(1800), 3)])
    expect(part().textContent).toContain('4 to 9 Tickets, based on: The two past exports.')
  })

  it('the texts of the model are texts: no Markdown, no link, no element', async () => {
    const wild = '**bold** [here](https://example.com) <b>x</b> # y'
    const [flagged, asked] = QUESTIONS
    main.found = research({ outcome: wild, risks: [wild], stories: [{ ...STORIES[0]!, title: wild, note: wild }], questions: [{ ...asked!, text: wild, why: wild, options: asked!.options.map((option) => ({ ...option, consequence: wild, basis: wild })) }, flagged!] })
    await view()
    await press(button(wild, screen.getByRole('region', { name: 'Stories' })))
    expect(part().textContent!.split(wild).length).toBeGreaterThan(10)
    expect(part().querySelector('a, b, em')).toBeNull()
  })

  it('a Research with next to nothing in it has no empty list, and one without a title shows that of Jira', async () => {
    main.found = research({ questions: [], stories: [{ ...STORIES[0]!, title: '' }], risks: [], contradictions: [], similar: [], notRead: [], assumptions: [], outcome: '' })
    await view()
    expect(verdict()).toBe('Ready to plan: 1 story')
    expect(decide().textContent).toBe('DecideResearch found no open question.')
    expect(column('Can start')).toEqual(['Export a report as a tableST-2M'])
    expect(within(part()).getByRole('tabpanel').textContent).toBe('Research names none.')
    for (const list of within(part()).queryAllByRole('list')) if (list.closest('.w-jira-decide') === null) expect(list.children.length).toBeGreaterThan(0)
  })
})

describe('the answers', () => {
  it('«Take all proposed» answers what has no answer and leaves the rest', async () => {
    await view()
    await ask(2)
    await press(radio(/^Never/u))
    await ask(4)
    await press(radio(/^Ask the team/u))
    await press(button('Take all proposed'))
    expect(answered().at(-1)).toEqual(['q3', 'q6', 'q7', 'q5'].map((id) => ({ question: id, answer: { kind: 'option', text: QUESTIONS.find((each) => each.id === id)!.options[0]!.text } })))
    expect(Object.fromEntries(main.decisions.answers.map(({ question, answer }) => [question, answer]))).toMatchObject({ q2: { kind: 'option', text: 'Never' }, q4: { kind: 'team' } })
    // Of the two that are left one is the Reader's, which has nothing proposed.
    expect(decide().textContent).toContain('6 of 7')
    expect(within(decide()).queryByRole('button', { name: 'Take all proposed' })).toBeNull()
    expect(column('Left out')).toEqual(['Remove old filesST-4Mby the answer to question 1', 'Header rowST-7Sclosed in Jira'])
    expect(verdict()).toBe('2 stories can start, 1 question waits for the team, 1 empty story waits for the team')
    // The button is gone: the focus goes on to the one question that is left.
    expect(document.activeElement).toBe(head(1))
    expect(openQuestion()).toContain('Skip the check of the size?')
    expect(decide().textContent).toContain('The text of the epic asks for this or says that it is agreed, so worfy proposes nothing: a person decides.')
  })

  it('«Take all proposed» that leaves no question takes the focus to «Decide»; the others say nothing of what the text asks for', async () => {
    main.found = research({ questions: QUESTIONS.filter(({ flagged }) => flagged !== true) })
    await view()
    expect(decide().textContent).not.toContain('worfy proposes nothing')
    await press(button('Take all proposed'))
    expect(decide().textContent).toContain('6 of 6')
    expect(document.activeElement).toBe(within(decide()).getByRole('heading', { name: 'Decide' }))
  })

  it('arrows that follow each other fast: of those that wait only the last one is written, and nothing of another question is lost', async () => {
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await view()
    await ask(4)
    await press(radio(/^The one of the shop/u))
    await ask(2)
    for (const [from, key] of [[/^From the export/u, 'ArrowDown'], [/^From the last download/u, 'ArrowDown'], [/^Never/u, 'ArrowDown']] as const) await act(async () => void fireEvent.keyDown(radio(from), { key }))
    expect(radio(/^Ask the team/u).getAttribute('aria-checked')).toBe('true')
    release()
    hold = null
    await settle()
    expect(answered()).toEqual([[expect.objectContaining({ question: 'q4' })], [{ question: 'q2', answer: { kind: 'team' } }]])
    expect(within(part()).queryByRole('alert')).toBeNull()
  })

  it('an answer of main that was asked for before the write and comes after it takes nothing back', async () => {
    await view()
    const old = main.view()
    let release = (): void => undefined
    const late = new Promise<void>((resolve) => (release = resolve))
    const now = main.view.bind(main)
    main.view = () => old
    load = late
    await act(async () => tell())
    main.view = now
    await ask(2)
    await press(radio(/^Never/u))
    expect(column('Left out')).toHaveLength(2)
    release()
    await settle()
    expect(column('Left out')).toHaveLength(2)
    expect(head(2).textContent).toContain('How long: «Never»')
  })

  it('a question that Research took away: the next one opens and stays open while the arrows go over it; the focus stays in Research', async () => {
    await view()
    await ask(3)
    act(() => radio(/^A comma/u).focus())
    main.found = research({ madeAt: '2026-12-27T11:00:00.000Z', questions: QUESTIONS.filter(({ id }) => id !== 'q3') })
    await act(async () => tell())
    expect(openQuestion()).toContain('Does a file stay seven days')
    expect(document.activeElement).toBe(within(part()).getByRole('heading', { name: 'Research' }))
    const first = radio(/^From the export/u)
    act(() => first.focus())
    await act(async () => void fireEvent.keyDown(first, { key: 'ArrowDown' }))
    await settle()
    expect(openQuestion()).toContain('Does a file stay seven days')
    expect(document.activeElement).toBe(radio(/^From the last download/u))
  })

  it('with the arrows: each choice counts, the focus stays in «Decide» and the question stays open', async () => {
    await view()
    await ask(2, 0)
    const [first, second] = [radio(/^From the export/u), radio(/^From the last download/u)]
    act(() => first.focus())
    await act(async () => void fireEvent.keyDown(first, { key: 'ArrowDown' }))
    await settle()
    expect(document.activeElement).toBe(second)
    expect(second.getAttribute('aria-checked')).toBe('true')
    expect(card('Remove old files').textContent).toContain('M → L')
    expect(main.decisions.answers).toMatchObject([{ question: 'q2', answer: { kind: 'option', text: 'From the last download' } }])
    expect(openQuestion()).toContain('Does a file stay seven days')
    await act(async () => void fireEvent.keyDown(second, { key: 'ArrowUp' }))
    await settle()
    expect(document.activeElement).toBe(radio(/^From the export/u))
    expect(decide().contains(document.activeElement)).toBe(true)
    expect(main.decisions.answers).toMatchObject([{ answer: { text: 'From the export' } }])
    // On with the keyboard: the focus goes to the next one without an answer.
    await press(button('Next question'), 0)
    expect(document.activeElement).toBe(head(3))
    expect(openQuestion()).toContain('Which separator has the table?')
  })

  it('with the mouse: the next question without an answer opens, and the focus goes to it', async () => {
    await view()
    await ask(2)
    await press(radio(/^From the export/u))
    expect(openQuestion()).toContain('Which separator has the table?')
    expect(document.activeElement).toBe(head(3))
    expect(head(2).textContent).toBe('1How long: «From the export»ST-4')
  })

  it('«Other answer» is kept once it is saved: the stories go on, and it says that the size has not changed', async () => {
    await view()
    await ask(2)
    const before = size()
    await press(radio(/^Other answer/u))
    const field = (): HTMLTextAreaElement => within(decide()).getByRole<HTMLTextAreaElement>('textbox', { name: 'Your answer' })
    expect(document.activeElement).toBe(field())
    expect(decide().textContent).toContain('The size does not change: «Research again» counts it.')
    expect(main.asked).toEqual([])
    await press(button('Save'))
    expect(main.asked).toEqual([])
    fireEvent.change(field(), { target: { value: ' Thirty days, as the bills. ' } })
    await press(button('Save'))
    expect(answered()).toEqual([[{ question: 'q2', answer: { kind: 'other', text: 'Thirty days, as the bills.' } }]])
    expect(decide().textContent).toContain('Saved. The stories do not wait for it any more. The size has not changed: «Research again» counts your answer.')
    expect(column('Waits').join()).not.toContain('question 1')
    expect(size()).toBe(before)
    // What main kept went through Masking: it stands in the field in place of what was typed.
    main.decisions = { ...main.decisions, answers: main.decisions.answers.map((each) => ({ ...each, answer: { kind: 'other', text: 'Ask ‹NAME_1›.' } })) }
    await act(async () => tell())
    expect(field().value).toBe('Ask ‹NAME_1›.')
    // Research counted it.
    main.found = research({ questions: QUESTIONS.map((each) => (each.id === 'q2' ? { ...each, taken: 'Ask ‹NAME_1›.' } : each)) })
    await act(async () => tell())
    expect(decide().textContent).toContain('Saved. Research counted it in the stories and in the size.')
  })

  it('an answer to a question that Research changed stands beside it, and the question is open', async () => {
    main.change({ do: 'answer', answers: [{ question: 'q2', answer: { kind: 'option', text: 'Never' } }] })
    main.found = research({ madeAt: '2026-12-27T11:00:00.000Z', questions: QUESTIONS.map((each) => (each.id === 'q2' ? { ...each, text: 'Who removes a file?', about: ['ST-4', 'ST-5'] } : each)) })
    await view()
    await ask(2)
    expect(decide().textContent).toContain('You answered «Never» before. Research changed this question, so it is open again.Before it was: Does a file stay')
    expect(within(decide()).getAllByRole('radio').map((each) => each.getAttribute('aria-checked'))).not.toContain('true')
    expect(column('Waits')).toContain('Remove old filesST-4Mquestion 1')
  })

  it('beside a question of the Reader that changed stand the answers to all it asked about the story, with the words of each', async () => {
    const [flagged] = QUESTIONS.filter((each) => each.flagged === true)
    const two = { ...flagged!, id: 'q8', text: 'Skip the check of the name?' }
    main.found = research({ questions: [...QUESTIONS, two] })
    main.change({ do: 'answer', answers: [{ question: 'q1', answer: { kind: 'team' } }, { question: 'q8', answer: { kind: 'other', text: 'No, it stays.' } }] })
    main.found = research({ madeAt: '2026-12-27T11:00:00.000Z', questions: QUESTIONS.map((each) => (each.id === 'q1' ? { ...each, text: 'Skip the check of the name for old files?' } : each)) })
    await view()
    await ask(1)
    const beside = (): string | null | undefined => decide().querySelector('.w-jira-question__earlier')?.textContent
    const both = 'Research changed this question, so it is open again. You answered before:Ask the teamTo: Skip the check of the size?«No, it stays.»To: Skip the check of the name?'
    expect(beside()).toBe(both)
    // They stay while the person goes on with another question, and go with an answer to this one.
    await ask(4)
    await press(radio(/^The one of the shop/u))
    await ask(1)
    expect(beside()).toBe(both)
    await press(radio(/^Ask the team/u))
    await ask(1)
    expect(beside()).toBeUndefined()
  })

  it('refused because another window was faster: says what is different and what was not kept, and the person decides again', async () => {
    await view()
    main.change({ do: 'answer', answers: [{ question: 'q2', answer: { kind: 'option', text: 'Never' } }] })
    await ask(2)
    await press(radio(/^From the export/u))
    const told = within(part()).getByRole('alert')
    expect(told.textContent).toContain('this was not kept. Look at what holds now and decide again.')
    expect(told.textContent).toContain('Not kept: Question 1: «From the export»')
    expect(told.textContent).toContain('Changed meanwhile: Question 1, How long: «Never».')
    expect(column('Left out')[0]).toContain('by the answer to question 1')
    expect(main.decisions.revision).toBe(1)
    await press(button('OK'))
    expect(within(part()).queryByRole('alert')).toBeNull()
    // The button is gone, and the focus is where the person decides again.
    expect(document.activeElement).toBe(head(3))
    await ask(2)
    await press(radio(/^From the export/u))
    expect(main.decisions).toMatchObject({ revision: 2, answers: [{ answer: { text: 'From the export' } }] })
  })

  it('that could not be written goes back, with the reason; the words that were typed are still there', async () => {
    refuse = 'the disk is full'
    await view()
    await ask(2)
    await press(radio(/^Other answer/u))
    fireEvent.change(within(decide()).getByRole('textbox'), { target: { value: 'Thirty days.' } })
    await press(button('Save'))
    expect(within(part()).getByRole('alert').textContent).toContain('This was not kept: the disk is full')
    expect(verdict()).toBe('5 answers away from a plan')
    await press(radio(/^Other answer/u))
    expect(within(decide()).getByRole<HTMLTextAreaElement>('textbox').value).toBe('Thirty days.')
  })

  it('own words that were not kept stay as they were typed, beside those that hold', async () => {
    main.change({ do: 'answer', answers: [{ question: 'q2', answer: { kind: 'other', text: 'Thirty days.' } }, { question: 'q3', answer: { kind: 'option', text: 'A comma' } }] })
    await view()
    await ask(2)
    const field = (): HTMLTextAreaElement => within(decide()).getByRole<HTMLTextAreaElement>('textbox')
    refuse = 'the disk is full'
    fireEvent.change(field(), { target: { value: 'Sixty days, as the bills.' } })
    expect(decide().textContent).toContain('Not saved yet. Until then your answer is: «Thirty days.»')
    await press(button('Save'))
    expect(within(part()).getByRole('alert').textContent).toContain('Not kept: Question 1: «Sixty days, as the bills.»')
    expect(field().value).toBe('Sixty days, as the bills.')
    expect(decide().textContent).toContain('Not saved yet. Until then your answer is: «Thirty days.»')
    // One that chose an option before sees which one still holds.
    await ask(3)
    await press(radio(/^Other answer/u))
    expect(decide().textContent).toContain('Not saved yet. Until then your answer is: «A comma»')
  })

  it('own words that main kept are no longer «not saved» when another answer to the question is refused', async () => {
    await view()
    await ask(2)
    const field = (): HTMLTextAreaElement => within(decide()).getByRole<HTMLTextAreaElement>('textbox')
    await press(radio(/^Other answer/u))
    fireEvent.change(field(), { target: { value: 'As the token of the shop.' } })
    await press(button('Save'))
    // Main kept it after Masking.
    main.decisions = { ...main.decisions, answers: main.decisions.answers.map((each) => ({ ...each, answer: { kind: 'other', text: 'As ‹SECRET_1›.' } })) }
    await act(async () => tell())
    refuse = 'the disk is full'
    await press(radio(/^Never/u), 0)
    expect(within(part()).getByRole('alert').textContent).toContain('Not kept: Question 1: «Never»')
    expect(field().value).toBe('As ‹SECRET_1›.')
    expect(decide().textContent).not.toContain('Not saved yet')
    expect(decide().textContent).toContain('Saved. The stories do not wait for it any more.')
  })

  it('own words to two questions at once, the second refused: only those come back as they were typed', async () => {
    await view()
    const field = (): HTMLTextAreaElement => within(decide()).getByRole<HTMLTextAreaElement>('textbox')
    const write = async (id: number, text: string): Promise<void> => {
      await ask(id)
      await press(radio(/^Other answer/u))
      fireEvent.change(field(), { target: { value: text } })
      await press(button('Save'))
    }
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await write(2, 'As the token of the shop.')
    await write(3, 'A tab.')
    expect(main.asked).toHaveLength(1)
    // Main kept the first after Masking, and cannot write the second.
    main.decisions = { ...main.decisions, answers: main.decisions.answers.map((each) => ({ ...each, answer: { kind: 'other', text: 'As ‹SECRET_1›.' } })) }
    refuse = 'the disk is full'
    release()
    await settle()
    await act(async () => tell())
    expect(within(part()).getByRole('alert').textContent).toContain('Not kept: Question 2: «A tab.»')
    await ask(2)
    expect(field().value).toBe('As ‹SECRET_1›.')
    await ask(3)
    await press(radio(/^Other answer/u))
    expect(field().value).toBe('A tab.')
  })

  it('what the screen says itself of a refusal is told in no toast', async () => {
    refuse = 'the disk is full'
    await view()
    await ask(2)
    await press(radio(/^Never/u))
    expect(within(part()).getByRole('alert').textContent).toContain('the disk is full')
    expect(toasts.getState().toasts).toEqual([])
  })

  it('a story that was moved takes the focus along only while the person stays: once they went elsewhere, a later answer does not call them back', async () => {
    await view()
    const name = 'Export a report as a table'
    await press(within(card(name)).getByRole('button', { name }))
    await press(within(card(name)).getByRole('button', { name: 'Leave out of the plan' }))
    const title = within(card(name)).getByRole('button', { name })
    expect(document.activeElement).toBe(title)
    act(() => title.blur())
    main.change({ do: 'answer', answers: [{ question: 'q4', answer: { kind: 'option', text: 'The one of the shop' } }] })
    await act(async () => tell())
    expect(column('Can start')).toEqual(['Send a file by mailST-5M'])
    expect(document.activeElement).toBe(document.body)
  })

  it('the focus goes to the heading of the section once, when what had it goes away, and is not taken from the page later', async () => {
    await view()
    await ask(3)
    act(() => radio(/^A comma/u).focus())
    main.found = research({ madeAt: '2026-12-27T11:00:00.000Z', questions: QUESTIONS.filter(({ id }) => id !== 'q3') })
    // Main refuses the answer, for the Research is another one: its answer takes the question away.
    await press(radio(/^A comma/u), 0)
    const heading = within(part()).getByRole('heading', { name: 'Research' })
    expect(document.activeElement).toBe(heading)
    act(() => heading.blur())
    main.more = { notNow: { at: '2026-12-27T09:00:00.000Z', reason: '' } }
    await act(async () => tell())
    expect(document.activeElement).toBe(document.body)
  })

  it('a story that was left out and is not kept goes back with the focus, and is named', async () => {
    refuse = 'the disk is full'
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await view()
    const name = 'Export a report as a table'
    const title = (): HTMLElement => within(card(name)).getByRole('button', { name })
    await press(title())
    await press(within(card(name)).getByRole('button', { name: 'Leave out of the plan' }))
    expect(column('Left out')).toHaveLength(2)
    expect(document.activeElement).toBe(title())
    release()
    await settle()
    expect(column('Left out')).toHaveLength(1)
    expect(document.activeElement).toBe(title())
    expect(within(part()).getByRole('alert').textContent).toContain('Not kept: Leave ST-2 out of the plan.')
  })

  it('one that could not be written after the person left the epic is told in a toast', async () => {
    refuse = 'the disk is full'
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await view()
    await ask(2)
    await press(radio(/^Never/u))
    cleanup()
    release()
    await settle()
    expect(toasts.getState().toasts.map(({ kind, text }) => [kind, text])).toEqual([['error', 'ST-1: worfy did not keep this. Question 1: «Never». The reason: the disk is full']])
  })

  it('the answers of a damaged file are lost, and the screen says so', async () => {
    await view()
    expect(part().textContent).not.toContain('could not read the answers')
    main.also = { answersLost: true }
    await act(async () => tell())
    expect(part().textContent).toContain('worfy could not read the answers you gave here before, so every question is open again.')
  })

  it('given just before the person goes to another view is kept, also one that still waited for the write before it', async () => {
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await view()
    await ask(4)
    await press(radio(/^The one of the shop/u))
    await ask(2)
    await press(radio(/^Never/u))
    expect(main.asked).toHaveLength(1)
    cleanup()
    release()
    await settle()
    expect(main.decisions).toMatchObject({ revision: 2, answers: [{ question: 'q4' }, { question: 'q2', answer: { text: 'Never' } }] })
  })
})

describe('own words that are not saved yet', () => {
  const field = (): HTMLTextAreaElement | null => within(decide()).queryByRole<HTMLTextAreaElement>('textbox')
  const write = async (id: number, text: string): Promise<void> => {
    await ask(id)
    await press(radio(/^Other answer/u))
    fireEvent.change(field()!, { target: { value: text } })
  }
  const OTHER = { ...EPIC, id: '10057', key: 'ST-50' }

  it('stay while the person looks at another epic: back again, their question is open with them, and Save keeps them', async () => {
    await view()
    await write(5, 'Until the lawyer has seen them.')
    await write(4, 'The one of the owner.')
    cleanup()
    // The other epic has questions with the same ids, and nothing is written there.
    await view(OTHER)
    expect(field()).toBeNull()
    cleanup()
    await view()
    expect(openQuestion()).toContain('Which account sends the mail?')
    expect(field()?.value).toBe('The one of the owner.')
    expect(radio(/^Other answer/u).getAttribute('aria-checked')).toBe('true')
    expect(decide().textContent).toContain('The question waits until you save.')
    expect(main.asked).toEqual([])
    await press(button('Save'))
    expect(answered()).toEqual([[{ question: 'q4', answer: { kind: 'other', text: 'The one of the owner.' } }]])
    // What is kept is not written any more: the other one is.
    cleanup()
    await view()
    expect(field()?.value).toBe('Until the lawyer has seen them.')
  })

  it('stay beside an option that still holds, and an option that is chosen instead takes their place', async () => {
    main.change({ do: 'answer', answers: [{ question: 'q4', answer: { kind: 'option', text: 'The one of the shop' } }] })
    await view()
    await write(4, 'The one of the owner.')
    cleanup()
    await view()
    expect(decide().textContent).toContain('Not saved yet. Until then your answer is: «The one of the shop»')
    await press(radio(/^One for each person/u), 0)
    expect(field()).toBeNull()
    cleanup()
    await view()
    expect(field()).toBeNull()
    expect(verdict()).toBe('4 answers away from a plan')
  })

  it.each([['pressed', 1], ['passed with an arrow', 0]])('saved words come back when another answer is %s and then «Other answer» again', async (_how, detail) => {
    await view()
    await write(4, 'The one of the owner.')
    await press(button('Save'))
    await press(radio(/^One for each person/u), detail)
    await press(radio(/^Ask the team/u), detail)
    // Main has the last answer alone: the words are nowhere else.
    expect(JSON.stringify(main.decisions)).not.toContain('The one of the owner.')
    await ask(4)
    expect(field()).toBeNull()
    await press(radio(/^Other answer/u))
    expect(field()?.value).toBe('The one of the owner.')
    expect(decide().textContent).toContain('Not saved yet.')
    await press(button('Save'))
    expect(answered().at(-1)).toEqual([{ question: 'q4', answer: { kind: 'other', text: 'The one of the owner.' } }])
    expect(ownWordsOf(ONE)).toEqual({})
  })

  it('saved words come back also when another answer is chosen before main has kept them', async () => {
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await view()
    await write(4, 'The one of the owner.')
    await press(button('Save'))
    await press(radio(/^One for each person/u), 0)
    release()
    await settle()
    expect(main.decisions.answers).toMatchObject([{ answer: { kind: 'option', text: 'One for each person' } }])
    await press(radio(/^Other answer/u))
    expect(field()?.value).toBe('The one of the owner.')
  })

  it.each([['Ask the team', /^Ask the team/u], ['an option', /^One for each person/u]])('own words another window saved stand in the field, not the ones %s was chosen over', async (_what, instead) => {
    await view()
    await write(4, 'The one of the owner.')
    await press(button('Save'))
    await press(radio(instead), 0)
    main.change({ do: 'answer', answers: [{ question: 'q4', answer: { kind: 'other', text: 'A new one.' } }] })
    await act(async () => tell())
    await waitFor(() => expect(field()?.value).toBe('A new one.'), { timeout: ms(10_000) })
    expect(decide().textContent).not.toContain('Not saved yet')
    expect(button('Save').getAttribute('aria-disabled')).toBe('true')
    // Those are the words to come back to now.
    await press(radio(instead), 0)
    await press(radio(/^Other answer/u))
    expect(field()?.value).toBe('A new one.')
  })

  it('own words that are being written stay when another window saves others', async () => {
    await view()
    await write(4, 'The one of the owner.')
    main.change({ do: 'answer', answers: [{ question: 'q4', answer: { kind: 'other', text: 'A new one.' } }] })
    await act(async () => tell())
    await waitFor(() => expect(decide().textContent).toContain('Not saved yet. Until then your answer is: «A new one.»'), { timeout: ms(10_000) })
    expect(field()?.value).toBe('The one of the owner.')
  })

  it('an option over an empty «Other answer» keeps nothing to come back to', async () => {
    await view()
    await ask(4)
    await press(radio(/^One for each person/u), 0)
    expect(ownWordsOf(ONE)).toEqual({})
  })

  it('«Take all proposed» answers also a question whose own words were not written, or not saved; those are there to come back to', async () => {
    await view()
    await write(5, 'Until the lawyer has seen them.')
    await ask(3)
    await press(radio(/^Other answer/u))
    await press(button('Take all proposed'))
    for (const id of [3, 5]) {
      await ask(id)
      expect(field()).toBeNull()
      expect(radio(/^Other answer/u).getAttribute('aria-checked')).toBe('false')
      expect(decide().textContent).not.toContain('Not saved yet')
      expect(decide().querySelector('[role="radio"][aria-checked="true"]')?.textContent).toContain(QUESTIONS.find((each) => each.id === `q${id}`)!.options[0]!.text)
    }
    await press(radio(/^Other answer/u))
    expect(field()?.value).toBe('Until the lawyer has seen them.')
  })

  it('that main refused after the person left are there as they were typed', async () => {
    refuse = 'the disk is full'
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await view()
    await write(4, 'The one of the owner.')
    await press(button('Save'))
    cleanup()
    release()
    await settle()
    expect(toasts.getState().toasts).toHaveLength(1)
    await view()
    expect(field()?.value).toBe('The one of the owner.')
    expect(decide().textContent).toContain('The question waits until you save.')
  })

  it('that main kept after the person left are those it has', async () => {
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await view()
    await write(4, 'With the token of the shop.')
    await press(button('Save'))
    cleanup()
    main.decisions = { ...main.decisions, answers: main.decisions.answers.map((each) => ({ ...each, answer: { kind: 'other', text: 'With ‹SECRET_1›.' } })) }
    release()
    await settle()
    // The window does not hold what was typed any longer.
    expect(ownWordsOf(ONE)).toEqual({})
    await view()
    await ask(4)
    expect(field()?.value).toBe('With ‹SECRET_1›.')
    expect(decide().textContent).toContain('Saved.')
  })

  it('that were typed after Save are not taken away when main has kept the ones before', async () => {
    let release = (): void => undefined
    hold = new Promise((resolve) => (release = resolve))
    await view()
    await write(4, 'The one of the owner.')
    await press(button('Save'))
    fireEvent.change(field()!, { target: { value: 'The one of the owner, or a new one.' } })
    release()
    await settle()
    expect(main.decisions.revision).toBe(1)
    expect(field()?.value).toBe('The one of the owner, or a new one.')
    expect(decide().textContent).toContain('Not saved yet. Until then your answer is: «The one of the owner.»')
  })

  it('of a question that Research took away open nothing', async () => {
    await view()
    await write(4, 'The one of the owner.')
    cleanup()
    main.found = research({ madeAt: '2026-12-27T11:00:00.000Z', questions: QUESTIONS.filter(({ id }) => id !== 'q4') })
    await view()
    expect(field()).toBeNull()
    expect(openQuestion()).toContain('Does a file stay seven days')
  })
})

describe('the questions for the team', () => {
  it('one text with each question, why, what worfy would take, and the empty stories; what stands there is copied', async () => {
    main.found = research({ questions: QUESTIONS.map((each) => (each.id === 'q4' ? { ...each, why: 'The account ‹SECRET_1› is not known.' } : each)) })
    await view()
    // The empty story alone is a question to the team too.
    expect(button('Questions for the team (1)')).toBeTruthy()
    for (const at of [2, 4]) {
      await ask(at)
      await press(radio(/^Ask the team/u))
    }
    expect(card('Send a file by mail').textContent).toContain('team: Who sends')
    await press(button('Questions for the team (3)'))
    const dialog = screen.getByRole('dialog', { name: 'Questions for the team' })
    const field = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'The text' })
    expect(field.value).toBe(
      [
        'Questions about ST-1, Export of reports',
        '1. Does a file stay seven days from the export or from the last download?\n   Why we ask: It changes what is kept.\n   It holds: ST-4\n   Without an answer we would take: From the export',
        '2. Which account sends the mail?\n   Why we ask: The account ‹SECRET_1› is not known.\n   It holds: ST-5\n   Without an answer we would take: The one of the shop',
        '3. ST-6, A page about exports: it has no description. What must it do?',
      ].join('\n\n'),
    )
    expect(dialog.textContent).toContain('worfy writes nothing in Jira.')
    expect(dialog.textContent).toContain('Masking put ‹SECRET_1› in place of a value.')
    fireEvent.change(field, { target: { value: field.value.replace('‹SECRET_1›', 'of the shop') } })
    expect(dialog.textContent).not.toContain('Masking put')
    await press(within(dialog).getByRole('button', { name: 'Copy' }))
    expect(copied).toEqual([field.value])
    expect(within(dialog).getByRole('status').textContent).toBe('Copied.')
    await press(within(dialog).getByRole('button', { name: 'Open in Jira' }))
    expect(calls.at(-1)).toEqual({ channel: 'shell.openExternal', input: { url: EPIC.url } })
    expect(main.asked).toHaveLength(2)
  })

  it('says when the text could not be copied', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    await view()
    await press(button('Questions for the team (1)'))
    await press(within(screen.getByRole('dialog')).getByRole('button', { name: 'Copy' }))
    expect(within(screen.getByRole('dialog')).getByRole('status').textContent).toContain('could not be copied')
  })
})

describe('«Research again»', () => {
  it('says what goes, and the screen stays while it runs, after a Stop and after a failure', async () => {
    await view()
    expect(part().textContent).toContain('Research again reads the epic from Jira and counts your answers, also those in your own words. It sends the facts of the issues, the questions with your answers')
    main.more = { run: { kind: 'running', research: true, again: true, step: 'start', activity: null } }
    await press(button('Research again'))
    expect(calls.filter(({ channel }) => channel === 'jira.researchAgain')).toEqual([{ channel: 'jira.researchAgain', input: ONE }])
    expect(part().textContent).toContain('Reading the epic from Jira again. What was found before stays here until this ends.')
    expect(verdict()).toBe('5 answers away from a plan')
    // The person goes on meanwhile.
    await ask(4)
    await press(radio(/^The one of the shop/u))
    expect(verdict()).toBe('4 answers away from a plan')
    main.more = {}
    await press(button('Stop'))
    expect(verdict()).toBe('4 answers away from a plan')
    main.more = { run: { kind: 'failed', research: true, again: true, message: 'Jira did not answer.' } }
    await act(async () => tell())
    expect(within(part()).getByRole('alert').textContent).toContain('Jira did not answer.')
    expect(verdict()).toBe('4 answers away from a plan')
    main.more = {}
    await press(button('Try again'))
    expect(calls.filter(({ channel }) => channel === 'jira.researchAgain')).toHaveLength(2)
    expect(calls.filter(({ channel }) => channel === 'jira.researchStart')).toEqual([])
  })

  it('goes before Triage once there is a result; before that it stands under it', async () => {
    await view()
    const names = (): (string | null)[] => screen.getAllByRole('heading', { level: 3 }).map((each) => each.textContent)
    expect(names()).toEqual(['Research', 'Triage'])
    cleanup()
    main.view = () => ({ goes: { kind: 'masked' }, run: null, result: result(), notNow: null })
    await view()
    expect(names()).toEqual(['Triage', 'Research'])
  })

  describe('of an epic with more stories than worfy takes at once', () => {
    const MANY: JiraEpic = { ...EPIC, stories: [...EPIC.stories, ...Array.from({ length: 115 }, (_, at) => ({ ...EPIC.stories[0]!, id: String(20_000 + at), key: `ST-${100 + at}`, title: `Another story ${at}` }))] }
    const SIX = EPIC.stories.map(({ id }) => id)
    const choice = (): HTMLElement => within(part()).getByRole('group', { name: '121 stories. Choose up to 100 for Scoping' })
    const chosen = (): string | null => within(choice()).getByRole('status').textContent
    const box = (name: RegExp): HTMLElement => within(choice()).getByRole('checkbox', { name })
    const said = '6 of 121 stories of the epic. Research again lets you choose others.'

    it('the board says how many of them it has, and the ones it has are marked in the choice', async () => {
      await view(MANY)
      expect(screen.getByRole('region', { name: 'Stories' }).textContent).toContain(said)
      expect(chosen()).toBe('6 of 100 chosen')
      await press(box(/^ST-2 /u))
      await press(box(/^ST-100 /u))
      await press(button('Research again'))
      expect(calls.filter(({ channel }) => channel === 'jira.researchAgain')).toEqual([{ channel: 'jira.researchAgain', input: { ...ONE, stories: [...SIX.slice(1), '20000'] } }])
      await press(button('Clear'))
      expect(button('Research again').getAttribute('aria-disabled')).toBe('true')
    })

    it('a story of Research that left the epic is not counted', async () => {
      await view({ ...MANY, stories: MANY.stories.slice(1) })
      expect(screen.getByRole('region', { name: 'Stories' }).textContent).toContain('5 of 120 stories of the epic.')
    })

    it('what was chosen before is marked, also when Research has another part; a failure says why, and the choice is the way on', async () => {
      main.more = { chosen: ['20000', '20001'], run: { kind: 'failed', research: true, again: true, message: 'This epic has more stories now.' } }
      await view(MANY)
      expect(chosen()).toBe('2 of 100 chosen')
      expect(within(part()).getByRole('alert').textContent).toBe('This epic has more stories now.')
      expect(within(part()).queryByRole('button', { name: 'Try again' })).toBeNull()
      expect(within(part()).getAllByRole('button', { name: 'Research again' })).toHaveLength(1)
    })

    it('before the first Research none is marked when none was chosen', async () => {
      main.view = () => ({ goes: { kind: 'masked' }, run: null, result: result(), notNow: null })
      await view(MANY)
      expect(chosen()).toBe('0 of 100 chosen')
      await press(box(/^ST-100 /u))
      await press(button('Research'))
      expect(calls.filter(({ channel }) => channel === 'jira.researchStart')).toEqual([{ channel: 'jira.researchStart', input: { ...ONE, stories: ['20000'] } }])
    })

    it('one with a hundred has neither', async () => {
      await view({ ...MANY, stories: MANY.stories.slice(0, 100) })
      expect(within(part()).queryByRole('group', { name: /Choose up to/u })).toBeNull()
      expect(part().textContent).not.toContain('stories of the epic')
    })
  })
})
