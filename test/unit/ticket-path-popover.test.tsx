// The popover «path» of a Ticket (src/renderer/pipeline/TicketPath.tsx; worfy-ticket-path ticket 05, Seam 3 of the
// spec): a press on the Stepper's `↺N` (a click or a key) opens it on the Card. It shows the Ticket's Stages in a row,
// each with its time and attempts — CI with its runs and red ones — one arc per pair «from → to» with its count, and
// under the row the attempts by time with the reason of each return: «new commit · reason unknown» where none is seen,
// «≈» where a time is a commit's or a merge's. A Ticket in Done is read when the popover opens: «Reading …» until main
// sends its path. main is stood in: `ticketPath.get` answers, `ticketPath.changed` is sent by the test.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessOf, useOf } from '../../src/shared/ipc/channels'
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

    // A path that reached Done has the Done Stage in its row, as the model gives it.
    const done = {
      ...PATH,
      done: true,
      attempts: [...PATH.attempts.slice(0, -1), attempt('Agent review', ['agent-review'], 140, 150, 3), attempt('Done', ['done'], 150, 150, 1)],
      stages: [...PATH.stages, { id: 'done', label: 'Done', time: 0, attempts: 1, approx: false, ci: null }],
    }
    await act(async () => send({ state: 'read', path: done as never, at: at(200), problems: ['GitHub did not answer: offline'] }))
    expect(within(dialog).queryByRole('status')).toBeNull()
    expect(within(dialog).getByRole('list', { name: 'Stages' })).toBeTruthy()
    // Done: no Stage is the one it stands on now, and no attempt is «now».
    expect(within(dialog).getAllByTestId('stage-row-stage').map((box) => box.dataset.state)).toEqual(['passed', 'passed', 'passed', 'passed', 'passed'])
    expect(text(dialog)).not.toContain(' now')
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

  it('a call that failed on the way says so in plain words: a Linked machine out of reach is named, not the channel', async () => {
    ipc.invoke.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'ticketPath.get' ? { ok: false, error: 'ticketPath.get: Mini is unreachable' } : { ok: true, value: { watching: true } }),
    )
    fireEvent.click(renderStepper())
    await act(async () => undefined)
    expect(text(screen.getByTestId('path-failed'))).toBe('The path was not read: Mini is unreachable')
  })

  // worfy-polish 469.
  describe('Retry of a path a source did not answer for', () => {
    const missed = (retry?: 'now' | 'later'): TicketPathStateWire => ({ ...READ, problems: ['GitHub did not answer: offline'], ...(retry === undefined ? {} : { retry }) }) as TicketPathStateWire
    const openWith = async (state: TicketPathStateWire) => {
      fireEvent.click(renderStepper())
      await act(async () => answer(state))
      return screen.getByRole('dialog', { name: 'Path of ep/05' })
    }

    it('asks main to read it again, keeps the old path meanwhile, and goes once the sources answered', async () => {
      const dialog = await openWith(missed('later'))
      expect(getCalls()).toEqual([['ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 5 }]])
      fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
      expect(getCalls()[1]).toEqual(['ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 5, retry: true }])
      expect(text(within(dialog).getByRole('status'))).toBe('Reading the path of ep/05 again…')
      await act(async () => answer({ state: 'reading' }))
      expect(text(within(dialog).getByRole('status'))).toBe('Reading the path of ep/05 again…')
      expect(within(dialog).getByRole('list', { name: 'Attempts' })).toBeTruthy()
      expect(await axeViolations(dialog)).toEqual([])

      // Read again and missed again: the read is over, and Retry is there for the next one.
      await act(async () => send({ ...missed('later'), at: at(201) } as TicketPathStateWire))
      expect(within(dialog).queryByRole('status')).toBeNull()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
      await act(async () => answer({ state: 'reading' }))
      await act(async () => send({ ...READ, at: at(202) } as TicketPathStateWire))
      expect(within(dialog).queryByRole('status')).toBeNull()
      expect(within(dialog).queryByTestId('path-problems')).toBeNull()
      expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull()
    })

    it('leaves the focus where the person moved it before the path came', async () => {
      const dialog = await openWith(missed('later'))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
      const list = within(dialog).getByRole('list', { name: 'Attempts' })
      list.tabIndex = -1
      list.focus()
      await act(async () => answer({ ...READ, at: at(202) } as TicketPathStateWire))
      expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull()
      expect(document.activeElement).toBe(list)
    })

    it('too soon after GitHub was asked: main gives the same path, and the popover says so', async () => {
      const dialog = await openWith(missed('later'))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
      await act(async () => answer(missed('later')))
      expect(text(within(dialog).getByRole('status'))).toBe('GitHub was asked less than 5 minutes ago: retry a little later.')
      expect(within(dialog).getByRole('button', { name: 'Retry' })).toBeTruthy()
    })

    it('a reason that does not pass by itself has no Retry', async () => {
      const dialog = await openWith(missed())
      expect(within(dialog).getByTestId('path-problems')).toBeTruthy()
      expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull()
    })

    it('a path that was not read at all has it, and shows the path once it comes', async () => {
      const dialog = await openWith({ state: 'failed', reason: 'bin/profile exited with 1', at: 0 })
      const button = within(dialog).getByRole('button', { name: 'Retry' })
      button.focus()
      fireEvent.click(button)
      await act(async () => answer({ state: 'reading' }))
      expect(text(within(dialog).getByRole('status'))).toBe('Reading the path of ep/05 again…')
      // The button a person pressed stays under the focus while the read goes on.
      expect(document.activeElement).toBe(button)
      await act(async () => send(READ))
      // The button went with the focus on it: the popover keeps the focus (worfy-polish 473).
      expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull()
      expect(document.activeElement).toBe(dialog)
      expect(within(dialog).queryByTestId('path-failed')).toBeNull()
      expect(within(dialog).getByRole('list', { name: 'Attempts' })).toBeTruthy()
    })

    it('a Retry that did not reach the Machine says why and leaves the path on screen', async () => {
      const dialog = await openWith(missed('later'))
      ipc.invoke.mockImplementation(() => Promise.resolve({ ok: false, error: 'ticketPath.get: Mini is unreachable' }))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
      await act(async () => undefined)
      expect(text(within(dialog).getByRole('status'))).toBe('Not read again: Mini is unreachable')
      expect(within(dialog).getByRole('list', { name: 'Attempts' })).toBeTruthy()
    })

    it('works on a read-only screen: it only reads', () => {
      expect(useOf('ticketPath.get')).toBe('read')
      expect(accessOf('ticketPath.get')).toBe('project')
    })
  })

  it('the Ticket and its title are the heading of the popover', async () => {
    const dialog = await openRead()
    expect(within(dialog).getByRole('heading', { name: 'ep/05 · Steps of a running Subagent' })).toBeTruthy()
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

  it('a Ticket in Done with no path read (after a restart nothing polled it) has a path button, a grey ↺, that opens and reads it', async () => {
    render(<Stepper pipeline={PIPELINE} stage={on('done', { kind: 'done' } as Partial<PipelineTicket>)} path={PATH_OF} />)
    expect(screen.queryByTestId('stepper-rework')).toBeNull()
    const button = screen.getByTestId('stepper-path')
    expect(button.tagName).toBe('BUTTON')
    expect(text(button)).toBe('↺')
    expect(button.getAttribute('aria-label')).toBe('Show the path')
    fireEvent.click(button)
    expect(getCalls()).toEqual([['ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 5 }]])
    await act(async () => answer({ state: 'reading' }))
    const dialog = screen.getByRole('dialog', { name: 'Path of ep/05' })
    expect(text(within(dialog).getByRole('status'))).toBe('Reading the path of ep/05…')
    // The path read has no returns: the button stays, the popover stays open.
    await act(async () => send({ ...READ, path: { ...PATH, done: true, returns: [], arcs: [], returnCount: 0, unknownReturns: 0 } as never }))
    expect(screen.getByRole('dialog', { name: 'Path of ep/05' })).toBeTruthy()
    expect(screen.getByTestId('stepper-path')).toBe(button)
    expect(await axeViolations(screen.getByTestId('ticket-stepper'))).toEqual([])
  })

  it('a Ticket in Done whose path has returns shows ↺N, not the grey ↺; the popover opened from the grey ↺ stays open when the count comes', async () => {
    const done = on('done', { kind: 'done' } as Partial<PipelineTicket>)
    const { rerender } = render(<Stepper pipeline={PIPELINE} stage={done} path={PATH_OF} />)
    fireEvent.click(screen.getByTestId('stepper-path'))
    await act(async () => answer({ state: 'reading' }))
    await act(async () => send(READ))
    // The Card's count of returns arrives with the same path: the flag becomes ↺2 under the open popover.
    rerender(<Stepper pipeline={PIPELINE} stage={done} returns={2} path={PATH_OF} />)
    expect(text(screen.getByTestId('stepper-rework'))).toBe('↺2')
    expect(screen.queryByTestId('stepper-path')).toBeNull()
    const dialog = screen.getByRole('dialog', { name: 'Path of ep/05' })
    expect(within(dialog).getByRole('list', { name: 'Attempts' })).toBeTruthy()
  })

  it('a Ticket in work without returns or rework has no button: nothing to show yet, the Card as before', () => {
    render(<Stepper pipeline={PIPELINE} stage={on('ci')} returns={0} path={PATH_OF} />)
    expect(screen.queryByTestId('stepper-rework')).toBeNull()
    expect(screen.queryByTestId('stepper-path')).toBeNull()
  })
})

// ── on the Canvas: the flag and the popover belong to themselves, not to the Node ──────────────

const CANVAS_TYPES = { ticket: () => <Stepper pipeline={PIPELINE} stage={on('agent-review')} returns={2} path={PATH_OF} /> }

function renderOnCanvas(onNodesChange: (changes: { type: string }[]) => void) {
  const globals = globalThis as { ResizeObserver?: unknown }
  globals.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  render(
    <div style={{ width: 800, height: 600 }}>
      <ReactFlowProvider>
        <ReactFlow defaultNodes={[{ id: 'ticket:ep/5', type: 'ticket', position: { x: 0, y: 0 }, data: {} }]} defaultEdges={[]} nodeTypes={CANVAS_TYPES} onNodesChange={onNodesChange} />
      </ReactFlowProvider>
    </div>,
  )
  // React Flow keeps a Node it has not measured hidden (jsdom measures nothing): found by its test id.
  const flag = screen.getByTestId('stepper-rework')
  return { flag, node: flag.closest<HTMLElement>('.react-flow__node')! }
}

const selected = (node: HTMLElement): boolean => node.classList.contains('selected')

describe('the popover «path» on the Canvas', () => {
  it('a click on ↺N opens the path and neither selects the Node nor reaches it', () => {
    const { flag, node } = renderOnCanvas(() => undefined)
    fireEvent.click(flag)
    expect(screen.getByRole('dialog', { name: 'Path of ep/05' })).toBeTruthy()
    expect(selected(node)).toBe(false)
    // A double click does not reach it either.
    fireEvent.doubleClick(flag)
    expect(selected(node)).toBe(false)
    // The control: a click on the Node itself selects it.
    fireEvent.click(node)
    expect(selected(node)).toBe(true)
  })

  it('Enter or Space on the flag, and keys inside the popover, are not the Node\'s: no selection, no move', async () => {
    const changes: { type: string }[] = []
    const { flag, node } = renderOnCanvas((list) => changes.push(...list))
    fireEvent.keyDown(flag, { key: 'Enter' })
    fireEvent.keyDown(flag, { key: ' ' })
    expect(selected(node)).toBe(false)
    fireEvent.click(flag)
    await act(async () => answer(READ))
    const dialog = screen.getByRole('dialog', { name: 'Path of ep/05' })
    fireEvent.keyDown(dialog, { key: 'Enter' })
    expect(selected(node)).toBe(false)
    // A selected Node: the arrows pressed in its popover do not move it.
    act(() => {
      fireEvent.click(node)
    })
    expect(selected(node)).toBe(true)
    changes.length = 0
    fireEvent.keyDown(within(dialog).getByRole('list', { name: 'Attempts' }), { key: 'ArrowRight' })
    expect(changes.filter((change) => change.type === 'position')).toEqual([])
    // The control: the same key on the Node moves it.
    fireEvent.keyDown(node, { key: 'ArrowRight' })
    expect(changes.filter((change) => change.type === 'position').length).toBeGreaterThan(0)
  })
})

// ── the flag's colours and height (stepper.css) ─────────────────────────────────────────────

const STEPPER_CSS = readFileSync(join(import.meta.dirname, '../../src/renderer/pipeline/stepper.css'), 'utf8')
const TOKENS_CSS = readFileSync(join(import.meta.dirname, '../../src/renderer/theme/tokens.css'), 'utf8')

/** The declarations of the rule whose selector list is exactly `selector`. */
function declarations(source: string, selector: string): Record<string, string> {
  const at = source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .split('}')
    .find((block) => block.split('{')[0]?.trim() === selector)
  if (at === undefined) return {}
  return Object.fromEntries(
    (at.split('{')[1] ?? '')
      .split(';')
      .map((line) => line.trim())
      .filter((line) => line.includes(':'))
      .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]),
  )
}

function tokensOf(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/gu)].map(([, name, value]) => [name!, value!]))
}
const LIGHT = tokensOf(TOKENS_CSS.slice(TOKENS_CSS.indexOf(':root {'), TOKENS_CSS.indexOf('}', TOKENS_CSS.indexOf(':root {'))))
const darkStart = TOKENS_CSS.indexOf('@media (prefers-color-scheme: dark)')
const DARK = { ...LIGHT, ...tokensOf(TOKENS_CSS.slice(darkStart, TOKENS_CSS.indexOf('}', TOKENS_CSS.indexOf('{', TOKENS_CSS.indexOf('{', darkStart) + 1)))) }

function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}
const contrast = (a: string, b: string): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (high + 0.05) / (low + 0.05)
}
const colourOf = (value: string | undefined, tokens: Record<string, string>): string => {
  const name = /^var\((--[\w-]+)\)$/u.exec(value ?? '')?.[1]
  const hex = name === undefined ? undefined : tokens[name]
  if (hex === undefined) throw new Error(`not a token colour: ${value}`)
  return hex
}

describe('the button flags of the Stepper (stepper.css)', () => {
  it.each([
    ['↺N', '.w-stepper__flag--rework'],
    ['grey ↺ of Done', '.w-stepper__flag--path'],
  ])('%s keeps a text contrast of 4.5:1 or more at rest and on hover, in both themes', (_name, variant) => {
    const rest = declarations(STEPPER_CSS, variant)
    for (const tokens of [LIGHT, DARK]) {
      for (const state of [rest, { ...rest, ...declarations(STEPPER_CSS, '.w-stepper__flag--button:hover'), ...declarations(STEPPER_CSS, `${variant}:hover`) }]) {
        expect(contrast(colourOf(state.color, tokens), colourOf(state.background, tokens))).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('as a button the flag keeps the flag\'s 14 px line: no font shorthand and no line-height of its own', () => {
    const button = declarations(STEPPER_CSS, '.w-stepper__flag--button')
    expect(Object.keys(button)).not.toContain('font')
    expect(Object.keys(button)).not.toContain('line-height')
    expect(declarations(STEPPER_CSS, '.w-stepper__flag')['line-height']).toBe('14px')
  })
})
