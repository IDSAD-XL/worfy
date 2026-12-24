// The channel of the tab Summary (worfy-polish 370; src/shared/ipc/assistant.ts, `assistant.summary`): local, so a Linked
// machine never makes this Machine ask a model; main hears of a window that shows the tab, and forgets it once the window
// closes the tab, is loaded anew or is gone.
import { EventEmitter } from 'node:events'
import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, describe, expect, it } from 'vitest'
import { registerIpc } from '../../src/main/ipc/index'
import { assistantSummary } from '../../src/shared/ipc/assistant'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'

class Window extends EventEmitter {
  isDestroyed = (): boolean => false
  send = (): void => undefined
}

let heard: string[]
let shown: Set<unknown>
let call: (window: Window, channel: string, input?: unknown) => Promise<IpcResult<unknown>>
beforeEach(async () => {
  heard = []
  shown = new Set()
  const section = { subscribe: () => () => undefined, view: () => ({}) }
  const reveal = { follow: () => () => undefined, take: () => false }
  const summary = {
    open: (window: unknown) => (heard.push('open'), void shown.add(window)),
    close: (window: unknown) => void (shown.delete(window) && heard.push('close')),
    again: () => void heard.push('again'),
  }
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener) },
    {
      modules: {
        './assistant.ts': () => import('../../src/main/ipc/assistant').then((module) => module.assistantHandlers(() => section as never, () => reveal as never, undefined, undefined, undefined, () => summary)),
      },
      isTrustedSender: () => true,
    },
  )
  call = async (window, channel, input) =>
    (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ sender: window, senderFrame: { url: 'app://index.html' } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
})

describe('assistant.summary', () => {
  it("is local: the text is this Machine's", () => {
    expect(assistantSummary.access).toBe('local')
  })

  it('says which window shows the tab, and passes on «Update now»; anything else is refused before the writer', async () => {
    const window = new Window()
    await call(window, 'assistant.open')
    expect(await call(window, 'assistant.summary', { op: 'open' })).toEqual({ ok: true, value: {} })
    expect([...shown]).toEqual([window])
    await call(window, 'assistant.summary', { op: 'again' })
    await call(window, 'assistant.summary', { op: 'close' })
    expect((await call(window, 'assistant.summary', { op: 'toString' })).ok).toBe(false)
    expect(heard).toEqual(['open', 'again', 'close'])
  })

  it('a window that is gone, or loaded anew, shows no tab: nothing is written for it', async () => {
    const window = new Window()
    await call(window, 'assistant.open')
    await call(window, 'assistant.summary', { op: 'open' })
    await call(window, 'assistant.open')
    expect(shown.size).toBe(0)
    await call(window, 'assistant.summary', { op: 'open' })
    window.emit('destroyed')
    expect(shown.size).toBe(0)
  })

  it('a page that crashed shows nothing, though its window is not gone', async () => {
    const window = new Window()
    await call(window, 'assistant.open')
    await call(window, 'assistant.summary', { op: 'open' })
    window.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(shown.size).toBe(0)
  })

  it('a window main does not follow is not counted: its end would not be known', async () => {
    await call(new Window(), 'assistant.summary', { op: 'open' })
    expect(shown.size).toBe(0)
  })
})
