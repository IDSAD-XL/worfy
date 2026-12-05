// The popover «path» of a Ticket (src/renderer/pipeline/TicketPath.tsx; worfy-ticket-path ticket 05, Seam 3 of the
// spec): a press on the Stepper's `↺N` (a click or a key) opens it on the Card. It shows the Ticket's Stages in a row,
// each with its time and attempts — CI with its runs and red ones — one arc per pair «from → to» with its count, and
// under the row the attempts by time with the reason of each return: «new commit · reason unknown» where none is seen,
// «≈» where a time is a commit's or a merge's. A Ticket in Done is read when the popover opens: «Reading …» until main
// sends its path. main is stood in: `ticketPath.get` answers, `ticketPath.changed` is sent by the test.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TicketPathStateWire } from '../../src/shared/ipc/ticket-path'
import type { PipelineColumn, PipelineTicket } from '../../src/shared/ipc/pipeline'
import { stageId, stageLabel, type PipelineStage } from '../../src/shared/workflow/pipeline'
import { axeViolations } from './jsdom-axe'

type Changed = (event: { projectId: string; ticket: string; state: TicketPathStateWire }) => void

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: [] as ((event: never) => void)[],
  subscribe: vi.fn(),
}))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({ ...(await importOriginal<object>()), invoke: ipc.invoke, subscribe: ipc.subscribe }))

const { default: Stepper } = await import('../../src/renderer/pipeline/Stepper')

const PROJECT = 'demo-0a1b2c3d'
const columns = (stages: PipelineStage[]): PipelineColumn[] => stages.map((stage) => ({ ...stage, id: stageId(stage), title: stageLabel(stage) }))
const PIPELINE = columns([{ kind: 'queued' }, { kind: 'implementing' }, { kind: 'ci' }, { kind: 'agent-review' }, { kind: 'gate-merge' }, { kind: 'done' }])

function on(id: string, over: Partial<PipelineTicket> = {}): PipelineTicket {
  const index = PIPELINE.findIndex((column) => column.id === id)
  return { epic: 'ep', num: 5, stage: id, index, kind: PIPELINE[index]!.kind, passed: PIPELINE.slice(0, index).map((column) => column.id), skipped: [], blocked: null, rework: false, sub: null, waits: null, ...over } as PipelineTicket
}

const MIN = 60_000
const T0 = Date.parse('2026-12-01T09:00:00Z')
const at = (minutes: number): number => T0 + minutes * MIN

const attempt = (label: string, stages: string[], from: number, to: number | null, n: number, over: object = {}) => ({
  label,
  stages,
  start: at(from),
  end: to === null ? null : at(to),
  until: at(to ?? 200),
  attempt: n,
  outcome: null,
  startApprox: false,
  endApprox: false,
  ci: stages.includes('ci') ? { runs: 0, red: 0 } : null,
  ...over,
})

const back = (from: string, fromLabel: string, to: string, toLabel: string, minutes: number, label: string, cause: object) => ({ at: at(minutes), from, fromLabel, to, toLabel, cause, label, approx: false })

/** Ticket ep/05: rejected by the Gate once, then a new commit sent it back from Agent review to CI; red CI once on the way. */
const PATH = {
  ticket: 'ep/05',
  done: false,
  attempts: [
    attempt('Queued', ['queued'], 0, 5, 1),
    attempt('Implementing', ['implementing'], 5, 47, 1),
    attempt('CI', ['ci'], 47, 71, 1, { ci: { runs: 2, red: 1 }, endApprox: true }),
    attempt('Agent review', ['agent-review'], 71, 85, 1, { startApprox: true }),
    attempt('Implementing', ['implementing'], 85, 112, 2),
    attempt('CI', ['ci'], 112, 118, 2, { ci: { runs: 1, red: 0 } }),
    attempt('Agent review', ['agent-review'], 118, 130, 2),
    attempt('CI', ['ci'], 130, 140, 3, { ci: { runs: 1, red: 0 }, startApprox: true }),
    attempt('Agent review', ['agent-review'], 140, null, 3),
  ],
  stages: [
    { id: 'queued', label: 'Queued', time: 5 * MIN, attempts: 1, approx: false, ci: null },
    { id: 'implementing', label: 'Implementing', time: 69 * MIN, attempts: 2, approx: false, ci: null },
    { id: 'ci', label: 'CI', time: 40 * MIN, attempts: 3, approx: true, ci: { runs: 4, red: 1 } },
    { id: 'agent-review', label: 'Agent review', time: 86 * MIN, attempts: 3, approx: true, ci: null },
  ],
  returns: [
    back('agent-review', 'Agent review', 'implementing', 'Implementing', 85, 'Gate REJECTED', { kind: 'gate', verdict: 'REJECTED' }),
    back('agent-review', 'Agent review', 'ci', 'CI', 130, 'new commit · reason unknown', { kind: 'new-commit' }),
  ],
  arcs: [
    { from: 'agent-review', fromLabel: 'Agent review', to: 'implementing', toLabel: 'Implementing', count: 1, reasons: [{ label: 'Gate REJECTED', count: 1 }] },
    { from: 'agent-review', fromLabel: 'Agent review', to: 'ci', toLabel: 'CI', count: 1, reasons: [{ label: 'new commit · reason unknown', count: 1 }] },
  ],
  returnCount: 2,
  unknownReturns: 1,
  journal: null,
}

const READ: TicketPathStateWire = { state: 'read', path: PATH as never, at: at(200), problems: [] }

/** The text of an element, its spaces as a reader hears them. */
const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/gu, ' ').trim()

let answer: (state: TicketPathStateWire) => void
const send = (state: TicketPathStateWire, ticket = 'ep/05', projectId = PROJECT) => {
  for (const listener of [...ipc.listeners]) (listener as Changed)({ projectId, ticket, state })
}

beforeEach(() => {
  ipc.listeners.length = 0
  ipc.subscribe.mockReset()
  ipc.subscribe.mockImplementation((channel: string, handler: (event: never) => void) => {
    if (channel !== 'ticketPath.changed') return () => undefined
    ipc.listeners.push(handler)
    return () => ipc.listeners.splice(ipc.listeners.indexOf(handler), 1)
  })
  ipc.invoke.mockReset()
  ipc.invoke.mockImplementation((channel: string) => {
    if (channel !== 'ticketPath.get') return Promise.resolve({ ok: true, value: { watching: true } })
    return new Promise((resolve) => {
      answer = (state) => resolve({ ok: true, value: state })
    })
  })
})
afterEach(cleanup)

const PATH_OF = { projectId: PROJECT, epic: 'ep', num: 5, title: 'Steps of a running Subagent' }

function renderStepper(returns = 2, stage = on('agent-review')) {
  render(<Stepper pipeline={PIPELINE} stage={stage} returns={returns} path={PATH_OF} />)
  return screen.getByTestId('stepper-rework')
}

const getCalls = () => ipc.invoke.mock.calls.filter(([channel]) => channel === 'ticketPath.get')

async function openRead() {
  fireEvent.click(renderStepper())
  await act(async () => answer(READ))
  return screen.getByRole('dialog', { name: 'Path of ep/05' })
}

describe('the popover «path» of a Ticket', () => {
  it('opens from ↺N with a click: a button of the Stepper that asks main for the path only then', async () => {
    const flag = renderStepper()
    expect(flag.tagName).toBe('BUTTON')
    expect(text(flag)).toBe('↺2')
    expect(flag.getAttribute('aria-label')).toBe('2 returns to an earlier Stage: show the path')
    expect(getCalls()).toHaveLength(0)

    fireEvent.click(flag)
    expect(getCalls()).toEqual([['ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 5 }]])
    expect(screen.getByRole('dialog', { name: 'Path of ep/05' })).toBeTruthy()
    expect(flag.getAttribute('aria-expanded')).toBe('true')
  })

  it('opens from the keyboard: Enter on the focused ↺N', async () => {
    const flag = renderStepper()
    flag.focus()
    expect(document.activeElement).toBe(flag)
    // A native button turns Enter and Space into a click; jsdom does not, so the key and the click it makes are sent.
    fireEvent.keyDown(flag, { key: 'Enter' })
    fireEvent.click(flag)
    expect(screen.getByRole('dialog', { name: 'Path of ep/05' })).toBeTruthy()
  })

  it('shows the Stages in a row, each with its time and attempts, and CI with its runs and red ones', async () => {
    const dialog = await openRead()
    const stages = within(dialog).getByRole('list', { name: 'Stages' })
    const boxes = within(stages).getAllByTestId('stage-row-stage')
    expect(boxes.map((box) => box.dataset.stage)).toEqual(['queued', 'implementing', 'ci', 'agent-review'])
    expect(boxes.map((box) => text(box.querySelector('[data-testid="stage-row-time"]')))).toEqual(['5m 00s', '1h 09m', '≈ 40m 00s', '≈ 1h 26m'])
    expect(text(boxes[1]!.querySelector('.w-stage-row__tries'))).toContain('2 attempts')
    // CI: its runs and how many were red, in words.
    expect(text(within(boxes[2]!).getByTestId('stage-row-ci'))).toBe('4 runs, 1 red')
    expect(within(boxes[0]!).queryByTestId('stage-row-ci')).toBeNull()
    // The Stage the Ticket stands on now.
    expect(boxes[3]!.dataset.state).toBe('current')
    expect(text(boxes[3])).toContain('now')
  })

  it('draws one arc per pair «from → to» with its count, and the reasons in words under the arcs', async () => {
    const dialog = await openRead()
    const arcs = within(dialog).getAllByTestId('stage-row-arc')
    expect(arcs.map((arc) => `${arc.dataset.from}→${arc.dataset.to} ${text(arc)}`)).toEqual(['agent-review→implementing ×1', 'agent-review→ci ×1'])
    const reasons = within(dialog).getByRole('list', { name: 'Returns' })
    expect(within(reasons).getAllByRole('listitem').map(text)).toEqual(['↩ Agent review → Implementing ×1 · Gate REJECTED', '↩ Agent review → CI ×1 · new commit · reason unknown'])
  })

  it('lists the attempts by time, each return with its reason under the attempt it ended, «≈» where a time is approximate', async () => {
    const dialog = await openRead()
    const list = within(dialog).getByRole('list', { name: 'Attempts' })
    const rows = within(list).getAllByTestId('path-attempt')
    expect(rows.map((row) => text(row.querySelector('.w-path__name')))).toEqual([
      '#1 Queued',
      '#1 Implementing',
      '#1 CI · 2 runs, 1 red',
      '#1 Agent review',
      '#2 Implementing',
      '#2 CI · 1 run, 0 red',
      '#2 Agent review',
      '#3 CI · 1 run, 0 red',
      '#3 Agent review now',
    ])
    expect(rows.map((row) => text(row.querySelector('.w-path__time')))).toEqual(['5m 00s', '42m 00s', '≈ 24m 00s', '≈ 14m 00s', '27m 00s', '6m 00s', '12m 00s', '≈ 10m 00s', '1h 00m'])
    const returns = rows.map((row) => text(row.querySelector('[data-testid="path-return"]')))
    expect(returns).toEqual(['', '', '', '↩ back to Implementing · Gate REJECTED', '', '', '↩ back to CI · new commit · reason unknown', '', ''])
    expect(text(within(dialog).getByTestId('path-sub'))).toBe('2 returns, 1 with no known reason · 3h 20m so far · now: Agent review #3')
  })

  it('a Ticket in Done: «Reading …» while main reads its path, then the path', async () => {
    fireEvent.click(renderStepper(1, on('done', { kind: 'done' } as Partial<PipelineTicket>)))
    await act(async () => answer({ state: 'reading' }))
    const dialog = screen.getByRole('dialog', { name: 'Path of ep/05' })
    expect(text(within(dialog).getByRole('status'))).toBe('Reading the path of ep/05…')
    expect(within(dialog).queryByRole('list', { name: 'Stages' })).toBeNull()

    // A path of another Ticket or another Project is not this one's.
    await act(async () => send(READ, 'ep/06'))
    await act(async () => send(READ, 'ep/05', 'other-project'))
    expect(within(dialog).getByRole('status')).toBeTruthy()

    const done = { ...PATH, done: true, attempts: [...PATH.attempts.slice(0, -1), attempt('Agent review', ['agent-review'], 140, 150, 3), attempt('Done', ['done'], 150, 150, 1)] }
    await act(async () => send({ state: 'read', path: done as never, at: at(200), problems: ['GitHub did not answer: offline'] }))
    expect(within(dialog).queryByRole('status')).toBeNull()
    expect(within(dialog).getByRole('list', { name: 'Stages' })).toBeTruthy()
    expect(text(within(dialog).getByTestId('path-sub'))).toBe('2 returns, 1 with no known reason · 2h 30m · done')
    expect(text(within(dialog).getByTestId('path-problems'))).toBe('GitHub did not answer: offline')
  })

  it('keeps a path that came before main answered «reading»', async () => {
    fireEvent.click(renderStepper())
    await act(async () => send(READ))
    await act(async () => answer({ state: 'reading' }))
    const dialog = screen.getByRole('dialog', { name: 'Path of ep/05' })
    expect(within(dialog).queryByRole('status')).toBeNull()
    expect(within(dialog).getByRole('list', { name: 'Attempts' })).toBeTruthy()
  })

  it('asks main again at each opening: a Ticket read again since shows its new path', async () => {
    const flag = renderStepper()
    fireEvent.click(flag)
    await act(async () => answer(READ))
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Path of ep/05' }), { key: 'Escape' })
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Path of ep/05' })).toBeNull())
    fireEvent.click(flag)
    expect(getCalls()).toHaveLength(2)
    // Until main answers, «Reading …», not the path of the opening before.
    expect(screen.getByRole('dialog', { name: 'Path of ep/05' }).querySelector('[role="status"]')).not.toBeNull()
  })

  it('says why when the path was not read', async () => {
    fireEvent.click(renderStepper())
    await act(async () => answer({ state: 'failed', reason: 'no Ticket ep/05 in the workflow of the Project', at: 0 }))
    expect(text(screen.getByTestId('path-failed'))).toBe('The path was not read: no Ticket ep/05 in the workflow of the Project')
  })

  it('has only the names of Stages and reasons: no text of a verdict or a tool', async () => {
    const dialog = await openRead()
    expect(text(dialog)).not.toMatch(/REJECTED:|Bash|Read\(|Edit\(/u)
  })

  it('has no axe violations, reading and read', async () => {
    fireEvent.click(renderStepper())
    const dialog = screen.getByRole('dialog', { name: 'Path of ep/05' })
    expect(await axeViolations(dialog)).toEqual([])
    await act(async () => answer(READ))
    expect(await axeViolations(dialog)).toEqual([])
    expect(await axeViolations(screen.getByTestId('ticket-stepper'))).toEqual([])
  })

  it('without a path to open, the flag stays a mark, as before', () => {
    render(<Stepper pipeline={PIPELINE} stage={on('agent-review')} returns={2} />)
    const flag = screen.getByTestId('stepper-rework')
    expect(flag.tagName).toBe('SPAN')
    expect(flag.getAttribute('role')).toBe('img')
  })

  it('the bare ↺ of a Ticket in rework whose path is not read yet opens the path too', () => {
    render(<Stepper pipeline={PIPELINE} stage={on('implementing', { rework: true })} path={PATH_OF} />)
    const flag = screen.getByTestId('stepper-rework')
    expect(text(flag)).toBe('↺')
    expect(flag.getAttribute('aria-label')).toBe('rework: show the path')
    fireEvent.click(flag)
    expect(screen.getByRole('dialog', { name: 'Path of ep/05' })).toBeTruthy()
  })
})
