// The errors of a window that go to main for worfy's log (src/renderer/diagnostics/window-errors.ts, worfy-insights
// ticket 01): React's through an ErrorBoundary, `error` and `unhandledrejection` of the window, each once, in the shape
// the channel takes; never the ResizeObserver notice, and never an error about the call itself.
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { windowErrorSchema, type WindowError } from '../../src/shared/ipc/diagnostics'

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/renderer/ipc')>()), invoke: ipc.invoke }))

const { installWindowErrors } = await import('../../src/renderer/diagnostics/window-errors')
const { ErrorBoundary } = await import('../../src/renderer/shell/ErrorBoundary')

let stop: () => void

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  ipc.invoke.mockReset()
  ipc.invoke.mockResolvedValue({ ok: true, value: undefined })
  stop = installWindowErrors()
})

afterEach(() => {
  stop()
  vi.restoreAllMocks()
})

/** The errors sent so far, each checked against the channel's schema. */
const sent = (): WindowError[] =>
  ipc.invoke.mock.calls.map(([channel, input]) => {
    expect(channel).toBe('diagnostics.windowError')
    return windowErrorSchema.parse(input)
  })

/** An `error` event as Chromium sends it. The test's own page takes it for no failure: its default is prevented. */
function throwIn(error: unknown, message = error instanceof Error ? `Uncaught ${error.name}: ${error.message}` : String(error)): void {
  window.dispatchEvent(new ErrorEvent('error', { error, message, cancelable: true }))
}

function reject(reason: unknown): void {
  window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }))
}

describe('the errors of a window', () => {
  it('a render that throws under an ErrorBoundary is sent once, with the component', () => {
    function Journal(): never {
      throw new TypeError('no rows')
    }
    render(
      <ErrorBoundary scope="tab" name="journal">
        <Journal />
      </ErrorBoundary>,
    )
    expect(sent()).toEqual([{ kind: 'react', message: 'TypeError: no rows', stack: expect.stringContaining('TypeError: no rows\n') as string, component: 'Journal' }])
  })

  it('an uncaught error and an unhandled rejection are sent once each', () => {
    throwIn(new RangeError('too far'))
    reject(new Error('not answered'))
    expect(sent()).toEqual([
      { kind: 'error', message: 'RangeError: too far', stack: expect.stringContaining('RangeError: too far') as string },
      { kind: 'rejection', message: 'Error: not answered', stack: expect.stringContaining('Error: not answered') as string },
    ])
  })

  it('an error without its value gives its message; a thrown text is itself, an object only that it is one', () => {
    throwIn(undefined, 'Script error.')
    reject('plain text')
    reject({ prompt: 'the text of a prompt' })
    expect(sent().map(({ message, stack }) => [message, stack])).toEqual([
      ['Script error.', ''],
      ['plain text', ''],
      ['an object that is no Error', ''],
    ])
  })

  it('the ResizeObserver notice is no error', () => {
    throwIn(undefined, 'ResizeObserver loop completed with undelivered notifications.')
    throwIn(undefined, 'ResizeObserver loop limit exceeded')
    expect(ipc.invoke).not.toHaveBeenCalled()
  })

  it('a text longer than the channel takes is cut to it', () => {
    const error = new Error('m'.repeat(5_000))
    error.stack = `Error: ${'s'.repeat(20_000)}`
    throwIn(error)
    expect(sent()[0]).toMatchObject({ message: expect.stringMatching(/^.{1000}$/) as string, stack: expect.stringMatching(/^.{8000}$/) as string })
  })

  it('a call that fails is dropped: nothing is thrown, nothing rejected, no second call', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      ipc.invoke.mockRejectedValueOnce(new Error('no main'))
      throwIn(new Error('one'))
      ipc.invoke.mockImplementationOnce(() => {
        throw new Error('no bridge')
      })
      expect(() => throwIn(new Error('two'))).not.toThrow()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(unhandled).not.toHaveBeenCalled()
      expect(ipc.invoke).toHaveBeenCalledTimes(2)
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})
