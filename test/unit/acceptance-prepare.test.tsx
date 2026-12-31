// "Prepare older checks" (worfy-guided-acceptance ticket 05; src/renderer/acceptance/PrepareChecks.tsx): which checks the window lists, how
// many can be ticked, what the person reads before they ask, and what goes to main (a fake preload bridge). Every Project,
// Epic and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AcceptanceGroupName, AcceptanceItemRow, AcceptanceRecipe, AcceptanceState, SittingState } from '../../src/shared/ipc/acceptance'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { ms } from '../time-scale'

const DEMO = 'demo-0000000d'
const NOTES = 'notes-0000000e'

const row = (num: number, index: number, text: string, over: { projectId?: string; check?: string; recipe?: AcceptanceRecipe } = {}): AcceptanceItemRow => ({
  kind: 'item',
  ticket: { projectId: over.projectId ?? DEMO, projectName: over.projectId === NOTES ? 'Notes' : 'Demo shop', epic: 'shop', num, title: `Ticket ${num}`, state: 'done', pr: null, blockedReason: null },
  item: { index, text: `(manual) ${text}`, checked: false, manual: true, needs: null, evidence: [], errors: [], line: 10 + index, state: 'not-verified', reason: 'no evidence', ...(over.check === undefined ? {} : { check: over.check }) },
  prepared: [],
  sent: null,
  stable: null,
  ...(over.recipe === undefined ? {} : { recipe: over.recipe }),
})
const CANNOT = row(1, 1, 'A week of use', { check: '../checks/01-1.json', recipe: { state: 'cannot', title: 'A week of use', reason: 'time', why: 'It takes seven days' } })
const LATER = row(2, 1, 'Not built yet', { recipe: { state: 'later', why: 'Ticket 02 is in work' } })
const COLOUR = row(3, 1, 'The colour is right')
const LABEL = row(3, 2, 'The label reads well')
const LOOKS = row(9, 1, 'It looks like one app')
const LINE = row(9, 2, 'The owner accepted the Epic')

function queue(...rows: AcceptanceItemRow[]): AcceptanceState {
  const order: AcceptanceGroupName[] = ['ready', 'update', 'waits', 'failed', 'work', 'older']
  return { groups: order.map((group) => ({ group, rows: group === 'ready' ? rows : [] })) }
}

let calls: { channel: string; input: unknown }[]
let emit: (channel: string, payload: unknown) => void
let refuse: string | null
let sitting: SittingState

function preload(state: AcceptanceState, asked?: SittingState['asked']): void {
  calls = []
  refuse = null
  sitting = { version: 0, checks: [], held: [], sending: false, unread: [], ...(asked === undefined ? {} : { asked }) }
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let id = 0
  emit = (channel, payload) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  const answers: Record<string, () => unknown> = {
    'acceptance.get': () => state,
    'acceptance.sitting.get': () => sitting,
    'projects.list': () => ({ projects: [{ id: DEMO, name: 'Demo shop', path: '/projects/demo', branch: 'main' }, { id: NOTES, name: 'Notes', path: '/projects/notes', branch: 'main' }], activeId: null, revision: 1 }),
    'autopilot.state': () => ({ projectId: DEMO, revision: 1, status: 'stopped' }),
    'checks.repos': () => ({ mode: 'full', repos: [] }),
    'workflow.open': () => ({ root: '/projects/demo', epics: [], tickets: [], error: null, branchErrors: [], repoUrl: null }),
    'update.state': () => ({ enabled: false, checking: false, available: null, running: null, build: { phase: 'idle' } }),
    'linked.state': () => ({ revision: 1, machines: [] }),
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      if (channel === 'acceptance.askToPrepare' && refuse !== null) return { ok: false, error: refuse } as never
      return { ok: true, value: answers[channel]?.() ?? null } as never
    },
    on: (channel, handler) => {
      id += 1
      handlers.set(id, { channel, handler: handler as (payload: unknown) => void })
      return id
    },
    off: (each) => void handlers.delete(each),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

async function open(state: AcceptanceState, asked?: SittingState['asked']): Promise<HTMLElement> {
  preload(state, asked)
  const { AcceptanceView } = await import('../../src/renderer/acceptance/AcceptanceView')
  render(<AcceptanceView />)
  if (asked !== undefined) await waitFor(() => expect(calls.some(({ channel }) => channel === 'acceptance.sitting.get')).toBe(true))
  fireEvent.click(await screen.findByTestId('prepare-open'))
  return screen.findByRole('dialog', { name: 'Prepare older checks' })
}
const boxes = (): HTMLElement[] => within(screen.getByRole('dialog')).getAllByRole('checkbox')
const ticked = (): string[] => boxes().filter((box) => box.getAttribute('aria-checked') === 'true').map((box) => box.textContent)
const cost = (): string => screen.getByTestId('prepare-cost').textContent
const askInactive = (): boolean => screen.getByTestId('prepare-ask').getAttribute('aria-disabled') === 'true'
const asks = (): unknown[] => calls.filter(({ channel }) => channel === 'acceptance.askToPrepare').map(({ input }) => input)
/** A key on the element with the focus, and what a browser does with it on a native button: jsdom does neither the Tab nor the press. */
function press(key: 'Tab' | 'Enter' | ' ' | 'Escape'): void {
  const at = document.activeElement as HTMLElement
  if (!fireEvent.keyDown(at, { key })) return
  if (key === 'Tab') {
    const stops = [...screen.getByRole('dialog').querySelectorAll<HTMLElement>('button:not([disabled])')].filter(({ tabIndex }) => tabIndex >= 0)
    act(() => stops[stops.indexOf(at) + 1]?.focus())
  } else if (key !== 'Escape' && at instanceof HTMLButtonElement) fireEvent.click(at, { detail: 0 })
}
const asInput = ({ ticket: { epic, num }, item }: AcceptanceItemRow) => ({ epic, num, item: item.index, itemText: item.text })

beforeAll(async () => {
  await import('../../src/renderer/acceptance/AcceptanceView')
}, ms(120_000))
beforeEach(() => {
  vi.resetModules()
})
afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
})

describe('the button', () => {
  it('stands under the groups while a check that can be looked at has no recipe, and says how many', async () => {
    preload(queue(CANNOT, LATER, COLOUR))
    const { AcceptanceView } = await import('../../src/renderer/acceptance/AcceptanceView')
    render(<AcceptanceView />)
    const bar = await screen.findByTestId('prepare-bar')
    expect(bar.textContent).toBe('Prepare older checks1 check has no place worfy can open yet')
    expect(screen.getByTestId('sitting-strip').compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    act(() => emit('acceptance.changed', queue(CANNOT, LATER)))
    expect(screen.queryByTestId('prepare-bar')).toBeNull()
  })

  it('is not in a window on a Linked machine', async () => {
    window.history.replaceState(null, '', '/?machine=pc-1')
    preload(queue(COLOUR))
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const own = bridge.invoke
    bridge.invoke = (async (channel: never, input: never) => (channel === 'linked.invoke' ? { ok: true, value: await own((input as { channel: never }).channel, undefined as never) } : own(channel, input))) as typeof own
    const { AcceptanceView } = await import('../../src/renderer/acceptance/AcceptanceView')
    render(<AcceptanceView />)
    await screen.findByTestId('acceptance-pane')
    expect(screen.queryByTestId('prepare-bar')).toBeNull()
  })
})

describe('the window', () => {
  it('lists the checks of acceptances first and has them ticked; what it costs is there before the button is pressed', async () => {
    await open(queue(CANNOT, COLOUR, LABEL, LOOKS, LINE))
    expect(boxes().map((box) => box.textContent)).toEqual(['shop 09 · 1 It looks like one app', 'shop 09 · 2 The owner accepted the Epic', 'shop 03 · 1 The colour is right', 'shop 03 · 2 The label reads well'])
    expect(ticked()).toEqual(['shop 09 · 1 It looks like one app', 'shop 09 · 2 The owner accepted the Epic'])
    expect(cost()).toBe('The agent reads 1 Ticket. This spends Limits.')
    fireEvent.click(boxes()[2]!)
    fireEvent.click(boxes()[3]!)
    expect(cost()).toBe('The agent reads 2 Tickets. This spends Limits.')
    expect(asks()).toEqual([])
    fireEvent.click(screen.getByTestId('prepare-ask'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(asks()).toEqual([{ projectId: DEMO, items: [LOOKS, LINE, COLOUR, LABEL].map(asInput) }])
  })

  it('takes twenty checks: the twenty-first cannot be ticked until one is given back', async () => {
    const many = Array.from({ length: 22 }, (_, at) => row(at + 10, 1, `Check ${at + 1}`))
    await open(queue(...many))
    expect(ticked()).toEqual([])
    expect(askInactive()).toBe(true)
    for (const box of boxes().slice(0, 20)) fireEvent.click(box)
    expect(ticked()).toHaveLength(20)
    fireEvent.click(boxes()[20]!)
    expect(ticked()).toHaveLength(20)
    expect(boxes()[20]!.title).toBe('20 checks at a time: untick one first')
    fireEvent.click(boxes()[0]!)
    fireEvent.click(boxes()[20]!)
    expect([ticked().length, boxes()[20]!.getAttribute('aria-checked'), boxes()[0]!.getAttribute('aria-checked')]).toEqual([20, 'true', 'false'])
    fireEvent.click(screen.getByTestId('prepare-ask'))
    await waitFor(() => expect(asks()).toHaveLength(1))
    expect((asks()[0] as { items: unknown[] }).items).toHaveLength(20)
  })

  it('of an acceptance with more than twenty the first twenty are ticked', async () => {
    await open(queue(...Array.from({ length: 23 }, (_, at) => row(9, at + 1, `Look ${at + 1}`)), row(9, 24, 'The owner accepted the Epic')))
    expect(ticked()).toHaveLength(20)
  })

  it('works from the keyboard: Space ticks, Tab goes on to the button, Enter asks, Esc closes', async () => {
    preload(queue(COLOUR, LABEL))
    const { AcceptanceView } = await import('../../src/renderer/acceptance/AcceptanceView')
    render(<AcceptanceView />)
    ;(await screen.findByTestId('prepare-open')).focus()
    press('Enter')
    const dialog = await screen.findByRole('dialog')
    expect(dialog.contains(document.activeElement)).toBe(true)
    press('Tab')
    expect(document.activeElement).toBe(boxes()[0])
    press(' ')
    press('Tab')
    press(' ')
    expect(ticked()).toHaveLength(2)
    press(' ')
    press('Tab')
    press('Tab')
    expect(document.activeElement).toBe(screen.getByTestId('prepare-ask'))
    press('Enter')
    await waitFor(() => expect(asks()).toEqual([{ projectId: DEMO, items: [asInput(COLOUR)] }]))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(screen.getByTestId('prepare-open'))
    press('Enter')
    await screen.findByRole('dialog')
    press('Escape')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(asks()).toHaveLength(1)
  })

  it('a check that was asked about is marked, and cannot be ticked again', async () => {
    const { projectId, epic, num } = COLOUR.ticket
    const mark = { projectId, epic, num, item: 1, text: COLOUR.item.text }
    await open(queue(COLOUR, LABEL), [{ ...mark, at: new Date().toISOString() }])
    await waitFor(() => expect(screen.getAllByTestId('prepare-item').map((each) => each.textContent)).toEqual(['shop 03 · 1 The colour is rightAsked today', 'shop 03 · 2 The label reads well']))
    fireEvent.click(boxes()[0]!)
    expect(ticked()).toEqual([])
    // Not today any more: worfy has run on for days.
    act(() => emit('acceptance.sitting.changed', { ...sitting, asked: [{ ...mark, at: '2020-01-01T10:00:00.000Z' }] }))
    expect(screen.getAllByTestId('prepare-item')[0]!.textContent).toContain('Asked before')
  })

  it('while Autopilot runs in the Project the button is inactive and the window says why', async () => {
    await open(queue(LINE))
    expect(askInactive()).toBe(false)
    act(() => emit('autopilot.changed', { projectId: DEMO, revision: 2, status: 'running' }))
    expect(askInactive()).toBe(true)
    expect(screen.getByRole('dialog').textContent).toContain('Autopilot is running')
    fireEvent.click(screen.getByTestId('prepare-ask'))
    expect(asks()).toEqual([])
  })

  it('a refusal of main leaves the window with what was ticked', async () => {
    await open(queue(LINE))
    refuse = 'The Orchestrator has no Session'
    fireEvent.click(screen.getByTestId('prepare-ask'))
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await waitFor(() => expect(JSON.stringify(toasts.getState())).toContain('The Orchestrator has no Session'))
    expect(ticked()).toHaveLength(1)
    expect(askInactive()).toBe(false)
  })

  it('one Project at a time: the other one has its own checks and its own ticks', async () => {
    const other = row(5, 1, 'The note is kept', { projectId: NOTES })
    const line = row(5, 2, 'The owner accepted the Epic', { projectId: NOTES })
    await open(queue(COLOUR, LINE, other, line))
    expect(ticked()).toEqual(['shop 09 · 2 The owner accepted the Epic'])
    fireEvent.click(screen.getByTestId('prepare-project'))
    fireEvent.click(await screen.findByRole('option', { name: 'Notes' }))
    expect(boxes().map((box) => box.textContent)).toEqual(['shop 05 · 1 The note is kept', 'shop 05 · 2 The owner accepted the Epic'])
    fireEvent.click(screen.getByTestId('prepare-ask'))
    await waitFor(() => expect(asks()).toEqual([{ projectId: NOTES, items: [other, line].map(asInput) }]))
  })

  it('when the last check of the chosen Project gets its recipe the window goes on with the other Project', async () => {
    const other = row(5, 1, 'The note is kept', { projectId: NOTES })
    await open(queue(COLOUR, other))
    act(() => emit('acceptance.changed', queue(other)))
    expect(boxes().map((box) => box.textContent)).toEqual(['shop 05 · 1 The note is kept'])
    fireEvent.click(boxes()[0]!)
    fireEvent.click(screen.getByTestId('prepare-ask'))
    await waitFor(() => expect(asks()).toEqual([{ projectId: NOTES, items: [asInput(other)] }]))
  })

  it('a window that closed with its last check does not open again by itself', async () => {
    await open(queue(COLOUR))
    act(() => emit('acceptance.changed', queue(CANNOT)))
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => emit('acceptance.changed', queue(LABEL)))
    expect(screen.getByTestId('prepare-bar')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
