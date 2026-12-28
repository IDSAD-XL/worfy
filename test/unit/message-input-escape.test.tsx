// Esc in the chat's message field (session/MessageInput.tsx): it closes what is open over the field and does nothing
// else (worfy-polish ticket 560, the owner's word of 2026-12-28). It never interrupts the agent's turn; only the
// Interrupt button does, by the mouse or the keyboard. What the press closes is tested where each layer is: the slash
// menu in message-input-slash.test.tsx, the popovers and the ADR panel in composer-popovers.test.tsx.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

beforeEach(() => {
  vi.resetModules()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string) => {
      if (channel === 'agent.commands') return Promise.resolve({ ok: true, value: { commands: [] } })
      return Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function mount(busy: boolean) {
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  const interrupt = vi.fn()
  render(<MessageInput sessionId="s" busy={busy} history={[]} recipient="Orchestrator" onSend={() => Promise.resolve(null)} onInterrupt={interrupt} />)
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Orchestrator' })
  /** Presses Esc in the field; true when nothing took it (its default was not prevented). */
  const escape = async (): Promise<boolean> => {
    let free = true
    await act(async () => {
      free = fireEvent.keyDown(field, { key: 'Escape' })
    })
    return free
  }
  return { interrupt, escape, field }
}

describe('Esc in the message field', () => {
  it.each([
    ['once', 1],
    ['ten times in a row', 10],
  ])('pressed %s while the agent is busy, it interrupts nothing; the text and the focus stay, and the press goes on', async (_case, times) => {
    const { interrupt, escape, field } = await mount(true)
    await act(async () => {
      field.focus()
      fireEvent.change(field, { target: { value: 'half a message' } })
    })
    for (let press = 0; press < times; press++) expect(await escape()).toBe(true)
    expect(interrupt).not.toHaveBeenCalled()
    expect(field.value).toBe('half a message')
    expect(document.activeElement).toBe(field)
  })

  it('with the agent idle it does nothing either', async () => {
    const { interrupt, escape } = await mount(false)
    expect(await escape()).toBe(true)
    expect(interrupt).not.toHaveBeenCalled()
  })
})

describe('the Interrupt button of the message field', () => {
  it('interrupts by a click, is a button the Tab key reaches, and names no key', async () => {
    const { interrupt } = await mount(true)
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Interrupt' })
    // Enter and Space press a native button by themselves (jsdom does not; test/e2e/layers-popover.spec.ts does).
    expect(button.tagName).toBe('BUTTON')
    expect(button.disabled).toBe(false)
    expect(button.tabIndex).toBe(0)
    button.focus()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(interrupt).toHaveBeenCalledTimes(1)
    expect(button.querySelector('kbd')).toBeNull()
    expect(`${button.title}${button.getAttribute('aria-keyshortcuts') ?? ''}`).not.toMatch(/esc/iu)
  })
})
