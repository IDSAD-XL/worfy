// "Prepare a Session" (src/renderer/assistant/PrepareDialog.tsx) and the text the person wrote in it: Esc and Cancel over
// it ask first, a press beside the window leaves it, and while the Session starts nothing closes it (worfy-polish ticket
// 400). What the window shows and sends is in assistant-panel.test.tsx. IPC is replaced; the store and the window are real.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flush } from './kit-window'

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: ipc.invoke,
  subscribe: () => () => undefined,
}))

const { PrepareDialog } = await import('../../src/renderer/assistant/PrepareDialog')
const { useAssistant } = await import('../../src/renderer/assistant/useAssistant')

const TEXT = 'The CI of main went red after PR #412.\nFind the cause and fix it.'
const OWN = 'Fix only the failing test, and write down what broke it.'

const dialog = (): HTMLElement | null => screen.queryByTestId('assistant-prepare')
const button = (name: string): HTMLElement => within(dialog()!).getByRole('button', { name })
const box = (): HTMLTextAreaElement => within(dialog()!).getByRole<HTMLTextAreaElement>('textbox', { name: 'The exact text of the Session' })
const question = (): HTMLElement | null => screen.queryByRole('alertdialog', { name: 'Close without saving your edits?' })
const escape = (): void => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
const pressBeside = (): void => void fireEvent.mouseDown(screen.getByTestId('assistant-prepare-backdrop'))
const type = (text: string): void => void fireEvent.change(box(), { target: { value: text } })

async function prepare(text = TEXT): Promise<void> {
  render(<PrepareDialog />)
  act(() => useAssistant.setState({ prepare: { title: 'CI of main is red', projectId: 'shop', projectName: 'shop-api', text, by: 'worfy', itemId: 'item-2', proposalId: null } }))
  await flush()
}
async function edited(): Promise<void> {
  await prepare()
  fireEvent.click(button('Edit'))
  type(OWN)
}

beforeEach(() => {
  ipc.invoke.mockReset()
  useAssistant.setState({ prepare: null })
})

afterEach(async () => {
  cleanup()
  await flush()
})

describe('closing Prepare a Session with an edited text (worfy-polish 400)', () => {
  it('Esc asks; "Keep editing", and Esc at the question, go back to the text as it was typed', async () => {
    await edited()
    for (const back of [() => fireEvent.click(button('Keep editing')), escape]) {
      expect(document.activeElement).toBe(box())
      escape()
      expect(question()).not.toBeNull()
      expect(document.activeElement).toBe(button('Keep editing'))
      // Nothing to press by mistake while the question stands.
      expect(within(dialog()!).queryByRole('button', { name: 'Start Session' })).toBeNull()
      back()
      expect(question()).toBeNull()
      expect(box().value).toBe(OWN)
    }
    expect(document.activeElement).toBe(box())
  })

  it('Cancel asks too, and only "Discard edits" closes the window, with nothing started', async () => {
    await edited()
    act(() => button('Cancel').focus())
    fireEvent.click(button('Cancel'))
    expect(question()).not.toBeNull()
    fireEvent.click(button('Keep editing'))
    expect(document.activeElement).toBe(button('Cancel'))
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Discard edits'))
    expect(dialog()).toBeNull()
    expect(ipc.invoke).not.toHaveBeenCalled()
  })

  it('a press beside the window neither closes it nor asks', async () => {
    await edited()
    pressBeside()
    expect(question()).toBeNull()
    expect(box().value).toBe(OWN)
  })

  it('a further edit while the question stands is an answer: the window goes on', async () => {
    await edited()
    escape()
    act(() => box().focus())
    type(`${OWN} Nothing else.`)
    expect(question()).toBeNull()
    expect(document.activeElement).toBe(box())
    expect(button('Start Session')).toBeTruthy()
  })

  it.each([
    ['Esc', escape],
    ['Cancel', () => fireEvent.click(button('Cancel'))],
    ['a press beside the window', pressBeside],
  ])('without an edit, or with one taken back, %s closes it at once', async (_what, close) => {
    // A text from outside may end its lines with \r\n; the box gives them back as \n.
    await prepare(TEXT.replace('\n', '\r\n'))
    close()
    expect(dialog()).toBeNull()
    cleanup()
    useAssistant.setState({ prepare: null })
    await prepare(TEXT.replace('\n', '\r\n'))
    fireEvent.click(button('Edit'))
    type(OWN)
    type(TEXT)
    close()
    expect(dialog()).toBeNull()
  })

  it('while the Session starts it neither closes nor asks, and the text stays as it was sent; a refused start leaves it there', async () => {
    let answer: (value: unknown) => void = () => undefined
    ipc.invoke.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await edited()
    fireEvent.click(button('Start Session'))
    for (const close of [escape, () => fireEvent.click(button('Cancel')), pressBeside]) {
      close()
      expect(question()).toBeNull()
      expect(box().value).toBe(OWN)
    }
    expect(box().readOnly).toBe(true)
    await act(async () => answer({ ok: false, error: 'the Project is gone' }))
    expect(box().value).toBe(OWN)
    expect(box().readOnly).toBe(false)
    escape()
    expect(question()).not.toBeNull()
  })

  it('a started Session closes the window without a question, and is started once', async () => {
    ipc.invoke.mockResolvedValue({ ok: true, value: { projectId: 'shop', nodeId: 'n1', sessionId: 's1' } })
    await edited()
    fireEvent.click(button('Start Session'))
    fireEvent.click(button('Start Session'))
    await act(async () => {})
    expect(dialog()).toBeNull()
    expect(question()).toBeNull()
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.start')).toHaveLength(1)
  })
})
