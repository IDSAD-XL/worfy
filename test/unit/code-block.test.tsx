// The Copy button of a code block (worfy-polish ticket 207; src/renderer/markdown/CodeBlock.tsx): the same one in every
// chat, the exact text it copies, the blocks that have none, a streaming answer that keeps its blocks, find and the
// comments on quotes over a block, and the rules of markdown.css that keep the block's size under the pointer.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Profiler, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantWords } from '../../src/renderer/assistant/parts'
import { Markdown } from '../../src/renderer/markdown/Markdown'
import { CommentBody } from '../../src/renderer/pr-inbox/CommentBody'
import { ProductSessionContext } from '../../src/renderer/session/product-session'
import { useQuoteComments } from '../../src/renderer/session/QuoteComments'
import { forgetQuotesInMemory, readQuotes } from '../../src/renderer/session/quote-store'
import { SideQuestions } from '../../src/renderer/session/SideQuestions'
import { useSideQuestions } from '../../src/renderer/session/side-questions'
import { Transcript } from '../../src/renderer/session/Transcript'
import { LineAnswer } from '../../src/renderer/stories/LineQuestion'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { markdownText } from '../../src/shared/markdown/visible-text'

const says = (text: string): AgentEvent => ({ type: 'text', text, messageId: 'm1', parentToolUseId: null, synthetic: false })
const delta = (text: string): AgentEvent => ({ type: 'delta', kind: 'text', text, parentToolUseId: null })
const fence = (code: string, info = '', eol = '\n') => `\`\`\`${info}${eol}${code}${eol}\`\`\``

let written: string[]
let write: (text: string) => Promise<void>
beforeEach(() => {
  written = []
  write = (text) => {
    written.push(text)
    return Promise.resolve()
  }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => write(text) } })
  ;(globalThis as { worfy?: WorfyBridge }).worfy = { invoke: () => Promise.resolve({ ok: true, value: {} }), on: () => 1, off: () => undefined } as unknown as WorfyBridge
})
afterEach(() => {
  cleanup()
  // The region outlives the blocks: without it each test starts as a page with no block yet.
  for (const region of screen.queryAllByTestId('code-copied')) region.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  forgetQuotesInMemory()
  localStorage.clear()
  useSideQuestions.setState({ asked: {} })
  Reflect.deleteProperty(navigator, 'clipboard')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const copies = () => screen.queryAllByRole('button', { name: 'Copy code' })
const pressCopy = (at = 0) => act(async () => void fireEvent.click(copies()[at] as HTMLElement))
const marked = () => copies().map((button) => button.hasAttribute('data-copied'))
const said = () => screen.getByTestId('code-copied').textContent

describe('the Copy button of a code block', () => {
  const CODE = 'pnpm test'
  const ANSWER = {
    at: '2026-11-16T12:00:00.000Z',
    question: 'Why?',
    answer: fence(CODE),
    source: 'code' as const,
    about: { ticket: '04', step: 2, path: 'src/a.ts', from: 1, to: 2 },
    lines: [],
    digest: 'b'.repeat(64),
  }
  it.each([
    ["a Session's or the Orchestrator's chat", () => render(<Transcript events={[says(fence(CODE, 'sh'))]} />)],
    [
      "a Product Session's chat",
      () =>
        render(
          <ProductSessionContext value={true}>
            <Transcript events={[says(fence(CODE))]} sessionId="s1" projectId="p1" />
          </ProductSessionContext>,
        ),
    ],
    ["the Assistant's chat", () => render(<AssistantWords text={fence(CODE)} />)],
    [
      'an answer to /btw',
      () => {
        useSideQuestions.setState({ asked: { 'p1/n1': [{ id: 'q1', question: 'What?', sessionId: 's1', conversation: 'c1', reply: { answer: fence(CODE), error: null } }] } })
        render(<SideQuestions id="p1/n1" projectId="p1" sessionId="s1" conversation="c1" />)
      },
    ],
    ['an answer about lines of a Code story', () => render(<LineAnswer answer={ANSWER} language="en" />)],
    ['a comment of a pull request', () => render(<CommentBody body={fence(CODE)} repo="IDSAD-XL/worfy" />)],
    ['a document', () => render(<Markdown text={fence(CODE)} story />)],
  ])('is in %s', async (_name, open) => {
    open()
    expect(copies()).toHaveLength(1)
    await pressCopy()
    expect(written).toEqual([CODE])
  })

  it('has a tooltip, a name, a place in the Tab order and no text of its own', () => {
    render(<Markdown text={`${fence('a')}\n\ntext \`b\`\n\n- item\n\n  ${fence('c').replaceAll('\n', '\n  ')}`} />)
    expect(copies()).toHaveLength(2)
    for (const button of copies()) {
      expect([button.title, button.tabIndex, button.textContent, button.getAttribute('type')]).toEqual(['Copy code', 0, '', 'button'])
      for (const icon of button.querySelectorAll('svg')) expect(icon.getAttribute('aria-hidden')).toBe('true')
      // Beside the block, so the block scrolls sideways without it.
      expect(button.closest('pre')).toBeNull()
      expect(button.closest('.w-md__code')?.firstElementChild?.tagName).toBe('PRE')
    }
  })

  it.each([
    ['one line', 'pnpm test', 'pnpm test'],
    ['blank lines and indentation', '\n  if (a) {\n\n\tb()\n  }  \n', '\n  if (a) {\n\n\tb()\n  }  \n'],
    ['what HTML and Markdown would read', '<b>&amp;</b> **x** $HOME `y`', '<b>&amp;</b> **x** $HOME `y`'],
    ['Cyrillic and an emoji', 'echo «да» 🙂', 'echo «да» 🙂'],
  ])('copies %s exactly, without the last line break', async (_name, code, text) => {
    render(<Markdown text={`before\n\n${fence(code, 'ts')}\n\nafter`} breaks />)
    await pressCopy()
    expect(written).toEqual([text])
  })

  it('copies Windows line breaks as they are', async () => {
    render(<Markdown text={`before\r\n\r\n${fence('a\r\n\r\n  b', 'ps1', '\r\n')}\r\n\r\nafter`} breaks />)
    await pressCopy()
    expect(written).toEqual(['a\r\n\r\n  b'])
  })

  it('copies the block it stands at', async () => {
    render(<Markdown text={[fence('one'), fence('two'), fence('three')].join('\n\n')} />)
    await act(async () => void fireEvent.click(copies()[1]!.querySelector('svg')!))
    expect(written).toEqual(['two'])
  })

  it('is not on an empty block', () => {
    render(<Markdown text={'```\n```\n\n```ts\n```'} />)
    expect(document.querySelectorAll('pre')).toHaveLength(2)
    expect(copies()).toEqual([])
  })

  it('shows a check and says «Copied» for 1.5 s, outside the message', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { container } = render(<Markdown text={`${fence('one')}\n\n${fence('two')}`} />)
    const before = container.textContent
    await pressCopy(0)
    expect([said(), marked()]).toEqual(['Copied', [true, false]])
    expect(container.textContent).toBe(before)
    const region = screen.getByTestId('code-copied')
    expect([region.getAttribute('aria-live'), region.parentElement]).toEqual(['polite', document.body])
    act(() => vi.advanceTimersByTime(1000))
    await pressCopy(1)
    act(() => vi.advanceTimersByTime(1499))
    expect([said(), marked()]).toEqual(['Copied', [false, true]])
    act(() => vi.advanceTimersByTime(1))
    expect([said(), marked()]).toEqual(['', [false, false]])
  })

  it('has its live region in the page before the first press, one for all blocks', () => {
    render(<Markdown text={`${fence('one')}\n\n${fence('two')}`} />)
    expect(screen.getAllByTestId('code-copied')).toHaveLength(1)
    expect(said()).toBe('')
  })

  it('a clipboard that refuses, or that is not there, shows no check', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    write = () => Promise.reject(new Error('no'))
    render(<Markdown text={fence('one')} />)
    await pressCopy()
    expect([said(), marked()]).toEqual(['', [false]])
    expect(quiet).toHaveBeenCalledTimes(1)
    Reflect.deleteProperty(navigator, 'clipboard')
    await pressCopy()
    expect([said(), marked()]).toEqual(['', [false]])
  })

  it('in a message does nothing of the icons under it, and the press goes on to the window', async () => {
    const onFork = vi.fn()
    const heard = vi.fn()
    document.addEventListener('click', heard)
    try {
      render(<Transcript events={[{ ...says(`Run:\n\n${fence('pnpm test')}`), recordUuid: 'a1' } as AgentEvent]} onFork={onFork} />)
      await pressCopy()
      expect([written, onFork.mock.calls, heard.mock.calls.length]).toEqual([['pnpm test'], [], 1])
      expect(screen.getByTestId('transcript-copied').textContent).toBe('')
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
      expect(written.at(-1)).toBe(`Run:\n\n${fence('pnpm test')}`)
    } finally {
      document.removeEventListener('click', heard)
    }
  })
})

describe('the special blocks', () => {
  it('a ```suggestion block of a pull request comment and a ```story block have no Copy and are drawn as before', () => {
    render(<Markdown text={`${fence('const b = 2', 'suggestion')}\n\n${fence('const a = 1', 'story from=3 key=3')}`} github={{ repo: 'IDSAD-XL/worfy' }} story />)
    expect(copies()).toEqual([])
    expect(document.querySelector('.w-md__code')).toBeNull()
    expect(screen.getByTestId('md-suggestion').parentElement?.className).toBe('w-md w-md--github')
    expect(screen.getByTestId('md-story-code').outerHTML).toBe(
      '<pre class="w-md__story-code" data-testid="md-story-code"><code><span class="w-md__story-line w-md__story-line--key" data-line="3" data-key="true"><span class="w-md__story-number" aria-hidden="true">3</span><span class="w-md__story-text">const a = 1</span></span></code></pre>',
    )
  })
})

/** The React handlers of an element, by name. */
const handlers = (element: Element): string[] => {
  const key = Object.keys(element).find((each) => each.startsWith('__reactProps$'))
  if (key === undefined) return []
  const props = (element as unknown as Record<string, Record<string, unknown>>)[key]!
  return Object.keys(props).filter((name) => typeof props[name] === 'function')
}

describe('a long or a streaming answer', () => {
  it('keeps its blocks, their button and its check from delta to delta', async () => {
    const events: AgentEvent[] = [delta('Run:\n\n```sh\npnpm '), delta('test\n```\n\nthen'), delta(`\n\n${fence('pnpm lint')}\n\nand`)]
    const { rerender } = render(<Transcript events={events.slice(0, 1)} />)
    const block = document.querySelector('pre')!
    const button = copies()[0]!
    await pressCopy()
    expect(written).toEqual(['pnpm '])
    for (const upTo of [2, 3]) {
      rerender(<Transcript events={events.slice(0, upTo)} />)
      expect(document.querySelector('pre')).toBe(block)
      expect(copies()[0]).toBe(button)
      expect(button.hasAttribute('data-copied')).toBe(true)
    }
    await pressCopy()
    await pressCopy(1)
    expect(written).toEqual(['pnpm ', 'pnpm test', 'pnpm lint'])
  })

  it('has no listener for the hover, and one handler for all its buttons', () => {
    render(<Markdown text={Array.from({ length: 40 }, (_, at) => fence(`line ${at}`)).join('\n\n')} />)
    const pressed = new Set(copies().map((button) => (button as unknown as Record<string, { onClick: unknown }>)[Object.keys(button).find((each) => each.startsWith('__reactProps$'))!]!.onClick))
    expect(copies()).toHaveLength(40)
    expect(pressed.size).toBe(1)
    for (const element of document.querySelectorAll('.w-md, .w-md *')) expect(handlers(element).filter((name) => name !== 'onClick')).toEqual([])
  })

  it('changes nothing while the pointer or the focus goes over a block, and a copy draws nothing again', async () => {
    const drawn = vi.fn()
    const { container } = render(
      <Profiler id="markdown" onRender={drawn}>
        <Markdown text={fence('one')} />
      </Profiler>,
    )
    const before = container.innerHTML
    drawn.mockClear()
    for (const element of [document.querySelector('pre')!, copies()[0]!]) {
      fireEvent.mouseEnter(element)
      fireEvent.mouseOver(element)
      fireEvent.pointerEnter(element)
      fireEvent.focus(element)
      expect(container.innerHTML).toBe(before)
    }
    await pressCopy()
    expect(written).toEqual(['one'])
    expect(drawn).not.toHaveBeenCalled()
  })
})

describe('find and the comments on quotes', () => {
  it('find counts the text of a block as the page shows it, while the check shows too', async () => {
    const text = `Copy one\n\n${fence('pnpm test\n\n  --run', 'sh')}\n\n- two\n\n  ${fence('b').replaceAll('\n', '\n  ')}`
    const { container } = render(<Markdown text={text} breaks />)
    const shown = () => container.querySelector('.w-md')?.textContent
    expect(shown()).toBe(markdownText(text))
    await pressCopy()
    expect(shown()).toBe(markdownText(text))
  })

  const RUN = 'pnpm test --run one'
  function View({ text }: { text: string }) {
    const log = useRef<HTMLDivElement>(null)
    const layer = useQuoteComments({ storeKey: 'p1/n1/s1', sessionId: 'live-1', log, assistant: 'claude', refusal: null, prompts: [] })
    return (
      <>
        <Transcript events={[says(text)]} logRef={log} />
        {layer.overlay}
        {layer.tray}
      </>
    )
  }
  /** Selects `quote` in the code of the block, or in the element named, and comments on it. */
  async function commentOn(quote: string, where = 'pre code'): Promise<void> {
    const words = document.querySelector(where)!.firstChild as Text
    const range = document.createRange()
    range.setStart(words, words.data.indexOf(quote))
    range.setEnd(words, words.data.indexOf(quote) + quote.length)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    fireEvent.mouseDown(words.parentElement!, { button: 0 })
    fireEvent.mouseUp(words.parentElement!)
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Why?' } })
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
    document.getSelection()!.removeAllRanges()
  }

  it('a comment on code keeps its words and place, and the text after a block keeps its own', async () => {
    const text = `First.\n\n${fence(RUN)}\n\nLast.`
    render(<View text={text} />)
    await commentOn('--run one')
    await commentOn('Last', '.w-md > p:last-child')
    expect(readQuotes('p1/n1/s1').drafts).toMatchObject([
      { quote: '--run one', start: markdownText(text).indexOf('--run one'), text: 'Why?' },
      { quote: 'Last', start: markdownText(text).indexOf('Last'), text: 'Why?' },
    ])
  })

  it('Copy over a commented line copies and opens no comment; a click on the line beside it still does', async () => {
    render(<View text={fence(RUN)} />)
    await commentOn(RUN)
    // jsdom has no layout: the comment's light is taken to cover every point.
    const everywhere = [new DOMRect(0, 0, 1000, 1000)] as unknown as DOMRectList
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => everywhere })
    try {
      await pressCopy()
      expect(written).toEqual([RUN])
      expect(screen.queryByTestId('quote-popover')).toBeNull()
      fireEvent.click(document.querySelector('pre code')!, { clientX: 10, clientY: 10 })
      expect(await screen.findByTestId('quote-popover')).toBeTruthy()
    } finally {
      Reflect.deleteProperty(Range.prototype, 'getClientRects')
    }
  })
})

describe('the stylesheet', () => {
  const css = readFileSync(join(process.cwd(), 'src/renderer/markdown/markdown.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
  const rules = [...css.matchAll(/(?:(@media[^{]*)\{\s*)?([^{}@]*\.w-md__code(?![\w]*-(?!actions))[^{}]*)\{([^}]*)\}/gu)].map(([, media, selector, body]) => ({
    media: media?.trim(),
    selector: (selector ?? '').trim().replace(/\s+/gu, ' '),
    body: Object.fromEntries((body ?? '').split(';').flatMap((line) => (line.includes(':') ? [line.split(/:(.*)/su).slice(0, 2).map((part) => part.trim())] : []))) as Record<string, string>,
  }))

  it('lays the buttons over the top right corner of the block, on a ground of their own, beside what scrolls', () => {
    expect(rules).toEqual([
      { media: undefined, selector: '.w-md__code', body: { position: 'relative' } },
      { media: undefined, selector: '.w-md > .w-md__code:last-child > pre', body: { 'margin-bottom': '0' } },
      // Room for the button after the longest line, scrolled to its end: the button and its distance from the edge.
      { media: undefined, selector: '.w-md .w-md__code code', body: { display: 'block', 'min-width': 'max-content', 'padding-right': '32px' } },
      {
        media: undefined,
        selector: '.w-md__code-actions',
        body: { position: 'absolute', top: '7px', right: '7px', display: 'flex', 'border-radius': 'var(--radius-button)', background: 'var(--surface-raised)', opacity: '0', 'user-select': 'none' },
      },
      { media: undefined, selector: '.w-md__code:hover > .w-md__code-actions, .w-md__code:focus-within > .w-md__code-actions', body: { opacity: '1' } },
      { media: '@media (hover: none)', selector: '.w-md__code-actions', body: { opacity: '1' } },
    ])
  })

  it('takes «Copied» off the screen without taking room on the page', () => {
    expect(/\.w-md__copied \{\s*position: fixed;\s*top: 0;\s*left: 0;\s*width: 1px;\s*height: 1px;\s*overflow: hidden;\s*clip-path: inset\(50%\);\s*white-space: nowrap;\s*\}/u.test(css)).toBe(true)
    render(<Markdown text={fence('one')} />)
    expect(screen.getByTestId('code-copied').className).toBe('w-md__copied')
  })
})
