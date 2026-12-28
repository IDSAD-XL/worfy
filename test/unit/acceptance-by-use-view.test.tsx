// The cards of "Accept by use" above the groups of the Acceptance view (worfy-guided-acceptance ticket 08,
// src/renderer/acceptance/ByUse.tsx) over a queue in the shape main sends it, main a fake preload bridge. The whole view
// is drawn, so "Something is wrong" is checked down to the comment field of the check. Every Epic and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AcceptanceItemRow, AcceptanceState, ByUseCard } from '../../src/shared/ipc/acceptance'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import { ms } from '../time-scale'

const PROJECT = 'worfy-0000000a'

const row = (num: number, index: number, text: string): AcceptanceItemRow => ({
  kind: 'item',
  ticket: { projectId: PROJECT, projectName: 'worfy', epic: 'shop', num, title: `Ticket ${num}`, state: 'done', pr: null, blockedReason: null },
  item: { index, text, checked: false, manual: true, needs: { platform: 'mac', copy: 'stable' }, evidence: [], errors: [], line: index, state: 'not-verified', reason: 'no evidence' },
  prepared: [],
  sent: null,
  stable: null,
})

const ROWS = [row(1, 1, '(manual) The panel shows the **list**'), row(1, 2, '(manual) The list keeps its place'), row(2, 3, '(manual) The owner accepted the Epic')]
const pick = (at: number) => ({ num: ROWS[at]!.ticket.num, item: ROWS[at]!.item.index, text: ROWS[at]!.item.text })

const card = (over: Partial<ByUseCard> = {}): ByUseCard => ({ projectId: PROJECT, projectName: 'worfy', epic: 'shop', days: 16, used: 12, items: [pick(0), pick(1)], epicLine: pick(2), stay: [], ...over })
const queue = (byUse: ByUseCard[] | undefined, rows = ROWS): AcceptanceState => ({
  groups: (['ready', 'update', 'waits', 'failed', 'work', 'older'] as const).map((group) => ({ group, rows: group === 'ready' ? rows : [] })),
  ...(byUse === undefined ? {} : { byUse }),
})

let calls: { channel: string; input: unknown }[]
let emit: (channel: string, payload: unknown) => void

async function view(byUse: ByUseCard[] | undefined, answers: Record<string, () => IpcResult<unknown> | Promise<IpcResult<unknown>>> = {}): Promise<void> {
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  calls = []
  emit = (channel, payload) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  const answer = (channel: string): IpcResult<unknown> | Promise<IpcResult<unknown>> => {
    const own = answers[channel]
    if (own !== undefined) return own()
    if (channel === 'acceptance.get') return { ok: true, value: queue(byUse) }
    if (channel === 'projects.list') return { ok: true, value: { projects: [{ id: PROJECT, name: 'worfy', path: '/projects/worfy', branch: 'main' }], activeId: PROJECT, revision: 1 } }
    if (channel === 'checks.repos') return { ok: true, value: { mode: 'full', repos: [] } }
    if (channel === 'autopilot.state') return { ok: true, value: { projectId: PROJECT, revision: 1, status: 'stopped' } }
    if (channel === 'acceptance.byUseAccept') return { ok: true, value: { sent: 3, total: 3, refused: null } }
    return { ok: true, value: null }
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      return (await answer(channel)) as never
    },
    on: (channel, handler) => {
      next += 1
      handlers.set(next, { channel, handler: handler as (payload: unknown) => void })
      return next
    },
    off: (id) => void handlers.delete(id),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  const { AcceptanceView } = await import('../../src/renderer/acceptance/AcceptanceView')
  render(<AcceptanceView />)
  await screen.findAllByTestId('acceptance-group')
}

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)
const toast = async (): Promise<{ kind: string; text: string }[]> => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts.map(({ kind, text }) => ({ kind, text }))
const accept = (): HTMLElement => screen.getByTestId('by-use-accept')
const boxes = (): HTMLElement[] => screen.getAllByRole('checkbox')

// The first import transforms the whole module graph: it is paid here, with its own timeout.
beforeAll(async () => {
  await import('../../src/renderer/acceptance/AcceptanceView')
}, ms(120_000))
beforeEach(() => vi.resetModules())
afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the card', () => {
  it('says the days, what worfy does not know, and every check it would close', async () => {
    await view([card()])
    const shown = screen.getByTestId('by-use-card')
    expect(within(shown).getByRole('heading', { level: 2 }).textContent).toBe('shop: in your Stable copy for 16 days, worfy used on 12 of them. No Fail and no open rework Ticket.')
    expect(shown.textContent).toContain('worfy does not know whether you used this feature itself. It only saw no Fail.')
    expect(boxes().map((box) => [box.textContent, box.getAttribute('aria-checked')])).toEqual([
      ['01 · 1 The panel shows the list', 'true'],
      ['01 · 2 The list keeps its place', 'true'],
      ['02 · 3 The owner accepted the Epic', 'true'],
    ])
    expect(accept().textContent).toBe('Accept 3 checks by use')
    expect(screen.queryByTestId('by-use-stay')).toBeNull()
  })

  it('there is none without an offer', async () => {
    await view(undefined)
    expect(screen.queryByTestId('by-use')).toBeNull()
  })

  it('a check unticked lowers the number on the button, takes the line of the Epic with it, and does not go', async () => {
    await view([card()])
    fireEvent.click(boxes()[0]!)
    expect(accept().textContent).toBe('Accept 1 check by use')
    expect(boxes().map((box) => box.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect((boxes()[2] as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(accept())
    await waitFor(() => expect(sent('acceptance.byUseAccept')).toEqual([{ projectId: PROJECT, epic: 'shop', items: [pick(1)] }]), { timeout: ms(10_000) })
    // Ticked again, everything is back.
    fireEvent.click(boxes()[0]!)
    expect(accept().textContent).toBe('Accept 3 checks by use')
  })

  it('the line of the Epic can be unticked alone, and with nothing ticked the button is inactive', async () => {
    await view([card()])
    fireEvent.click(boxes()[2]!)
    expect(accept().textContent).toBe('Accept 2 checks by use')
    fireEvent.click(boxes()[0]!)
    fireEvent.click(boxes()[1]!)
    expect(accept().getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(accept())
    expect(sent('acceptance.byUseAccept')).toEqual([])
  })

  it('the checks that stay are named with the reason, and the Epic stays open', async () => {
    await view([card({ items: [pick(0)], epicLine: null, stay: [{ ...pick(1), reason: 'security' }, { ...pick(2), reason: 'machine' }] })])
    const stay = screen.getByTestId('by-use-stay')
    expect(within(stay).getAllByRole('listitem').map((each) => each.textContent)).toEqual([
      '01 · 2 The list keeps its place — is about security or accessSomething is wrong',
      '02 · 3 The owner accepted the Epic — needs another machine or another buildSomething is wrong',
    ])
    expect(screen.getByTestId('by-use-open').textContent).toBe('2 checks stay for you, so the Epic stays open')
    expect(accept().textContent).toBe('Accept 1 check by use')
  })

  it('shows three cards, and the others after "Show 2 more"', async () => {
    await view(['a', 'b', 'c', 'd', 'e'].map((epic) => card({ epic })))
    expect(screen.getAllByTestId('by-use-card').map((each) => each.dataset.epic)).toEqual(['a', 'b', 'c'])
    expect(screen.getByTestId('by-use-more').textContent).toBe('Show 2 more')
    fireEvent.click(screen.getByTestId('by-use-more'))
    expect(screen.getAllByTestId('by-use-card')).toHaveLength(5)
    expect(screen.queryByTestId('by-use-more')).toBeNull()
  })
})

describe('the buttons', () => {
  it('Accept sends every check with its text as main gave it, once, and says where they went', async () => {
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    await view([card()], { 'acceptance.byUseAccept': () => new Promise((resolve) => (answer = resolve)) })
    fireEvent.click(accept())
    expect(accept().getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(accept())
    await act(async () => answer({ ok: true, value: { sent: 3, total: 3, refused: null } }))
    expect(sent('acceptance.byUseAccept')).toEqual([{ projectId: PROJECT, epic: 'shop', items: [pick(0), pick(1), pick(2)] }])
    expect(await toast()).toEqual([{ kind: 'success', text: '3 checks of shop went to the Orchestrator as accepted by use' }])
  })

  it('a refusal and a send cut off half-way are said', async () => {
    let value: IpcResult<unknown> = { ok: false, error: 'shop is not offered any more: one of its checks has a Fail' }
    await view([card()], { 'acceptance.byUseAccept': () => value })
    await act(async () => void fireEvent.click(accept()))
    value = { ok: true, value: { sent: 1, total: 3, refused: 'The Session is closed' } }
    await act(async () => void fireEvent.click(accept()))
    expect(await toast()).toEqual([
      { kind: 'error', text: 'Nothing was accepted: shop is not offered any more: one of its checks has a Fail' },
      { kind: 'error', text: '1 of 3 checks of shop went to the Orchestrator, the rest did not: The Session is closed' },
    ])
  })

  it('while Autopilot runs Accept is inactive with the reason', async () => {
    const { OWNER_CHECK_AUTOPILOT_HINT } = await import('../../src/shared/actions/render-template')
    await view([card()], { 'autopilot.state': () => ({ ok: true, value: { projectId: PROJECT, revision: 1, status: 'running' } }) })
    await waitFor(() => expect(accept().getAttribute('aria-disabled')).toBe('true'), { timeout: ms(10_000) })
    expect(accept().title).toBe(OWNER_CHECK_AUTOPILOT_HINT)
    fireEvent.click(accept())
    expect(sent('acceptance.byUseAccept')).toEqual([])
  })

  it.each(['acceptance.byUseAccept', 'acceptance.byUseNotYet'])('while main answers %s neither button sends again', async (channel) => {
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    await view([card()], { [channel]: () => new Promise((resolve) => (answer = resolve)) })
    const notYet = screen.getByTestId('by-use-not-yet')
    const pressed = channel === 'acceptance.byUseAccept' ? accept() : notYet
    fireEvent.click(pressed)
    for (const button of [accept(), notYet]) {
      expect(button.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(button)
    }
    expect(calls.filter((call) => call.channel.includes('byUse')).map((call) => call.channel)).toEqual([channel])
    await act(async () => answer({ ok: false, error: 'no' }))
    for (const button of [accept(), notYet]) expect(button.getAttribute('aria-disabled')).toBe('false')
    expect(await toast()).toHaveLength(1)
  })

  it('Not yet asks main, and the card goes when main says so', async () => {
    await view([card()])
    await act(async () => void fireEvent.click(screen.getByTestId('by-use-not-yet')))
    expect(sent('acceptance.byUseNotYet')).toEqual([{ projectId: PROJECT, epic: 'shop' }])
    act(() => emit('acceptance.changed', queue(undefined)))
    expect(screen.queryByTestId('by-use')).toBeNull()
  })

  /** The card in focus; null when the focus is elsewhere. */
  const focused = (): string | null => (document.activeElement as HTMLElement | null)?.dataset.epic ?? null
  const three = ['a', 'b', 'c'].map((epic) => card({ epic }))
  const press = async (testId: string, at: number): Promise<void> => {
    const button = screen.getAllByTestId(testId)[at]!
    button.focus()
    await act(async () => void fireEvent.click(button))
  }

  it.each(['by-use-accept', 'by-use-not-yet'])('after %s the focus goes to the card in its place, to the last one, and to the list when none is left', async (button) => {
    await view(three)
    await press(button, 0)
    act(() => emit('acceptance.changed', queue(three.slice(1))))
    expect(focused()).toBe('b')
    await press(button, 1)
    act(() => emit('acceptance.changed', queue([three[1]!])))
    expect(focused()).toBe('b')
    await press(button, 0)
    act(() => emit('acceptance.changed', queue(undefined)))
    expect(document.activeElement).toBe(screen.getAllByTestId('acceptance-row')[0])
  })

  it('the focus the owner has moved on stays, and with an empty list it goes to the heading', async () => {
    await view(three)
    await press('by-use-not-yet', 0)
    screen.getByTestId('acceptance-words').focus()
    act(() => emit('acceptance.changed', queue(three.slice(1))))
    expect(document.activeElement).toBe(screen.getByTestId('acceptance-words'))
    await press('by-use-not-yet', 0)
    act(() => emit('acceptance.changed', queue(undefined, [])))
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  })

  it.each([
    ['by-use-accept', 'acceptance.byUseAccept'],
    ['by-use-not-yet', 'acceptance.byUseNotYet'],
  ])('a card that leaves by itself after main refused %s moves no focus', async (button, channel) => {
    await view(three, { [channel]: () => ({ ok: false, error: 'no' }) })
    await press(button, 0)
    ;(document.activeElement as HTMLElement).blur()
    act(() => emit('acceptance.changed', queue(three.slice(1))))
    expect(document.activeElement).toBe(document.body)
  })

  it('"Something is wrong" opens the check below with the focus in its comment, and sends nothing', async () => {
    await view([card()])
    fireEvent.click(screen.getByRole('button', { name: 'Something is wrong with 01 · 2' }))
    expect(screen.getByTestId('acceptance-pane').dataset.key).toBe(`${PROJECT}\nshop\n1\n2`)
    expect(document.activeElement).toBe(screen.getByTestId('acceptance-words'))
    expect(calls.filter(({ channel }) => /byUse|ownerCheck/u.test(channel))).toEqual([])
  })

  it('the arrows on a card move no row below it', async () => {
    await view([card()])
    const selected = screen.getByTestId('acceptance-pane').dataset.key
    fireEvent.keyDown(accept(), { key: 'ArrowDown' })
    expect(screen.getByTestId('acceptance-pane').dataset.key).toBe(selected)
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(screen.getByTestId('acceptance-pane').dataset.key).not.toBe(selected)
  })
})

describe('the place the view opens at', () => {
  /** jsdom has no layout: a row that is scrolled to moves the view as far as the cards are high. */
  const scrolled = (): number => screen.getByTestId('acceptance-view').scrollTop
  beforeEach(() => {
    Element.prototype.scrollIntoView = function (this: Element) {
      this.closest('[data-testid="acceptance-view"]')!.scrollTop = 600
    }
  })
  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })

  it('is the cards, and a row the view is opened on (a notification) is scrolled to', async () => {
    await view([card()])
    expect(scrolled()).toBe(0)
    const { openAcceptance } = await import('../../src/renderer/acceptance/open')
    // Also the row selected already.
    act(() => void openAcceptance({ projectId: PROJECT, epic: 'shop', num: 1, item: 1 }))
    expect(scrolled()).toBe(600)
  })

  it('stays while the queue selects another row, and moves when the owner does', async () => {
    await view([card()])
    act(() => emit('acceptance.changed', queue([card()], ROWS.slice(1))))
    expect(screen.getByTestId('acceptance-pane').dataset.key).toBe(`${PROJECT}\nshop\n1\n2`)
    expect(scrolled()).toBe(0)
    fireEvent.click(screen.getAllByTestId('acceptance-row')[1]!)
    expect(scrolled()).toBe(600)
  })

  it.each(['acceptance-pass', 'acceptance-fail'])('follows the row that comes after a decision (%s)', async (button) => {
    await view([card()], { 'actions.ownerCheck': () => ({ ok: true, value: { delivery: 'queued' } }) })
    fireEvent.change(screen.getByTestId('acceptance-words'), { target: { value: 'seen' } })
    expect(scrolled()).toBe(0)
    await act(async () => void fireEvent.click(screen.getByTestId(button)))
    await waitFor(() => expect(screen.getByTestId('acceptance-pane').dataset.key).toBe(`${PROJECT}\nshop\n1\n2`), { timeout: ms(10_000) })
    expect(scrolled()).toBe(600)
  })

  it('without a card every change of the row scrolls to it, as before', async () => {
    await view(undefined)
    screen.getByTestId('acceptance-view').scrollTop = 0
    act(() => emit('acceptance.changed', queue(undefined, ROWS.slice(1))))
    expect(scrolled()).toBe(600)
  })
})
