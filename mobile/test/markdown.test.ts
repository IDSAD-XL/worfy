// What the phone draws of an agent's text: src/kit/markdown/blocks.ts.
import { describe, expect, it } from 'vitest'
import { type Block, blocksOf, plainOf } from '../src/kit/markdown/blocks'
import { columnsOf } from '../src/kit/markdown/columns'

const text = (...spans: object[]): Block => ({ kind: 'text', spans }) as Block

describe('a text of an agent', () => {
  it('is paragraphs, headings and letters of four kinds', () => {
    expect(blocksOf('# The plan\n\nFirst **the list**, then *the label*, ~~not~~ `npm test`.\nA new line.\n\n---')).toEqual([
      { kind: 'heading', spans: [{ text: 'The plan' }] },
      text({ text: 'First ' }, { text: 'the list', bold: true }, { text: ', then ' }, { text: 'the label', italic: true }, { text: ', ' }, { text: 'not', strike: true }, { text: ' ' }, { text: 'npm test', code: true }, { text: '.\nA new line.' }),
      { kind: 'line' },
    ])
  })

  it('keeps bold and code together, and a space at the edge of a word', () => {
    expect(blocksOf('**run `a` now** or _**both**_')).toEqual([text({ text: 'run ', bold: true }, { text: 'a', bold: true, code: true }, { text: ' now', bold: true }, { text: ' or ' }, { text: 'both', italic: true, bold: true })])
  })

  it('has lists with their marks, a list in a list, and tasks', () => {
    expect(blocksOf('- one\n  - under it\n- two\n\n3. third\n4. fourth\n\n- [x] done\n- [ ] open')).toEqual([
      { kind: 'list', items: [{ mark: '\u2022', blocks: [text({ text: 'one' }), { kind: 'list', items: [{ mark: '\u2022', blocks: [text({ text: 'under it' })] }] }] }, { mark: '\u2022', blocks: [text({ text: 'two' })] }] },
      { kind: 'list', items: [{ mark: '3.', blocks: [text({ text: 'third' })] }, { mark: '4.', blocks: [text({ text: 'fourth' })] }] },
      { kind: 'list', items: [{ mark: '\u2713', blocks: [text({ text: 'done' })] }, { mark: '\u25cb', blocks: [text({ text: 'open' })] }] },
    ])
  })

  it('has code as it was written, also while its end is not there yet', () => {
    expect(blocksOf('```ts\nconst a = 1\n\n  b()\n```')).toEqual([{ kind: 'code', text: 'const a = 1\n\n  b()' }])
    expect(blocksOf('```ts\nconst a')).toEqual([{ kind: 'code', text: 'const a' }])
  })

  it('has a table with a name for each cell', () => {
    expect(blocksOf('| Case | **Now** |\n|---|--:|\n| Short | 4 `ms` |\n| Long |')).toEqual([
      {
        kind: 'table',
        head: [[{ text: 'Case' }], [{ text: 'Now', bold: true }]],
        right: [false, true],
        rows: [
          [[{ text: 'Short' }], [{ text: '4 ' }, { text: 'ms', code: true }]],
          [[{ text: 'Long' }], []],
        ],
      },
    ])
  })

  it('has a quote with what is in it', () => {
    expect(blocksOf('> As they said:\n>\n> - wait')).toEqual([{ kind: 'quote', blocks: [text({ text: 'As they said:' }), { kind: 'list', items: [{ mark: '\u2022', blocks: [text({ text: 'wait' })] }] }] }])
  })

  it('leads only to the web: a file is on the computer', () => {
    expect(blocksOf('[docs](https://example.com/a) and [the file](src/a.ts), https://example.com/b, [no](javascript:alert(1))')).toEqual([
      text({ text: 'docs', href: 'https://example.com/a' }, { text: ' and the file, ' }, { text: 'https://example.com/b', href: 'https://example.com/b' }, { text: ', no' }),
    ])
    expect(blocksOf('[docs][1]\n\n[1]: https://example.com/a')).toEqual([text({ text: 'docs', href: 'https://example.com/a' })])
  })

  it('shows what it does not draw as its words', () => {
    expect(blocksOf('![a cat](cat.png) ![](cat.png)')).toEqual([text({ text: 'a cat image' })])
    expect(blocksOf('<b>raw</b>\n\n<div>\nx\n</div>')).toEqual([text({ text: '<b>raw</b>' }), text({ text: '<div>\nx\n</div>' })])
    expect(blocksOf('A note[^1].\n\n[^1]: Below.')).toEqual([text({ text: 'A note[1].' }), text({ text: '[1] ' }, { text: 'Below.' })])
  })

  it('is nothing for nothing, and the same object for the same text', () => {
    expect(blocksOf('  \n')).toEqual([])
    expect(blocksOf('one *two*')).toBe(blocksOf('one *two*'))
    // One that still grows is not kept: it would push the others out.
    expect(blocksOf('three', false)).not.toBe(blocksOf('three', false))
  })
})

describe('the columns of a table', () => {
  const cells = (...texts: string[]) => texts.map((text) => [{ text }])
  const widths = (head: string[], rows: string[][], room = 0, letters = 1): number[] => columnsOf({ head: cells(...head), rows: rows.map((row) => cells(...row)) }, room, letters)

  it('are as wide as their words, and a long text goes on under itself', () => {
    expect(widths(['Case', 'What happens'], [['Short', 'It is '.repeat(40)]])).toEqual([66, 167])
    // The digits of a number are wide, and it stays on one line.
    expect(widths(['Now'], [['1 300 ms']])).toEqual([100])
    // A name of a file is not broken in the middle, unless it is longer than a column may be.
    expect(widths(['File'], [['src/shared/chat/steps.ts']])).toEqual([216])
    expect(widths(['File'], [['x'.repeat(300)]])).toEqual([250])
    expect(widths(['', ''], [['', '']])).toEqual([56, 56])
  })

  it('fill the page when they are narrower, and grow with the letters', () => {
    expect(widths(['A', 'B'], [['1', '2']], 300)).toEqual([150, 150])
    expect(widths(['Case'], [['Short']], 0, 2)).toEqual([133])
    expect(widths([], [], 300)).toEqual([])
  })
})

it('has words for VoiceOver and for a copy', () => {
  expect(plainOf([{ text: 'run ' }, { text: 'a', code: true }])).toBe('run a')
})
