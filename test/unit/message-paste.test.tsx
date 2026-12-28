// A text put into the input field of a Session (worfy-polish ticket 524): Windows line ends become `\n` before the text is in
// the draft, on every way in — a paste, the review sheet, a ready text, a stored draft, a message that comes back — so a
// place the textarea counts is the same place in the draft. jsdom, as a browser, gives a textarea's value with `\n` alone.
// A paste goes in as typed when the field has the focus (type-into.ts): the browser then keeps its undo history; jsdom has
// neither the command nor an undo, so a stand-in types here, and ⌘Z itself is checked by hand. ↑ brings back a message
// without the values Masking hides, and still knows where it is when «Load earlier» puts older messages before it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { ms } from '../time-scale'

const KEY = 'chat:p-00000001/node-1'
const LINES = 'one\r\ntwo\rthree\r\nfour'
let level: string
let values: Record<string, string>
let masked: string[]
let commands: string[]
/** Main's answer about the Session's Masking waits for this; `refused`: it gives none, as to a window on a Linked machine. */
let table: Promise<void>
let refused: boolean

// The field is read and compiled once here: on a loaded machine that alone may take the whole time of the first test.
beforeAll(async () => void (await import('../../src/renderer/session/MessageInput')), ms(30_000))
beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  level = 'off'
  values = {}
  masked = []
  commands = []
  table = Promise.resolve()
  refused = false
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: Record<string, unknown>) => {
      if (channel === 'agent.maskingInput') await table
      if (channel === 'agent.maskingInput' && !refused) return { ok: true, value: { settings: { level, mode: 'mask' }, values } }
      if (channel === 'agent.maskPaste') {
        masked.push(input.text as string)
        return { ok: true, value: { text: input.text } }
      }
      if (channel === 'agent.maskReview') {
        masked.push(input.text as string)
        return { ok: true, value: { found: [], planned: [] } }
      }
      return { ok: false, error: `no ${channel}` }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})
afterEach(async () => {
  cleanup()
  ;(await import('../../src/renderer/session/drafts')).flushDrafts()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  delete (document as { execCommand?: unknown }).execCommand
})

/** The browser's own typing, as `insertText` and `delete` do it: the field changes and says so with an `input` event. */
function browserTypes(): void {
  ;(document as { execCommand?: unknown }).execCommand = (command: string, _ui: boolean, text = '') => {
    const field = document.activeElement as HTMLTextAreaElement
    const [start, end] = [field.selectionStart, field.selectionEnd]
    commands.push(command)
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, field.value.slice(0, start) + text + field.value.slice(end))
    field.setSelectionRange(start + text.length, start + text.length)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }
}

async function mount(history: readonly string[] = [], ready = true) {
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  const sent: string[] = []
  const element = (shown: readonly string[]) => (
    <MessageInput sessionId="s" draft={KEY} nodeId="node-1" busy={false} history={shown} recipient="Session" onSend={async (message) => (sent.push(message.text), null)} onInterrupt={() => undefined} />
  )
  const view = render(element(history))
  const field = within(view.container).getByRole('textbox') as HTMLTextAreaElement
  if (ready) await vi.waitFor(() => expect(screen.getByTestId('masking-shield')).toBeTruthy())
  await act(async () => undefined)
  return {
    field,
    sent,
    paste: (text: string) => act(async () => void fireEvent.paste(field, { clipboardData: { files: [], types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? text : '') } })),
    key: (key: string) => act(async () => void fireEvent.keyDown(field, { key })),
    grow: (next: readonly string[]) => act(async () => view.rerender(element(next))),
  }
}

describe.each([['put in as a value', false], ['put in as typed', true]])('a pasted text with Windows line ends, %s', (_name, typed) => {
  beforeEach(() => {
    if (typed) browserTypes()
  })

  it('lets the next paste land where the caret stands, and leaves the caret after it', async () => {
    const { field, paste } = await mount()
    field.focus()
    await paste(LINES)
    expect(masked).toEqual(['one\ntwo\nthree\nfour'])
    expect(field.selectionStart).toBe(field.value.length)
    await paste(' END')
    expect(field.value).toBe('one\ntwo\nthree\nfour END')
    field.setSelectionRange(3, 3)
    await paste('!')
    expect(field.value).toBe('one!\ntwo\nthree\nfour END')
    expect([field.selectionStart, field.selectionEnd]).toEqual([4, 4])
    expect(commands).toEqual(typed ? ['insertText', 'insertText', 'insertText'] : [])
  })

  it('lets a paste over a selection take the place of that selection alone, in the message too', async () => {
    const { field, paste, key, sent } = await mount()
    field.focus()
    await paste(LINES)
    const at = field.value.indexOf('four')
    field.setSelectionRange(at, at + 4)
    await paste('FIVE')
    expect(field.value).toBe('one\ntwo\nthree\nFIVE')
    // A later change of the text takes no caret kept from the paste.
    await act(async () => void fireEvent.change(field, { target: { value: `${field.value}.` } }))
    expect(field.selectionStart).toBe(field.value.length)
    await key('Enter')
    expect(sent).toEqual(['one\ntwo\nthree\nFIVE.'])
    expect(commands).toEqual(typed ? ['insertText', 'delete', 'insertText'] : [])
  })
})

describe('typing a paste in', () => {
  it('sets the value when the field has no focus, or the browser refuses to type', async () => {
    browserTypes()
    const { field, paste } = await mount()
    field.blur()
    await paste('first')
    expect(commands).toEqual([])
    expect(field.value).toBe('first')
    field.focus()
    ;(document as { execCommand?: unknown }).execCommand = () => false
    await paste(' second')
    expect(field.value).toBe('first second')
    expect(field.selectionStart).toBe(field.value.length)
  })
})

describe('typeInto', () => {
  it('leaves a field alone that shows another text than the places are of', async () => {
    browserTypes()
    const { typeInto } = await import('../../src/renderer/session/type-into')
    const field = document.createElement('textarea')
    document.body.append(field)
    try {
      field.value = 'typed since'
      field.focus()
      field.setSelectionRange(2, 4)
      expect(typeInto(field, 'typed', 0, 5, 'pasted')).toBe(false)
      expect(commands).toEqual([])
      expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['typed since', 2, 4])
      expect(typeInto(field, 'typed since', 0, 5, 'pasted')).toBe(true)
      expect(field.value).toBe('pasted since')
    } finally {
      field.remove()
    }
  })
})

describe('every other way into the draft', () => {
  it('has `\\n` alone: a change, a piece put in, a message that comes back, a stored draft of an earlier build', async () => {
    localStorage.setItem(`worfy.draft:${KEY}`, 'old\r\ndraft')
    const drafts = await import('../../src/renderer/session/drafts')
    expect(drafts.readDraft(KEY)).toBe('old\ndraft')
    drafts.keepDraft(KEY, 'a\r\nb')
    expect(drafts.readDraft(KEY)).toBe('a\nb')
    expect(drafts.putAt(KEY, drafts.keepPlace(KEY, 2), 'x\r\ny')).toEqual({ start: 2, end: 5 })
    expect(drafts.readDraft(KEY)).toBe('a\nx\nyb')
    const back = drafts.whereBack(KEY, 'c\r\nd', false)
    const place = drafts.keepPlace(KEY, 6)
    drafts.giveBack(back, { text: 'c\r\nd', chips: [], turn: 1, lost: false, earlier: undefined })
    expect(drafts.readDraft(KEY)).toBe('c\nd\n\na\nx\nyb')
    expect(drafts.placeNow(KEY, place).start).toBe('c\nd\n\na\nx\nyb'.length)
  })

  it('and so has a long paste the review sheet holds', async () => {
    level = 'secrets'
    const { paste } = await mount()
    await paste('a line of a log\r\n'.repeat(30))
    await vi.waitFor(() => expect(masked.length).toBeGreaterThan(0))
    expect(masked.join('')).not.toContain('\r')
  })
})

describe('↑ in an empty field', () => {
  it('brings a message back with the placeholder in place of a value sent as is, a longer value first, and steps on from it', async () => {
    values = { '‹WORD_1›': 'alpha', '‹WORD_2›': 'alpha-key.7' }
    const { field, key } = await mount(['before', 'use alpha-key.7 of alpha, not alphabet; ‹WORD_1› stays'])
    await key('ArrowUp')
    expect(field.value).toBe('use ‹WORD_2› of ‹WORD_1›, not alphabet; ‹WORD_1› stays')
    await key('ArrowUp')
    expect(field.value).toBe('before')
    await key('ArrowDown')
    await key('ArrowDown')
    expect(field.value).toBe('')
  })

  it('waits for the table of Masking: before it, a value would get into the field and its stored draft', async () => {
    values = { '‹WORD_1›': 'alpha-key.7' }
    let give = (): void => undefined
    table = new Promise((resolve) => (give = resolve))
    const { field, key } = await mount(['use alpha-key.7'], false)
    await key('ArrowUp')
    expect(field.value).toBe('')
    give()
    await vi.waitFor(() => expect(screen.getByTestId('masking-shield')).toBeTruthy())
    await key('ArrowUp')
    expect(field.value).toBe('use ‹WORD_1›')
  })

  it.each([
    ['a Linked machine, which gets no table and whose messages main has masked, steps', '?machine=beta', 'use ‹WORD_1›'],
    ['this Machine, whose main could not give the table, does not', '', ''],
  ])('in a window on %s', async (_name, search, shown) => {
    refused = true
    window.history.replaceState(null, '', `/${search}`)
    try {
      const { field, key } = await mount(['use ‹WORD_1›'], false)
      await key('ArrowUp')
      expect(field.value).toBe(shown)
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('asks main again for the table it could not give once', async () => {
    refused = true
    values = { '‹WORD_1›': 'alpha-key.7' }
    const { field, key } = await mount(['use alpha-key.7'], false)
    await key('ArrowUp')
    expect(field.value).toBe('')
    refused = false
    await key('ArrowUp')
    await vi.waitFor(() => expect(screen.getByTestId('masking-shield')).toBeTruthy())
    await key('ArrowUp')
    expect(field.value).toBe('use ‹WORD_1›')
  })

  it('goes on from the message it shows when older ones come before it, and when a new one comes after', async () => {
    const { field, key, grow } = await mount(['b', 'c'])
    await key('ArrowUp')
    await grow(['a1', 'a2', 'b', 'c'])
    await key('ArrowUp')
    expect(field.value).toBe('b')
    await grow(['a1', 'a2', 'b', 'c', 'd'])
    await key('ArrowUp')
    expect(field.value).toBe('a2')
  })
})
