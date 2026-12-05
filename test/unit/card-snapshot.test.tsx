// The picture of a Card on its tile (worfy-results ticket 07; ADR-0121): src/renderer/project-panel/ResultPicture.tsx
// and CardSnapshot.tsx against a fake bridge. The tile shows the Card's picture of worfy's theme; while there is none
// it is drawn, and — only while it is on screen and the window is shown, one tile at a time — it draws the page main
// takes the picture from: inert, out of the Tab order, letting no pointer through. Two failures (`gaveUp`) leave it drawn.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { cardPictureUrl } from '../../src/shared/images'
import type { Result } from '../../src/shared/results/result'
import { BUSY_RETRY_MS } from '../../src/renderer/project-panel/CardSnapshot'
import { resetSnapshotQueue } from '../../src/renderer/project-panel/card-snapshots'
import { ResultPicture } from '../../src/renderer/project-panel/ResultPicture'

const PROJECT = 'alpha-0000000a'
const STAMP = '0123456789abcdef'
const SRC = (cardId: string) => `worfy-card://${cardId}.0000000a/index.html`

function card(cardId: string, image: Partial<Extract<Result['image'], { status: 'picture' }>> = {}): Result {
  return {
    id: `card:${cardId}`,
    kind: 'card',
    title: `Board ${cardId}`,
    at: '2026-12-05T10:00:00.000Z',
    origin: { session: null, epic: null, ticket: null, pr: null, topic: null },
    image: { status: 'picture', stamp: STAMP, light: null, dark: null, gaveUp: false, ...image },
    open: { kind: 'card', cardId },
  }
}

let asked: { channel: string; input: Record<string, unknown> }[]
let starts: ((input: Record<string, unknown>) => unknown)[]
let waits: Map<string, (taken: boolean) => void>

beforeEach(() => {
  asked = []
  starts = []
  waits = new Map()
  resetSnapshotQueue()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: Record<string, unknown>) => {
      asked.push({ channel, input })
      if (channel === 'results.picture.start') {
        const answer = starts.shift()?.(input) ?? { status: 'page', token: `t-${String(input.cardId)}`, partition: 'worfy-card-snapshot', src: SRC(String(input.cardId)), width: 300, height: 220 }
        return Promise.resolve({ ok: true, value: answer })
      }
      if (channel === 'results.picture.wait') return new Promise((resolve) => waits.set(String(input.token), (taken) => resolve({ ok: true, value: { taken } })))
      return Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 10; round += 1) await Promise.resolve()
  })
}

const startsAsked = () => asked.filter((call) => call.channel === 'results.picture.start')
const pages = () => document.querySelectorAll('webview')

/** worfy's theme as the window's media query says it. */
function theme(dark: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark'), addEventListener: () => undefined, removeEventListener: () => undefined }))
}

describe('the tile of a Card shows its picture of worfy’s theme', () => {
  it('the light picture in a light worfy, the dark one in a dark worfy; no page is drawn', async () => {
    const result = card('c1', { light: `c1.${STAMP}.light.png`, dark: `c1.${STAMP}.dark.png` })
    const { unmount } = render(<ResultPicture projectId={PROJECT} result={result} />)
    expect(document.querySelector('img')!.getAttribute('src')).toBe(cardPictureUrl(PROJECT, `c1.${STAMP}.light.png`))
    unmount()
    theme(true)
    render(<ResultPicture projectId={PROJECT} result={result} />)
    expect(document.querySelector('img')!.getAttribute('src')).toBe(cardPictureUrl(PROJECT, `c1.${STAMP}.dark.png`))
    await settle()
    expect(startsAsked()).toEqual([])
  })

  it('a picture of the other theme only: drawn, and the picture of this theme is asked for', async () => {
    theme(true)
    render(<ResultPicture projectId={PROJECT} result={card('c1', { light: `c1.${STAMP}.light.png` })} />)
    expect(screen.getByTestId('result-drawn')).toBeTruthy()
    await settle()
    expect(startsAsked().map((call) => call.input)).toEqual([{ projectId: PROJECT, cardId: 'c1', stamp: STAMP, theme: 'dark' }])
  })
})

describe('while there is none: the drawn tile, and the page the picture is taken from', () => {
  it('draws the page main answers, out of reach: the holder inert and hidden, the page out of Tab order, no pointer', async () => {
    render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    expect(screen.getByTestId('result-drawn')).toBeTruthy()
    await settle()
    const page = pages()[0]!
    expect(page.getAttribute('partition')).toBe('worfy-card-snapshot')
    expect(page.getAttribute('src')).toBe(SRC('c1'))
    expect(page.getAttribute('tabindex')).toBe('-1')
    expect((page as HTMLElement).style.pointerEvents).toBe('none')
    const holder = screen.getByTestId('card-snapshot')
    expect(holder.hasAttribute('inert')).toBe(true)
    expect(holder.getAttribute('aria-hidden')).toBe('true')
    expect(holder.contains(page)).toBe(true)
  })

  it('the page goes once main has answered whether it took the picture', async () => {
    render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    await settle()
    expect(pages()).toHaveLength(1)
    await act(async () => waits.get('t-c1')!(true))
    await settle()
    expect(pages()).toHaveLength(0)
  })

  it('one page at a time: the second tile waits for the first picture', async () => {
    render(
      <>
        <ResultPicture projectId={PROJECT} result={card('c1')} />
        <ResultPicture projectId={PROJECT} result={card('c2')} />
      </>,
    )
    await settle()
    expect(startsAsked().map((call) => call.input.cardId)).toEqual(['c1'])
    expect(pages()).toHaveLength(1)
    await act(async () => waits.get('t-c1')!(true))
    await settle()
    expect(startsAsked().map((call) => call.input.cardId)).toEqual(['c1', 'c2'])
    expect([...pages()].map((page) => page.getAttribute('src'))).toEqual([SRC('c2')])
  })

  it('main busy with another window’s picture: asked again a second later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    starts.push(() => ({ status: 'busy' }))
    render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    await settle()
    expect(startsAsked()).toHaveLength(1)
    expect(pages()).toHaveLength(0)
    await act(async () => vi.advanceTimersByTime(BUSY_RETRY_MS))
    await settle()
    expect(startsAsked()).toHaveLength(2)
    expect(pages()).toHaveLength(1)
  })

  it('main says there is nothing to take: not asked again', async () => {
    starts.push(() => ({ status: 'skip' }))
    const { unmount } = render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    await settle()
    unmount()
    render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    await settle()
    expect(startsAsked()).toHaveLength(1)
    expect(pages()).toHaveLength(0)
  })

  it('two failures: the tile stays drawn and asks for nothing', async () => {
    render(<ResultPicture projectId={PROJECT} result={card('c1', { gaveUp: true })} />)
    await settle()
    expect(screen.getByTestId('result-drawn')).toBeTruthy()
    expect(startsAsked()).toEqual([])
    expect(screen.queryByTestId('card-snapshot')).toBeNull()
  })
})

describe('only while the tile is on screen and the window is shown', () => {
  it('a tile off the screen asks for nothing', async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly report: (entries: { isIntersecting: boolean }[]) => void) {}
        observe(): void {
          this.report([{ isIntersecting: false }])
        }
        disconnect(): void {}
      },
    )
    render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    await settle()
    expect(startsAsked()).toEqual([])
  })

  it('a hidden window asks for nothing', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    await settle()
    expect(startsAsked()).toEqual([])
    visibility.mockRestore()
  })

  it('a Linked machine’s window gets a placeholder and asks for nothing', async () => {
    render(<ResultPicture projectId={PROJECT} result={{ ...card('c1'), image: { status: 'none', reason: 'other-machine' } }} />)
    await settle()
    expect(screen.getByTestId('result-elsewhere')).toBeTruthy()
    expect(startsAsked()).toEqual([])
  })
})
