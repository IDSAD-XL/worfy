// The Pinned Card of the Project panel (worfy-results ticket 09; ADR-0120, points 6 and 7; the spec's adviser decisions
// «Pinned Card» and «Linked machine»; Q26; stories 19 and 20). Pin in a Card's details makes the Card a tab of the panel,
// live — the same iframe, the same bridge and the same rights as on the Canvas — a second Pin replaces the first, Unpin
// takes the tab away. «+» of the panel opens the Schedules view or lists the Project's Cards to pin one. A window of a
// Linked machine pins nothing and says why. A pinned Card is there again when the window opens: the panel reads it from
// main.
//
// Seam 3 — the panel against a fake bridge (pinnedCard.*, cards.get, results.get, cardApi.*), the window's Card API
// bridge real. main's side — the record in the Project's data folder, a restart, the refusal over the Link — is
// test/contract/pinned-card-ipc.test.ts.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardInfo } from '../../src/shared/ipc/cards'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { PIN_ON_OWN_MACHINE } from '../../src/shared/ipc/pinned-card'
import type { Result } from '../../src/shared/results/result'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import { axeViolations } from './jsdom-axe'

vi.mock('../../src/renderer/settings/useAppSettings', () => ({
  useAppSettings: (select?: (settings: ReturnType<typeof defaultAppSettings>) => unknown) => (select ? select(defaultAppSettings()) : defaultAppSettings()),
  setAppSettings: () => Promise.resolve(undefined),
}))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: 'alpha-0000000a', path: '/repo' }], activeId: 'alpha-0000000a' }),
  activeProject: () => ({ id: 'alpha-0000000a', path: '/repo' }),
  readOnlyNow: () => null,
}))

const { ProjectPanel } = await import('../../src/renderer/project-panel/ProjectPanel')
const { Results } = await import('../../src/renderer/project-panel/Results')
const { useResultLists } = await import('../../src/renderer/project-panel/results-store')
const { useAskLists } = await import('../../src/renderer/project-panel/asks-store')
const { usePinnedCards } = await import('../../src/renderer/project-panel/pinned-card')
const { shownTabs } = await import('../../src/renderer/project-panel/tab')
const { useNavigation } = await import('../../src/renderer/session/navigation')
const { default: CardBridgeOverlay } = await import('../../src/renderer/canvas/overlays/CardBridge')

// ── fixtures ────────────────────────────────────────────────────────────────────────────────

const PROJECT = 'alpha-0000000a'
const LABEL = '0a1b2c3d'
const NOW = Date.now()
const originOf = (cardId: string): string => `worfy-card://${cardId}.${LABEL}`

function card(cardId: string, hoursAgo: number): Result {
  return {
    id: `card:${cardId}`,
    kind: 'card',
    title: `Board ${cardId}`,
    at: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
    origin: { session: null, epic: 'worfy-memory', ticket: 2, pr: null, topic: null },
    image: { status: 'none', reason: 'not-taken' },
    open: { kind: 'card', cardId },
  }
}

const info = (cardId: string): CardInfo => ({ projectId: PROJECT, cardId, url: `${originOf(cardId)}/index.html`, exists: true, title: `Board ${cardId}`, revision: 1 })

// ── a fake bridge ───────────────────────────────────────────────────────────────────────────

let asked: { channel: string; input: unknown }[] = []
let answers: Record<string, (input: unknown) => unknown> = {}
/** The Card main keeps pinned, as pinned-card.json would. */
let pinnedOnMain: string | null = null

beforeEach(() => {
  asked = []
  pinnedOnMain = null
  answers = {
    'results.get': () => ({ projectId: PROJECT, results: [card('c1', 1), card('c2', 2)] }),
    'results.close': () => ({ closed: true }),
    'asks.get': () => ({ projectId: PROJECT, revision: 1, asks: [] }),
    'cards.get': (input) => info((input as { cardId: string }).cardId),
    'cardApi.dataGet': () => ({ value: { n: 1 } }),
    'pinnedCard.get': () => ({ projectId: PROJECT, cardId: pinnedOnMain }),
    'pinnedCard.set': (input) => {
      pinnedOnMain = (input as { cardId: string | null }).cardId
      return { projectId: PROJECT, cardId: pinnedOnMain }
    },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (outer: string, outerInput: unknown) => {
      // A window of a Linked machine sends a `project` channel through `linked.invoke`; the answer comes wrapped once more.
      const linked = outer === 'linked.invoke'
      const { channel, input } = linked ? (outerInput as { channel: string; input: unknown }) : { channel: outer, input: outerInput }
      asked.push({ channel, input })
      const answer = answers[channel]
      const result = answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` }
      return Promise.resolve(linked ? { ok: true, value: result } : result)
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  useResultLists.setState({ byProject: {} })
  useAskLists.setState({ byProject: {} })
  usePinnedCards.setState({ byProject: {} })
  shownTabs.setState({ byProject: {} })
  useNavigation.setState({ view: 'session', opened: {}, offCanvas: {} })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** Lets the answers of the fake bridge and Base UI's effects land. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

async function mount({ bridge = false }: { bridge?: boolean } = {}) {
  render(
    <>
      <ProjectPanel blocks={[]} projectId={PROJECT} nodeId="orch" sessionId={null} workSections={[{ id: 'results', Component: Results }]} />
      {bridge ? <CardBridgeOverlay /> : null}
    </>,
  )
  await settle()
}

const tabNames = () => screen.getAllByRole('tab').map((each) => each.textContent)
const selectedTab = () => screen.getAllByRole('tab').find((each) => each.getAttribute('aria-selected') === 'true')?.textContent
const pinnedFrame = () => screen.queryByTestId('pinned-card-frame') as HTMLIFrameElement | null

/** Opens the details of Card `cardId` from its tile of Results. */
async function openDetails(cardId: string) {
  const tile = document.querySelector<HTMLElement>(`[data-result="card:${cardId}"]`)
  if (tile === null) throw new Error(`no tile of ${cardId}`)
  fireEvent.click(tile)
  await settle()
  return screen.getByTestId('project-panel-detail')
}

async function openPlus() {
  const plus = screen.getByRole('button', { name: 'Add to the Project panel' })
  plus.focus()
  fireEvent.keyDown(plus, { key: 'ArrowDown' })
  await settle()
  return screen.getByRole('menu', { name: 'Add to the Project panel' })
}

const layoutCalls = () => asked.filter(({ channel }) => channel.startsWith('layout.'))

// ── Seam 3: the panel ───────────────────────────────────────────────────────────────────────

describe('Pin in a Card’s details', () => {
  it('Pin adds the tab Pinned Card with the live Card; a second Pin replaces the first; Unpin takes the tab away', async () => {
    await mount()
    expect(tabNames()).toEqual(['Work', 'Context', 'Session'])

    const details = await openDetails('c1')
    fireEvent.click(within(details).getByRole('button', { name: 'Pin' }))
    await settle()
    expect(asked.filter(({ channel }) => channel === 'pinnedCard.set').map(({ input }) => input)).toEqual([{ projectId: PROJECT, cardId: 'c1' }])
    expect(tabNames()).toEqual(['Work', 'Context', 'Session', 'Pinned Card'])
    expect(selectedTab()).toBe('Pinned Card')
    // The same frame as on the Canvas: the Card's own address, the same sandbox, held by an element marked with its id.
    expect(pinnedFrame()?.getAttribute('src')).toBe(`${originOf('c1')}/index.html`)
    expect(pinnedFrame()?.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin')
    expect(pinnedFrame()?.closest('[data-card-id]')?.getAttribute('data-card-id')).toBe('c1')

    // A second Pin, of another Card: one tab, now with that Card.
    fireEvent.click(screen.getByRole('tab', { name: 'Work' }))
    await settle()
    fireEvent.click(within(await openDetails('c2')).getByRole('button', { name: 'Pin' }))
    await settle()
    expect(tabNames()).toEqual(['Work', 'Context', 'Session', 'Pinned Card'])
    expect(pinnedFrame()?.getAttribute('src')).toBe(`${originOf('c2')}/index.html`)

    // Unpin: the tab goes, the panel shows Work.
    fireEvent.click(screen.getByRole('button', { name: 'Unpin' }))
    await settle()
    expect(asked.filter(({ channel }) => channel === 'pinnedCard.set').map(({ input }) => (input as { cardId: unknown }).cardId)).toEqual(['c1', 'c2', null])
    expect(tabNames()).toEqual(['Work', 'Context', 'Session'])
    expect(selectedTab()).toBe('Work')
    expect(pinnedFrame()).toBeNull()
  })

  it('a pinned Card is there when the window opens again: the panel reads it from main', async () => {
    pinnedOnMain = 'c2'
    await mount()
    expect(tabNames()).toEqual(['Work', 'Context', 'Session', 'Pinned Card'])
    fireEvent.click(screen.getByRole('tab', { name: 'Pinned Card' }))
    await settle()
    expect(pinnedFrame()?.getAttribute('src')).toBe(`${originOf('c2')}/index.html`)
  })

  it('the Card in the tab is answered by the same bridge as on the Canvas, and no Node of the Canvas changes', async () => {
    await mount({ bridge: true })
    fireEvent.click(within(await openDetails('c1')).getByRole('button', { name: 'Pin' }))
    await settle()
    const frame = pinnedFrame()
    if (frame === null) throw new Error('no pinned frame')
    const posted: { message: unknown; targetOrigin: string }[] = []
    const fake = { postMessage: (message: unknown, targetOrigin: string) => posted.push({ message, targetOrigin }) }
    Object.defineProperty(frame, 'contentWindow', { value: fake })

    const event = new MessageEvent('message', { data: { type: 'worfy.request', requestId: 'r1', op: 'data.get' }, origin: originOf('c1') })
    Object.defineProperty(event, 'source', { value: fake })
    await act(async () => {
      window.dispatchEvent(event)
    })
    await settle()
    expect(asked.filter(({ channel }) => channel === 'cardApi.dataGet').map(({ input }) => input)).toEqual([{ projectId: PROJECT, cardId: 'c1' }])
    expect(posted).toEqual([{ message: { type: 'worfy.response', requestId: 'r1', ok: true, data: { n: 1 } }, targetOrigin: originOf('c1') }])

    // A message from that frame with another origin is not taken: the frame's rights are a Node's.
    const stray = new MessageEvent('message', { data: { type: 'worfy.request', requestId: 'r2', op: 'data.get' }, origin: originOf('c2') })
    Object.defineProperty(stray, 'source', { value: fake })
    await act(async () => {
      window.dispatchEvent(stray)
    })
    await settle()
    expect(posted).toHaveLength(1)

    // Pinning touched no Layout: the Card's Nodes on the Canvas are as they were.
    expect(layoutCalls()).toEqual([])
  })
})

describe('«+» of the panel', () => {
  it('Scheduled tasks opens the Schedules view', async () => {
    await mount()
    const menu = await openPlus()
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Scheduled tasks', 'Pin a Card'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Scheduled tasks' }))
    await settle()
    expect(useNavigation.getState().view).toBe('schedules')
  })

  it('Pin a Card lists the Project’s Cards; the one chosen becomes the tab Pinned Card', async () => {
    await mount()
    fireEvent.click(within(await openPlus()).getByRole('menuitem', { name: 'Pin a Card' }))
    await settle()
    const chooser = screen.getByTestId('pin-chooser')
    expect(within(chooser).getAllByRole('button').map((each) => each.textContent)).toEqual(['← Back', 'Board c1', 'Board c2'])
    fireEvent.click(within(chooser).getByRole('button', { name: 'Board c2' }))
    await settle()
    expect(screen.queryByTestId('pin-chooser')).toBeNull()
    expect(selectedTab()).toBe('Pinned Card')
    expect(pinnedFrame()?.getAttribute('src')).toBe(`${originOf('c2')}/index.html`)
    expect(layoutCalls()).toEqual([])
  })

  it('Back leaves the list without pinning', async () => {
    await mount()
    fireEvent.click(within(await openPlus()).getByRole('menuitem', { name: 'Pin a Card' }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Back without pinning' }))
    await settle()
    expect(screen.queryByTestId('pin-chooser')).toBeNull()
    expect(asked.filter(({ channel }) => channel === 'pinnedCard.set')).toEqual([])
    expect(tabNames()).toEqual(['Work', 'Context', 'Session'])
  })

  it('the keys work on it (worfy-polish 222): the arrows, Home and End move, Enter chooses, Esc closes and gives the focus back to «+»', async () => {
    await mount()
    const plus = screen.getByRole('button', { name: 'Add to the Project panel' })
    const menu = await openPlus()
    expect(await axeViolations(menu)).toEqual([])
    const focused = () => document.activeElement?.textContent
    expect(focused()).toBe('Scheduled tasks')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(focused()).toBe('Pin a Card')
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(focused()).toBe('Scheduled tasks')
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(focused()).toBe('Pin a Card')
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('menu', { name: 'Add to the Project panel' })).toBeNull()
    expect(document.activeElement).toBe(plus)

    await openPlus()
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
    await settle()
    expect(screen.queryByRole('menu', { name: 'Add to the Project panel' })).toBeNull()
    expect(useNavigation.getState().view).toBe('schedules')
  })
})

describe('a window of a Linked machine', () => {
  it('pins nothing: Pin and «+» → Pin a Card are inactive, the reason is shown, and nothing is sent', async () => {
    window.history.replaceState(null, '', '/?machine=machine-b')
    await mount()
    const details = await openDetails('c1')
    const pin = within(details).getByRole('button', { name: 'Pin' }) as HTMLButtonElement
    expect(pin.disabled).toBe(true)
    expect(within(details).getByTestId('pin-refused').textContent).toBe(PIN_ON_OWN_MACHINE)
    fireEvent.click(pin)
    await settle()

    const item = within(await openPlus()).getByRole('menuitem', { name: /Pin a Card/ })
    expect(item.getAttribute('aria-disabled')).toBe('true')
    const reason = within(item).getByTestId('pin-a-card-refused')
    expect(reason.textContent).toBe(PIN_ON_OWN_MACHINE)
    // The kit's note under the name of an inactive item (theme/kit/menu.css), not a look of the panel's own; the item
    // itself brings no class, so it takes the kit's row; axe finds nothing in the menu with it.
    expect(reason.className).toBe('w-kit-menu__note')
    expect(item.hasAttribute('class')).toBe(false)
    expect(await axeViolations(screen.getByRole('menu', { name: 'Add to the Project panel' }))).toEqual([])
    fireEvent.click(item)
    await settle()
    expect(screen.queryByTestId('pin-chooser')).toBeNull()
    expect(asked.filter(({ channel }) => channel === 'pinnedCard.set')).toEqual([])
    expect(tabNames()).toEqual(['Work', 'Context', 'Session'])
  })
})
