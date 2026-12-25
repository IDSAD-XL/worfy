// The channel of New chat (src/shared/ipc/assistant.ts, `assistant.newChat`; worfy-polish ticket 371): the click of the
// window reaches the section in main, once, and the reason it is refused with comes back; it is local, so a Linked
// machine ends no conversation of this one.
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import { assistantHandlers } from '../../src/main/ipc/assistant'
import { registerIpc } from '../../src/main/ipc/index'
import { assistantNewChat } from '../../src/shared/ipc/assistant'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'

it('assistant.newChat begins another conversation in the section, or gives the reason it does not', async () => {
  expect(assistantNewChat.access).toBe('local')
  const newChat = vi.fn()
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener) },
    { modules: { './assistant.ts': () => Promise.resolve(assistantHandlers(() => ({ newChat }) as never)) }, isTrustedSender: () => true },
  )
  const call = () => handlers.get(`${IPC_CHANNEL_PREFIX}assistant.newChat`)!({ senderFrame: { url: 'app://index.html' } } as unknown as IpcMainInvokeEvent, undefined)
  expect(await call()).toEqual({ ok: true, value: {} })
  expect(newChat).toHaveBeenCalledOnce()
  newChat.mockImplementation(() => {
    throw new Error('Assistant is off on this machine')
  })
  expect(await call()).toMatchObject({ ok: false, error: expect.stringContaining('Assistant is off on this machine') as unknown })
})
