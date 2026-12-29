// A Markdown table of a chat (src/renderer/markdown/DataTable.tsx, data-tables.ts; worfy-live-blocks ticket 05): numbers to
// the right, a sort by a header, Bars, nothing of that while the message is being written or find is open, no text added to
// the page, and comments on quotes that hold whatever the order. A table outside a chat stays as it was.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useRef, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { AgentEvent } from '../../src/shared/agent/events'
import { AssistantWords } from '../../src/renderer/assistant/parts'
import { TicketBody } from '../../src/renderer/canvas/nodes/TicketBody'
import { ChatTables } from '../../src/renderer/markdown/DataTable'
import { barsOf, sortedRows } from '../../src/renderer/markdown/data-tables'
import { Markdown } from '../../src/renderer/markdown/Markdown'
import { useQuoteComments } from '../../src/renderer/session/QuoteComments'
import { forgetQuotesInMemory, readQuotes } from '../../src/renderer/session/quote-store'
import { quoteOffset, quoteRange, quoteText } from '../../src/renderer/session/quote-text'
import { Transcript } from '../../src/renderer/session/Transcript'
import { rehypeMaskedValues } from '../../src/renderer/session/transcript-view'
import { markdownText } from '../../src/shared/markdown/visible-text'

const RUNS = ['| Area | Passed | Change |', '| --- | --- | --- |', '| parser | 94 % | -2 |', '| store | 100 % | 4 |', '| view | 94 % | |', '| link | \u2014 | -4 |', '| main | 7 % | 1 |'].join('\n')

// A message of its own for each test: the window keeps the order of a table it has seen.
let message = 0
beforeEach(() => {
  message += 1
  ;(globalThis as { worfy?: WorfyBridge }).worfy = { invoke: () => Promise.resolve({ ok: false, error: 'none' }), on: () => 1, off: () => undefined } as unknown as WorfyBridge
})
afterEach(() => {
  cleanup()
  forgetQuotesInMemory()
  localStorage.clear()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const chat = (text: string, tables: { streaming?: boolean; asWritten?: boolean } = {}, id = `m${message}`): ReactNode => (
  <ChatTables {...tables}>
    <Markdown text={text} breaks runId={id} />
  </ChatTables>
)
const column = (at: number): string[] => [...document.querySelectorAll(`tbody tr > :nth-child(${at + 1})`)].map((cell) => cell.textContent ?? '')
const header = (name: string) => screen.getByRole('columnheader', { name })
const sortBy = (name: string) => fireEvent.click(within(header(name)).getByRole('button'))
/** The alignment of a cell: the one the agent wrote, else to the right by its class (data-table.css). */
const alignment = (cell: HTMLElement) => cell.style.textAlign || (cell.classList.contains('w-md__number') ? 'right' : '')
const alignOf = (name: string) => alignment(header(name))
const AREAS = ['parser', 'store', 'view', 'link', 'main']

describe('the numbers of a table in a chat', () => {
  it('stand to the right with their header, and words stay to the left', () => {
    render(chat(RUNS))
    expect(['Area', 'Passed', 'Change'].map(alignOf)).toEqual(['', 'right', 'right'])
    expect([...document.querySelectorAll<HTMLElement>('tbody tr:first-child td')].map(alignment)).toEqual(['', 'right', 'right'])
    const css = readFileSync(join(import.meta.dirname, '../../src/renderer/markdown/data-table.css'), 'utf8')
    expect(css).toMatch(/\.w-md__number \{\s+text-align: right;/)
  })

  it('stand where the agent put them when it said so', () => {
    render(chat(RUNS.replace('| --- | --- | --- |', '| ---: | :--- | :---: |')))
    expect(['Area', 'Passed', 'Change'].map(alignOf)).toEqual(['right', 'left', 'center'])
  })

  it('are read from what the page shows: links, code, raw HTML and a value of Masking', () => {
    const text = ['| A | B | C | D |', '| --- | --- | --- | --- |', '| [12](https://example.com/1) | `3 ms` | 5<br>6 | <N_1> |', '| **9** | 10 ms | 7 | 4 |'].join('\n')
    const masked = text.replace('<N_1>', '\u2039N_1\u203a')
    render(
      <ChatTables>
        <Markdown text={masked} runId={`m${message}`} rehypePlugins={[rehypeMaskedValues(new Map([['\u2039N_1\u203a', '31']]))]} />
      </ChatTables>,
    )
    expect(['A', 'B', 'C', 'D'].map(alignOf)).toEqual(['right', 'right', '', 'right'])
  })
})

describe('a sort by a header', () => {
  it('goes down, up and back to the order of the text; equal rows keep their order, empty ones go last', () => {
    render(chat(RUNS))
    expect(header('Passed').getAttribute('aria-sort')).toBeNull()
    sortBy('Passed')
    expect(column(0)).toEqual(['store', 'parser', 'view', 'main', 'link'])
    expect(header('Passed').getAttribute('aria-sort')).toBe('descending')
    sortBy('Passed')
    expect(column(0)).toEqual(['main', 'parser', 'view', 'store', 'link'])
    expect(header('Passed').getAttribute('aria-sort')).toBe('ascending')
    sortBy('Passed')
    expect(column(0)).toEqual(AREAS)
    expect(header('Passed').getAttribute('aria-sort')).toBeNull()
  })

  it('starts down again on another column, and only that one says it is sorted', () => {
    render(chat(RUNS))
    sortBy('Passed')
    sortBy('Change')
    expect(column(2)).toEqual(['4', '1', '-2', '-4', ''])
    expect(header('Passed').getAttribute('aria-sort')).toBeNull()
    expect(header('Change').getAttribute('aria-sort')).toBe('descending')
  })

  it('sorts text as people do, with the numbers in it and without the case', () => {
    const rows = [['step 10'], ['Step 2'], [''], ['alpha']]
    expect(sortedRows({ rows, numbers: [null] }, { column: 0, descending: false })).toEqual([3, 1, 0, 2])
    expect(sortedRows({ rows, numbers: [null] }, { column: 0, descending: true })).toEqual([0, 1, 3, 2])
  })

  it('moves a row with its links and code', () => {
    render(chat(['| File | Lines |', '| --- | --- |', '| [a.ts](src/a.ts) | `3` |', '| `b.ts` | [20](https://example.com/b) |', '| c.ts | 7 |'].join('\n')))
    sortBy('Lines')
    expect(column(0)).toEqual(['b.ts', 'c.ts', 'a.ts'])
    expect(document.querySelector('tbody tr:first-child code')?.textContent).toBe('b.ts')
    expect(screen.getByRole('link', { name: '20' }).closest('tr')).toBe(document.querySelector('tbody tr:first-child'))
  })

  it('works from the keyboard: the header is a button named by its words, and it keeps the focus', () => {
    render(chat(RUNS))
    const button = within(header('Passed')).getByRole('button', { name: 'Passed' })
    button.focus()
    fireEvent.click(button)
    expect(column(0)[0]).toBe('store')
    expect(document.activeElement).toBe(button)
    expect(document.contains(button)).toBe(true)
  })

  it('puts the newest version first, as text', () => {
    render(chat(['| Version | Fixes |', '| --- | --- |', '| 1.9 | 3 |', '| 1.10 | 5 |', '| 1.2 | 4 |'].join('\n')))
    expect(alignOf('Version')).toBe('')
    sortBy('Version')
    expect(column(0)).toEqual(['1.10', '1.9', '1.2'])
  })

  it('does not sort when the press ends a selection of the words of the header; another header and the keyboard still do', () => {
    render(chat(RUNS))
    const words = document.createRange()
    words.selectNodeContents(within(header('Passed')).getByText('Passed'))
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(words)
    const press = (name: string, detail: number) => fireEvent.click(within(header(name)).getByRole('button'), { detail })
    press('Passed', 1)
    expect(column(0)).toEqual(AREAS)
    press('Passed', 0)
    expect(column(0)[0]).toBe('store')
    press('Area', 1)
    expect(header('Area').getAttribute('aria-sort')).toBe('descending')
    // Without a selection it sorts again.
    document.getSelection()!.removeAllRanges()
    press('Passed', 1)
    expect(header('Passed').getAttribute('aria-sort')).toBe('descending')
  })

  it('sorts on each of two quick presses: the second selects no word', () => {
    render(chat(RUNS))
    const button = within(header('Passed')).getByRole('button')
    // fireEvent answers false when the default of the event, here the selection, was prevented.
    expect(fireEvent.mouseDown(button, { detail: 1 })).toBe(true)
    expect(fireEvent.mouseDown(button, { detail: 2 })).toBe(false)
  })

  it('has a button beside a link in a header, and a name for a header without words', () => {
    render(chat(['| | [Runs](https://example.com/runs) |', '| --- | --- |', '| b | 1 |', '| a | 3 |', '| c | 2 |'].join('\n')))
    const link = screen.getByRole('link', { name: 'Runs' })
    expect(link.closest('button')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Runs' }))
    expect(column(0)).toEqual(['a', 'c', 'b'])
    fireEvent.click(screen.getByRole('button', { name: 'Sort by column 1' }))
    expect(column(0)).toEqual(['c', 'b', 'a'])
  })

  it('is kept while the window is open: a message drawn again has it, another message with the same table does not', () => {
    const first = render(chat(RUNS))
    sortBy('Passed')
    first.unmount()
    const again = render(chat(RUNS))
    expect(column(0)[0]).toBe('store')
    again.unmount()
    render(chat(RUNS, {}, `other${message}`))
    expect(column(0)).toEqual(AREAS)
  })

  it('belongs to one table of the message', () => {
    render(chat(`${RUNS}\n\nand\n\n${RUNS}`))
    fireEvent.click(within(screen.getAllByRole('columnheader', { name: 'Passed' })[0]!).getByRole('button'))
    expect(column(0)).toEqual(['store', 'parser', 'view', 'main', 'link', ...AREAS])
  })
})

describe('Bars', () => {
  const bars = () => screen.queryByRole('button', { name: 'Bars' })
  const barAt = (row: number, cell: number): string | null => {
    const td = document.querySelectorAll('tbody tr')[row]!.children[cell] as HTMLElement
    return td.classList.contains('w-md__bar') ? `${td.style.getPropertyValue('--bar-from')} ${td.style.getPropertyValue('--bar-to')}` : null
  }

  it('shows each number from zero, a negative one the other way, and hides it again', () => {
    render(chat(RUNS))
    expect(bars()!.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('.w-md__bar')).toBeNull()
    fireEvent.click(bars()!)
    expect(bars()!.getAttribute('aria-pressed')).toBe('true')
    expect([0, 1, 2, 3, 4].map((row) => barAt(row, 1))).toEqual(['0% 94%', '0% 100%', '0% 94%', null, '0% 7%'])
    // From -4 to 4: zero is in the middle.
    expect([0, 1, 2, 3, 4].map((row) => barAt(row, 2))).toEqual(['25% 50%', '50% 100%', null, '0% 50%', '50% 62.5%'])
    expect(barAt(0, 0)).toBeNull()
    fireEvent.click(bars()!)
    expect(document.querySelector('.w-md__bar')).toBeNull()
  })

  it('goes with its row in a sort', () => {
    render(chat(RUNS))
    fireEvent.click(bars()!)
    sortBy('Passed')
    expect([0, 1, 2, 3, 4].map((row) => barAt(row, 1))).toEqual(['0% 100%', '0% 94%', '0% 94%', '0% 7%', null])
  })

  it('has nothing to show for a column of zeros, and no button without a number', () => {
    expect(barsOf([0, null, 0])).toEqual([null, null, null])
    render(chat(['| A | B |', '| --- | --- |', '| x | 0 |', '| y | 0 |', '| z | 0 |'].join('\n')))
    expect(bars()).toBeNull()
  })
})

describe('a table that has neither', () => {
  it('two rows: the numbers to the right, no buttons', () => {
    render(chat(RUNS.split('\n').slice(0, 4).join('\n')))
    expect(alignOf('Passed')).toBe('right')
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('a message being written: the rows stand as they come and stay the same elements once it is done', () => {
    // The table was sorted, say, in this very message before: the choice waits too.
    const { rerender } = render(chat(RUNS))
    sortBy('Passed')
    rerender(chat(RUNS, { streaming: true }))
    expect(column(0)).toEqual(AREAS)
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(alignOf('Passed')).toBe('')
    const row = document.querySelector('tbody tr')
    rerender(chat(RUNS))
    expect(document.contains(row)).toBe(true)
    expect(column(0)[0]).toBe('store')
  })

  it('find is open: the rows as they are written, the headers inactive with the reason, the choice back after it', () => {
    const { rerender } = render(chat(RUNS))
    sortBy('Passed')
    rerender(chat(RUNS, { asWritten: true }))
    expect(column(0)).toEqual(AREAS)
    const button = within(header('Passed')).getByRole('button')
    expect([button.getAttribute('aria-disabled'), button.title]).toEqual(['true', 'Find shows the rows as they are written'])
    expect(header('Passed').getAttribute('aria-sort')).toBeNull()
    fireEvent.click(button)
    rerender(chat(RUNS))
    expect(column(0)[0]).toBe('store')
    expect(header('Passed').getAttribute('aria-sort')).toBe('descending')
  })
})

describe('where a table is one of data', () => {
  const answer = (text: string): AgentEvent => ({ type: 'text', text, messageId: `a${message}`, parentToolUseId: null, synthetic: false })

  it('an answer in the Transcript, but not while it is being written', () => {
    const { rerender } = render(<Transcript events={[{ type: 'delta', kind: 'text', text: RUNS, parentToolUseId: null }]} />)
    expect(column(0)).toEqual(AREAS)
    expect(screen.queryAllByTestId('table-sort')).toEqual([])
    rerender(<Transcript events={[answer(RUNS)]} />)
    expect(screen.queryAllByTestId('table-sort')).toHaveLength(3)
  })

  it('an answer in the chat of the Assistant', () => {
    render(<AssistantWords text={`${RUNS}\n\n${message}`} />)
    sortBy('Passed')
    expect(column(0)[0]).toBe('store')
  })

  it('not a Ticket, nor an ADR: the table is drawn as it was', () => {
    render(<TicketBody projectId="p1" read={{ path: '/repo/.scratch/demo/issues/01-a.md', relative: '.scratch/demo/issues/01-a.md', text: RUNS, error: undefined }} />)
    render(<Markdown text={RUNS} projectId="p1" baseDir="docs/adr" />)
    expect(document.querySelectorAll('table')).toHaveLength(2)
    expect(document.querySelectorAll('table button, .w-md__table, th[style], td[style], th[class], td[class]')).toHaveLength(0)
  })
})

describe('a finished message', () => {
  it('is read once, however often the chat around it is drawn, and its table still answers to find', () => {
    let reads = 0
    const counted = [() => () => void (reads += 1)]
    const view = (asWritten: boolean) => (
      <ChatTables asWritten={asWritten}>
        <Markdown text={RUNS} breaks runId={`m${message}`} rehypePlugins={counted} />
      </ChatTables>
    )
    const { rerender } = render(view(false))
    sortBy('Passed')
    rerender(view(false))
    rerender(view(true))
    expect(column(0)).toEqual(AREAS)
    rerender(view(false))
    expect(column(0)[0]).toBe('store')
    expect(reads).toBe(1)
  })
})

describe('the text of the page', () => {
  it('is what find and main count, with a sort sign, bars and buttons on it', () => {
    const { container } = render(chat(RUNS))
    expect(container.textContent).toBe(markdownText(RUNS))
    fireEvent.click(screen.getByRole('button', { name: 'Bars' }))
    expect(container.textContent).toBe(markdownText(RUNS))
    sortBy('Passed')
    expect(quoteText(container)).toBe(markdownText(RUNS))
  })
})

describe('comments on quotes in a sorted table', () => {
  function Commented({ storeKey }: { storeKey: string }) {
    const log = useRef<HTMLDivElement>(null)
    const layer = useQuoteComments({ storeKey, sessionId: 'live-1', log, assistant: 'claude', refusal: null, prompts: [] })
    return (
      <div>
        <div ref={log}>
          <div data-quote-anchor="m1#0">{chat(RUNS)}</div>
        </div>
        {layer.overlay}
      </div>
    )
  }
  const said = () => document.querySelector<HTMLElement>('[data-quote-anchor]')!
  const cell = (row: number, at: number) => document.querySelectorAll('tbody tr')[row]!.children[at]!.firstChild as Text
  const range = (from: [Node, number], to: [Node, number]): Range => {
    const made = document.createRange()
    made.setStart(...from)
    made.setEnd(...to)
    return made
  }
  const select = (chosen: Range) => {
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(chosen)
    fireEvent.mouseDown(said(), { button: 0 })
    fireEvent.mouseUp(said())
  }

  it('keeps the place of a cell in the text, though another cell says the same', async () => {
    const key = `p1/n1/table${message}`
    render(<Commented storeKey={key} />)
    sortBy('Change')
    // Down by Change the rows are store, main, parser, link, view: "94 %" of view is the last row, the third in the text.
    const words = cell(4, 1)
    expect(words.data).toBe('94 %')
    select(range([words, 0], [words, 4]))
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Why?' } })
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    await waitFor(() => expect(readQuotes(key).drafts).toHaveLength(1))
    const start = markdownText(RUNS).indexOf('94 %', markdownText(RUNS).indexOf('view'))
    expect(readQuotes(key).drafts[0]).toMatchObject({ quote: '94 %', start, end: start + 4 })
    // Whatever the order, the light is on the cell of that row.
    const lit = () => quoteRange(said(), start, start + 4)!.startContainer.parentElement!.closest('tr')!.firstElementChild!.textContent
    expect(lit()).toBe('view')
    sortBy('Change')
    sortBy('Change')
    expect(column(0)).toEqual(AREAS)
    expect(lit()).toBe('view')
  })

  it('takes a whole row, its end at the start of the row under it, as a triple press selects it', () => {
    render(<div data-quote-anchor="m">{chat(RUNS)}</div>)
    sortBy('Change')
    const next = document.querySelectorAll('tbody tr')[1]!.firstElementChild!
    const start = quoteOffset(said(), cell(0, 0), 0, 'start')
    expect(quoteText(said()).slice(start, quoteOffset(said(), next, 0, 'end'))).toBe('store100 %4')
    expect(quoteText(said()).slice(start, quoteOffset(said(), cell(1, 0), 0, 'end'))).toBe('store100 %4')
  })

  it('refuses rows that do not follow each other in the text, and says why; in the order of the text it takes them', async () => {
    render(<Commented storeKey={`p1/n1/table${message}`} />)
    sortBy('Change')
    select(range([cell(0, 0), 0], [cell(1, 0), 4]))
    expect((await screen.findByTestId('quote-button')).textContent).toBe('Select inside one row to comment: the table is sorted')
    // A quote over two rows made before the sort has no light while they stand apart.
    const at = markdownText(RUNS).indexOf('store')
    expect(quoteRange(said(), at, at + 'store100 %4view'.length)).toBeNull()
    sortBy('Change')
    sortBy('Change')
    select(range([cell(1, 0), 0], [cell(2, 0), 4]))
    await waitFor(() => expect(screen.getByTestId('quote-button').textContent).toContain('Comment'))
    expect(quoteRange(said(), at, at + 'store100 %4view'.length)?.toString()).toBe('store100 %4view')
  })
})
