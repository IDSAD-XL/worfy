// What the phone draws of an agent's text: src/kit/markdown/blocks.ts.
import { describe, expect, it } from 'vitest'
import { type Block, blocksOf, growingBlocksOf, piecesOf, plainOf } from '../src/kit/markdown/blocks'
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

  it('ends a bare address where a person ends it: the mark that closes a quote is not of it', () => {
    expect(blocksOf('See \u00abhttps://example.com/a/b\u00bb, and \u201chttps://example.com/c.\u201d')).toEqual([
      text({ text: 'See \u00ab' }, { text: 'https://example.com/a/b', href: 'https://example.com/a/b' }, { text: '\u00bb, and \u201c' }, { text: 'https://example.com/c', href: 'https://example.com/c' }, { text: '.\u201d' }),
    ])
  })

  it('moves to the side six times at most: what is deeper stands there with its marks', () => {
    /** Everything in the order of the page, each with how far it is moved. */
    const all = (blocks: readonly Block[], depth = 0): [string, number][] =>
      blocks.flatMap((block): [string, number][] => {
        if (block.kind === 'text') return [[plainOf(block.spans), depth]]
        if (block.kind === 'quote') return all(block.blocks, depth + 1)
        return block.kind === 'list' ? block.items.flatMap(({ mark, blocks: inside }) => all(inside, depth + 1).map(([words, at], n): [string, number] => [n === 0 ? `${mark} ${words}` : words, at])) : []
      })
    const lists = Array.from({ length: 9 }, (_, n) => `${'  '.repeat(n)}- level ${n + 1}`).join('\n')
    expect(all(blocksOf(lists))).toEqual(Array.from({ length: 9 }, (_, n) => [`\u2022 level ${n + 1}`, Math.min(6, n + 1)]))
    expect(all(blocksOf(`${'> '.repeat(9)}deep\n\nafter`))).toEqual([
      ['deep', 6],
      ['after', 0],
    ])
  })

  it('is its own letters when nobody could read it: hundreds of lists or quotes in each other', () => {
    for (const deep of [`${'>'.repeat(3_000)} deep`, `${'- '.repeat(300)}deep`, Array.from({ length: 200 }, (_, n) => `${'  '.repeat(n)}- level`).join('\n')]) expect(blocksOf(`One.\n\n${deep}`)).toEqual([text({ text: `One.\n\n${deep}` })])
    // Letters of a program are no lists, however far they are moved.
    expect(blocksOf(`\`\`\`\n${' '.repeat(300)}- a\n\`\`\``)).toMatchObject([{ kind: 'code' }])
  })

  it('shows what it does not draw as its words', () => {
    expect(blocksOf('![a cat](cat.png) ![](cat.png)')).toEqual([text({ text: 'a cat image' })])
    expect(blocksOf('<b>raw</b>\n\n<div>\nx\n</div>')).toEqual([text({ text: '<b>raw</b>' }), text({ text: '<div>\nx\n</div>' })])
    expect(blocksOf('A note[^1].\n\n[^1]: Below.')).toEqual([text({ text: 'A note[1].' }), text({ text: '[1] ' }, { text: 'Below.' })])
  })

  it('is nothing for nothing, and the same object for the same text', () => {
    expect(blocksOf('  \n')).toEqual([])
    expect(blocksOf('one *two*')).toBe(blocksOf('one *two*'))
  })

  it('is at every letter what the text so far is, also while it grows; and what came before its last part is not read again', () => {
    const whole = [
      '# The plan\n\nFirst **the list**\n#7 is next\n***now*** and\n```x``` too\nand\n1. one\n2. two\n\n   under it\n\n- [x] done\n  > As they said\nstill\n',
      '| Case | Now |\n|---|--:|\n| Short | 4 |\n\n---\n\nWords\n| no | table |\n|---| no\n\n```ts\n# a\n\n- b\n```\n    not code\n\n    code\n\n<div>\n\nSee \u00abhttps://example.com/a\u00bb.\n===\n\nThe end.',
    ].join('\n')
    let before: Block[] = []
    for (let length = 1; length <= whole.length; length += 1) {
      const blocks = growingBlocksOf(whole.slice(0, length))
      expect(blocks, JSON.stringify(whole.slice(0, length))).toEqual(blocksOf(whole.slice(0, length)))
      before = blocks
    }
    const next = growingBlocksOf(`${whole} More of it.`)
    expect(next).toHaveLength(before.length)
    for (const [at, block] of next.slice(0, -2).entries()) expect(block).toBe(before[at])
    // Another text begins anew.
    expect(growingBlocksOf('two')).toEqual(blocksOf('two'))
  })
})

it('a paragraph of thousands of lines is drawn in pieces, cut at the ends of its lines, and each word keeps its look', () => {
  const lines = Array.from({ length: 5_000 }, (_, n) => (n % 7 === 0 ? `**line** ${n}` : `line ${n}`))
  const [block] = blocksOf(lines.join('\n'))
  const all = block?.kind === 'text' ? piecesOf(block.spans) : []
  expect(all.length).toBeGreaterThan(20)
  expect(Math.max(...all.map((piece) => plainOf(piece).length))).toBeLessThanOrEqual(2_000)
  expect(all.map(plainOf).join('\n')).toBe(lines.join('\n').replaceAll('**', ''))
  expect(all.flat().filter(({ bold }) => bold)).toHaveLength(Math.ceil(5_000 / 7))
  const short = [{ text: 'one\ntwo' }]
  expect(piecesOf(short)).toEqual([short])
})

it.each([
  ['one line without a space, as a base64', 'a'.repeat(51_000)],
  ['one long line of words', 'word '.repeat(3_000)],
  ['one line of letters that are two in the computer', `a${'\u{1f4e6}'.repeat(4_000)}`],
  ['a short beginning, then a long line', `${'b'.repeat(1_999)}\n${'c'.repeat(5_000)}`],
])('is drawn in pieces also when it is %s', (_what, whole) => {
  const all = piecesOf([{ text: whole.slice(0, 40) }, { text: whole.slice(40), bold: true }]).map(plainOf)
  expect(all.length).toBeGreaterThan(1)
  // No half of a letter stands alone at either end.
  for (const piece of all) expect([piece.length > 0 && piece.length <= 2_200, /\p{Surrogate}/u.test(piece)]).toEqual([true, false])
  expect(all.join('').replaceAll('\n', '')).toBe(whole.replaceAll('\n', ''))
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
