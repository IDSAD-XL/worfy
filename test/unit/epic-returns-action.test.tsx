// «Returns» in an Epic frame's header (src/renderer/canvas/actions/EpicReturns.tsx; worfy-ticket-path ticket 06, Seam 3
// of the spec): the summary of the Epic's returns opens from a button of the header; it asks main only when it opens,
// shows «Reading …» while main reads, then the pairs «from → to» with their count, the most frequent first, and the
// returns seen only as a new commit on their own line. main is stood in.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EpicReturnsRead } from '../../src/shared/ipc/epic-returns'
import type { Epic, Ticket } from '../../src/shared/workflow/types'

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  subscribe: vi.fn(() => () => undefined),
}))
// The other actions of the header load with the slot: they keep the rest of the module.
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({ ...(await importOriginal<object>()), ...ipc }))

const { default: EpicReturns, order } = await import('../../src/renderer/canvas/actions/EpicReturns')
const { actions } = await import('../../src/renderer/canvas/badges')

const PROJECT = 'demo-0a1b2c3d'
const EPIC = { epic: 'ep', title: 'An Epic', hasSpec: true, hasMap: false } as unknown as Epic
const TICKETS = Array.from({ length: 5 }, (_, index) => ({ epic: 'ep', num: index + 1 })) as unknown as Ticket[]

const pair = (fromLabel: string, toLabel: string, count: number, reasons: [string, number][], tickets: [string, number][]) => ({
  from: fromLabel.toLowerCase(),
  fromLabel,
  to: toLabel.toLowerCase(),
  toLabel,
  count,
  reasons: reasons.map(([label, n]) => ({ label, count: n })),
  tickets: tickets.map(([ticket, n]) => ({ ticket, count: n })),
})

/** What main answers: two pairs, the most frequent first, three returns seen only as new commits, one Ticket not read. */
const ANSWER: EpicReturnsRead = {
  epic: 'ep',
  summary: {
    tickets: 4,
    returns: 10,
    pairs: [
      pair('Agent review', 'Implementing', 5, [['Gate REJECTED', 4], ['Gate NARROW', 1]], [['ep/01', 1], ['ep/02', 3], ['ep/04', 1]]),
      pair('Check «windows»', 'Implementing', 2, [['check/windows', 2]], [['ep/03', 2]]),
    ],
    unknown: { count: 3, pairs: [pair('Agent review', 'CI', 3, [['new commit · reason unknown', 3]], [['ep/02', 1], ['ep/04', 2]])], tickets: [{ ticket: 'ep/02', count: 1 }, { ticket: 'ep/04', count: 2 }] },
  },
  failed: [{ ticket: 'ep/05', reason: 'bin/profile exited with 1' }],
  problems: ['GitHub did not answer: offline'],
  at: 0,
}

let answer: (value: EpicReturnsRead) => void

/** The text of an element, its spaces as a reader hears them. */
const text = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/gu, ' ').trim()

beforeEach(() => {
  ipc.invoke.mockReset()
  ipc.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = (value) => resolve({ ok: true, value })
      }),
  )
})
afterEach(cleanup)

function renderAction() {
  render(<EpicReturns subject={{ kind: 'epic', projectId: PROJECT, root: '/projects/demo', epic: EPIC, tickets: TICKETS }} />)
  return screen.getByRole('button', { name: 'Returns' })
}

describe('Returns of an Epic frame', () => {
  it('is an action of the header, right of «N sessions» (40) and «Code story» (45)', () => {
    expect(order).toBeGreaterThan(45)
    const ids = actions.map((item) => item.id)
    expect(ids.indexOf('EpicReturns')).toBeGreaterThan(ids.indexOf('EpicStory'))
    expect(ids.indexOf('EpicStory')).toBeGreaterThan(ids.indexOf('EpicSessionHistory'))
  })

  it('asks main only when it opens, and shows «Reading …» until main answers', async () => {
    const button = renderAction()
    // Drawing the frame reads nothing.
    expect(ipc.invoke).not.toHaveBeenCalled()

    fireEvent.click(button)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('epicReturns.read', { projectId: PROJECT, epic: 'ep' })
    const dialog = screen.getByRole('dialog', { name: 'Returns · ep' })
    expect(text(within(dialog).getByRole('status'))).toBe('Reading the paths of 5 Tickets…')
    expect(within(dialog).queryAllByTestId('epic-returns-pair')).toHaveLength(0)

    await act(async () => answer(ANSWER))
    expect(within(dialog).queryByRole('status')).toBeNull()
    expect(within(dialog).getAllByTestId('epic-returns-pair')).toHaveLength(2)
  })

  it('lists the pairs «from → to» with their count, the most frequent first, and the new commits on their own line', async () => {
    fireEvent.click(renderAction())
    await act(async () => answer(ANSWER))
    const dialog = screen.getByRole('dialog', { name: 'Returns · ep' })

    const rows = within(dialog).getAllByTestId('epic-returns-pair')
    expect(rows.map((row) => row.querySelector('.w-returns__name')?.textContent)).toEqual(['Agent review → Implementing', 'Check «windows» → Implementing'])
    expect(rows.map((row) => row.querySelector('.w-returns__count')?.textContent)).toEqual(['×5', '×2'])
    expect(text(rows[0]!.querySelector('.w-returns__why'))).toBe('Gate REJECTED 4 · Gate NARROW 1 · Tickets 01 02×3 04')
    expect(within(dialog).getByRole('list', { name: 'Returns by Stages, the most frequent first' }).contains(rows[1]!)).toBe(true)

    // The returns seen only as a new commit are not a pair of the list: one line of their own.
    const unknown = within(dialog).getByTestId('epic-returns-unknown')
    expect(unknown.closest('ol')).toBeNull()
    expect(text(unknown.querySelector('.w-returns__name'))).toBe('New commit · reason unknown')
    expect(text(unknown.querySelector('.w-returns__count'))).toBe('×3')
    expect(text(unknown.querySelector('.w-returns__why'))).toBe('Agent review → CI 3 · Tickets 02 04×2')
    expect(text(within(dialog).getByTestId('epic-returns-sub'))).toBe('10 returns over 4 Tickets')

    // What was not read is said, not hidden.
    const problems = [...within(dialog).getByTestId('epic-returns-problems').querySelectorAll('li')].map(text)
    expect(problems).toEqual(['05 not read: bin/profile exited with 1', 'GitHub did not answer: offline'])
  })

  it('says so when no Ticket went back', async () => {
    fireEvent.click(renderAction())
    await act(async () => answer({ ...ANSWER, summary: { tickets: 5, returns: 0, pairs: [], unknown: { count: 0, pairs: [], tickets: [] } }, failed: [], problems: [] }))
    const dialog = screen.getByRole('dialog', { name: 'Returns · ep' })
    expect(within(dialog).getByText('No Ticket of this Epic went back to an earlier Stage.').tagName).toBe('P')
    expect(within(dialog).queryAllByTestId('epic-returns-pair')).toHaveLength(0)
    expect(within(dialog).queryByTestId('epic-returns-unknown')).toBeNull()
    expect(within(dialog).queryByTestId('epic-returns-problems')).toBeNull()
  })

  it('shows main\'s reason when the read failed', async () => {
    ipc.invoke.mockResolvedValueOnce({ ok: false, error: 'epicReturns.read failed: no Project demo' })
    fireEvent.click(renderAction())
    await act(async () => undefined)
    expect(text(screen.getByTestId('epic-returns-failed'))).toBe('The paths were not read: epicReturns.read failed: no Project demo')
  })

  it('reads again at each opening; an answer of an earlier opening is not shown', async () => {
    const button = renderAction()
    fireEvent.click(button)
    const first = answer
    fireEvent.click(button)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(button)
    expect(ipc.invoke).toHaveBeenCalledTimes(2)
    await act(async () => first(ANSWER))
    expect(text(screen.getByRole('status'))).toBe('Reading the paths of 5 Tickets…')
    await act(async () => answer(ANSWER))
    expect(screen.getAllByTestId('epic-returns-pair')).toHaveLength(2)
  })

  // worfy-polish 473.
  it('keeps the summary it has while it reads again and says that it does; a read that failed leaves it, with the reason', async () => {
    const button = renderAction()
    fireEvent.click(button)
    await act(async () => answer(ANSWER))
    fireEvent.click(button)
    fireEvent.click(button)
    expect(screen.getAllByTestId('epic-returns-pair')).toHaveLength(2)
    expect(text(screen.getByRole('status'))).toBe('Reading the paths of 5 Tickets again…')
    await act(async () => answer({ ...ANSWER, summary: { ...ANSWER.summary, pairs: ANSWER.summary.pairs.slice(0, 1) } }))
    expect(screen.getAllByTestId('epic-returns-pair')).toHaveLength(1)
    expect(screen.queryByRole('status')).toBeNull()

    fireEvent.click(button)
    ipc.invoke.mockResolvedValueOnce({ ok: false, error: 'offline' })
    fireEvent.click(button)
    await act(async () => undefined)
    expect(text(screen.getByRole('alert'))).toBe('The paths were not read again: offline')
    expect(screen.getAllByTestId('epic-returns-pair')).toHaveLength(1)
  })

  it('is a button of the keyboard: in the Tab order, with an accessible name, its popup named', () => {
    const button = renderAction()
    expect(button.tagName).toBe('BUTTON')
    expect(button.tabIndex).toBe(0)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    button.focus()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('dialog', { name: 'Returns · ep' })).toHaveLength(1)
  })

  it('an Epic without Tickets has no Returns', () => {
    render(<EpicReturns subject={{ kind: 'epic', projectId: PROJECT, root: '/projects/demo', epic: EPIC, tickets: [] }} />)
    expect(screen.queryByRole('button', { name: 'Returns' })).toBeNull()
  })
})
