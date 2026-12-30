// Comments on quotes of an agent's message on screen (worfy-polish ticket 102): the button a
// selection in an agent's message gets, the popover a comment is written in, the tray above the input
// field and its chips, the round as it goes to the agent and as it stays afterwards, and the bubble
// of a sent message with its quote blocks — in the transcript after a restart too; a round that waits
// in the Session's queue, and goes back to the tray when its message leaves it unsent; images kept by
// main and read back for a round; a write the storage refuses, shown. Comments on lines of code
// (worfy-changes-view ticket 04) in the same tray, «N comments · M on code», and their blocks in the bubble.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { messageText, type Attachment, type AttachmentSource } from '../../src/shared/agent/attachments'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { flushPolls, usePollDrafts } from '../../src/renderer/polls/poll-store'
import { PollsContext, usePolls } from '../../src/renderer/polls/polls'
import { quoteRange } from '../../src/renderer/session/quote-text'
import { useQuoteComments, type QuoteCommentsLayer, type QuoteCommentsOptions } from '../../src/renderer/session/QuoteComments'
import { queuedMessageRemoved } from '../../src/renderer/session/queue-removals'
import { agentItems, agentText, parseQuoted, quoteAnchor, type CodeComment, type CommentImage, type QuoteComment } from '../../src/renderer/session/quote-comments'
import { addDraft, flushQuotes, forgetQuotesInMemory, imageDataOf, markPending, quotePopover, readQuotes } from '../../src/renderer/session/quote-store'
import { QuotedPrompt } from '../../src/renderer/session/QuotedPrompt'
import { SentQuotesContext } from '../../src/renderer/session/sent-quotes'
import { Transcript } from '../../src/renderer/session/Transcript'
import { LAYERS } from '../../src/renderer/theme/layers'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'

// An image of a comment is read and scaled in the window (canvas, createImageBitmap), which jsdom has
// not: the test gives the source as it would be.
vi.mock('../../src/renderer/session/comment-image', () => ({
  readCommentImage: (file: File): Promise<AttachmentSource> => Promise.resolve({ kind: 'pasted', name: file.name, data: 'AAAA' }),
}))

const FIRST = 'The build has two steps: the lint step is fast.'
const SECOND = 'The test step is slow and runs last.'
const AT = new Date(2026, 10, 10, 14, 2).getTime()

let key = 0
let storeKey = ''
/** The layer the harness drew last: what the Session view gets from it. */
const seen: { current: QuoteCommentsLayer | null } = { current: null }
let attached: { name: string; kind: string; keep: boolean }[] = []
/** The kept images main has, by ref: what a `kept` source reads back. */
let keptByMain = new Map<string, string>()
/** The bytes main's stub answers for an image: its name, in base64. */
const bytesOf = (name: string): string => Buffer.from(name).toString('base64')
const refOf = (name: string): string => createHash('sha256').update(Buffer.from(bytesOf(name), 'base64')).digest('hex')
const keptImage = (name: string): CommentImage => ({ kind: 'image', name, mediaType: 'image/png', size: 3, ref: refOf(name) })
type Prompts = QuoteCommentsOptions['prompts']
const NONE: Prompts = []
/** An image as a round sends it: the bytes main's stub answers for it. */
const imageAttachment = (name: string): Attachment => ({ kind: 'image', name, mediaType: 'image/png', size: 3, data: bytesOf(name) })

/** Keeps the layer the harness drew last. */
const keep = (layer: QuoteCommentsLayer): void => {
  seen.current = layer
}

function Harness({ refusal = null, prompts = NONE }: { refusal?: string | null; prompts?: Prompts }) {
  const log = useRef<HTMLDivElement>(null)
  const layer = useQuoteComments({ storeKey, sessionId: 'live-1', log, assistant: 'claude', refusal, prompts })
  useLayoutEffect(() => keep(layer))
  return (
    <div>
      <div ref={log} data-testid="log">
        <div data-quote-anchor="m1#0" data-quote-at={String(AT)}>
          <p>{FIRST}</p>
        </div>
        <div data-quote-anchor="m2#0">
          <p>{SECOND}</p>
        </div>
      </div>
      {layer.overlay}
      <div data-testid="above-field">{layer.tray}</div>
    </div>
  )
}

/** Selects `quote` in a message's text with the mouse, as a drag that lets go. */
function select(anchor: string, quote: string, endAnchor = anchor, endQuote = quote) {
  const textOf = (name: string) => document.querySelector(`[data-quote-anchor="${name}"] p`)!.firstChild as Text
  const start = textOf(anchor)
  const end = textOf(endAnchor)
  const range = document.createRange()
  range.setStart(start, start.data.indexOf(quote))
  range.setEnd(end, end.data.indexOf(endQuote) + endQuote.length)
  const chosen = document.getSelection()!
  chosen.removeAllRanges()
  chosen.addRange(range)
  fireEvent.mouseDown(start.parentElement!, { button: 0 })
  fireEvent.mouseUp(start.parentElement!)
}

/** Writes a comment on `quote` through the button and the popover. */
async function commentOn(anchor: string, quote: string, text: string) {
  select(anchor, quote)
  fireEvent.click(await screen.findByTestId('quote-button'))
  const popover = await screen.findByTestId('quote-popover')
  fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: text } })
  fireEvent.click(within(popover).getByTestId('quote-popover-save'))
  await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
}

beforeEach(() => {
  key += 1
  storeKey = `p1/n1/s${key}`
  seen.current = null
  attached = []
  keptByMain = new Map()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: { sources?: { name: string; kind: string; ref?: string }[]; keep?: boolean }) => {
      if (channel !== 'agent.attach') return Promise.resolve({ ok: false, error: `no ${channel}` })
      const results = (input.sources ?? []).map((source) => {
        attached.push({ name: source.name, kind: source.kind, keep: input.keep === true })
        if (source.kind === 'kept') {
          const data = keptByMain.get(source.ref ?? '')
          return data === undefined ? { ok: false, error: `${source.name} is no longer kept: attach it again` } : { ok: true, attachment: { kind: 'image', name: source.name, mediaType: 'image/png', size: 3, data } }
        }
        const data = bytesOf(source.name)
        if (input.keep === true) keptByMain.set(refOf(source.name), data)
        return { ok: true, attachment: { kind: 'image', name: source.name, mediaType: 'image/png', size: 3, data } }
      })
      return Promise.resolve({ ok: true, value: { results } })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  cleanup()
  forgetQuotesInMemory()
  localStorage.clear()
  resetToasts()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the page around the comments', () => {
  /** The declarations of the rule whose selector list is `selector`, from the stylesheet as written. */
  const rule = (selector: string): string => {
    // A Windows checkout may have CRLF line endings: the selectors are matched with LF.
    const css = readFileSync(join(process.cwd(), 'src/renderer/session/quote-comments.css'), 'utf8').replace(/\r\n/g, '\n')
    const found = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)
    if (found === null) throw new Error(`no rule ${selector}`)
    return found[1]!
  }

  it('while idle puts only its live region into the page, fixed at the top left, so the page keeps its size', () => {
    const { container } = render(<Harness />)
    const outside = [...document.body.children].filter((element) => element !== container)
    expect(outside.map((element) => element.className)).toEqual(['w-qsr'])
    // Absolute, it stood under the 100 %-high root and gave the window a scrollbar 15 px wide (Windows).
    const live = rule('.w-qsr')
    expect(live).toMatch(/position:\s*fixed;/)
    expect(live).toMatch(/top:\s*0;/)
    expect(live).toMatch(/left:\s*0;/)
  })

  it('what floats over the transcript is fixed too: none of it adds to the page’s size', () => {
    // The menu, the popover and the card are popups of the kit (worfy-ui-kit tickets 10 and 12): Base UI's
    // positioner places them, the menu's with `position: fixed`.
    expect(rule('.w-qfab')).toMatch(/position:\s*fixed;/)
    expect(rule('.w-qmenu')).not.toMatch(/position:|z-index:/)
  })

  it('the button next to a selection is on the scale of layers, under the card and the popover of a comment', () => {
    expect(rule('.w-qfab')).toMatch(/z-index:\s*var\(--z-panel\);/)
    expect(LAYERS.panel).toBeLessThan(LAYERS.popover)
  })
})

describe('the button next to a selection', () => {
  it('offers «Comment ⇧⌘M» for text inside one agent message', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    const button = await screen.findByTestId('quote-button')
    expect(button.textContent).toContain('Comment')
    expect(button.textContent).toContain('⇧⌘M')
  })

  // worfy-polish ticket 530: one press, one action — what lies behind (Focus mode, the ADR panel) leaves a taken Esc alone.
  it('Esc takes the button away and is spent; one somebody took, or one that drops the words of an input method, leaves the button', async () => {
    render(<Harness />)
    vi.spyOn(screen.getByTestId('log'), 'clientHeight', 'get').mockReturnValue(400)
    select('m1#0', 'the lint step')
    await screen.findByTestId('quote-button')
    const esc = (init: KeyboardEventInit = {}): KeyboardEvent => new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init })
    const taken = esc()
    taken.preventDefault()
    act(() => void document.body.dispatchEvent(taken))
    act(() => void document.body.dispatchEvent(esc({ isComposing: true })))
    expect(screen.queryByTestId('quote-button')).not.toBeNull()
    const own = esc()
    act(() => void document.body.dispatchEvent(own))
    expect(screen.queryByTestId('quote-button')).toBeNull()
    expect(own.defaultPrevented).toBe(true)
    const free = esc()
    act(() => void document.body.dispatchEvent(free))
    expect(free.defaultPrevented).toBe(false)
  })

  it('says to select inside one message when the selection spans two', async () => {
    render(<Harness />)
    select('m1#0', 'fast.', 'm2#0', 'The test')
    expect((await screen.findByTestId('quote-button')).textContent).toBe('Select inside one message to comment')
  })

  it('over an unsent comment says «Overlaps a comment · Open it» and opens that comment', async () => {
    render(<Harness />)
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    select('m1#0', 'lint step is')
    const button = await screen.findByTestId('quote-button')
    expect(button.textContent).toBe('Overlaps a comment · Open it')
    fireEvent.click(button)
    const popover = await screen.findByTestId('quote-popover')
    expect(within(popover).getByText('Edit comment')).toBeTruthy()
    const field = within(popover).getByTestId('quote-popover-text') as HTMLTextAreaElement
    expect(field.value).toBe('Keep it.')
    // The focus in the field, the caret after its text.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
    expect(document.activeElement).toBe(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([8, 8])
  })

  it('right next to an unsent comment it offers a new comment', async () => {
    render(<Harness />)
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    select('m1#0', ' is fast')
    expect((await screen.findByTestId('quote-button')).textContent).toContain('Comment')
  })

  it('shows nothing where comments cannot be made', async () => {
    render(<Harness refusal="Read-only" />)
    select('m1#0', 'the lint step')
    await new Promise((done) => setTimeout(done, 50))
    expect(screen.queryByTestId('quote-button')).toBeNull()
  })
})

describe('the popover', () => {
  it('shows the quote and the message’s source, saves the comment into the tray', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    expect(within(popover).getByTestId('quote-popover-quote').textContent).toBe('the lint step')
    expect(popover.textContent).toContain('claude · 14:02')
    // Save waits for a text or an image.
    expect((within(popover).getByTestId('quote-popover-save') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Keep it.' } })
    fireEvent.keyDown(within(popover).getByTestId('quote-popover-text'), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
    expect(readQuotes(storeKey).drafts).toMatchObject([{ anchor: 'm1#0', quote: 'the lint step', text: 'Keep it.', messageAt: AT, start: FIRST.indexOf('the lint step') }])
    expect(screen.getByTestId('quote-tray').textContent).toContain('1 comment on this message')
  })

  // worfy-polish 139: Esc in the popover keeps a changed one, the way a click outside does; Cancel discards.
  it('Esc in a changed popover keeps it and its text, asks to save or cancel and shakes it', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const field = within(await screen.findByTestId('quote-popover')).getByTestId('quote-popover-text')
    fireEvent.change(field, { target: { value: 'Not lost.' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    await waitFor(() => expect(screen.getByTestId('quote-popover-error').textContent).toMatch(/^Save \(.+\) or Cancel first\.$/))
    const shown = screen.getByTestId('quote-popover')
    expect((within(shown).getByTestId('quote-popover-text') as HTMLTextAreaElement).value).toBe('Not lost.')
    await waitFor(() => expect(shown.classList.contains('w-qpop--shake')).toBe(true))
    expect(readQuotes(storeKey).drafts).toEqual([])
  })

  it('Esc in an unchanged popover closes it', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    fireEvent.keyDown(within(await screen.findByTestId('quote-popover')).getByTestId('quote-popover-text'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
    expect(readQuotes(storeKey).drafts).toEqual([])
  })

  it('Cancel closes a changed popover: nothing is kept', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Not this.' } })
    fireEvent.click(within(popover).getByTestId('quote-popover-cancel'))
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
    expect(readQuotes(storeKey).drafts).toEqual([])
  })

  // An image alone changes a popover too: Esc keeps a new comment that has only an image, and the image with it.
  it('Esc in a popover changed by an image alone keeps it and the image, and asks to save or cancel', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-file'), { target: { files: [new File(['x'], 'only.png', { type: 'image/png' })] } })
    await waitFor(() => expect(within(popover).getAllByTestId('quote-popover-image')).toHaveLength(1))
    fireEvent.keyDown(within(popover).getByTestId('quote-popover-text'), { key: 'Escape' })
    await waitFor(() => expect(screen.getByTestId('quote-popover-error').textContent).toMatch(/^Save \(.+\) or Cancel first\.$/))
    expect(within(screen.getByTestId('quote-popover')).getAllByTestId('quote-popover-image')).toHaveLength(1)
    expect(readQuotes(storeKey).drafts).toEqual([])
  })

  it('a paste of plain text into the field is left to the field: only images are taken from the clipboard', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const field = within(await screen.findByTestId('quote-popover')).getByTestId('quote-popover-text')
    // fireEvent returns false when a handler cancelled the default: the text would not reach the field.
    expect(fireEvent.paste(field, { clipboardData: { files: [] } })).toBe(true)
    expect(attached).toEqual([])
  })

  it('takes images by the file picker, at most 3 per comment, and a comment of images alone', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    const files = ['a.png', 'b.png', 'c.png', 'd.png'].map((name) => new File(['x'], name, { type: 'image/png' }))
    fireEvent.change(within(popover).getByTestId('quote-popover-file'), { target: { files } })
    await waitFor(() => expect(within(popover).getAllByTestId('quote-popover-image')).toHaveLength(3))
    expect(attached.map((each) => each.name)).toEqual(['a.png', 'b.png', 'c.png'])
    expect(within(popover).getByTestId('quote-popover-error').textContent).toBe('Up to 3 images per comment.')
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
    expect(readQuotes(storeKey).drafts[0]?.images.map((each) => each.name)).toEqual(['a.png', 'b.png', 'c.png'])
  })

  it('has main keep each image: the comment names it by the sha256 of its bytes, and no bytes go into the storage', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-file'), { target: { files: [new File(['x'], 'shot.png', { type: 'image/png' })] } })
    await waitFor(() => expect(within(popover).getAllByTestId('quote-popover-image')).toHaveLength(1))
    expect(attached).toEqual([{ name: 'shot.png', kind: 'pasted', keep: true }])
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
    expect(readQuotes(storeKey).drafts[0]?.images).toEqual([keptImage('shot.png')])
    expect(imageDataOf(refOf('shot.png'))).toBe(bytesOf('shot.png'))
    flushQuotes()
    expect(localStorage.getItem(`worfy.quotes:${storeKey}`)).not.toContain(bytesOf('shot.png'))
  })

  it('Save while an image is still being read keeps the popover and asks to wait: the image is not lost', async () => {
    // main's copy of the image is held until the test lets it go; the rest answers as the common stub does.
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: unknown) => Promise<unknown> }
    const common = bridge.invoke
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    bridge.invoke = (channel, input) => (channel === 'agent.attach' ? held.then(() => common(channel, input)) : common(channel, input))
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-file'), { target: { files: [new File(['x'], 'slow.png', { type: 'image/png' })] } })
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'x' } })
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    await waitFor(() => expect(within(popover).getByTestId('quote-popover-error').textContent).toBe('Wait for the images to be read.'))
    expect(screen.getByTestId('quote-popover')).toBe(popover)
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    expect(readQuotes(storeKey).drafts).toEqual([])
    // The image read, Save keeps the comment with it.
    await act(async () => release())
    await waitFor(() => expect(within(popover).getAllByTestId('quote-popover-image')).toHaveLength(1))
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
    expect(readQuotes(storeKey).drafts).toMatchObject([{ text: 'x', images: [keptImage('slow.png')] }])
  })

  it('counts the images of the other comments in the tray against the 10 of a message', async () => {
    const others: QuoteComment[] = Array.from({ length: 2 }, (_, index): QuoteComment => ({
      id: `o${index}`,
      anchor: 'm2#0',
      start: index * 4,
      end: index * 4 + 3,
      quote: SECOND.slice(index * 4, index * 4 + 3),
      text: '',
      images: [0, 1, 2].map((each) => keptImage(`o${index}-${each}.png`)),
      messageAt: null,
      at: index,
    }))
    // The images of a comment on code count too: they go in the same message.
    others.push({ kind: 'code', id: 'o2', path: 'src/a.ts', repository: '/repo', side: 'new', startLine: 1, endLine: 1, code: 'x', commit: null, subject: { kind: 'ticket', epic: 'e', number: '01' }, worktree: 'w', branch: 'b', text: '', images: [0, 1, 2].map((each) => keptImage(`o2-${each}.png`)), at: 2 })
    for (const each of others) addDraft(storeKey, each)
    expect(others.flatMap((each) => each.images)).toHaveLength(9)
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-file'), { target: { files: ['a.png', 'b.png'].map((name) => new File(['x'], name, { type: 'image/png' })) } })
    await waitFor(() => expect(within(popover).getAllByTestId('quote-popover-image')).toHaveLength(1))
    expect(within(popover).getByTestId('quote-popover-error').textContent).toBe('Up to 10 images per message.')
  })

  it('takes a pasted image', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.paste(within(popover).getByTestId('quote-popover-text'), { clipboardData: { files: [new File(['x'], 'pasted.png', { type: 'image/png' })], getData: () => '' } })
    await waitFor(() => expect(within(popover).getAllByTestId('quote-popover-image')).toHaveLength(1))
  })

  it('leaves the text of copied cells to the field, though a picture of them is beside it (worfy-polish ticket 432)', async () => {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const field = within(await screen.findByTestId('quote-popover')).getByTestId('quote-popover-text')
    const cells = { files: [new File(['x'], 'image.png', { type: 'image/png' })], getData: (type: string) => (type === 'text/plain' ? 'North\t120\n' : '') }
    expect(fireEvent.paste(field, { clipboardData: cells })).toBe(true)
    expect(attached).toEqual([])
  })
})

describe('a popover whose Session is out of sight (worfy-polish ticket 359)', () => {
  it('gets the image read meanwhile; the Session on screen does not', async () => {
    const own = storeKey
    const { rerender } = render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Like this' } })
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const answer = bridge.invoke as (channel: string, input: unknown) => Promise<unknown>
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    bridge.invoke = ((channel: string, input: unknown) => held.then(() => answer(channel, input))) as typeof bridge.invoke
    fireEvent.paste(within(popover).getByTestId('quote-popover-text'), { clipboardData: { files: [new File(['x'], 'shot.png', { type: 'image/png' })], items: [], getData: () => '' } })
    storeKey = `${own}-other`
    rerender(<Harness />)
    expect(screen.queryByTestId('quote-popover')).toBeNull()
    await act(async () => release())
    // Read while the other Session is on screen, however long the reading takes: Save refuses before its end.
    await waitFor(() => expect(quotePopover(own)).toMatchObject({ reading: 0, images: [{ name: 'shot.png' }] }))
    storeKey = own
    rerender(<Harness />)
    fireEvent.click(await screen.findByTestId('quote-popover-save'))
    expect(readQuotes(own).drafts).toMatchObject([{ text: 'Like this', images: [{ name: 'shot.png' }] }])
    expect(readQuotes(`${own}-other`).drafts).toEqual([])
  })

  it('an edit whose comment went meanwhile is not lost: Save says so, and the next one adds the text as a new comment', async () => {
    render(<Harness />)
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    // The same words again: the button opens the comment there is.
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Keep it, and time it.' } })
    const [saved] = readQuotes(storeKey).drafts
    // As Changes does when its Send takes the comments of this Session.
    act(() => markPending(storeKey, { id: 'r1', message: 'sent', at: Date.now(), comments: [saved!] }))
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    expect(popover.textContent).toContain('already sent or deleted')
    expect(readQuotes(storeKey).drafts).toEqual([])
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    expect(readQuotes(storeKey).drafts.map((each) => each.text)).toEqual(['Keep it, and time it.'])
    expect(readQuotes(storeKey).drafts[0]!.id).not.toBe(saved!.id)
  })
})

describe('the popover and the card on the kit (worfy-ui-kit ticket 10)', () => {
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
  /** A pointer press as a browser sends it: the kit hears a press outside by its pointerdown. */
  function press(element: Element): void {
    fireEvent.pointerDown(element, { button: 0, pointerType: 'mouse' })
    fireEvent.mouseDown(element, { button: 0 })
    fireEvent.pointerUp(element, { button: 0, pointerType: 'mouse' })
    fireEvent.mouseUp(element, { button: 0 })
    fireEvent.click(element, { button: 0 })
  }

  async function openPopover(): Promise<HTMLElement> {
    render(<Harness />)
    select('m1#0', 'the lint step')
    fireEvent.click(await screen.findByTestId('quote-button'))
    await settle()
    return screen.getByRole('dialog', { name: 'Comment on the quote' })
  }

  it('the popover is a named dialog with the focus in its field; a press outside closes it unchanged', async () => {
    const popover = await openPopover()
    expect(popover.getAttribute('data-testid')).toBe('quote-popover')
    expect(document.activeElement).toBe(within(popover).getByTestId('quote-popover-text'))
    press(screen.getByTestId('log'))
    await settle()
    expect(screen.queryByTestId('quote-popover')).toBeNull()
  })

  it('with a text written, a press outside keeps it open and asks to save or cancel; a blur of the window keeps it too', async () => {
    const popover = await openPopover()
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Not lost.' } })
    press(screen.getByTestId('log'))
    await settle()
    expect(screen.getByTestId('quote-popover-error').textContent).toMatch(/^Save \(.+\) or Cancel first\.$/)
    await act(async () => {
      window.dispatchEvent(new Event('blur'))
    })
    await settle()
    expect((within(screen.getByTestId('quote-popover')).getByTestId('quote-popover-text') as HTMLTextAreaElement).value).toBe('Not lost.')
  })

  it('Tab and Shift+Tab go round the field and the buttons of the popover', async () => {
    const popover = await openPopover()
    const field = within(popover).getByTestId('quote-popover-text')
    fireEvent.change(field, { target: { value: 'Keep it.' } })
    act(() => field.focus())
    const pressed = fireEvent.keyDown(field, { key: 'Tab', shiftKey: true })
    expect(pressed).toBe(false)
    expect(document.activeElement).toBe(within(popover).getByTestId('quote-popover-save'))
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
    expect(document.activeElement).toBe(field)
  })

  it('unchanged, a blur of the window keeps it and its file input: «Attach image» opens the system\'s file picker, which takes the focus of the window', async () => {
    const popover = await openPopover()
    const chooser = within(popover).getByTestId('quote-popover-file')
    await act(async () => {
      window.dispatchEvent(new Event('blur'))
    })
    await settle()
    expect(screen.getByTestId('quote-popover')).toBe(popover)
    expect(chooser.isConnected).toBe(true)
    // The picker's answer still lands in the popover.
    fireEvent.change(chooser, { target: { files: [new File(['x'], 'shot.png', { type: 'image/png' })] } })
    await waitFor(() => expect(within(popover).getAllByTestId('quote-popover-image')).toHaveLength(1))
  })

  it('with a text written, an Esc pressed outside it asks to save or cancel and shakes it; the text stays', async () => {
    const popover = await openPopover()
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Not lost.' } })
    const outside = document.createElement('textarea')
    document.body.append(outside)
    try {
      act(() => outside.focus())
      await settle()
      act(() => {
        outside.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      await settle()
      const shown = screen.getByTestId('quote-popover')
      expect((within(shown).getByTestId('quote-popover-text') as HTMLTextAreaElement).value).toBe('Not lost.')
      expect(within(shown).getByTestId('quote-popover-error').textContent).toMatch(/^Save \(.+\) or Cancel first\.$/)
      expect(shown.classList.contains('w-qpop--shake')).toBe(true)
    } finally {
      outside.remove()
    }
  })

  it('unchanged, an Esc pressed outside it closes it, as a press outside does', async () => {
    await openPopover()
    act(() => {
      document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    await settle()
    expect(screen.queryByTestId('quote-popover')).toBeNull()
  })

  it('the card of a comment is a dialog named Comment placed against the light; the pointer on it keeps it, leaving it and Esc close it', async () => {
    const { HoverCard } = await import('../../src/renderer/session/QuoteCommentParts')
    const comment = { id: 'c1', anchor: 'm1#0', start: 0, end: 4, quote: 'the lint step', messageAt: AT, text: 'Keep it.', images: [], createdAt: 1 } as unknown as QuoteComment
    const onEnter = vi.fn()
    const onLeave = vi.fn()
    const onEdit = vi.fn()
    render(<HoverCard rect={new DOMRect(40, 60, 120, 16)} comment={comment} sent={null} onEnter={onEnter} onLeave={onLeave} onEdit={onEdit} onDelete={() => undefined} onReply={() => undefined} />)
    await settle()
    const card = screen.getByRole('dialog', { name: 'Comment' })
    expect(card.getAttribute('data-testid')).toBe('quote-card')
    expect(card.textContent).toContain('Keep it.')
    fireEvent.mouseEnter(card)
    expect(onEnter).toHaveBeenCalledTimes(1)
    fireEvent.click(within(card).getByTestId('quote-card-edit'))
    expect(onEdit).toHaveBeenCalledTimes(1)
    fireEvent.mouseLeave(card)
    expect(onLeave).toHaveBeenCalledTimes(1)
    act(() => {
      document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    await settle()
    expect(onLeave).toHaveBeenCalledTimes(2)
  })

  it('the card of a sent comment shows the text it went with, not «Image only»', async () => {
    const { HoverCard } = await import('../../src/renderer/session/QuoteCommentParts')
    const sent = { id: 'q1', round: 'r1', anchor: 'm1#0', start: 0, end: 4, quote: 'the lint step', text: 'Check the lint step', images: 0, number: 1 }
    render(<HoverCard rect={new DOMRect(40, 60, 120, 16)} comment={null} sent={sent} onEnter={() => undefined} onLeave={() => undefined} onEdit={() => undefined} onDelete={() => undefined} onReply={() => undefined} />)
    await settle()
    const card = screen.getByRole('dialog', { name: 'Comment' })
    expect(card.getAttribute('data-testid')).toBe('quote-card')
    expect(card.textContent).toContain('Check the lint step')
    expect(card.textContent).not.toContain('Image only')
  })
})

describe('the tray above the input field', () => {
  it('lists the comments in text order, «N comments on M messages»; × removes one, Clear removes all, with Undo', async () => {
    render(<Harness />)
    await commentOn('m2#0', 'slow', 'Why slow?')
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    const tray = screen.getByTestId('quote-tray')
    expect(tray.textContent).toContain('2 comments on 2 messages')
    expect(within(tray).getAllByTestId('quote-chip').map((chip) => chip.textContent)).toEqual(['1«the lint step»×', '2«slow»×'])
    fireEvent.click(within(tray).getAllByTestId('quote-chip-remove')[0]!)
    expect(within(screen.getByTestId('quote-tray')).getAllByTestId('quote-chip')).toHaveLength(1)
    const undo = toasts.getState().toasts.find((toast) => toast.testId === 'quote-undo-toast')
    expect(undo?.text).toBe('Comment deleted')
    act(() => undo?.kind === 'action' && undo.actions[0]?.run())
    expect(within(screen.getByTestId('quote-tray')).getAllByTestId('quote-chip')).toHaveLength(2)
    fireEvent.click(screen.getByTestId('quote-tray-clear'))
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    expect(toasts.getState().toasts.find((toast) => toast.testId === 'quote-undo-toast')?.text).toBe('2 comments cleared')
  })
})

describe('comments on lines of code in the tray (worfy-changes-view ticket 04)', () => {
  const onCode = (id: string, fields: Partial<CodeComment> = {}): CodeComment => ({
    kind: 'code',
    id,
    path: 'src/main/changes/git.ts',
    repository: '/repo',
    side: 'new',
    startLine: 11,
    endLine: 11,
    code: 'const READ_ONLY = 1',
    commit: null,
    subject: { kind: 'ticket', epic: 'worfy-changes-view', number: '03' },
    worktree: '.claude/worktrees/03',
    branch: 'worfy-changes-view/03',
    text: 'Why?',
    images: [],
    at: 1,
    ...fields,
  })

  it('counts them «N comments · M on code», lists them after the comments on messages as `path:lines`, and sends them in the same round', async () => {
    render(<Harness />)
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    act(() => {
      addDraft(storeKey, onCode('k2', { path: 'src/renderer/changes/DiffPane.tsx', startLine: 40, endLine: 44, code: 'a\nb\nc\nd\ne' }))
      addDraft(storeKey, onCode('k1'))
    })
    const tray = screen.getByTestId('quote-tray')
    expect(tray.textContent).toContain('3 comments · 2 on code — sent together with your text')
    expect(within(tray).getAllByTestId('quote-chip').map((chip) => chip.textContent)).toEqual(['1«the lint step»×', '2src/main/changes/git.ts:11×', '3src/renderer/changes/DiffPane.tsx:40–44×'])
    expect(within(tray).getAllByTestId('quote-chip-code')).toHaveLength(2)
    expect(seen.current!.count).toBe(3)
    const composed = await seen.current!.compose({ text: 'Fix both.', attachments: [] })
    if ('error' in composed) throw new Error(composed.error)
    expect(composed.round.map((each) => each.kind ?? 'quote')).toEqual(['quote', 'code', 'code'])
    expect(composed.message.text).toContain('Comments on lines of the diff (2), worktree .claude/worktrees/03, branch worfy-changes-view/03:\n\n1. src/main/changes/git.ts:11 (new side, uncommitted)\n   > const READ_ONLY = 1\n   Why?')
    act(() => seen.current!.sent(composed.round, composed.message.text))
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    expect(readQuotes(storeKey).pending[0]?.comments).toHaveLength(3)
    // × on a chip of code removes it as it removes a quote's.
    act(() => addDraft(storeKey, onCode('k3')))
    fireEvent.click(within(screen.getByTestId('quote-tray')).getByTestId('quote-chip-remove'))
    expect(screen.queryByTestId('quote-tray')).toBeNull()
  })

  it('«Back to drafts» puts the comments on code of a waiting round back in the tray with the quotes', async () => {
    render(<Harness />)
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    act(() => {
      addDraft(storeKey, onCode('k1'))
    })
    const composed = await seen.current!.compose({ text: 'Fix it.', attachments: [] })
    if ('error' in composed) throw new Error(composed.error)
    act(() => seen.current!.sent(composed.round, composed.message.text))
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    fireEvent.click(screen.getByTestId('quote-waiting-back'))
    const tray = screen.getByTestId('quote-tray')
    expect(tray.textContent).toContain('2 comments · 1 on code')
    expect(within(tray).getAllByTestId('quote-chip-code')).toHaveLength(1)
    expect(readQuotes(storeKey).drafts.map((each) => each.id)).toContain('k1')
  })

  it('a tray of comments on code alone counts them on code', () => {
    render(<Harness />)
    act(() => addDraft(storeKey, onCode('k1')))
    expect(screen.getByTestId('quote-tray').textContent).toContain('1 comment · 1 on code')
  })
})

describe('sending a round', () => {
  /** Two comments, composed and sent: the round waits for its prompt. */
  async function sendRound(field = 'Thanks.') {
    const view = render(<Harness />)
    await commentOn('m2#0', 'slow', 'Why slow?')
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    const composed = await seen.current!.compose({ text: field, attachments: [] })
    if ('error' in composed) throw new Error(composed.error)
    act(() => seen.current!.sent(composed.round, composed.message.text))
    return { ...view, text: composed.message.text }
  }

  it('composes one message: the comments in text order, then the field’s text; they leave the tray and stay sent once its prompt came', async () => {
    const { rerender, text } = await sendRound()
    expect(text).toBe(
      ['Comments on parts of your messages (2):', '', '1. > «the lint step» (your message 14:02)', '   Keep it.', '', '2. > «slow» (your message)', '   Why slow?', '', 'General:', 'Thanks.'].join('\n'),
    )
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    expect(readQuotes(storeKey).pending).toHaveLength(1)
    expect(readQuotes(storeKey).sent).toEqual([])
    // An older prompt with the same text is not this round's.
    rerender(<Harness prompts={[{ text, at: 1 }]} />)
    expect(readQuotes(storeKey).pending).toHaveLength(1)
    rerender(<Harness prompts={[{ text, at: Date.now() }]} />)
    const state = readQuotes(storeKey)
    expect(state.pending).toEqual([])
    expect(state.rounds.map((each) => each.message)).toEqual([text])
    expect(state.sent.map((each) => [each.quote, each.number])).toEqual([
      ['the lint step', 1],
      ['slow', 2],
    ])
    // The sent quotes tell the bubble of that message its blocks, in a Codex transcript too.
    expect(seen.current!.sentQuotes.sentIn(text)?.get(1)?.quote).toBe('the lint step')
    expect(seen.current!.sentQuotes.sentIn(`${text}\n\nAttached images: shot.png`)?.get(2)?.quote).toBe('slow')
    // Over a sent quote a new comment may be made: a new round.
    select('m1#0', 'the lint step')
    expect((await screen.findByTestId('quote-button')).textContent).toContain('Comment')
  })

  it('goes back to the tray, with a notice, when the user removes its message from this Session’s queue', async () => {
    const { text } = await sendRound()
    // Another Session's queue is not this round's.
    act(() => queuedMessageRemoved('other-1', text))
    expect(readQuotes(storeKey).pending).toHaveLength(1)
    // The queue lists a message with its attachment lines (queue.ts, snapshot).
    act(() => queuedMessageRemoved('live-1', messageText(text, [imageAttachment('shot.png')])))
    expect(readQuotes(storeKey).pending).toEqual([])
    expect(readQuotes(storeKey).sent).toEqual([])
    expect(readQuotes(storeKey).drafts.map((each) => each.text).sort()).toEqual(['Keep it.', 'Why slow?'])
    expect(screen.getByTestId('quote-tray').textContent).toContain('2 comments on 2 messages')
    expect(toasts.getState().toasts.find((toast) => toast.testId === 'quote-back-toast')?.text).toBe('The message left the queue unsent: 2 comments back in the tray')
  })

  it('keeps waiting when the queue empties without a removal (Start now keeps it aside), and is sent once when it goes later', async () => {
    const { rerender, text } = await sendRound()
    vi.useFakeTimers()
    // The window sees an empty queue: no prompt, no removal. Nothing goes back to the tray.
    rerender(<Harness prompts={[]} />)
    act(() => vi.advanceTimersByTime(60_000))
    expect(readQuotes(storeKey).pending).toHaveLength(1)
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    expect(toasts.getState().toasts.find((toast) => toast.testId === 'quote-back-toast')).toBeUndefined()
    // «Send queued» in the person's Session sends it.
    rerender(<Harness prompts={[{ text, at: Date.now() }]} />)
    expect(readQuotes(storeKey).pending).toEqual([])
    expect(readQuotes(storeKey).sent).toHaveLength(2)
    expect(readQuotes(storeKey).drafts).toEqual([])
  })

  it('a waiting round shows «Waiting to send · N comments» above the input field, and the line goes once its prompt came', async () => {
    const { rerender, text } = await sendRound()
    const line = screen.getByTestId('quote-waiting')
    expect(line.textContent).toBe('Waiting to send · 2 commentsBack to drafts')
    expect(within(screen.getByTestId('above-field')).getByTestId('quote-waiting')).toBe(line)
    rerender(<Harness prompts={[{ text, at: Date.now() }]} />)
    expect(screen.queryByTestId('quote-waiting')).toBeNull()
  })

  it('«Back to drafts» puts the comments of a waiting round back in the tray as they were', async () => {
    await sendRound()
    const before = readQuotes(storeKey).pending[0]!.comments
    fireEvent.click(screen.getByTestId('quote-waiting-back'))
    expect(screen.queryByTestId('quote-waiting')).toBeNull()
    expect(readQuotes(storeKey).pending).toEqual([])
    expect(readQuotes(storeKey).sent).toEqual([])
    expect([...readQuotes(storeKey).drafts].sort((a, b) => a.id.localeCompare(b.id))).toEqual([...before].sort((a, b) => a.id.localeCompare(b.id)))
    expect(screen.getByTestId('quote-tray').textContent).toContain('2 comments on 2 messages')
  })

  it('a prompt that comes after «Back to drafts» marks nothing sent and duplicates nothing', async () => {
    const { rerender, text } = await sendRound()
    fireEvent.click(screen.getByTestId('quote-waiting-back'))
    rerender(<Harness prompts={[{ text, at: Date.now() }]} />)
    const state = readQuotes(storeKey)
    expect(state.sent).toEqual([])
    expect(state.rounds).toEqual([])
    expect(state.pending).toEqual([])
    expect(state.drafts.map((each) => each.text).sort()).toEqual(['Keep it.', 'Why slow?'])
    expect(within(screen.getByTestId('quote-tray')).getAllByTestId('quote-chip')).toHaveLength(2)
    // A removal heard later finds no waiting round either.
    act(() => queuedMessageRemoved('live-1', text))
    expect(readQuotes(storeKey).drafts).toHaveLength(2)
  })

  it('after a restart keeps waiting while the transcript read from its tail shows no prompt of it', async () => {
    await sendRound()
    cleanup()
    forgetQuotesInMemory()
    vi.useFakeTimers()
    render(<Harness prompts={[{ text: 'another message', at: Date.now() }]} />)
    act(() => vi.advanceTimersByTime(60_000))
    expect(readQuotes(storeKey).pending).toHaveLength(1)
    expect(readQuotes(storeKey).drafts).toEqual([])
    expect(screen.queryByTestId('quote-tray')).toBeNull()
  })

  describe('in the window of a Linked machine, whose transcript has the times of its own clock (worfy-polish ticket 523)', () => {
    const BEHIND = 5 * 60_000
    beforeEach(() => globalThis.history.replaceState(null, '', '/?machine=pc'))
    afterEach(() => globalThis.history.replaceState(null, '', '/'))

    it('its clock is five minutes behind: the round is sent once its prompt is in the transcript read after a restart', async () => {
      const { text } = await sendRound()
      cleanup()
      flushQuotes()
      forgetQuotesInMemory()
      render(<Harness prompts={[{ text: 'another message', at: Date.now() }]} />)
      expect(readQuotes(storeKey).pending).toHaveLength(1)
      cleanup()
      render(<Harness prompts={[{ text, at: Date.now() - BEHIND }]} />)
      expect(readQuotes(storeKey).pending).toEqual([])
      expect(readQuotes(storeKey).rounds.map((each) => each.message)).toEqual([text])
    })

    it('an earlier message with the same text is not its prompt, its clock ahead or not; the next one is', async () => {
      const first = await sendRound()
      const earlier = { text: first.text, at: Date.now() + BEHIND }
      first.rerender(<Harness prompts={[earlier]} />)
      expect(readQuotes(storeKey).pending).toEqual([])
      act(() => forgetQuotesInMemory())
      localStorage.clear()
      cleanup()
      // The same comments once more, the earlier message in the transcript.
      render(<Harness prompts={[earlier]} />)
      await commentOn('m2#0', 'slow', 'Why slow?')
      await commentOn('m1#0', 'the lint step', 'Keep it.')
      const composed = await seen.current!.compose({ text: 'Thanks.', attachments: [] })
      if ('error' in composed) throw new Error(composed.error)
      act(() => seen.current!.sent(composed.round, composed.message.text))
      expect(composed.message.text).toBe(first.text)
      expect(readQuotes(storeKey).pending).toHaveLength(1)
      cleanup()
      flushQuotes()
      forgetQuotesInMemory()
      const { rerender } = render(<Harness prompts={[earlier]} />)
      expect(readQuotes(storeKey).pending).toHaveLength(1)
      rerender(<Harness prompts={[earlier, { text: first.text, at: Date.now() - BEHIND }]} />)
      expect(readQuotes(storeKey).pending).toEqual([])
    })

    it('the prompt that comes before the answer of Send is its prompt', async () => {
      const { rerender } = render(<Harness />)
      await commentOn('m2#0', 'slow', 'Why slow?')
      const composed = await seen.current!.compose({ text: '', attachments: [] })
      if ('error' in composed) throw new Error(composed.error)
      rerender(<Harness prompts={[{ text: composed.message.text, at: Date.now() }]} />)
      act(() => seen.current!.sent(composed.round, composed.message.text))
      expect(readQuotes(storeKey).pending).toEqual([])
    })
  })

  it('a Codex round with images is sent after a restart: its prompt keeps the attachment lines', async () => {
    const { text } = await sendRound()
    cleanup()
    forgetQuotesInMemory()
    // A Codex transcript keeps the line naming the images at the end of the text (codex/history.ts).
    render(<Harness prompts={[{ text: messageText(text, [imageAttachment('shot.png')]), at: null }]} />)
    expect(readQuotes(storeKey).pending).toEqual([])
    expect(readQuotes(storeKey).sent.map((each) => each.quote)).toEqual(['the lint step', 'slow'])
    expect(readQuotes(storeKey).drafts).toEqual([])
  })

  it('reads back from main the images of comments this window did not read (after a restart), and refuses one main no longer has', async () => {
    keptByMain.set(refOf('kept.png'), bytesOf('kept.png'))
    keptByMain.set(refOf('code.png'), bytesOf('code.png'))
    addDraft(storeKey, { id: 'k', anchor: 'm1#0', start: 0, end: 3, quote: 'The', text: '', images: [keptImage('kept.png')], messageAt: null, at: 1 })
    // A comment on code names its images the same way: they are read back too.
    addDraft(storeKey, { kind: 'code', id: 'c', path: 'src/a.ts', repository: '/repo', side: 'new', startLine: 1, endLine: 1, code: 'x', commit: null, subject: { kind: 'ticket', epic: 'e', number: '01' }, worktree: 'w', branch: 'b', text: '', images: [keptImage('code.png')], at: 1 })
    render(<Harness />)
    const composed = await seen.current!.compose({ text: '', attachments: [] })
    if ('error' in composed) throw new Error(composed.error)
    expect(attached).toEqual([
      { name: 'kept.png', kind: 'kept', keep: false },
      { name: 'code.png', kind: 'kept', keep: false },
    ])
    expect(composed.message.attachments).toEqual([
      { kind: 'image', name: 'kept.png', mediaType: 'image/png', size: 3, data: bytesOf('kept.png') },
      { kind: 'image', name: 'code.png', mediaType: 'image/png', size: 3, data: bytesOf('code.png') },
    ])
    addDraft(storeKey, { id: 'l', anchor: 'm2#0', start: 0, end: 3, quote: 'The', text: '', images: [keptImage('lost.png')], messageAt: null, at: 2 })
    await waitFor(() => expect(readQuotes(storeKey).drafts).toHaveLength(3))
    expect(await seen.current!.compose({ text: '', attachments: [] })).toEqual({ error: 'lost.png is no longer kept: attach it again' })
  })

  it('refuses a slash command in the field while there are comments', async () => {
    render(<Harness />)
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    expect(await seen.current!.compose({ text: '/compact', attachments: [] })).toEqual({ error: 'A command goes alone: send it without comments, or clear the comments first' })
  })

  it('with no comments the field’s message goes as it is', async () => {
    render(<Harness />)
    const message = { text: 'plain', attachments: [] }
    expect(await seen.current!.compose(message)).toEqual({ message, round: [] })
  })
})

describe('a storage that refuses the comments', () => {
  it('tells the user they stay in this window only', async () => {
    const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<Harness />)
    await commentOn('m1#0', 'the lint step', 'Keep it.')
    act(() => flushQuotes())
    expect(toasts.getState().toasts.find((toast) => toast.testId === 'quote-store-error-toast')?.text).toBe('Comments could not be saved: they stay in this window until it closes')
    quota.mockRestore()
  })
})

describe('the bubble of a sent message', () => {
  const sentText = agentText(
    [
      { quote: 'the lint step', text: 'Keep it.', images: 1, time: '14:02' },
      { quote: 'slow', text: '', images: 1, time: null },
    ],
    'Thanks.',
  )
  const images = [
    { kind: 'image' as const, name: 'one.png', mediaType: 'image/png' as const, ref: null },
    { kind: 'image' as const, name: 'two.png', mediaType: 'image/png' as const, ref: null },
    { kind: 'file' as const, name: 'notes.txt', ext: 'txt', size: 3 },
  ]

  it('draws a block per quote — its source, the quote, the comment and its images — then the general text; the rest under it', () => {
    render(<QuotedPrompt text={sentText} parsed={parseQuoted(sentText)!} attachments={images} assistant="claude" find="f" />)
    const blocks = screen.getAllByTestId('quoted-prompt-block')
    expect(blocks).toHaveLength(2)
    expect(blocks[0]!.textContent).toContain('claude · 14:02')
    expect(within(blocks[0]!).getByTestId('quoted-prompt-quote').textContent).toBe('the lint step')
    expect(within(blocks[0]!).getByTestId('quoted-prompt-comment').textContent).toBe('Keep it.')
    expect(within(blocks[0]!).getAllByTestId(/^message-image/).map((each) => each.getAttribute('title'))).toEqual(['one.png'])
    expect(within(blocks[1]!).queryByTestId('quoted-prompt-comment')).toBeNull()
    expect(within(blocks[1]!).getAllByTestId(/^message-image/).map((each) => each.getAttribute('title'))).toEqual(['two.png'])
    expect(screen.getByTestId('quoted-prompt-general').textContent).toBe('Thanks.')
    expect(screen.getAllByTestId('message-file').map((each) => each.getAttribute('title'))).toEqual(['notes.txt'])
  })

  it('folds a quote past three lines with «Show all», and opens it', () => {
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(80)
    render(<QuotedPrompt text={sentText} parsed={parseQuoted(sentText)!} attachments={[]} assistant="claude" find="f" />)
    const more = screen.getAllByTestId('quoted-prompt-more')[0]!
    expect(more.textContent).toBe('Show all')
    fireEvent.click(more)
    expect(more.textContent).toBe('Show less')
    expect(screen.getAllByTestId('quoted-prompt-quote')[0]!.classList.contains('w-qprompt__quote--open')).toBe(true)
    tall.mockRestore()
  })

  it('shows the whole quote this window sent, though the agent got it cut, and its source leads back to the quote', () => {
    const long = `${'start '.repeat(40)}and the end`
    const text = agentText([{ quote: long, text: 'c', images: 0, time: null }], '')
    const showQuote = vi.fn()
    const sent = { id: 'q1', round: 'r1', anchor: 'm1#0', start: 0, end: long.length, quote: long, text: 'c', images: 0, number: 1 }
    render(
      <SentQuotesContext.Provider value={{ sentIn: (message) => (message === text ? new Map([[1, sent]]) : undefined), showQuote }}>
        <QuotedPrompt text={text} parsed={parseQuoted(text)!} attachments={[]} assistant="claude" find="f" />
      </SentQuotesContext.Provider>,
    )
    expect(parseQuoted(text)!.quotes[0]!.quote).toContain(' … ')
    expect(screen.getByTestId('quoted-prompt-quote').textContent).toBe(long.trim())
    fireEvent.click(screen.getByTestId('quoted-prompt-source'))
    expect(showQuote).toHaveBeenCalledWith('q1')
  })

  it('measures the quote again when the whole quote this window sent replaces the cut one: «Show all» appears (worfy-polish ticket 140)', () => {
    const long = `${'start '.repeat(40)}and the end`
    const text = agentText([{ quote: long, text: 'c', images: 0, time: null }], '')
    const sent = { id: 'q1', round: 'r1', anchor: 'm1#0', start: 0, end: long.length, quote: long, text: 'c', images: 0, number: 1 }
    // Three lines hold 48 px; the quote grows past them only in its whole form.
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return (this.textContent ?? '').length > 200 ? 80 : 40
    })
    const lines = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(48)
    const bubble = (sentIn: (message: string) => Map<number, typeof sent> | undefined) => (
      <SentQuotesContext.Provider value={{ sentIn, showQuote: () => undefined }}>
        <QuotedPrompt text={text} parsed={parseQuoted(text)!} attachments={[]} assistant="claude" find="f" />
      </SentQuotesContext.Provider>
    )
    const { rerender } = render(bubble(() => undefined))
    expect(screen.queryByTestId('quoted-prompt-more')).toBeNull()
    rerender(bubble((message) => (message === text ? new Map([[1, sent]]) : undefined)))
    expect(screen.getByTestId('quoted-prompt-quote').textContent).toBe(long.trim())
    expect(screen.getByTestId('quoted-prompt-more').textContent).toBe('Show all')
    tall.mockRestore()
    lines.mockRestore()
  })

  it('draws a block per comment on code after the quote blocks — its file and lines, the code, the comment and its images — from the text alone', () => {
    const items = agentItems([
      { kind: 'code', id: 'k', path: 'src/renderer/changes/DiffPane.tsx', repository: '/repo', side: 'new', startLine: 40, endLine: 48, code: ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9'].join('\n'), commit: '9f8e7d6aa', subject: { kind: 'ticket', epic: 'e', number: '03' }, worktree: 'w', branch: 'b', text: 'Split it.', images: [keptImage('two.png')], at: 1 },
    ])
    const text = agentText([{ quote: 'the lint step', text: 'Keep it.', images: 1, time: '14:02' }, ...items], 'Thanks.')
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(80)
    render(<QuotedPrompt text={text} parsed={parseQuoted(text)!} attachments={images} assistant="claude" find="f" />)
    expect(screen.getAllByTestId('quoted-prompt-block')).toHaveLength(1)
    const [block] = screen.getAllByTestId('quoted-prompt-code-block')
    expect(block!.textContent).toContain('src/renderer/changes/DiffPane.tsx:40–48')
    expect(within(block!).getByTestId('quoted-prompt-code').textContent).toBe('l1\nl2\nl3\n…\nl8\nl9')
    expect(within(block!).getByTestId('quoted-prompt-comment').textContent).toBe('Split it.')
    expect(within(block!).getAllByTestId(/^message-image/).map((each) => each.getAttribute('title'))).toEqual(['two.png'])
    // An image a comment names stands once: under its comment, not again under the bubble.
    expect(screen.getAllByTestId(/^message-image/).map((each) => each.getAttribute('title'))).toEqual(['one.png', 'two.png'])
    // The code is folded to three lines with «Show all».
    const more = within(block!).getByTestId('quoted-prompt-code-more')
    expect(more.textContent).toBe('Show all')
    fireEvent.click(more)
    expect(within(block!).getByTestId('quoted-prompt-code').classList.contains('w-qprompt__quote--open')).toBe(true)
    tall.mockRestore()
    expect(screen.getAllByTestId('message-file').map((each) => each.getAttribute('title'))).toEqual(['notes.txt'])
    expect(screen.getByTestId('quoted-prompt-general').textContent).toBe('Thanks.')
  })

  it('a bubble with no comment on code draws no code block', () => {
    render(<QuotedPrompt text={sentText} parsed={parseQuoted(sentText)!} attachments={images} assistant="claude" find="f" />)
    expect(screen.queryByTestId('quoted-prompt-code-block')).toBeNull()
  })

  it('the transcript draws a prompt in the round’s format as the quote bubble, after a restart too; other prompts as before', () => {
    const events: AgentEvent[] = [
      { type: 'text', text: FIRST, messageId: 'm1', parentToolUseId: null, synthetic: false },
      { type: 'notice', kind: 'user', text: sentText },
      { type: 'notice', kind: 'user', text: 'plain words' },
    ]
    render(<Transcript events={events} />)
    expect(screen.getAllByTestId('quoted-prompt')).toHaveLength(1)
    expect(screen.getAllByTestId('quoted-prompt-block')).toHaveLength(2)
    expect(screen.getByText('plain words')).toBeTruthy()
    // The agent's text row carries its anchor, so a comment can find its message again.
    expect(screen.getByTestId('transcript-text').querySelector('[data-quote-anchor]')?.getAttribute('data-quote-anchor')).toBe(quoteAnchor('m1', FIRST))
  })

  it('«Go to my reply» finds the prompt of a Codex round, whose text keeps the attachment lines', async () => {
    const codex = messageText(sentText, [imageAttachment('one.png'), imageAttachment('two.png')])
    const events: AgentEvent[] = [
      { type: 'notice', kind: 'user', text: 'plain words' },
      { type: 'notice', kind: 'user', text: codex },
      { type: 'text', text: FIRST, messageId: 'm1', parentToolUseId: null, synthetic: false },
    ]
    const onJump = vi.fn()
    render(<Transcript events={events} jump={{ seq: 1, prompt: sentText }} onJump={onJump} />)
    await waitFor(() => expect(onJump).toHaveBeenCalledTimes(1))
    const [row] = onJump.mock.calls[0] as [HTMLElement]
    expect(row.querySelector('[data-testid="quoted-prompt"]')).not.toBeNull()
  })
})

// worfy-live-blocks ticket 04: a poll in a message folds and opens, and no comment is put on a part of it.
describe('a message with a poll in it', () => {
  const ROUND = 'First the plan is read.\n\n❓ **Q1** - **Storage**: Where do the photos go?\n\n➡️ S3, it survives a move.\n\n---\n\nThen the work starts.'
  const NONE_YET: readonly AgentEvent[] = []
  const SKILL: AgentEvent = { type: 'tool_use', id: 'toolu_skill', name: 'Skill', input: { skill: 'worfy:grilling' }, parentToolUseId: null }
  const ANSWER: AgentEvent = { type: 'notice', kind: 'user', text: 'Answers to your questions (1 of 1):\n\nQ1. Storage: yes, as you advise' }
  const asked = (): AgentEvent[] => [SKILL, { type: 'text', text: ROUND, messageId: `m${key}`, parentToolUseId: null, synthetic: false }]

  function Chat({ events = NONE_YET, withPolls = true }: { events?: readonly AgentEvent[]; withPolls?: boolean }) {
    const log = useRef<HTMLDivElement>(null)
    const polls = usePolls({ events, whole: true, session: withPolls ? storeKey : null, sessionId: 'live-1', refusal: null })
    const layer = useQuoteComments({ storeKey, sessionId: 'live-1', log, assistant: 'claude', refusal: null, prompts: NONE })
    return (
      <PollsContext.Provider value={polls}>
        <Transcript events={events} logRef={log} />
        {layer.overlay}
        {layer.tray}
      </PollsContext.Provider>
    )
  }
  const message = () => document.querySelector<HTMLElement>('[data-quote-anchor]')!
  /** The text node of the page that holds `words`. */
  const holds = (words: string): Text => {
    const walker = document.createTreeWalker(message(), 4)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) if ((node as Text).data.includes(words)) return node as Text
    throw new Error(`no ${words}`)
  }
  const choose = (from: string, to: string, end = holds(to).data.indexOf(to) + to.length) => {
    const range = document.createRange()
    range.setStart(holds(from), holds(from).data.indexOf(from))
    range.setEnd(holds(to), end)
    const chosen = document.getSelection()!
    chosen.removeAllRanges()
    chosen.addRange(range)
    fireEvent.mouseDown(holds(from).parentElement!, { button: 0 })
    fireEvent.mouseUp(holds(from).parentElement!)
  }
  const write = async (words: string, text: string) => {
    choose(words, words)
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: text } })
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
  }
  const drafts = () => readQuotes(storeKey).drafts.map((each) => each as QuoteComment & { start: number; end: number; quote: string })

  afterEach(() => {
    usePollDrafts.setState({}, true)
    flushPolls()
  })

  it('takes comments on the text before and after the poll, which keep their places when it folds and opens', async () => {
    const events = asked()
    const { rerender } = render(<Chat events={events} />)
    await write('the plan', 'Which plan?')
    await write('the work', 'Whose work?')
    const places = () => drafts().map(({ start, end }) => quoteRange(message(), start, end)?.toString())
    expect(drafts().map(({ quote }) => quote)).toEqual(['the plan', 'the work'])
    expect(places()).toEqual(['the plan', 'the work'])
    rerender(<Chat events={[...events, ANSWER]} />)
    expect(screen.getByTestId('poll').dataset.state).toBe('answered')
    expect(places()).toEqual(['the plan', 'the work'])
    fireEvent.click(screen.getByTestId('poll-fold'))
    expect(places()).toEqual(['the plan', 'the work'])
  })

  it('offers no comment on a part of the poll, nor on a selection that runs into it', async () => {
    render(<Chat events={asked()} />)
    const offered = async () => {
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
      return screen.queryByTestId('quote-button') !== null
    }
    choose('the plan', 'the plan')
    expect(await offered()).toBe(true)
    choose('photos', 'photos')
    expect(await offered()).toBe(false)
    choose('the plan', 'photos')
    expect(await offered()).toBe(false)
    choose('photos', 'the work')
    expect(await offered()).toBe(false)
    // Three clicks on the paragraph before the poll: the browser ends the selection at the start of the poll's first text.
    choose('First the', 'Q', 0)
    expect(await offered()).toBe(true)
  })

  it('keeps in the tray a comment made on the round while it was text', () => {
    const events = asked()
    const { rerender } = render(<Chat events={events} withPolls={false} />)
    const text = message().textContent
    const start = text.indexOf('Where do')
    act(() => addDraft(storeKey, { id: 'old', anchor: message().dataset.quoteAnchor!, start, end: start + 'Where do the photos go?'.length, quote: 'Where do the photos go?', text: 'Which photos?', images: [], messageAt: null, at: 1 }))
    rerender(<Chat events={events} />)
    expect(screen.getByTestId('poll')).toBeTruthy()
    expect(screen.getAllByTestId('quote-chip')).toHaveLength(1)
  })
})
