// The editor of a Schedule and Run now (worfy-schedules ticket 08; src/renderer/schedules/ScheduleEditor.tsx and
// ScheduleCard.tsx), main a fake preload bridge:
// - New schedule: the fields, a preset, «Next runs:» with the three dates main counts (`schedules.nextRuns`), the error of
//   a rule under the field, Accept sends the fields as the person sees them (`schedules.create`), a refusal of main stays;
// - a Project without git: «Schedules need a git repository: each run works in its own worktree.», Accept inactive;
// - a Project over several repositories: «Runs in:», Accept as for any other; one of them missing: the reason names it
//   (worfy-polish ticket 343);
// - an inactive Accept or Save says why in a line above the buttons that its aria-describedby names, one test a reason
//   (worfy-polish ticket 341);
// - Edit: a change of Prompt, Project, Vendor or Model says «This change needs a new Accept» and Accepts
//   (`schedules.accept`); any other change Saves only what changed (`schedules.update`); Review and Accept accepts;
// - Esc and Cancel over unsaved edits ask first, as in Edit profile (worfy-polish ticket 397);
// - Run now on a card: `schedules.runNow`, inactive while a run of the Schedule goes on or it is not Active.
// Every Project, Schedule and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { ProjectsState } from '../../src/shared/ipc/projects'
import type { ScheduleView } from '../../src/shared/ipc/schedules'
import { parseRrule } from '../../src/shared/schedules/recurrence'
import type { RunRepositoryLine, ScheduledRun } from '../../src/shared/schedules/schedule'
import { ms } from '../time-scale'
import { chooseOption, isTicked, optionLabels, valueOf } from './own-fields'

const SHOP = 'shop-0000000a'
const DOCS = 'docs-0000000b'
const NOTES = 'notes-0000000c'
const projects = (): ProjectsState => ({
  projects: [
    { id: SHOP, name: 'shop', path: '/projects/shop', branch: 'main' },
    { id: DOCS, name: 'docs', path: '/projects/docs', branch: 'main' },
    // No git: projects.list gives no branch.
    { id: NOTES, name: 'notes', path: '/projects/notes', branch: null },
  ],
  activeId: SHOP,
  revision: 1,
})

/** Saturday 28 November 2026, 11:00 in Berlin. */
const NOW = Date.parse('2026-11-28T10:00:00Z')
const DATES = ['2026-11-30T06:40:00Z', '2026-12-01T06:40:00Z', '2026-12-02T06:40:00Z'].map(Date.parse)

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const schedule = (n: number, over: Partial<ScheduleView> = {}): ScheduleView => ({
  id: uuid(n),
  slug: `schedule-${n}`,
  name: `schedule ${n}`,
  projectId: SHOP,
  vendor: 'claude',
  model: 'claude-opus-5-5',
  modelAlias: null,
  prompt: 'Audit the modules.',
  rule: { freq: 'WEEKLY', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'], byHour: [7], byMinute: 40, start: '2026-11-02T07:40', timeZone: 'Europe/Berlin' },
  limits: 'global',
  state: 'Active',
  paused: null,
  acceptedAt: NOW,
  next: DATES[0]!,
  lastRun: null,
  ...over,
})

const running = (): ScheduledRun => ({
  id: uuid(1001),
  plannedAt: NOW - 60_000,
  kind: 'run now',
  startedAt: NOW - 60_000,
  endedAt: null,
  outcome: null,
  sessionId: 'session-1',
  nodeId: null,
  worktree: null,
  branch: null,
  pr: null,
})

type Answer = (input: unknown) => IpcResult<unknown> | Promise<IpcResult<unknown>>

let calls: { channel: string; input: unknown }[]
let list: ScheduleView[]

function preload(answers: Record<string, Answer> = {}): void {
  calls = []
  const answer = (channel: string, input: unknown): IpcResult<unknown> | Promise<IpcResult<unknown>> => {
    const own = answers[channel]
    if (own !== undefined) return own(input)
    if (channel === 'schedules.list') return { ok: true, value: { schedules: structuredClone(list), timeZone: 'Europe/Berlin' } }
    if (channel === 'schedules.nextRuns') return { ok: true, value: { ok: true, dates: DATES } }
    // Where a run would work: the folder itself; notes has no git, and its Profile names no repositories.
    if (channel === 'schedules.place') return { ok: true, value: (input as { projectId: string }).projectId === NOTES ? { ok: false, error: 'Schedules need a git repository: each run works in its own worktree.' } : { ok: true, repositories: [] } }
    if (channel === 'schedules.create') return { ok: true, value: { id: uuid(9) } }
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
  await import('../../src/renderer/schedules/ScheduleEditor')
}, ms(120_000))

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  list = []
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)

async function editor(edited?: ScheduleView, answers: Record<string, Answer> = {}): Promise<{ onClose: () => void }> {
  preload(answers)
  const { ScheduleEditor } = await import('../../src/renderer/schedules/ScheduleEditor')
  const onClose = vi.fn()
  render(<ScheduleEditor schedule={edited} timeZone="Europe/Berlin" onClose={onClose} />)
  // The Projects are read: the Project field holds them.
  await waitFor(() => expect(optionLabels(field('Project'))).toHaveLength(3))
  return { onClose }
}

const dialog = (): HTMLElement => screen.getByRole('dialog')
const field = (label: string): HTMLInputElement => within(dialog()).getByLabelText(label)
const change = (label: string, value: string): void => {
  if (field(label).getAttribute('role') === 'combobox') chooseOption(field(label), value)
  else fireEvent.change(field(label), { target: { value } })
}
const button = (name: string): HTMLElement => within(dialog()).getByRole('button', { name })
const nextRuns = (): string[] => within(dialog()).queryAllByTestId('schedule-next-run').map((each) => each.textContent ?? '')

describe('New schedule', () => {
  it('shows the three dates main counts for the rule as it is now, and Accept sends the fields as the person sees them', async () => {
    const { onClose } = await editor()
    expect(screen.getByRole('dialog', { name: 'New schedule' })).toBeTruthy()
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', '  Audit the modules.\nReport only what you reproduced.\n')
    change('When', 'weekdays')
    change('Date', '2026-11-30')
    change('Time', '07:40')
    // The Time zone is the Machine's until the person picks another.
    expect(valueOf(field('Time zone'))).toBe('Europe/Berlin')
    const rule = { freq: 'WEEKLY', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'], byHour: [7], byMinute: 40, start: '2026-11-30T07:40', timeZone: 'Europe/Berlin' }
    await waitFor(() => expect(sent('schedules.nextRuns').at(-1)).toEqual({ rule }))
    await waitFor(() => expect(nextRuns()).toEqual(['Mon 30 Nov, 07:40', 'Tue 1 Dec, 07:40', 'Wed 2 Dec, 07:40']))
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent('schedules.create')).toEqual([
      {
        fields: { name: 'nightly-audit', projectId: SHOP, vendor: 'claude', model: 'claude-opus-5-5', modelAlias: null, prompt: '  Audit the modules.\nReport only what you reproduced.\n', rule, limits: 'global' },
        from: { kind: 'form' },
      },
    ])
  })

  it('the error of a rule is said under the field, with no dates, and main is not asked for them', async () => {
    await editor()
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', 'Audit the modules.')
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    const asked = sent('schedules.nextRuns').length
    change('When', 'custom')
    change('RRULE', 'FREQ=HOURLY;BYMINUTE=0,30')
    const refusal = parseRrule('FREQ=HOURLY;BYMINUTE=0,30', { start: `${field('Date').value}T${field('Time').value}`, timeZone: 'Europe/Berlin' })
    expect(refusal.ok).toBe(false)
    await waitFor(() => expect(within(dialog()).getByTestId('schedule-rule-error').textContent).toBe(refusal.ok ? '' : refusal.error))
    expect(nextRuns()).toEqual([])
    expect(button('Accept').getAttribute('aria-disabled')).toBe('true')
    await act(async () => undefined)
    expect(sent('schedules.nextRuns')).toHaveLength(asked)
  })

  it('a rule main refuses: its text under the field, and Accept inactive', async () => {
    await editor(undefined, { 'schedules.nextRuns': () => ({ ok: true, value: { ok: false, error: 'More often than once an hour is not allowed' } }) })
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', 'Audit the modules.')
    await waitFor(() => expect(within(dialog()).getByTestId('schedule-rule-error').textContent).toBe('More often than once an hour is not allowed'))
    expect(nextRuns()).toEqual([])
    expect(button('Accept').getAttribute('aria-disabled')).toBe('true')
  })

  it('a rule with no date left says so', async () => {
    await editor(undefined, { 'schedules.nextRuns': () => ({ ok: true, value: { ok: true, dates: [] } }) })
    await waitFor(() => expect(within(dialog()).getByTestId('schedule-next-runs').textContent).toContain('No dates left'))
  })

  it('a Project without git: the line about worktrees, and Accept inactive', async () => {
    await editor()
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', 'Audit the modules.')
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
    change('Project', NOTES)
    await waitFor(() => expect(within(dialog()).getByTestId('schedule-place-refusal').textContent).toBe('Schedules need a git repository: each run works in its own worktree.'))
    expect(button('Accept').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button('Accept'))
    await act(async () => undefined)
    expect(sent('schedules.create')).toEqual([])
  })

  it('a refusal of main is said and the editor stays open', async () => {
    const { onClose } = await editor(undefined, { 'schedules.create': () => ({ ok: false, error: '20 active schedules is the limit on this machine. Pause one first.' }) })
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', 'Audit the modules.')
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(within(dialog()).getByRole('alert').textContent).toContain('20 active schedules is the limit on this machine. Pause one first.'))
    expect(onClose).not.toHaveBeenCalled()
    // Not under way any more: it can go again.
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
  })

  it('its own thresholds of the Limits in place of the global one', async () => {
    await editor()
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', 'Audit the modules.')
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: 'Use global threshold (80 %)' }))
    change('5-hour window threshold', '60')
    change('Weekly threshold', '90')
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(sent('schedules.create')).toHaveLength(1))
    expect(sent('schedules.create')[0]).toMatchObject({ fields: { limits: { fiveHour: 60, week: 90 } } })
  })
})

/** What the button says of why it is inactive: the text its aria-describedby names; null when it names none. */
function whyOf(name: string): string | null {
  const id = button(name).getAttribute('aria-describedby')
  return id === null ? null : (document.getElementById(id)?.textContent ?? '')
}

describe('an inactive Accept says why beside it (worfy-polish 341)', () => {
  const filled = async (answers: Record<string, Answer> = {}): Promise<void> => {
    await editor(undefined, answers)
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', 'Audit the modules.')
  }
  /** Inactive, and a click sends nothing. */
  const inactive = async (name = 'Accept'): Promise<void> => {
    expect(button(name).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button(name))
    await act(async () => undefined)
    expect([...sent('schedules.create'), ...sent('schedules.accept'), ...sent('schedules.update')]).toEqual([])
  }

  it('the empty fields by name, fewer as they are filled, and no line once it is active', async () => {
    await editor()
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    expect(whyOf('Accept')).toBe('Fill in Name, Model and Prompt.')
    await inactive()
    change('Name', 'nightly-audit')
    expect(whyOf('Accept')).toBe('Fill in Model and Prompt.')
    change('Model', 'claude-opus-5-5')
    // A prompt of spaces is empty.
    change('Prompt', '  \n')
    expect(whyOf('Accept')).toBe('Fill in Prompt.')
    await inactive()
    change('Prompt', 'Audit the modules.')
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
    expect(button('Accept').hasAttribute('aria-describedby')).toBe(false)
    expect(within(dialog()).queryByTestId('schedule-why-inactive')).toBeNull()
  })

  it('a Project without git', async () => {
    await filled()
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    change('Project', NOTES)
    await waitFor(() => expect(whyOf('Accept')).toBe('Schedules need a git repository: each run works in its own worktree.'))
    await inactive()
    // The line stands right before the buttons.
    expect(within(dialog()).getByTestId('schedule-why-inactive').nextElementSibling?.contains(button('Accept'))).toBe(true)
  })

  it('a date in the past: main counts no date after now', async () => {
    await filled({ 'schedules.nextRuns': () => ({ ok: true, value: { ok: true, dates: [] } }) })
    change('When', 'once')
    change('Date', '2026-11-02')
    await waitFor(() => expect(whyOf('Accept')).toBe('This rule has no dates after now: choose a later date.'))
    await inactive()
  })

  it('a rule main refuses, and one the fields cannot make', async () => {
    await filled({ 'schedules.nextRuns': () => ({ ok: true, value: { ok: false, error: 'More often than once an hour is not allowed' } }) })
    await waitFor(() => expect(whyOf('Accept')).toBe('More often than once an hour is not allowed'))
    await inactive()
    change('When', 'custom')
    change('RRULE', '')
    expect(whyOf('Accept')).toBe('Enter a rule, for example FREQ=WEEKLY;BYDAY=MO')
    await inactive()
  })

  it('a threshold that is no share', async () => {
    await filled()
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: 'Use global threshold (80 %)' }))
    change('5-hour window threshold', '0')
    expect(whyOf('Accept')).toBe('A threshold is a share from 1 to 100 %.')
    await inactive()
  })

  it('a Project that is not in the list any more', async () => {
    preload()
    const { ScheduleEditor } = await import('../../src/renderer/schedules/ScheduleEditor')
    render(<ScheduleEditor schedule={schedule(1, { projectId: 'gone-0000000d', state: 'Needs Accept', next: null })} timeZone="Europe/Berlin" onClose={() => undefined} />)
    await waitFor(() => expect(whyOf('Accept')).toBe('Choose a project of this machine for this schedule.'))
    expect(field('Project').textContent).toBe('Project not found')
    await inactive()
  })

  it('no list of Projects yet: it says that it reads them', async () => {
    preload({ 'projects.list': () => new Promise(() => undefined) })
    const { ScheduleEditor } = await import('../../src/renderer/schedules/ScheduleEditor')
    render(<ScheduleEditor timeZone="Europe/Berlin" onClose={() => undefined} />)
    expect(whyOf('Accept')).toBe('Reading the projects…')
    await inactive()
  })

  it('Save too: an empty name, and a new rule with no dates; a Finished Schedule still saves another name', async () => {
    const { onClose } = await editor(schedule(1, { state: 'Finished', next: null }), { 'schedules.nextRuns': () => ({ ok: true, value: { ok: true, dates: [] } }) })
    change('Name', '')
    expect(whyOf('Save')).toBe('Fill in Name.')
    await inactive('Save')
    change('Name', 'weekday-audit')
    change('Time', '08:15')
    await waitFor(() => expect(whyOf('Save')).toBe('This rule has no dates after now: choose a later date.'))
    await inactive('Save')
    change('Time', '07:40')
    await waitFor(() => expect(button('Save').getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button('Save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent('schedules.update')).toEqual([{ id: uuid(1), fields: { name: 'weekday-audit' } }])
  })
})

describe("a prompt that calls a private skill of the Project (worfy-polish 369)", () => {
  const line = (): string | undefined => within(dialog()).queryByTestId('schedule-codex-skills')?.textContent ?? undefined

  it('on Codex the editor says beside the Prompt that the skill is not there, and Accept still goes; nothing on Claude Code or for a path', async () => {
    await editor(undefined, { 'schedules.place': () => ({ ok: true, value: { ok: true, repositories: [], skills: ['human-review'] } }) })
    change('Name', 'daily-review')
    change('Model', 'gpt-5.5-codex')
    change('Prompt', 'Run /human-review for each open PR.')
    await waitFor(() => expect(button('Accept').getAttribute('aria-disabled')).toBe('false'))
    expect(line()).toBeUndefined()
    change('Vendor', 'codex')
    change('Model', 'gpt-5.5-codex')
    expect(line()).toBe("A run on Codex does not have /human-review: choose Claude Code to use the project's own skills.")
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
    change('Prompt', 'Read skills/human-review/SKILL.md and /human-reviews.')
    expect(line()).toBeUndefined()
  })
})

describe('a Schedule on Codex (worfy-polish 430)', () => {
  const LINE = 'A run on Codex calls MCP tools without asking, also of integrations “Available to Autopilot”.'
  const line = (): string | undefined => within(dialog()).queryByTestId('schedule-codex-tools')?.textContent ?? undefined

  it('the editor says that a run calls MCP tools without asking, and Accept goes with nothing more to answer; no line on Claude Code', async () => {
    const { onClose } = await editor(undefined, { 'schedules.place': () => ({ ok: true, value: { ok: true, repositories: [] } }) })
    change('Name', 'daily-review')
    change('Model', 'gpt-5.5-codex')
    change('Prompt', 'Audit.')
    await waitFor(() => expect(button('Accept').getAttribute('aria-disabled')).toBe('false'))
    expect(line()).toBeUndefined()
    change('Vendor', 'codex')
    change('Model', 'gpt-5.5-codex')
    expect(line()).toBe(LINE)
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent('schedules.create')).toMatchObject([{ fields: { vendor: 'codex' } }])
  })

  it('Review and Accept of one says it too', async () => {
    await editor(schedule(1, { state: 'Needs Accept', vendor: 'codex', model: 'gpt-5.5-codex' }))
    expect(line()).toBe(LINE)
  })
})

describe('a Project over several repositories (worfy-polish 343)', () => {
  const SEVERAL = { ok: true, repositories: ['api', 'apps/web'] }
  const BROKEN = { ok: false, error: 'A run cannot work in this project: apps/web is not the top of a git repository.' }
  const runsIn = (): string | undefined => within(dialog()).queryByTestId('schedule-runs-in')?.textContent ?? undefined
  /** The editor filled in, on the Project whose folder is no repository; main answers `place` for it. */
  const onNotes = async (place: () => IpcResult<unknown> | Promise<IpcResult<unknown>>): Promise<{ onClose: () => void }> => {
    const opened = await editor(undefined, { 'schedules.place': (input) => ((input as { projectId: string }).projectId === NOTES ? place() : { ok: true, value: { ok: true, repositories: [] } }) })
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', 'Audit the modules.')
    await waitFor(() => expect(button('Accept').getAttribute('aria-disabled')).toBe('false'))
    // One repository: no word of where it runs.
    expect(runsIn()).toBeUndefined()
    change('Project', NOTES)
    return opened
  }

  it('says where a run goes, and Accept takes it', async () => {
    const { onClose } = await onNotes(() => ({ ok: true, value: SEVERAL }))
    await waitFor(() => expect(runsIn()).toBe('Runs in: api, apps/web'))
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent('schedules.create')).toMatchObject([{ fields: { projectId: NOTES } }])
    expect(sent('schedules.place').at(-1)).toEqual({ projectId: NOTES })
  })

  it('one of them without git: the reason names it, at the field and beside Accept; put right, the window takes it at its next focus', async () => {
    let place: unknown = BROKEN
    await onNotes(() => ({ ok: true, value: place }))
    await waitFor(() => expect(whyOf('Accept')).toBe(BROKEN.error))
    expect(within(dialog()).getByTestId('schedule-place-refusal').textContent).toBe(BROKEN.error)
    expect(runsIn()).toBeUndefined()
    fireEvent.click(button('Accept'))
    await act(async () => undefined)
    expect(sent('schedules.create')).toEqual([])
    place = SEVERAL
    fireEvent.focus(window)
    await waitFor(() => expect(button('Accept').getAttribute('aria-disabled')).toBe('false'))
    expect(runsIn()).toBe('Runs in: api, apps/web')
    // Found: no focus asks again.
    const asked = sent('schedules.place').length
    fireEvent.focus(window)
    await act(async () => undefined)
    expect(sent('schedules.place')).toHaveLength(asked)
  })

  it('while main looks, Accept waits and says so; an answer for the Project left behind does not count', async () => {
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    await onNotes(() => new Promise((resolve) => (answer = resolve)))
    // Not at once: most answers come sooner, and the line would only flicker.
    expect(whyOf('Accept')).toBeNull()
    expect(button('Accept').getAttribute('aria-disabled')).toBe('true')
    await waitFor(() => expect(whyOf('Accept')).toBe('Reading the repositories of the project…'))
    expect(button('Accept').getAttribute('aria-disabled')).toBe('true')
    change('Project', DOCS)
    await waitFor(() => expect(button('Accept').getAttribute('aria-disabled')).toBe('false'))
    await act(async () => answer({ ok: true, value: BROKEN }))
    expect(whyOf('Accept')).toBeNull()
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
  })

  it('main is slow over a Project with git of its own: Accept says why it waits too', async () => {
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    await editor(undefined, { 'schedules.place': () => new Promise((resolve) => (answer = resolve)) })
    change('Name', 'nightly-audit')
    change('Model', 'claude-opus-5-5')
    change('Prompt', 'Audit the modules.')
    await waitFor(() => expect(whyOf('Accept')).toBe('Reading the repositories of the project…'))
    expect(button('Accept').getAttribute('aria-disabled')).toBe('true')
    await act(async () => answer({ ok: true, value: { ok: true, repositories: [] } }))
    expect(whyOf('Accept')).toBeNull()
    expect(button('Accept').getAttribute('aria-disabled')).toBe('false')
  })

  it('main could not look: its reason, and Accept stays inactive', async () => {
    await onNotes(() => ({ ok: false, error: 'schedules.place failed: no disk' }))
    await waitFor(() => expect(whyOf('Accept')).toContain('no disk'))
    expect(button('Accept').getAttribute('aria-disabled')).toBe('true')
  })
})

describe('Edit', () => {
  it.each([
    ['Prompt', 'Audit the modules again.', { prompt: 'Audit the modules again.' }],
    ['Project', DOCS, { projectId: DOCS }],
    ['Vendor', 'codex', { vendor: 'codex' }],
    ['Model', 'claude-sonnet-5', { model: 'claude-sonnet-5' }],
  ])('a change of %s needs a new Accept, which sends every field', async (label, value, changed) => {
    const { onClose } = await editor(schedule(1))
    expect(screen.getByRole('dialog', { name: 'Edit schedule' })).toBeTruthy()
    expect(within(dialog()).queryByText('This change needs a new Accept')).toBeNull()
    expect(button('Save')).toBeTruthy()
    change(label, value)
    expect(within(dialog()).getByText('This change needs a new Accept')).toBeTruthy()
    expect(within(dialog()).queryByRole('button', { name: 'Save' })).toBeNull()
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const { id, name, projectId, vendor, model, modelAlias, prompt, rule, limits } = schedule(1)
    expect(sent('schedules.accept')).toEqual([{ id, fields: { name, projectId, vendor, model, modelAlias, prompt, rule, limits, ...changed }, from: { kind: 'form' } }])
    expect(sent('schedules.update')).toEqual([])
  })

  it('any other change is a Save of what changed alone', async () => {
    const { onClose } = await editor(schedule(1))
    change('Name', 'weekday-audit')
    change('Time', '08:15')
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    expect(within(dialog()).queryByText('This change needs a new Accept')).toBeNull()
    fireEvent.click(button('Save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent('schedules.update')).toEqual([
      {
        id: uuid(1),
        fields: { name: 'weekday-audit', rule: { freq: 'WEEKLY', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'], byHour: [8], byMinute: 15, start: '2026-11-02T08:15', timeZone: 'Europe/Berlin' } },
      },
    ])
    expect(sent('schedules.accept')).toEqual([])
  })

  it('Weekly: a day ticked and a day unticked are the days of the rule', async () => {
    const { onClose } = await editor(schedule(1))
    change('When', 'weekly')
    const day = (name: string): HTMLElement => within(dialog()).getByRole('checkbox', { name })
    expect(['Mon', 'Wed', 'Fri'].map((name) => isTicked(day(name)))).toEqual([true, false, false])
    fireEvent.click(day('Wed'))
    fireEvent.click(day('Fri'))
    fireEvent.click(day('Mon'))
    await waitFor(() => expect(button('Save').getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button('Save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent('schedules.update')).toMatchObject([{ fields: { rule: { byDay: ['WE', 'FR'] } } }])
  })

  it('a change of the Limits alone is a Save of the thresholds', async () => {
    const { onClose } = await editor(schedule(1))
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: 'Use global threshold (80 %)' }))
    change('5-hour window threshold', '60')
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    fireEvent.click(button('Save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent('schedules.update')).toEqual([{ id: uuid(1), fields: { limits: { fiveHour: 60, week: null } } }])
  })

  it('the alias the Schedule was accepted with stays while its model does, and goes with a change of the model', async () => {
    const aliased = schedule(1, { modelAlias: 'opus' })
    const kept = await editor(aliased)
    change('Prompt', 'Audit the modules again.')
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(kept.onClose).toHaveBeenCalled())
    expect(sent('schedules.accept')).toMatchObject([{ fields: { model: 'claude-opus-5-5', modelAlias: 'opus' } }])
    cleanup()
    const dropped = await editor(aliased)
    change('Model', 'claude-sonnet-5')
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(dropped.onClose).toHaveBeenCalled())
    expect(sent('schedules.accept')).toMatchObject([{ fields: { model: 'claude-sonnet-5', modelAlias: null } }])
  })

  it('opens with the fields of the Schedule: its preset, date, time and zone', async () => {
    await editor(schedule(1, { rule: { freq: 'DAILY', interval: 1, byHour: [6], byMinute: 5, start: '2026-11-02T06:05', timeZone: 'America/New_York' }, limits: { fiveHour: 70, week: null } }))
    expect(field('Name').value).toBe('schedule 1')
    expect(field('Prompt').value).toBe('Audit the modules.')
    expect(valueOf(field('When'))).toBe('daily')
    expect(field('Date').value).toBe('2026-11-02')
    expect(field('Time').value).toBe('06:05')
    expect(valueOf(field('Time zone'))).toBe('America/New_York')
    expect(isTicked(within(dialog()).getByRole('checkbox', { name: 'Use global threshold (80 %)' }))).toBe(false)
    expect(field('5-hour window threshold').value).toBe('70')
    expect(field('Weekly threshold').value).toBe('')
  })

  it('a time zone the list of the system does not have stands among the choices', async () => {
    await editor(schedule(1, { rule: { freq: 'DAILY', interval: 1, byHour: [6], byMinute: 5, start: '2026-11-02T06:05', timeZone: 'US/Eastern' } }))
    const labels = optionLabels(field('Time zone'))
    expect(labels[0]).toBe('US/Eastern')
    expect(labels).toContain('Europe/Berlin')
  })

  it('Review and Accept of a Schedule in Needs Accept accepts it as it is', async () => {
    const { onClose } = await editor(schedule(1, { state: 'Needs Accept', next: null }))
    expect(within(dialog()).queryByRole('button', { name: 'Save' })).toBeNull()
    await waitFor(() => expect(nextRuns()).toHaveLength(3))
    fireEvent.click(button('Accept'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent('schedules.accept')).toHaveLength(1)
  })

  it('Cancel sends nothing', async () => {
    const { onClose } = await editor(schedule(1))
    change('Prompt', 'Something else.')
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Discard edits'))
    expect(onClose).toHaveBeenCalledOnce()
    expect([...sent('schedules.accept'), ...sent('schedules.update')]).toEqual([])
  })
})

describe('closing with unsaved edits (worfy-polish 397)', () => {
  const PROMPT = 'A long prompt the person typed for ten minutes.'
  const question = (): HTMLElement | null => screen.queryByRole('alertdialog', { name: 'Close without saving your edits?' })
  const escape = (from: HTMLElement): void => void fireEvent.keyDown(from, { key: 'Escape' })
  const limits = (): void => void fireEvent.click(within(dialog()).getByRole('checkbox', { name: 'Use global threshold (80 %)' }))
  async function typed(): Promise<{ onClose: () => void }> {
    const opened = await editor()
    act(() => field('Prompt').focus())
    change('Prompt', PROMPT)
    return opened
  }

  it('Esc asks; "Keep editing", and Esc at the question, go back to the Prompt as it was typed', async () => {
    const { onClose } = await typed()
    for (const back of [() => fireEvent.click(button('Keep editing')), () => escape(document.activeElement as HTMLElement)]) {
      escape(field('Prompt'))
      expect(question()).not.toBeNull()
      expect(document.activeElement).toBe(button('Keep editing'))
      // Nothing to press by mistake while the question stands.
      expect(within(dialog()).queryByRole('button', { name: 'Accept' })).toBeNull()
      back()
      expect(question()).toBeNull()
      expect(field('Prompt').value).toBe(PROMPT)
      expect(document.activeElement).toBe(field('Prompt'))
    }
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Cancel asks too, and only "Discard edits" closes the editor, with nothing sent', async () => {
    const { onClose } = await typed()
    act(() => button('Cancel').focus())
    fireEvent.click(button('Cancel'))
    expect(question()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(button('Keep editing'))
    expect(document.activeElement).toBe(button('Cancel'))
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Discard edits'))
    expect(onClose).toHaveBeenCalledOnce()
    expect(sent('schedules.create')).toEqual([])
  })

  it('an edit made while the question stands is an answer: the editor goes on', async () => {
    const { onClose } = await typed()
    escape(field('Prompt'))
    act(() => field('Name').focus())
    change('Name', 'nightly-audit')
    expect(question()).toBeNull()
    expect(field('Name').value).toBe('nightly-audit')
    expect(document.activeElement).toBe(field('Name'))
    expect(button('Accept')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([
    ['New schedule', undefined],
    ['Edit schedule', schedule(1)],
  ])('%s without edits, or with an edit taken back, closes at once', async (_title, edited) => {
    const first = await editor(edited)
    escape(field('Prompt'))
    expect(first.onClose).toHaveBeenCalledOnce()
    cleanup()
    const second = await editor(edited)
    const before = field('Prompt').value
    change('Prompt', PROMPT)
    change('Prompt', before)
    fireEvent.click(button('Cancel'))
    expect(second.onClose).toHaveBeenCalledOnce()
  })

  it.each([
    ['Project', () => change('Project', DOCS), () => change('Project', SHOP)],
    ['When', () => change('When', 'hourly'), () => change('When', 'daily')],
    // Custom fills its RRULE from the other fields; Daily does not use it.
    ['When, to Custom', () => change('When', 'custom'), () => change('When', 'daily')],
    ['RRULE of Custom', () => [change('When', 'custom'), change('RRULE', 'FREQ=DAILY;INTERVAL=2;BYHOUR=9;BYMINUTE=0')], () => change('When', 'daily')],
    ['Limits', () => limits(), () => limits()],
  ])('a change of %s alone asks; taken back, the editor closes at once', async (_what, edit, takeBack) => {
    const { onClose } = await editor()
    edit()
    fireEvent.click(button('Cancel'))
    expect(question()).not.toBeNull()
    fireEvent.click(button('Keep editing'))
    takeBack()
    fireEvent.click(button('Cancel'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a change of the RRULE alone asks', async () => {
    const { onClose } = await editor(schedule(1, { rule: { freq: 'DAILY', interval: 2, byHour: [9], byMinute: 0, start: '2026-11-02T09:00', timeZone: 'Europe/Berlin' } }))
    expect(valueOf(field('When'))).toBe('custom')
    change('RRULE', 'FREQ=DAILY;INTERVAL=3;BYHOUR=9;BYMINUTE=0')
    escape(field('RRULE'))
    expect(question()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('saved, and the list is read again: Esc does not ask about edits that are saved, and the editor closes once', async () => {
    let answer: (value: IpcResult<unknown>) => void = () => undefined
    const { onClose } = await editor(schedule(1), { 'schedules.list': () => new Promise((resolve) => (answer = resolve)) })
    change('Name', 'weekday-audit')
    await waitFor(() => expect(button('Save').getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button('Save'))
    await waitFor(() => expect(sent('schedules.list')).not.toEqual([]))
    escape(field('Name'))
    expect(question()).toBeNull()
    // Nor does a second press save twice.
    fireEvent.click(button('Save'))
    expect(sent('schedules.update')).toHaveLength(1)
    await act(async () => answer({ ok: true, value: { schedules: [], timeZone: 'Europe/Berlin' } }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('an Accept under way: neither closes nor asks', async () => {
    const { onClose } = await editor(schedule(1), { 'schedules.accept': () => new Promise(() => undefined) })
    change('Prompt', PROMPT)
    await waitFor(() => expect(button('Accept').getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button('Accept'))
    escape(field('Prompt'))
    expect(question()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('the Schedules view with its editor', () => {
  async function view(): Promise<void> {
    preload()
    const { SchedulesWithEditor } = await import('../../src/renderer/schedules/ScheduleEditor')
    render(<SchedulesWithEditor />)
    await waitFor(() => expect(screen.queryByText('Reading the Schedules…')).toBeNull())
  }

  it('New schedule, Edit and Review and Accept open the editor', async () => {
    list = [schedule(1), schedule(2, { state: 'Needs Accept', next: null })]
    await view()
    fireEvent.click(screen.getByRole('button', { name: 'New schedule' }))
    expect(screen.getByRole('dialog', { name: 'New schedule' })).toBeTruthy()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(within(screen.getByRole('article', { name: 'schedule 1' })).getByRole('button', { name: 'Edit' }))
    expect((within(dialog()).getByLabelText('Name') as HTMLInputElement).value).toBe('schedule 1')
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(within(screen.getByRole('article', { name: 'schedule 2' })).getByRole('button', { name: 'Review and Accept' }))
    expect((within(dialog()).getByLabelText('Name') as HTMLInputElement).value).toBe('schedule 2')
  })

  it('Run now starts a run; it is inactive while a run of the Schedule goes on and for one that is not Active', async () => {
    list = [schedule(1), schedule(2, { lastRun: running() }), schedule(3, { state: 'Paused', paused: { kind: 'user' }, next: null }), schedule(4, { state: 'Needs Accept', next: null })]
    await view()
    const runNow = (n: number): HTMLElement => within(screen.getByRole('article', { name: `schedule ${n}` })).getByRole('button', { name: 'Run now' })
    expect([1, 2, 3, 4].map((n) => runNow(n).getAttribute('aria-disabled'))).toEqual(['false', 'true', 'true', 'true'])
    for (const n of [2, 3, 4]) fireEvent.click(runNow(n))
    fireEvent.click(runNow(1))
    await waitFor(() => expect(sent('schedules.runNow')).toEqual([{ id: uuid(1) }]))
  })

  it('Run now is inactive until main answers the click', async () => {
    list = [schedule(1)]
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    preload({ 'schedules.runNow': () => new Promise((resolve) => (answer = resolve)) })
    const { SchedulesWithEditor } = await import('../../src/renderer/schedules/ScheduleEditor')
    render(<SchedulesWithEditor />)
    const card = await screen.findByRole('article', { name: 'schedule 1' })
    fireEvent.click(within(card).getByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Run now' }).getAttribute('aria-disabled')).toBe('true'))
    fireEvent.click(within(card).getByRole('button', { name: 'Run now' }))
    expect(sent('schedules.runNow')).toHaveLength(1)
    await act(async () => answer({ ok: true, value: {} }))
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Run now' }).getAttribute('aria-disabled')).toBe('false'))
  })

  describe('Remove worktree (worfy-polish 218)', () => {
    const KEPT = '/projects/shop/.claude/worktrees/schedule-schedule-1-20261127-0740'
    const kept: ScheduledRun = { ...running(), kind: 'scheduled', endedAt: NOW, outcome: { kind: 'needs-you', reason: 'a request waits' }, worktree: KEPT, branch: 'schedule/schedule-1/2026-11-27-0740' }

    async function history(answers: Record<string, Answer> = {}): Promise<HTMLElement> {
      list = [schedule(1)]
      preload({ 'schedules.history': () => ({ ok: true, value: { runs: [kept] } }), ...answers })
      const { SchedulesWithEditor } = await import('../../src/renderer/schedules/ScheduleEditor')
      render(<SchedulesWithEditor />)
      const card = await screen.findByRole('article', { name: 'schedule 1' })
      fireEvent.click(within(card).getByRole('button', { name: 'History' }))
      fireEvent.click(await within(card).findByRole('button', { name: 'Remove worktree' }))
      return dialog()
    }

    it('asks first, by the folder and the branch; Cancel removes nothing', async () => {
      const asked = await history()
      expect(asked.textContent).toContain(`Remove the worktree ${KEPT}?`)
      expect(asked.textContent).toContain('Its uncommitted changes are lost')
      expect(asked.textContent).toContain('schedule/schedule-1/2026-11-27-0740 stays if it has commits')
      fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(sent('schedules.removeWorktree')).toEqual([])
    })

    it('Remove asks main once, with the Schedule and the run, and the dialog goes with its answer', async () => {
      const asked = await history()
      fireEvent.click(within(asked).getByRole('button', { name: 'Remove' }))
      fireEvent.click(within(asked).getByRole('button', { name: 'Remove' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(sent('schedules.removeWorktree')).toEqual([{ id: uuid(1), run: kept.id }])
    })

    describe('of a run over several repositories (worfy-polish 343)', () => {
      const branch = 'schedule/schedule-1/2026-11-27-0740'
      const at = (repository: string, left = true): RunRepositoryLine => ({ repository, worktree: left ? `${KEPT}/${repository}` : null, branch: left ? branch : null, base: 'abc', pr: null })
      const line = (...repositories: RunRepositoryLine[]): ScheduledRun => ({ ...kept, repositories })
      const answering = (run: () => ScheduledRun): Record<string, Answer> => ({ 'schedules.history': () => ({ ok: true, value: { runs: [run()] } }) })
      const named = (asked: HTMLElement): (string | null)[] => within(asked).getAllByRole('listitem').map((each) => each.textContent)

      it('names every worktree left, the files beside them, and what only the folder holds', async () => {
        const asked = await history(answering(() => line(at('api'), at('apps/web'), at('docs', false))))
        expect(asked.textContent).toContain(`Remove the folder ${KEPT} of this run? All of it goes:`)
        expect(named(asked)).toEqual([`the worktree of api: ${KEPT}/api`, `the worktree of apps/web: ${KEPT}/apps/web`, 'any other file the run left in the folder'])
        expect(asked.textContent).toContain(`Uncommitted changes in the worktrees are lost, and so are commits that no branch or tag holds; the branch ${branch} stays in a repository where it has commits.`)
      })

      it('with no worktree left it names the files alone, and no branch', async () => {
        const asked = await history(answering(() => ({ ...line(at('api', false), at('apps/web', false)), branch: null })))
        expect(named(asked)).toEqual(['the files the run left in it'])
        expect(asked.textContent).not.toContain('Uncommitted changes')
      })

      it('one that refuses: its reason stays, and the dialog names only what is left', async () => {
        let left = [at('api'), at('apps/web')]
        const asked = await history({
          ...answering(() => line(...left)),
          'schedules.removeWorktree': () => {
            left = [at('api', false), at('apps/web')]
            return { ok: false, error: 'Not everything was removed. apps/web: a rebase stopped midway' }
          },
        })
        fireEvent.click(within(asked).getByRole('button', { name: 'Remove' }))
        await waitFor(() => expect(within(asked).getByRole('alert').textContent).toContain('apps/web: a rebase stopped midway'))
        await waitFor(() => expect(named(asked)).toEqual([`the worktree of apps/web: ${KEPT}/apps/web`, 'any other file the run left in the folder']))
      })
    })

    it('a refusal stays in the dialog', async () => {
      const asked = await history({ 'schedules.removeWorktree': () => ({ ok: false, error: 'The run is still going' }) })
      fireEvent.click(within(asked).getByRole('button', { name: 'Remove' }))
      await waitFor(() => expect(within(asked).getByRole('alert').textContent).toContain('The run is still going'))
      expect(screen.getByRole('dialog')).toBe(asked)
    })
  })

  it('a refusal of Run now is said on its card', async () => {
    list = [schedule(1)]
    preload({ 'schedules.runNow': () => ({ ok: false, error: 'A run of this schedule is under way' }) })
    const { SchedulesWithEditor } = await import('../../src/renderer/schedules/ScheduleEditor')
    render(<SchedulesWithEditor />)
    const card = await screen.findByRole('article', { name: 'schedule 1' })
    fireEvent.click(within(card).getByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(within(card).getByRole('alert').textContent).toContain('A run of this schedule is under way'))
  })
})
