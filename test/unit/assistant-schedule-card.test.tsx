// The cards of Schedules in the Assistant's chat (worfy-schedules ticket 09; src/renderer/assistant/ScheduleProposalCard.tsx),
// main a fake preload bridge:
// - a new Schedule: the fields of the editor as the Assistant filled them, the dates main answers (`schedules.nextRuns`)
//   and no other, a change on the card, Accept making the Schedule with the proposal named (`from: chat`), then the
//   proposal goes; Edit… opens the editor of the Schedules view with the card's fields, a wrong one too (worfy-polish
//   ticket 397); Dismiss sends nothing else;
// - a change «before → after»: a change of the model says it needs a new Accept and Accepts every field; a change of the
//   name alone Saves it; Pause goes to `schedules.pause`; Delete asks the question of the Schedules view first.
// - an inactive Accept of either card says why in a line above the buttons that its aria-describedby names, and
//   assistant.css draws it inactive (worfy-polish ticket 341);
// - a Project over several repositories: either card says «Runs in:» and Accepts; one without git is named, and neither
//   does (worfy-polish ticket 343);
// - the fields of a new Schedule stand on Waits and on Chat alike, while the proposal waits (worfy-polish ticket 448).
// - Enter pressed twice, or held, on Accept makes one Schedule, not that of the next card too (worfy-polish ticket 530).
// Every Project, Schedule and text is invented.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScheduleProposal } from '../../src/shared/assistant/schedule-proposal'
import type { AssistantView, WindowProposal } from '../../src/shared/assistant/window'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { ProjectsState } from '../../src/shared/ipc/projects'
import type { ScheduleView } from '../../src/shared/ipc/schedules'
import type { ScheduleFields } from '../../src/shared/schedules/schedule'
import { ms } from '../time-scale'
import { chooseOption, valueOf } from './own-fields'
import { pressEnter } from './press-enter'

const SHOP = 'shop-0000000a'
/** A Project whose folder is no git repository. */
const NOTES = 'notes-0000000c'
const ID = '00000000-0000-4000-8000-000000000001'
/** Saturday 28 November 2026, 11:00 in Berlin. */
const NOW = Date.parse('2026-11-28T10:00:00Z')
/**
 * What main answers for the dates: not the dates of the card's rule (07:30), so the card can only show them by asking
 * main, never by counting them itself.
 */
/** The line of a change card for a Schedule in Needs Accept (worfy-schedules ticket 09, review round 1). */
const REVIEW_IN_SCHEDULES = 'This schedule needs Review and Accept in the Schedules view: Accept here only saves this change.'
const MAIN_DATES = ['2026-11-30T06:41:00Z', '2026-12-01T06:41:00Z', '2026-12-02T06:41:00Z'].map(Date.parse)
const RULE = { freq: 'WEEKLY', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'], byHour: [7], byMinute: 30, start: '2026-11-30T07:30', timeZone: 'Europe/Berlin' } as const

const projects = (): ProjectsState => ({ projects: [{ id: SHOP, name: 'shop', path: '/projects/shop', branch: 'main' }, { id: NOTES, name: 'notes', path: '/projects/notes', branch: null }], activeId: SHOP, revision: 1 })

const FIELDS: ScheduleFields = {
  name: 'daily-audit',
  projectId: SHOP,
  vendor: 'claude',
  model: 'claude-opus-5-5',
  modelAlias: null,
  prompt: 'Audit the modules by the profile.',
  rule: { ...RULE, byDay: [...RULE.byDay], byHour: [...RULE.byHour] },
  limits: 'global',
}

const schedule = (over: Partial<ScheduleView> = {}): ScheduleView => ({ ...FIELDS, id: ID, slug: 'daily-audit', state: 'Active', paused: null, acceptedAt: NOW, next: MAIN_DATES[0]!, lastRun: null, ...over })

const proposal = (schedule: ScheduleProposal, title = 'Daily audit'): WindowProposal => ({ id: 'prop-1', title, why: 'You asked for it.', prepare: null, change: null, schedule, createdAt: NOW, rating: null })

type Answer = (input: unknown) => IpcResult<unknown> | Promise<IpcResult<unknown>>
let calls: { channel: string; input: unknown }[]

function preload(answers: Record<string, Answer> = {}): void {
  calls = []
  const answer = (channel: string, input: unknown): IpcResult<unknown> | Promise<IpcResult<unknown>> => {
    const own = answers[channel]
    if (own !== undefined) return own(input)
    if (channel === 'schedules.list') return { ok: true, value: { schedules: [schedule()], timeZone: 'Europe/Berlin' } }
    if (channel === 'schedules.nextRuns') return { ok: true, value: { ok: true, dates: MAIN_DATES } }
    // Where a run would work: the folder itself; notes has no git, and its Profile names no repositories.
    if (channel === 'schedules.place') return { ok: true, value: (input as { projectId: string }).projectId === NOTES ? { ok: false, error: 'Schedules need a git repository: each run works in its own worktree.' } : { ok: true, repositories: [] } }
    if (channel === 'schedules.create') return { ok: true, value: { id: ID } }
    if (channel === 'projects.list') return { ok: true, value: projects() }
    if (channel === 'link.state') return { ok: true, value: { revision: 1, linked: [] } }
    if (channel === 'linked.state') return { ok: true, value: { revision: 1, machines: [] } }
    return { ok: true, value: {} }
  }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      return Promise.resolve(answer(channel, input)) as never
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

beforeAll(async () => {
  await import('../../src/renderer/assistant/ScheduleProposalCard')
}, ms(120_000))

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)

async function card(of: ScheduleProposal, answers: Record<string, Answer> = {}): Promise<HTMLElement> {
  preload(answers)
  const { ScheduleProposalCard } = await import('../../src/renderer/assistant/ScheduleProposalCard')
  const shown = proposal(of)
  render(<ScheduleProposalCard proposal={shown} schedule={of} />)
  return screen.getByRole('article', { name: 'Daily audit' })
}

const button = (within_: HTMLElement, name: string): HTMLElement => within(within_).getByRole('button', { name })
const nextRuns = (within_: HTMLElement): string[] => within(within_).queryAllByTestId('schedule-next-run').map((each) => each.textContent ?? '')

/** Accept waits for the Projects and for main's dates. */
const active = (shown: HTMLElement): Promise<void> => waitFor(() => expect(button(shown, 'Accept').getAttribute('aria-disabled')).toBe('false'))
/** What Accept says of why it is inactive: the text its aria-describedby names; null when it names none. */
function whyOf(shown: HTMLElement): string | null {
  const id = button(shown, 'Accept').getAttribute('aria-describedby')
  return id === null ? null : (document.getElementById(id)?.textContent ?? '')
}
const NO_DATES: Record<string, Answer> = { 'schedules.nextRuns': () => ({ ok: true, value: { ok: true, dates: [] } }) }

describe('an inactive Accept says why beside it (worfy-polish 341)', () => {
  const NEEDS_GIT = 'Schedules need a git repository: each run works in its own worktree.'
  const NO_DATES_LEFT = 'This rule has no dates after now: choose a later date.'
  const inactive = async (shown: HTMLElement): Promise<void> => {
    expect(button(shown, 'Accept').getAttribute('aria-disabled')).toBe('true')
    // The line stands right before the buttons.
    expect(within(shown).getByTestId('schedule-why-inactive').nextElementSibling?.contains(button(shown, 'Accept'))).toBe(true)
    fireEvent.click(button(shown, 'Accept'))
    await act(async () => undefined)
    expect([...sent('schedules.create'), ...sent('schedules.accept'), ...sent('schedules.update'), ...sent('assistant.dismissProposal')]).toEqual([])
  }

  it('a new Schedule in a Project without git; with another Project the line goes and Accept is active', async () => {
    const shown = await card({ kind: 'new', fields: { ...FIELDS, projectId: NOTES } })
    await waitFor(() => expect(whyOf(shown)).toBe(NEEDS_GIT))
    await inactive(shown)
    chooseOption(within(shown).getByLabelText('Project'), SHOP)
    await active(shown)
    expect(whyOf(shown)).toBeNull()
    expect(within(shown).queryByTestId('schedule-why-inactive')).toBeNull()
  })

  it('a new Schedule with an empty field', async () => {
    const shown = await card({ kind: 'new', fields: FIELDS })
    await active(shown)
    fireEvent.change(within(shown).getByLabelText('Prompt'), { target: { value: '' } })
    expect(whyOf(shown)).toBe('Fill in Prompt.')
    await inactive(shown)
  })

  it('a new Schedule whose date has passed since it was proposed', async () => {
    const shown = await card({ kind: 'new', fields: FIELDS }, NO_DATES)
    await waitFor(() => expect(whyOf(shown)).toBe(NO_DATES_LEFT))
    await inactive(shown)
  })

  it.each<[string, Record<string, unknown>, Record<string, Answer>, string]>([
    ['a move to a Project without git', { projectId: NOTES }, {}, NEEDS_GIT],
    ['another model of a Schedule with no dates left', { model: 'claude-sonnet-5' }, NO_DATES, NO_DATES_LEFT],
    ['a rule whose dates have passed', { rule: { ...FIELDS.rule, byMinute: 40 } }, NO_DATES, NO_DATES_LEFT],
  ])('a change: %s', async (_what, fields, answers, reason) => {
    const shown = await card({ kind: 'change', scheduleId: ID, action: 'edit', fields }, answers)
    await waitFor(() => expect(whyOf(shown)).toBe(reason))
    await inactive(shown)
  })

  it('a change of the name of a Schedule in a Project without git, its dates over: a save, and nothing is against it', async () => {
    const old = schedule({ projectId: NOTES, state: 'Finished', next: null })
    const shown = await card({ kind: 'change', scheduleId: ID, action: 'edit', fields: { name: 'morning-audit' } }, { ...NO_DATES, 'schedules.list': () => ({ ok: true, value: { schedules: [old], timeZone: 'Europe/Berlin' } }) })
    await waitFor(() => expect(within(shown).getByText('morning-audit')).toBeTruthy())
    await active(shown)
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(sent('schedules.update')).toEqual([{ id: ID, fields: { name: 'morning-audit' } }]))
  })

  it('assistant.css draws an inactive button without its fill, and without the hover', () => {
    const css = readFileSync(join(import.meta.dirname, '../../src/renderer/assistant/assistant.css'), 'utf8').replace(/\r\n/gu, '\n')
    const [, rule] = /\.w-asst-button\[aria-disabled='true'\] \{\n([^}]*)\}/u.exec(css) ?? []
    expect(rule).toContain('background: transparent;')
    expect(rule).toContain('color: var(--text-muted);')
    // After the Assistant's own fill, or that would win.
    expect(css.indexOf(".w-asst-button[aria-disabled='true']")).toBeGreaterThan(css.indexOf('.w-asst-button--assistant {'))
    expect(css).not.toContain('.w-asst-button:hover {')
  })
})

describe('the card of a new Schedule', () => {
  it('shows the fields the Assistant filled and the dates main answers, not dates of its own', async () => {
    const shown = await card({ kind: 'new', fields: FIELDS })
    expect((within(shown).getByLabelText('Name') as HTMLInputElement).value).toBe('daily-audit')
    expect((within(shown).getByLabelText('Model') as HTMLInputElement).value).toBe('claude-opus-5-5')
    expect((within(shown).getByLabelText('Prompt') as HTMLTextAreaElement).value).toBe('Audit the modules by the profile.')
    await waitFor(() => expect(nextRuns(shown)).toEqual(['Mon 30 Nov, 07:41', 'Tue 1 Dec, 07:41', 'Wed 2 Dec, 07:41']))
    // The rule asked about is the Assistant's as main checked it.
    expect(sent('schedules.nextRuns')).toEqual([{ rule: FIELDS.rule }])
    expect(within(shown).getByText('Runs only on this machine while worfy is open and the machine is awake.')).toBeTruthy()
  })

  it('a change on the card, then Accept: the Schedule as the person sees it, from the chat with the proposal, and the proposal goes', async () => {
    const shown = await card({ kind: 'new', fields: FIELDS })
    fireEvent.change(within(shown).getByLabelText('Time'), { target: { value: '07:40' } })
    const rule = { ...FIELDS.rule, byMinute: 40, start: '2026-11-30T07:40' }
    await waitFor(() => expect(sent('schedules.nextRuns').at(-1)).toEqual({ rule }))
    await waitFor(() => expect(nextRuns(shown)).toHaveLength(3))
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(sent('assistant.dismissProposal')).toEqual([{ proposalId: 'prop-1' }]))
    expect(sent('schedules.create')).toEqual([{ fields: { ...FIELDS, rule }, from: { kind: 'chat', proposalId: 'prop-1' } }])
  })

  it('Accept waits for main\'s dates; a refusal of main stays on the card and the proposal stays', async () => {
    const shown = await card({ kind: 'new', fields: FIELDS }, { 'schedules.create': () => ({ ok: false, error: 'A schedule named "daily-audit" already exists in this project' }) })
    await waitFor(() => expect(nextRuns(shown)).toHaveLength(3))
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(within(shown).getByRole('alert').textContent).toContain('already exists in this project'))
    expect(sent('assistant.dismissProposal')).toEqual([])
  })

  it('Dismiss drops the proposal and makes nothing', async () => {
    const shown = await card({ kind: 'new', fields: FIELDS })
    fireEvent.click(button(shown, 'Dismiss'))
    await waitFor(() => expect(sent('assistant.dismissProposal')).toEqual([{ proposalId: 'prop-1' }]))
    expect(sent('schedules.create')).toEqual([])
  })

  it('Edit… opens the editor of the Schedules view with the card\'s fields; its Accept names the proposal and ends it', async () => {
    preload()
    const [{ ScheduleProposalCard }, { SchedulesWithEditor }, { useNavigation }] = await Promise.all([
      import('../../src/renderer/assistant/ScheduleProposalCard'),
      import('../../src/renderer/schedules/ScheduleEditor'),
      import('../../src/renderer/session/navigation'),
    ])
    const of: ScheduleProposal = { kind: 'new', fields: FIELDS }
    render(
      <>
        <ScheduleProposalCard proposal={proposal(of)} schedule={of} />
        <SchedulesWithEditor />
      </>,
    )
    const shown = screen.getByRole('article', { name: 'Daily audit' })
    fireEvent.change(within(shown).getByLabelText('Name'), { target: { value: 'daily-audit-2' } })
    await waitFor(() => expect(nextRuns(shown)).toHaveLength(3))
    fireEvent.click(button(shown, 'Edit…'))
    expect(useNavigation.getState().view).toBe('schedules')
    const editor = screen.getByRole('dialog', { name: 'New schedule' })
    expect((within(editor).getByLabelText('Name') as HTMLInputElement).value).toBe('daily-audit-2')
    await waitFor(() => expect(nextRuns(editor)).toHaveLength(3))
    fireEvent.click(button(editor, 'Accept'))
    await waitFor(() => expect(sent('assistant.dismissProposal')).toEqual([{ proposalId: 'prop-1' }]))
    expect(sent('schedules.create')).toEqual([{ fields: { ...FIELDS, name: 'daily-audit-2' }, from: { kind: 'chat', proposalId: 'prop-1' } }])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Edit… leaves a rule nobody touched as the Assistant wrote it (worfy-polish 397)', async () => {
    preload()
    const [{ ScheduleProposalCard }, { SchedulesWithEditor }] = await Promise.all([import('../../src/renderer/assistant/ScheduleProposalCard'), import('../../src/renderer/schedules/ScheduleEditor')])
    // The hour and the minute stand in its start alone: the fields of Daily would write them out.
    const rule: ScheduleFields['rule'] = { freq: 'DAILY', interval: 1, start: '2026-11-30T07:30', timeZone: 'Europe/Berlin' }
    const of: ScheduleProposal = { kind: 'new', fields: { ...FIELDS, rule } }
    render(
      <>
        <ScheduleProposalCard proposal={proposal(of)} schedule={of} />
        <SchedulesWithEditor />
      </>,
    )
    const shown = screen.getByRole('article', { name: 'Daily audit' })
    fireEvent.change(within(shown).getByLabelText('Name'), { target: { value: 'daily-audit-2' } })
    fireEvent.click(button(shown, 'Edit…'))
    const editor = screen.getByRole('dialog', { name: 'New schedule' })
    expect(valueOf(within(editor).getByLabelText('When'))).toBe('daily')
    await active(editor)
    fireEvent.click(button(editor, 'Accept'))
    await waitFor(() => expect(sent('schedules.create')).toHaveLength(1))
    expect(sent('schedules.create')).toEqual([{ fields: { ...of.fields, name: 'daily-audit-2' }, from: { kind: 'chat', proposalId: 'prop-1' } }])
  })

  // worfy-polish ticket 397: a card with one wrong field opened the editor with the Assistant's own text.
  it.each([
    ['an empty time', 'Time', '', '06:15'],
    ['a threshold that is no share', '5-hour window threshold', '0', '60'],
  ])('Edit… over %s: the editor holds the rewritten prompt and the wrong field with its error; put right, Accept sends them', async (_what, label, wrong, right) => {
    preload()
    const [{ ScheduleProposalCard }, { SchedulesWithEditor }] = await Promise.all([import('../../src/renderer/assistant/ScheduleProposalCard'), import('../../src/renderer/schedules/ScheduleEditor')])
    const of: ScheduleProposal = { kind: 'new', fields: { ...FIELDS, modelAlias: 'opus', limits: { fiveHour: 70, week: null } } }
    render(
      <>
        <ScheduleProposalCard proposal={proposal(of)} schedule={of} />
        <SchedulesWithEditor />
      </>,
    )
    const shown = screen.getByRole('article', { name: 'Daily audit' })
    const PROMPT = 'Audit only src/billing. Change nothing.'
    fireEvent.change(within(shown).getByLabelText('Prompt'), { target: { value: PROMPT } })
    fireEvent.change(within(shown).getByLabelText(label), { target: { value: wrong } })
    await waitFor(() => expect(whyOf(shown)).not.toBeNull())
    const why = whyOf(shown)
    fireEvent.click(button(shown, 'Edit…'))
    const editor = screen.getByRole('dialog', { name: 'New schedule' })
    const field = (name: string): HTMLInputElement => within(editor).getByLabelText(name)
    expect(field('Prompt').value).toBe(PROMPT)
    expect(field(label).value).toBe(wrong)
    await waitFor(() => expect(whyOf(editor)).toBe(why))
    // Nothing changed in the editor itself: it closes at once, and the card still holds what was typed.
    fireEvent.click(button(editor, 'Cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((within(shown).getByLabelText('Prompt') as HTMLTextAreaElement).value).toBe(PROMPT)

    fireEvent.click(button(shown, 'Edit…'))
    const again = screen.getByRole('dialog', { name: 'New schedule' })
    fireEvent.change(within(again).getByLabelText(label), { target: { value: right } })
    await active(again)
    fireEvent.click(button(again, 'Accept'))
    await waitFor(() => expect(sent('schedules.create')).toHaveLength(1))
    const changed = label === 'Time' ? { rule: { ...FIELDS.rule, byHour: [6], byMinute: 15, start: '2026-11-30T06:15' } } : { limits: { fiveHour: 60, week: null } }
    expect(sent('schedules.create')).toEqual([{ fields: { ...of.fields, prompt: PROMPT, ...changed }, from: { kind: 'chat', proposalId: 'prop-1' } }])
  })
})

describe('the card of a new Schedule on both tabs of the section (worfy-polish 448)', () => {
  const of = (name: string): ScheduleProposal => ({ kind: 'new', fields: { ...FIELDS, name } })
  const first: WindowProposal = { ...proposal(of('daily-audit')), id: 'prop-1' }
  const second: WindowProposal = { ...proposal(of('weekly-audit'), 'Weekly audit'), id: 'prop-2' }
  const view = (proposals: WindowProposal[]): AssistantView => ({
    on: true,
    projects: 1,
    items: [],
    snoozed: [],
    hidden: [],
    proposals,
    journal: [],
    conversation: [],
    summary: { since: NOW, came: 0, done: 0, stopped: 0, waiting: 0, projects: [], first: [], text: { shown: null, writing: false, problem: null, rating: null } },
    usage: { today: 0, week: 0, fiveHour: 0, sevenDay: 0, estimate: true },
    workHours: true,
    linked: [],
    offer: { owed: false, notice: false },
  })
  const tab = (name: string): void => void fireEvent.click(screen.getByRole('tab', { name }))
  const article = (name = 'Daily audit'): HTMLElement => screen.getByRole('article', { name })
  const field = (label: string, of_ = article()): HTMLInputElement => within(of_).getByLabelText(label)

  /** The section as the sidebar draws it: main's view, kept current through `assistant.changed`. */
  async function section(proposals: WindowProposal[]): Promise<{ change: (proposals: WindowProposal[]) => void }> {
    preload({ 'assistant.open': () => ({ ok: true, value: { view: view(proposals), reveal: false } }), 'assistantChanges.open': () => ({ ok: true, value: { cards: [] } }) })
    const [{ AssistantPanel }, { followAssistant, useAssistant }] = await Promise.all([import('../../src/renderer/assistant/AssistantPanel'), import('../../src/renderer/assistant/useAssistant')])
    const heard = new Map<string, (payload: unknown) => void>()
    ;(globalThis as { worfy?: WorfyBridge }).worfy!.on = (channel, handler) => {
      heard.set(channel, handler as (payload: unknown) => void)
      return heard.size
    }
    followAssistant()
    function Section() {
      const now = useAssistant((state) => state.view)
      return now === null ? null : <AssistantPanel view={now} />
    }
    render(<Section />)
    await screen.findByRole('article', { name: 'Daily audit' })
    return { change: (next) => act(() => heard.get('assistant.changed')!(view(next))) }
  }

  it('what is changed on Waits stands on Chat, a wrong field too, and back; Accept takes it', async () => {
    await section([first, second])
    fireEvent.change(field('Name'), { target: { value: 'morning-audit' } })
    fireEvent.change(field('Time'), { target: { value: '' } })
    tab('Chat')
    expect([field('Name').value, field('Time').value]).toEqual(['morning-audit', ''])
    // The other card is its own.
    expect(field('Name', article('Weekly audit')).value).toBe('weekly-audit')
    fireEvent.change(field('Time'), { target: { value: '07:40' } })
    fireEvent.change(field('Prompt'), { target: { value: 'Audit only src/billing.' } })
    tab('Journal')
    tab('Waits')
    await active(article())
    fireEvent.click(button(article(), 'Accept'))
    await waitFor(() => expect(sent('schedules.create')).toHaveLength(1))
    expect(sent('schedules.create')).toEqual([{ fields: { ...FIELDS, name: 'morning-audit', prompt: 'Audit only src/billing.', rule: { ...FIELDS.rule, byMinute: 40, start: '2026-11-30T07:40' } }, from: { kind: 'chat', proposalId: 'prop-1' } }])
  })

  it('lives as long as its proposal: another change of the view keeps it, and a proposal gone takes it along', async () => {
    const { change } = await section([first])
    fireEvent.change(field('Name'), { target: { value: 'morning-audit' } })
    change([first, second])
    expect(field('Name').value).toBe('morning-audit')
    const { useAssistant } = await import('../../src/renderer/assistant/useAssistant')
    expect(Object.keys(useAssistant.getState().filled).sort()).toEqual(['prop-1', 'prop-2'])
    change([second])
    expect(Object.keys(useAssistant.getState().filled)).toEqual(['prop-2'])
  })

  it.each(['Waits', 'Chat'])('on %s, Enter on Accept again and again makes the Schedule of that card alone: the next one is not read yet', async (where) => {
    const { change } = await section([first, second])
    tab(where)
    await active(article())
    await active(article('Weekly audit'))
    act(() => button(article(), 'Accept').focus())
    pressEnter()
    await waitFor(() => expect(sent('assistant.dismissProposal')).toEqual([{ proposalId: 'prop-1' }]))
    change([second])
    expect(screen.queryByRole('article', { name: 'Daily audit' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message to Assistant' }))
    pressEnter(3)
    await act(async () => undefined)
    expect(sent('schedules.create')).toEqual([{ fields: FIELDS, from: { kind: 'chat', proposalId: 'prop-1' } }])
    expect(button(article('Weekly audit'), 'Accept').getAttribute('aria-disabled')).toBe('false')
  })
})

describe("a prompt that calls a private skill of the Project (worfy-polish 369)", () => {
  const skilled: Record<string, Answer> = { 'schedules.place': () => ({ ok: true, value: { ok: true, repositories: [], skills: ['human-review'] } }) }
  const LINE = "A run on Codex does not have /human-review: choose Claude Code to use the project's own skills."
  const line = (shown: HTMLElement): string | undefined => within(shown).queryByTestId('schedule-codex-skills')?.textContent ?? undefined
  const cards: [string, ScheduleProposal][] = [
    ['a new Schedule', { kind: 'new', fields: { ...FIELDS, prompt: 'Run /human-review.', vendor: 'codex', model: 'gpt-5.5-codex' } }],
    ['a change of the Vendor and the prompt', { kind: 'change', scheduleId: ID, action: 'edit', fields: { prompt: 'Run /human-review.', vendor: 'codex', model: 'gpt-5.5-codex' } }],
  ]

  it.each(cards)('%s to Codex: the card says before Accept that the skill is not there, and Accept still goes', async (_what, of) => {
    const shown = await card(of, skilled)
    await active(shown)
    expect(line(shown)).toBe(LINE)
  })

  it.each(cards)('%s on Claude Code: nothing to say', async (_what, of) => {
    const shown = await card({ ...of, fields: { ...of.fields, vendor: 'claude', model: 'claude-opus-5-6' } } as ScheduleProposal, skilled)
    await active(shown)
    expect(line(shown)).toBeUndefined()
  })
})

describe('a Schedule on Codex (worfy-polish 430)', () => {
  const line = (shown: HTMLElement): string | undefined => within(shown).queryByTestId('schedule-codex-tools')?.textContent ?? undefined
  const cards: [string, ScheduleProposal, string][] = [
    ['a new Schedule', { kind: 'new', fields: { ...FIELDS, vendor: 'codex', model: 'gpt-5.5-codex' } }, 'schedules.create'],
    ['a change of the Vendor', { kind: 'change', scheduleId: ID, action: 'edit', fields: { vendor: 'codex', model: 'gpt-5.5-codex' } }, 'schedules.accept'],
  ]

  it.each(cards)('%s: the card says that a run calls MCP tools without asking, and Accept goes', async (_what, of, channel) => {
    const shown = await card(of)
    await active(shown)
    expect(line(shown)).toBe('A run on Codex calls MCP tools without asking, also of integrations “Available to Autopilot”.')
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(sent(channel)).toMatchObject([{ fields: { vendor: 'codex' } }]))
  })

  it.each(cards)('%s on Claude Code: nothing to say', async (_what, of) => {
    const shown = await card({ ...of, fields: { ...of.fields, vendor: 'claude', model: 'claude-opus-5-6' } } as ScheduleProposal)
    await active(shown)
    expect(line(shown)).toBeUndefined()
  })
})

describe('a Project over several repositories (worfy-polish 343)', () => {
  const BROKEN = 'A run cannot work in this project: apps/web is not a git repository with a commit.'
  const several: Record<string, Answer> = { 'schedules.place': () => ({ ok: true, value: { ok: true, repositories: ['api', 'apps/web'] } }) }
  const broken: Record<string, Answer> = { 'schedules.place': () => ({ ok: true, value: { ok: false, error: BROKEN } }) }
  const cards: [string, ScheduleProposal, string][] = [
    ['a new Schedule', { kind: 'new', fields: { ...FIELDS, projectId: NOTES } }, 'schedules.create'],
    ['a move of one there', { kind: 'change', scheduleId: ID, action: 'edit', fields: { projectId: NOTES } }, 'schedules.accept'],
  ]

  it.each(cards)('%s: the card says where a run goes, and Accept takes it', async (_what, of, channel) => {
    const shown = await card(of, several)
    await active(shown)
    expect(within(shown).getByTestId('schedule-runs-in').textContent).toBe('Runs in: api, apps/web')
    // Nothing of the refusal it had before worfy-polish 341 to 343.
    expect(shown.textContent).not.toContain('Schedules need a git repository')
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(sent(channel)).toMatchObject([{ fields: { projectId: NOTES } }]))
  })

  it.each(cards)('%s, one repository without git: the reason names it, and Accept sends nothing', async (_what, of, channel) => {
    const shown = await card(of, broken)
    await waitFor(() => expect(whyOf(shown)).toBe(BROKEN))
    expect(within(shown).queryByTestId('schedule-runs-in')).toBeNull()
    fireEvent.click(button(shown, 'Accept'))
    await act(async () => undefined)
    expect(sent(channel)).toEqual([])
  })

  it.each(cards)('%s: until main has looked Accept is inactive and says why, and sends nothing', async (_what, of, channel) => {
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    const shown = await card(of, { 'schedules.place': () => new Promise((resolve) => (answer = resolve)) })
    await waitFor(() => expect(sent('schedules.place')).not.toEqual([]))
    await waitFor(() => expect(sent('schedules.nextRuns')).not.toEqual([]))
    // main's dates are taken in, nothing but the look is missing, and the line does not come yet.
    await act(async () => undefined)
    expect(whyOf(shown)).toBeNull()
    expect(button(shown, 'Accept').getAttribute('aria-disabled')).toBe('true')
    await waitFor(() => expect(whyOf(shown)).toBe('Reading the repositories of the project…'))
    expect(button(shown, 'Accept').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button(shown, 'Accept'))
    await act(async () => undefined)
    expect(sent(channel)).toEqual([])
    await act(async () => answer({ ok: true, value: { ok: true, repositories: ['api', 'apps/web'] } }))
    await active(shown)
    expect(whyOf(shown)).toBeNull()
  })

  it('a change that needs no new Accept asks nothing of the repositories, and one repository gets no line', async () => {
    const renamed = await card({ kind: 'change', scheduleId: ID, action: 'edit', fields: { name: 'morning-audit' } }, several)
    await active(renamed)
    expect(sent('schedules.place')).toEqual([])
    cleanup()
    const one = await card({ kind: 'new', fields: FIELDS })
    await active(one)
    expect(within(one).queryByTestId('schedule-runs-in')).toBeNull()
  })
})

describe('the card «before → after» of a Schedule', () => {
  it('a change of the model: the row, «Changing the model needs a new Accept», and Accept sends every field from the chat', async () => {
    const shown = await card({ kind: 'change', scheduleId: ID, action: 'edit', fields: { model: 'claude-sonnet-5' } })
    await waitFor(() => expect(within(shown).getByTestId('schedule-needs-accept').textContent).toBe('Changing the model needs a new Accept'))
    expect(within(shown).getByText('claude-opus-5-5')).toBeTruthy()
    expect(within(shown).getByText('claude-sonnet-5')).toBeTruthy()
    // Shown, not applied.
    expect(sent('schedules.accept')).toEqual([])
    await active(shown)
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(sent('assistant.dismissProposal')).toEqual([{ proposalId: 'prop-1' }]))
    expect(sent('schedules.accept')).toEqual([{ id: ID, fields: { ...FIELDS, model: 'claude-sonnet-5' }, from: { kind: 'chat', proposalId: 'prop-1' } }])
    expect(sent('schedules.update')).toEqual([])
  })

  it('a change of the name alone keeps the consent: no line, and Accept saves the name', async () => {
    const shown = await card({ kind: 'change', scheduleId: ID, action: 'edit', fields: { name: 'morning-audit' } })
    await waitFor(() => expect(within(shown).getByText('morning-audit')).toBeTruthy())
    expect(within(shown).queryByTestId('schedule-needs-accept')).toBeNull()
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(sent('schedules.update')).toEqual([{ id: ID, fields: { name: 'morning-audit' } }]))
    expect(sent('schedules.accept')).toEqual([])
  })

  it.each([
    ['the name', { name: 'morning-audit' }],
    ['the model', { model: 'claude-sonnet-5' }],
  ])('a Schedule in Needs Accept: a change of %s only saves what the card shows, and the Schedule stays Needs Accept', async (_what, fields) => {
    // The prompt in the file is not the one consented to (edited by hand): the card shows no row of it.
    const waiting = schedule({ state: 'Needs Accept', next: null, prompt: 'Audit the modules, then push.' })
    const shown = await card({ kind: 'change', scheduleId: ID, action: 'edit', fields }, { 'schedules.list': () => ({ ok: true, value: { schedules: [waiting], timeZone: 'Europe/Berlin' } }) })
    await waitFor(() => expect(within(shown).getByTestId('schedule-review-and-accept').textContent).toBe(REVIEW_IN_SCHEDULES))
    expect(within(shown).queryByTestId('schedule-needs-accept')).toBeNull()
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(sent('schedules.update')).toEqual([{ id: ID, fields }]))
    expect(sent('schedules.accept')).toEqual([])
  })

  it('a change of the rule shows the next three dates main answers for the new rule', async () => {
    const rule = { ...FIELDS.rule, byMinute: 40, start: '2026-11-30T07:40' }
    const shown = await card({ kind: 'change', scheduleId: ID, action: 'edit', fields: { rule } })
    await waitFor(() => expect(nextRuns(shown)).toEqual(['Mon 30 Nov, 07:41', 'Tue 1 Dec, 07:41', 'Wed 2 Dec, 07:41']))
    expect(sent('schedules.nextRuns')).toEqual([{ rule }])
  })

  it('Pause goes to schedules.pause on Accept', async () => {
    const shown = await card({ kind: 'change', scheduleId: ID, action: 'pause' })
    await waitFor(() => expect(within(shown).getByText('Paused by you')).toBeTruthy())
    fireEvent.click(button(shown, 'Accept'))
    await waitFor(() => expect(sent('schedules.pause')).toEqual([{ id: ID }]))
  })

  it('Delete asks the question of the Schedules view first; Cancel deletes nothing, Delete deletes and ends the proposal', async () => {
    const shown = await card({ kind: 'change', scheduleId: ID, action: 'delete' })
    await waitFor(() => expect(within(shown).getByRole('button', { name: 'Delete' })).toBeTruthy())
    expect(within(shown).queryByRole('button', { name: 'Accept' })).toBeNull()
    fireEvent.click(button(shown, 'Delete'))
    const question = screen.getByRole('dialog', { name: 'Delete schedule "daily-audit"? Its history goes too; worktrees and branches stay.' })
    fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }))
    await act(async () => undefined)
    expect(sent('schedules.delete')).toEqual([])
    fireEvent.click(button(shown, 'Delete'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(sent('assistant.dismissProposal')).toEqual([{ proposalId: 'prop-1' }]))
    expect(sent('schedules.delete')).toEqual([{ id: ID }])
  })

  it('a Schedule that is gone: the card says so and offers only Not now', async () => {
    const shown = await card({ kind: 'change', scheduleId: '00000000-0000-4000-8000-000000000009', action: 'pause' })
    await waitFor(() => expect(within(shown).getByText('This schedule is no longer there.')).toBeTruthy())
    expect(within(shown).queryByRole('button', { name: 'Accept' })).toBeNull()
  })
})
