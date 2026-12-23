// A message to a Session of a Linked machine whose answer the link lost (worfy-polish ticket 319): Machine B takes
// `agent.send`, the connection breaks off before its answer, and the input field of the window on A keeps the text and
// says that it may have been sent. Two link services in one process (lost-answer-machines.ts), 127.0.0.1 only; the field
// is the Session view's (src/renderer/session/MessageInput.tsx).
/// <reference types="node" />
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../src/shared/ipc/agent'
import { invoke } from '../../src/renderer/ipc'
import { draftKey, flushDrafts } from '../../src/renderer/session/drafts'
import { MessageInput } from '../../src/renderer/session/MessageInput'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { ms } from '../time-scale'

vi.hoisted(() => {
  // jsdom's Uint8Array is not the one Buffer extends, and the crypto of the pairing refuses a Buffer by it.
  globalThis.Uint8Array = (Object.getPrototypeOf(Buffer.prototype) as Uint8Array).constructor as typeof Uint8Array
})

/** What the test uses of lostAnswerMachines, which it imports by a path the type checker does not follow: keep the two in step. */
interface Machines {
  taken: string[]
  call: (channel: string, input: unknown) => Promise<unknown>
  cut: () => Promise<void>
  connect: () => Promise<void>
  answer: () => void
  close: () => Promise<void>
}

let machines: Machines

beforeEach(async () => {
  localStorage.clear()
  const path: string = './lost-answer-machines'
  machines = await ((await import(/* @vite-ignore */ path)) as { lostAnswerMachines: () => Promise<Machines> }).lostAnswerMachines()
  // The window on B's Projects: a send goes over the link, any other call has no answer here.
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => (channel === 'agent.send' ? machines.call(channel, input) : Promise.resolve({ ok: false, error: `no ${channel}` })),
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(async () => {
  flushDrafts()
  localStorage.clear()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  await machines.close()
})

it('the link breaks off after B took the message: B has it once, and the field says it may have been sent', async () => {
  const onSend = async ({ text }: { text: string }): Promise<string | null> => {
    const result = await invoke('agent.send', { sessionId: 's1', text })
    return result.ok ? null : result.error
  }
  render(<MessageInput nodeId="n1" draft={draftKey('chat', 'p1', 'n1')} sessionId="s1" busy={false} history={[]} recipient="Orchestrator" onSend={onSend} onInterrupt={() => undefined} />)
  const field = screen.getByRole('textbox', { name: 'Message Orchestrator' }) as HTMLTextAreaElement
  fireEvent.change(field, { target: { value: 'deploy it' } })
  await act(async () => {
    fireEvent.click(screen.getByTestId('input-send'))
  })
  await vi.waitFor(() => expect(machines.taken).toEqual(['deploy it']), { timeout: ms(5_000), interval: 5 })
  expect(field.value).toBe('')
  expect(screen.queryByTestId('input-error')).toBeNull()

  await act(() => machines.cut())
  const line = await screen.findByTestId('input-error')
  expect(line.textContent).toBe('May have been sent: check the transcript before sending again')
  expect(field.value).toBe('deploy it')

  // B answers too late, and the link does not repeat the message once it is back.
  machines.answer()
  await act(() => machines.connect())
  expect(machines.taken).toEqual(['deploy it'])
  expect(field.value).toBe('deploy it')
  expect(line.textContent).toBe('May have been sent: check the transcript before sending again')
})
