// What a view shows while it waits (worfy-polish ticket 621, src/renderer/theme/kit/: loading.ts, Skeleton.tsx,
// Spinner.tsx): nothing for a quick answer, then the outlines of what comes, after five seconds words with the name of the
// Linked machine; one message for a screen reader; no movement with reduced motion or in a hidden window.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkState } from '../../src/shared/ipc/link'
import { LoadingFromMachine } from '../../src/renderer/machines/LoadingFromMachine'
import { acceptLinkState } from '../../src/renderer/machines/useMachines'
import { LOADING_LONG_MS, LOADING_SHOWN_MS, LoadingFrom } from '../../src/renderer/theme/kit/loading'
import { LoadFailed, Skeleton, SkeletonBlock, SkeletonMessages, SkeletonPicture } from '../../src/renderer/theme/kit/Skeleton'
import { Spinner } from '../../src/renderer/theme/kit/Spinner'

const css = (name: string): string => readFileSync(join(import.meta.dirname, '../../src/renderer/theme/kit', name), 'utf8')
const later = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
const shapes = (): HTMLElement => screen.getByTestId('skeleton').querySelector<HTMLElement>('[aria-hidden="true"]')!

/** Hides the window, or shows it again, as the system does. */
function hide(hidden: boolean): void {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Skeleton', () => {
  const open = (from: string | null = null) =>
    render(
      <LoadingFrom.Provider value={from}>
        <Skeleton what="the messages">
          <SkeletonBlock />
        </Skeleton>
      </LoadingFrom.Provider>,
    )

  it('keeps its room from the start and shows the outlines only after 150 ms', () => {
    open()
    expect(LOADING_SHOWN_MS).toBe(150)
    expect(shapes().style.visibility).toBe('hidden')
    expect(screen.getByRole('status').textContent).toBe('')
    later(LOADING_SHOWN_MS - 1)
    expect(shapes().style.visibility).toBe('hidden')
    later(1)
    expect(shapes().style.visibility).toBe('')
  })

  it('`late`: takes no room before the outlines are seen', () => {
    render(
      <Skeleton what="the Results" late>
        <SkeletonBlock />
      </Skeleton>,
    )
    const place = screen.getByTestId('skeleton')
    later(LOADING_SHOWN_MS - 1)
    // Out of the flow, so the gap of the column it stands in is not there either.
    expect([place.querySelector('.w-skeleton__block'), place.style.position]).toEqual([null, 'absolute'])
    later(1)
    expect([place.querySelector('.w-skeleton__block') !== null, place.style.position]).toEqual([true, ''])
    expect(screen.getByRole('status').textContent).toBe('Loading the Results\u2026')
  })

  it('`since`: goes on with a wait that another component began', () => {
    const open = (since: number) => render(<SkeletonMessages what="the messages" since={since} />)
    open(performance.now() - 1000)
    expect(shapes().style.visibility).toBe('')
    later(LOADING_LONG_MS - 1001)
    expect(screen.queryByTestId('loading-long')).toBeNull()
    later(1)
    expect(screen.queryByTestId('loading-long')).not.toBeNull()
    cleanup()
    open(performance.now() - LOADING_LONG_MS)
    expect(screen.queryByTestId('loading-long')).not.toBeNull()
    later(LOADING_LONG_MS)
    expect(screen.queryByTestId('loading-long')).not.toBeNull()
  })

  it('after 5 seconds says that it still loads, and from which Linked machine', () => {
    open('Studio')
    expect(LOADING_LONG_MS).toBe(5000)
    later(LOADING_LONG_MS - 1)
    expect(screen.queryByTestId('loading-long')).toBeNull()
    later(1)
    expect(screen.getByTestId('loading-long').textContent).toBe('Still loading from Studio\u2026')
    cleanup()
    open()
    later(LOADING_LONG_MS)
    expect(screen.getByTestId('loading-long').textContent).toBe('Still loading\u2026')
  })

  it('takes the name from the link state in a window of a Linked machine, and has words before that is known', () => {
    const linked = (...machines: { id: string; name: string }[]) => act(() => acceptLinkState({ revision: 1, linked: machines } as unknown as LinkState))
    window.history.replaceState(null, '', '/?machine=m-studio')
    try {
      linked()
      render(
        <LoadingFromMachine>
          <Skeleton what="the messages">
            <SkeletonBlock />
          </Skeleton>
        </LoadingFromMachine>,
      )
      later(LOADING_LONG_MS)
      expect(screen.getByTestId('loading-long').textContent).toBe('Still loading from the Linked machine\u2026')
      linked({ id: 'm-studio', name: 'Studio' })
      expect(screen.getByTestId('loading-long').textContent).toBe('Still loading from Studio\u2026')
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('names no Linked machine over what this Machine reads', () => {
    render(
      <LoadingFrom.Provider value="Studio">
        <Skeleton what="Assistant" here>
          <SkeletonBlock />
        </Skeleton>
      </LoadingFrom.Provider>,
    )
    later(LOADING_LONG_MS)
    expect(screen.getByTestId('loading-long').textContent).toBe('Still loading\u2026')
  })

  it('a screen reader hears one message; the outlines are hidden from it, their place is busy', () => {
    open('Studio')
    const status = screen.getByRole('status')
    later(LOADING_SHOWN_MS)
    expect(status.textContent).toBe('Loading the messages\u2026')
    later(LOADING_LONG_MS)
    // The words of the long wait are read when somebody comes to them; they are no second message.
    expect(screen.getAllByRole('status')).toEqual([status])
    expect(status.textContent).toBe('Loading the messages\u2026')
    expect(status.contains(screen.getByTestId('loading-long'))).toBe(false)
    expect(shapes().closest('[aria-busy="true"]')).not.toBeNull()
    // What is inside a busy place is not announced before it is done.
    expect(status.closest('[aria-busy="true"]')).toBeNull()
  })

  it('a hidden window moves nothing, and one that comes back does', () => {
    open()
    const still = () => screen.getByTestId('skeleton').hasAttribute('data-still')
    expect(still()).toBe(false)
    hide(true)
    expect(still()).toBe(true)
    hide(false)
    expect(still()).toBe(false)
  })

  it('the outlines of a chat are three to five blocks of different widths', () => {
    render(<SkeletonMessages what="the messages" />)
    const widths = [...shapes().children].map((block) => (block as HTMLElement).style.width)
    expect(widths.length).toBeGreaterThanOrEqual(3)
    expect(widths.length).toBeLessThanOrEqual(5)
    expect(new Set(widths).size).toBe(widths.length)
  })
})

describe('SkeletonPicture', () => {
  it('shows after 150 ms, says that it still loads after 5 seconds, and has no message of its own', () => {
    render(<SkeletonPicture />)
    expect(screen.queryByTestId('picture-loading')).toBeNull()
    later(LOADING_SHOWN_MS)
    expect(screen.getByTestId('picture-loading').textContent).toBe('')
    later(LOADING_LONG_MS)
    expect(screen.getByTestId('picture-loading').textContent).toBe('Still loading\u2026')
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('LoadFailed', () => {
  it('says what was not read and why, and Retry asks again', () => {
    const retry = vi.fn()
    render(<LoadFailed text="The messages were not read" reason="the folder is gone" onRetry={retry} />)
    expect(screen.getByRole('alert').textContent).toContain('The messages were not read: the folder is gone')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe('Spinner', () => {
  it('is hidden from a screen reader, takes the size it is given, and stands still in a hidden window', () => {
    const { container } = render(<Spinner size={8} />)
    const ring = container.firstElementChild as HTMLElement
    expect([ring.getAttribute('aria-hidden'), ring.style.width, ring.style.height]).toEqual(['true', '8px', '8px'])
    hide(true)
    expect(ring.hasAttribute('data-still')).toBe(true)
  })
})

describe('the movement', () => {
  it.each([
    ['skeleton.css', /opacity/],
    ['spinner.css', /transform/],
  ])('%s moves opacity or transform alone, and nothing with reduced motion or in a hidden window', (name, moved) => {
    const sheet = css(name)
    const frames = /@keyframes [\w-]+ \{([\s\S]*?)\n\}/.exec(sheet)?.[1] ?? ''
    expect(frames).toMatch(moved)
    const properties = [...frames.matchAll(/([a-z-]+):/g)].map((match) => match[1])
    expect(properties.every((property) => property === 'opacity' || property === 'transform')).toBe(true)
    expect(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(sheet)?.[1]).toMatch(/animation: none;/)
    expect(/\[data-still\][^{]*\{([^}]*)\}/.exec(sheet)?.[1]).toMatch(/animation: none;/)
  })
})
