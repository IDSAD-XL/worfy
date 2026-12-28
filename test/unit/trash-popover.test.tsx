// The list of the Trash popover (src/renderer/canvas/overlays/TrashPopover.tsx): what a row calls a deleted Node.
// A person never reads an id: a Node without a title, a nameless Session among them, is named by its kind (worfy-polish
// ticket 412); a Session with a name by the name it had on the Canvas (ticket 418).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { TrashEntry } from '../../src/shared/ipc/trash'

const PROJECT = 'demo-0a1b2c3d'
const ID = 'session:3f2a9c1e-0000-4000-8000-000000000001'

vi.mock('../../src/renderer/projects/useProjects', async (original) => ({
  ...(await original<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: PROJECT, name: 'demo', path: '/repo' }], activeId: PROJECT }),
}))

const { default: TrashPopover } = await import('../../src/renderer/canvas/overlays/TrashPopover')

let entries: TrashEntry[]

beforeEach(() => {
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string) => Promise.resolve(channel === 'trash.list' ? { ok: true, value: { entries } } : { ok: false, error: `${channel}: not in this test` }),
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const entry = (kind: string, title: string | null): TrashEntry => ({ label: '1766600000000-0a1b2c3d', trashedAt: Date.now(), nodeId: ID, kind, title, hasFiles: false })

it.each([
  ['session', null, 'Session', 'without a title', 'Session without a title'],
  ['note', null, 'Note', 'without a title', 'Note without a title'],
  ['image', null, 'Image', 'without a title', 'Image without a title'],
  ['card', 'Plan', 'Card', 'Plan', 'Plan'],
  ['terminal', null, 'Terminal', 'without a title', 'Terminal without a title'],
  ['session', 'Fix the login', 'Session', 'Fix the login', 'Fix the login'],
])('a row of a %s with the title %s reads "%s %s" and its tooltip "%s", with no id in either', async (kind, title, label, name, tooltip) => {
  entries = [entry(kind, title)]
  render(
    <ReactFlowProvider>
      <TrashPopover />
    </ReactFlowProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Trash1' }))
  const row = await screen.findByTestId('trash-entry')
  expect(row.querySelector('.w-trash__kind')?.textContent).toBe(label)
  const shown = row.querySelector('.w-trash__title')
  expect(shown?.textContent).toBe(name)
  expect(shown?.getAttribute('title')).toBe(tooltip)
  expect(row.textContent).not.toContain(ID)
  expect([...row.querySelectorAll('[title]')].map((each) => each.getAttribute('title')).join(' ')).not.toContain(ID)
})

describe('a list not read is not called empty (worfy-polish ticket 542)', () => {
  const EMPTY = 'Nothing deleted in the last 3 days'
  let answers: (() => Promise<unknown>)[]
  const draw = () => {
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string) => (channel === 'trash.list' ? (answers.length > 1 ? answers.shift()! : answers[0]!)() : Promise.resolve({ ok: false, error: `${channel}: not in this test` })),
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    render(
      <ReactFlowProvider>
        <TrashPopover />
      </ReactFlowProvider>,
    )
  }
  const open = () => fireEvent.click(screen.getByRole('button', { name: /^Trash/ }))
  const list = (...found: TrashEntry[]) => () => Promise.resolve({ ok: true, value: { entries: found } })
  const failed = () => Promise.resolve({ ok: false, error: 'trash.list failed: EACCES: permission denied' })

  it('while main has not answered it says so', async () => {
    let answer: (result: unknown) => void = () => undefined
    answers = [() => new Promise((resolve) => (answer = resolve))]
    draw()
    open()
    expect((await screen.findByRole('status')).textContent).toBe('Reading…')
    expect(screen.queryByText(EMPTY)).toBeNull()
    await act(async () => answer({ ok: true, value: { entries: [] } }))
    expect(screen.getByText(EMPTY)).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('a list main could not read says why, and is read again each time the popover opens', async () => {
    answers = [failed]
    draw()
    open()
    expect((await screen.findByTestId('trash-unread')).textContent).toBe('The Trash could not be read: EACCES: permission denied')
    expect(screen.queryByText(EMPTY)).toBeNull()
    open()
    await waitFor(() => expect(screen.queryByTestId('trash-popover')).toBeNull())
    answers = [list(entry('note', 'Plan'))]
    open()
    expect(await screen.findByTestId('trash-entry')).toBeTruthy()
    expect(screen.queryByTestId('trash-unread')).toBeNull()
  })

  it('a read that fails after a good one keeps its rows, with the reason', async () => {
    answers = [list(entry('note', 'Plan')), failed]
    draw()
    await screen.findByRole('button', { name: 'Trash1' })
    open()
    expect(await screen.findByTestId('trash-unread')).toBeTruthy()
    expect(screen.getAllByTestId('trash-entry')).toHaveLength(1)
  })

  it('an answer that a later read overtook is dropped', async () => {
    let first: (result: unknown) => void = () => undefined
    answers = [() => new Promise((resolve) => (first = resolve)), list(entry('note', 'Plan'))]
    draw()
    open()
    await screen.findByTestId('trash-entry')
    await act(async () => first({ ok: true, value: { entries: [] } }))
    expect(screen.getAllByTestId('trash-entry')).toHaveLength(1)
  })
})

// worfy-polish ticket 534: the unit counts what has passed, as a Result's tile does; 90 minutes read `2 h ago`.
it.each([
  [90, '1 h ago'],
  [36 * 60, '1 d ago'],
])('a Node deleted %i minutes ago says %s', async (minutes, words) => {
  entries = [{ ...entry('card', 'Plan'), trashedAt: Date.now() - minutes * 60_000 }]
  render(
    <ReactFlowProvider>
      <TrashPopover />
    </ReactFlowProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Trash1' }))
  expect((await screen.findByTestId('trash-entry')).querySelector('.w-trash__time')?.textContent).toBe(words)
})
