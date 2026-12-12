// The picture of a Card on its tile (worfy-results ticket 07; ADR-0121): src/renderer/project-panel/ResultPicture.tsx
// and CardSnapshot.tsx against a fake bridge. The tile shows the Card's picture of worfy's theme; while there is none
// it is drawn, and — only while it is on screen and the window is shown, one tile at a time — it draws the page main
// takes the picture from: inert, out of the Tab order, letting no pointer through. Two failures (`gaveUp`) leave it drawn.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { cardPictureUrl, resultFileUrl } from '../../src/shared/images'
import type { Result } from '../../src/shared/results/result'
import { BUSY_RETRY_MS } from '../../src/renderer/project-panel/CardSnapshot'
import { resetSnapshotQueue } from '../../src/renderer/project-panel/card-snapshots'
import { ResultPicture } from '../../src/renderer/project-panel/ResultPicture'
import { pictureKey } from '../../src/renderer/project-panel/results-tiles'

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

describe('a change of the Card’s data alone', () => {
  /** The tile as Results draws it: keyed by pictureKey. */
  const Tile = ({ result }: { result: Result }) => <ResultPicture key={pictureKey(result)} projectId={PROJECT} result={result} />
  const DATA2 = `${STAMP.slice(0, 8)}fedcba98`
  const DATA3 = `${STAMP.slice(0, 8)}00112233`

  it('while the page is drawn keeps it: the picture under way is not ended, and no second page is asked for', async () => {
    const { rerender } = render(<Tile result={card('c1')} />)
    await settle()
    const page = pages()[0]
    expect(page).toBeTruthy()
    rerender(<Tile result={card('c1', { stamp: DATA2 })} />)
    await settle()
    rerender(<Tile result={card('c1', { stamp: DATA3 })} />)
    await settle()
    expect(pages()).toHaveLength(1)
    expect(pages()[0]).toBe(page)
    expect(startsAsked()).toHaveLength(1)
  })

  it('after the picture: the kept one stays shown, the new version is asked for, and asked again when main says `later`', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { rerender } = render(<Tile result={card('c1')} />)
    await settle()
    rerender(<Tile result={card('c1', { stamp: DATA2 })} />)
    await settle()
    starts.push(() => ({ status: 'later', afterMs: 5000 }))
    await act(async () => waits.get('t-c1')!(true))
    await settle()
    rerender(<Tile result={card('c1', { stamp: DATA2, light: `c1.${STAMP}.light.png` })} />)
    await settle()
    expect(document.querySelector('img')!.getAttribute('src')).toBe(cardPictureUrl(PROJECT, `c1.${STAMP}.light.png`))
    expect(startsAsked().map((call) => call.input.stamp)).toEqual([STAMP, DATA2])
    expect(pages()).toHaveLength(0)
    await act(async () => vi.advanceTimersByTime(4999))
    await settle()
    expect(startsAsked()).toHaveLength(2)
    await act(async () => vi.advanceTimersByTime(1))
    await settle()
    expect(startsAsked().map((call) => call.input.stamp)).toEqual([STAMP, DATA2, DATA2])
    expect(pages()).toHaveLength(1)
  })
})

describe('only while the tile is on screen and the window is shown', () => {
  it('a `skip` — the window was not shown yet — is forgotten when the window is shown again', async () => {
    starts.push(() => ({ status: 'skip' }))
    render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    await settle()
    expect(startsAsked()).toHaveLength(1)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    visibility.mockReturnValue('visible')
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    expect(startsAsked()).toHaveLength(2)
    expect(pages()).toHaveLength(1)
    visibility.mockRestore()
  })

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

  it('a Linked machine whose worfy sends no pictures (older than ticket 13): a placeholder, and nothing asked', async () => {
    render(<ResultPicture projectId={PROJECT} result={{ ...card('c1'), image: { status: 'none', reason: 'other-machine' } }} />)
    await settle()
    expect(screen.getByTestId('result-elsewhere')).toBeTruthy()
    expect(startsAsked()).toEqual([])
  })
})

// worfy-results ticket 13: a Linked machine's window shows the pictures of that Machine, and takes none.
describe('the tiles in a Linked machine’s window', () => {
  const MACHINE = '7a2d3b4c-5e6f-4a71-8b8c-0d1e2f3a4b5c'
  const LABEL = '7a2d3b4c5e6f4a718b8c0d1e2f3a4b5c'
  const COMMIT = 'c'.repeat(40)

  beforeEach(() => window.history.replaceState(null, '', `/?machine=${MACHINE}`))
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('a Card’s picture of worfy’s theme comes from that Machine, by the Result; no page is drawn and nothing is asked to take one', async () => {
    theme(true)
    render(<ResultPicture projectId={PROJECT} result={card('c1', { light: `c1.${STAMP}.light.png`, dark: `c1.${STAMP}.dark.png` })} />)
    await settle()
    expect(document.querySelector('img')!.getAttribute('src')).toBe(resultFileUrl(PROJECT, 'card:c1', 'dark', LABEL, `c1.${STAMP}.dark.png`))
    expect(pages()).toHaveLength(0)
    expect(startsAsked()).toEqual([])
  })

  it('a Card whose picture is not taken there yet stays drawn, and asks this Machine for none', async () => {
    render(<ResultPicture projectId={PROJECT} result={card('c1')} />)
    await settle()
    expect(screen.getByTestId('result-drawn')).toBeTruthy()
    expect(pages()).toHaveLength(0)
    expect(startsAsked()).toEqual([])
  })

  it('a picture that does not come — the worfy there does not know results.file — leaves the placeholder, no error', async () => {
    render(<ResultPicture projectId={PROJECT} result={card('c1', { light: `c1.${STAMP}.light.png` })} />)
    act(() => {
      document.querySelector('img')!.dispatchEvent(new Event('error'))
    })
    expect(screen.getByTestId('result-elsewhere').textContent).toBe('Preview on the other Machine')
  })

  it('a screenshot comes whole by its Result, the dark shot of its screen for a dark worfy; a clip too', () => {
    const shot: Result = {
      ...card('x'),
      id: 'screenshot:e/evidence/03-a-light.png',
      kind: 'screenshot',
      image: { status: 'evidence', path: 'e/evidence/03-a-light.png', darkPath: 'e/evidence/03-a-dark.png', commit: COMMIT },
      open: { kind: 'evidence', path: 'e/evidence/03-a-light.png' },
    }
    render(<ResultPicture projectId={PROJECT} result={shot} />)
    expect(document.querySelector('img')!.getAttribute('src')).toBe(resultFileUrl(PROJECT, shot.id, 'light', LABEL, COMMIT))
    expect(document.querySelector('source')!.getAttribute('srcset')).toBe(resultFileUrl(PROJECT, shot.id, 'dark', LABEL, COMMIT))
    cleanup()
    const clip: Result = { ...shot, id: 'clip:e/evidence/03-run.webm', kind: 'clip', image: { status: 'evidence', path: 'e/evidence/03-run.webm', darkPath: null, commit: COMMIT } }
    render(<ResultPicture projectId={PROJECT} result={clip} />)
    expect(document.querySelector('video')!.getAttribute('src')).toBe(resultFileUrl(PROJECT, clip.id, 'light', LABEL, COMMIT))
  })

  it('a Linked machine whose id gives no label: the placeholder, never this Machine’s address', () => {
    window.history.replaceState(null, '', '/?machine=studio')
    render(<ResultPicture projectId={PROJECT} result={card('c1', { light: `c1.${STAMP}.light.png` })} />)
    expect(screen.getByTestId('result-elsewhere')).toBeTruthy()
    expect(document.querySelector('img')).toBeNull()
  })
})

describe('the tile of a prototype (ticket 08): the same way, by its topic and file', () => {
  function prototype(image: Partial<Extract<Result['image'], { status: 'picture' }>> = {}): Result {
    return {
      id: 'prototype:look/board v2.html',
      kind: 'prototype',
      title: 'Board',
      at: '2026-12-05T10:00:00.000Z',
      origin: { session: null, epic: null, ticket: null, pr: null, topic: 'look' },
      image: { status: 'picture', stamp: STAMP, light: null, dark: null, gaveUp: false, ...image },
      open: { kind: 'file', path: 'docs/product/look/board v2.html' },
    }
  }

  it('asks for the picture of its topic and file, and draws the page main answers, at its size, out of reach', async () => {
    const src = 'worfy-prototype://prototypes-0000000a/look/board%20v2.html'
    starts.push(() => ({ status: 'page', token: 't-p', partition: 'worfy-card-snapshot', src, width: 1280, height: 800 }))
    render(<ResultPicture projectId={PROJECT} result={prototype()} />)
    expect(screen.getByTestId('result-drawn').getAttribute('data-kind')).toBe('prototype')
    await settle()
    expect(startsAsked().map((call) => call.input)).toEqual([{ projectId: PROJECT, prototype: { topic: 'look', file: 'board v2.html' }, stamp: STAMP, theme: 'light' }])
    const page = pages()[0] as HTMLElement
    expect(page.getAttribute('src')).toBe(src)
    expect(page.style.width).toBe('1280px')
    expect(page.style.height).toBe('800px')
    expect(page.getAttribute('tabindex')).toBe('-1')
    expect(screen.getByTestId('card-snapshot').hasAttribute('inert')).toBe(true)
  })

  it('its picture of this version: shown, nothing asked; gave up: drawn, nothing asked', async () => {
    const name = `prototype_0123456789abcdef.${STAMP}.light.png`
    const { unmount } = render(<ResultPicture projectId={PROJECT} result={prototype({ light: name })} />)
    expect(document.querySelector('img')!.getAttribute('src')).toBe(cardPictureUrl(PROJECT, name))
    await settle()
    unmount()
    render(<ResultPicture projectId={PROJECT} result={prototype({ gaveUp: true })} />)
    await settle()
    expect(screen.getByTestId('result-drawn')).toBeTruthy()
    expect(startsAsked()).toEqual([])
  })
})
