// A file of a Result that did not come (worfy-polish ticket 495; src/renderer/project-panel/result-files.ts): a tile of a
// Linked machine and a screenshot or a clip over the window say why, and show once main has the file. main is asked a
// bounded number of times.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ImageStatus } from '../../src/shared/ipc/images'
import type { Result } from '../../src/shared/results/result'
import { ResultsList } from '../../src/renderer/project-panel/Results'

const MACHINE = '7a2d3b4c-5e6f-4a71-8b8c-0d1e2f3a4b5c'
const PROJECT = 'alpha-0000000a'
const NOW = Date.parse('2026-12-26T12:00:00Z')
const HALF_MINUTE = 30_000

const evidence = (kind: 'screenshot' | 'clip', path: string, darkPath: string | null = null): Result => ({
  id: `${kind}:${path}`,
  kind,
  title: 'The hub of Asks',
  at: new Date(NOW - 3_600_000).toISOString(),
  origin: { session: null, epic: 'm', ticket: 4, pr: null, topic: null },
  image: { status: 'evidence', path, darkPath, commit: 'a'.repeat(40) },
  open: { kind: 'evidence', path },
})
const SHOT = evidence('screenshot', 'm/evidence/a.png')
const CLIP = evidence('clip', 'm/evidence/v.webm')
const actions = { openCardOnCanvas: vi.fn(() => true), openPrototype: vi.fn(), openStoryFile: vi.fn(), openSavedStory: vi.fn() }

/** What main says of every file, and the addresses it was asked for. */
let status: ImageStatus
let asked: string[]

const show = (result: Result): void => {
  render(<ResultsList projectId={PROJECT} results={[result]} now={NOW} needYou={0} actions={actions} elsewhere={{ elsewhere: window.location.search !== '', show: vi.fn() }} openDetail={vi.fn()} />)
}
const wait = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))
const picture = () => screen.getByTestId('result-tile').querySelector('img, video')
const fail = async (element: Element): Promise<void> => {
  fireEvent.error(element)
  await wait(0)
}

beforeEach(() => {
  vi.useFakeTimers()
  window.history.replaceState(null, '', `/?machine=${MACHINE}`)
  status = 'unreachable'
  asked = []
  vi.stubGlobal('worfy', {
    invoke: (channel: string, input: { url: string }) => {
      if (channel !== 'images.status') return Promise.resolve({ ok: false, error: `no ${channel}` })
      asked.push(input.url)
      return Promise.resolve({ ok: true, value: status })
    },
    on: () => () => undefined,
  } as unknown as WorfyBridge)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

describe('a tile of a Linked machine whose file did not come', () => {
  it.each([
    ['unreachable', 'The other Machine is not reachable'],
    ['missing', 'File not found'],
    ['too-large', 'File over 8 MB'],
    ['ok', 'File cannot be shown'],
  ] as const)('main says %s: the tile says «%s»', async (answer, words) => {
    status = answer
    show(SHOT)
    const src = picture()!.getAttribute('src')
    fireEvent.error(picture()!)
    expect(screen.getByTestId('result-elsewhere').textContent).toBe('Preview on the other Machine')
    await wait(0)
    expect(screen.getByTestId('result-elsewhere').textContent).toBe(words)
    expect(asked).toEqual([src])
  })

  it('it is asked for again every 30 seconds, and the picture shows once the Machine answers; then nothing more is asked', async () => {
    show(SHOT)
    await fail(picture()!)
    await wait(HALF_MINUTE)
    status = 'missing'
    await wait(HALF_MINUTE)
    expect(screen.getByTestId('result-elsewhere').textContent).toBe('File not found')
    status = 'ok'
    await wait(HALF_MINUTE)
    expect(screen.queryByTestId('result-elsewhere')).toBeNull()
    expect(picture()).not.toBeNull()
    expect(asked).toHaveLength(4)
    await wait(10 * HALF_MINUTE)
    expect(asked).toHaveLength(4)
  })

  it('ten times in a row, and ten more once the window is in front again', async () => {
    show(CLIP)
    await fail(picture()!)
    // One act per ask: the window draws each answer.
    const quarterOfAnHour = async (): Promise<void> => {
      for (let times = 0; times < 30; times += 1) await wait(HALF_MINUTE)
    }
    await quarterOfAnHour()
    expect(asked).toHaveLength(11)
    fireEvent.focus(window)
    await quarterOfAnHour()
    expect(asked).toHaveLength(21)
  })

  it('a file over the limit is not asked for again', async () => {
    status = 'too-large'
    show(SHOT)
    await fail(picture()!)
    fireEvent.focus(window)
    await wait(3 * HALF_MINUTE)
    expect(asked).toHaveLength(1)
  })

  it('a file that comes and does not draw is loaded once more only, and once more after the window is in front again', async () => {
    status = 'ok'
    show(SHOT)
    await fail(picture()!)
    await wait(HALF_MINUTE)
    expect(picture()).not.toBeNull()
    await fail(picture()!)
    await wait(5 * HALF_MINUTE)
    expect(screen.getByTestId('result-elsewhere').textContent).toBe('File cannot be shown')
    expect(asked).toHaveLength(3)

    // Two short losses of the link look the same: the file is there, and draws the next time.
    fireEvent.focus(window)
    await wait(HALF_MINUTE)
    expect(screen.queryByTestId('result-elsewhere')).toBeNull()
    expect(asked).toHaveLength(4)
    await fail(picture()!)
    await wait(5 * HALF_MINUTE)
    expect(screen.getByTestId('result-elsewhere').textContent).toBe('File cannot be shown')
    expect(asked).toHaveLength(5)
  })

  it('the dark shot that did not load is the one asked about', async () => {
    show(evidence('screenshot', 'm/evidence/a.png', 'm/evidence/a-dark.png'))
    const dark = screen.getByTestId('result-picture').querySelector('source')!.getAttribute('srcset')!
    Object.defineProperty(picture()!, 'currentSrc', { value: dark })
    await fail(picture()!)
    expect(asked).toEqual([dark])
  })
})

describe('a tile of this Machine whose file did not load', () => {
  it('the drawn tile, as before: main is not asked', async () => {
    window.history.replaceState(null, '', '/')
    show(SHOT)
    await fail(picture()!)
    await wait(3 * HALF_MINUTE)
    expect(screen.getByTestId('result-drawn')).toBeTruthy()
    expect(asked).toEqual([])
  })
})

describe('over the window', () => {
  it.each([
    ['a screenshot', SHOT, 'image-overlay-image'],
    ['a clip', CLIP, 'clip-overlay-video'],
  ] as const)('%s that did not load says why in its place, shows once main has it, and closes', async (_name, result, testId) => {
    show(result)
    fireEvent.click(screen.getByTestId('result-tile'))
    const src = screen.getByTestId(testId).getAttribute('src')
    await fail(screen.getByTestId(testId))
    expect(screen.getByTestId('result-overlay-failed').textContent).toContain('The other Machine is not reachable')
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('The hub of Asks')
    status = 'ok'
    await wait(HALF_MINUTE)
    expect(screen.queryByTestId('result-overlay-failed')).toBeNull()
    expect(screen.getByTestId(testId).getAttribute('src')).toBe(src)

    status = 'missing'
    await fail(screen.getByTestId(testId))
    expect(screen.getByTestId('result-overlay-failed').textContent).toContain('File not found')
    fireEvent.click(screen.getByTestId('image-overlay-close'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a click on the screenshot closes it, a click on the clip is the player’s', () => {
    show(CLIP)
    fireEvent.click(screen.getByTestId('result-tile'))
    fireEvent.click(screen.getByTestId('clip-overlay-video'))
    expect(screen.queryByRole('dialog')).not.toBeNull()
    cleanup()
    show(SHOT)
    fireEvent.click(screen.getByTestId('result-tile'))
    fireEvent.click(screen.getByTestId('image-overlay-image'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    ['a screenshot that failed', SHOT, 'image-overlay-image', false],
    ['a clip that failed', CLIP, 'clip-overlay-video', false],
    ['a screenshot that failed and came back', SHOT, 'image-overlay-image', true],
    ['a clip that failed and came back', CLIP, 'clip-overlay-video', true],
  ] as const)('%s: Esc gives the focus back to the tile', async (_name, result, testId, cameBack) => {
    show(result)
    const tile = screen.getByTestId('result-tile')
    tile.focus()
    expect(document.activeElement).toBe(tile)
    fireEvent.click(tile)
    await fail(screen.getByTestId(testId))
    if (cameBack) {
      status = 'ok'
      await wait(HALF_MINUTE)
      expect(screen.queryByTestId(testId)).not.toBeNull()
    }
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await wait(0)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(tile)
  })
})
